"""
Academix AI — LLM provider wrapper (Groq), built to not fail.

Every RAG feature (generation, verification, PYQ extraction, intent routing,
tutor, mind maps) calls the model through this module, so reliability lives
here once:

* **Typed error handling.** Errors are classified by the SDK's exception
  types / HTTP status, not by substring-matching the message (the previous
  version treated any message containing "500" or "connection" as transient).
* **Retries with backoff + jitter**, honouring the provider's `Retry-After`.
* **A quality-ordered fallback chain** (configurable via GROQ_FALLBACK_MODELS):
  strongest models first, the small fast model only as a last resort. The old
  chain tried the *weakest* model first and walked through nine models,
  several long decommissioned.
* **A circuit breaker per model**: a model that is missing (404) or rate-limited
  for a long time is skipped for a while instead of being retried on every call.
* **An overall deadline** per logical call, so a request can never hang for
  minutes walking the chain.
* **Output checks**: empty replies and replies truncated by the token limit are
  retried (with more room), and `complete_json` re-asks the model with the
  parse/validation error before falling back — a malformed reply no longer
  fails the user's request.
* **Strict structured output** where the model supports it (gpt-oss, Llama 4,
  Kimi K2); other models get JSON mode with the schema embedded in the prompt,
  instead of a request that is guaranteed to be rejected first.

`last_call_info()` reports which model actually answered, how many attempts it
took and whether a fallback was used, so callers can record provenance.
"""

from __future__ import annotations

import asyncio
import contextvars
import json
import logging
import random
import re
import threading
import time
from dataclasses import dataclass, field
from typing import Any, Callable, Optional

from app.config import get_settings
from app.utils.concurrency import on_loop_exit

logger = logging.getLogger(__name__)


class LLMError(RuntimeError):
    """Raised when no model in the chain could produce a usable response."""


class _Retryable(Exception):
    """Internal: this attempt failed but the same model may succeed if retried."""

    def __init__(self, reason: str, wait: float | None = None, *, rate_limited: bool = False):
        super().__init__(reason)
        self.wait = wait
        self.rate_limited = rate_limited


class _NextModel(Exception):
    """Internal: give up on this model and move down the fallback chain."""

    def __init__(self, reason: str, *, rate_limited: bool = False, missing: bool = False):
        super().__init__(reason)
        self.rate_limited = rate_limited
        self.missing = missing


class _ModelFailed(Exception):
    """Internal: a model is exhausted for this pass; says whether only rate limits were to blame."""

    def __init__(self, reason: str, *, rate_limited: bool, missing: bool):
        super().__init__(reason)
        self.rate_limited = rate_limited
        self.missing = missing


# ─────────────────────────────────────────────────────────────────────────────
# Clients (one per event loop — see app/utils/concurrency.py)
# ─────────────────────────────────────────────────────────────────────────────

_clients: dict = {}


def get_client():
    """The Groq client for the running event loop."""
    loop = asyncio.get_running_loop()
    client = _clients.get(loop)
    if client is None:
        from groq import AsyncGroq

        settings = get_settings()
        if not settings.GROQ_API_KEY:
            raise LLMError("GROQ_API_KEY is not set — the RAG engine cannot generate.")
        client = AsyncGroq(
            api_key=settings.GROQ_API_KEY,
            timeout=settings.GROQ_TIMEOUT_SECONDS,
            max_retries=0,  # retries are handled here so they are logged and bounded
        )
        _clients[loop] = client
    return client


@on_loop_exit
async def _close_loop_client() -> None:
    client = _clients.pop(asyncio.get_running_loop(), None)
    if client is not None:
        await client.close()


# ─────────────────────────────────────────────────────────────────────────────
# Model chain, capabilities and circuit breaker
# ─────────────────────────────────────────────────────────────────────────────

# Quality-ordered. The primary model (GROQ_MODEL) always goes first; the small
# 8B model is the last resort, used only so the feature degrades instead of
# failing outright.
DEFAULT_FALLBACK_MODELS = (
    "openai/gpt-oss-120b",
    "openai/gpt-oss-20b",
    "qwen/qwen3.8-27b",
    "llama-3.3-70b-versatile",
)

# Model families that support `response_format: json_schema` with strict=True.
_STRICT_SCHEMA_PREFIXES = ("openai/gpt-oss", "meta-llama/llama-4", "moonshotai/kimi-k2")
# Reasoning models: accept `reasoning_effort`, and spend output tokens thinking.
_REASONING_PREFIXES = ("openai/gpt-oss",)
# Models that emit their reasoning inline unless asked to hide it.
_HIDDEN_REASONING_PREFIXES = ("qwen/", "deepseek")

# model -> monotonic time until which it is skipped
_model_cooldown: dict[str, float] = {}
_MISSING_MODEL_COOLDOWN = 3600.0  # a 404 model won't appear in the next hour
# Rate limits up to this long are waited out on the same (better) model rather
# than downgrading; longer ones move down the chain.
_MAX_INLINE_RATE_LIMIT_WAIT = 25.0
# When every model is cooling down from a rate limit, wait for the first one to
# free up (within the call deadline) instead of failing the user's request.
_MAX_CHAIN_PASSES = 3

# Groq limits tokens per minute per key; a burst of parallel calls trips it.
# A process-wide gate (threads + private event loops share it).
_slots: Optional[threading.BoundedSemaphore] = None
_slots_lock = threading.Lock()


def _llm_slots() -> threading.BoundedSemaphore:
    global _slots
    with _slots_lock:
        if _slots is None:
            _slots = threading.BoundedSemaphore(max(1, get_settings().LLM_MAX_CONCURRENCY))
        return _slots


def supports_strict_schema(model: str) -> bool:
    return model.startswith(_STRICT_SCHEMA_PREFIXES)


def is_reasoning_model(model: str) -> bool:
    return model.startswith(_REASONING_PREFIXES)


def model_chain(primary: Optional[str] = None) -> list[str]:
    """Primary model first, then configured fallbacks, de-duplicated, skipping cooled-down models."""
    settings = get_settings()
    configured = [m.strip() for m in (settings.GROQ_FALLBACK_MODELS or "").split(",") if m.strip()]
    fallbacks = configured or list(DEFAULT_FALLBACK_MODELS)
    chain: list[str] = []
    for model in [primary or settings.GROQ_MODEL, *fallbacks]:
        if model and model not in chain:
            chain.append(model)
    now = time.monotonic()
    available = [m for m in chain if _model_cooldown.get(m, 0) <= now]
    # If everything is cooling down, try anyway rather than refuse to answer.
    return available or chain


def _cool_down(model: str, seconds: float, why: str) -> None:
    _model_cooldown[model] = time.monotonic() + seconds
    logger.warning("LLM model %s paused for %.0fs: %s", model, seconds, why)


# ─────────────────────────────────────────────────────────────────────────────
# Call provenance
# ─────────────────────────────────────────────────────────────────────────────


@dataclass
class CallInfo:
    model: Optional[str] = None
    requested_model: Optional[str] = None
    attempts: int = 0
    fallback_used: bool = False
    latency_ms: int = 0
    errors: list[str] = field(default_factory=list)


_last_call: contextvars.ContextVar[Optional[CallInfo]] = contextvars.ContextVar("llm_last_call", default=None)


def last_call_info() -> Optional[CallInfo]:
    """Details of the most recent LLM call in this context (model used, attempts, fallback)."""
    return _last_call.get()


# ─────────────────────────────────────────────────────────────────────────────
# Error classification
# ─────────────────────────────────────────────────────────────────────────────


_DURATION_PART = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")


def parse_duration(value: Any) -> float | None:
    """Seconds from '12', '12.5s', '350ms', '1m2.5s' or '2h0m1s' (Groq/Go formats)."""
    text = str(value or "").strip().lower()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        pass
    parts = _DURATION_PART.findall(text)
    if not parts or "".join(n + u for n, u in parts) != text:
        return None
    scale = {"ms": 0.001, "s": 1, "m": 60, "h": 3600}
    return sum(float(n) * scale[u] for n, u in parts)


def _retry_after(exc: Exception) -> float | None:
    """How long the provider asked us to wait: Retry-After, else the token-bucket reset."""
    response = getattr(exc, "response", None)
    headers = getattr(response, "headers", None) or {}
    for key in ("retry-after", "x-ratelimit-reset-tokens", "x-ratelimit-reset-requests"):
        value = headers.get(key) if hasattr(headers, "get") else None
        seconds = parse_duration(value)
        if seconds is not None:
            return seconds
    return None


def _classify(exc: Exception, model: str) -> Exception:
    """Map a provider exception to _Retryable / _NextModel / LLMError (fatal)."""
    import groq

    message = str(exc)
    lowered = message.lower()

    if isinstance(exc, (groq.AuthenticationError, groq.PermissionDeniedError)):
        # Bad/expired key or no access: no other model will fix this.
        return LLMError(f"Groq rejected the API key or permissions: {message[:200]}")

    if isinstance(exc, groq.NotFoundError) or "model_not_found" in lowered or "decommissioned" in lowered:
        _cool_down(model, _MISSING_MODEL_COOLDOWN, "model not found / decommissioned")
        return _NextModel(f"{model} unavailable", missing=True)

    if isinstance(exc, groq.RateLimitError):
        wait = _retry_after(exc)
        if wait is not None and wait > _MAX_INLINE_RATE_LIMIT_WAIT:
            _cool_down(model, min(wait, 600), "rate limited")
            return _NextModel(f"{model} rate limited for {wait:.0f}s", rate_limited=True)
        if wait is not None:
            # Remember when it frees up, in case every model ends up waiting.
            _model_cooldown[model] = max(_model_cooldown.get(model, 0), time.monotonic() + wait)
        return _Retryable("rate limited", wait, rate_limited=True)

    if isinstance(exc, (groq.APITimeoutError, groq.APIConnectionError, groq.InternalServerError)):
        return _Retryable(type(exc).__name__)

    if isinstance(exc, groq.APIStatusError):
        status = getattr(exc, "status_code", 0) or 0
        if status >= 500 or status in (408, 409, 425):
            return _Retryable(f"HTTP {status}")
        if status == 413 or "context length" in lowered or "too many tokens" in lowered or "context_length" in lowered:
            # Prompt too large for this model; a fallback with a bigger window may cope.
            return _NextModel(f"{model}: prompt too large")
        if "json_validate_failed" in lowered or "failed to validate json" in lowered or "failed to generate json" in lowered:
            # Groq checks strict-schema output server-side; a fresh sample usually passes.
            return _Retryable("output failed JSON validation")
        if "response_format" in lowered or "json_schema" in lowered:
            return _NextModel(f"{model}: response_format unsupported")
        return _NextModel(f"{model}: HTTP {status}: {message[:160]}")

    if isinstance(exc, (asyncio.TimeoutError, TimeoutError)):
        return _Retryable("timeout")

    return _NextModel(f"{model}: {type(exc).__name__}: {message[:160]}")


def _backoff(attempt: int, hinted: float | None) -> float:
    if hinted is not None and hinted >= 0:
        return min(hinted, _MAX_INLINE_RATE_LIMIT_WAIT) + random.uniform(0, 0.25)
    return min(0.6 * (2 ** (attempt - 1)), 6.0) + random.uniform(0, 0.4)


# ─────────────────────────────────────────────────────────────────────────────
# Core call loop
# ─────────────────────────────────────────────────────────────────────────────


def _schema_instruction(json_schema: dict[str, Any]) -> str:
    return (
        "\n\nReturn ONLY one JSON object (no prose, no markdown fences) that "
        "conforms exactly to this JSON Schema:\n" + json.dumps(json_schema, separators=(",", ":"))
    )


async def _run(
    *,
    system: str,
    user: str,
    model: Optional[str],
    temperature: float,
    max_tokens: int,
    mode: str,  # "text" | "json"
    json_schema: Optional[dict[str, Any]] = None,
    schema_name: str = "response",
    reasoning_effort: Optional[str] = None,
    accept: Optional[Callable[[str], Any]] = None,
) -> tuple[str, Any]:
    """
    Walk the model chain until one returns acceptable content.

    `accept(content)` may raise ValueError to reject a reply (e.g. invalid JSON
    or failed validation); the model is then re-asked once with the error
    before the chain moves on. If every model is only rate limited, wait for
    the first to free up (within the deadline) and walk the chain again.
    Returns (raw_content, accepted_value).
    """
    settings = get_settings()
    requested = model or settings.GROQ_MODEL
    deadline = time.monotonic() + settings.LLM_TOTAL_TIMEOUT_SECONDS
    info = CallInfo(requested_model=requested)
    started = time.monotonic()
    _last_call.set(info)
    call = _CallSpec(
        system=system, user=user, temperature=temperature, max_tokens=max_tokens, mode=mode,
        json_schema=json_schema, schema_name=schema_name, reasoning_effort=reasoning_effort,
        accept=accept, deadline=deadline, info=info, started=started, requested=requested,
    )

    chain = model_chain(requested)
    for chain_pass in range(_MAX_CHAIN_PASSES):
        if chain_pass:
            wait = _seconds_until_any_model_free(chain)
            if time.monotonic() + wait >= deadline - 2:
                break
            logger.warning("All LLM models rate limited; waiting %.1fs before retrying", wait)
            info.errors.append(f"waited {wait:.0f}s for rate limits")
            await asyncio.sleep(wait)
            chain = model_chain(requested)

        only_rate_limited = True
        for index, target in enumerate(chain):
            try:
                return await _try_model(call, target, fallback=target != requested)
            except _ModelFailed as failed:
                if not (failed.rate_limited or failed.missing):
                    only_rate_limited = False
            if time.monotonic() >= deadline:
                break
        if not only_rate_limited or time.monotonic() >= deadline:
            break

    info.latency_ms = int((time.monotonic() - started) * 1000)
    raise LLMError(
        f"All LLM attempts failed after {info.attempts} tries across {len(chain)} model(s): "
        + "; ".join(info.errors[-5:])
    )


@dataclass
class _CallSpec:
    system: str
    user: str
    temperature: float
    max_tokens: int
    mode: str
    json_schema: Optional[dict[str, Any]]
    schema_name: str
    reasoning_effort: Optional[str]
    accept: Optional[Callable[[str], Any]]
    deadline: float
    info: CallInfo
    started: float
    requested: str


def _seconds_until_any_model_free(chain: list[str]) -> float:
    now = time.monotonic()
    resume = min((_model_cooldown.get(m, now) for m in chain), default=now)
    return max(0.0, resume - now) + random.uniform(0.2, 0.8)


async def _create(client, kwargs: dict[str, Any], deadline: float):
    """One API call, gated by the process-wide concurrency limit."""
    slots = _llm_slots()
    remaining = deadline - time.monotonic()
    acquired = await asyncio.to_thread(slots.acquire, True, max(0.0, remaining - 1))
    if not acquired:
        raise _Retryable("waited too long for a free LLM slot", 0)
    try:
        return await client.chat.completions.create(**kwargs)
    finally:
        slots.release()


async def _try_model(call: _CallSpec, target: str, *, fallback: bool) -> tuple[str, Any]:
    """Retry one model until it answers acceptably; raise _ModelFailed when it won't."""
    settings = get_settings()
    client = get_client()
    info = call.info
    strict = call.mode == "json" and call.json_schema is not None and supports_strict_schema(target)

    sys_prompt = call.system
    if call.mode == "json" and call.json_schema is not None and not strict:
        sys_prompt = call.system + _schema_instruction(call.json_schema)
    elif call.mode == "json" and "json" not in (call.system + call.user).lower():
        sys_prompt = call.system + "\n\nRespond with a JSON object."  # JSON mode requires the word

    messages: list[dict[str, str]] = [
        {"role": "system", "content": sys_prompt},
        {"role": "user", "content": call.user},
    ]
    tokens = call.max_tokens
    max_attempts = max(1, settings.GROQ_MAX_RETRIES + 1)
    attempt = 0
    repaired = False
    last: Exception = _NextModel("no attempt made")

    while attempt < max_attempts:
        attempt += 1
        info.attempts += 1
        remaining = call.deadline - time.monotonic()
        if remaining <= 1:
            info.errors.append("deadline reached")
            break

        kwargs: dict[str, Any] = {
            "model": target,
            "messages": messages,
            "temperature": call.temperature,
            "max_tokens": tokens,
            "timeout": min(settings.GROQ_TIMEOUT_SECONDS, remaining),
        }
        if call.mode == "json":
            kwargs["response_format"] = (
                {"type": "json_schema", "json_schema": {"name": call.schema_name, "strict": True, "schema": call.json_schema}}
                if strict
                else {"type": "json_object"}
            )
        if is_reasoning_model(target):
            kwargs["reasoning_effort"] = call.reasoning_effort or settings.GROQ_REASONING_EFFORT
        elif target.startswith(_HIDDEN_REASONING_PREFIXES):
            kwargs["reasoning_format"] = "hidden"

        content = ""
        try:
            response = await _create(client, kwargs, call.deadline)
            choice = response.choices[0]
            content = (choice.message.content or "").strip()
            if getattr(choice, "finish_reason", None) == "length":
                # Truncated (reasoning models spend output tokens thinking).
                if tokens < settings.LLM_MAX_OUTPUT_TOKENS:
                    tokens = min(int(tokens * 1.6) + 512, settings.LLM_MAX_OUTPUT_TOKENS)
                    raise _Retryable(f"output truncated; retrying with max_tokens={tokens}", 0)
                raise _NextModel(f"{target}: output truncated at the token limit")
            if not content:
                raise _Retryable("empty response", 0)

            accepted = call.accept(content) if call.accept else content
            info.model = target
            info.fallback_used = fallback
            info.latency_ms = int((time.monotonic() - call.started) * 1000)
            if fallback or info.attempts > 1:
                logger.warning(
                    "LLM answered by %s after %d attempt(s) (requested %s; errors: %s)",
                    target, info.attempts, call.requested, "; ".join(info.errors[-4:]),
                )
            return content, accepted

        except ValueError as invalid:
            # Reply arrived but was unusable (bad JSON / failed validation).
            info.errors.append(f"{target}: invalid output: {str(invalid)[:120]}")
            last = _NextModel(f"{target}: invalid output")
            if not repaired:
                repaired = True
                messages = messages[:2] + [
                    {"role": "assistant", "content": content[:6000]},
                    {"role": "user", "content": (
                        "Your previous reply could not be used: "
                        f"{str(invalid)[:300]}. Reply again with corrected, complete JSON only."
                    )},
                ]
                attempt -= 1  # the repair turn doesn't consume a retry
                continue
            break  # still invalid after a repair turn -> next model
        except (_Retryable, _NextModel, LLMError) as handled:
            outcome: Exception = handled
        except Exception as exc:  # noqa: BLE001 — the SDK raises many types
            outcome = _classify(exc, target)

        if isinstance(outcome, LLMError):
            info.errors.append(str(outcome))
            info.latency_ms = int((time.monotonic() - call.started) * 1000)
            raise outcome
        info.errors.append(f"{target}: {outcome}")
        last = outcome
        if isinstance(outcome, _NextModel):
            break
        if attempt < max_attempts:
            wait = _backoff(attempt, outcome.wait)
            if time.monotonic() + wait >= call.deadline:
                break
            logger.info("LLM %s attempt %d failed (%s); retrying in %.1fs", target, attempt, outcome, wait)
            await asyncio.sleep(wait)

    raise _ModelFailed(
        str(last),
        rate_limited=bool(getattr(last, "rate_limited", False)),
        missing=bool(getattr(last, "missing", False)),
    )


# ─────────────────────────────────────────────────────────────────────────────
# Public API (unchanged signatures)
# ─────────────────────────────────────────────────────────────────────────────


async def complete_text(
    *,
    system: str,
    user: str,
    model: str | None = None,
    temperature: float = 0.4,
    max_tokens: int = 2048,
    reasoning_effort: str | None = None,
) -> str:
    """Plain-text chat completion with retries and model fallback."""
    settings = get_settings()
    content, _ = await _run(
        system=system,
        user=user,
        model=model or settings.GROQ_VERIFY_MODEL or settings.GROQ_MODEL,
        temperature=temperature,
        max_tokens=max_tokens,
        mode="text",
        reasoning_effort=reasoning_effort,
    )
    return content


async def complete(
    *,
    system: str,
    user: str,
    model: str | None = None,
    temperature: float = 0.6,
    max_tokens: int = 8192,
    json_schema: dict[str, Any] | None = None,
    schema_name: str = "response",
    reasoning_effort: str | None = None,
) -> str:
    """
    One JSON-mode completion; returns the raw content (guaranteed to parse as JSON).

    With `json_schema`, models that support strict structured output are
    constrained to it; others are instructed with the schema.
    """
    content, _ = await _run(
        system=system,
        user=user,
        model=model,
        temperature=temperature,
        max_tokens=max_tokens,
        mode="json",
        json_schema=json_schema,
        schema_name=schema_name,
        reasoning_effort=reasoning_effort,
        accept=_parse_json_or_raise,
    )
    return content


async def complete_json(
    *,
    system: str,
    user: str,
    model: str | None = None,
    temperature: float = 0.6,
    max_tokens: int = 8192,
    json_schema: dict[str, Any] | None = None,
    schema_name: str = "response",
    reasoning_effort: str | None = None,
    validate: Callable[[Any], Any] | None = None,
) -> Any:
    """
    Like `complete`, but returns parsed JSON.

    `validate(parsed)` may raise ValueError (e.g. "returned 3 questions, need 10")
    to make the model try again with that feedback before falling back; its
    return value (if not None) replaces the parsed object.
    """
    if json_schema is None:
        logger.debug("complete_json called without a schema; the reply shape is unconstrained.")

    def accept(content: str) -> Any:
        parsed = _parse_json_or_raise(content)
        if validate is not None:
            result = validate(parsed)
            return parsed if result is None else result
        return parsed

    _, value = await _run(
        system=system,
        user=user,
        model=model,
        temperature=temperature,
        max_tokens=max_tokens,
        mode="json",
        json_schema=json_schema,
        schema_name=schema_name,
        reasoning_effort=reasoning_effort,
        accept=accept,
    )
    return value


def _parse_json_or_raise(raw: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        salvaged = _salvage_json(raw)
        if salvaged is not None:
            return salvaged
        raise ValueError(f"reply was not valid JSON ({exc.msg} at char {exc.pos})") from None


def _salvage_json(raw: str) -> Any | None:
    """
    Pull the first complete JSON object or array out of a noisy reply.

    Scans for a balanced bracket span rather than regex-matching, so nested
    structures and braces inside string literals do not truncate the match.
    """
    text = raw.strip()

    if text.startswith("```"):
        fence_end = text.find("\n")
        if fence_end != -1:
            text = text[fence_end + 1 :]
        if text.rstrip().endswith("```"):
            text = text.rstrip()[:-3]
        text = text.strip()
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            pass

    for opener, closer in (("{", "}"), ("[", "]")):
        start = text.find(opener)
        if start == -1:
            continue
        depth = 0
        in_string = False
        escaped = False
        for index in range(start, len(text)):
            ch = text[index]
            if in_string:
                if escaped:
                    escaped = False
                elif ch == "\\":
                    escaped = True
                elif ch == '"':
                    in_string = False
                continue
            if ch == '"':
                in_string = True
            elif ch == opener:
                depth += 1
            elif ch == closer:
                depth -= 1
                if depth == 0:
                    try:
                        return json.loads(text[start : index + 1])
                    except json.JSONDecodeError:
                        break
    return None


def unwrap_list(parsed: Any, *keys: str) -> list[dict]:
    """
    Coerce a model reply into a list of dicts.

    Strict schema mode always returns an object wrapping the array (JSON schema
    root must be an object for `strict`), but the fallback path can return a
    bare array or a differently-named wrapper, so check the likely keys.
    """
    if isinstance(parsed, list):
        return [item for item in parsed if isinstance(item, dict)]

    if isinstance(parsed, dict):
        for key in (*keys, "questions", "items", "data", "results"):
            value = parsed.get(key)
            if isinstance(value, list):
                return [item for item in value if isinstance(item, dict)]
        # A single object that looks like one record.
        if any(k in parsed for k in ("question_text", "text", "question")):
            return [parsed]

    return []
