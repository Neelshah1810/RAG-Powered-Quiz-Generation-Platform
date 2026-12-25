-- ============================================================================
-- 009_attendance_exams_learning.sql
--
--   1. Smart attendance  — face profiles, campus/room geofences, live sessions
--   2. Proctored exams   — exams, questions, per-student exam IDs, attempts,
--                          answers and the proctoring log
--   3. Online courses    — our own courses and links to outside ones, progress
--
-- Additive only: creates new tables, changes nothing that exists. Idempotent.
--
-- Same security posture as the rest of the schema: the backend (service_role)
-- is the only client and checks access in Python; RLS is on with no
-- permissive policy. Face data is biometric: only numeric descriptors and one
-- small reference photo are stored, only after consent, and it is erased with
-- the account or on request.
-- ============================================================================

BEGIN;

-- ── 1. Attendance ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.campus_locations (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    name       TEXT NOT NULL,
    kind       TEXT NOT NULL DEFAULT 'campus' CHECK (kind IN ('campus', 'room')),
    latitude   DOUBLE PRECISION CHECK (latitude BETWEEN -90 AND 90),
    longitude  DOUBLE PRECISION CHECK (longitude BETWEEN -180 AND 180),
    radius_m   INTEGER NOT NULL DEFAULT 200 CHECK (radius_m BETWEEN 10 AND 5000),
    ip_ranges  JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_active  BOOLEAN NOT NULL DEFAULT TRUE,
    created_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.face_profiles (
    user_id     UUID PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
    descriptors JSONB NOT NULL,
    photo_data  TEXT,
    status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved')),
    consent_at  TIMESTAMPTZ NOT NULL,
    reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.attendance_sessions (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    course_id          UUID NOT NULL REFERENCES public.courses(id) ON DELETE CASCADE,
    created_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title              TEXT NOT NULL,
    location_id        UUID REFERENCES public.campus_locations(id) ON DELETE SET NULL,
    location_mode      TEXT NOT NULL DEFAULT 'class' CHECK (location_mode IN ('class', 'campus', 'none')),
    latitude           DOUBLE PRECISION,
    longitude          DOUBLE PRECISION,
    radius_m           INTEGER NOT NULL DEFAULT 60 CHECK (radius_m BETWEEN 10 AND 5000),
    require_face       BOOLEAN NOT NULL DEFAULT TRUE,
    require_code       BOOLEAN NOT NULL DEFAULT TRUE,
    code_secret        TEXT NOT NULL,
    late_after_minutes INTEGER NOT NULL DEFAULT 10 CHECK (late_after_minutes >= 0),
    status             TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    opened_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    closes_at          TIMESTAMPTZ NOT NULL,
    recheck_at         TIMESTAMPTZ,
    closed_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_attendance_sessions_course
    ON public.attendance_sessions (course_id, opened_at DESC);

CREATE TABLE IF NOT EXISTS public.attendance_records (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_id       UUID NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
    student_id       UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    status           TEXT NOT NULL CHECK (status IN ('present', 'late', 'absent', 'excused')),
    method           TEXT NOT NULL DEFAULT 'self' CHECK (method IN ('self', 'manual', 'auto')),
    face_distance    DOUBLE PRECISION,
    place            TEXT CHECK (place IN ('in_class', 'on_campus', 'off_campus', 'unknown')),
    latitude         DOUBLE PRECISION,
    longitude        DOUBLE PRECISION,
    accuracy_m       DOUBLE PRECISION,
    distance_m       DOUBLE PRECISION,
    ip_address       TEXT,
    device_id        TEXT,
    flags            JSONB NOT NULL DEFAULT '[]'::jsonb,
    note             TEXT,
    marked_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    marked_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_verified_at TIMESTAMPTZ,
    UNIQUE (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_attendance_records_student
    ON public.attendance_records (student_id, marked_at DESC);

CREATE TABLE IF NOT EXISTS public.attendance_attempts (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    session_id UUID NOT NULL REFERENCES public.attendance_sessions(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    reason     TEXT NOT NULL,
    detail     TEXT,
    ip_address TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_attendance_attempts_session
    ON public.attendance_attempts (session_id, created_at DESC);

-- ── 3. Online courses (before exams: an exam may belong to one) ─────────────

CREATE TABLE IF NOT EXISTS public.learning_courses (
    id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title           TEXT NOT NULL,
    summary         TEXT,
    category        TEXT,
    level           TEXT NOT NULL DEFAULT 'beginner' CHECK (level IN ('beginner', 'intermediate', 'advanced')),
    kind            TEXT NOT NULL DEFAULT 'internal' CHECK (kind IN ('internal', 'external')),
    provider        TEXT,
    external_url    TEXT,
    course_id       UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    estimated_hours NUMERIC(6, 1),
    banner_color    TEXT NOT NULL DEFAULT '#4285F4',
    status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    created_by      UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (kind = 'internal' OR external_url IS NOT NULL)
);

CREATE TABLE IF NOT EXISTS public.learning_lessons (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    learning_course_id UUID NOT NULL REFERENCES public.learning_courses(id) ON DELETE CASCADE,
    module             TEXT NOT NULL DEFAULT 'Module 1',
    position           INTEGER NOT NULL DEFAULT 0,
    title              TEXT NOT NULL,
    kind               TEXT NOT NULL CHECK (kind IN ('text', 'video', 'link', 'quiz')),
    content            TEXT,
    url                TEXT,
    quiz               JSONB NOT NULL DEFAULT '[]'::jsonb,
    pass_percent       INTEGER NOT NULL DEFAULT 60 CHECK (pass_percent BETWEEN 0 AND 100),
    duration_minutes   INTEGER,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_learning_lessons_course
    ON public.learning_lessons (learning_course_id, position);

CREATE TABLE IF NOT EXISTS public.learning_enrollments (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    learning_course_id UUID NOT NULL REFERENCES public.learning_courses(id) ON DELETE CASCADE,
    student_id         UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    progress_percent   INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    certificate_url    TEXT,
    review_status      TEXT NOT NULL DEFAULT 'none' CHECK (review_status IN ('none', 'pending', 'approved', 'rejected')),
    review_note        TEXT,
    reviewed_by        UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    enrolled_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_activity_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    completed_at       TIMESTAMPTZ,
    UNIQUE (learning_course_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.learning_progress (
    id           UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    lesson_id    UUID NOT NULL REFERENCES public.learning_lessons(id) ON DELETE CASCADE,
    student_id   UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    score        INTEGER,
    attempts     INTEGER NOT NULL DEFAULT 0,
    completed_at TIMESTAMPTZ,
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (lesson_id, student_id)
);

-- ── 2. Exams ────────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.exams (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    course_id          UUID REFERENCES public.courses(id) ON DELETE CASCADE,
    learning_course_id UUID REFERENCES public.learning_courses(id) ON DELETE CASCADE,
    created_by         UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
    title              TEXT NOT NULL,
    instructions       TEXT,
    duration_minutes   INTEGER NOT NULL DEFAULT 60 CHECK (duration_minutes BETWEEN 1 AND 600),
    starts_at          TIMESTAMPTZ NOT NULL,
    ends_at            TIMESTAMPTZ NOT NULL,
    pass_percent       INTEGER NOT NULL DEFAULT 40 CHECK (pass_percent BETWEEN 0 AND 100),
    status             TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
    settings           JSONB NOT NULL DEFAULT '{}'::jsonb,
    results_released   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (ends_at > starts_at),
    CHECK ((course_id IS NULL) <> (learning_course_id IS NULL))
);
CREATE INDEX IF NOT EXISTS idx_exams_course ON public.exams (course_id, starts_at DESC);
CREATE INDEX IF NOT EXISTS idx_exams_learning ON public.exams (learning_course_id);

CREATE TABLE IF NOT EXISTS public.exam_questions (
    id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    exam_id        UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    position       INTEGER NOT NULL DEFAULT 0,
    type           TEXT NOT NULL CHECK (type IN ('mcq', 'multi', 'true_false', 'short', 'long', 'coding')),
    prompt         TEXT NOT NULL,
    options        JSONB NOT NULL DEFAULT '[]'::jsonb,
    correct        JSONB NOT NULL DEFAULT '[]'::jsonb,
    model_answer   TEXT,
    marks          NUMERIC(6, 2) NOT NULL DEFAULT 1 CHECK (marks > 0),
    negative_marks NUMERIC(6, 2) NOT NULL DEFAULT 0 CHECK (negative_marks >= 0),
    config         JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exam_questions_exam ON public.exam_questions (exam_id, position);

-- One personal exam ID per student per exam.
CREATE TABLE IF NOT EXISTS public.exam_candidates (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    exam_id    UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    exam_code  TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (exam_id, student_id)
);
CREATE INDEX IF NOT EXISTS idx_exam_candidates_student ON public.exam_candidates (student_id);

CREATE TABLE IF NOT EXISTS public.exam_attempts (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    exam_id           UUID NOT NULL REFERENCES public.exams(id) ON DELETE CASCADE,
    student_id        UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    status            TEXT NOT NULL DEFAULT 'in_progress'
                      CHECK (status IN ('in_progress', 'submitted', 'terminated', 'graded')),
    session_token     TEXT NOT NULL,
    question_order    JSONB NOT NULL DEFAULT '[]'::jsonb,
    violations        INTEGER NOT NULL DEFAULT 0,
    last_violation_at TIMESTAMPTZ,
    end_reason        TEXT,
    score             NUMERIC(8, 2),
    max_score         NUMERIC(8, 2),
    ip_address        TEXT,
    started_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    deadline_at       TIMESTAMPTZ NOT NULL,
    last_seen_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    submitted_at      TIMESTAMPTZ,
    UNIQUE (exam_id, student_id)
);

CREATE TABLE IF NOT EXISTS public.exam_answers (
    id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    attempt_id  UUID NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
    question_id UUID NOT NULL REFERENCES public.exam_questions(id) ON DELETE CASCADE,
    answer      JSONB,
    marks       NUMERIC(6, 2),
    graded_by   TEXT CHECK (graded_by IN ('auto', 'ai', 'teacher')),
    feedback    TEXT,
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (attempt_id, question_id)
);

CREATE TABLE IF NOT EXISTS public.exam_events (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    attempt_id UUID NOT NULL REFERENCES public.exam_attempts(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    severity   TEXT NOT NULL DEFAULT 'info' CHECK (severity IN ('info', 'flag', 'violation')),
    detail     TEXT,
    snapshot   TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_exam_events_attempt ON public.exam_events (attempt_id, created_at);

-- ── Security ────────────────────────────────────────────────────────────────

DO $$
DECLARE
    t TEXT;
BEGIN
    FOREACH t IN ARRAY ARRAY[
        'campus_locations', 'face_profiles', 'attendance_sessions', 'attendance_records',
        'attendance_attempts', 'learning_courses', 'learning_lessons', 'learning_enrollments',
        'learning_progress', 'exams', 'exam_questions', 'exam_candidates', 'exam_attempts',
        'exam_answers', 'exam_events'
    ]
    LOOP
        EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated', t);
        EXECUTE format('GRANT ALL ON public.%I TO service_role', t);
    END LOOP;
END $$;

COMMIT;

-- Let the Supabase REST API see the new tables immediately.
NOTIFY pgrst, 'reload schema';
