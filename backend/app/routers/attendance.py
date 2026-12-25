"""Academix AI — Smart attendance endpoints (face + location + room code)."""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status

from app.database import get_supabase_admin
from app.dependencies import CurrentUser, get_current_user, require_role
from app.models.attendance import CheckIn, CodeIn, FaceEnroll, FaceReview, LocationIn, ManualMark, SessionCreate
from app.services import attendance_service as svc, authz, face_service
from app.utils.concurrency import ThreadedRoute
from app.utils.db import fetch_all, fetch_in, now, profiles_by_id
from app.utils.network import client_ip

router = APIRouter(route_class=ThreadedRoute)
staff = require_role("admin", "teacher")
student = require_role("student")


# ── Face ID ──────────────────────────────────────────────────────────────────

@router.get("/face/me")
async def my_face(user: CurrentUser = Depends(get_current_user)):
    return face_service.public(face_service.get_profile(user.id))


@router.post("/face/me", status_code=status.HTTP_201_CREATED)
async def enroll_face(data: FaceEnroll, user: CurrentUser = Depends(student)):
    return face_service.enroll(user.id, data.descriptors, data.photo, data.consent)


@router.delete("/face/me", status_code=status.HTTP_204_NO_CONTENT)
async def delete_my_face(user: CurrentUser = Depends(get_current_user)):
    face_service.delete(user.id)


def _students_of(user: CurrentUser) -> Optional[set[str]]:
    """Students this teacher teaches; None means everyone (admin)."""
    if user.is_admin:
        return None
    courses = authz.get_user_course_ids(user, role="teacher")
    sb = get_supabase_admin()
    rows = fetch_in(lambda: sb.table("enrollments").select("id, user_id").eq("role", "student"), "course_id", courses)
    return {r["user_id"] for r in rows}


@router.get("/face/profiles")
async def face_profiles(user: CurrentUser = Depends(staff)):
    """Registered faces to check against the real person, newest first."""
    allowed = _students_of(user)
    sb = get_supabase_admin()
    rows = fetch_all(lambda: sb.table("face_profiles").select("user_id, photo_data, status, created_at").order("user_id"))
    rows = [r for r in rows if allowed is None or r["user_id"] in allowed]
    people = profiles_by_id(r["user_id"] for r in rows)
    out = [
        {"student": people[r["user_id"]], "status": r["status"], "photo": r["photo_data"], "created_at": r["created_at"]}
        for r in rows if r["user_id"] in people
    ]
    return sorted(out, key=lambda r: (r["status"] == "pending", r["created_at"]), reverse=True)


@router.post("/face/profiles/{user_id}/review", status_code=status.HTTP_204_NO_CONTENT)
async def review_face(user_id: str, data: FaceReview, user: CurrentUser = Depends(staff)):
    allowed = _students_of(user)
    if allowed is not None and user_id not in allowed:
        raise HTTPException(404, "Face profile not found")
    face_service.review(user_id, data.approve, user.id)


# ── Campus locations ─────────────────────────────────────────────────────────

@router.get("/network")
async def my_network(request: Request, _: CurrentUser = Depends(staff)):
    """The caller's public IP, for the 'add this network' button."""
    return {"ip": client_ip(request)}


@router.get("/locations")
async def list_locations(_: CurrentUser = Depends(staff)):
    return get_supabase_admin().table("campus_locations").select("*").order("name").execute().data or []


def _require_position(data: LocationIn) -> None:
    if (data.latitude is None or data.longitude is None) and not data.ip_ranges:
        raise HTTPException(400, "Give the location a map position, a network IP, or both.")


@router.post("/locations", status_code=status.HTTP_201_CREATED)
async def create_location(data: LocationIn, user: CurrentUser = Depends(require_role("admin"))):
    _require_position(data)
    return get_supabase_admin().table("campus_locations").insert({**data.model_dump(), "created_by": user.id}).execute().data[0]


@router.put("/locations/{location_id}")
async def update_location(location_id: str, data: LocationIn, _: CurrentUser = Depends(require_role("admin"))):
    _require_position(data)
    rows = get_supabase_admin().table("campus_locations").update(data.model_dump()).eq("id", location_id).execute().data
    if not rows:
        raise HTTPException(404, "Location not found")
    return rows[0]


@router.delete("/locations/{location_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_location(location_id: str, _: CurrentUser = Depends(require_role("admin"))):
    get_supabase_admin().table("campus_locations").delete().eq("id", location_id).execute()


# ── Student ──────────────────────────────────────────────────────────────────

@router.get("/active")
async def active_sessions(user: CurrentUser = Depends(student)):
    return svc.active_for_student(user)


@router.get("/me")
async def my_attendance(user: CurrentUser = Depends(student)):
    return svc.my_summary(user)


@router.post("/sessions/{session_id}/code")
async def accept_code(session_id: str, data: CodeIn, request: Request, user: CurrentUser = Depends(student)):
    return {"code_pass": svc.accept_code(session_id, data.code, client_ip(request), user)}


@router.post("/sessions/{session_id}/check-in")
async def check_in(session_id: str, data: CheckIn, request: Request, user: CurrentUser = Depends(student)):
    record = svc.check_in(session_id, data, client_ip(request), user)
    return {"status": record["status"], "place": record["place"], "marked_at": record["marked_at"]}


# ── Teacher ──────────────────────────────────────────────────────────────────

@router.get("/sessions")
async def list_sessions(course_id: str = Query(...), user: CurrentUser = Depends(staff)):
    return svc.list_sessions(course_id, user)


@router.post("/sessions", status_code=status.HTTP_201_CREATED)
async def create_session(data: SessionCreate, user: CurrentUser = Depends(staff)):
    return svc.public_session(svc.create_session(data, user), staff=True)


@router.get("/sessions/{session_id}")
async def session_detail(session_id: str, user: CurrentUser = Depends(staff)):
    return svc.session_detail(session_id, user)


@router.get("/sessions/{session_id}/code")
async def session_code(session_id: str, user: CurrentUser = Depends(staff)):
    session = svc.load_for_staff(session_id, user)
    if session["status"] != "open":
        raise HTTPException(409, "This session is closed.")
    return {"code": svc.room_code(session["code_secret"]),
            "expires_in": svc.CODE_SECONDS - time.time() % svc.CODE_SECONDS}


@router.post("/sessions/{session_id}/close")
async def close_session(session_id: str, user: CurrentUser = Depends(staff)):
    session = svc.load_for_staff(session_id, user)
    if session["status"] == "open":
        session = svc.close_session(session)
    return svc.public_session(session, staff=True)


@router.post("/sessions/{session_id}/recheck")
async def recheck(session_id: str, user: CurrentUser = Depends(staff)):
    """Ask everyone marked present to verify again, to catch leaving after check-in."""
    session = svc.load_for_staff(session_id, user)
    if session["status"] != "open":
        raise HTTPException(409, "This session is closed.")
    row = get_supabase_admin().table("attendance_sessions").update({"recheck_at": now().isoformat()}).eq("id", session_id).execute().data[0]
    return svc.public_session(row, staff=True)


@router.delete("/sessions/{session_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_session(session_id: str, user: CurrentUser = Depends(staff)):
    svc.load_for_staff(session_id, user)
    get_supabase_admin().table("attendance_sessions").delete().eq("id", session_id).execute()


@router.put("/sessions/{session_id}/records/{student_id}")
async def mark_manual(session_id: str, student_id: str, data: ManualMark, user: CurrentUser = Depends(staff)):
    return svc.mark_manual(session_id, student_id, data.status, data.note, user)


@router.get("/courses/{course_id}/report")
async def course_report(course_id: str, user: CurrentUser = Depends(staff)):
    return svc.course_report(course_id, user)
