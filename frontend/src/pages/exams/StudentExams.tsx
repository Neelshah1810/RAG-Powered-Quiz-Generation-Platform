// Exams (student): what is coming up, your exam ID, results.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { toastApiError } from '@/lib/api'
import { when } from '@/lib/time'
import Modal from '@/components/common/Modal'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import { Empty, LoadFailed, Loading } from '@/components/common/Bits'
import { Clock, Copy, FileCheck2, MonitorCheck } from 'lucide-react'
import type { Answer, MyExam, Question } from './types'
import { TYPE_LABEL } from './types'

interface ResultData {
  exam: { title: string }; attempt: MyExam['attempt']
  questions: (Question & { id: string; answer: Answer | null; awarded: number | null; feedback: string | null })[]
}

export default function StudentExams() {
  const navigate = useNavigate()
  const [exams, setExams] = useState<MyExam[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [result, setResult] = useState<ResultData | null>(null)

  const load = useCallback(() => { api.get('/exams/mine').then(r => { setExams(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [])
  useEffect(load, [load])
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 5000); return () => clearInterval(t) }, [])

  const openResult = async (id: string) => {
    try { setResult((await api.get(`/exams/${id}/result`)).data) } catch (err) { toastApiError(err, 'Could not open the result') }
  }
  if (failed && !exams) return <LoadFailed what="your exams" onRetry={load} />
  if (!exams) return <Loading />

  return (
    <div>
      <div className="page-header"><h1 className="page-title">Exams</h1></div>
      {!exams.length && <Empty icon={FileCheck2} title="No exams yet">When a teacher publishes an exam for your class, it appears here with your personal exam ID.</Empty>}
      <div style={{ display: 'grid', gap: 14 }}>
        {exams.map(e => {
          const a = e.attempt
          const open = now >= +new Date(e.starts_at) && now < +new Date(e.ends_at)
          const finished = a && a.status !== 'in_progress'
          return (
            <div key={e.id} className="card exam-card">
              <div className="exam-card-main">
                <div className="row-badges">
                  <strong style={{ fontSize: 16 }}>{e.title}</strong>
                  {finished ? (a.status === 'terminated' ? <span className="badge badge-red">Ended early</span> : <span className="badge badge-green">Handed in</span>)
                    : a ? <span className="badge badge-yellow">In progress</span>
                      : open ? <span className="badge badge-blue">Open now</span>
                        : now < +new Date(e.starts_at) ? <span className="badge badge-gray">Upcoming</span> : <span className="badge badge-gray">Missed</span>}
                </div>
                <div className="text-muted">{e.course_name}</div>
                <div className="text-muted text-small">
                  <Clock size={12} className="cx-inline-icon" />{when(e.starts_at)} to {when(e.ends_at)} · {e.duration_minutes} min · {e.question_count} questions · {e.total_marks} marks
                </div>
                {a?.status === 'terminated' && <div className="text-small" style={{ color: 'var(--color-danger)' }}>{a.end_reason}. Your saved answers were handed in. Talk to your teacher if this was a mistake.</div>}
              </div>
              <div className="exam-card-side">
                {finished ? (a.result
                  ? <><strong className="exam-score">{a.result.score} / {a.result.max_score}</strong><span className={`badge ${a.result.passed ? 'badge-green' : 'badge-red'}`}>{a.result.passed ? 'Passed' : 'Not passed'}</span><button className="btn btn-secondary btn-sm" onClick={() => openResult(e.id)}>View result</button></>
                  : <span className="text-muted">Result not released yet</span>)
                  : <>
                    <span className="text-muted text-small">Your exam ID</span>
                    <button className="exam-code" title="Copy" onClick={() => { void navigator.clipboard?.writeText(e.exam_code).then(() => toast.success('Exam ID copied')).catch(() => {}) }}>{e.exam_code} <Copy size={13} /></button>
                    {(open || a) && <button className="btn btn-primary" onClick={() => navigate(`/exam/${e.id}`)}><MonitorCheck size={18} /> {a ? 'Return to exam' : 'Enter exam'}</button>}
                  </>}
              </div>
            </div>
          )
        })}
      </div>
      {result && (
        <Modal title={result.exam.title} onClose={() => setResult(null)} width={760}>
          {result.attempt?.result && <p><strong>{result.attempt.result.score} of {result.attempt.result.max_score}</strong> ({result.attempt.result.percent}%)</p>}
          {!result.questions.length && <p className="text-muted">Correct answers are shown once the exam has closed for everyone.</p>}
          {result.questions.map((q, i) => (
            <div key={q.id} className="review-q">
              <div className="flex-between gap-12"><span className="text-muted text-small">Question {i + 1} · {TYPE_LABEL[q.type]}</span><strong>{q.awarded ?? '–'} / {q.marks}</strong></div>
              <MarkdownRenderer content={q.prompt} />
              <AnswerView question={q} answer={q.answer} showKey />
              {q.model_answer && <details><summary>Model answer</summary><MarkdownRenderer content={q.model_answer} /></details>}
              {q.feedback && <p className="feedback">{q.feedback}</p>}
            </div>
          ))}
        </Modal>
      )}
    </div>
  )
}

/** A student's answer next to the key; used in results and in marking. */
export function AnswerView({ question, answer, showKey }: { question: Pick<Question, 'type' | 'options' | 'correct'>; answer: Answer | null | undefined; showKey?: boolean }) {
  if (['mcq', 'multi', 'true_false'].includes(question.type)) {
    return (
      <ul className="answer-options">
        {question.options.map((o, i) => {
          const picked = answer?.choice?.includes(i), right = question.correct.includes(i)
          return <li key={i} className={showKey && right ? 'right' : picked ? 'wrong' : ''}>{o}{picked && <span className="text-small"> (chosen)</span>}{showKey && right && <span className="text-small"> (correct)</span>}</li>
        })}
        {!answer?.choice?.length && <li className="text-muted">Not answered</li>}
      </ul>
    )
  }
  const text = question.type === 'coding' ? answer?.code : answer?.text
  if (!text?.trim()) return <p className="text-muted">Not answered</p>
  return question.type === 'coding' ? <pre className="code-view">{text}</pre> : <div className="answer-text">{text}</div>
}
