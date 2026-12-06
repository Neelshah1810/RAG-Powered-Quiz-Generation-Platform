// ============================================================
// Academix AI — Quiz History (student)
//   /quiz/history                 numbered list of saved quizzes
//   /quiz/history/:setId          one quiz: details + its runs
//   /quiz/history/:setId?run=ID   one run's full result
// ============================================================
import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { format } from 'date-fns'
import {
  ArrowLeft, CheckCircle2, ChevronRight, CircleHelp, Clock, History, ListChecks,
  Loader2, MinusCircle, RotateCcw, Trophy, XCircle,
} from 'lucide-react'
import api, { toastApiError } from '@/lib/api'
import type { GeneratedQuestion } from '@/lib/types'
import { cleanStudentText } from '@/lib/types'

interface Run {
  id: string
  submitted_at: string | null
  score: number | null
  auto_graded_marks: number | null
  total_marks: number | null
  time_spent_seconds?: number | null
}

interface SavedQuiz {
  id: string
  course_id: string
  course_name?: string | null
  course_code?: string | null
  quiz_kind: 'normal' | 'internal' | 'external'
  follows_paper_style: boolean
  topic_tags: string[]
  difficulty?: string | null
  total_questions: number
  total_marks?: number | null
  created_at: string
  attempt_count: number
  best_attempt_id?: string | null
  attempts: Run[]
}

interface RunResult {
  question_id: string
  student_answer: string | null
  correct_answer: string
  is_correct: boolean | null
  auto_graded: boolean
  marks: number
  awarded: number
}

interface RunDetail {
  id: string
  submitted_at: string | null
  score: number | null
  auto_graded_marks: number | null
  total_marks: number | null
  questions: GeneratedQuestion[]
  results: RunResult[]
}

const when = (iso?: string | null) => (iso ? format(new Date(iso), 'd MMM yyyy, h:mm a') : '—')

function kindLabel(q: SavedQuiz) {
  if (!q.follows_paper_style) return 'Practice quiz'
  return q.quiz_kind === 'internal' ? 'Internal paper' : 'External paper'
}

function scoreOf(run: { score: number | null; auto_graded_marks: number | null }) {
  if (!run.auto_graded_marks) return { text: 'Self-check', pct: null as number | null }
  const score = run.score ?? 0
  return { text: `${score} / ${run.auto_graded_marks}`, pct: Math.round((score / run.auto_graded_marks) * 100) }
}

function pctClass(pct: number | null) {
  if (pct === null) return 'badge-gray'
  if (pct >= 75) return 'badge-green'
  if (pct >= 40) return 'badge-yellow'
  return 'badge-red'
}

export default function QuizHistoryPage() {
  const { setId } = useParams<{ setId?: string }>()
  const [params, setParams] = useSearchParams()
  const runId = params.get('run')
  const navigate = useNavigate()

  const [quizzes, setQuizzes] = useState<SavedQuiz[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)

  const fetchQuizzes = async () => {
    try {
      const { data } = await api.get<SavedQuiz[]>('/rag/quiz-history', { params: { limit: 100 } })
      return Array.isArray(data) ? data : []
    } catch (err) {
      toastApiError(err, 'Could not load your quiz history')
      return null
    }
  }
  const applyQuizzes = (list: SavedQuiz[] | null) => {
    if (list) { setQuizzes(list); setFailed(false) } else setFailed(true)
    setLoading(false)
  }
  useEffect(() => {
    let cancelled = false
    fetchQuizzes().then(list => { if (!cancelled) applyQuizzes(list) })
    return () => { cancelled = true }
  }, [])
  const load = async () => { setLoading(true); applyQuizzes(await fetchQuizzes()) }

  // Quiz 1 is the first one ever made; the list shows the newest first.
  const numbered = useMemo(
    () => quizzes.map((q, i) => ({ quiz: q, number: quizzes.length - i })),
    [quizzes],
  )
  const selected = numbered.find(n => n.quiz.id === setId)

  if (loading) {
    return (
      <div className="history-page">
        <div className="skeleton" style={{ height: 36, width: 220, marginBottom: 20 }} />
        {[1, 2, 3, 4].map(i => <div key={i} className="skeleton" style={{ height: 64, marginBottom: 10 }} />)}
      </div>
    )
  }

  if (failed) {
    return (
      <div className="history-page">
        <div className="card flex-center" style={{ padding: 40, flexDirection: 'column', gap: 12 }}>
          <p className="text-muted">Couldn't load your quiz history.</p>
          <button className="btn btn-secondary" onClick={() => void load()}>Retry</button>
        </div>
      </div>
    )
  }

  if (setId) {
    if (!selected) {
      return (
        <div className="history-page">
          <button className="btn btn-ghost" onClick={() => navigate('/quiz/history')}><ArrowLeft size={16} /> All quizzes</button>
          <div className="card" style={{ padding: 32, marginTop: 12, textAlign: 'center' }}>This quiz was not found.</div>
        </div>
      )
    }
    return (
      <QuizDetail
        quiz={selected.quiz}
        number={selected.number}
        runId={runId}
        onOpenRun={id => setParams(id ? { run: id } : {})}
        onBack={() => navigate('/quiz/history')}
        onRetake={() => navigate('/quiz', { state: { retakeSetId: selected.quiz.id } })}
      />
    )
  }

  return (
    <div className="history-page">
      <button className="btn btn-ghost" style={{ marginBottom: 8 }} onClick={() => navigate('/quiz')}>
        <ArrowLeft size={16} /> Quiz Generation
      </button>
      <div className="page-header">
        <div>
          <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <History size={24} /> Quiz History
          </h1>
          <p className="text-muted" style={{ marginTop: 4 }}>Every quiz you generate is saved. Open one to see its runs and results.</p>
        </div>
        <button className="btn btn-primary" onClick={() => navigate('/quiz')}><ListChecks size={16} /> New quiz</button>
      </div>

      {numbered.length === 0 ? (
        <div className="card flex-center" style={{ padding: 56, flexDirection: 'column', gap: 10 }}>
          <History size={40} strokeWidth={1.5} color="var(--color-text-3)" />
          <p className="text-muted">No quizzes yet. Generate one from Quiz Generation and it will be saved here.</p>
        </div>
      ) : (
        <div className="card history-list stagger">
          {numbered.map(({ quiz, number }) => {
            const best = quiz.attempts.find(a => a.id === quiz.best_attempt_id)
            const bestScore = best ? scoreOf(best) : null
            return (
              <button key={quiz.id} className="history-row" onClick={() => navigate(`/quiz/history/${quiz.id}`)}>
                <span className="history-num">{number}</span>
                <span className="history-row-main">
                  <span className="font-semibold">Quiz {number}</span>
                  <span className="text-muted text-small">
                    {kindLabel(quiz)}
                    {quiz.topic_tags.length ? ` · ${quiz.topic_tags.join(', ')}` : ''}
                    {' · '}{quiz.course_code || quiz.course_name}
                    {' · '}{when(quiz.created_at)}
                  </span>
                </span>
                <span className="history-row-meta">
                  <span className="text-muted text-small">{quiz.attempt_count} run{quiz.attempt_count === 1 ? '' : 's'}</span>
                  {bestScore && bestScore.pct !== null && (
                    <span className={`badge ${pctClass(bestScore.pct)}`}><Trophy size={12} /> {bestScore.pct}%</span>
                  )}
                  <ChevronRight size={18} color="var(--color-text-3)" />
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

function QuizDetail({ quiz, number, runId, onOpenRun, onBack, onRetake }: {
  quiz: SavedQuiz
  number: number
  runId: string | null
  onOpenRun: (id: string | null) => void
  onBack: () => void
  onRetake: () => void
}) {
  // Runs in the order they were taken: Run 1 is the first attempt.
  const runs = useMemo(() => [...quiz.attempts].reverse(), [quiz.attempts])
  const runIndex = runs.findIndex(r => r.id === runId)

  return (
    <div className="history-page">
      <button className="btn btn-ghost" style={{ marginBottom: 8 }} onClick={runId ? () => onOpenRun(null) : onBack}>
        <ArrowLeft size={16} /> {runId ? `Quiz ${number}` : 'All quizzes'}
      </button>

      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div className="flex-between" style={{ gap: 12, flexWrap: 'wrap' }}>
          <div>
            <h1 className="page-title">Quiz {number}</h1>
            <p className="text-muted" style={{ marginTop: 4 }}>
              {kindLabel(quiz)}
              {quiz.topic_tags.length ? ` · ${quiz.topic_tags.join(', ')}` : ''}
              {' · '}{quiz.course_name}
            </p>
            <p className="text-muted text-small" style={{ marginTop: 6, display: 'flex', gap: 14, flexWrap: 'wrap' }}>
              <span>{quiz.total_questions} questions</span>
              {quiz.follows_paper_style && quiz.total_marks ? <span>{quiz.total_marks} marks</span> : null}
              {quiz.difficulty && !quiz.follows_paper_style ? <span style={{ textTransform: 'capitalize' }}>{quiz.difficulty}</span> : null}
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}><Clock size={12} /> Created {when(quiz.created_at)}</span>
            </p>
          </div>
          <button className="btn btn-primary" onClick={onRetake}>
            <RotateCcw size={16} /> {runs.length ? 'Retake quiz' : 'Take quiz'}
          </button>
        </div>
      </div>

      {runId && runIndex >= 0 ? (
        <RunResultView runId={runId} runNumber={runIndex + 1} />
      ) : (
        <div className="card" style={{ padding: 0, overflow: 'hidden' }}>
          <div className="history-section-title">Runs</div>
          {runs.length === 0 ? (
            <p className="text-muted" style={{ padding: 20 }}>Not taken yet — use “Take quiz” to start.</p>
          ) : (
            <div className="history-list-plain">
              {runs.map((run, i) => {
                const s = scoreOf(run)
                return (
                  <button key={run.id} className="history-row" onClick={() => onOpenRun(run.id)}>
                    <span className="history-num">{i + 1}</span>
                    <span className="history-row-main">
                      <span className="font-semibold">Run {i + 1}</span>
                      <span className="text-muted text-small">{when(run.submitted_at)}</span>
                    </span>
                    <span className="history-row-meta">
                      <span className="font-semibold">{s.text}</span>
                      {s.pct !== null && <span className={`badge ${pctClass(s.pct)}`}>{s.pct}%</span>}
                      {run.id === quiz.best_attempt_id && runs.length > 1 && (
                        <span className="badge badge-green"><Trophy size={12} /> Best</span>
                      )}
                      <ChevronRight size={18} color="var(--color-text-3)" />
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function RunResultView({ runId, runNumber }: { runId: string; runNumber: number }) {
  // The fetched run is stored with its id, so opening another run shows the
  // spinner again without resetting state inside the effect.
  const [loaded, setLoaded] = useState<{ id: string; run: RunDetail | null } | null>(null)
  const loading = loaded?.id !== runId
  const run = loading ? null : loaded.run

  useEffect(() => {
    let cancelled = false
    api.get<RunDetail>(`/rag/attempts/${runId}`)
      .then(({ data }) => { if (!cancelled) setLoaded({ id: runId, run: data }) })
      .catch(err => {
        toastApiError(err, 'Could not load this run')
        if (!cancelled) setLoaded({ id: runId, run: null })
      })
    return () => { cancelled = true }
  }, [runId])

  if (loading) {
    return <div className="card flex-center" style={{ padding: 40 }}><Loader2 className="spin" size={24} color="var(--color-primary)" /></div>
  }
  if (!run) return null

  const s = scoreOf(run)
  const byQuestion = new Map(run.results.map(r => [r.question_id, r]))
  const answered = (r: RunResult) => !!(r.student_answer || '').trim()
  const correct = run.results.filter(r => r.is_correct === true).length
  const wrong = run.results.filter(r => r.is_correct === false && answered(r)).length
  const skipped = run.results.filter(r => !answered(r)).length
  const selfCheck = run.results.filter(r => !r.auto_graded && answered(r)).length

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card run-summary">
        <div>
          <div className="text-muted text-small">Run {runNumber} · {when(run.submitted_at)}</div>
          <div style={{ fontSize: 30, fontWeight: 800, color: 'var(--color-primary)', marginTop: 2 }}>
            {s.text}{s.pct !== null ? <span style={{ fontSize: 16, fontWeight: 600, marginLeft: 8 }}>({s.pct}%)</span> : null}
          </div>
        </div>
        <div className="run-stats">
          <span className="run-stat ok"><CheckCircle2 size={16} /> {correct} correct</span>
          <span className="run-stat bad"><XCircle size={16} /> {wrong} wrong</span>
          {selfCheck > 0 && <span className="run-stat"><CircleHelp size={16} /> {selfCheck} to self-check</span>}
          {skipped > 0 && <span className="run-stat"><MinusCircle size={16} /> {skipped} not answered</span>}
        </div>
      </div>

      {run.questions.map((q, i) => {
        const r = byQuestion.get(q.id)
        const status = !r || !answered(r) ? 'skip'
          : r.is_correct === true ? 'ok' : r.is_correct === false ? 'bad' : 'check'
        return (
          <div key={q.id} className={`card run-question ${status}`}>
            <div className="flex-between" style={{ gap: 8, marginBottom: 8 }}>
              <span className="font-semibold">
                {q.section ? `${q.section} · ` : ''}Question {i + 1}
              </span>
              <span style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <span className="badge badge-gray">{q.marks} {q.marks === 1 ? 'mark' : 'marks'}</span>
                {status === 'ok' && <span className="badge badge-green"><CheckCircle2 size={12} /> Correct</span>}
                {status === 'bad' && <span className="badge badge-red"><XCircle size={12} /> Wrong</span>}
                {status === 'check' && <span className="badge badge-yellow"><CircleHelp size={12} /> Self-check</span>}
                {status === 'skip' && <span className="badge badge-gray"><MinusCircle size={12} /> Not answered</span>}
              </span>
            </div>
            <p style={{ fontWeight: 500, lineHeight: 1.6, marginBottom: 10 }}>{q.question_text}</p>
            {q.question_type === 'mcq' && q.options && (
              <ul className="run-options">
                {q.options.map(opt => {
                  const letter = opt.trim().charAt(0).toUpperCase()
                  const isAnswer = letter === (q.correct_answer || '').trim().charAt(0).toUpperCase()
                  const picked = (r?.student_answer || '').trim() === opt.trim()
                    || (r?.student_answer || '').trim().toUpperCase() === letter
                  return (
                    <li key={opt} className={`${isAnswer ? 'answer' : ''} ${picked && !isAnswer ? 'picked-wrong' : ''}`}>
                      {isAnswer ? <CheckCircle2 size={15} /> : picked ? <XCircle size={15} /> : <span style={{ width: 15 }} />}
                      {opt}
                      {picked && <span className="text-small" style={{ marginLeft: 'auto', fontWeight: 600 }}>Your answer</span>}
                    </li>
                  )
                })}
              </ul>
            )}
            {q.question_type !== 'mcq' && (
              <div className="run-answers">
                <div><span className="text-muted text-small">Your answer</span><p>{r?.student_answer || <em className="text-muted">Not answered</em>}</p></div>
                <div><span className="text-muted text-small">{r?.auto_graded ? 'Correct answer' : 'Model answer'}</span><p>{cleanStudentText(q.correct_answer)}</p></div>
              </div>
            )}
            {q.explanation && (
              <p className="run-explanation"><strong>Explanation:</strong> {cleanStudentText(q.explanation)}</p>
            )}
          </div>
        )
      })}
    </div>
  )
}
