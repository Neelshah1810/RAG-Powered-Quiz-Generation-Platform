"""
Academix AI — Quiz engine: one pipeline for every kind of generated set.

    Normal quiz        free practice: the student's count and question types
    Internal / External follows that course's paper blueprint (blueprint.py):
                        sections, question types, counts, "attempt any k of n",
                        marks — falling back to a normal quiz (with a notice)
                        when no blueprint exists yet
    Paper style        a teacher's exam draft: the blueprint is mandatory

Pipeline
  1. Read what the student typed: "only MCQs", "10 short questions", "hard".
  2. Plan sections (from the blueprint, or one practice section).
  3. Retrieve grounding chunks per section topic (notes/textbook only; no PYQ
     text, no other students' private notes).
  4. Generate each section (in parallel). The code fixes type, marks and
     section label; the model only writes questions that fit.
  5. Normalise, de-duplicate across the whole set, verify against sources.
  6. Top up any section that came back short (up to 2 more rounds), so the
     student gets the number the paper/quiz calls for.
  7. Persist with provenance (blueprint snapshot, models used, notices).
"""

from __future__ import annotations

import asyncio
import logging
import math
import re
from dataclasses import dataclass, field
from typing import Any, Optional

from fastapi import HTTPException, status

from app.config import get_settings
from app.database import get_supabase_admin
from app.dependencies import CurrentUser
from app.models.rag import SourceChunk
from app.services import authz
from app.services.rag import blueprint as bp
from app.services.rag import generation, retrieval, verification
from app.services.rag.embeddings import provider_description
from app.services.rag.llm import LLMError, last_call_info

logger = logging.getLogger(__name__)

MAX_ROUNDS = 3  # first pass + 2 top-ups


# ─────────────────────────────────────────────────────────────────────────────
# 1. Understanding the request text
# ─────────────────────────────────────────────────────────────────────────────

_TYPE_PATTERNS: list[tuple[str, re.Pattern]] = [
    ("mcq", re.compile(r"\bmcqs?\b|multiple[\s-]*choice|\bobjective\b", re.I)),
    ("true_false", re.compile(r"\btrue\s*(?:/|or|and|-|&)?\s*false\b|\bt\s*/\s*f\b", re.I)),
    ("fill_blank", re.compile(r"\bfill(?:ing)?[\s-]*(?:in[\s-]*)?(?:the[\s-]*)?blanks?\b|\bblanks\b", re.I)),
    ("short_answer", re.compile(
        r"\bshort[\s-]*(?:answers?|ans|questions?|ques?|qs?|type)\b|\bsaqs?\b|\bshort(?:s)?\b(?=\s*(?:only|and|,|&|$))", re.I)),
    ("long_answer", re.compile(
        r"\blong[\s-]*(?:answers?|ans|questions?|ques?|qs?|type)\b|\bessays?\b|\bdescriptive\b|\blaqs?\b", re.I)),
]
# "10 questions", "10 short questions", "5 hard MCQs", "8 true/false items"
_COUNT = re.compile(
    r"\b(\d{1,2})\s*(?:[a-z/&-]+\s+){0,3}?(?:questions?|ques?|qs?|mcqs?|items?|saqs?|laqs?)\b", re.I
)
_HARD = re.compile(r"\b(hard|difficult|tough|advanced|challenging)\b", re.I)
_EASY = re.compile(r"\b(easy|simple|basic|beginner)\b", re.I)
# Words that describe the quiz itself, not its subject — removed from the
# retrieval query so they don't pull irrelevant chunks.
_NOISE = re.compile(
    r"\b(?:generate|create|make|give|me|a|an|the|quiz(?:zes)?|test|practice|questions?|ques?|qs?|"
    r"of|on|about|only|just|please|some|mcqs?|multiple[\s-]*choice|objective|short|long|answers?|"
    r"essays?|descriptive|true|false|fill|in|blanks?|easy|medium|hard|difficult|internal|external|"
    r"exam|paper|style|type|with|for)\b",
    re.I,
)


@dataclass
class RequestHints:
    types: list[str] = field(default_factory=list)
    count: Optional[int] = None
    difficulty: Optional[str] = None
    topic_text: str = ""


def read_request_text(text: Optional[str]) -> RequestHints:
    """What the student asked for in words: types, count, difficulty, topic."""
    raw = (text or "").strip()
    hints = RequestHints()
    if not raw:
        return hints
    hints.types = [qtype for qtype, pattern in _TYPE_PATTERNS if pattern.search(raw)]
    match = _COUNT.search(raw)
    if match:
        hints.count = max(1, min(int(match.group(1)), 50))
    if _HARD.search(raw):
        hints.difficulty = "hard"
    elif _EASY.search(raw):
        hints.difficulty = "easy"
    # Drop the count phrase ("10 short questions") but keep other numbers
    # ("Unit 3", "3 Vs of big data"), which are part of the subject.
    topic = _COUNT.sub(" ", raw) if match else raw
    topic = _NOISE.sub(" ", topic)
    hints.topic_text = re.sub(r"[\s,;:.!?/&-]+", " ", topic).strip()
    return hints


# ─────────────────────────────────────────────────────────────────────────────
# 2. Planning
# ─────────────────────────────────────────────────────────────────────────────


@dataclass
class Plan:
    kind: str                        # normal | internal | external
    exam_type: Optional[str]
    follows_paper: bool
    sections: list[dict]
    difficulty: str
    topics: list[str]
    steer: Optional[str]
    notices: list[str]
    blueprint: Optional[dict] = None

    @property
    def total_questions(self) -> int:
        return sum(s["count"] for s in self.sections)


def _normal_section(types: list[str], count: int) -> dict:
    return {"label": None, "types": types, "count": count, "attempt": count,
            "marks_each": None, "bloom_level": None, "topic": None}


def build_plan(
    *,
    course_id: str,
    kind: str,
    prompt: Optional[str],
    topic_tags: list[str],
    question_types: list[str],
    question_count: int,
    difficulty: str,
    strict_blueprint: bool = False,
) -> Plan:
    hints = read_request_text(" ".join([prompt or "", *topic_tags]))
    notices: list[str] = []
    level = hints.difficulty or difficulty
    # Topic chips may contain format words ("only mcqs"); keep just the subject.
    topics = list(dict.fromkeys(
        cleaned for cleaned in (read_request_text(t).topic_text for t in topic_tags) if cleaned
    ))
    if not topics and hints.topic_text:
        topics = [hints.topic_text]
    requested_types = hints.types or list(dict.fromkeys(question_types)) or ["mcq", "short_answer"]
    count = hints.count or question_count

    def normal(reason: Optional[str] = None) -> Plan:
        if reason:
            notices.append(reason)
        return Plan(kind=kind, exam_type=None, follows_paper=False,
                    sections=[_normal_section(requested_types, count)], difficulty=level,
                    topics=topics, steer=prompt, notices=notices)

    if kind not in ("internal", "external"):
        return normal()

    blueprint = bp.resolve_blueprint(course_id, kind)
    label = kind.capitalize()
    if not blueprint:
        if strict_blueprint:
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                f"No {label} paper style is saved for this course yet. Save one on the Paper Style page first.",
            )
        return normal(f"No {label} paper style has been set for this subject yet, so this is a normal practice quiz.")

    sections = blueprint["sections"]
    if hints.types:
        matching = [s for s in sections if s["question_type"] in hints.types]
        wanted = ", ".join(t.replace("_", " ") for t in hints.types)
        if not matching:
            return normal(
                f"The {label} paper for this subject has no {wanted} section, so this is a normal {wanted} quiz."
            )
        if len(matching) < len(sections):
            notices.append(f"Showing only the {wanted} part of the {label} paper, as you asked.")
        sections = matching
    if hints.count:
        notices.append(f"The {label} paper decides the number of questions, so your count ({hints.count}) was not used.")

    plan_sections = [{
        "label": s["label"], "types": [s["question_type"]], "count": s["count"], "attempt": s["attempt"],
        "marks_each": s["marks_each"], "bloom_level": s["bloom_level"], "topic": s["topic"],
    } for s in sections]
    source = "your teacher's paper style" if blueprint["source"] == "teacher" else "past papers"
    notices.insert(0, f"Following the {label} paper pattern from {source}: {bp.describe({'sections': sections})}.")
    return Plan(kind=kind, exam_type=kind, follows_paper=True, sections=plan_sections, difficulty=level,
                topics=topics, steer=prompt, notices=notices, blueprint=blueprint)


# ─────────────────────────────────────────────────────────────────────────────
# 3-6. Running a plan
# ─────────────────────────────────────────────────────────────────────────────


def _retrieval_query(plan: Plan, section: dict) -> str:
    parts = [*plan.topics]
    if section.get("topic"):
        parts.append(section["topic"])
    if plan.steer:
        cleaned = read_request_text(plan.steer).topic_text
        if cleaned and cleaned not in parts:
            parts.append(cleaned)
    return " ".join(p for p in parts if p).strip()


async def _context_for(plan: Plan, section: dict, course_id: str, cache: dict[str, list[SourceChunk]]) -> list[SourceChunk]:
    query = _retrieval_query(plan, section)
    if query in cache:
        return cache[query]
    settings = get_settings()
    chunks = await retrieval.retrieve_chunks(
        query=query,
        course_id=course_id,
        top_k=max(settings.RETRIEVAL_TOP_K, min(section["count"] * 2 + 4, 30)),
    )
    # Facts come from lecture material only: never PYQ text (PRD §14).
    chunks = [c for c in chunks if c.source_type not in ("pyq",)]
    cache[query] = chunks
    return chunks


def _section_exemplars(exemplars: list[dict], section: dict) -> list[dict]:
    """Past-paper questions that look like this section (style reference only)."""
    qtype = section["types"][0]
    same = [e for e in exemplars if (e.get("question_type") == qtype)
            or (section.get("marks_each") and e.get("marks") == section["marks_each"])]
    return (same or exemplars)[:4]


async def _one_pass(
    plan: Plan, section: dict, need: int, chunks: list[SourceChunk], exemplars: list[dict],
    avoid: list[str], course_id: str,
) -> tuple[list[dict], list[dict], Optional[dict]]:
    """Generate + verify one batch for a section. Returns (kept, rejected, call_info)."""
    ask = need + max(1, math.ceil(need * 0.3))  # over-generate: some will be dropped
    try:
        questions = await generation.generate_section(
            section=section, ask=min(ask, 50), chunks=chunks, difficulty=plan.difficulty,
            topics=plan.topics, steer=plan.steer, exam_type=plan.exam_type,
            exemplars=_section_exemplars(exemplars, section), avoid=avoid, course_id=course_id,
        )
    except LLMError as exc:
        logger.warning("Section %s generation failed: %s", section.get("label"), exc)
        return [], [{"rejection_reason": str(exc)}], None
    info = last_call_info()
    call = {"model": info.model, "attempts": info.attempts, "fallback": info.fallback_used} if info else None

    for q in questions:
        q["marks"] = section["marks_each"] or bp.DEFAULT_MARKS.get(q["question_type"], 1)
        q["section"] = section["label"]
    kept, rejected = await verification.verify_question_set(questions, chunks)
    return kept, rejected, call


async def run(
    *,
    plan: Plan,
    course_id: str,
) -> dict[str, Any]:
    """Execute a plan; returns accepted questions grouped per section + stats."""
    cache: dict[str, list[SourceChunk]] = {}
    contexts = await asyncio.gather(*[_context_for(plan, s, course_id, cache) for s in plan.sections])
    if not any(contexts):
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This course has no indexed notes or slides to generate from yet. "
            "Ask your teacher to upload material in Classwork.",
        )

    exemplars: list[dict] = []
    if plan.exam_type:
        try:
            exemplars = await retrieval.retrieve_pyq_exemplars(course_id, plan.exam_type)
        except Exception as exc:  # style reference is optional
            logger.info("No PYQ exemplars: %s", exc)

    accepted: list[list[dict]] = [[] for _ in plan.sections]
    fingerprints: list[str] = []
    rejected_total = 0
    calls: list[dict] = []
    errors: list[str] = []

    stalled: set[int] = set()
    llm_failed: set[int] = set()  # sections whose last attempt hit an AI-service error
    for _round in range(MAX_ROUNDS):
        pending = [
            i for i, s in enumerate(plan.sections)
            if len(accepted[i]) < s["count"] and contexts[i] and i not in stalled
        ]
        if not pending:
            break
        avoid = [q["question_text"] for group in accepted for q in group]
        results = await asyncio.gather(*[
            _one_pass(plan, plan.sections[i], plan.sections[i]["count"] - len(accepted[i]),
                      contexts[i], exemplars, avoid, course_id)
            for i in pending
        ])
        for i, (kept, rejected, call) in zip(pending, results):
            before = len(accepted[i])
            rejected_questions = [r for r in rejected if r.get("question_text")]
            service_errors = [r["rejection_reason"] for r in rejected if not r.get("question_text") and r.get("rejection_reason")]
            rejected_total += len(rejected_questions)
            errors += service_errors
            if service_errors:
                llm_failed.add(i)
            else:
                llm_failed.discard(i)
            if call:
                calls.append(call)
            for q in kept:
                if len(accepted[i]) >= plan.sections[i]["count"]:
                    break
                fp = generation._fingerprint(q["question_text"])
                if generation._is_near_duplicate(fp, fingerprints):
                    continue
                fingerprints.append(fp)
                q["_chunks"] = contexts[i]
                accepted[i].append(q)
            # Give up on a section only when the model had nothing more to offer
            # (no candidates at all). Rejected-by-verification or a transient
            # AI-service error gets another round.
            if len(accepted[i]) == before and not kept and not rejected_questions and not service_errors:
                stalled.add(i)

    return {
        "accepted": accepted, "rejected": rejected_total, "calls": calls, "errors": errors,
        "llm_failed_sections": sorted(llm_failed),
    }


# ─────────────────────────────────────────────────────────────────────────────
# 7. The whole thing, persisted
# ─────────────────────────────────────────────────────────────────────────────


async def generate_set(
    *,
    user: CurrentUser,
    course_id: str,
    kind: str,
    mode: str,
    prompt: Optional[str],
    topic_tags: list[str],
    question_types: list[str],
    question_count: int,
    difficulty: str,
) -> dict[str, Any]:
    """Plan, generate, verify and store a set. Returns the stored set id + notices."""
    settings = get_settings()
    supabase = get_supabase_admin()
    authz.assert_can_use_mode(mode, course_id, user)

    question_count = max(1, min(question_count, settings.MAX_QUESTIONS_PER_SET))
    plan = build_plan(
        course_id=course_id, kind=kind, prompt=prompt, topic_tags=topic_tags,
        question_types=question_types, question_count=question_count, difficulty=difficulty,
        strict_blueprint=(mode == "paper_style"),
    )
    if plan.total_questions > settings.MAX_QUESTIONS_PER_SET:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            f"That paper has {plan.total_questions} questions; the limit is {settings.MAX_QUESTIONS_PER_SET}.",
        )

    snapshot = [{k: s[k] for k in ("label", "types", "count", "attempt", "marks_each", "bloom_level", "topic")}
                for s in plan.sections]
    created = supabase.table("generated_sets").insert({
        "requested_by": user.id,
        "course_id": course_id,
        "mode": mode,
        "exam_type": plan.exam_type,
        "topic_tags": plan.topics,
        "difficulty": plan.difficulty,
        "status": "generating",
        "generation_config": {
            "quiz_kind": kind,
            "follows_paper_style": plan.follows_paper,
            "blueprint_source": (plan.blueprint or {}).get("source"),
            "sections": snapshot,
            "question_types": sorted({t for s in plan.sections for t in s["types"]}),
            "requested_count": plan.total_questions,
            "prompt": prompt,
            "notices": plan.notices,
            "model": settings.GROQ_MODEL,
            "embedding_provider": provider_description(),
        },
    }).execute()
    set_id = (created.data or [{}])[0].get("id")
    if not set_id:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Could not start the generation run")

    try:
        outcome = await run(plan=plan, course_id=course_id)
        groups: list[list[dict]] = outcome["accepted"]
        total = sum(len(g) for g in groups)
        if total == 0:
            detail = "No questions could be grounded in this course's material for that request. Try a broader topic."
            if outcome["errors"]:
                detail = "The AI service could not generate questions right now. Please try again in a minute."
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, detail)

        records: list[dict] = []
        order = 0
        for section, group in zip(plan.sections, groups):
            for q in group:
                order += 1
                records.append({
                    "set_id": set_id,
                    "question_text": q["question_text"],
                    "question_type": q["question_type"],
                    "options": q.get("options"),
                    "correct_answer": q["correct_answer"],
                    "explanation": q.get("explanation"),
                    "marks": q["marks"],
                    "bloom_level": q.get("bloom_level"),
                    "section": section["label"],
                    "source_chunk_ids": q.get("source_ids") or [],
                    "source_texts": generation.serialise_sources(q, q.get("_chunks") or []),
                    "faithfulness_score": q.get("faithfulness_score"),
                    "verification_note": q.get("verification_note"),
                    "question_order": order,
                })
        supabase.table("generated_questions").insert(records).execute()

        warnings = list(plan.notices)
        busy = set(outcome.get("llm_failed_sections") or [])
        short_busy = [f"{s['label'] or 'Quiz'}: {len(g)} of {s['count']}"
                      for i, (s, g) in enumerate(zip(plan.sections, groups)) if len(g) < s["count"] and i in busy]
        short_material = [f"{s['label'] or 'Quiz'}: {len(g)} of {s['count']}"
                          for i, (s, g) in enumerate(zip(plan.sections, groups)) if len(g) < s["count"] and i not in busy]
        if short_busy:
            warnings.append(
                "The AI service was busy, so part of this set could not be written ("
                + "; ".join(short_busy) + "). Generate again in a minute for the full set."
            )
        if short_material:
            warnings.append(
                "The course material only supported part of the request (" + "; ".join(short_material)
                + "). Upload more notes on this topic for a full set."
            )
        summary = verification.summarise_verification([q for g in groups for q in g])
        if summary:
            warnings.append(summary)

        if plan.follows_paper:
            # What a student can score: attempted questions x marks, per section,
            # limited by what was actually generated.
            total_marks = sum(min(s["attempt"], len(g)) * (s["marks_each"] or 1) for s, g in zip(plan.sections, groups))
        else:
            total_marks = sum(r["marks"] for r in records)

        models = sorted({c["model"] for c in outcome["calls"] if c.get("model")})
        config = created.data[0]["generation_config"]
        config.update({
            "models_used": models,
            "model": models[0] if len(models) == 1 else (", ".join(models) or settings.GROQ_MODEL),
            "llm_fallback_used": any(c.get("fallback") for c in outcome["calls"]),
            "discarded_by_verification": outcome["rejected"],
            "warnings": warnings,
        })
        supabase.table("generated_sets").update({
            "status": "draft",
            "total_questions": total,
            "total_marks": total_marks,
            "error_message": None,
            "generation_config": config,
        }).eq("id", set_id).execute()
        return {"set_id": set_id, "warnings": warnings}

    except HTTPException as exc:
        supabase.table("generated_sets").update({
            "status": "failed", "total_questions": 0, "error_message": str(exc.detail)[:500],
        }).eq("id", set_id).execute()
        raise
    except Exception as exc:
        logger.exception("Generation run %s failed", set_id)
        supabase.table("generated_sets").update({
            "status": "failed", "total_questions": 0, "error_message": str(exc)[:500],
        }).eq("id", set_id).execute()
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Generation failed unexpectedly. Please try again.") from exc
