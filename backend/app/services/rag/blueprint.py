"""
Academix AI — Paper blueprints (the exam pattern a quiz must follow).

A blueprint is the structure of one course's Internal or External paper:

    {
      "exam_type": "internal",
      "source": "teacher" | "past_papers",
      "total_marks": 30, "duration_minutes": 60, "instructions": "...",
      "sections": [
        {"label": "Section A: Short Answer", "question_type": "short_answer",
         "count": 5, "attempt": 5, "marks_each": 2,
         "bloom_level": "remember", "topic": "Unit 1 & 2"},
        ...
      ]
    }

Two sources, in priority order:

1. **Teacher** — what a teacher saves on the Paper Style page. Stored in
   `style_profiles.common_patterns.manual_blueprint`, so it never overwrites
   (and is never overwritten by) the profile learned from past papers.
2. **Past papers** — the `section_structure` learned from uploaded PYQs
   (style_profile.compute_style_profile), used when no teacher blueprint exists.

No blueprint → callers fall back to a normal quiz.
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Any, Optional

from app.database import get_supabase_admin

logger = logging.getLogger(__name__)

QUESTION_TYPES = ("mcq", "short_answer", "long_answer", "true_false", "fill_blank")
BLOOM_LEVELS = ("remember", "understand", "apply", "analyze", "evaluate", "create")

# Types a past paper may be labelled with that the generator can't emit.
_TYPE_ALIASES = {
    "numerical": "short_answer",
    "problem": "short_answer",
    "essay": "long_answer",
    "descriptive": "long_answer",
    "long": "long_answer",
    "short": "short_answer",
    "multiple_choice": "mcq",
    "objective": "mcq",
    "truefalse": "true_false",
    "fill_in_the_blank": "fill_blank",
    "fill_in_the_blanks": "fill_blank",
}

# Default marks when a source doesn't say (also used for normal quizzes).
DEFAULT_MARKS = {"mcq": 1, "true_false": 1, "fill_blank": 1, "short_answer": 2, "long_answer": 5}

MAX_SECTION_QUESTIONS = 30
MAX_SECTIONS = 8


def normalise_type(value: Any) -> Optional[str]:
    text = re.sub(r"[\s\-/]+", "_", str(value or "").strip().lower())
    text = _TYPE_ALIASES.get(text, text)
    return text if text in QUESTION_TYPES else None


def _int(value: Any, default: int, lo: int, hi: int) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        return default
    return max(lo, min(number, hi))


def _clean_section(raw: dict, index: int) -> Optional[dict]:
    """Map either the Paper Style page's shape or the learned shape to canonical."""
    qtype = normalise_type(raw.get("question_type") or raw.get("common_type") or raw.get("type"))
    if not qtype:
        return None
    count = _int(
        raw.get("count") or raw.get("total_questions") or raw.get("question_count"),
        default=1, lo=1, hi=MAX_SECTION_QUESTIONS,
    )
    attempt = _int(raw.get("attempt") or raw.get("questions_to_attempt") or count, default=count, lo=1, hi=count)
    marks = _int(raw.get("marks_each") or raw.get("marks_per_question"), default=DEFAULT_MARKS[qtype], lo=1, hi=100)
    label = str(raw.get("label") or raw.get("name") or raw.get("section") or "").strip()
    if not label:
        label = f"Section {chr(65 + index)}"
    elif len(label) <= 3 and not label.lower().startswith("sec"):
        label = f"Section {label}"  # learned profiles store bare "A"
    bloom = str(raw.get("bloom_level") or "").strip().lower() or None
    topic = str(raw.get("topic") or raw.get("topic_tag") or "").strip() or None
    return {
        "label": label[:120],
        "question_type": qtype,
        "count": count,
        "attempt": attempt,
        "marks_each": marks,
        "bloom_level": bloom if bloom in BLOOM_LEVELS else None,
        "topic": topic[:200] if topic else None,
    }


def clean_sections(raw_sections: Any) -> list[dict]:
    sections: list[dict] = []
    for raw in (raw_sections or [])[:MAX_SECTIONS]:
        if isinstance(raw, dict):
            section = _clean_section(raw, len(sections))
            if section:
                sections.append(section)
    return sections


def paper_marks(sections: list[dict]) -> int:
    """Marks a candidate can score: attempted questions x marks each."""
    return sum(s["attempt"] * s["marks_each"] for s in sections)


def _row(course_id: str, exam_type: str) -> Optional[dict]:
    rows = (
        get_supabase_admin().table("style_profiles").select("*")
        .eq("course_id", course_id).eq("exam_type", exam_type).limit(1).execute().data
        or []
    )
    return rows[0] if rows else None


def resolve_blueprint(course_id: str, exam_type: str) -> Optional[dict]:
    """The blueprint to follow for this course + exam type, or None."""
    row = _row(course_id, exam_type)
    if not row:
        return None
    patterns = row.get("common_patterns") or {}

    manual = patterns.get("manual_blueprint")
    if isinstance(manual, dict):
        sections = clean_sections(manual.get("sections"))
        if sections:
            return {
                "exam_type": exam_type,
                "source": "teacher",
                "total_marks": manual.get("total_marks") or paper_marks(sections),
                "duration_minutes": manual.get("duration_minutes"),
                "instructions": manual.get("instructions"),
                "sections": sections,
                "updated_at": manual.get("updated_at"),
            }

    # Profiles saved by the old manual endpoint put the page's sections straight
    # into section_structure with is_manual=True — still honour those.
    sections = clean_sections(row.get("section_structure"))
    if sections:
        return {
            "exam_type": exam_type,
            "source": "teacher" if patterns.get("is_manual") else "past_papers",
            "total_marks": row.get("total_marks") or paper_marks(sections),
            "duration_minutes": row.get("duration_minutes"),
            "instructions": patterns.get("instructions"),
            "sections": sections,
            "confidence": row.get("confidence_score"),
            "updated_at": row.get("last_computed_at"),
        }
    return None


def save_teacher_blueprint(
    course_id: str,
    exam_type: str,
    *,
    sections: list[dict],
    total_marks: Optional[int],
    duration_minutes: Optional[int],
    instructions: Optional[str],
    passing_marks: Optional[int] = None,
) -> dict:
    """
    Store the teacher's blueprint without touching what was learned from past
    papers (section_structure, bloom_distribution, command words, ...).
    """
    cleaned = clean_sections(sections)
    if not cleaned:
        raise ValueError("Add at least one section with a question type and number of questions.")

    blueprint = {
        "sections": cleaned,
        "total_marks": total_marks or paper_marks(cleaned),
        "duration_minutes": duration_minutes,
        "instructions": (instructions or "").strip() or None,
        "passing_marks": passing_marks,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }

    supabase = get_supabase_admin()
    existing = _row(course_id, exam_type)
    if existing:
        patterns = dict(existing.get("common_patterns") or {})
        patterns["manual_blueprint"] = blueprint
        patterns.pop("is_manual", None)  # superseded by manual_blueprint
        update: dict[str, Any] = {"common_patterns": patterns}
        if existing.get("common_patterns", {}).get("is_manual"):
            # Legacy manual row: its section_structure was the page's raw form,
            # not a learned profile — clear it so it can't shadow the blueprint.
            update["section_structure"] = []
        supabase.table("style_profiles").update(update).eq("id", existing["id"]).execute()
    else:
        supabase.table("style_profiles").insert({
            "course_id": course_id,
            "exam_type": exam_type,
            "total_marks": blueprint["total_marks"],
            "duration_minutes": duration_minutes,
            "section_structure": [],
            "bloom_distribution": {},
            "common_patterns": {"manual_blueprint": blueprint},
            "confidence_score": 0.0,
        }).execute()

    resolved = resolve_blueprint(course_id, exam_type)
    assert resolved is not None
    return resolved


def describe(blueprint: dict) -> str:
    """One-line human summary, e.g. 'Section A: 5 x 2 marks; Section B: any 2 of 3 x 10 marks'."""
    parts = []
    for s in blueprint["sections"]:
        pick = f"any {s['attempt']} of {s['count']}" if s["attempt"] < s["count"] else str(s["count"])
        parts.append(f"{s['label']}: {pick} x {s['marks_each']} marks ({s['question_type'].replace('_', ' ')})")
    return "; ".join(parts)
