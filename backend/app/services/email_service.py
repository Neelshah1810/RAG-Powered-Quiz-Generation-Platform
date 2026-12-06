"""
Academix AI — Transactional email via Resend (https://resend.com).

Used for:
  * sign-in codes (passwordless login),
  * password-reset codes,
  * account invitations when an admin adds a student or teacher,
  * an email copy of every Notice Board notification.

Configure in backend/.env:

    RESEND_API_KEY=re_...
    EMAIL_FROM="Academix AI <onboarding@resend.dev>"

`onboarding@resend.dev` is Resend's shared test sender: it only delivers to the
email address that owns the Resend account. To email students and teachers,
verify your domain at resend.com/domains and set EMAIL_FROM to an address on it
(e.g. "Academix AI <noreply@your-college.edu>").

When RESEND_API_KEY is empty this module is a logged no-op. The in-app Notice
Board is the surface the product depends on; email is a copy.

Notification fan-out runs on a small background pool so posting a notice never
waits on the email provider. Sign-in and reset codes are sent inline so the
user hears straight away if delivery failed.
"""

from __future__ import annotations

import logging
from concurrent.futures import ThreadPoolExecutor
from typing import Any, Callable, Optional

import httpx

from app.config import get_settings
from app.database import get_supabase_admin
from app.services import email_templates

logger = logging.getLogger(__name__)

RESEND_URL = "https://api.resend.com/emails"
RESEND_BATCH_URL = "https://api.resend.com/emails/batch"
BATCH_SIZE = 100  # Resend's per-request ceiling for /emails/batch

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="email")


class EmailError(RuntimeError):
    """Delivery failed; the message is safe to show a user."""


def is_configured() -> bool:
    return bool(get_settings().RESEND_API_KEY.strip())


def _headers() -> dict[str, str]:
    return {
        "Authorization": f"Bearer {get_settings().RESEND_API_KEY.strip()}",
        "Content-Type": "application/json",
    }


def _message(to: str, subject: str, html: str, text: str, tag: str) -> dict[str, Any]:
    return {
        "from": get_settings().EMAIL_FROM,
        "to": [to],
        "subject": subject,
        "html": html,
        "text": text,
        "tags": [{"name": "category", "value": tag}],
    }


def _explain(response: httpx.Response) -> str:
    try:
        return response.json().get("message") or response.text
    except ValueError:
        return response.text


def send(to: str, subject: str, html: str, text: str, *, tag: str = "transactional") -> bool:
    """Send one email. Raises EmailError on failure (callers decide what to show)."""
    if not is_configured():
        logger.info("Email not configured; would have sent %r to %s", subject, to)
        return False
    try:
        response = httpx.post(RESEND_URL, headers=_headers(),
                              json=_message(to, subject, html, text, tag), timeout=15)
    except httpx.HTTPError as exc:
        logger.error("Resend unreachable sending %r: %s", subject, exc)
        raise EmailError("The email service is unreachable. Please try again in a minute.") from exc
    if response.status_code >= 400:
        reason = _explain(response)
        logger.error("Resend rejected %r to %s (%s): %s", subject, to, response.status_code, reason)
        raise EmailError("We couldn't send the email right now. Please try again shortly.")
    logger.info("Emailed %r to %s", subject, to)
    return True


def send_many(messages: list[dict[str, Any]]) -> int:
    """Send personalised messages through Resend's batch API. Never raises."""
    if not messages:
        return 0
    if not is_configured():
        logger.info("Email not configured; skipping %d message(s)", len(messages))
        return 0
    sent = 0
    for start in range(0, len(messages), BATCH_SIZE):
        chunk = messages[start:start + BATCH_SIZE]
        try:
            response = httpx.post(RESEND_BATCH_URL, headers=_headers(), json=chunk, timeout=30)
        except httpx.HTTPError as exc:
            logger.error("Resend unreachable for a batch of %d: %s", len(chunk), exc)
            continue
        if response.status_code >= 400:
            # A batch is all-or-nothing. With the shared test sender the usual
            # cause is a recipient other than the account owner; fall back to
            # one-by-one so the deliverable messages still go out.
            logger.warning("Resend batch rejected (%s): %s; retrying individually",
                           response.status_code, _explain(response))
            for msg in chunk:
                try:
                    r = httpx.post(RESEND_URL, headers=_headers(), json=msg, timeout=15)
                    if r.status_code < 400:
                        sent += 1
                    else:
                        logger.info("Resend skipped %s: %s", msg["to"][0], _explain(r))
                except httpx.HTTPError as exc:
                    logger.error("Resend unreachable for %s: %s", msg["to"][0], exc)
            continue
        sent += len(chunk)
    logger.info("Emailed %d of %d message(s)", sent, len(messages))
    return sent


def in_background(fn: Callable[..., Any], *args: Any, **kwargs: Any) -> None:
    """Run a send off the request path; failures are logged, never raised."""
    def run() -> None:
        try:
            fn(*args, **kwargs)
        except Exception:
            logger.exception("Background email task %s failed", getattr(fn, "__name__", fn))
    _pool.submit(run)


# ── Auth emails ───────────────────────────────────────────────────────


def send_login_code(email: str, name: Optional[str], code: str) -> None:
    subject, html, text = email_templates.login_code(
        name=name, code=code, minutes=get_settings().EMAIL_OTP_EXPIRY_MINUTES)
    send(email, subject, html, text, tag="login_code")


def send_password_reset(email: str, name: Optional[str], code: str) -> None:
    subject, html, text = email_templates.password_reset(
        name=name, code=code, minutes=get_settings().EMAIL_OTP_EXPIRY_MINUTES)
    send(email, subject, html, text, tag="password_reset")


def send_invitation(email: str, name: Optional[str], role: str, invited_by: Optional[str]) -> None:
    subject, html, text = email_templates.invitation(
        name=name, email=email, role=role, invited_by=invited_by)
    send(email, subject, html, text, tag="invitation")


# ── Notice Board ──────────────────────────────────────────────────────


def _resolve_recipients(notice: dict) -> list[dict]:
    """
    Profiles (email, full_name) entitled to see a notice.

    Mirrors the visibility rules in `notice_service.list_notices`, so the email
    audience is never wider than the in-app audience.
    """
    supabase = get_supabase_admin()
    columns = "id, email, full_name"

    if notice.get("target_user_id"):
        return supabase.table("profiles").select(columns).eq("id", notice["target_user_id"]).execute().data or []

    if notice.get("course_id"):
        enrolled = supabase.table("enrollments").select("user_id").eq("course_id", notice["course_id"]).execute().data or []
        ids = [r["user_id"] for r in enrolled]
        if not ids:
            return []
        return supabase.table("profiles").select(columns).in_("id", ids).execute().data or []

    roles = notice.get("target_roles") or ["admin", "teacher", "student"]
    return supabase.table("profiles").select(columns).in_("role", roles).execute().data or []


def _notice_context(notice: dict) -> tuple[Optional[str], Optional[str]]:
    supabase = get_supabase_admin()
    course = author = None
    if notice.get("course_id"):
        rows = supabase.table("courses").select("name, code").eq("id", notice["course_id"]).limit(1).execute().data
        if rows:
            course = f"{rows[0]['name']} ({rows[0]['code']})" if rows[0].get("code") else rows[0]["name"]
    if notice.get("author_id"):
        rows = supabase.table("profiles").select("full_name").eq("id", notice["author_id"]).limit(1).execute().data
        if rows:
            author = rows[0].get("full_name")
    return course, author


def deliver_notice_now(notice: dict) -> int:
    """Email a notice to everyone who can see it (except its author)."""
    recipients = [
        r for r in _resolve_recipients(notice)
        if r.get("email") and "@" in r["email"] and r.get("id") != notice.get("author_id")
    ]
    seen: set[str] = set()
    unique = [r for r in recipients if not (r["email"].lower() in seen or seen.add(r["email"].lower()))]
    if not unique:
        return 0
    course, author = _notice_context(notice)
    messages = []
    for person in unique:
        subject, html, text = email_templates.notice(
            name=person.get("full_name"), title=notice.get("title") or "Notice",
            body_text=notice.get("body") or "", notice_type=notice.get("notice_type") or "announcement",
            course=course, author=author,
        )
        messages.append(_message(person["email"], subject, html, text, "notice"))
    return send_many(messages)


async def deliver_notice(notice: dict) -> int:
    """Queue the email copy of a notice; returns immediately."""
    if not is_configured():
        return 0
    in_background(deliver_notice_now, notice)
    return 0
