// Live view of an exam: who is in it, warnings, marks.
import { useCallback, useEffect, useState } from 'react'
import api, { toastApiError } from '@/lib/api'
import { clock, hms } from '@/lib/time'
import { LoadFailed, Loading } from '@/components/common/Bits'
import type { AttemptStatus, Exam } from './types'

interface Row {
  student: { id: string; full_name: string; email: string }; exam_code: string | null
  attempt: null | {
    id: string; status: AttemptStatus; violations: number; end_reason: string | null; score: number | null; max_score: number | null
    started_at: string; submitted_at: string | null; last_seen_at: string; deadline_at: string; flags: number; flag_kinds: Record<string, number>; needs_marking: boolean
  }
}

export default function ExamMonitor({ exam, onOpen }: { exam: Exam; onOpen: (attemptId: string) => void }) {
  const [rows, setRows] = useState<Row[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const load = useCallback(() => api.get(`/exams/${exam.id}/monitor`).then(r => { setRows(r.data); setNow(Date.now()); setFailed(false) }).catch(() => setFailed(true)), [exam.id])
  useEffect(() => {
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load() }, 8000)
    return () => clearInterval(t)
  }, [load])
  const end = async (r: Row) => {
    if (!confirm(`End the exam of ${r.student.full_name} now? Their answers so far are handed in.`)) return
    try { await api.post(`/exams/attempts/${r.attempt!.id}/end`); await load() } catch (err) { toastApiError(err, 'Could not end it') }
  }
  if (failed && !rows) return <LoadFailed what="students" onRetry={load} />
  if (!rows) return <Loading />

  const status = (a: Row['attempt']) => {
    if (!a) return <span className="badge badge-gray">Not started</span>
    if (a.status === 'in_progress') {
      const quiet = now - +new Date(a.last_seen_at) > 60_000
      return <><span className={`badge ${quiet ? 'badge-yellow' : 'badge-blue'}`}>{quiet ? 'No contact' : 'Taking it'}</span><br /><span className="text-muted text-small">{quiet ? `last seen ${clock(a.last_seen_at)}` : `${hms((+new Date(a.deadline_at) - now) / 1000)} left`}</span></>
    }
    if (a.status === 'terminated') return <span className="badge badge-red" title={a.end_reason || ''}>Ended early</span>
    return <span className={`badge ${a.needs_marking ? 'badge-yellow' : 'badge-green'}`}>{a.needs_marking ? 'To mark' : 'Marked'}</span>
  }
  return (
    <div className="card table-wrap">
      <table className="data-table">
        <thead><tr><th>Student</th><th>Exam ID</th><th>Status</th><th>Left exam</th><th>Camera and copy warnings</th><th>Score</th><th /></tr></thead>
        <tbody>
          {rows.map(r => {
            const a = r.attempt
            return (
              <tr key={r.student.id}>
                <td>{r.student.full_name}<br /><span className="text-muted text-small">{r.student.email}</span></td>
                <td><code style={{ whiteSpace: 'nowrap' }}>{r.exam_code}</code></td>
                <td>{status(a)}</td>
                <td>{a ? <span className={a.violations > 0 ? 'badge badge-red' : 'text-muted'}>{Math.max(0, a.violations)}</span> : '–'}</td>
                <td className="text-small">{a?.flags ? Object.entries(a.flag_kinds).map(([k, n]) => <div key={k}>{k}{n > 1 && ` ×${n}`}</div>) : <span className="text-muted">{a ? 'None' : '–'}</span>}</td>
                <td>{a && a.status !== 'in_progress' ? `${a.score ?? '–'} / ${a.max_score ?? '–'}` : '–'}</td>
                <td>{a && <span className="row-badges"><button className="btn btn-secondary btn-sm" onClick={() => onOpen(a.id)}>{a.needs_marking ? 'Mark' : 'Open'}</button>{a.status === 'in_progress' && <button className="btn btn-ghost btn-sm" onClick={() => end(r)}>End</button>}</span>}</td>
              </tr>
            )
          })}
          {!rows.length && <tr><td colSpan={7} className="text-muted">No students yet.</td></tr>}
        </tbody>
      </table>
    </div>
  )
}
