"""
Get a Gmail API refresh token for sending email (run once, on your own computer).

    cd backend
    python -m scripts.gmail_auth            # reads GMAIL_CLIENT_ID / _SECRET from .env
    python -m scripts.gmail_auth CLIENT_ID CLIENT_SECRET

It opens Google's consent page in your browser. Sign in as the Gmail account
that should send the app's emails (the one in SMTP_USER) and allow "Send email
on your behalf". The script then prints GMAIL_REFRESH_TOKEN; put it in
backend/.env and in the hosting provider's variables.

Needs an OAuth client of type "Desktop app" in Google Cloud, with the Gmail API
enabled and the consent screen published ("In production"); in "Testing" mode
Google expires refresh tokens after 7 days.
"""

from __future__ import annotations

import http.server
import json
import secrets
import sys
import threading
import urllib.parse
import urllib.request
import webbrowser

SCOPE = "https://www.googleapis.com/auth/gmail.send"
PORT = 8765
REDIRECT = f"http://127.0.0.1:{PORT}/"


def _client() -> tuple[str, str]:
    if len(sys.argv) == 3:
        return sys.argv[1].strip(), sys.argv[2].strip()
    from app.config import get_settings
    st = get_settings()
    if not (st.GMAIL_CLIENT_ID and st.GMAIL_CLIENT_SECRET):
        sys.exit("Set GMAIL_CLIENT_ID and GMAIL_CLIENT_SECRET in backend/.env, "
                 "or pass them: python -m scripts.gmail_auth CLIENT_ID CLIENT_SECRET")
    return st.GMAIL_CLIENT_ID, st.GMAIL_CLIENT_SECRET


def main() -> None:
    client_id, client_secret = _client()
    state = secrets.token_urlsafe(16)
    result: dict[str, str] = {}
    done = threading.Event()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self) -> None:  # noqa: N802 (stdlib name)
            query = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
            if "code" not in query and "error" not in query:
                self.send_response(404)
                self.end_headers()
                return
            if query.get("state", [""])[0] != state:
                result["error"] = "state mismatch"
            else:
                result.update({k: v[0] for k, v in query.items()})
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.end_headers()
            self.wfile.write(b"Done. You can close this tab and go back to the terminal.")
            done.set()

        def log_message(self, *args: object) -> None:
            pass

    server = http.server.HTTPServer(("127.0.0.1", PORT), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    url = "https://accounts.google.com/o/oauth2/v2/auth?" + urllib.parse.urlencode({
        "client_id": client_id,
        "redirect_uri": REDIRECT,
        "response_type": "code",
        "scope": SCOPE,
        "access_type": "offline",
        "prompt": "consent",  # always return a refresh token
        "state": state,
    })
    print("Opening your browser. If it doesn't open, visit:\n\n" + url + "\n")
    webbrowser.open(url)
    done.wait()
    server.shutdown()

    if "error" in result:
        sys.exit(f"Authorization failed: {result['error']}")

    data = urllib.parse.urlencode({
        "code": result["code"],
        "client_id": client_id,
        "client_secret": client_secret,
        "redirect_uri": REDIRECT,
        "grant_type": "authorization_code",
    }).encode()
    try:
        with urllib.request.urlopen("https://oauth2.googleapis.com/token", data, timeout=30) as resp:
            body = json.load(resp)
    except urllib.error.HTTPError as exc:
        sys.exit(f"Token exchange failed: {exc.code} {exc.read().decode()[:300]}")

    token = body.get("refresh_token")
    if not token:
        sys.exit("Google returned no refresh token. Remove the app's access at "
                 "myaccount.google.com/permissions and run this again.")
    print("Success. Add this to backend/.env and to Railway's variables:\n")
    print(f"GMAIL_REFRESH_TOKEN={token}")


if __name__ == "__main__":
    main()
