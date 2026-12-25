"""
Academix AI — Attendance sessions and check-in.

A check-in combines independent proofs, because each alone can be cheated:
  * face      — the right person (descriptor match + live challenge)
  * location  — GPS inside the class/campus circle, or the campus network's IP
  * room code — a 6-digit code on the teacher's screen that changes every 15 s
Every refused try is logged, so the teacher sees attempts from outside.
"""

from __future__ import annotations

import hashlib
import hmac
import math
import secrets
import time
from datetime import timedelta
from typing import Optional

from fastapi import HTTPException

from app.database import get_supabase_admin
from app.dependencies import CurrentUser
from app.models.attendance import CheckIn, SessionCreate
from app.services import authz, face_service
from app.utils.db import course_students, fetch_all, fetch_in, first, now, parse_ts, profiles_by_id
from app.utils.network import ip_in_ranges

CODE_SECONDS = 15
# A code can be swapped for a personal pass, so a slow face scan does not outlive it.
PASS_SECONDS = 180
MAX_FAILED_TRIES = 12


# ── Pure rules (unit-tested) ─────────────────────────────────────────────────

def room_code(secret: str, at: Optional[float] = None) -> str:
    window = int((time.time() if at is None else at) // CODE_SECONDS)
    digest = hmac.new(secret.encode(), str(window).encode(), hashlib.sha256).digest()
    return f"{int.from_bytes(digest[:8], 'big') % 1_000_000:06d}"


def code_is_valid(secret: str, code: Optional[str], at: Optional[float] = None) -> bool:
    """The code on screen now, or one of the two before it (typing takes a moment)."""
    t = time.time() if at is None else at
    given = "".join(ch for ch in (code or "") if ch.isdigit())
    return any(hmac.compare_digest(room_code(secret, t - k * CODE_SECONDS), given) for k in range(3))


def code_pass(secret: str, student_id: str, at: float) -> str:
    """Proof that this student had a valid code at this moment. Useless to anyone else."""
    stamp = str(int(at))
    return f"{stamp}.{hmac.new(secret.encode(), f'pass:{student_id}:{stamp}'.encode(), hashlib.sha256).hexdigest()[:32]}"


def pass_is_valid(secret: str, student_id: str, given: Optional[str], at: float, not_before: float = 0) -> bool:
    stamp = (given or "").partition(".")[0]
    if not stamp.isascii() or not stamp.isdigit() or len(stamp) > 12:
        return False
    issued = int(stamp)
    return (max(at - PASS_SECONDS, not_before) <= issued <= at + 1
            and hmac.compare_digest(code_pass(secret, student_id, issued).encode(), given.encode()))


def distance_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    p1, p2 = math.radians(lat1), math.radians(lat2)
    a = (math.sin((p2 - p1) / 2) ** 2
         + math.cos(p1) * math.cos(p2) * math.sin(math.radians(lon2 - lon1) / 2) ** 2)
    return 2 * 6_371_000 * math.asin(min(1.0, math.sqrt(a)))


def locate(
    session: dict,
    locations: list[dict],
    lat: Optional[float],
    lon: Optional[float],
    accuracy: Optional[float],
    ip: Optional[str],
) -> tuple[str, Optional[float]]:
    """
    Where the student is: ('in_class' | 'on_campus' | 'off_campus' | 'unknown', metres).

    GPS counts only as far as its own reported accuracy allows. The campus
    network is a second route in, since GPS is poor indoors.
    """
    place, dist = "unknown", None
    if lat is not None and lon is not None:
        acc = accuracy if accuracy is not None else 100.0
        if session.get("latitude") is not None and session.get("longitude") is not None:
            dist = distance_m(lat, lon, session["latitude"], session["longitude"])
            if acc <= 150 and dist <= session["radius_m"] + min(acc, 40):
                return "in_class", dist
        for loc in locations:
            if loc.get("latitude") is None or loc.get("longitude") is None:
                continue
            if acc <= 500 and distance_m(lat, lon, loc["latitude"], loc["longitude"]) <= loc["radius_m"] + min(acc, 100):
                place = "on_campus"
        if place == "unknown" and acc <= 1000:
            place = "off_campus"

    for loc in locations:
        if ip_in_ranges(ip, loc.get("ip_ranges") or []):
            if loc["kind"] == "room" and loc["id"] == session.get("location_id"):
                return "in_class", dist
            place = "on_campus"
    return place, dist


def place_allowed(mode: str, place: str) -> bool:
    return mode == "none" or place == "in_class" or (mode == "campus" and place == "on_campus")


# ── Sessions ─────────────────────────────────────────────────────────────────

def active_locations() -> list[dict]:
    return get_supabase_admin().table("campus_locations").select("*").eq("is_active", True).execute().data or []


def create_session(data: SessionCreate, user: CurrentUser) -> dict:
    course = authz.assert_course_staff(data.course_id, user)
    sb = get_supabase_admin()
    lat, lon, radius = data.latitude, data.longitude, data.radius_m
    location = None
    if data.location_id:
        location = first(sb.table("campus_locations").select("*").eq("id", data.location_id))
        if not location:
            raise HTTPException(404, "Location not found")
        if lat is None or lon is None:
            lat, lon, radius = location.get("latitude"), location.get("longitude"), location["radius_m"]
    has_network = bool(location and location["kind"] == "room" and location.get("ip_ranges"))
    if data.location_mode == "class" and (lat is None or lon is None) and not has_network:
        raise HTTPException(400, "Set the classroom's position: use your current location or pick a saved room.")
    if data.location_mode == "campus" and not active_locations():
        raise HTTPException(400, "No campus location is set up yet. Ask an admin to add one, or check by classroom.")

    for row in sb.table("attendance_sessions").select("*").eq("course_id", data.course_id).eq("status", "open").execute().data or []:
        if parse_ts(row["closes_at"]) > now():
            raise HTTPException(409, "Attendance is already open for this course. Close it before starting another.")
        close_session(row)

    opened = now()
    return sb.table("attendance_sessions").insert({
        "course_id": data.course_id,
        "created_by": user.id,
        "title": data.title.strip() or f"{course['code']} lecture",
        "location_id": data.location_id,
        "location_mode": data.location_mode,
        "latitude": lat,
        "longitude": lon,
        "radius_m": radius,
        "require_face": data.require_face,
        "require_code": data.require_code,
        "code_secret": secrets.token_hex(16),
        "late_after_minutes": data.late_after_minutes,
        "opened_at": opened.isoformat(),
        "closes_at": (opened + timedelta(minutes=data.duration_minutes)).isoformat(),
    }).execute().data[0]


def load_session(session_id: str) -> dict:
    """A session, closed on the spot if its time has run out."""
    session = first(get_supabase_admin().table("attendance_sessions").select("*").eq("id", session_id))
    if not session:
        raise HTTPException(404, "Attendance session not found")
    if session["status"] == "open" and parse_ts(session["closes_at"]) <= now():
        session = close_session(session)
    return session


def load_for_staff(session_id: str, user: CurrentUser) -> dict:
    session = load_session(session_id)
    authz.assert_course_staff(session["course_id"], user)
    return session


def close_session(session: dict) -> dict:
    """Close it and mark everyone who never checked in as absent."""
    sb = get_supabase_admin()
    closed_at = min(now(), parse_ts(session["closes_at"])).isoformat()
    updated = (
        sb.table("attendance_sessions").update({"status": "closed", "closed_at": closed_at})
        .eq("id", session["id"]).eq("status", "open").execute().data
    )
    absent = [
        {"session_id": session["id"], "student_id": s["id"], "status": "absent", "method": "auto"}
        for s in course_students(session["course_id"])
    ]
    if updated and absent:
        # Keep every record that already exists; only fill the gaps.
        sb.table("attendance_records").upsert(
            absent, on_conflict="session_id,student_id", ignore_duplicates=True
        ).execute()
    return updated[0] if updated else {**session, "status": "closed", "closed_at": closed_at}


def public_session(session: dict, *, staff: bool = False) -> dict:
    keys = ["id", "course_id", "title", "location_mode", "radius_m", "require_face", "require_code",
            "late_after_minutes", "status", "opened_at", "closes_at", "closed_at", "recheck_at"]
    if staff:
        keys += ["location_id", "latitude", "longitude", "created_by"]
    return {k: session.get(k) for k in keys}


def list_sessions(course_id: str, user: CurrentUser) -> list[dict]:
    authz.assert_course_staff(course_id, user)
    sb = get_supabase_admin()
    sessions = (
        sb.table("attendance_sessions").select("*").eq("course_id", course_id)
        .order("opened_at", desc=True).limit(100).execute().data or []
    )
    sessions = [close_session(s) if s["status"] == "open" and parse_ts(s["closes_at"]) <= now() else s for s in sessions]
    records = fetch_in(lambda: sb.table("attendance_records").select("id, session_id, status"), "session_id", [s["id"] for s in sessions])
    out = []
    for s in sessions:
        mine = [r["status"] for r in records if r["session_id"] == s["id"]]
        out.append({**public_session(s, staff=True), "counts": {k: mine.count(k) for k in ("present", "late", "absent", "excused")}})
    return out


def session_detail(session_id: str, user: CurrentUser) -> dict:
    session = load_for_staff(session_id, user)
    sb = get_supabase_admin()
    records = {
        r["student_id"]: r for r in
        fetch_all(lambda: sb.table("attendance_records").select("*").eq("session_id", session_id).order("id"))
    }
    students = {s["id"]: s for s in course_students(session["course_id"])}
    students.update(profiles_by_id(set(records) - set(students)))  # left the course since
    recheck = parse_ts(session.get("recheck_at"))
    roster = []
    for s in students.values():
        r = records.get(s["id"])
        verified = parse_ts(r["last_verified_at"]) if r and r.get("last_verified_at") else None
        roster.append({
            "student": s, "record": r,
            "recheck_missing": bool(recheck and r and r["status"] in ("present", "late") and r["method"] == "self"
                                    and (verified is None or verified < recheck)),
        })
    roster.sort(key=lambda x: (x["student"].get("full_name") or x["student"]["email"]).lower())
    tries = (
        sb.table("attendance_attempts").select("*").eq("session_id", session_id)
        .order("created_at", desc=True).limit(100).execute().data or []
    )
    names = {**students, **profiles_by_id({t["student_id"] for t in tries} - set(students))}
    for t in tries:
        t["student_name"] = (names.get(t["student_id"]) or {}).get("full_name")
    return {"session": public_session(session, staff=True), "roster": roster, "attempts": tries}


def mark_manual(session_id: str, student_id: str, status: str, note: Optional[str], user: CurrentUser) -> dict:
    session = load_for_staff(session_id, user)
    enrollment = authz.get_enrollment(session["course_id"], student_id)
    if not enrollment or enrollment["role"] != "student":
        raise HTTPException(404, "Student not found in this course")
    return get_supabase_admin().table("attendance_records").upsert({
        "session_id": session_id, "student_id": student_id, "status": status, "method": "manual",
        "note": note, "marked_by": user.id, "marked_at": now().isoformat(),
    }, on_conflict="session_id,student_id").execute().data[0]


# ── Student side ─────────────────────────────────────────────────────────────

def _needs_recheck(session: dict, record: dict) -> bool:
    recheck, seen = parse_ts(session.get("recheck_at")), parse_ts(record.get("last_verified_at"))
    return bool(recheck and record["method"] == "self" and (seen is None or seen < recheck))


def active_for_student(user: CurrentUser) -> list[dict]:
    ids = authz.get_user_course_ids(user, role="student")
    if not ids:
        return []
    sb = get_supabase_admin()
    sessions = [
        s for s in fetch_in(lambda: sb.table("attendance_sessions").select("*").eq("status", "open"), "course_id", ids)
        if parse_ts(s["closes_at"]) > now()
    ]
    if not sessions:
        return []
    records = {
        r["session_id"]: r for r in
        fetch_in(lambda: sb.table("attendance_records").select("*").eq("student_id", user.id), "session_id", [s["id"] for s in sessions])
    }
    courses = {c["id"]: c for c in fetch_in(lambda: sb.table("courses").select("id, name, code"), "id", [s["course_id"] for s in sessions])}
    out = []
    for s in sessions:
        r = records.get(s["id"])
        course = courses.get(s["course_id"], {})
        out.append({
            **public_session(s), "course_name": course.get("name"), "course_code": course.get("code"),
            "my_status": r["status"] if r else None,
            "recheck_needed": bool(r and r["status"] in ("present", "late") and _needs_recheck(s, r)),
        })
    return out


def _begin(session_id: str, ip: Optional[str], user: CurrentUser):
    """Who may check in, and how a refused try is logged. (session, existing record, rechecking, refuse)"""
    session = load_session(session_id)
    enrollment = authz.get_enrollment(session["course_id"], user.id)
    if not enrollment or enrollment["role"] != "student":
        raise HTTPException(404, "Attendance session not found")
    if session["status"] != "open":
        raise HTTPException(409, "Attendance for this class has closed.")

    sb = get_supabase_admin()
    existing = first(sb.table("attendance_records").select("*").eq("session_id", session_id).eq("student_id", user.id))
    rechecking = bool(existing and existing["status"] in ("present", "late") and _needs_recheck(session, existing))
    if existing and not rechecking:
        raise HTTPException(409, f"Your attendance is already recorded as {existing['status']}.")

    since = session["recheck_at"] if rechecking else session["opened_at"]
    tries = (
        sb.table("attendance_attempts").select("id").eq("session_id", session_id).eq("student_id", user.id)
        .gte("created_at", since).limit(MAX_FAILED_TRIES).execute().data or []
    )
    if len(tries) >= MAX_FAILED_TRIES:
        raise HTTPException(429, "Too many failed tries. Ask your teacher to mark you.")

    def refuse(reason: str, message: str, detail: str = "") -> HTTPException:
        sb.table("attendance_attempts").insert({
            "session_id": session_id, "student_id": user.id, "reason": reason,
            "detail": detail or message, "ip_address": ip,
        }).execute()
        return HTTPException(400, message)
    return session, existing, rechecking, refuse


def accept_code(session_id: str, code: str, ip: Optional[str], user: CurrentUser) -> str:
    """Swap the code on the class screen for this student's own pass."""
    session, _, _, refuse = _begin(session_id, ip, user)
    if not code_is_valid(session["code_secret"], code):
        raise refuse("wrong_code", "That class code is wrong or has expired. Type the code now on the class screen.")
    return code_pass(session["code_secret"], user.id, time.time())


def check_in(session_id: str, data: CheckIn, ip: Optional[str], user: CurrentUser) -> dict:
    session, existing, rechecking, refuse = _begin(session_id, ip, user)
    sb = get_supabase_admin()
    if session["require_code"] and not code_is_valid(session["code_secret"], data.code) and not pass_is_valid(
        session["code_secret"], user.id, data.code_pass, time.time(),
        parse_ts(session["recheck_at"]).timestamp() if rechecking else 0,
    ):
        raise refuse("wrong_code", "That class code is wrong or has expired. Type the code now on the class screen.")

    place, dist = locate(session, active_locations(), data.latitude, data.longitude, data.accuracy_m, ip)
    if not place_allowed(session["location_mode"], place):
        where = f"{round(dist)} m from the class" if dist is not None else "position unknown"
        if place == "unknown":
            raise refuse("location_unknown", "We could not confirm where you are. Turn on precise location, or join the campus Wi-Fi, and try again.", where)
        needed = "in the classroom" if session["location_mode"] == "class" else "on campus"
        raise refuse("wrong_place", f"You are not {needed}, so attendance was not marked.", f"{place.replace('_', ' ')}, {where}")

    flags: list[str] = []
    face = None
    if session["require_face"]:
        if not data.challenge_passed:
            raise refuse("not_live", "The live face check was not completed. Follow the on-screen steps and try again.")
        ok, face, profile = face_service.verify(user.id, data.descriptors)
        if not ok:
            raise refuse("face_mismatch", "Your face does not match the registered one. Move to better light and try again.", f"distance {face:.2f}")
        if profile["status"] != "approved":
            flags.append("face_not_approved")

    if data.device_id:
        same = (
            sb.table("attendance_records").select("student_id").eq("session_id", session_id)
            .eq("device_id", data.device_id).neq("student_id", user.id).limit(1).execute().data
        )
        if same:
            flags.append("shared_device")

    stamp = now()
    if rechecking:
        row = {**{"last_verified_at": stamp.isoformat(), "place": place, "distance_m": dist, "ip_address": ip},
               "flags": sorted(set(existing.get("flags") or []) | set(flags))}
        return sb.table("attendance_records").update(row).eq("id", existing["id"]).execute().data[0]

    late = stamp > parse_ts(session["opened_at"]) + timedelta(minutes=session["late_after_minutes"])
    return sb.table("attendance_records").upsert({
        "session_id": session_id, "student_id": user.id, "status": "late" if late else "present", "method": "self",
        "face_distance": face, "place": place, "latitude": data.latitude, "longitude": data.longitude,
        "accuracy_m": data.accuracy_m, "distance_m": dist, "ip_address": ip, "device_id": data.device_id,
        "flags": flags, "marked_at": stamp.isoformat(), "last_verified_at": stamp.isoformat(),
    }, on_conflict="session_id,student_id").execute().data[0]


# ── Reports ──────────────────────────────────────────────────────────────────

def percent(statuses: list[str]) -> Optional[int]:
    """Attended / counted. Excused classes do not count either way."""
    counted = [s for s in statuses if s != "excused"]
    if not counted:
        return None
    return round(100 * sum(s in ("present", "late") for s in counted) / len(counted))


def _closed_sessions(course_ids: list[str]) -> list[dict]:
    sb = get_supabase_admin()
    rows = fetch_in(lambda: sb.table("attendance_sessions").select("*"), "course_id", course_ids)
    rows = [close_session(s) if s["status"] == "open" and parse_ts(s["closes_at"]) <= now() else s for s in rows]
    return sorted((s for s in rows if s["status"] == "closed"), key=lambda s: s["opened_at"])


def my_summary(user: CurrentUser) -> list[dict]:
    ids = authz.get_user_course_ids(user, role="student")
    if not ids:
        return []
    sb = get_supabase_admin()
    courses = fetch_in(lambda: sb.table("courses").select("id, name, code, banner_color"), "id", ids)
    sessions = _closed_sessions(ids)
    records = {
        r["session_id"]: r for r in
        fetch_in(lambda: sb.table("attendance_records").select("id, session_id, status, marked_at, place").eq("student_id", user.id),
                 "session_id", [s["id"] for s in sessions])
    }
    out = []
    for c in sorted(courses, key=lambda c: c["name"].lower()):
        rows = [
            {"session_id": s["id"], "title": s["title"], "date": s["opened_at"], "status": records[s["id"]]["status"]}
            for s in reversed(sessions) if s["course_id"] == c["id"] and s["id"] in records
        ]
        statuses = [r["status"] for r in rows]
        out.append({**c, "percent": percent(statuses), "total": len(rows),
                    "attended": sum(s in ("present", "late") for s in statuses), "history": rows[:60]})
    return out


def course_report(course_id: str, user: CurrentUser) -> dict:
    authz.assert_course_staff(course_id, user)
    sb = get_supabase_admin()
    sessions = _closed_sessions([course_id])
    records = fetch_in(lambda: sb.table("attendance_records").select("id, session_id, student_id, status"), "session_id", [s["id"] for s in sessions])
    marks: dict[str, dict[str, str]] = {}
    for r in records:
        marks.setdefault(r["student_id"], {})[r["session_id"]] = r["status"]
    return {
        "sessions": [{"id": s["id"], "title": s["title"], "date": s["opened_at"]} for s in sessions],
        "students": [
            {**s, "marks": marks.get(s["id"], {}), "percent": percent(list(marks.get(s["id"], {}).values()))}
            for s in course_students(course_id)
        ],
    }
