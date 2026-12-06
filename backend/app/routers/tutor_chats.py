"""
Academix AI — saved AI-tutor chats (Quiz Generation page).

A conversation is owned by one user. Its transcript (chat turns, quizzes with
the student's answers and results, mind maps) is stored as JSONB so the chat
reopens exactly as it was left and can be continued — like ChatGPT's history.

    GET    /api/rag/conversations          list (newest first, no transcripts)
    POST   /api/rag/conversations          create
    GET    /api/rag/conversations/{id}     one, with transcript
    PUT    /api/rag/conversations/{id}     save transcript / rename
    DELETE /api/rag/conversations/{id}     delete
"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, field_validator

from app.database import get_supabase_admin
from app.dependencies import CurrentUser, get_current_user
from app.utils.concurrency import ThreadedRoute

router = APIRouter(route_class=ThreadedRoute)

TABLE = "tutor_conversations"
MAX_MESSAGES = 600
MAX_TRANSCRIPT_BYTES = 4_000_000  # quizzes carry their questions; 4 MB is hundreds of them
LIST_COLUMNS = "id, course_id, title, message_count, created_at, updated_at, courses(name, code)"


def _clean_title(value: Optional[str]) -> Optional[str]:
    if value is None:
        return None
    title = " ".join(value.split())[:120]
    return title or "New chat"


class ConversationWrite(BaseModel):
    course_id: Optional[str] = None
    title: Optional[str] = Field(None, max_length=500)
    messages: Optional[list[dict[str, Any]]] = None
    state: Optional[dict[str, Any]] = None

    @field_validator("messages")
    @classmethod
    def _bounded(cls, value: Optional[list[dict[str, Any]]]) -> Optional[list[dict[str, Any]]]:
        if value is not None and len(value) > MAX_MESSAGES:
            raise ValueError(f"A chat can hold at most {MAX_MESSAGES} messages — start a new chat.")
        return value


def _check_size(body: ConversationWrite) -> None:
    size = len(json.dumps(body.messages or [], default=str)) + len(json.dumps(body.state or {}, default=str))
    if size > MAX_TRANSCRIPT_BYTES:
        raise HTTPException(
            status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            "This chat has become too long to save. Start a new chat to keep going.",
        )


def _shape(row: dict) -> dict:
    course = row.pop("courses", None) or {}
    row["course_name"] = course.get("name")
    row["course_code"] = course.get("code")
    return row


def _owned(conversation_id: str, user: CurrentUser, columns: str = "*") -> dict:
    rows = (
        get_supabase_admin().table(TABLE).select(columns)
        .eq("id", conversation_id).eq("user_id", user.id).limit(1).execute().data
    )
    if not rows:
        # Same answer for "missing" and "someone else's" — don't reveal which.
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Chat not found.")
    return rows[0]


def _assert_course_access(course_id: Optional[str], user: CurrentUser) -> None:
    if not course_id:
        return
    from app.services import authz  # local import: keeps router import cheap

    authz.assert_course_member(course_id, user)


@router.get("")
async def list_conversations(
    limit: int = Query(100, ge=1, le=200),
    current_user: CurrentUser = Depends(get_current_user),
):
    rows = (
        get_supabase_admin().table(TABLE).select(LIST_COLUMNS)
        .eq("user_id", current_user.id)
        .order("updated_at", desc=True)
        .limit(limit)
        .execute().data
    ) or []
    return [_shape(r) for r in rows]


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_conversation(
    body: ConversationWrite,
    current_user: CurrentUser = Depends(get_current_user),
):
    _check_size(body)
    _assert_course_access(body.course_id, current_user)
    messages = body.messages or []
    row = {
        "user_id": current_user.id,
        "course_id": body.course_id,
        "title": _clean_title(body.title) or "New chat",
        "messages": messages,
        "state": body.state or {},
        "message_count": len(messages),
    }
    created = get_supabase_admin().table(TABLE).insert(row).execute().data or []
    if not created:
        raise HTTPException(status.HTTP_500_INTERNAL_SERVER_ERROR, "Could not save the chat.")
    return _shape(_owned(created[0]["id"], current_user, LIST_COLUMNS))


@router.get("/{conversation_id}")
async def get_conversation(
    conversation_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    return _shape(_owned(conversation_id, current_user, "*, courses(name, code)"))


@router.put("/{conversation_id}")
async def update_conversation(
    conversation_id: str,
    body: ConversationWrite,
    current_user: CurrentUser = Depends(get_current_user),
):
    _owned(conversation_id, current_user, "id")
    _check_size(body)
    changes: dict[str, Any] = {}
    if body.title is not None:
        changes["title"] = _clean_title(body.title)
    if body.messages is not None:
        changes["messages"] = body.messages
        changes["message_count"] = len(body.messages)
    if body.state is not None:
        changes["state"] = body.state
    if body.course_id is not None:
        _assert_course_access(body.course_id, current_user)
        changes["course_id"] = body.course_id
    if changes:
        changes["updated_at"] = datetime.now(timezone.utc).isoformat()
        (
            get_supabase_admin().table(TABLE).update(changes)
            .eq("id", conversation_id).eq("user_id", current_user.id).execute()
        )
    return _shape(_owned(conversation_id, current_user, LIST_COLUMNS))


@router.delete("/{conversation_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_conversation(
    conversation_id: str,
    current_user: CurrentUser = Depends(get_current_user),
):
    _owned(conversation_id, current_user, "id")
    get_supabase_admin().table(TABLE).delete().eq("id", conversation_id).eq("user_id", current_user.id).execute()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
