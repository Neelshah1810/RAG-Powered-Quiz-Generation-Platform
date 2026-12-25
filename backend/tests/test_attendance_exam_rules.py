"""Pure rules behind attendance, exams and online courses (no database)."""

import pytest
from pydantic import ValidationError

from app.models.exam import ExamSettings, QuestionIn
from app.models.learning import LearningCourseIn, LessonIn
from app.services import attendance_service as att, exam_service as ex, face_service as face
from app.utils.network import client_ip, ip_in_ranges, normalise_ranges

CLASS = {"id": "s", "location_id": "room", "latitude": 23.0350, "longitude": 72.5460, "radius_m": 60}
CAMPUS = {"id": "c", "kind": "campus", "latitude": 23.0350, "longitude": 72.5460, "radius_m": 400, "ip_ranges": ["103.21.5.0/24"]}
ROOM = {"id": "room", "kind": "room", "latitude": None, "longitude": None, "radius_m": 50, "ip_ranges": ["103.21.9.7"]}


# ── Attendance ───────────────────────────────────────────────────────────────

def test_room_code_changes_and_expires():
    code = att.room_code("k", 1000)
    assert len(code) == 6 and code.isdigit()
    assert att.code_is_valid("k", code, 1000) and att.code_is_valid("k", f" {code[:3]} {code[3:]}", 1015)
    assert not att.code_is_valid("k", code, 1060)
    assert not att.code_is_valid("other", code, 1000)
    assert not att.code_is_valid("k", None, 1000) and not att.code_is_valid("k", "", 1000)


def test_distance():
    assert att.distance_m(23.035, 72.546, 23.035, 72.546) == 0
    assert att.distance_m(23.0, 72.0, 24.0, 72.0) == pytest.approx(111_195, rel=0.01)


@pytest.mark.parametrize("lat,acc,ip,expected", [
    (23.0351, 15, None, "in_class"),
    (23.0370, 15, None, "on_campus"),        # ~220 m away
    (23.1000, 15, None, "off_campus"),       # ~7 km away
    (23.0350, 900, None, "off_campus"),      # too vague to prove anything
    (23.0350, 5000, None, "unknown"),
    (None, None, None, "unknown"),
    (None, None, "103.21.5.44", "on_campus"),
    (23.1000, 15, "103.21.5.44", "on_campus"),
    (None, None, "103.21.9.7", "in_class"),  # the room's own network
    (None, None, "8.8.8.8", "unknown"),
])
def test_locate(lat, acc, ip, expected):
    assert att.locate(CLASS, [CAMPUS, ROOM], lat, 72.5460 if lat else None, acc, ip)[0] == expected


def test_huge_radius_claims_do_not_widen_the_class():
    # A student cannot stretch the circle by reporting a poor accuracy.
    assert att.locate(CLASS, [], 23.0361, 72.546, 149, None)[0] == "off_campus"


def test_place_rules():
    assert att.place_allowed("class", "in_class") and not att.place_allowed("class", "on_campus")
    assert att.place_allowed("campus", "on_campus") and not att.place_allowed("campus", "off_campus")
    assert not att.place_allowed("campus", "unknown") and att.place_allowed("none", "unknown")


def test_percent():
    assert att.percent([]) is None and att.percent(["excused"]) is None
    assert att.percent(["present", "late", "absent", "excused"]) == 67


def test_ip_ranges():
    assert normalise_ranges(["103.21.5.9/24", " 1.2.3.4 ", ""]) == ["103.21.5.0/24", "1.2.3.4/32"]
    for bad in ("campus", "0.0.0.0/0"):
        with pytest.raises(ValueError):
            normalise_ranges([bad])
    assert ip_in_ranges("::ffff:103.21.5.4", ["103.21.5.0/24"])
    assert not ip_in_ranges(None, ["103.21.5.0/24"])


def test_client_ip_prefers_the_proxy_header():
    class Req:
        headers = {"x-real-ip": "5.6.7.8", "x-forwarded-for": "9.9.9.9, 1.1.1.1"}
        client = None
    assert client_ip(Req()) == "5.6.7.8"


def test_face_matching():
    me = [[0.1 + 0.001 * k] * 128 for k in range(3)]
    assert face.face_distance([[0.1005] * 128], me) < face.MATCH_DISTANCE
    assert face.face_distance([[0.2] * 128], me) > face.MATCH_DISTANCE
    assert face.is_replay([me[0]], me)                      # copied enrolment
    assert face.is_replay([[0.15] * 128, [0.15] * 128], me)  # one frame sent twice
    assert not face.is_replay([[0.1004] * 128, [0.1007] * 128], me)


# ── Exams ────────────────────────────────────────────────────────────────────

def q(**kw):
    return {"id": "q", "type": "mcq", "prompt": "p", "options": ["a", "b", "c"], "correct": [1], "marks": 2,
            "negative_marks": 0.5, "config": {}, **kw}


def test_auto_mark():
    assert ex.auto_mark(q(), {"choice": [1]}) == 2
    assert ex.auto_mark(q(), {"choice": [0]}) == -0.5
    assert ex.auto_mark(q(), None) == 0 and ex.auto_mark(q(), {"choice": []}) == 0
    multi = q(type="multi", correct=[0, 2])
    assert ex.auto_mark(multi, {"choice": [2, 0]}) == 2
    assert ex.auto_mark(multi, {"choice": [0]}) == -0.5
    assert ex.auto_mark(q(type="long"), {"text": "an essay"}) is None
    assert ex.auto_mark(q(type="long"), {"text": "  "}) == 0


def test_total_never_negative():
    assert ex.total([-1, -2, None]) == 0 and ex.total([2, -0.5, None]) == 1.5


def test_exam_codes():
    code = ex.new_exam_code()
    assert ex.same_code(code, code.lower().replace("-", " ")) and not ex.same_code(code, "EX-AAAA-1111")
    assert not ex.same_code(code, "")


def test_student_never_receives_the_key():
    config = {"language": "python", "tests": [{"input": "1", "expected": "1"}, {"input": "SECRET", "expected": "X", "hidden": True}]}
    for question in (q(model_answer="KEY"), q(type="coding", config=config, model_answer="KEY")):
        seen = ex.student_question(question, "attempt", ExamSettings())
        assert "correct" not in seen and "KEY" not in str(seen) and "SECRET" not in str(seen)
    assert seen["hidden_tests"] == 1 and len(seen["tests"]) == 1


def test_shuffled_options_keep_their_identity():
    seen = ex.student_question(q(), "attempt", ExamSettings())["options"]
    assert {o["id"]: o["text"] for o in seen} == {0: "a", 1: "b", 2: "c"}
    assert seen == ex.student_question(q(), "attempt", ExamSettings())["options"]  # stable on reload


@pytest.mark.parametrize("bad", [
    {"type": "mcq", "options": ["a"], "correct": [0]},
    {"type": "mcq", "options": ["a", "b"], "correct": []},
    {"type": "mcq", "options": ["a", "b"], "correct": [0, 1]},
    {"type": "mcq", "options": ["a", "b"], "correct": [5]},
    {"type": "mcq", "options": ["a", "a"], "correct": [0]},
    {"type": "coding", "tests": []},
])
def test_bad_questions_are_refused(bad):
    with pytest.raises(ValidationError):
        QuestionIn(prompt="p", **bad)


def test_import_from_generated_paper():
    base = {"question_text": "p", "marks": 2, "explanation": None}
    out = ex.from_generated([
        {**base, "question_type": "mcq", "options": ["Red", "Blue"], "correct_answer": "Blue"},
        {**base, "question_type": "mcq", "options": ["A) Red", "B) Blue"], "correct_answer": "B"},
        {**base, "question_type": "mcq", "options": ["A. Red", "B. Blue"], "correct_answer": "Blue"},
        {**base, "question_type": "mcq", "options": ["Red", "Blue"], "correct_answer": "Green"},
        {**base, "question_type": "true_false", "options": None, "correct_answer": "False"},
        {**base, "question_type": "long_answer", "options": None, "correct_answer": "essay"},
        {**base, "question_type": "fill_blank", "options": None, "correct_answer": "word"},
    ])
    assert [(x.type, x.correct) for x in out] == [
        ("mcq", [1]), ("mcq", [1]), ("mcq", [1]), ("short", []), ("true_false", [1]), ("long", []), ("short", [])]


# ── Online courses ───────────────────────────────────────────────────────────

@pytest.mark.parametrize("url", ["javascript:alert(1)", "coursera.org/x", "data:text/html,x"])
def test_only_web_links(url):
    with pytest.raises(ValidationError):
        LearningCourseIn(title="t", kind="external", external_url=url)


def test_lesson_needs_its_content():
    for kind in ("text", "video", "link", "quiz"):
        with pytest.raises(ValidationError):
            LessonIn(title="t", kind=kind)


def test_code_pass_is_personal_and_short_lived():
    p = att.code_pass("s", "u1", 1000)
    assert att.pass_is_valid("s", "u1", p, 1100)
    assert not att.pass_is_valid("s", "u2", p, 1100)
    assert not att.pass_is_valid("other", "u1", p, 1100)
    assert not att.pass_is_valid("s", "u1", p, 1000 + att.PASS_SECONDS + 1)
    assert not att.pass_is_valid("s", "u1", p, 1100, not_before=1050)  # issued before a recheck
    for bad in (None, "", "x", "1000", "1000.", "²²²²." + "0" * 32, "9" * 40 + ".x"):
        assert not att.pass_is_valid("s", "u1", bad, 1100)
