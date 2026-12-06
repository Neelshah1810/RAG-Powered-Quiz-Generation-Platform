-- ============================================================================
-- 008_tutor_conversations.sql — saved AI-tutor chats (Quiz Generation page)
--
-- One row per conversation. The transcript (chat turns, quizzes with the
-- student's answers and results, mind maps) is stored as JSONB so a chat
-- reopens exactly as it was left. Quizzes themselves still live in
-- generated_sets / student_quiz_attempts; the transcript holds a snapshot.
--
-- Same security posture as the rest of the schema: the backend (service_role)
-- is the only client and checks ownership in Python; RLS is on with no
-- permissive policy. Additive and idempotent: safe to re-run.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.tutor_conversations (
    id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    course_id     UUID REFERENCES public.courses(id) ON DELETE SET NULL,
    title         TEXT NOT NULL DEFAULT 'New chat',
    messages      JSONB NOT NULL DEFAULT '[]'::jsonb,
    state         JSONB NOT NULL DEFAULT '{}'::jsonb,
    message_count INTEGER NOT NULL DEFAULT 0,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now()),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT timezone('utc', now())
);

CREATE INDEX IF NOT EXISTS idx_tutor_conversations_user_updated
    ON public.tutor_conversations (user_id, updated_at DESC);

ALTER TABLE public.tutor_conversations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.tutor_conversations FROM anon, authenticated;
GRANT ALL ON public.tutor_conversations TO service_role;

COMMIT;

-- Let the Supabase REST API see the new table immediately.
NOTIFY pgrst, 'reload schema';
