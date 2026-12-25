"""
Academix AI — Small helpers over the Supabase query builder.

PostgREST returns at most 1000 rows per request and `in.(…)` filters travel in
the URL, so long lists have to be paged and chunked rather than sent as is.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Callable, Iterable, Optional

PAGE = 1000
CHUNK = 100


def fetch_all(build: Callable[[], Any]) -> list[dict]:
    """Every row of a query. `build` returns a fresh, ORDERED query each call."""
    rows: list[dict] = []
    while True:
        batch = build().range(len(rows), len(rows) + PAGE - 1).execute().data or []
        rows.extend(batch)
        if len(batch) < PAGE:
            return rows


def fetch_in(build: Callable[[], Any], column: str, values: Iterable[str]) -> list[dict]:
    """Rows whose `column` is in `values`, however many values there are."""
    unique = list(dict.fromkeys(values))
    rows: list[dict] = []
    for i in range(0, len(unique), CHUNK):
        part = unique[i:i + CHUNK]
        rows.extend(fetch_all(lambda: build().in_(column, part).order("id")))
    return rows


def first(query: Any) -> Optional[dict]:
    rows = query.limit(1).execute().data or []
    return rows[0] if rows else None


def parse_ts(value: Any) -> Optional[datetime]:
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    else:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def now() -> datetime:
    return datetime.now(timezone.utc)


def profiles_by_id(ids: Iterable[str]) -> dict[str, dict]:
    from app.database import get_supabase_admin

    sb = get_supabase_admin()
    rows = fetch_in(
        lambda: sb.table("profiles").select("id, full_name, email, avatar_url"), "id", [i for i in ids if i]
    )
    return {r["id"]: r for r in rows}


def course_students(course_id: str) -> list[dict]:
    """[{id, full_name, email, avatar_url}] for a course, by name."""
    from app.database import get_supabase_admin

    sb = get_supabase_admin()
    rows = fetch_all(
        lambda: sb.table("enrollments").select("id, user_id")
        .eq("course_id", course_id).eq("role", "student").order("id")
    )
    people = profiles_by_id(r["user_id"] for r in rows)
    return sorted(people.values(), key=lambda p: (p.get("full_name") or p["email"]).lower())
