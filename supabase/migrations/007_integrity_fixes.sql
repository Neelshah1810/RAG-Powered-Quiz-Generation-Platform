-- ============================================================================
-- 007_integrity_fixes.sql
--
-- 1. Deleting a staff account must not delete the course content they authored.
--    announcements / assignments / materials / grades / content_documents
--    referenced their author with ON DELETE CASCADE, so removing a teacher who
--    left wiped every assignment (and with it every student's submission and
--    grade), every material and the course's RAG corpus. The author column now
--    becomes NULL instead ("former staff").
--
-- 2. Direct messages get a real identity column. They were recognised by a
--    magic prefix in chat_groups.description, which any group admin could
--    write — letting a teacher forge the DM of two colleagues and silently read
--    it. dm_key is only ever set by the backend, and is UNIQUE so a double
--    click can't create two DMs for the same pair.
--
-- Idempotent: safe to re-run.
-- ============================================================================

BEGIN;

-- ── 1. Author FKs: CASCADE -> SET NULL ──────────────────────────────────────
ALTER TABLE public.announcements      ALTER COLUMN posted_by   DROP NOT NULL;
ALTER TABLE public.assignments        ALTER COLUMN created_by  DROP NOT NULL;
ALTER TABLE public.materials          ALTER COLUMN uploaded_by DROP NOT NULL;
ALTER TABLE public.grades             ALTER COLUMN graded_by   DROP NOT NULL;
ALTER TABLE public.content_documents  ALTER COLUMN uploaded_by DROP NOT NULL;

ALTER TABLE public.announcements DROP CONSTRAINT IF EXISTS announcements_posted_by_fkey;
ALTER TABLE public.announcements ADD CONSTRAINT announcements_posted_by_fkey
    FOREIGN KEY (posted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.assignments DROP CONSTRAINT IF EXISTS assignments_created_by_fkey;
ALTER TABLE public.assignments ADD CONSTRAINT assignments_created_by_fkey
    FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.materials DROP CONSTRAINT IF EXISTS materials_uploaded_by_fkey;
ALTER TABLE public.materials ADD CONSTRAINT materials_uploaded_by_fkey
    FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.grades DROP CONSTRAINT IF EXISTS grades_graded_by_fkey;
ALTER TABLE public.grades ADD CONSTRAINT grades_graded_by_fkey
    FOREIGN KEY (graded_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

ALTER TABLE public.content_documents DROP CONSTRAINT IF EXISTS content_documents_uploaded_by_fkey;
ALTER TABLE public.content_documents ADD CONSTRAINT content_documents_uploaded_by_fkey
    FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- ── 2. Direct-message identity ──────────────────────────────────────────────
ALTER TABLE public.chat_groups ADD COLUMN IF NOT EXISTS dm_key TEXT;

-- Backfill genuine DMs only: description '__dm__:<a>:<b>', exactly two members
-- and they are exactly a and b. The oldest wins if a pair has duplicates.
-- Anything else carrying the marker is treated as an ordinary group.
WITH candidates AS (
    SELECT g.id, g.description AS key, g.created_at,
           split_part(substr(g.description, 8), ':', 1) AS a,
           split_part(substr(g.description, 8), ':', 2) AS b
    FROM public.chat_groups g
    WHERE g.dm_key IS NULL AND g.description LIKE '\_\_dm\_\_:%:%'
),
genuine AS (
    SELECT DISTINCT ON (c.key) c.id, c.key
    FROM candidates c
    WHERE (SELECT COUNT(*) FROM public.chat_members m WHERE m.group_id = c.id) = 2
      AND EXISTS (SELECT 1 FROM public.chat_members m WHERE m.group_id = c.id AND m.user_id::text = c.a)
      AND EXISTS (SELECT 1 FROM public.chat_members m WHERE m.group_id = c.id AND m.user_id::text = c.b)
      AND NOT EXISTS (SELECT 1 FROM public.chat_groups x WHERE x.dm_key = c.key)
    ORDER BY c.key, c.created_at
)
UPDATE public.chat_groups g
SET dm_key = genuine.key, description = NULL
FROM genuine
WHERE g.id = genuine.id;

-- Strip the marker from anything left over so it can never be mistaken for a DM.
UPDATE public.chat_groups SET description = NULL
WHERE dm_key IS NULL AND description LIKE '\_\_dm\_\_:%';

CREATE UNIQUE INDEX IF NOT EXISTS uq_chat_groups_dm_key
    ON public.chat_groups (dm_key) WHERE dm_key IS NOT NULL;

COMMIT;
