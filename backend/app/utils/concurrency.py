"""
Academix AI — Keep blocking work off the event loop.

supabase-py (and the Jina embedding call) are synchronous, but most route
handlers are `async def`. FastAPI runs an `async def` handler directly on the
single event loop, so every database round-trip inside it froze the whole
server: one slow request (or an ingestion job) stalled every other request,
WebSocket ping and chat delivery behind it.

Two tools fix that without rewriting every service:

* `ThreadedRoute` — an APIRoute that runs `async def` endpoints in the worker
  thread pool, each inside its own short-lived event loop. Blocking calls then
  only block that worker; the main loop stays free. Use it for routers whose
  handlers do not touch main-loop objects (the chat router does — its hub owns
  the WebSockets — so it keeps explicit run_in_threadpool calls instead).

* `run_async_in_thread` — the same idea for BackgroundTasks: a sync callable
  Starlette executes in the thread pool, so a long ingestion job no longer runs
  on the main loop after the response is sent.

Code that keeps per-loop resources (the async Groq client) registers a cleanup
with `on_loop_exit`; it runs before each private loop closes, so connections
are never leaked.
"""

from __future__ import annotations

import asyncio
import functools
import inspect
import logging
from typing import Any, Awaitable, Callable, Coroutine

from fastapi.routing import APIRoute

logger = logging.getLogger(__name__)

_loop_cleanups: list[Callable[[], Awaitable[None]]] = []


def on_loop_exit(fn: Callable[[], Awaitable[None]]) -> Callable[[], Awaitable[None]]:
    """Register an async cleanup run at the end of every private event loop."""
    _loop_cleanups.append(fn)
    return fn


async def _with_cleanup(coro: Coroutine[Any, Any, Any]) -> Any:
    try:
        return await coro
    finally:
        for cleanup in _loop_cleanups:
            try:
                await cleanup()
            except Exception:  # cleanup must never mask the real result/error
                logger.warning("Loop cleanup %s failed", getattr(cleanup, "__name__", cleanup), exc_info=True)


def run_coroutine_blocking(coro: Coroutine[Any, Any, Any]) -> Any:
    """Run a coroutine to completion on a fresh event loop in the current (worker) thread."""
    return asyncio.run(_with_cleanup(coro))


def run_async_in_thread(fn: Callable[..., Awaitable[Any]], /, *args: Any, **kwargs: Any) -> Any:
    """BackgroundTasks helper: `background_tasks.add_task(run_async_in_thread, fn, ...)`."""
    try:
        return run_coroutine_blocking(fn(*args, **kwargs))
    except Exception:
        logger.exception("Background task %s failed", getattr(fn, "__name__", fn))
        return None


def _threaded(endpoint: Callable[..., Any]) -> Callable[..., Any]:
    @functools.wraps(endpoint)
    def sync_endpoint(*args: Any, **kwargs: Any) -> Any:
        return run_coroutine_blocking(endpoint(*args, **kwargs))

    # Routers use `from __future__ import annotations`, so annotations are
    # strings. Resolve them against the ENDPOINT's module (the wrapper lives
    # here, where names like CurrentUser don't exist) so FastAPI still sees the
    # real types for dependency injection and validation.
    sync_endpoint.__signature__ = inspect.signature(endpoint, eval_str=True)  # type: ignore[attr-defined]
    del sync_endpoint.__wrapped__  # make FastAPI use __signature__, not the original
    return sync_endpoint


class ThreadedRoute(APIRoute):
    """APIRoute whose `async def` endpoint runs in the thread pool (see module doc)."""

    def __init__(self, path: str, endpoint: Callable[..., Any], **kwargs: Any) -> None:
        if inspect.iscoroutinefunction(endpoint):
            endpoint = _threaded(endpoint)
        super().__init__(path, endpoint, **kwargs)
