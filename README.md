# Academix AI — RAG-Powered Quiz Generation Platform

A single-institute academic platform with three roles (Admin, Teacher, Student) centered on a **Retrieval-Augmented Generation (RAG) Quiz Generation Engine**.

## Tech Stack

| Layer | Technology |
|---|---|
| Frontend | React + Vite + TypeScript + TailwindCSS |
| Backend | FastAPI (Python) |
| Database | Supabase PostgreSQL + pgvector |
| Auth | Supabase Auth (JWT) |
| Storage | Supabase Storage |
| LLM | Groq API (`openai/gpt-oss-120b`) |
| Embeddings | sentence-transformers (local) or hash fallback |

## Prerequisites

- **Python 3.11+** — [Download](https://python.org)
- **Node.js 20+** — [Download](https://nodejs.org)
- **Supabase project** with credentials in `backend/.env` and `frontend/.env`
- **Groq API Key** — [console.groq.com](https://console.groq.com)
- **Windows only:** for high-quality local embeddings, install [MSVC VC++ Redistributable](https://aka.ms/vs/17/release/vc_redist.x64.exe). Until then the app uses `EMBEDDING_PROVIDER=hash` (works, lower retrieval quality).

Redis and Celery are **not** required for this setup — ingestion and generation run in-process.

## One-time setup

### 1. Database

```bash
cd backend
python -m venv venv
# Windows:
venv\Scripts\activate
pip install -r requirements.txt

# Apply schema (needs DATABASE_URL in .env — Session pooler, port 5432)
python -m scripts.migrate
python seed_data.py
```

Or paste `supabase/migrations/001_schema.sql` into the Supabase SQL Editor.

Storage buckets (already created on the pilot project): `course-materials`, `pyq-papers`, `submissions`, `avatars`.

### 2. Environment

Copy and fill:

- `backend/.env` — from `backend/.env.example` (Supabase + Groq + `DATABASE_URL`)
- `frontend/.env` — from `frontend/.env.example`

Generation model on this Groq key: `openai/gpt-oss-120b` (verify with `openai/gpt-oss-20b`).

### 3. Frontend

```bash
cd frontend
npm install
```

## Run (two terminals)

**Terminal 1 — Backend**

```bash
cd backend
venv\Scripts\activate
# Prefer python -m on Windows if uvicorn.exe is blocked by antivirus:
python -m uvicorn app.main:app --reload --port 8000
```

API: http://localhost:8000  
Docs: http://localhost:8000/docs

**Terminal 2 — Frontend**

```bash
cd frontend
npm run dev
```

App: http://localhost:5173

## Deploying to Railway

Run the backend and frontend as two services.

- **Backend**: root `backend`, start command `uvicorn app.main:app --host 0.0.0.0 --port $PORT`. Set the same variables as `backend/.env`, plus `FRONTEND_URL=https://<frontend>.up.railway.app` (any `*.up.railway.app` origin is already allowed by CORS; add custom domains to `EXTRA_CORS_ORIGINS`).
- **Frontend**: root `frontend`, build `npm run build`, start `npm run preview` (binds `0.0.0.0:$PORT`). Set `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_API_URL=https://<backend>.up.railway.app` (`/api` is appended automatically). These are baked in at build time, so **redeploy the frontend after changing them**.

If `VITE_API_URL` is missing or wrong, API calls hit the frontend itself and get `index.html` back; the app now rejects that and logs `Expected JSON ... but got HTML` in the browser console.

## Email (Gmail)

Academix AI emails people from a Gmail account (free; Gmail allows about 500 emails a day):

| Email | When |
|---|---|
| **Sign-in code** | "Email me a sign-in code" on the login page (passwordless login) |
| **Password reset code** | "Forgot password?" on the login page |
| **Invitation** | An admin creates a student/teacher/admin in Manage Users |
| **Notice** | Every Notice Board notification, sent to everyone who can see it (not the author) |

Codes are generated and checked by Supabase Auth (single use, expire after its Email OTP
expiration, 1 hour by default). The backend only delivers them, so no extra tables are needed.
Requests are throttled to one code per address every 45 s and six per hour, and unknown
addresses get the same reply as real ones.

Mail is sent from the Gmail account in `SMTP_USER`, through one of two transports.

**Gmail API (HTTPS).** Required on Railway, which blocks outbound SMTP on its lower plans
(the symptom is `[Errno 101] Network is unreachable` in the logs). Set:

```
SMTP_USER=you@gmail.com
GMAIL_CLIENT_ID=<OAuth client id>
GMAIL_CLIENT_SECRET=<OAuth client secret>
GMAIL_REFRESH_TOKEN=<printed by scripts/gmail_auth.py>
EMAIL_FROM_NAME=Academix AI
```

One-time setup, signed in to Google Cloud as anyone:

1. Create a project at console.cloud.google.com and enable the **Gmail API**.
2. **OAuth consent screen**: External, add the `gmail.send` scope, then **Publish app**
   so it is "In production". In "Testing", Google expires refresh tokens after 7 days.
3. **Credentials → Create OAuth client ID → Desktop app**. Put its id and secret in
   `backend/.env` as `GMAIL_CLIENT_ID` / `GMAIL_CLIENT_SECRET`.
4. Run `cd backend && python -m scripts.gmail_auth`, sign in as the sending Gmail account,
   and allow it (click *Advanced → Go to …* on the "unverified app" warning; it is your own
   app). Copy the printed `GMAIL_REFRESH_TOKEN` into `backend/.env` and Railway.

**SMTP.** Used when the `GMAIL_*` values are empty, e.g. locally:

```
SMTP_HOST=smtp.gmail.com
SMTP_PORT=587
SMTP_USER=you@gmail.com
SMTP_PASSWORD=<16-character Google App Password>
EMAIL_FROM_NAME=Academix AI
```

`SMTP_PASSWORD` must be a Google **App Password** (myaccount.google.com/apppasswords, which
needs 2-Step Verification), not the normal Gmail password.
When both are configured the Gmail API is used.
Set the public app URL in `FRONTEND_URL` so links and the logo in emails work.

API: `POST /api/auth/email-code {email}` and `POST /api/auth/password-reset {email}`.
`POST /api/auth/signup` accepts `send_invite` (default `true`).

## Chat (Teams/WhatsApp-style)

Sidebar → **Chat**, for every role.

| | Admin | Teacher | Student |
|---|---|---|---|
| Create groups | ✅ | ✅ | ❌ |
| Find/add people | everyone | only people enrolled in courses of the semester(s) they teach | ❌ (sees only groups they were added to) |
| Send text/files/polls | ✅ | ✅ | only in groups set to **Everyone can send** |
| React with emoji, vote in polls | ✅ | ✅ | ✅ |
| Mark message important, change settings, add/remove members | group admins (teachers/admins in the group) | | |
| Delete message | own + any (group admin) | own + any (group admin) | own |

Each group has a **"Who can send messages"** setting: *Teachers/admins only* (announcement channel) or *Everyone can send* (discussion group). It can be changed any time from Group info.

Features: text with links, images/videos/files (up to `MAX_UPLOAD_MB`, stored in the private `chat-media` bucket and served by signed URLs), polls (single/multiple choice, close poll), WhatsApp-style reactions, *Important* messages, unread badges, typing indicator, toasts for new messages.

**Real-time:** the backend exposes a WebSocket at `/api/chat/ws` (the token is sent in the first frame, not the URL). Writes go through REST and are then pushed to every member's open sockets. Railway supports WebSockets with no extra configuration. The frontend derives `wss://…` from `VITE_API_URL` and pings every 25 s, reconnects with backoff, and refetches after reconnecting, so nothing is lost if a connection drops.

> Run the backend as **one replica / one uvicorn worker** (the Railway default). Connections are tracked in memory; with several replicas, messages still arrive but only after a refresh/reconnect.

**Database:** `supabase/migrations/006_chat.sql` (tables `chat_groups`, `chat_members`, `chat_messages`, `chat_reactions`, `chat_poll_votes`, function `chat_group_summaries`, bucket `chat-media`). Apply with `python -m scripts.migrate --force 006_chat.sql`.

## Demo accounts

Password for all: `password123`

| Role | Email |
|---|---|
| Admin | `admin@academix.ai` |
| Teacher | `teacher@academix.ai` |
| Student | `student@academix.ai` |

## How to test

1. **Login** as each role — sidebar nav should match PRD §5.
2. **Admin** → Manage Users / Manage Courses → enroll teacher + student on a course.
3. **Teacher** → Classroom → open course → Classwork → Upload Material (notes PDF/TXT). Wait until status shows `indexed`.
4. **Teacher** → Paper Style → generate an Internal/External draft → edit → Approve.
5. **Student** → Quiz Generation → same course → generate quiz → answer → Submit (sources panel should show citations).
6. **Teacher** → create Assignment → **Student** opens it → Turn in → **Teacher** grades.
7. **Scheduler** / **Notice Board** — create events and course notices (teachers must pick a course).

## Project structure

```
├── backend/                    # FastAPI
│   ├── app/
│   │   ├── main.py
│   │   ├── routers/            # auth, users, courses, classroom, scheduler, notices, rag
│   │   ├── services/           # business logic + rag/
│   │   └── models/
│   ├── scripts/migrate.py      # applies supabase/migrations
│   └── seed_data.py
├── frontend/                   # React + Vite
├── supabase/migrations/        # 001_schema.sql
└── PRD_RAG_Quiz_Engine.md
```

## Features

- Auth/RBAC for Admin, Teacher, Student
- Classroom (Stream, Materials + RAG ingest, Assignments, Submissions, Grading)
- Quiz Generation (Student) and Paper Style (Teacher) on one RAG engine
- Scheduler and Notice Board with role-based isolation
- Admin user/course management

## RAG Quiz Engine — architecture

```mermaid
flowchart TB
    subgraph Teacher
        T1[Upload notes / slides / past papers<br/>Classwork]
        T2[Save Internal / External pattern<br/>Paper Style page]
    end

    subgraph Ingestion["Ingestion (background thread)"]
        P[Parse PDF / DOCX / PPTX] --> C[Chunk ~400 words + overlap]
        C --> E[Embed with Jina<br/>384-d vectors]
        E --> DB1[(content_chunks<br/>pgvector + full-text)]
        P -- past paper --> X[LLM extracts each question<br/>marks · section · type · Bloom]
        X --> DB2[(pyq_questions)]
        DB2 --> SP[compute_style_profile]
    end

    T1 --> P
    T2 --> BP[(style_profiles<br/>teacher blueprint)]
    SP --> BP

    subgraph Student
        S1["Quiz form: Normal / Internal / External<br/>+ text like 'only MCQs on sorting'"]
    end

    subgraph Engine["Quiz engine (quiz_engine.py)"]
        R[Read the request text<br/>types · count · difficulty · topic] --> PL{Internal or External<br/>and a blueprint exists?}
        PL -- yes --> SEC[Plan = blueprint sections<br/>type · count · attempt · marks]
        PL -- no --> NOR[Plan = one normal section<br/>+ notice]
        SEC --> RET
        NOR --> RET
        RET[Hybrid retrieval per section<br/>vector + keyword · notes/textbook only] --> GEN
        GEN[Generate each section in parallel<br/>strict JSON · marks set by code] --> VER
        VER[Normalise · de-duplicate · verify<br/>against cited sources] --> TOP{Section short?}
        TOP -- yes, up to 2 rounds --> GEN
        TOP -- no --> SAVE[(generated_sets +<br/>generated_questions)]
    end

    S1 --> R
    BP --> PL
    DB1 --> RET

    subgraph LLM["LLM layer (llm.py)"]
        L1[Retries + backoff + Retry-After] --> L2[Quality-ordered fallback<br/>gpt-oss-120b → 20b → qwen]
        L2 --> L3[Circuit breaker · deadline ·<br/>concurrency gate · JSON repair]
    end

    GEN -.-> LLM
    VER -.-> LLM
    X -.-> LLM
    LLM --> G[(Groq API)]
    SAVE --> UI[Quiz UI grouped by section<br/>auto-marks MCQ / TF / blanks]
```

**How a quiz is made**

1. **Normal quiz** uses the student's count and question types.
2. **Internal / External** follows that subject's paper: the pattern the teacher saved on the Paper Style page, or one learned from uploaded past papers. With neither, the student gets a normal quiz and a notice saying so.
3. **Words in the request win:** "only MCQs", "10 short questions", "hard" narrow types, count and difficulty. In a paper-style quiz, asking for one type keeps only that paper's matching section(s).
4. Each section is generated separately; question type, marks and section label are set by code, so the paper can't drift. Questions are verified against the cited notes, and any section that comes back short is topped up.
5. Facts come only from notes/textbooks — never from past-paper text or other students' private uploads.

## Student Quiz Generation API

### `POST /api/rag/quiz/generate`

```json
{
  "course_id": "uuid",
  "quiz_kind": "normal",
  "topic_tags": ["sorting"],
  "question_count": 5,
  "difficulty": "medium",
  "question_types": ["mcq", "short_answer"],
  "prompt": "only MCQs on sorting"
}
```

| Field | Default | Notes |
|---|---|---|
| `quiz_kind` | `normal` | `normal`, `internal` or `external` (internal/external follow the paper pattern) |
| `question_count` | `5` | Normal quizzes only — a paper decides its own count |
| `question_types` | `["mcq","short_answer"]` | Overridden by types named in `prompt` |
| `prompt` | `null` | Free text: topic plus optional "only MCQs", "10 questions", "hard" |

The response is a `GeneratedSetResponse` plus `warnings` (e.g. *"Following the Internal paper pattern…"*); `generation_config` records the sections, blueprint source and the models that answered.

### `GET /api/rag/blueprint/{course_id}/{internal|external}`

The paper pattern a quiz will follow (sections, types, counts, marks — never questions), or `{"exists": false}`.

### LLM settings (`backend/.env`)

| Setting | Default | Purpose |
|---|---|---|
| `GROQ_MODEL` | `openai/gpt-oss-120b` | Primary generation model |
| `GROQ_VERIFY_MODEL` | `openai/gpt-oss-20b` | Checks each question; if it equals `GROQ_MODEL`, a different model is used automatically so the two never share one rate-limit budget |
| `GROQ_FALLBACK_MODELS` | `gpt-oss-120b, gpt-oss-20b, qwen3.8-27b, llama-3.3-70b` | Quality-ordered fallbacks |
| `LLM_MAX_CONCURRENCY` | `2` | Parallel Groq calls per server (raise on a paid tier) |
| `LLM_CONTEXT_CHAR_BUDGET` | `14000` | Notes sent per generation call |
| `LLM_TOTAL_TIMEOUT_SECONDS` | `150` | Ceiling for one call incl. retries/fallbacks |

> The Groq free tier allows about 8,000 tokens per minute **per model**. To stay inside it, verification runs on a different model from generation, its batches run in parallel across models, prompts list each source passage once, and `max_tokens` is sized to the real reply (Groq counts prompt + `max_tokens` against the budget). A typical 6–15 question quiz takes 5–10 s. Several large quizzes in the same minute (e.g. many students at once) still queue on the free tier — use Groq's Developer tier in production.

### Saved tutor chats — `/api/rag/conversations`

Every Quiz Generation chat is saved automatically (table `tutor_conversations`, migration `008`), including quizzes, the student's answers and results. The page shows them in a ChatGPT-style sidebar; `?c=<id>` in the URL opens a chat.

| Method | Path | Purpose |
|---|---|---|
| `GET` | `/api/rag/conversations` | The caller's chats, newest first (no transcripts) |
| `POST` | `/api/rag/conversations` | Create `{course_id, title, messages, state}` |
| `GET` | `/api/rag/conversations/{id}` | One chat with its transcript |
| `PUT` | `/api/rag/conversations/{id}` | Save transcript / rename / change course |
| `DELETE` | `/api/rag/conversations/{id}` | Delete |

Chats are private to their owner (others get 404); a chat holds at most 600 messages / 4 MB.

### `POST /api/rag/mindmap/generate`

Generates an interactive, drill-down mind map from a single indexed document. Uses Groq's strict JSON schema mode to guarantee a recursive tree structure matching `MindmapNode`.

**Request body:**

```json
{
  "material_id": "uuid",
  "topic": "optional specific concept",
  "max_depth": 4,
  "max_children_per_node": 6
}
```

| Field | Type | Default | Notes |
|---|---|---|---|
| `material_id` | `string` | *required* | UUID of a `content_documents` row with `status='indexed'` |
| `topic` | `string?` | `null` | Optional focus area |
| `max_depth` | `int` | `4` | 1–5. Deepest recursion allowed |
| `max_children_per_node` | `int` | `6` | 1–10. Breadth limit |

**Response:** A JSON object representing the saved `mindmaps` row (optional persistence), including the generated `tree` of `MindmapNode`s.

#### How to test

1. Log in and navigate to the RAG Chat / Quiz Generation page.
2. Ensure you have a course selected and at least one document uploaded in Classwork and marked as indexed.
3. Type "generate a mind map" or click the suggestion chip. (Smart intent routing intercepts this and opens the document picker).
4. Select a document from the dropdown and optionally provide a topic.
5. Click **Generate Mind Map**.
6. **Interactive Navigation:** Click on any child node with a chevron to drill down. Use the breadcrumb bar or the back button to navigate back up.
7. **Fullscreen Mode:** Click the Expand icon (↗) in the mind map header to view deeply nested, expanded trees in a responsive grid overlay.

### `GET /api/rag/mindmap/{id}`

Fetches a previously saved mind map by its UUID. The user must be the original creator of the mind map.

**Response:** The `MindmapResponse` object containing the `tree`.
