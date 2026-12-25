// One student's paper: answers to mark, and what the proctor saw.
import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api, { toastApiError } from '@/lib/api'
import { CodeRunner } from '@/lib/codeRunner'
import type { CaseResult } from '@/lib/codeRunner'
import { clock, when } from '@/lib/time'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import { LoadFailed, Loading } from '@/components/common/Bits'
import { ArrowLeft, Play, RotateCcw, Sparkles } from 'lucide-react'
import { AnswerView } from './StudentExams'
import type { Answer, AttemptStatus, Question } from './types'
import { TYPE_LABEL } from './types'

interface Response { answer: Answer | null; marks: number | null; graded_by: 'auto' | 'ai' | 'teacher' | null; feedback: string | null }
interface Detail {
  exam: { id: string; title: string; pass_percent: number }
  attempt: { id: string; status: AttemptStatus; score: number | null; max_score: number | null; violations: number; end_reason: string | null; started_at: string; submitted_at: string | null; ip_address: string | null }
  student: { full_name: string; email: string } | null
  questions: (Question & { id: string; response: Response | null })[]
  events: { id: string; kind: string; label: string; severity: 'violation' | 'flag'; detail: string | null; snapshot: string | null; created_at: string }[]
}

export default function AttemptReview({ id, onBack }: { id: string; onBack: () => void }) {
  const [data, setData] = useState<Detail | null>(null)
  const [failed, setFailed] = useState(false)
  const [marks, setMarks] = useState<Record<string, { marks: string; feedback: string }>>({})
  const [busy, setBusy] = useState('')

  const load = useCallback(async () => {
    try {
      const d: Detail = (await api.get(`/exams/attempts/${id}`)).data
      setData(d); setFailed(false)
      setMarks(Object.fromEntries(d.questions.map(q => [q.id, { marks: q.response?.marks == null ? '' : String(q.response.marks), feedback: q.response?.feedback || '' }])))
    } catch { setFailed(true) }
  }, [id])
  useEffect(() => { void load() }, [load])

  if (failed && !data) return <LoadFailed what="this paper" onRetry={load} />
  if (!data) return <Loading />
  const { attempt, questions, events } = data
  const running = attempt.status === 'in_progress'
  const open = questions.filter(q => !['auto', 'teacher'].includes(q.response?.graded_by || ''))

  const save = async () => {
    // Everything a person has to decide, plus any automatic mark that was changed.
    const send = questions.filter(q => open.includes(q) || marks[q.id].marks !== String(q.response?.marks ?? '') || marks[q.id].feedback !== (q.response?.feedback || ''))
    const empty = send.find(q => marks[q.id].marks.trim() === '' || Number.isNaN(Number(marks[q.id].marks)))
    if (empty) { toast.error(`Give marks for question ${questions.indexOf(empty) + 1}.`); return }
    setBusy('save')
    try {
      await api.post(`/exams/attempts/${id}/grade`, { marks: Object.fromEntries(send.map(q => [q.id, { marks: Number(marks[q.id].marks), feedback: marks[q.id].feedback || null }])) })
      toast.success('Marks saved'); await load()
    } catch (err) { toastApiError(err, 'Could not save the marks') }
    setBusy('')
  }
  const suggest = async () => {
    setBusy('ai')
    try { await api.post(`/exams/attempts/${id}/suggest`); await load() } catch (err) { toastApiError(err, 'No suggestion available right now') }
    setBusy('')
  }
  const reinstate = async () => {
    const extra = prompt('Let this student back in? They get the time that was left. Extra minutes to add:', '0')
    if (extra === null) return
    try { await api.post(`/exams/attempts/${id}/reinstate`, { extra_minutes: Math.max(0, Math.floor(Number(extra) || 0)) }); toast.success('The student can enter the exam again'); await load() } catch (err) { toastApiError(err, 'Could not let them back in') }
  }

  return (
    <div>
      <div className="page-header">
        <div>
          <button className="btn btn-ghost btn-sm" onClick={onBack}><ArrowLeft size={16} /> {data.exam.title}</button>
          <h1 className="page-title">{data.student?.full_name || 'Student'}</h1>
          <span className="text-muted">Started {when(attempt.started_at)}{attempt.submitted_at && `, ended ${clock(attempt.submitted_at)}`}{attempt.ip_address && ` · IP ${attempt.ip_address}`}</span>
          {attempt.end_reason && <div className={attempt.status === 'terminated' ? 'error-text' : 'text-muted'}>{attempt.end_reason}</div>}
        </div>
        <div className="row-badges">
          {!running && <strong className="exam-score">{attempt.score ?? '–'} / {attempt.max_score ?? '–'}</strong>}
          {!running && <button className="btn btn-ghost" onClick={reinstate}><RotateCcw size={16} /> Let back in</button>}
          {!running && open.some(q => !q.response?.graded_by) && <button className="btn btn-secondary" disabled={!!busy} onClick={suggest}><Sparkles size={16} /> {busy === 'ai' ? 'Thinking…' : 'Suggest marks'}</button>}
          {!running && <button className="btn btn-primary" disabled={!!busy} onClick={save}>{busy === 'save' ? 'Saving…' : open.length ? 'Confirm marks' : 'Save changes'}</button>}
        </div>
      </div>
      {running && <p className="text-muted">The student is still in the exam. You can mark it once it ends.</p>}
      <div className="review-layout">
        <div style={{ display: 'grid', gap: 14, minWidth: 0, alignContent: 'start' }}>
          {questions.map((q, i) => (
            <div key={q.id} className="card q-edit">
              <div className="flex-between gap-12">
                <span className="text-muted">Question {i + 1} · {TYPE_LABEL[q.type]}</span>
                {q.response?.graded_by === 'ai' && <span className="badge badge-ai">AI suggestion, please confirm</span>}
                {!running && q.response?.graded_by === 'auto' && <span className="badge badge-gray">Marked automatically</span>}
                {!running && !q.response?.graded_by && <span className="badge badge-yellow">To mark</span>}
              </div>
              <MarkdownRenderer content={q.prompt} />
              <AnswerView question={q} answer={q.response?.answer} showKey />
              {q.type === 'coding' && q.response?.answer?.code && <TestRun question={q} code={q.response.answer.code} />}
              {q.model_answer && <details><summary>Model answer</summary><MarkdownRenderer content={q.model_answer} /></details>}
              {!running && (
                <div className="mark-row">
                  <label className="q-marks">Marks <input className="input" type="number" step={0.5} min={-q.negative_marks} max={q.marks} value={marks[q.id].marks} onChange={e => setMarks({ ...marks, [q.id]: { ...marks[q.id], marks: e.target.value } })} /> of {q.marks}</label>
                  <input className="input" placeholder="Feedback (optional)" aria-label="Feedback" maxLength={3000} value={marks[q.id].feedback} onChange={e => setMarks({ ...marks, [q.id]: { ...marks[q.id], feedback: e.target.value } })} />
                </div>
              )}
            </div>
          ))}
        </div>
        <aside className="card" style={{ padding: 18, alignSelf: 'start' }}>
          <h3 style={{ marginBottom: 6 }}>Proctor log</h3>
          <p className="text-muted text-small">Camera warnings can be wrong. Look at the picture before you decide.</p>
          {!events.length && <p className="text-muted">Nothing was noticed.</p>}
          {events.map(e => (
            <div key={e.id} className="log-row">
              <span className={`badge ${e.severity === 'violation' ? 'badge-red' : 'badge-yellow'}`}>{e.severity === 'violation' ? 'Left exam' : 'Warning'}</span>
              <span className="text-muted text-small">{clock(e.created_at)}</span>
              <div>{e.label}</div>
              {e.snapshot && <img src={e.snapshot} alt={`Camera picture: ${e.label}`} loading="lazy" />}
            </div>
          ))}
        </aside>
      </div>
    </div>
  )
}

function TestRun({ question, code }: { question: Question; code: string }) {
  const runner = useRef<CodeRunner | null>(null)
  const [results, setResults] = useState<CaseResult[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => runner.current?.dispose(), [])
  const tests = question.config.tests || []
  const run = async () => {
    setBusy(true); setError('')
    try { setResults(await (runner.current ??= new CodeRunner()).test(question.config.language || 'python', code, tests)) } catch { setError('The code could not be run. Try again.') }
    setBusy(false)
  }
  return (
    <div>
      <div className="row-badges">
        <button className="btn btn-secondary btn-sm" disabled={busy} onClick={run}><Play size={14} /> {busy ? 'Running…' : `Run all ${tests.length} tests`}</button>
        {results && <strong>{results.filter(r => r.passed).length} of {results.length} passed</strong>}
        {error && <span className="error-text">{error}</span>}
      </div>
      {results?.map((r, i) => (
        <div key={i} className={`test-case ${r.passed ? 'pass' : 'fail'}`}>
          <strong>Test {i + 1}{tests[i].hidden && ' (hidden)'}: {r.passed ? 'passed' : 'not passed'}</strong>
          {!r.passed && <div className="test-io"><div><span>Input</span><pre>{tests[i].input || '(none)'}</pre></div><div><span>Expected</span><pre>{tests[i].expected}</pre></div><div><span>{r.error ? 'Error' : 'Output'}</span><pre>{r.error || r.output || '(nothing printed)'}</pre></div></div>}
        </div>
      ))}
    </div>
  )
}
