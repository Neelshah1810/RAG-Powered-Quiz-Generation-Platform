"""
Academix AI — Transactional email templates.

Every template returns ``(subject, html, text)``. The HTML is table-based with
inline styles because that is what Gmail, Outlook and Apple Mail all render the
same way; the plain-text part is for clients that block HTML and for spam
filters, which score HTML-only mail worse.
"""

from __future__ import annotations

import html as _html
from typing import Optional
from urllib.parse import quote

from app.config import get_settings

BRAND = "#1a73e8"
BRAND_DARK = "#1557b0"
INK = "#202124"
MUTED = "#5f6368"
LINE = "#e8eaed"
SOFT = "#f1f5fe"
PAGE = "#f4f6fb"
FONT = "'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif"

NOTICE_STYLES: dict[str, tuple[str, str, str]] = {
    # type: (label, text colour, background)
    "announcement": ("Announcement", "#1a73e8", "#e8f0fe"),
    "assignment": ("Assignment", "#b06000", "#fef7e0"),
    "grade": ("Grade released", "#137333", "#e6f4ea"),
    "event": ("Event", "#1a73e8", "#e8f0fe"),
    "exam": ("Exam", "#c5221f", "#fce8e6"),
    "holiday": ("Holiday", "#137333", "#e6f4ea"),
    "urgent": ("Urgent", "#c5221f", "#fce8e6"),
}


def _e(value: Optional[str]) -> str:
    return _html.escape(value or "", quote=True)


def _app_url(path: str = "") -> str:
    return get_settings().FRONTEND_URL.rstrip("/") + path


def _first_name(name: Optional[str]) -> str:
    name = (name or "").strip()
    return name.split()[0] if name else "there"


def _logo() -> str:
    """The SESTECH logo when the app is publicly hosted, else a wordmark only.

    Mail clients fetch images from the open internet, so a localhost URL would
    show as a broken image.
    """
    base = _app_url()
    if base.startswith("https://"):
        return (
            f'<img src="{_e(base)}/sestech-logo-224.png" width="44" height="44" alt="SESTECH" '
            f'style="display:block;border:0;border-radius:50%;background:#fff;">'
        )
    return (
        f'<div style="width:44px;height:44px;border-radius:12px;background:{SOFT};'
        f'color:{BRAND};font:700 20px/44px {FONT};text-align:center;">A</div>'
    )


def _layout(*, preheader: str, body: str, footer_note: str) -> str:
    app = _e(get_settings().APP_NAME)
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>{app}</title>
<style>
  @media only screen and (max-width: 480px) {{
    .ax-outer {{ padding: 16px 8px !important; }}
    .ax-head {{ padding: 18px 18px !important; }}
    .ax-body {{ padding: 24px 18px 22px !important; }}
    .ax-code {{ font-size: 28px !important; letter-spacing: 3px !important; }}
    .ax-sub {{ display: none !important; }}
  }}
</style>
</head>
<body style="margin:0;padding:0;background:{PAGE};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">{_e(preheader)}&#8203;&nbsp;&#8203;&nbsp;&#8203;&nbsp;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:{PAGE};">
  <tr><td align="center" class="ax-outer" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;">
      <tr><td class="ax-head" style="background:#ffffff;border:1px solid {LINE};border-top:4px solid {BRAND};border-bottom:1px solid {LINE};border-radius:16px 16px 0 0;padding:20px 28px;">
        <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
          <td style="vertical-align:middle;">{_logo()}</td>
          <td style="vertical-align:middle;padding-left:14px;">
            <div style="font:700 18px/1.2 {FONT};color:{BRAND};">{app}</div>
            <div class="ax-sub" style="font:400 12.5px/1.4 {FONT};color:{MUTED};">SESTECH &middot; School of Emerging Science and Technology</div>
          </td>
        </tr></table>
      </td></tr>
      <tr><td class="ax-body" style="background:#ffffff;border:1px solid {LINE};border-top:0;border-radius:0 0 16px 16px;padding:32px 28px 28px;font:400 15px/1.6 {FONT};color:{INK};">
        {body}
      </td></tr>
      <tr><td style="padding:20px 12px 0;text-align:center;font:400 12px/1.6 {FONT};color:{MUTED};">
        {footer_note}<br>
        &copy; {app} &middot; SESTECH
      </td></tr>
    </table>
  </td></tr>
</table>
</body>
</html>"""


def _button(label: str, url: str) -> str:
    return (
        f'<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0 8px;"><tr>'
        f'<td style="border-radius:10px;background:{BRAND};">'
        f'<a href="{_e(url)}" target="_blank" style="display:inline-block;padding:13px 26px;font:600 15px/1 {FONT};'
        f'color:#ffffff;text-decoration:none;border-radius:10px;">{_e(label)}</a>'
        f"</td></tr></table>"
    )


def _code_box(code: str) -> str:
    half = (len(code) + 1) // 2
    grouped = f"{_e(code[:half])}&nbsp;&nbsp;{_e(code[half:])}" if len(code) > 6 else _e(code)
    return (
        f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0;"><tr>'
        f'<td align="center" style="background:{SOFT};border:1px dashed #aecbfa;border-radius:12px;padding:20px 12px;">'
        f'<div style="font:500 12px/1 {FONT};letter-spacing:.08em;text-transform:uppercase;color:{MUTED};margin-bottom:10px;">Your code</div>'
        f"<div class=\"ax-code\" style=\"font:700 32px/1.1 'SFMono-Regular',Menlo,Consolas,monospace;letter-spacing:5px;white-space:nowrap;color:{INK};\">{grouped}</div>"
        f"</td></tr></table>"
    )


def _heading(text: str) -> str:
    return f'<h1 style="margin:0 0 14px;font:700 22px/1.3 {FONT};color:{INK};">{_e(text)}</h1>'


def _p(text_html: str, *, muted: bool = False, size: int = 15) -> str:
    colour = MUTED if muted else INK
    return f'<p style="margin:0 0 14px;font:400 {size}px/1.6 {FONT};color:{colour};">{text_html}</p>'


def _security_note(text: str) -> str:
    return (
        f'<div style="margin-top:22px;padding:14px 16px;border-radius:10px;background:#fafafa;border:1px solid {LINE};'
        f'font:400 13px/1.55 {FONT};color:{MUTED};">&#128274;&nbsp; {text}</div>'
    )


def _expiry_text(minutes: int) -> str:
    if minutes % 60 == 0:
        hours = minutes // 60
        return f"{hours} hour{'s' if hours != 1 else ''}"
    return f"{minutes} minutes"


# ── Templates ──────────────────────────────────────────────────────────


def login_code(*, name: Optional[str], code: str, minutes: int) -> tuple[str, str, str]:
    app = get_settings().APP_NAME
    expiry = _expiry_text(minutes)
    subject = f"{code} is your {app} sign-in code"
    body = (
        _heading("Your sign-in code")
        + _p(f"Hi {_e(_first_name(name))},")
        + _p(f"Use this code to sign in to {_e(app)}. You don't need your password.")
        + _code_box(code)
        + _p(f"The code expires in <strong>{expiry}</strong> and works only once.", muted=True, size=14)
        + _security_note(
            "Didn't try to sign in? You can safely ignore this email. Nobody can get into "
            "your account without this code. Never share it, not even with staff."
        )
    )
    text = (
        f"Hi {_first_name(name)},\n\n"
        f"Your {app} sign-in code is: {code}\n\n"
        f"It expires in {expiry} and works only once.\n\n"
        "Didn't try to sign in? Ignore this email. Never share this code with anyone."
    )
    return subject, _layout(preheader=f"Your sign-in code is {code}. It expires in {expiry}.",
                            body=body, footer_note="You received this because someone asked for a sign-in code for this address."), text


def password_reset(*, name: Optional[str], code: str, minutes: int) -> tuple[str, str, str]:
    app = get_settings().APP_NAME
    expiry = _expiry_text(minutes)
    subject = f"Reset your {app} password"
    body = (
        _heading("Reset your password")
        + _p(f"Hi {_e(_first_name(name))},")
        + _p("We received a request to reset your password. Enter this code on the reset "
             "screen, then choose a new password.")
        + _code_box(code)
        + _p(f"The code expires in <strong>{expiry}</strong>. Your current password keeps "
             "working until you set a new one.", muted=True, size=14)
        + _security_note(
            "Didn't ask to reset your password? Ignore this email and your password stays "
            "the same. If you keep getting these, tell your administrator."
        )
    )
    text = (
        f"Hi {_first_name(name)},\n\n"
        f"Your {app} password reset code is: {code}\n\n"
        f"Enter it on the reset screen and choose a new password. It expires in {expiry}.\n\n"
        "Didn't ask for this? Ignore this email. Your password stays the same."
    )
    return subject, _layout(preheader=f"Your password reset code is {code}.", body=body,
                            footer_note="You received this because a password reset was requested for this address."), text


ROLE_BLURB = {
    "student": "Join your classes, submit assignments, and practise with AI-made quizzes from your course notes.",
    "teacher": "Manage your courses, share material, set assignments, and create exam papers with AI.",
    "admin": "Manage users, courses, and institute-wide notices.",
}


def invitation(*, name: Optional[str], email: str, role: str, invited_by: Optional[str]) -> tuple[str, str, str]:
    app = get_settings().APP_NAME
    role_label = role.capitalize()
    login_url = _app_url(f"/login?email={quote(email)}&mode=code")
    by = f" by {_e(invited_by)}" if invited_by else ""
    subject = f"You're invited to {app}"
    steps = "".join(
        f'<tr><td style="vertical-align:top;padding:0 12px 12px 0;">'
        f'<div style="width:26px;height:26px;border-radius:50%;background:{SOFT};color:{BRAND};'
        f'font:700 13px/26px {FONT};text-align:center;">{i}</div></td>'
        f'<td style="vertical-align:top;padding:2px 0 12px;font:400 14.5px/1.55 {FONT};color:{INK};">{s}</td></tr>'
        for i, s in enumerate([
            "Click <strong>Sign in to Academix AI</strong> below. Your email is filled in for you.",
            "We'll email you an 8-digit sign-in code. Enter it, and you're in. No password needed.",
            "Want a password? Choose <strong>Forgot password?</strong> on the sign-in page to set your own any time.",
        ], start=1)
    )
    body = (
        _heading(f"Welcome to {app}, {_first_name(name)}!")
        + _p(f"An account has been created for you{by} as a <strong>{_e(role_label)}</strong>.")
        + _p(_e(ROLE_BLURB.get(role, "")), muted=True)
        + f'<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" '
          f'style="margin:18px 0;border:1px solid {LINE};border-radius:12px;"><tr><td style="padding:14px 16px;">'
          f'<div style="font:500 12px/1 {FONT};letter-spacing:.06em;text-transform:uppercase;color:{MUTED};margin-bottom:6px;">Your sign-in email</div>'
          f'<div style="font:600 15px/1.4 {FONT};color:{INK};">{_e(email)}</div>'
          f"</td></tr></table>"
        + f'<div style="font:600 15px/1.4 {FONT};color:{INK};margin:22px 0 12px;">Getting started</div>'
        + f'<table role="presentation" cellpadding="0" cellspacing="0" border="0">{steps}</table>'
        + _button("Sign in to Academix AI", login_url)
        + _p(f'Or paste this link into your browser:<br><a href="{_e(login_url)}" style="color:{BRAND};word-break:break-all;">{_e(login_url)}</a>',
             muted=True, size=12.5)
    )
    text = (
        f"Welcome to {app}, {_first_name(name)}!\n\n"
        f"An account has been created for you{(' by ' + invited_by) if invited_by else ''} as a {role_label}.\n"
        f"Your sign-in email: {email}\n\n"
        f"Sign in here: {login_url}\n"
        "We'll email you a sign-in code. No password needed. To set a password, use "
        "'Forgot password?' on the sign-in page."
    )
    return subject, _layout(preheader=f"Your {role_label} account is ready. Sign in with a one-time code.",
                            body=body, footer_note="You received this because an administrator created an account for this address."), text


def notice(*, name: Optional[str], title: str, body_text: str, notice_type: str,
           course: Optional[str], author: Optional[str]) -> tuple[str, str, str]:
    app = get_settings().APP_NAME
    label, fg, bg = NOTICE_STYLES.get(notice_type, ("Notice", BRAND, "#e8f0fe"))
    url = _app_url("/notices")
    where = course or "Institute-wide"
    meta = " &middot; ".join(_e(x) for x in [where, f"from {author}" if author else None] if x)
    paragraphs = "".join(
        _p(_e(para).replace("\n", "<br>")) for para in (body_text or "").strip().split("\n\n") if para.strip()
    )
    subject = f"[{course}] {title}" if course else title
    content = (
        f'<span style="display:inline-block;padding:4px 10px;border-radius:999px;background:{bg};color:{fg};'
        f'font:600 12px/1.4 {FONT};margin-bottom:14px;">{_e(label)}</span>'
        + _heading(title)
        + f'<div style="font:400 13px/1.5 {FONT};color:{MUTED};margin:-6px 0 18px;">{meta}</div>'
        + f'<div style="border-left:3px solid {fg};padding:2px 0 2px 16px;margin-bottom:6px;">{paragraphs or _p("(No details)", muted=True)}</div>'
        + _button("Open Notice Board", url)
    )
    text = (
        f"{label}: {title}\n{where}{(' · from ' + author) if author else ''}\n\n"
        f"{(body_text or '').strip()}\n\nOpen the Notice Board: {url}"
    )
    return subject, _layout(preheader=(body_text or title)[:140], body=content,
                            footer_note=f"Hi {_e(_first_name(name))}, you're receiving this because of your {_e(app)} classes."), text
