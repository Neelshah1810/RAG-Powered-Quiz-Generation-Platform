"""Email transport selection and the Gmail API sender (network mocked)."""

from __future__ import annotations

import base64
import email
from types import SimpleNamespace

import httpx
import pytest

from app.services import email_service as es


def _settings(**overrides):
    base = dict(
        SMTP_HOST="smtp.gmail.com", SMTP_PORT=587, SMTP_USER="sender@gmail.com",
        SMTP_PASSWORD="", GMAIL_CLIENT_ID="cid", GMAIL_CLIENT_SECRET="csecret",
        GMAIL_REFRESH_TOKEN="rtoken", EMAIL_FROM_NAME="Academix AI", APP_NAME="Academix AI",
    )
    base.update(overrides)
    return SimpleNamespace(**base)


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    es._token.update(value="", expires=0.0)
    monkeypatch.setattr(es, "get_settings", lambda: _settings())


def _mock_client(monkeypatch, handler):
    real = httpx.Client
    monkeypatch.setattr(es.httpx, "Client",
                        lambda **kw: real(transport=httpx.MockTransport(handler), **kw))


def test_gmail_api_preferred_over_smtp(monkeypatch):
    monkeypatch.setattr(es, "get_settings", lambda: _settings(SMTP_PASSWORD="pw"))
    monkeypatch.setattr(es, "_smtp_send", lambda m: pytest.fail("SMTP used"))
    monkeypatch.setattr(es, "_gmail_api_send", lambda m: len(m))
    assert es.send("a@x.com", "Hi", "<b>hi</b>", "hi") is True


def test_smtp_fallback_when_gmail_api_unset(monkeypatch):
    monkeypatch.setattr(es, "get_settings",
                        lambda: _settings(SMTP_PASSWORD="pw", GMAIL_REFRESH_TOKEN=""))
    monkeypatch.setattr(es, "_gmail_api_send", lambda m: pytest.fail("API used"))
    monkeypatch.setattr(es, "_smtp_send", lambda m: len(m))
    assert es.send("a@x.com", "Hi", "<b>hi</b>", "hi") is True


def test_not_configured_is_noop(monkeypatch):
    monkeypatch.setattr(es, "get_settings", lambda: _settings(GMAIL_REFRESH_TOKEN=""))
    assert es.is_configured() is False
    assert es.send("a@x.com", "Hi", "<b>hi</b>", "hi") is False


def test_gmail_api_sends_mime_and_caches_token(monkeypatch):
    calls = {"token": 0, "send": []}

    def handler(req: httpx.Request) -> httpx.Response:
        if req.url.host == "oauth2.googleapis.com":
            calls["token"] += 1
            assert b"refresh_token=rtoken" in req.content
            return httpx.Response(200, json={"access_token": "at", "expires_in": 3600})
        assert req.headers["Authorization"] == "Bearer at"
        calls["send"].append(req)
        return httpx.Response(200, json={"id": "1"})

    _mock_client(monkeypatch, handler)
    msgs = [es._message(f"u{i}@x.com", "Subject", "<p>hi</p>", "hi", "t") for i in range(2)]
    assert es.send_many(msgs) == 2
    assert es.send_many(msgs[:1]) == 1
    assert calls["token"] == 1  # cached across calls

    import json
    raw = json.loads(calls["send"][0].content)["raw"]
    mail = email.message_from_bytes(base64.urlsafe_b64decode(raw))
    assert mail["To"] == "u0@x.com"
    assert "sender@gmail.com" in mail["From"]
    assert mail.is_multipart()


def test_gmail_api_retries_once_on_401(monkeypatch):
    state = {"tokens": 0, "sends": 0}

    def handler(req):
        if req.url.host == "oauth2.googleapis.com":
            state["tokens"] += 1
            return httpx.Response(200, json={"access_token": f"at{state['tokens']}"})
        state["sends"] += 1
        ok = req.headers["Authorization"] == "Bearer at2"
        return httpx.Response(200 if ok else 401, json={})

    _mock_client(monkeypatch, handler)
    assert es.send("a@x.com", "Hi", "<b>hi</b>", "hi") is True
    assert state == {"tokens": 2, "sends": 2}


def test_revoked_refresh_token_raises_clear_error(monkeypatch):
    _mock_client(monkeypatch, lambda req: httpx.Response(400, json={"error": "invalid_grant"}))
    with pytest.raises(es.EmailError, match="authorization"):
        es.send("a@x.com", "Hi", "<b>hi</b>", "hi")
    assert es.send_many([es._message("a@x.com", "S", "h", "t", "x")]) == 0


def test_network_failure_raises_unreachable(monkeypatch):
    def handler(req):
        raise httpx.ConnectError("down")
    _mock_client(monkeypatch, handler)
    with pytest.raises(es.EmailError, match="unreachable"):
        es.send("a@x.com", "Hi", "<b>hi</b>", "hi")


def test_settings_strip_stray_whitespace(monkeypatch):
    from app.config import Settings
    monkeypatch.setenv("DEBUG", "false ")
    monkeypatch.setenv("GMAIL_REFRESH_TOKEN", " tok\n")
    st = Settings()
    assert st.DEBUG is False
    assert st.GMAIL_REFRESH_TOKEN == "tok"
