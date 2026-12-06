"""
Academix AI — Transactional email via Gmail (SMTP).

Used for:
  * sign-in codes (passwordless login),
  * password-reset codes,
  * account invitations when an admin adds a student or teacher,
  * an email copy of every Notice Board notification.

Mail is sent *from* the Gmail account in SMTP_USER. Configure in backend/.env:

    SMTP_HOST=smtp.gmail.com
    SMTP_PORT=587
    SMTP_USER=you@gmail.com
    SMTP_PASSWORD=<16-character Google App Password>
    EMAIL_FROM_NAME=Academix AI

The password must be a Google App Password (myaccount.google.com/apppasswords,
which needs 2-Step Verification on), not the normal Gmail password. Any other
SMTP server works the same way.

When SMTP is not configured this module is a logged no-op. The in-app Notice
Board is the surface the product depends on; email is a copy.

Notification fan-out runs on a small background pool so posting a notice never
waits on Gmail. Sign-in and reset codes are sent inline so the user hears
straight away if delivery failed.
"""

from __future__ import annotations

import logging
import smtplib
from concurrent.futures import ThreadPoolExecutor
from email.message import EmailMessage
from email.utils import formataddr
from typing import Any, Callable, Optional

from app.config import get_settings
from app.database import get_supabase_admin
from app.services import email_templates

logger = logging.getLogger(__name__)

_pool = ThreadPoolExecutor(max_workers=2, thread_name_prefix="email")


class EmailError(RuntimeError):
    """Delivery failed; the message is safe to show a user."""


def is_configured() -> bool:
    st = get_settings()
    return bool(st.SMTP_HOST.strip() and st.SMTP_USER.strip() and st.SMTP_PASSWORD.strip())


def _sender() -> str:
    # Gmail rewrites any other From address to the signed-in account, so always
    # send as that account, with a friendly display name.
    st = get_settings()
    return formataddr((st.EMAIL_FROM_NAME.strip() or st.APP_NAME, st.SMTP_USER.strip()))


def _message(to: str, subject: str, html: str, text: str, tag: str) -> dict[str, Any]:
    return {"from": _sender(), "to": to, "subject": subject, "html": html, "text": text, "tag": tag}


def _smtp_send(messages: list[dict[str, Any]]) -> int:
    """Send messages over one SMTP connection. Returns how many were accepted."""
    st = get_settings()
    sent = 0
    try:
        if st.SMTP_PORT == 465:
            server: smtplib.SMTP = smtplib.SMTP_SSL(st.SMTP_HOST, st.SMTP_PORT, timeout=20)
        else:
            server = smtplib.SMTP(st.SMTP_HOST, st.SMTP_PORT, timeout=20)
            server.starttls()
        with server:
            # App Passwords are shown with spaces; Gmail wants them without.
            server.login(st.SMTP_USER.strip(), st.SMTP_PASSWORD.replace(" ", ""))
            for msg in messages:
                mail = EmailMessage()
                mail["Subject"] = msg["subject"]
                mail["From"] = msg["from"]
                mail["To"] = msg["to"]
                mail.set_content(msg["text"])
                mail.add_alternative(msg["html"], subtype="html")
                try:
                    server.send_message(mail)
                    sent += 1
                except smtplib.SMTPException as exc:
                    logger.warning("SMTP refused %s: %s", msg["to"], exc)
    except smtplib.SMTPAuthenticationError as exc:
        logger.error("SMTP login failed for %s (Gmail needs an App Password): %s", st.SMTP_USER, exc)
        raise EmailError("The email account's login was rejected. Check the SMTP settings.") from exc
    except (OSError, smtplib.SMTPException) as exc:
        logger.error("SMTP delivery failed: %s", exc)
        raise EmailError("The email service is unreachable. Please try again in a minute.") from exc
    return sent


def send(to: str, subject: str, html: str, text: str, *, tag: str = "transactional") -> bool:
    """Send one email. Raises EmailError on failure (callers decide what to show)."""
    if not is_configured():
        logger.info("Email not configured; would have sent %r to %s", subject, to)
        return False
    if not _smtp_send([_message(to, subject, html, text, tag)]):
        raise EmailError("We couldn't send the email right now. Please try again shortly.")
    logger.info("Emailed %r to %s", subject, to)
    return True


def send_many(messages: list[dict[str, Any]]) -> int:
    """Send personalised messages over one connection. Never raises."""
    if not messages:
        return 0
    if not is_configured():
        logger.info("Email not configured; skipping %d message(s)", len(messages))
        return 0
    try:
        sent = _smtp_send(messages)
    except EmailError:
        return 0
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
