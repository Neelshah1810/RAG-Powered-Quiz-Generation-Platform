"""
Academix AI — Online courses.

Two kinds: courses built here lesson by lesson, and links to outside courses
(Coursera, NPTEL, YouTube…). Outside sites do not share a learner's progress,
so for those the student reports it and staff confirm the certificate.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status

from app.database import get_supabase_admin
from app.dependencies import CurrentUser, get_current_user, require_role
from app.models.learning import (
    ExternalProgress, LearningCourseIn, LessonIn, Publish, QuizAnswers, ReviewCertificate,
)
from app.services import authz
from app.utils.concurrency import ThreadedRoute
from app.utils.db import fetch_all, fetch_in, first, now, profiles_by_id

router = APIRouter(route_class=ThreadedRoute)
staff = require_role("admin", "teacher")
student = require_role("student")


def _sb():
    return get_supabase_admin()


def _manages(course: dict, user: CurrentUser) -> bool:
    return user.is_admin or (user.role == "teacher" and (
        course["created_by"] == user.id or bool(course["course_id"] and authz.is_course_teacher(course["course_id"], user))))


def _course(course_id: str) -> dict:
    course = first(_sb().table("learning_courses").select("*").eq("id", course_id))
    if not course:
        raise HTTPException(404, "Course not found")
    return course


def _managed(course_id: str, user: CurrentUser) -> dict:
    course = _course(course_id)
    if not _manages(course, user):
        raise HTTPException(403, "Only the course's author or an admin can change it.")
    return course


def _visible(course: dict, user: CurrentUser) -> bool:
    if _manages(course, user):
        return True
    return course["status"] == "published" and (
        not course["course_id"] or authz.get_enrollment(course["course_id"], user.id) is not None)


def _enrollment(course_id: str, user: CurrentUser) -> Optional[dict]:
    return first(_sb().table("learning_enrollments").select("*").eq("learning_course_id", course_id).eq("student_id", user.id))


def _lessons(course_id: str) -> list[dict]:
    return fetch_all(lambda: _sb().table("learning_lessons").select("*").eq("learning_course_id", course_id).order("position").order("id"))


def _joined(course_id: str, user: CurrentUser) -> tuple[dict, dict]:
    course = _course(course_id)
    enrollment = _enrollment(course_id, user)
    if not _visible(course, user) or not enrollment:
        raise HTTPException(404, "Join this course first")
    return course, enrollment


# ── Browse ───────────────────────────────────────────────────────────────────

@router.get("/courses")
async def list_courses(user: CurrentUser = Depends(get_current_user)):
    courses = fetch_all(lambda: _sb().table("learning_courses").select("*").order("created_at", desc=True).order("id"))
    mine = set(authz.get_user_course_ids(user))
    teaches = set(authz.get_user_course_ids(user, role="teacher")) if user.role == "teacher" else set()

    def manages(c: dict) -> bool:
        return user.is_admin or (user.role == "teacher" and (c["created_by"] == user.id or c["course_id"] in teaches))
    shown = [c for c in courses if manages(c) or (c["status"] == "published" and (not c["course_id"] or c["course_id"] in mine))]
    ids = [c["id"] for c in shown]
    lessons = fetch_in(lambda: _sb().table("learning_lessons").select("id, learning_course_id"), "learning_course_id", ids)
    joined = fetch_in(lambda: _sb().table("learning_enrollments").select("*"), "learning_course_id", ids)
    names = {c["id"]: c["name"] for c in fetch_in(lambda: _sb().table("courses").select("id, name"), "id", [c["course_id"] for c in shown if c["course_id"]])}
    for c in shown:
        here = [e for e in joined if e["learning_course_id"] == c["id"]]
        c |= {
            "can_manage": manages(c), "class_name": names.get(c["course_id"]),
            "lesson_count": sum(l["learning_course_id"] == c["id"] for l in lessons),
            "learner_count": len(here), "enrollment": next((e for e in here if e["student_id"] == user.id), None),
        }
        if c["can_manage"]:
            c["to_review"] = sum(e["review_status"] == "pending" for e in here)
    return shown


@router.get("/courses/{course_id}")
async def get_course(course_id: str, user: CurrentUser = Depends(get_current_user)):
    course = _course(course_id)
    if not _visible(course, user):
        raise HTTPException(404, "Course not found")
    manages, enrollment = _manages(course, user), _enrollment(course_id, user)
    lessons = _lessons(course_id)
    progress = {p["lesson_id"]: p for p in fetch_in(
        lambda: _sb().table("learning_progress").select("*").eq("student_id", user.id), "lesson_id", [l["id"] for l in lessons])}
    for l in lessons:
        p = progress.get(l["id"])
        l["done"] = bool(p and p["completed_at"])
        l["score"] = p["score"] if p else None
        if not manages:
            l["quiz"] = [{"prompt": q["prompt"], "options": q["options"]} for q in l["quiz"]]
            if not enrollment:  # outline only until the student joins
                l["content"], l["url"], l["quiz"] = None, None, []
    exams = _sb().table("exams").select("id, title, starts_at, ends_at, status").eq("learning_course_id", course_id).order("starts_at").execute().data or []
    return {**course, "can_manage": manages, "enrollment": enrollment, "lessons": lessons,
            "exams": [e for e in exams if manages or e["status"] == "published"]}


# ── Build ────────────────────────────────────────────────────────────────────

def _check_class(data: LearningCourseIn, user: CurrentUser) -> None:
    if data.course_id:
        authz.assert_course_staff(data.course_id, user)


@router.post("/courses", status_code=status.HTTP_201_CREATED)
async def create_course(data: LearningCourseIn, user: CurrentUser = Depends(staff)):
    _check_class(data, user)
    return _sb().table("learning_courses").insert({**data.model_dump(), "created_by": user.id}).execute().data[0]


@router.put("/courses/{course_id}")
async def update_course(course_id: str, data: LearningCourseIn, user: CurrentUser = Depends(staff)):
    course = _managed(course_id, user)
    if data.kind != course["kind"]:
        raise HTTPException(400, "A course cannot change between built-here and outside. Create a new one instead.")
    if data.course_id != course["course_id"]:
        _check_class(data, user)
    return _sb().table("learning_courses").update({**data.model_dump(), "updated_at": now().isoformat()}).eq("id", course_id).execute().data[0]


@router.post("/courses/{course_id}/publish")
async def publish_course(course_id: str, data: Publish, user: CurrentUser = Depends(staff)):
    course = _managed(course_id, user)
    if data.published and course["kind"] == "internal" and not _lessons(course_id):
        raise HTTPException(400, "Add at least one lesson before publishing.")
    return _sb().table("learning_courses").update({"status": "published" if data.published else "draft"}).eq("id", course_id).execute().data[0]


@router.delete("/courses/{course_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_course(course_id: str, user: CurrentUser = Depends(staff)):
    _managed(course_id, user)
    _sb().table("learning_courses").delete().eq("id", course_id).execute()


def _own_lesson(course_id: str, lesson_id: str) -> dict:
    lesson = first(_sb().table("learning_lessons").select("*").eq("id", lesson_id).eq("learning_course_id", course_id))
    if not lesson:
        raise HTTPException(404, "Lesson not found")
    return lesson


@router.post("/courses/{course_id}/lessons", status_code=status.HTTP_201_CREATED)
async def add_lesson(course_id: str, data: LessonIn, user: CurrentUser = Depends(staff)):
    if _managed(course_id, user)["kind"] != "internal":
        raise HTTPException(400, "Lessons can only be added to a course built here.")
    row = _sb().table("learning_lessons").insert({**data.model_dump(), "learning_course_id": course_id}).execute().data[0]
    _recount_all(course_id)
    return row


@router.put("/courses/{course_id}/lessons/{lesson_id}")
async def update_lesson(course_id: str, lesson_id: str, data: LessonIn, user: CurrentUser = Depends(staff)):
    _managed(course_id, user)
    _own_lesson(course_id, lesson_id)
    return _sb().table("learning_lessons").update(data.model_dump()).eq("id", lesson_id).execute().data[0]


@router.delete("/courses/{course_id}/lessons/{lesson_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_lesson(course_id: str, lesson_id: str, user: CurrentUser = Depends(staff)):
    _managed(course_id, user)
    _own_lesson(course_id, lesson_id)
    _sb().table("learning_lessons").delete().eq("id", lesson_id).execute()
    _recount_all(course_id)


# ── Learn ────────────────────────────────────────────────────────────────────

def _recount(course_id: str, student_id: str, lesson_ids: list[str]) -> dict:
    """Progress is always derived from finished lessons, never sent by the browser."""
    done = fetch_in(lambda: _sb().table("learning_progress").select("id, lesson_id").eq("student_id", student_id).not_.is_("completed_at", "null"), "lesson_id", lesson_ids)
    percent = int(100 * len(done) / len(lesson_ids)) if lesson_ids else 0
    current = first(_sb().table("learning_enrollments").select("completed_at").eq("learning_course_id", course_id).eq("student_id", student_id))
    completed = ((current or {}).get("completed_at") or now().isoformat()) if percent == 100 else None
    return _sb().table("learning_enrollments").update({
        "progress_percent": percent, "completed_at": completed,
    }).eq("learning_course_id", course_id).eq("student_id", student_id).execute().data[0]


def _recount_all(course_id: str) -> None:
    lesson_ids = [l["id"] for l in _lessons(course_id)]
    for e in fetch_all(lambda: _sb().table("learning_enrollments").select("id, student_id").eq("learning_course_id", course_id).order("id")):
        _recount(course_id, e["student_id"], lesson_ids)


@router.post("/courses/{course_id}/join")
async def join_course(course_id: str, user: CurrentUser = Depends(student)):
    course = _course(course_id)
    if not _visible(course, user):
        raise HTTPException(404, "Course not found")
    _sb().table("learning_enrollments").upsert(
        {"learning_course_id": course_id, "student_id": user.id}, on_conflict="learning_course_id,student_id", ignore_duplicates=True,
    ).execute()
    return _enrollment(course_id, user)


def _save_progress(lesson: dict, user: CurrentUser, *, done: bool, score: Optional[int]) -> None:
    old = first(_sb().table("learning_progress").select("*").eq("lesson_id", lesson["id"]).eq("student_id", user.id)) or {}
    stamp = now().isoformat()
    _sb().table("learning_progress").upsert({
        "lesson_id": lesson["id"], "student_id": user.id, "attempts": (old.get("attempts") or 0) + 1, "updated_at": stamp,
        "score": max(score, old.get("score") or 0) if score is not None else None,
        "completed_at": old.get("completed_at") or (stamp if done else None),
    }, on_conflict="lesson_id,student_id").execute()
    _sb().table("learning_enrollments").update({"last_activity_at": stamp}).eq("learning_course_id", lesson["learning_course_id"]).eq("student_id", user.id).execute()


@router.post("/courses/{course_id}/lessons/{lesson_id}/complete")
async def complete_lesson(course_id: str, lesson_id: str, user: CurrentUser = Depends(student)):
    _joined(course_id, user)
    lesson = _own_lesson(course_id, lesson_id)
    if lesson["kind"] == "quiz":
        raise HTTPException(400, "Answer the exercise to complete this lesson.")
    _save_progress(lesson, user, done=True, score=None)
    return _recount(course_id, user.id, [l["id"] for l in _lessons(course_id)])


@router.post("/courses/{course_id}/lessons/{lesson_id}/quiz")
async def answer_quiz(course_id: str, lesson_id: str, data: QuizAnswers, user: CurrentUser = Depends(student)):
    _joined(course_id, user)
    lesson = _own_lesson(course_id, lesson_id)
    if lesson["kind"] != "quiz":
        raise HTTPException(400, "This lesson has no exercise.")
    quiz = lesson["quiz"]
    if len(data.answers) != len(quiz):
        raise HTTPException(400, "Answer every question first.")
    right = [a == q["correct"] for a, q in zip(data.answers, quiz)]
    score = round(100 * sum(right) / len(quiz))
    passed = score >= lesson["pass_percent"]
    _save_progress(lesson, user, done=passed, score=score)
    return {
        "score": score, "passed": passed, "pass_percent": lesson["pass_percent"],
        # The key is only shown after passing, so a retry still means something.
        "results": [{"right": ok, **({"correct": q["correct"], "explanation": q.get("explanation")} if passed else {})} for ok, q in zip(right, quiz)],
        "enrollment": _recount(course_id, user.id, [l["id"] for l in _lessons(course_id)]),
    }


@router.post("/courses/{course_id}/external-progress")
async def external_progress(course_id: str, data: ExternalProgress, user: CurrentUser = Depends(student)):
    course, enrollment = _joined(course_id, user)
    if course["kind"] != "external":
        raise HTTPException(400, "Progress in this course is tracked automatically.")
    if enrollment["review_status"] == "approved":
        raise HTTPException(409, "This course is already confirmed as completed.")
    if data.progress_percent == 100 and not data.certificate_url:
        raise HTTPException(400, "Add the link to your certificate to finish the course.")
    return _sb().table("learning_enrollments").update({
        "progress_percent": data.progress_percent, "certificate_url": data.certificate_url,
        "review_status": "pending" if data.progress_percent == 100 else "none", "review_note": None,
        "last_activity_at": now().isoformat(),
    }).eq("id", enrollment["id"]).execute().data[0]


# ── Follow learners ──────────────────────────────────────────────────────────

@router.get("/courses/{course_id}/learners")
async def learners(course_id: str, user: CurrentUser = Depends(staff)):
    _managed(course_id, user)
    rows = fetch_all(lambda: _sb().table("learning_enrollments").select("*").eq("learning_course_id", course_id).order("enrolled_at").order("id"))
    people = profiles_by_id(r["student_id"] for r in rows)
    return [{**r, "student": people.get(r["student_id"])} for r in rows]


@router.post("/courses/{course_id}/learners/{student_id}/review")
async def review_certificate(course_id: str, student_id: str, data: ReviewCertificate, user: CurrentUser = Depends(staff)):
    _managed(course_id, user)
    rows = _sb().table("learning_enrollments").update({
        "review_status": "approved" if data.approve else "rejected", "review_note": data.note, "reviewed_by": user.id,
        "completed_at": now().isoformat() if data.approve else None,
    }).eq("learning_course_id", course_id).eq("student_id", student_id).eq("review_status", "pending").execute().data
    if not rows:
        raise HTTPException(404, "There is no certificate waiting for review.")
    return rows[0]
