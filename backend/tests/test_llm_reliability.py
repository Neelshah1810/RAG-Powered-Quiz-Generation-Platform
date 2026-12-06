"""
Reliability tests for app/services/rag/llm.py — no network, no API key use.

A fake Groq client replays a scripted sequence of outcomes (exceptions or
replies) per model, so every retry / fallback / repair path is exercised
deterministically.
"""

from __future__ import annotations

import asyncio
import json
from types import SimpleNamespace

import groq
import httpx
import pytest

from app.services.rag import llm


# ── helpers ──────────────────────────────────────────────────────────────────


def _status_error(cls, status: int, message: str = "error", headers: dict | None = None):
    request = httpx.Request("POST", "https://api.groq.com/openai/v1/chat/completions")
    response = httpx.Response(status, request=request, headers=headers or {})
    return cls(message, response=response, body=None)


def _reply(content: str, finish: str = "stop"):
    return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=content), finish_reason=finish)])


class FakeClient:
    """Plays back `script[model]` (a list of reply-or-exception) in order."""

    def __init__(self, script: dict[str, list]):
        self.script = {m: list(v) for m, v in script.items()}
        self.calls: list[dict] = []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    async def _create(self, **kwargs):
        self.calls.append(kwargs)
        queue = self.script.get(kwargs["model"], [])
        if not queue:
            raise _status_error(groq.NotFoundError, 404, "model_not_found")
        item = queue.pop(0)
        if isinstance(item, Exception):
            raise item
        return item


@pytest.fixture(autouse=True)
def fast_and_isolated(monkeypatch):
    """No real sleeping, a fixed model chain, fresh circuit-breaker state."""
    async def no_sleep(_seconds):
        return None

    monkeypatch.setattr(llm.asyncio, "sleep", no_sleep)
    llm._model_cooldown.clear()
    settings = llm.get_settings()
    monkeypatch.setattr(settings, "GROQ_MODEL", "openai/gpt-oss-120b")
    monkeypatch.setattr(settings, "GROQ_VERIFY_MODEL", "openai/gpt-oss-20b")
    monkeypatch.setattr(settings, "GROQ_FALLBACK_MODELS", "llama-3.3-70b-versatile,llama-3.1-8b-instant")
    monkeypatch.setattr(settings, "GROQ_MAX_RETRIES", 2)
    monkeypatch.setattr(settings, "LLM_TOTAL_TIMEOUT_SECONDS", 150.0)
    monkeypatch.setattr(settings, "LLM_MAX_OUTPUT_TOKENS", 32000)
    yield
    llm._model_cooldown.clear()


def run(coro):
    return asyncio.run(coro)


def run_with_info(coro):
    """Run and also return last_call_info() read in the same task (it is a ContextVar)."""
    async def wrapper():
        result = await coro
        return result, llm.last_call_info()
    return asyncio.run(wrapper())


def use(monkeypatch, client: FakeClient):
    monkeypatch.setattr(llm, "get_client", lambda: client)
    return client


SCHEMA = {"type": "object", "properties": {"ok": {"type": "boolean"}}, "required": ["ok"], "additionalProperties": False}


# ── tests ────────────────────────────────────────────────────────────────────


def test_happy_path_uses_primary_with_strict_schema(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [_reply('{"ok": true}')]}))
    out, info = run_with_info(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    assert out == {"ok": True}
    call = client.calls[0]
    assert call["response_format"]["type"] == "json_schema"
    assert call["response_format"]["json_schema"]["strict"] is True
    assert call["reasoning_effort"] == llm.get_settings().GROQ_REASONING_EFFORT
    assert info.model == "openai/gpt-oss-120b" and not info.fallback_used and info.attempts == 1


def test_rate_limit_is_retried_on_same_model(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [
        _status_error(groq.RateLimitError, 429, "rate limit", {"retry-after": "1"}),
        _reply('{"ok": true}'),
    ]}))
    assert run(llm.complete_json(system="s", user="u", json_schema=SCHEMA)) == {"ok": True}
    assert [c["model"] for c in client.calls] == ["openai/gpt-oss-120b"] * 2


def test_long_rate_limit_falls_back_and_cools_down(monkeypatch):
    client = use(monkeypatch, FakeClient({
        "openai/gpt-oss-120b": [_status_error(groq.RateLimitError, 429, "rate limit", {"retry-after": "120"})],
        "llama-3.3-70b-versatile": [_reply('{"ok": true}')],
    }))
    out, info = run_with_info(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    assert out == {"ok": True}
    assert [c["model"] for c in client.calls] == ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"]
    assert "openai/gpt-oss-120b" not in llm.model_chain()  # skipped while cooling down
    assert info.fallback_used and info.model == "llama-3.3-70b-versatile"


def test_server_errors_exhaust_retries_then_fall_back(monkeypatch):
    err = lambda: _status_error(groq.InternalServerError, 503, "overloaded")  # noqa: E731
    client = use(monkeypatch, FakeClient({
        "openai/gpt-oss-120b": [err(), err(), err()],
        "llama-3.3-70b-versatile": [_reply('{"ok": true}')],
    }))
    assert run(llm.complete_json(system="s", user="u", json_schema=SCHEMA)) == {"ok": True}
    assert [c["model"] for c in client.calls] == ["openai/gpt-oss-120b"] * 3 + ["llama-3.3-70b-versatile"]


def test_non_strict_model_gets_json_mode_with_schema_in_prompt(monkeypatch):
    client = use(monkeypatch, FakeClient({
        "openai/gpt-oss-120b": [_status_error(groq.NotFoundError, 404, "model_not_found")],
        "llama-3.3-70b-versatile": [_reply('{"ok": true}')],
    }))
    run(llm.complete_json(system="system prompt", user="u", json_schema=SCHEMA))
    fallback_call = client.calls[-1]
    assert fallback_call["response_format"] == {"type": "json_object"}
    assert "JSON Schema" in fallback_call["messages"][0]["content"]
    assert "reasoning_effort" not in fallback_call  # only for reasoning models


def test_truncated_output_retries_with_bigger_budget(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [
        _reply('{"ok": tr', finish="length"),
        _reply('{"ok": true}'),
    ]}))
    assert run(llm.complete_json(system="s", user="u", json_schema=SCHEMA, max_tokens=1000)) == {"ok": True}
    assert client.calls[1]["max_tokens"] > client.calls[0]["max_tokens"]


def test_invalid_json_gets_one_repair_turn(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [
        _reply("Sure! here you go: {not json"),
        _reply('{"ok": true}'),
    ]}))
    assert run(llm.complete_json(system="s", user="u", json_schema=SCHEMA)) == {"ok": True}
    repair_messages = client.calls[1]["messages"]
    assert repair_messages[-1]["role"] == "user" and "could not be used" in repair_messages[-1]["content"]


def test_validator_feedback_then_fallback(monkeypatch):
    def need_three(parsed):
        if len(parsed.get("items", [])) < 3:
            raise ValueError("returned fewer than 3 items")
        return None

    client = use(monkeypatch, FakeClient({
        "openai/gpt-oss-120b": [_reply('{"items": [1]}'), _reply('{"items": [1, 2]}')],
        "llama-3.3-70b-versatile": [_reply('{"items": [1, 2, 3]}')],
    }))
    out = run(llm.complete_json(system="s", user="u", json_schema=None, validate=need_three))
    assert out == {"items": [1, 2, 3]}
    assert [c["model"] for c in client.calls] == ["openai/gpt-oss-120b", "openai/gpt-oss-120b", "llama-3.3-70b-versatile"]


def test_auth_error_fails_fast_without_fallback(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [_status_error(groq.AuthenticationError, 401, "invalid api key")]}))
    with pytest.raises(llm.LLMError, match="API key"):
        run(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    assert len(client.calls) == 1


def test_everything_failing_raises_llm_error_with_reasons(monkeypatch):
    err = lambda: _status_error(groq.InternalServerError, 500, "boom")  # noqa: E731
    use(monkeypatch, FakeClient({m: [err(), err(), err()] for m in
                                 ("openai/gpt-oss-120b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant")}))
    with pytest.raises(llm.LLMError, match="All LLM attempts failed"):
        run(llm.complete_json(system="s", user="u", json_schema=SCHEMA))


def test_deadline_stops_walking_the_chain(monkeypatch):
    settings = llm.get_settings()
    monkeypatch.setattr(settings, "LLM_TOTAL_TIMEOUT_SECONDS", 0.5)  # less than the 1s minimum per attempt
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [_reply('{"ok": true}')]}))
    with pytest.raises(llm.LLMError):
        run(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    assert client.calls == []


def test_complete_text_and_empty_reply_retry(monkeypatch):
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-20b": [_reply(""), _reply("Hello")]}))
    assert run(llm.complete_text(system="s", user="u")) == "Hello"
    assert "response_format" not in client.calls[0]


def test_complete_returns_raw_json_string(monkeypatch):
    use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [_reply('```json\n{"ok": true}\n```')]}))
    raw = run(llm.complete(system="s", user="u", json_schema=SCHEMA))
    assert json.loads(llm._salvage_json(raw) and json.dumps(llm._salvage_json(raw))) == {"ok": True}


# ── rate-limit handling (Groq free tier: tokens-per-minute) ──────────────────

@pytest.mark.parametrize("raw,seconds", [
    ("12", 12.0), ("12.5s", 12.5), ("350ms", 0.35), ("1m2.5s", 62.5), ("2h0m1s", 7201.0), ("soon", None), ("", None),
])
def test_parse_duration(raw, seconds):
    assert llm.parse_duration(raw) == (pytest.approx(seconds) if seconds is not None else None)


def test_moderate_rate_limit_waits_on_the_better_model(monkeypatch):
    slept: list[float] = []

    async def record_sleep(seconds):
        slept.append(seconds)

    monkeypatch.setattr(llm.asyncio, "sleep", record_sleep)
    client = use(monkeypatch, FakeClient({"openai/gpt-oss-120b": [
        _status_error(groq.RateLimitError, 429, "rate limit", {"retry-after": "20"}),
        _reply('{"ok": true}'),
    ]}))
    assert run(llm.complete_json(system="s", user="u", json_schema=SCHEMA)) == {"ok": True}
    assert [c["model"] for c in client.calls] == ["openai/gpt-oss-120b"] * 2  # no downgrade
    assert slept and 20 <= slept[0] <= 20.5


def test_all_models_rate_limited_waits_then_succeeds(monkeypatch):
    long_429 = lambda: _status_error(groq.RateLimitError, 429, "rate limit", {"retry-after": "40"})  # noqa: E731
    client = use(monkeypatch, FakeClient({
        "openai/gpt-oss-120b": [long_429(), _reply('{"ok": true}')],
        "llama-3.3-70b-versatile": [long_429()],
        "llama-3.1-8b-instant": [long_429()],
    }))
    out, info = run_with_info(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    assert out == {"ok": True} and info.model == "openai/gpt-oss-120b"
    assert any("waited" in e for e in info.errors)
    assert [c["model"] for c in client.calls][-1] == "openai/gpt-oss-120b"


def test_concurrency_gate_limits_parallel_calls(monkeypatch):
    monkeypatch.setattr(llm.get_settings(), "LLM_MAX_CONCURRENCY", 2)
    monkeypatch.setattr(llm, "_slots", None)
    active = {"now": 0, "peak": 0}

    import time as _time

    async def slow_create(self, **kwargs):
        active["now"] += 1
        active["peak"] = max(active["peak"], active["now"])
        await asyncio.to_thread(_time.sleep, 0.05)
        active["now"] -= 1
        return _reply('{"ok": true}')

    client = FakeClient({})
    client.chat.completions.create = lambda **kw: slow_create(client, **kw)
    use(monkeypatch, client)

    async def many():
        return await asyncio.gather(*[llm.complete_json(system="s", user="u", json_schema=SCHEMA) for _ in range(5)])

    assert run(many()) == [{"ok": True}] * 5
    assert active["peak"] <= 2
    monkeypatch.setattr(llm, "_slots", None)


def test_qwen_gets_hidden_reasoning_and_schema_prompt(monkeypatch):
    settings = llm.get_settings()
    monkeypatch.setattr(settings, "GROQ_MODEL", "qwen/qwen3.8-27b")
    client = use(monkeypatch, FakeClient({"qwen/qwen3.8-27b": [_reply('{"ok": true}')]}))
    run(llm.complete_json(system="s", user="u", json_schema=SCHEMA))
    call = client.calls[0]
    assert call["reasoning_format"] == "hidden" and "reasoning_effort" not in call
    assert call["response_format"] == {"type": "json_object"}
