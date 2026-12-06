"""
Planning tests for app/services/rag/quiz_engine.py and blueprint.py.

No database, no LLM: `resolve_blueprint` is stubbed with a teacher blueprint.
"""

from __future__ import annotations

import pytest
from fastapi import HTTPException

from app.services.rag import blueprint as bp
from app.services.rag import quiz_engine as qe

# What the Paper Style page sends (SectionConfig shape).
PAGE_SECTIONS = [
    {"id": "sec-1", "name": "Section A: Short Answer", "question_type": "short_answer",
     "questions_to_attempt": 5, "total_questions": 5, "marks_per_question": 2,
     "bloom_level": "remember", "topic_tag": "Unit 1 & 2"},
    {"id": "sec-2", "name": "Section B: Long Answer", "question_type": "long_answer",
     "questions_to_attempt": 2, "total_questions": 3, "marks_per_question": 10,
     "bloom_level": "apply", "topic_tag": "Unit 3 & 4"},
]


@pytest.fixture
def internal_blueprint(monkeypatch):
    sections = bp.clean_sections(PAGE_SECTIONS)
    blueprint = {"exam_type": "internal", "source": "teacher", "total_marks": 30, "sections": sections}
    monkeypatch.setattr(bp, "resolve_blueprint", lambda course_id, exam_type: blueprint if exam_type == "internal" else None)
    return blueprint


def plan(**overrides):
    args = dict(course_id="c1", kind="normal", prompt=None, topic_tags=[], question_types=["mcq", "short_answer"],
                question_count=5, difficulty="medium")
    args.update(overrides)
    return qe.build_plan(**args)


# ── blueprint cleaning ───────────────────────────────────────────────────────

def test_page_sections_map_to_canonical():
    sections = bp.clean_sections(PAGE_SECTIONS)
    assert sections[1] == {
        "label": "Section B: Long Answer", "question_type": "long_answer", "count": 3, "attempt": 2,
        "marks_each": 10, "bloom_level": "apply", "topic": "Unit 3 & 4",
    }
    assert bp.paper_marks(sections) == 5 * 2 + 2 * 10 == 30


def test_learned_sections_and_aliases():
    learned = [{"section": "A", "question_count": 4, "marks_per_question": 2, "common_type": "numerical"},
               {"section": "B", "question_count": 2, "marks_per_question": None, "common_type": "essay"}]
    sections = bp.clean_sections(learned)
    assert [s["label"] for s in sections] == ["Section A", "Section B"]
    assert [s["question_type"] for s in sections] == ["short_answer", "long_answer"]
    assert sections[1]["marks_each"] == bp.DEFAULT_MARKS["long_answer"]


def test_invalid_sections_are_dropped_and_attempt_capped():
    sections = bp.clean_sections([{"question_type": "poetry", "total_questions": 3},
                                  {"question_type": "mcq", "total_questions": 4, "questions_to_attempt": 9}])
    assert len(sections) == 1 and sections[0]["attempt"] == 4


# ── planning ─────────────────────────────────────────────────────────────────

def test_normal_quiz_uses_form_settings():
    p = plan(question_types=["mcq", "true_false"], question_count=7)
    assert not p.follows_paper and p.exam_type is None
    assert p.sections == [qe._normal_section(["mcq", "true_false"], 7)]


def test_normal_quiz_text_overrides_types_count_and_difficulty():
    p = plan(prompt="10 hard short questions on deadlock")
    assert p.sections[0]["types"] == ["short_answer"] and p.sections[0]["count"] == 10
    assert p.difficulty == "hard" and p.topics == ["deadlock"]


def test_internal_follows_teacher_paper(internal_blueprint):
    p = plan(kind="internal", topic_tags=["MapReduce"])
    assert p.follows_paper and p.exam_type == "internal"
    assert [(s["label"], s["types"], s["count"], s["attempt"], s["marks_each"]) for s in p.sections] == [
        ("Section A: Short Answer", ["short_answer"], 5, 5, 2),
        ("Section B: Long Answer", ["long_answer"], 3, 2, 10),
    ]
    assert p.total_questions == 8
    assert "teacher" in p.notices[0]


def test_internal_with_requested_type_keeps_only_that_section(internal_blueprint):
    p = plan(kind="internal", prompt="only long answer questions")
    assert [s["types"] for s in p.sections] == [["long_answer"]]
    assert any("Showing only" in n for n in p.notices)


def test_internal_with_type_not_in_paper_falls_back_to_normal(internal_blueprint):
    p = plan(kind="internal", prompt="quiz of mcqs")
    assert not p.follows_paper and p.sections[0]["types"] == ["mcq"]
    assert any("no mcq section" in n for n in p.notices)


def test_no_paper_style_falls_back_to_normal(internal_blueprint):
    p = plan(kind="external", question_count=6)
    assert not p.follows_paper and p.sections[0]["count"] == 6
    assert any("No External paper style" in n for n in p.notices)


def test_paper_style_mode_requires_a_blueprint(internal_blueprint):
    with pytest.raises(HTTPException) as err:
        plan(kind="external", strict_blueprint=True)
    assert err.value.status_code == 409


def test_count_in_text_is_ignored_for_paper_with_notice(internal_blueprint):
    p = plan(kind="internal", prompt="20 questions on HDFS")
    assert p.total_questions == 8
    assert any("decides the number" in n for n in p.notices)


@pytest.mark.parametrize("text,types", [
    ("quiz of mcqs on sorting", ["mcq"]),
    ("true/false and fill in the blanks", ["true_false", "fill_blank"]),
    ("a short quiz on trees", []),            # "short quiz" is not "short answers"
    ("essay type questions", ["long_answer"]),
    ("Multiple choice + short answers", ["mcq", "short_answer"]),
])
def test_type_detection(text, types):
    assert qe.read_request_text(text).types == types
