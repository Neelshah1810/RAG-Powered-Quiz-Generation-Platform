"""
Attendance, exams and online courses end to end, against a throwaway Postgres
+ PostgREST. Skipped unless TEST_STACK=1 and SUPABASE_* point at that stack:
it creates users directly in auth.users, so never aim it at a real project.
"""

import os
import random
import time
import uuid
from datetime import datetime, timedelta, timezone

import pytest

if os.environ.get("TEST_STACK") != "1" or "127.0.0.1" not in os.environ.get("SUPABASE_URL", ""):
    pytest.skip("needs the local test stack", allow_module_level=True)

import pg8000.dbapi
from fastapi.testclient import TestClient
from jose import jwt

from app.main import app
from app.services import attendance_service, exam_service

client = TestClient(app)
PHOTO = "data:image/jpeg;base64,/9j/4AAQ"


def iso(minutes):
    return (datetime.now(timezone.utc) + timedelta(minutes=minutes)).isoformat()


class As:
    def __init__(self, uid):
        self.id = uid
        self.h = {"Authorization": "Bearer " + jwt.encode(
            {"sub": uid, "aud": "authenticated", "exp": 2_000_000_000}, os.environ["SUPABASE_JWT_SECRET"])}

    def __call__(self, method, path, body=None, expect=200, headers=None):
        r = client.request(method, "/api" + path, json=body, headers={**self.h, **(headers or {})})
        assert r.status_code == expect, f"{method} {path}: {r.status_code} {r.text}"
        return r.json() if r.content else None


@pytest.fixture(scope="module")
def world():
    db = pg8000.dbapi.connect(user="postgres", host="127.0.0.1", port=55432, database="t")
    cur = db.cursor()

    def user(role):
        uid = str(uuid.uuid4())
        cur.execute("insert into auth.users(id,email) values(%s,%s)", (uid, f"{uid}@t.t"))
        cur.execute("insert into profiles(id,email,full_name,role) values(%s,%s,%s,%s)", (uid, f"{uid}@t.t", f"{role} {uid[:4]}", role))
        return As(uid)
    w = {"admin": user("admin"), "teacher": user("teacher"), "other": user("teacher"),
         "s1": user("student"), "s2": user("student"), "s3": user("student"), "outsider": user("student")}
    cid = str(uuid.uuid4())
    cur.execute("insert into courses(id,name,code) values(%s,'Blockchain',%s)", (cid, cid[:8]))
    for k, role in (("teacher", "teacher"), ("s1", "student"), ("s2", "student"), ("s3", "student")):
        cur.execute("insert into enrollments(user_id,course_id,role) values(%s,%s,%s)", (w[k].id, cid, role))
    db.commit()
    rng = random.Random()
    w["faces"] = {k: [rng.uniform(-0.15, 0.15) for _ in range(128)] for k in ("s1", "s2", "outsider")}
    w |= {"course": cid, "db": db, "cur": cur}
    return w


def scans(face, n=3):
    return [[x + random.uniform(-0.01, 0.01) for x in face] for _ in range(n)]


def enroll(w, who):
    return w[who]("POST", "/attendance/face/me", {"descriptors": scans(w["faces"][who], 5), "photo": PHOTO, "consent": True}, 201)


def test_1_face_id(world):
    w = world
    body = {"descriptors": scans(w["faces"]["s1"], 5), "photo": PHOTO, "consent": False}
    w["s1"]("POST", "/attendance/face/me", body, 400)
    assert enroll(w, "s1")["status"] == "pending"
    w["s1"]("POST", "/attendance/face/me", {**body, "consent": True}, 409)
    # The same face on a second account is refused.
    w["outsider"]("POST", "/attendance/face/me", {**body, "consent": True}, 409)
    assert enroll(w, "s2")["enrolled"]
    assert "descriptors" not in w["s1"]("GET", "/attendance/face/me")
    w["s1"]("GET", "/attendance/face/profiles", None, 403)
    assert len(w["teacher"]("GET", "/attendance/face/profiles")) == 2
    assert w["other"]("GET", "/attendance/face/profiles") == []
    w["other"]("POST", f"/attendance/face/profiles/{w['s1'].id}/review", {"approve": True}, 404)
    w["teacher"]("POST", f"/attendance/face/profiles/{w['s1'].id}/review", {"approve": True}, 204)
    assert w["s1"]("GET", "/attendance/face/me")["status"] == "approved"


def test_2_attendance(world):
    w, t, s1, s2 = world, world["teacher"], world["s1"], world["s2"]
    t("POST", "/attendance/locations", {"name": "x", "ip_ranges": ["103.1.1.0/24"]}, 403)
    w["admin"]("POST", "/attendance/locations", {"name": "x"}, 400)
    w["admin"]("POST", "/attendance/locations", {"name": "x", "ip_ranges": ["nope"]}, 422)
    w["admin"]("POST", "/attendance/locations", {"name": "Main campus", "latitude": 23.035, "longitude": 72.546, "radius_m": 400, "ip_ranges": ["103.1.1.0/24"]}, 201)

    new = {"course_id": w["course"], "latitude": 23.035, "longitude": 72.546}
    w["other"]("POST", "/attendance/sessions", new, 403)
    t("POST", "/attendance/sessions", {"course_id": w["course"]}, 400)
    ses = t("POST", "/attendance/sessions", new, 201)
    assert "code_secret" not in ses
    t("POST", "/attendance/sessions", new, 409)
    sid = ses["id"]
    s1("GET", f"/attendance/sessions/{sid}/code", None, 403)
    code = t("GET", f"/attendance/sessions/{sid}/code")["code"]
    assert [x["id"] for x in s1("GET", "/attendance/active")] == [sid] and w["outsider"]("GET", "/attendance/active") == []

    ok = {"code": code, "descriptors": scans(w["faces"]["s1"]), "challenge_passed": True,
          "latitude": 23.0351, "longitude": 72.546, "accuracy_m": 20, "device_id": "phone"}
    url = f"/attendance/sessions/{sid}/check-in"
    w["outsider"]("POST", url, ok, 404)
    s1("POST", url, {**ok, "code": "000000" if code != "000000" else "111111"}, 400)
    s1("POST", url, {**ok, "latitude": 23.2}, 400)
    s1("POST", url, {**ok, "latitude": None, "longitude": None}, 400)
    s1("POST", url, {**ok, "latitude": 23.2}, 400, {"X-Real-IP": "103.1.1.9"})  # campus, but not the class
    s1("POST", url, {**ok, "descriptors": scans(w["faces"]["s2"])}, 400)
    s1("POST", url, {**ok, "challenge_passed": False}, 400)
    # The code can be handed in before the scan; the pass is personal and for this student only.
    s1("POST", f"/attendance/sessions/{sid}/code", {"code": "12"}, 400)
    w["outsider"]("POST", f"/attendance/sessions/{sid}/code", {"code": code}, 404)
    mine = s1("POST", f"/attendance/sessions/{sid}/code", {"code": t("GET", f"/attendance/sessions/{sid}/code")["code"]})["code_pass"]
    s2("POST", url, {**ok, "code": None, "code_pass": mine, "descriptors": scans(w["faces"]["s2"])}, 400)
    assert s1("POST", url, {**ok, "code": None, "code_pass": mine})["status"] == "present"
    s1("POST", url, ok, 409)
    s2("POST", url, {**ok, "descriptors": scans(w["faces"]["s2"])})  # same phone
    w["s3"]("POST", url, ok, 409)  # never registered a face

    detail = t("GET", f"/attendance/sessions/{sid}")
    recs = {r["student"]["id"]: r["record"] for r in detail["roster"]}
    assert recs[s1.id]["flags"] == [] and set(recs[s2.id]["flags"]) == {"face_not_approved", "shared_device"}
    assert {a["reason"] for a in detail["attempts"]} == {"wrong_code", "wrong_place", "location_unknown", "face_mismatch", "not_live"}

    t("POST", f"/attendance/sessions/{sid}/recheck")
    assert s1("GET", "/attendance/active")[0]["recheck_needed"]
    time.sleep(1.1)
    s1("POST", url, {**ok, "code": t("GET", f"/attendance/sessions/{sid}/code")["code"], "descriptors": scans(w["faces"]["s1"])})
    assert not s1("GET", "/attendance/active")[0]["recheck_needed"]
    missing = {r["student"]["id"]: r["recheck_missing"] for r in t("GET", f"/attendance/sessions/{sid}")["roster"]}
    assert not missing[s1.id] and missing[s2.id]

    t("POST", f"/attendance/sessions/{sid}/close")
    s1("POST", url, ok, 409)
    recs = {r["student"]["id"]: r["record"]["status"] for r in t("GET", f"/attendance/sessions/{sid}")["roster"]}
    assert recs == {s1.id: "present", s2.id: "present", w["s3"].id: "absent"}
    t("PUT", f"/attendance/sessions/{sid}/records/{w['s3'].id}", {"status": "excused", "note": "ill"})
    t("PUT", f"/attendance/sessions/{sid}/records/{w['outsider'].id}", {"status": "present"}, 404)
    assert s1("GET", "/attendance/me")[0]["percent"] == 100 and w["s3"]("GET", "/attendance/me")[0]["percent"] is None
    assert len(t("GET", f"/attendance/courses/{w['course']}/report")["students"]) == 3
    assert t("GET", f"/attendance/sessions?course_id={w['course']}")[0]["counts"]["present"] == 2


def test_3_expired_session_closes_itself(world):
    w = world
    ses = w["teacher"]("POST", "/attendance/sessions", {"course_id": w["course"], "location_mode": "none"}, 201)
    w["cur"].execute("update attendance_sessions set closes_at=now()-interval '1 minute' where id=%s", (ses["id"],))
    w["db"].commit()
    assert w["s1"]("GET", "/attendance/active") == []
    assert w["s1"]("GET", "/attendance/me")[0]["percent"] == 50


QUESTIONS = [
    {"type": "mcq", "prompt": "2+2?", "options": ["3", "4"], "correct": [1], "marks": 2, "negative_marks": 1},
    {"type": "multi", "prompt": "primes", "options": ["2", "3", "4"], "correct": [0, 1], "marks": 2},
    {"type": "true_false", "prompt": "sky is blue", "correct": [0], "marks": 1},
    {"type": "short", "prompt": "Define hash", "model_answer": "KEYWORD", "marks": 3},
    {"type": "coding", "prompt": "double it", "marks": 5, "tests": [{"input": "2", "expected": "4"}, {"input": "HIDDEN_IN", "expected": "HIDDEN_OUT", "hidden": True}]},
]


def make_exam(w, questions=QUESTIONS, **settings):
    t = w["teacher"]
    ex = t("POST", "/exams/", {"course_id": w["course"], "title": "Mid", "starts_at": iso(-1), "ends_at": iso(60), "duration_minutes": 30, "settings": settings}, 201)
    t("PUT", f"/exams/{ex['id']}/questions", {"questions": questions})
    t("POST", f"/exams/{ex['id']}/publish")
    return ex["id"]


def begin(w, eid, who="s1", expect=200, **over):
    code = next(e["exam_code"] for e in w[who]("GET", "/exams/mine") if e["id"] == eid)
    body = {"exam_code": code, "descriptors": scans(w["faces"][who]), "challenge_passed": True, **over}
    return w[who]("POST", f"/exams/{eid}/start", body, expect)


def by_prompt(sheet):
    return {q["prompt"]: q["id"] for q in sheet["questions"]}


def test_4_exam_happy_path(world, monkeypatch):
    w, t, s1 = world, world["teacher"], world["s1"]

    async def fake_llm(**kw):
        return {"marks": 99, "feedback": "ok"}
    from app.services.rag import llm
    monkeypatch.setattr(llm, "complete_json", fake_llm)

    draft = t("POST", "/exams/", {"course_id": w["course"], "title": "D", "starts_at": iso(0), "ends_at": iso(9)}, 201)
    t("POST", f"/exams/{draft['id']}/publish", None, 400)
    assert draft["id"] not in [e["id"] for e in s1("GET", "/exams/mine")]
    begin_code = {"exam_code": "x", "descriptors": [], "challenge_passed": True}
    s1("POST", f"/exams/{draft['id']}/start", begin_code, 404)
    w["other"]("GET", f"/exams/{draft['id']}", None, 404)
    s1("GET", f"/exams/{draft['id']}", None, 403)
    w["other"]("POST", "/exams/", {"course_id": w["course"], "title": "D", "starts_at": iso(0), "ends_at": iso(9)}, 403)
    t("DELETE", f"/exams/{draft['id']}", None, 204)

    eid = make_exam(w)
    codes = {next(e["exam_code"] for e in w[k]("GET", "/exams/mine") if e["id"] == eid) for k in ("s1", "s2", "s3")}
    assert len(codes) == 3
    begin(w, eid, exam_code="EX-AAAA-AAAA", expect=400)
    begin(w, eid, descriptors=scans(w["faces"]["s2"]), expect=400)
    begin(w, eid, challenge_passed=False, expect=400)
    sheet = begin(w, eid)
    text = str(sheet)
    assert "KEYWORD" not in text and "HIDDEN_" not in text and "'correct'" not in text
    a, tok, ids = sheet["attempt"]["id"], sheet["attempt"]["token"], by_prompt(sheet)
    t("PUT", f"/exams/{eid}/questions", {"questions": QUESTIONS}, 409)
    s1("POST", f"/exams/attempts/{a}/save", {"token": "bad", "answers": {}}, 409)
    w["s2"]("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {}}, 404)
    s1("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {ids["2+2?"]: {"choice": [0]}, str(uuid.uuid4()): {"text": "x"}}})
    s1("POST", f"/exams/attempts/{a}/submit", {"token": tok, "answers": {
        ids["2+2?"]: {"choice": [1]}, ids["primes"]: {"choice": [0]}, ids["sky is blue"]: {"choice": [0]},
        ids["Define hash"]: {"text": "a digest"}, ids["double it"]: {"code": "print(int(input())*2)"}}})
    begin(w, eid, expect=409)
    s1("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {ids["2+2?"]: {"choice": [0]}}})  # ignored

    d = t("GET", f"/exams/attempts/{a}")
    got = {q["prompt"]: q["response"] for q in d["questions"]}
    assert got["2+2?"]["marks"] == 2 and got["primes"]["marks"] == 0 and got["sky is blue"]["marks"] == 1
    assert got["Define hash"]["graded_by"] == "ai" and got["Define hash"]["marks"] == 3  # capped at the maximum
    assert "session_token" not in d["attempt"]
    assert s1("GET", f"/exams/{eid}/result")["attempt"]["result"] is None
    t("POST", f"/exams/{eid}/release", {"released": True}, 409)
    t("POST", f"/exams/attempts/{a}/grade", {"marks": {ids["Define hash"]: {"marks": 4}}}, 400)
    r = t("POST", f"/exams/attempts/{a}/grade", {"marks": {ids["Define hash"]: {"marks": 2.5}, ids["double it"]: {"marks": 5, "feedback": "good"}}})
    assert r == {"status": "graded", "score": 10.5, "max_score": 13}
    t("POST", f"/exams/{eid}/release", {"released": True})
    res = s1("GET", f"/exams/{eid}/result")
    assert res["attempt"]["result"]["passed"] and res["questions"] == []  # key hidden while others may sit it
    w["cur"].execute("update exams set starts_at=now()-interval '2 hour', ends_at=now()-interval '1 minute' where id=%s", (eid,))
    w["db"].commit()
    assert len(s1("GET", f"/exams/{eid}/result")["questions"]) == 5


def cool(w, attempt):
    w["cur"].execute("update exam_attempts set last_violation_at=now()-interval '1 minute' where id=%s", (attempt,))
    w["db"].commit()


def test_5_leaving_warns_then_ends(world):
    w, t, s1 = world, world["teacher"], world["s1"]
    eid = make_exam(w, QUESTIONS[:3])
    sheet = begin(w, eid)
    a, tok, ids = sheet["attempt"]["id"], sheet["attempt"]["token"], by_prompt(sheet)
    s1("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {ids["2+2?"]: {"choice": [1]}}})
    ev = lambda kind, expect=200, **k: s1("POST", f"/exams/attempts/{a}/events", {"token": tok, "kind": kind, **k}, expect)  # noqa: E731
    ev("nonsense", 400)
    assert ev("looking_away", snapshot=PHOTO)["violations"] == 0
    first = ev("fullscreen_exit")
    assert first["violations"] == 1 and first["status"] == "in_progress"
    assert ev("window_blur")["violations"] == 1  # same incident
    cool(w, a)
    last = ev("tab_hidden")
    assert last["status"] == "terminated" and "limit" in last["end_reason"]
    s1("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {ids["primes"]: {"choice": [0, 1]}}})
    begin(w, eid, expect=409)
    row = next(r for r in t("GET", f"/exams/{eid}/monitor") if r["student"]["id"] == s1.id)["attempt"]
    assert row["score"] == 2 and row["flags"] == 1 and row["status"] == "terminated"  # saved answers still count

    t("POST", f"/exams/attempts/{a}/reinstate", {"extra_minutes": 5}, 204)
    s1("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {}}, 409)  # old window is locked out
    back = begin(w, eid)
    assert back["attempt"]["violations"] == 0 and back["answers"][ids["2+2?"]] == {"choice": [1]}
    tok = back["attempt"]["token"]
    again = begin(w, eid)  # one reload: warning
    assert again["attempt"]["violations"] == 0  # within the same incident as coming back
    cool(w, a)
    assert begin(w, eid)["attempt"]["violations"] == 1
    cool(w, a)
    begin(w, eid, expect=409)


def test_6_time_and_camera_rules(world):
    w, t, s2 = world, world["teacher"], world["s2"]
    eid = make_exam(w, QUESTIONS[:3], max_flags=2, auto_release=True)
    sheet = begin(w, eid, "s2")
    a, tok = sheet["attempt"]["id"], sheet["attempt"]["token"]
    r = s2("POST", f"/exams/attempts/{a}/face", {"token": tok, "descriptors": scans(w["faces"]["s2"], 1)})
    assert r["status"] == "in_progress"
    s2("POST", f"/exams/attempts/{a}/face", {"token": tok, "descriptors": scans(w["faces"]["s1"], 1)})
    assert s2("POST", f"/exams/attempts/{a}/events", {"token": tok, "kind": "phone_detected"})["status"] == "terminated"
    assert s2("GET", f"/exams/{eid}/result")["attempt"]["result"]["score"] == 0  # released by itself

    eid = make_exam(w, QUESTIONS[:3])
    sheet = begin(w, eid, "s2")
    a, tok, ids = sheet["attempt"]["id"], sheet["attempt"]["token"], by_prompt(sheet)
    w["cur"].execute("update exam_attempts set deadline_at=now()-interval '2 minute' where id=%s", (a,))
    w["db"].commit()
    state = s2("POST", f"/exams/attempts/{a}/save", {"token": tok, "answers": {ids["2+2?"]: {"choice": [1]}}})
    assert state["status"] == "graded" and state["seconds_left"] == 0
    assert next(r for r in t("GET", f"/exams/{eid}/monitor") if r["student"]["id"] == s2.id)["attempt"]["score"] == 0
    w["cur"].execute("update exams set starts_at=now()+interval '1 hour', ends_at=now()+interval '2 hour' where id=%s", (eid,))
    w["db"].commit()
    begin(w, eid, "s1", expect=409)


def test_7_online_courses(world):
    w, t, s1 = world, world["teacher"], world["s1"]
    L = "/learning/courses"
    s1("POST", L, {"title": "x"}, 403)
    c = t("POST", L, {"title": "Python"}, 201)["id"]
    t("POST", f"{L}/{c}/publish", {"published": True}, 400)
    l1 = t("POST", f"{L}/{c}/lessons", {"title": "Intro", "kind": "text", "content": "BODY"}, 201)["id"]
    quiz = [{"prompt": "1?", "options": ["a", "b"], "correct": 1, "explanation": "WHY"}, {"prompt": "2?", "options": ["a", "b"], "correct": 0}]
    l2 = t("POST", f"{L}/{c}/lessons", {"title": "Try", "kind": "quiz", "quiz": quiz, "position": 1}, 201)["id"]
    s1("GET", f"{L}/{c}", None, 404)
    w["other"]("PUT", f"{L}/{c}/lessons/{l1}", {"title": "x", "kind": "text", "content": "x"}, 403)
    t("POST", f"{L}/{c}/publish", {"published": True})
    seen = s1("GET", f"{L}/{c}")
    assert "BODY" not in str(seen)
    s1("POST", f"{L}/{c}/lessons/{l1}/complete", None, 404)
    s1("POST", f"{L}/{c}/join")
    seen = s1("GET", f"{L}/{c}")
    assert "BODY" in str(seen) and "WHY" not in str(seen) and "'correct'" not in str(seen)

    ex = t("POST", "/exams/", {"learning_course_id": c, "title": "Final", "starts_at": iso(-1), "ends_at": iso(60), "settings": {"require_completion": True, "require_face": False}}, 201)["id"]
    w["other"]("POST", "/exams/", {"learning_course_id": c, "title": "F", "starts_at": iso(-1), "ends_at": iso(60)}, 403)
    t("PUT", f"/exams/{ex}/questions", {"questions": QUESTIONS[:1]})
    t("POST", f"/exams/{ex}/publish")
    begin(w, ex, expect=409)

    assert s1("POST", f"{L}/{c}/lessons/{l1}/complete")["progress_percent"] == 50
    s1("POST", f"{L}/{c}/lessons/{l2}/complete", None, 400)
    bad = s1("POST", f"{L}/{c}/lessons/{l2}/quiz", {"answers": [0, 0]})
    assert bad["score"] == 50 and not bad["passed"] and "correct" not in bad["results"][0]
    s1("POST", f"{L}/{c}/lessons/{l2}/quiz", {"answers": [1]}, 400)
    good = s1("POST", f"{L}/{c}/lessons/{l2}/quiz", {"answers": [1, 0]})
    assert good["passed"] and good["enrollment"]["progress_percent"] == 100 and good["enrollment"]["completed_at"]
    begin(w, ex)
    t("POST", f"{L}/{c}/lessons", {"title": "More", "kind": "text", "content": "x", "position": 2}, 201)
    assert t("GET", f"{L}/{c}/learners")[0]["progress_percent"] == 66

    e = t("POST", L, {"title": "ML", "kind": "external", "external_url": "https://www.coursera.org/learn/ml", "course_id": w["course"]}, 201)["id"]
    t("POST", f"{L}/{e}/publish", {"published": True})
    w["outsider"]("GET", f"{L}/{e}", None, 404)
    s1("POST", f"{L}/{e}/join")
    s1("POST", f"{L}/{e}/external-progress", {"progress_percent": 100}, 400)
    s1("POST", f"{L}/{e}/external-progress", {"progress_percent": 100, "certificate_url": "javascript:x"}, 422)
    s1("POST", f"{L}/{e}/external-progress", {"progress_percent": 100, "certificate_url": "https://coursera.org/verify/1"})
    assert next(x for x in t("GET", L) if x["id"] == e)["to_review"] == 1
    t("POST", f"{L}/{e}/learners/{s1.id}/review", {"approve": True})
    s1("POST", f"{L}/{e}/external-progress", {"progress_percent": 10}, 409)
    assert next(x for x in s1("GET", L) if x["id"] == e)["enrollment"]["review_status"] == "approved"


def test_8_erase_face(world):
    w = world
    w["s1"]("DELETE", "/attendance/face/me", None, 204)
    assert not w["s1"]("GET", "/attendance/face/me")["enrolled"]
