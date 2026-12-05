"""
Academix AI — Supabase Client Initialization

Provides two clients:
  - `get_supabase()` — uses anon key (respects RLS, for user-context requests)
  - `get_supabase_admin()` — uses service_role key (bypasses RLS, for server-side operations)

Clients are created once **per thread**. Request handlers run in a thread pool
(app/utils/concurrency.py), and supabase-py's sync client talks HTTP/2 over a
single shared connection; sharing one client across threads multiplexes
concurrent requests onto that connection, which Supabase drops under load
("Server disconnected"). One client per worker thread keeps each connection
single-threaded and is still reused across that thread's requests.
"""

import threading

from supabase import Client, create_client

from app.config import get_settings

_local = threading.local()


def get_supabase() -> Client:
    """
    Supabase client with anon key.
    Use for operations that should respect Row Level Security.
    """
    client = getattr(_local, "anon", None)
    if client is None:
        settings = get_settings()
        client = create_client(settings.SUPABASE_URL, settings.SUPABASE_KEY)
        _local.anon = client
    return client


def get_supabase_admin() -> Client:
    """
    Supabase client with service_role key.
    Bypasses RLS — use ONLY for server-side operations like:
      - Ingestion pipeline (inserting chunks/embeddings)
      - Admin operations (creating users, managing courses)
      - Background tasks
    """
    client = getattr(_local, "admin", None)
    if client is None:
        settings = get_settings()
        client = create_client(settings.SUPABASE_URL, settings.SUPABASE_SERVICE_KEY)
        _local.admin = client
    return client
