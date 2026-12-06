"""
Academix AI — RAG engine endpoints (PRD §8).

One engine behind two nav items:
  * Quiz Generation (student)  — instant practice, answer key, auto-marking.
  * Paper Style (teacher)      — exam draft bound to the course's Style
                                 Profile, with a mandatory review/approve gate.

Role separation is enforced by `authz.assert_can_use_mode` and
`authz.assert_set_access`: a student can neither request nor read Paper Style
output, nor reach the PYQ corpus (PRD §14).
"""

from __future__ import annotations

import logging
import re
from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Query, Response, status

from app.config import get_settings
from app.database import get_supabase_admin
from app.dependencies import CurrentUser, get_current_user, require_role
from app.utils.concurrency import ThreadedRoute, run_async_in_thread
from app.models.rag import (
    AUTO_GRADED_TYPES,
    ChatRequest,
    ChatResponse,
    ChatSource,
    ContentDocumentResponse,
    CourseCorpusStatus,
    GeneratedQuestionResponse,
    GeneratedSetResponse,
    GenerationRequest,
    QuestionEditRequest,
    QuestionResult,
    QuizAnswerSubmit,
    QuizAttemptCreate,
    QuizAttemptResponse,
    QuizGenerationRequest,
    RegenerateQuestionRequest,
    SetApprovalRequest,
    StyleProfileResponse,
    ManualStyleProfileRequest,
    ManualPaperSetRequest,
    ManualQuestionInput,
)
from app.services import authz, notice_service
from app.services.rag import blueprint, export, generation, quiz_engine, retrieval, style_profile, verification
from app.services.rag.llm import LLMError

logger = logging.getLogger(__name__)
# Handlers run in the thread pool so blocking DB calls never stall the event loop.
router = APIRouter(route_class=ThreadedRoute)

_FOLLOW_UP = re.compile(
    r"\b(it|its|this|that|these|those|they|them|their|above|previous|earlier|same|"
    r"more|again|another|elaborate|further|instead|what about|how about|and the|which one)\b",
    re.IGNORECASE,
)


_GREETING = re.compile(
    r"^(hi+|hii+|hey+|hello+|helo|hiya|yo|namaste|good\s+(morning|afternoon|evening|night)|"
    r"gm|howdy|sup|what'?s\s+up)\b[\s!.,?]*(there|tutor|academix|ai|bot|sir|ma'?am)?[\s!.,?]*$",
    re.IGNORECASE,
)
_THANKS = re.compile(
    r"^(thanks?|thank\s*(you|u)|thx|ty|ok(ay)?|cool|great|nice|got\s*it|awesome|perfect|understood)"
    r"(\s+(so\s+much|a\s+lot|very\s+much|bro|sir|ma'?am|buddy|man))?[\s!.,]*$",
    re.IGNORECASE,
)
_BYE = re.compile(r"^(bye+|goodbye|see\s+you|cya|good\s*night)\b[\s!.,]*$", re.IGNORECASE)
_WHO = re.compile(r"^(who\s+are\s+you|what\s+(can|do)\s+you\s+do|what\s+are\s+you|help|how\s+does\s+this\s+work)\??[\s!.]*$", re.IGNORECASE)


def _small_talk_reply(message: str, course_name: Optional[str]) -> Optional[str]:
    """
    Greetings and chit-chat are not course questions: searching the notes for
    "hi" returns random passages and a "not in the material" refusal.
    """
    text = message.strip()
    subject = f"**{course_name}**" if course_name else "your course"
    if _GREETING.match(text):
        return (
            f"Hi! I'm your Academix AI tutor for {subject}. I can:\n\n"
            "- **Explain** any topic from your notes — e.g. *\"explain Hadoop architecture\"*\n"
            "- **Solve step by step** — e.g. *\"step by step: how MapReduce works\"*\n"
            "- **Quiz you** — e.g. *\"quiz me on the 5 Vs\"* or *\"prepare me for internal exam\"*\n"
            "- **Plan revision** — e.g. *\"what should I revise first?\"*\n\n"
            "What would you like to start with?"
        )
    if _WHO.match(text):
        return (
            f"I'm Academix AI, a tutor that answers from the {subject} material your teacher uploaded. "
            "Ask me to explain a topic, solve something step by step, quiz you, or plan your revision."
        )
    if _THANKS.match(text):
        return "You're welcome! Ask me anything else about the course, or say *\"quiz me\"* to test yourself."
    if _BYE.match(text):
        return "Good luck with your studies! Your chat is saved — come back any time to continue."
    return None


def _previous_question(history) -> Optional[str]:
    """The student's last message before this one, if any."""
    for item in reversed(history or []):
        if getattr(item, "role", None) == "user" and (getattr(item, "content", "") or "").strip():
            return item.content.strip()
    return None


def _looks_like_follow_up(message: str) -> bool:
    """Short or referential messages lean on the previous turn for meaning."""
    return len(message.split()) <= 6 or bool(_FOLLOW_UP.search(message))


# ─────────────────────────────────────────────────────────────────────────────
# Corpus readiness
# ─────────────────────────────────────────────────────────────────────────────


@router.get("/corpus/{course_id}", response_model=CourseCorpusStatus)
async def get_corpus_status(
    course_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Whether a course has enough indexed material to generate from.

    The UI calls this before enabling the Generate button, so a user gets
    "upload some notes first" up front rather than a failed generation.
    """
    authz.assert_course_member(course_id, current_user)
    supabase = get_supabase_admin()

    documents = (
        supabase.table("content_documents")
        .select("status, source_type")
        .eq("course_id", course_id)
        .execute()
        .data
        or []
    )
    chunks = (
        supabase.table("content_chunks")
        .select("source_type")
        .eq("course_id", course_id)
        .limit(20000)
        .execute()
        .data
        or []
    )

    statuses = [d["status"] for d in documents]
    source_types = [c["source_type"] for c in chunks]

    status_payload = CourseCorpusStatus(
        course_id=course_id,
        total_documents=len(documents),
        indexed_documents=statuses.count("indexed"),
        failed_documents=statuses.count("failed"),
        pending_documents=statuses.count("pending") + statuses.count("processing"),
        total_chunks=len(chunks),
        notes_chunks=source_types.count("notes") + source_types.count("textbook"),
        pyq_chunks=source_types.count("pyq"),
    )

    # Students must not learn anything about the PYQ corpus (PRD §14).
    if current_user.role != "student":
        status_payload.pyq_questions = (
            supabase.table("pyq_questions")
            .select("id", count="exact")
            .eq("course_id", course_id)
            .execute()
            .count
            or 0
        )
        profiles = await style_profile.list_style_profiles(course_id)
        status_payload.has_internal_profile = any(
            p["exam_type"] == "internal" for p in profiles
        )
        status_payload.has_external_profile = any(
            p["exam_type"] == "external" for p in profiles
        )
    else:
        status_payload.pyq_chunks = 0

    status_payload.ready = status_payload.total_chunks > 0
    if not documents:
        status_payload.message = (
            "No material has been uploaded to this course yet. A teacher needs "
            "to add notes or slides in Classwork before questions can be generated."
        )
    elif status_payload.pending_documents and not status_payload.ready:
        status_payload.message = (
            f"{status_payload.pending_documents} document(s) are still being "
            f"indexed. This usually takes under a minute."
        )
    elif not status_payload.ready:
        status_payload.message = (
            "Material was uploaded but none of it could be indexed. Check the "
            "Classwork list for the reason on each file."
        )

    return status_payload


# ─────────────────────────────────────────────────────────────────────────────
# Conversational tutor (student chat) — routed RAG
# ─────────────────────────────────────────────────────────────────────────────


@router.post("/chat", response_model=ChatResponse)
async def chat_with_materials(
    data: ChatRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Grounded chat over a course's indexed materials, with a query router.

    Intents: quiz_practice, exam_prep, concept_explain, step_by_step,
    study_guidance, general_chat. Exam-prep uses Style Profile + PYQ *patterns*
    server-side; raw past papers are never returned (PRD §14).
    """
    from app.services.rag.query_router import route_query
    from app.services.rag import tutor as tutor_service

    authz.assert_course_member(data.course_id, current_user)

    message = data.message.strip()

    course_row = (
        get_supabase_admin().table("courses").select("name").eq("id", data.course_id).limit(1).execute().data or [{}]
    )[0]
    small_talk = _small_talk_reply(message, course_row.get("name"))
    if small_talk:
        return ChatResponse(
            reply=small_talk, sources=[], intent="general_chat", course_ready=True,
            message=None, exam_type=None, topic_hints=[], wants_quiz=False, router_confidence=1.0,
        )

    previous = _previous_question(data.history)
    follow_up = previous is not None and _looks_like_follow_up(message)
    routed = await route_query(message, use_llm_fallback=not follow_up)
    if follow_up and not routed.wants_quiz and routed.confidence < 0.75:
        # "Which of those…", "what about velocity?" — a question about the last
        # answer. The classifier can't see the chat, so don't let it guess.
        routed.intent = "concept_explain"

    chunks_probe = await retrieval.sample_course_chunks(data.course_id, limit=1)
    ready = bool(chunks_probe)

    # Quiz / exam-prep that wants a generated set → open the form in the UI
    if routed.wants_quiz and routed.intent in ("quiz_practice", "exam_prep"):
        if routed.intent == "exam_prep":
            exam = routed.exam_type or "internal"
            reply = (
                f"Let's prep you for the **{exam}** exam using your notes"
                + (
                    " and this course's historical exam style."
                    if ready
                    else "."
                )
                + (
                    " Fill in the details below — I'll generate practice questions "
                    "that follow how this institute usually examines, without "
                    "copying past papers."
                    if ready
                    else " This course has no indexed material yet — ask your "
                    "teacher to upload notes in Classwork first."
                )
            )
        else:
            reply = (
                "Sure — I can build a practice quiz from your course materials. "
                "Fill in the details below and I'll generate it."
                if ready
                else "I'd love to generate a quiz, but this course has no indexed "
                "material yet. Ask your teacher to upload notes in Classwork first."
            )

        return ChatResponse(
            reply=reply,
            sources=[],
            intent=routed.intent,
            course_ready=ready,
            message=None if ready else "No indexed material for this course yet.",
            exam_type=routed.exam_type if routed.intent == "exam_prep" else None,
            topic_hints=routed.topic_hints,
            wants_quiz=True,
            router_confidence=routed.confidence,
        )

    if not ready:
        return ChatResponse(
            reply=(
                "I don't have any indexed notes for this course yet, so I can't "
                "answer from your syllabus. Ask your teacher to upload materials "
                "in Classwork, then try again."
            ),
            sources=[],
            intent=routed.intent,
            course_ready=False,
            message="No indexed material for this course yet.",
            exam_type=routed.exam_type,
            topic_hints=routed.topic_hints,
            wants_quiz=False,
            router_confidence=routed.confidence,
        )

    try:
        chunks = await retrieval.retrieve_chunks(
            # A follow-up alone ("which of those is about quality?") retrieves
            # nothing useful; search with the question it follows on from.
            query=f"{previous[:300]}\n{message}" if follow_up else message,
            course_id=data.course_id,
            source_type=None,  # notes+textbook preferred via merge; don't hard-filter
            top_k=10 if routed.intent == "step_by_step" else 8,
            # Include the student's own uploaded materials in chat context
            uploaded_by=current_user.id,
        )
        # Prefer non-PYQ chunks for student-visible grounding
        preferred = [c for c in chunks if c.source_type != "pyq"] or chunks
    except RuntimeError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc

    history = [{"role": h.role, "content": h.content} for h in data.history]

    try:
        reply, source_dicts, style_meta = await tutor_service.answer_routed(
            message=message,
            course_id=data.course_id,
            routed=routed,
            history=history,
            chunks=preferred,
        )
    except LLMError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            f"The tutor model was unreachable. {exc}",
        ) from exc

    return ChatResponse(
        reply=reply,
        sources=[ChatSource(**s) for s in source_dicts],
        intent=routed.intent,
        course_ready=True,
        exam_type=routed.exam_type,
        topic_hints=routed.topic_hints,
        wants_quiz=False,
        style_meta=style_meta,
        router_confidence=routed.confidence,
    )


# ── Mind Map Generation ───────────────────────────────────────────────────────

from app.models.rag import MindmapGenerateRequest, MindmapResponse, ContentDocumentResponse
from app.services.rag.tutor import generate_drilldown_mindmap

@router.get("/mindmap/documents/{course_id}", response_model=list[ContentDocumentResponse])
async def list_mindmap_documents(
    course_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    List documents available for mind map generation.
    Returns both course materials (notes/textbook) and the user's personal materials.
    """
    authz.assert_course_member(course_id, current_user)
    supabase = get_supabase_admin()
    
    # Base query for course materials
    course_docs = (
        supabase.table("content_documents")
        .select("*")
        .eq("course_id", course_id)
        .in_("source_type", ["notes", "textbook"])
        .eq("status", "indexed")
        .execute()
    ).data or []
    
    # Query for student personal materials
    personal_docs = (
        supabase.table("content_documents")
        .select("*")
        .eq("course_id", course_id)
        .eq("source_type", "student_personal")
        .eq("uploaded_by", current_user.id)
        .eq("status", "indexed")
        .execute()
    ).data or []
    
    return course_docs + personal_docs


@router.post("/mindmap/generate", response_model=MindmapResponse)
async def generate_mindmap(
    data: MindmapGenerateRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Generate an interactive drill-down mind map from a specific document.
    """
    supabase = get_supabase_admin()
    
    # Fetch the document to ensure it exists
    doc_result = (
        supabase.table("content_documents")
        .select("*")
        .eq("id", data.material_id)
        .limit(1)
        .execute()
    )
    
    if not doc_result.data:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")
        
    document = doc_result.data[0]
    
    # Ensure the user has access to this document's course
    authz.assert_course_member(document["course_id"], current_user)
    
    # If it's a personal document, ensure the user owns it
    if document.get("source_type") == "student_personal" and document.get("uploaded_by") != current_user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Access denied to this document")
    
    # Retrieve all chunks for the document
    chunks = await retrieval.retrieve_document_chunks(data.material_id, limit=200)
    
    if not chunks:
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, 
            "Document has no indexed chunks. Please re-index it first."
        )
        
    try:
        tree = await generate_drilldown_mindmap(
            chunks=chunks,
            focus_topic=data.topic,
            max_depth=data.max_depth,
            max_children_per_node=data.max_children_per_node
        )
    except LLMError as exc:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            f"Mind map generation failed: {exc}",
        ) from exc

    # Validate the tree matches our Pydantic schema
    from app.models.rag import MindmapNode
    try:
        validated_tree = MindmapNode.model_validate(tree)
    except Exception:
        # If LLM returned something unexpected, still try to use it
        validated_tree = MindmapNode(
            title=tree.get("title", "Mind Map"),
            description=tree.get("description", ""),
            children=[]
        )

    # Try to persist the mindmap (best-effort — table may not exist yet)
    saved_id = None
    saved_at = None
    try:
        insert_res = (
            supabase.table("mindmaps")
            .insert(
                {
                    "material_id": data.material_id,
                    "user_id": current_user.id,
                    "topic": data.topic,
                    "tree_json": tree,
                }
            )
            .execute()
        )
        if insert_res.data:
            saved_id = insert_res.data[0].get("id")
            saved_at = insert_res.data[0].get("created_at")
    except Exception as db_exc:
        logger.warning("Could not persist mindmap (table may not exist): %s", db_exc)

    return MindmapResponse(
        id=saved_id,
        material_id=data.material_id,
        tree=validated_tree,
        created_at=saved_at,
    )


@router.get("/mindmap/{mindmap_id}", response_model=MindmapResponse)
async def get_mindmap(
    mindmap_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """Fetch a previously generated mind map."""
    supabase = get_supabase_admin()
    
    res = (
        supabase.table("mindmaps")
        .select("*")
        .eq("id", mindmap_id)
        .limit(1)
        .execute()
    )
    
    if not res.data:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Mind map not found")
        
    mindmap = res.data[0]
    
    if mindmap["user_id"] != current_user.id:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Access denied to this mind map")
        
    # Ensure it's correctly mapped to response model
    # Supabase returns tree_json, we map it to tree
    return {
        "id": mindmap["id"],
        "material_id": mindmap["material_id"],
        "tree": mindmap["tree_json"],
        "created_at": mindmap["created_at"]
    }


@router.get("/documents/{course_id}", response_model=list[ContentDocumentResponse])
async def list_content_documents(
    course_id: str,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """The RAG corpus for a course, with ingestion status per document."""
    authz.assert_course_staff(course_id, current_user)
    result = (
        get_supabase_admin()
        .table("content_documents")
        .select("*")
        .eq("course_id", course_id)
        .order("created_at", desc=True)
        .execute()
    )
    return result.data or []


@router.post("/documents/{document_id}/reindex", status_code=status.HTTP_202_ACCEPTED)
async def reindex_document(
    document_id: str,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """
    Retry ingestion for one document.

    Useful after a transient failure, or after switching embedding provider —
    vectors from a different model are not comparable and must be rebuilt.
    """

    supabase = get_supabase_admin()
    rows = (
        supabase.table("content_documents")
        .select("*")
        .eq("id", document_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")

    document = rows[0]
    authz.assert_course_staff(document["course_id"], current_user)
    if document.get("source_type") == "student_personal":
        # A student's private upload is not course material; staff must not
        # re-index it (and re-indexing without its owner made it course-wide).
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found")

    # Flip to processing immediately so the Classwork badge updates before
    # the background task has even started.
    supabase.table("content_documents").update(
        {"status": "processing", "error_message": None}
    ).eq("id", document_id).execute()

    from app.services.rag.ingestion import ingest_document

    background_tasks.add_task(
        run_async_in_thread,
        ingest_document,
        document_id=document_id,
        course_id=document["course_id"],
        file_url=document["file_url"],
        file_name=document["file_name"],
        source_type=document["source_type"],
        exam_type=document.get("exam_type"),
        year=document.get("year"),
    )
    return {
        "status": "processing",
        "document_id": document_id,
        "message": "Re-indexing started. Poll materials until status is indexed or failed.",
    }


@router.post("/courses/{course_id}/reindex-all", status_code=status.HTTP_202_ACCEPTED)
async def reindex_all_course_documents(
    course_id: str,
    background_tasks: BackgroundTasks,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """Trigger background re-indexing for all materials/documents belonging to a course."""
    authz.assert_course_staff(course_id, current_user)
    supabase = get_supabase_admin()

    docs = (
        supabase.table("content_documents")
        .select("id, file_url, file_name, source_type, exam_type, year")
        .eq("course_id", course_id)
        # Students' private uploads are theirs, not course material — and
        # re-indexing them here dropped their owner, exposing them course-wide.
        .neq("source_type", "student_personal")
        .execute()
        .data or []
    )

    if not docs:
        return {"status": "success", "message": "No documents to re-index", "count": 0}

    from app.services.rag.ingestion import ingest_document

    supabase.table("content_documents").update(
        {"status": "processing", "error_message": None}
    ).in_("id", [d["id"] for d in docs]).execute()

    for doc in docs:
        background_tasks.add_task(
            run_async_in_thread,
            ingest_document,
            document_id=doc["id"],
            course_id=course_id,
            file_url=doc["file_url"],
            file_name=doc["file_name"],
            source_type=doc["source_type"],
            exam_type=doc.get("exam_type"),
            year=doc.get("year"),
        )

    return {
        "status": "processing",
        "count": len(docs),
        "message": f"Re-indexing started for {len(docs)} documents.",
    }


# ─────────────────────────────────────────────────────────────────────────────
# Generation
# ─────────────────────────────────────────────────────────────────────────────


@router.post("/generate", response_model=GeneratedSetResponse)
async def generate(
    data: GenerationRequest,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Full generation API (teacher Paper Style drafts and exam-style practice).

    Paper Style and style-aware quizzes follow the course's Internal/External
    paper blueprint; see services/rag/quiz_engine.py for the pipeline.
    """
    kind = data.exam_type if (data.mode == "paper_style" or data.style_aware) and data.exam_type else "normal"
    outcome = await quiz_engine.generate_set(
        user=current_user,
        course_id=data.course_id,
        kind=kind,
        mode=data.mode,
        prompt=data.prompt,
        topic_tags=data.topic_tags,
        question_types=list(data.question_types),
        question_count=data.question_count,
        difficulty=data.difficulty,
    )
    result = await _load_set(outcome["set_id"])
    result["warnings"] = outcome["warnings"]
    return result


@router.post("/quiz/generate", response_model=GeneratedSetResponse)
async def generate_student_quiz(
    data: QuizGenerationRequest,
    current_user: CurrentUser = Depends(require_role("student", "admin", "teacher")),
):
    """
    Student quiz: Normal, Internal or External.

    Internal/External follow the paper style the teacher saved for this course
    (or one learned from past papers); with none saved, a normal quiz is made
    and the response says so. Words in the request ("only MCQs", "10 short
    questions", "hard") narrow the types, count and difficulty.
    """
    outcome = await quiz_engine.generate_set(
        user=current_user,
        course_id=data.course_id,
        kind=data.quiz_kind,
        mode="quiz_generation",
        prompt=data.prompt,
        topic_tags=data.topic_tags,
        question_types=list(data.question_types),
        question_count=data.question_count,
        difficulty=data.difficulty,
    )
    result = await _load_set(outcome["set_id"])
    result["warnings"] = outcome["warnings"]
    return result


@router.get("/blueprint/{course_id}/{exam_type}")
async def get_blueprint(
    course_id: str,
    exam_type: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    The paper pattern an Internal/External quiz will follow for this course
    (sections, types, counts, marks) — structure only, never questions.
    """
    if exam_type not in ("internal", "external"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "exam_type must be internal or external")
    authz.assert_course_member(course_id, current_user)
    found = blueprint.resolve_blueprint(course_id, exam_type)
    if not found:
        return {"exists": False, "blueprint": None, "summary": None}
    return {"exists": True, "blueprint": found, "summary": blueprint.describe(found)}


@router.get("/sets", response_model=list[GeneratedSetResponse])
async def list_generated_sets(
    course_id: Optional[str] = Query(None),
    mode: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=100),
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    The caller's generation history.

    A teacher additionally sees Paper Style drafts by colleagues on courses
    they teach, so a set can be reviewed by whoever is on duty.
    """
    supabase = get_supabase_admin()
    query = supabase.table("generated_sets").select(
        "*, courses(name, code), profiles!generated_sets_requested_by_fkey(full_name)"
    )

    if current_user.role == "student":
        # Never expose Paper Style output to a student (PRD §14).
        query = query.eq("requested_by", current_user.id).eq("mode", "quiz_generation")
    elif current_user.role == "teacher":
        taught = authz.get_user_course_ids(current_user, role="teacher")
        clauses = [f"requested_by.eq.{current_user.id}"]
        if taught:
            clauses.append(f"course_id.in.({','.join(taught)})")
        query = query.or_(",".join(clauses))

    if course_id:
        query = query.eq("course_id", course_id)
    if mode:
        query = query.eq("mode", mode)

    result = query.order("created_at", desc=True).limit(limit).execute()

    sets = []
    for row in (result.data or []):
        course = row.pop("courses", None) or {}
        requester = row.pop("profiles!generated_sets_requested_by_fkey", None)
        if requester is None:
            requester = row.pop("profiles", None) or {}
        row["course_name"] = course.get("name")
        row["course_code"] = course.get("code")
        row["requester_name"] = (requester or {}).get("full_name")
        row["questions"] = []  # list view stays light; fetch the set for detail
        sets.append(row)
    return sets


@router.get("/sets/{set_id}", response_model=GeneratedSetResponse)
async def get_generated_set(
    set_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """One set with all its questions."""
    authz.assert_set_access(set_id, current_user)
    return await _load_set(set_id)


@router.get("/sets/{set_id}/export")
async def export_set_pdf(
    set_id: str,
    include_answers: bool = Query(True, description="Include the answer key"),
    include_sources: bool = Query(False, description="Include source citations"),
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Download a set as PDF (PRD §8.2 Stage 7).

    A draft is watermarked "NOT APPROVED FOR EXAM USE" so an exported draft can
    never be mistaken for a signed-off paper (PRD §14).
    """
    generated_set = authz.assert_set_access(set_id, current_user)
    full = await _load_set(set_id)

    if not full["questions"]:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This set has no questions to export."
        )

    try:
        pdf_bytes = export.render_question_set_pdf(
            generated_set,
            full["questions"],
            course_name=full.get("course_name") or "",
            course_code=full.get("course_code") or "",
            teacher_name=full.get("requester_name") or "",
            include_answers=include_answers,
            include_sources=include_sources,
        )
    except Exception as exc:
        logger.exception("PDF export failed for set %s", set_id)
        raise HTTPException(
            status.HTTP_500_INTERNAL_SERVER_ERROR, f"Could not build the PDF: {exc}"
        ) from exc

    filename = export.suggested_filename(generated_set, full.get("course_code") or "")
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.delete("/sets/{set_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_set(
    set_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """
    Delete a generated set.

    An approved Paper Style set is immutable (PRD §13 Auditability: "Every
    approved Paper Style set is versioned and immutable once locked").
    """
    generated_set = authz.assert_set_access(set_id, current_user)

    if generated_set["mode"] == "paper_style":
        if generated_set["status"] == "approved":
            raise HTTPException(
                status.HTTP_409_CONFLICT,
                "An approved paper set is locked for audit and cannot be deleted.",
            )
        authz.assert_set_access(set_id, current_user, require_staff=True)

    get_supabase_admin().table("generated_sets").delete().eq("id", set_id).execute()


# ─────────────────────────────────────────────────────────────────────────────
# Teacher review (PRD §8.2 Stage 6)
# ─────────────────────────────────────────────────────────────────────────────


@router.patch(
    "/sets/{set_id}/questions/{question_id}", response_model=GeneratedQuestionResponse
)
async def edit_question(
    set_id: str,
    question_id: str,
    data: QuestionEditRequest,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """Edit one question in a draft."""
    generated_set = authz.assert_set_access(set_id, current_user, require_staff=True)
    _assert_editable(generated_set)

    supabase = get_supabase_admin()
    question = _load_question(question_id, set_id)

    updates = data.model_dump(exclude_none=True)
    updates["teacher_edited"] = True

    # A teacher's own wording has not been machine-verified, so drop the stale
    # score rather than let an edited question keep the original's credibility.
    if "question_text" in updates or "correct_answer" in updates:
        updates["faithfulness_score"] = None
        updates["verification_note"] = "Edited by a teacher after verification"

    result = (
        supabase.table("generated_questions")
        .update(updates)
        .eq("id", question_id)
        .eq("set_id", set_id)
        .execute()
    )
    if not result.data:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Question not found")

    _recalculate_totals(set_id)
    return result.data[0]


@router.post(
    "/sets/{set_id}/questions/{question_id}/regenerate",
    response_model=GeneratedQuestionResponse,
)
async def regenerate_question(
    set_id: str,
    question_id: str,
    data: RegenerateQuestionRequest,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """
    Replace one question with a fresh one (PRD §8.2 Stage 6).

    The replacement is generated against the same course material and told
    which questions already exist, so it does not duplicate the rest of the set.
    """
    settings = get_settings()
    supabase = get_supabase_admin()

    generated_set = authz.assert_set_access(set_id, current_user, require_staff=True)
    _assert_editable(generated_set)
    question = _load_question(question_id, set_id)

    siblings = (
        supabase.table("generated_questions")
        .select("question_text")
        .eq("set_id", set_id)
        .neq("id", question_id)
        .execute()
        .data
        or []
    )

    config = generated_set.get("generation_config") or {}
    request = GenerationRequest(
        course_id=generated_set["course_id"],
        mode=generated_set["mode"],
        exam_type=generated_set.get("exam_type"),
        topic_tags=generated_set.get("topic_tags") or [],
        difficulty=generated_set.get("difficulty") or "medium",
        question_count=1,
        question_types=config.get("question_types") or [question["question_type"]],
    )

    try:
        chunks = await retrieval.retrieve_chunks(
            query=request.retrieval_query() or question["question_text"],
            course_id=request.course_id,
            top_k=settings.RETRIEVAL_TOP_K,
        )
    except RuntimeError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, str(exc)) from exc

    if not chunks:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "No indexed material is available to regenerate from."
        )

    profile = None
    if request.mode == "paper_style" and request.exam_type:
        profile = await style_profile.get_style_profile(request.course_id, request.exam_type)

    try:
        replacement = await generation.regenerate_single_question(
            request=request,
            context_chunks=chunks,
            existing_questions=[s["question_text"] for s in siblings],
            instruction=data.instruction,
            style_profile=profile,
        )
    except LLMError as exc:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, f"The model was unreachable: {exc}"
        ) from exc

    if not replacement:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "Could not produce a distinct replacement question from this material.",
        )

    kept, _ = await verification.verify_question_set([replacement], chunks)
    if not kept:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "The replacement failed grounding verification, so the original "
            "question was left in place.",
        )
    replacement = kept[0]

    result = (
        supabase.table("generated_questions")
        .update(
            {
                "question_text": replacement["question_text"],
                "question_type": replacement["question_type"],
                "options": replacement.get("options"),
                "correct_answer": replacement["correct_answer"],
                "explanation": replacement.get("explanation"),
                "marks": replacement.get("marks") or question["marks"],
                "bloom_level": replacement.get("bloom_level"),
                # Keep the original section so the paper's structure holds.
                "section": question.get("section") or replacement.get("section"),
                "source_chunk_ids": replacement.get("source_ids") or [],
                "source_texts": generation.serialise_sources(replacement, chunks),
                "faithfulness_score": replacement.get("faithfulness_score"),
                "verification_note": replacement.get("verification_note"),
                "teacher_edited": False,
            }
        )
        .eq("id", question_id)
        .execute()
    )

    _recalculate_totals(set_id)
    return result.data[0]


@router.delete(
    "/sets/{set_id}/questions/{question_id}", status_code=status.HTTP_204_NO_CONTENT
)
async def delete_question(
    set_id: str,
    question_id: str,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """Remove a question from a draft and renumber the rest."""
    supabase = get_supabase_admin()
    generated_set = authz.assert_set_access(set_id, current_user, require_staff=True)
    _assert_editable(generated_set)
    _load_question(question_id, set_id)

    supabase.table("generated_questions").delete().eq("id", question_id).eq(
        "set_id", set_id
    ).execute()

    # Close the gap so Q1..Qn stays contiguous in the UI and the PDF.
    remaining = (
        supabase.table("generated_questions")
        .select("id")
        .eq("set_id", set_id)
        .order("question_order")
        .execute()
        .data
        or []
    )
    for index, row in enumerate(remaining, start=1):
        supabase.table("generated_questions").update({"question_order": index}).eq(
            "id", row["id"]
        ).execute()

    _recalculate_totals(set_id)


@router.post("/sets/{set_id}/approve", response_model=GeneratedSetResponse)
async def approve_set(
    set_id: str,
    data: SetApprovalRequest,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """
    Approve or reject a Paper Style draft (PRD §8.2 Stage 6).

    Approval locks the set: it becomes immutable and auditable (PRD §13). A set
    can only be approved once — re-approving would silently move the audit
    timestamp.
    """
    generated_set = authz.assert_set_access(set_id, current_user, require_staff=True)

    if generated_set["mode"] != "paper_style":
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST,
            "Only Paper Style sets go through the review gate.",
        )
    if generated_set["status"] == "approved":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This set is already approved and locked.",
        )

    supabase = get_supabase_admin()

    if data.status == "approved":
        count = (
            supabase.table("generated_questions")
            .select("id", count="exact")
            .eq("set_id", set_id)
            .execute()
            .count
            or 0
        )
        if count == 0:
            raise HTTPException(
                status.HTTP_409_CONFLICT, "An empty set cannot be approved."
            )

    updates: dict = {"status": data.status}
    if data.status == "approved":
        updates["approved_by"] = current_user.id
        updates["approved_at"] = datetime.now(timezone.utc).isoformat()

    supabase.table("generated_sets").update(updates).eq("id", set_id).execute()

    course = authz.assert_course_exists(generated_set["course_id"])
    await notice_service.create_system_notice(
        title=f"Paper draft {data.status}: {course['code']}",
        body=(
            f"{current_user.full_name} {data.status} a "
            f"{generated_set.get('exam_type') or ''} paper draft for "
            f"{course['name']}."
        ),
        notice_type="admin",
        posted_by=current_user.id,
        # Audit trail for staff only — students must not learn that an exam
        # paper was approved (PRD §14).
        target_roles=["admin", "teacher"],
    )

    return await _load_set(set_id)


# ─────────────────────────────────────────────────────────────────────────────
# Quiz attempts (student)
# ─────────────────────────────────────────────────────────────────────────────


@router.post("/attempts", response_model=QuizAttemptResponse, status_code=status.HTTP_201_CREATED)
async def start_quiz_attempt(
    data: QuizAttemptCreate,
    current_user: CurrentUser = Depends(require_role("student")),
):
    """
    Begin an attempt at a generated quiz.

    Reuses an existing in-progress attempt rather than creating a second one,
    so a page reload does not fork the student's answers across two rows.
    """
    supabase = get_supabase_admin()
    generated_set = authz.assert_set_access(data.set_id, current_user)

    if generated_set["mode"] != "quiz_generation":
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This set is not a practice quiz.")

    existing = (
        supabase.table("student_quiz_attempts")
        .select("*")
        .eq("set_id", data.set_id)
        .eq("student_id", current_user.id)
        .eq("status", "in_progress")
        .order("started_at", desc=True)
        .limit(1)
        .execute()
        .data
        or []
    )

    if existing:
        attempt = existing[0]
    else:
        try:
            inserted = (
                supabase.table("student_quiz_attempts")
                .insert({"student_id": current_user.id, "set_id": data.set_id, "status": "in_progress"})
                .execute()
                .data
            )
            if not inserted:
                raise ValueError("Insert returned empty data")
            attempt = inserted[0]
        except Exception as exc:
            logger.exception("Failed to create quiz attempt for set %s", data.set_id)
            raise HTTPException(
                status.HTTP_500_INTERNAL_SERVER_ERROR,
                f"Could not create quiz attempt: {exc}"
            ) from exc

    attempt["questions"] = _load_questions(data.set_id, hide_answers=True)
    attempt["results"] = []
    return attempt


@router.post("/attempts/{attempt_id}/submit", response_model=QuizAttemptResponse)
async def submit_quiz_attempt(
    attempt_id: str,
    data: QuizAnswerSubmit,
    current_user: CurrentUser = Depends(require_role("student")),
):
    """
    Submit and auto-mark an attempt (PRD §8.2 Stage 7).

    Objective types (MCQ, true/false, fill-in-the-blank) are marked
    automatically. Written answers are self-assessed against the model answer,
    so they are excluded from the score denominator — reporting 4/20 because
    sixteen marks were unmarkable would misrepresent the result.
    """
    supabase = get_supabase_admin()
    attempt = authz.assert_attempt_access(attempt_id, current_user)

    if attempt["status"] == "submitted":
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This attempt has already been submitted."
        )

    questions = _load_questions(attempt["set_id"], hide_answers=False)
    if not questions:
        raise HTTPException(status.HTTP_409_CONFLICT, "This quiz has no questions.")

    results: list[QuestionResult] = []
    auto_marks_available = 0
    auto_marks_earned = 0.0
    total_marks = 0

    for question in questions:
        marks = int(question.get("marks") or 1)
        total_marks += marks
        given = (data.answers.get(question["id"]) or "").strip()
        expected = (question.get("correct_answer") or "").strip()
        auto = question["question_type"] in AUTO_GRADED_TYPES

        is_correct: Optional[bool] = None
        awarded = 0.0

        if auto:
            auto_marks_available += marks
            is_correct = _answers_match(given, expected, question)
            if is_correct:
                awarded = marks
                auto_marks_earned += marks

        results.append(
            QuestionResult(
                question_id=question["id"],
                student_answer=given or None,
                correct_answer=expected,
                is_correct=is_correct,
                auto_graded=auto,
                marks=marks,
                awarded=awarded,
            )
        )

    updated = (
        supabase.table("student_quiz_attempts")
        .update(
            {
                "answers": data.answers,
                "score": auto_marks_earned,
                "total_marks": total_marks,
                "auto_graded_marks": auto_marks_available,
                "time_spent_seconds": data.time_spent_seconds,
                "submitted_at": datetime.now(timezone.utc).isoformat(),
                "status": "submitted",
            }
        )
        .eq("id", attempt_id)
        .execute()
    )

    payload = (updated.data or [attempt])[0]
    payload["questions"] = questions
    payload["results"] = [r.model_dump() for r in results]
    return payload


@router.get("/attempts", response_model=list[QuizAttemptResponse])
async def list_quiz_attempts(
    course_id: Optional[str] = Query(None),
    limit: int = Query(30, ge=1, le=100),
    current_user: CurrentUser = Depends(get_current_user),
):
    """The caller's quiz history."""
    supabase = get_supabase_admin()
    query = (
        supabase.table("student_quiz_attempts")
        .select("*, generated_sets(course_id, mode, topic_tags, courses(name, code))")
        .eq("student_id", current_user.id)
        .order("started_at", desc=True)
        .limit(limit)
    )

    attempts = []
    for row in (query.execute().data or []):
        generated_set = row.pop("generated_sets", None) or {}
        if course_id and generated_set.get("course_id") != course_id:
            continue
        course = generated_set.get("courses") or {}
        row["course_name"] = course.get("name")
        row["topic_tags"] = generated_set.get("topic_tags") or []
        row["questions"] = []
        row["results"] = []
        attempts.append(row)
    return attempts


@router.get("/quiz-history")
async def quiz_history(
    course_id: Optional[str] = Query(None),
    limit: int = Query(50, ge=1, le=100),
    current_user: CurrentUser = Depends(require_role("student")),
):
    """
    The student's saved quizzes, newest first, each with every submitted
    attempt (date/time and score) so a quiz can be retaken and progress
    compared. Two queries regardless of how many quizzes/attempts there are.
    """
    supabase = get_supabase_admin()
    query = (
        supabase.table("generated_sets")
        .select("id, course_id, exam_type, topic_tags, difficulty, status, total_questions, total_marks, "
                "generation_config, created_at, courses(name, code)")
        .eq("requested_by", current_user.id)
        .eq("mode", "quiz_generation")
        .eq("status", "draft")  # finished sets only (not generating/failed)
        .order("created_at", desc=True)
        .limit(limit)
    )
    if course_id:
        query = query.eq("course_id", course_id)
    sets = query.execute().data or []
    if not sets:
        return []

    attempts = (
        supabase.table("student_quiz_attempts")
        .select("id, set_id, score, total_marks, auto_graded_marks, started_at, submitted_at, status, time_spent_seconds")
        .eq("student_id", current_user.id)
        .in_("set_id", [row["id"] for row in sets])
        .eq("status", "submitted")
        .order("submitted_at", desc=True)
        .execute()
        .data
        or []
    )
    by_set: dict[str, list[dict]] = {}
    for attempt in attempts:
        by_set.setdefault(attempt["set_id"], []).append(attempt)

    history = []
    for row in sets:
        config = row.get("generation_config") or {}
        course = row.pop("courses", None) or {}
        tries = by_set.get(row["id"], [])
        scored = [a for a in tries if a.get("auto_graded_marks")]
        best = max(scored, key=lambda a: (a.get("score") or 0) / max(a["auto_graded_marks"], 1), default=None)
        history.append({
            "id": row["id"],
            "course_id": row["course_id"],
            "course_name": course.get("name"),
            "course_code": course.get("code"),
            "quiz_kind": config.get("quiz_kind") or ("internal" if row.get("exam_type") == "internal"
                                                      else "external" if row.get("exam_type") == "external" else "normal"),
            "follows_paper_style": bool(config.get("follows_paper_style")),
            "topic_tags": row.get("topic_tags") or [],
            "prompt": config.get("prompt"),
            "difficulty": row.get("difficulty"),
            "total_questions": row.get("total_questions") or 0,
            "total_marks": row.get("total_marks"),
            "created_at": row.get("created_at"),
            "attempt_count": len(tries),
            "best_attempt_id": best["id"] if best else None,
            "attempts": [{
                "id": a["id"],
                "submitted_at": a.get("submitted_at"),
                "started_at": a.get("started_at"),
                "score": a.get("score"),
                # score is out of the auto-marked questions; written answers are self-checked
                "auto_graded_marks": a.get("auto_graded_marks"),
                "total_marks": a.get("total_marks"),
                "time_spent_seconds": a.get("time_spent_seconds"),
            } for a in tries],
        })
    return history


@router.get("/attempts/{attempt_id}", response_model=QuizAttemptResponse)
async def get_quiz_attempt(
    attempt_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    """Review a past attempt, with answers revealed once submitted."""
    attempt = authz.assert_attempt_access(attempt_id, current_user)
    submitted = attempt["status"] == "submitted"
    questions = _load_questions(attempt["set_id"], hide_answers=not submitted)

    attempt["questions"] = questions
    attempt["results"] = []

    if submitted:
        answers = attempt.get("answers") or {}
        results = []
        for question in questions:
            marks = int(question.get("marks") or 1)
            given = (answers.get(question["id"]) or "").strip()
            expected = (question.get("correct_answer") or "").strip()
            auto = question["question_type"] in AUTO_GRADED_TYPES
            is_correct = _answers_match(given, expected, question) if auto else None
            results.append(
                QuestionResult(
                    question_id=question["id"],
                    student_answer=given or None,
                    correct_answer=expected,
                    is_correct=is_correct,
                    auto_graded=auto,
                    marks=marks,
                    awarded=float(marks) if is_correct else 0.0,
                ).model_dump()
            )
        attempt["results"] = results

    return attempt


# ─────────────────────────────────────────────────────────────────────────────
# Style profiles (teacher only — PRD §14)
# ─────────────────────────────────────────────────────────────────────────────


@router.get("/style-profile/{course_id}", response_model=list[StyleProfileResponse])
async def list_style_profiles(
    course_id: str,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """Every style profile for a course."""
    authz.assert_can_read_pyq_corpus(course_id, current_user)
    return await style_profile.list_style_profiles(course_id)


@router.get("/style-profile/{course_id}/{exam_type}", response_model=StyleProfileResponse)
async def get_style_profile(
    course_id: str,
    exam_type: str,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    authz.assert_can_read_pyq_corpus(course_id, current_user)
    profile = await style_profile.get_style_profile(course_id, exam_type)
    if not profile:
        raise HTTPException(
            status.HTTP_404_NOT_FOUND,
            f"No {exam_type} style profile yet. Upload previous-year papers for "
            f"this course (tagged as PYQ with the exam type) and one will be "
            f"built automatically.",
        )
    return profile


@router.post(
    "/style-profile/{course_id}/{exam_type}/recompute",
    response_model=StyleProfileResponse,
)
async def recompute_style_profile(
    course_id: str,
    exam_type: str,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """Rebuild a style profile from the current PYQ data."""
    authz.assert_can_read_pyq_corpus(course_id, current_user)

    if exam_type not in ("internal", "external"):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "exam_type must be 'internal' or 'external'"
        )

    profile = await style_profile.compute_style_profile(course_id, exam_type)
    if not profile:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            f"Not enough PYQ data to compute a {exam_type} style profile for "
            f"this course.",
        )
    return profile


@router.post("/style-profile/manual")
async def save_manual_style_profile(
    data: ManualStyleProfileRequest,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """
    Save the teacher's paper pattern (Internal or External) for a course.

    Stored as the course's blueprint (services/rag/blueprint.py): student
    Internal/External quizzes follow it exactly. It is kept separate from the
    profile learned from past papers, which is neither wiped nor allowed to
    overwrite it.
    """
    authz.assert_course_staff(data.course_id, current_user)
    try:
        saved = blueprint.save_teacher_blueprint(
            data.course_id,
            data.exam_type,
            sections=data.section_structure,
            total_marks=data.total_marks,
            duration_minutes=data.duration_minutes,
            instructions=data.instructions,
            passing_marks=data.passing_marks,
        )
    except ValueError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, str(exc)) from exc
    return {"exists": True, "blueprint": saved, "summary": blueprint.describe(saved)}


@router.post("/sets/manual", response_model=GeneratedSetResponse)
async def create_manual_paper_set(
    data: ManualPaperSetRequest,
    current_user: CurrentUser = Depends(require_role("admin", "teacher")),
):
    """
    Manually create and persist a Paper Style question set (Internal 30 / External 70 marks).
    """
    authz.assert_course_staff(data.course_id, current_user)
    supabase = get_supabase_admin()

    # Skip blank rows rather than saving placeholder text.
    questions = [q for q in data.questions if (q.question_text or "").strip()]
    total_q = len(questions)
    calc_total_marks = data.total_marks

    # Insert generated set
    set_row = (
        supabase.table("generated_sets")
        .insert({
            "requested_by": current_user.id,
            "course_id": data.course_id,
            "mode": "paper_style",
            "exam_type": data.exam_type,
            "topic_tags": [],
            "difficulty": "medium",
            "status": data.status,
            "total_questions": total_q,
            "total_marks": calc_total_marks,
            "generation_config": {
                "manual_entry": True,
                "title": data.title,
                "duration_minutes": data.duration_minutes,
                "instructions": data.instructions,
                "section_structure": data.section_structure,
            },
        })
        .execute()
    )
    set_id = (set_row.data or [{}])[0].get("id")
    if not set_id:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Could not create manual set")

    # Insert questions in one batch, with the real column names
    # (question_order; there is no topic_tag/position column).
    records = [
        {
            "set_id": set_id,
            "question_text": q.question_text.strip(),
            "question_type": q.question_type,
            "marks": q.marks,
            "section": q.section or "Section A",
            "options": q.options if q.question_type == "mcq" else None,
            "correct_answer": q.correct_answer or "",
            "bloom_level": q.bloom_level or "understand",
            "question_order": index,
            "teacher_edited": True,
        }
        for index, q in enumerate(questions, start=1)
    ]
    inserted_questions = (
        supabase.table("generated_questions").insert(records).execute().data or []
    ) if records else []

    full_set = (
        supabase.table("generated_sets")
        .select("*, courses(name, code), profiles!generated_sets_requested_by_fkey(full_name)")
        .eq("id", set_id)
        .single()
        .execute()
        .data
    )
    if full_set:
        course_data = full_set.pop("courses", None) or {}
        full_set["course_name"] = course_data.get("name")
        full_set["course_code"] = course_data.get("code")
        full_set["questions"] = inserted_questions
        return full_set

    return {
        "id": set_id,
        "requested_by": current_user.id,
        "course_id": data.course_id,
        "mode": "paper_style",
        "exam_type": data.exam_type,
        "status": data.status,
        "total_questions": total_q,
        "total_marks": calc_total_marks,
        "questions": inserted_questions,
    }


# ─────────────────────────────────────────────────────────────────────────────
# Helpers
# ─────────────────────────────────────────────────────────────────────────────


def _assert_editable(generated_set: dict) -> None:
    if generated_set["status"] == "approved":
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This set is approved and locked for audit. Reject it first, or "
            "generate a new draft.",
        )


def _load_question(question_id: str, set_id: str) -> dict:
    rows = (
        get_supabase_admin()
        .table("generated_questions")
        .select("*")
        .eq("id", question_id)
        .eq("set_id", set_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Question not found")
    return rows[0]


def _load_questions(set_id: str, hide_answers: bool = False) -> list[dict]:
    """
    Questions for a set.

    `hide_answers` blanks the answer key while a quiz is still in progress —
    otherwise the correct answers are sitting in the network response the
    student can simply read.
    """
    rows = (
        get_supabase_admin()
        .table("generated_questions")
        .select("*")
        .eq("set_id", set_id)
        .order("question_order")
        .execute()
        .data
        or []
    )

    if hide_answers:
        for row in rows:
            row["correct_answer"] = ""
            row["explanation"] = None
    return rows


def _recalculate_totals(set_id: str) -> None:
    """Keep the set's question and marks totals in step after an edit."""
    supabase = get_supabase_admin()
    rows = (
        supabase.table("generated_questions")
        .select("marks")
        .eq("set_id", set_id)
        .execute()
        .data
        or []
    )
    supabase.table("generated_sets").update(
        {
            "total_questions": len(rows),
            "total_marks": sum(int(r.get("marks") or 0) for r in rows),
        }
    ).eq("id", set_id).execute()


def _answers_match(given: str, expected: str, question: dict) -> bool:
    """
    Compare a student's answer with the key.

    MCQ answers are stored as a bare option letter by
    `generation._normalise_mcq`, but the UI may submit either the letter or the
    full option text, so accept both. Fill-in-the-blank is compared
    case- and punctuation-insensitively; anything stricter fails on a trailing
    full stop.
    """
    if not given:
        return False

    given_clean = given.strip().lower()
    expected_clean = expected.strip().lower()

    if question["question_type"] == "mcq":
        if given_clean == expected_clean:
            return True
        # The student sent the whole option, e.g. "B) Chlorophyll".
        options = question.get("options") or []
        for option in options:
            letter = str(option)[:1].upper()
            if letter == expected.strip().upper():
                body = str(option)[2:].strip().lower() if len(str(option)) > 2 else ""
                return given_clean in (str(option).strip().lower(), body)
        return False

    if question["question_type"] == "true_false":
        truthy = {"true", "t", "yes"}
        falsy = {"false", "f", "no"}
        if expected_clean in truthy:
            return given_clean in truthy
        if expected_clean in falsy:
            return given_clean in falsy
        return given_clean == expected_clean

    # fill_blank
    import re

    normalise = lambda text: re.sub(r"[^a-z0-9 ]", "", text).strip()  # noqa: E731
    return normalise(given_clean) == normalise(expected_clean)


async def _load_set(set_id: str) -> dict:
    """A set with its course, requester and questions."""
    supabase = get_supabase_admin()
    rows = (
        supabase.table("generated_sets")
        .select("*, courses(name, code), profiles!generated_sets_requested_by_fkey(full_name)")
        .eq("id", set_id)
        .limit(1)
        .execute()
        .data
        or []
    )
    if not rows:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Generated set not found")

    result = rows[0]
    course = result.pop("courses", None) or {}
    requester = result.pop("profiles!generated_sets_requested_by_fkey", None)
    if requester is None:
        requester = result.pop("profiles", None) or {}

    result["course_name"] = course.get("name")
    result["course_code"] = course.get("code")
    result["requester_name"] = (requester or {}).get("full_name")
    result["questions"] = _load_questions(set_id)
    result.setdefault("warnings", [])
    return result
