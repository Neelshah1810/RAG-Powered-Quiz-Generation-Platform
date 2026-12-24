"""Academix AI — Proctored exam endpoints."""

from __future__ import annotations

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Request, status

from app.database import get_supabase_admin
from app.dependencies import CurrentUser, get_current_user, require_role
from app.models.exam import (
    EventIn, ExamCreate, ExamUpdate, FaceCheck, GradeAttempt, ImportSet, QuestionsIn, Reinstate, Release, SaveAnswers, StartExam,
)
from app.services import authz, exam_service as svc
from app.services.notice_service import create_system_notice
from app.utils.concurrency import ThreadedRoute, run_async_in_thread
from app.utils.db import fetch_all, now, parse_ts
from app.utils.helpers import format_local_datetime
from app.utils.network import client_ip

router = APIRouter(route_class=ThreadedRoute)
staff = require_role("admin", "teacher")
student = require_role("student")


def _mark_later(tasks: BackgroundTasks, attempt: dict) -> None:
    if attempt["status"] in ("submitted", "terminated"):
        tasks.add_task(run_async_in_thread, svc.suggest_marks, attempt["id"])


# ── Student ──────────────────────────────────────────────────────────────────

@router.get("/mine")
async def my_exams(user: CurrentUser = Depends(student)):
    return svc.list_for_student(user)


@router.post("/{exam_id}/start")
async def start_exam(exam_id: str, data: StartExam, request: Request, user: CurrentUser = Depends(student)):
    return svc.start(exam_id, data.exam_code, data.descriptors, data.challenge_passed, client_ip(request), user)


@router.get("/{exam_id}/result")
async def my_result(exam_id: str, user: CurrentUser = Depends(student)):
    return svc.student_result(exam_id, user)


@router.post("/attempts/{attempt_id}/save")
async def save_answers(attempt_id: str, data: SaveAnswers, user: CurrentUser = Depends(student)):
    return svc.save(attempt_id, data.token, data.answers, user)[1]


@router.post("/attempts/{attempt_id}/submit")
async def submit_exam(attempt_id: str, data: SaveAnswers, tasks: BackgroundTasks, user: CurrentUser = Depends(student)):
    attempt = svc.submit(attempt_id, data.token, data.answers, user)
    _mark_later(tasks, attempt)
    return {"status": attempt["status"]}


@router.post("/attempts/{attempt_id}/events")
async def report_event(attempt_id: str, data: EventIn, tasks: BackgroundTasks, user: CurrentUser = Depends(student)):
    attempt, state = svc.report_event(attempt_id, data.token, data.kind, data.detail, data.snapshot, user)
    _mark_later(tasks, attempt)
    return state


@router.post("/attempts/{attempt_id}/face")
async def check_face(attempt_id: str, data: FaceCheck, tasks: BackgroundTasks, user: CurrentUser = Depends(student)):
    attempt, state = svc.face_check(attempt_id, data.token, data.descriptors, data.snapshot, user)
    _mark_later(tasks, attempt)
    return state


# ── Staff: exams ─────────────────────────────────────────────────────────────

@router.get("/")
async def list_exams(user: CurrentUser = Depends(staff)):
    return svc.list_for_staff(user)


@router.post("/", status_code=status.HTTP_201_CREATED)
async def create_exam(data: ExamCreate, user: CurrentUser = Depends(staff)):
    row = data.model_dump(mode="json")
    if not svc.can_manage(row, user):
        raise HTTPException(403, "Only a teacher of this course (or an admin) can create its exams.")
    return get_supabase_admin().table("exams").insert({**row, "created_by": user.id}).execute().data[0]


@router.get("/{exam_id}")
async def get_exam(exam_id: str, user: CurrentUser = Depends(staff)):
    exam = svc.staff_exam(exam_id, user)
    return {**exam, "settings": svc.settings_of(exam).model_dump(),
            "course_name": svc.course_labels([exam]).get(exam["course_id"] or exam["learning_course_id"]),
            "questions": svc.questions_of(exam_id)}


@router.put("/{exam_id}")
async def update_exam(exam_id: str, data: ExamUpdate, user: CurrentUser = Depends(staff)):
    svc.staff_exam(exam_id, user)
    return get_supabase_admin().table("exams").update({**data.model_dump(mode="json"), "updated_at": now().isoformat()}).eq("id", exam_id).execute().data[0]


@router.delete("/{exam_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_exam(exam_id: str, user: CurrentUser = Depends(staff)):
    svc.staff_exam(exam_id, user)
    get_supabase_admin().table("exams").delete().eq("id", exam_id).execute()


@router.put("/{exam_id}/questions")
async def set_questions(exam_id: str, data: QuestionsIn, user: CurrentUser = Depends(staff)):
    return svc.replace_questions(svc.staff_exam(exam_id, user), data.questions)


@router.get("/{exam_id}/papers")
async def importable_papers(exam_id: str, user: CurrentUser = Depends(staff)):
    """Paper Style papers of the same class that can be turned into this exam."""
    exam = svc.staff_exam(exam_id, user)
    if not exam["course_id"]:
        return []
    return fetch_all(
        lambda: get_supabase_admin().table("generated_sets").select("id, exam_type, status, total_marks, topic_tags, created_at")
        .eq("course_id", exam["course_id"]).eq("mode", "paper_style").in_("status", ["draft", "approved"]).order("created_at", desc=True)
    )


@router.post("/{exam_id}/import")
async def import_paper(exam_id: str, data: ImportSet, user: CurrentUser = Depends(staff)):
    """The paper's questions in exam form, for the editor (nothing is saved yet)."""
    exam = svc.staff_exam(exam_id, user)
    paper = authz.assert_set_access(data.set_id, user, require_staff=True)
    if paper["course_id"] != exam["course_id"]:
        raise HTTPException(404, "Generated set not found")
    rows = fetch_all(lambda: get_supabase_admin().table("generated_questions").select("*").eq("set_id", data.set_id).order("question_order").order("id"))
    return [q.row() for q in svc.from_generated(rows)]


@router.post("/{exam_id}/publish")
async def publish_exam(exam_id: str, user: CurrentUser = Depends(staff)):
    exam = svc.staff_exam(exam_id, user)
    if exam["status"] == "published":
        return exam
    if not svc.questions_of(exam_id):
        raise HTTPException(400, "Add at least one question before publishing.")
    if parse_ts(exam["ends_at"]) <= now():
        raise HTTPException(400, "The exam's end time has already passed. Change the schedule first.")
    exam = get_supabase_admin().table("exams").update({"status": "published", "updated_at": now().isoformat()}).eq("id", exam_id).execute().data[0]
    svc.ensure_candidates(exam_id, [s["id"] for s in svc.eligible_students(exam)])
    if exam["course_id"]:
        await create_system_notice(
            title=f"Exam: {exam['title']}",
            body=(f"Opens {format_local_datetime(exam['starts_at'])} and closes {format_local_datetime(exam['ends_at'])}. "
                  f"You have {exam['duration_minutes']} minutes once you start. Find your personal exam ID under Exams, "
                  "and register your Face ID beforehand if you have not done so."),
            notice_type="event", course_id=exam["course_id"], posted_by=user.id, target_roles=["student"],
        )
    return exam


@router.post("/{exam_id}/unpublish")
async def unpublish_exam(exam_id: str, user: CurrentUser = Depends(staff)):
    svc.staff_exam(exam_id, user)
    sb = get_supabase_admin()
    if sb.table("exam_attempts").select("id").eq("exam_id", exam_id).limit(1).execute().data:
        raise HTTPException(409, "Students have already started this exam.")
    return sb.table("exams").update({"status": "draft"}).eq("id", exam_id).execute().data[0]


@router.post("/{exam_id}/release")
async def release_results(exam_id: str, data: Release, user: CurrentUser = Depends(staff)):
    exam = svc.staff_exam(exam_id, user)
    if data.released and any(r["attempt"] and r["attempt"]["needs_marking"] for r in svc.monitor(exam)):
        raise HTTPException(409, "Some answers still need marking. Confirm their marks before releasing results.")
    return get_supabase_admin().table("exams").update({"results_released": data.released}).eq("id", exam_id).execute().data[0]


# ── Staff: live view and marking ─────────────────────────────────────────────

@router.get("/{exam_id}/monitor")
async def monitor_exam(exam_id: str, user: CurrentUser = Depends(staff)):
    return svc.monitor(svc.staff_exam(exam_id, user))


@router.get("/attempts/{attempt_id}")
async def attempt_detail(attempt_id: str, user: CurrentUser = Depends(staff)):
    return svc.attempt_detail(attempt_id, user)


@router.post("/attempts/{attempt_id}/grade")
async def grade_attempt(attempt_id: str, data: GradeAttempt, user: CurrentUser = Depends(staff)):
    attempt = svc.grade(attempt_id, data.marks, user)
    return {"status": attempt["status"], "score": attempt["score"], "max_score": attempt["max_score"]}


@router.post("/attempts/{attempt_id}/suggest", status_code=status.HTTP_204_NO_CONTENT)
async def suggest_marks(attempt_id: str, user: CurrentUser = Depends(staff)):
    svc.staff_attempt(attempt_id, user)
    await svc.suggest_marks(attempt_id)


@router.post("/attempts/{attempt_id}/reinstate", status_code=status.HTTP_204_NO_CONTENT)
async def reinstate(attempt_id: str, data: Reinstate, user: CurrentUser = Depends(staff)):
    svc.reinstate(attempt_id, data.extra_minutes, user)


@router.post("/attempts/{attempt_id}/end", status_code=status.HTTP_204_NO_CONTENT)
async def end_attempt(attempt_id: str, tasks: BackgroundTasks, user: CurrentUser = Depends(staff)):
    _, attempt = svc.staff_attempt(attempt_id, user)
    if attempt["status"] != "in_progress":
        raise HTTPException(409, "This attempt has already ended.")
    _mark_later(tasks, svc.finish(attempt, "terminated", "Ended by the teacher"))
