// Exams (teacher / admin): list and create.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api, { cachedGet, toastApiError } from '@/lib/api'
import type { Course } from '@/lib/types'
import { toLocalInput, when } from '@/lib/time'
import Modal from '@/components/common/Modal'
import { Empty, Field, LoadFailed, Loading } from '@/components/common/Bits'
import { FileCheck2, Plus } from 'lucide-react'
import type { Exam } from './types'

export default function StaffExams() {
  const navigate = useNavigate()
  const [exams, setExams] = useState<Exam[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)
  const load = useCallback(() => { api.get('/exams/').then(r => { setExams(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [])
  useEffect(load, [load])
  return (
    <div>
      <div className="page-header"><h1 className="page-title">Exams</h1><button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={18} /> New exam</button></div>
      {failed && !exams ? <LoadFailed what="exams" onRetry={load} /> : !exams ? <Loading /> : !exams.length
        ? <Empty icon={FileCheck2} title="No exams yet">Create one, add questions, then publish it to the class.</Empty>
        : <div className="card list-card">
          {exams.map(e => {
            const state = e.status === 'draft' ? ['Draft', 'badge-gray'] : new Date(e.ends_at) < new Date() ? ['Closed', 'badge-gray'] : new Date(e.starts_at) <= new Date() ? ['Open now', 'badge-blue'] : ['Published', 'badge-green']
            return (
              <button key={e.id} className="list-row list-button" onClick={() => navigate(`/exams/${e.id}`)}>
                <span><strong>{e.title}</strong> <span className="text-muted">· {e.course_name}</span><br /><span className="text-muted text-small">{when(e.starts_at)} · {e.duration_minutes} min · {e.question_count} questions · {e.total_marks} marks</span></span>
                <span className="row-badges">
                  {!!e.in_progress && <span className="badge badge-blue">{e.in_progress} taking it</span>}
                  {!!e.to_mark && <span className="badge badge-yellow">{e.to_mark} to mark</span>}
                  {e.results_released && <span className="badge badge-green">Results out</span>}
                  <span className={`badge ${state[1]}`}>{state[0]}</span>
                </span>
              </button>
            )
          })}
        </div>}
      {creating && <NewExam onClose={() => setCreating(false)} onCreated={id => navigate(`/exams/${id}`)} />}
    </div>
  )
}

export function NewExam({ onClose, onCreated, learningCourseId }: { onClose: () => void; onCreated: (id: string) => void; learningCourseId?: string }) {
  const [places, setPlaces] = useState<{ value: string; label: string }[]>([])
  const [target, setTarget] = useState(learningCourseId ? `online:${learningCourseId}` : '')
  const [title, setTitle] = useState('')
  const [start, setStart] = useState(() => { const d = new Date(Date.now() + 86_400_000); d.setMinutes(0); return toLocalInput(d) })
  const [end, setEnd] = useState(() => { const d = new Date(Date.now() + 86_400_000 + 3 * 3_600_000); d.setMinutes(0); return toLocalInput(d) })
  const [minutes, setMinutes] = useState(60)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (learningCourseId) return
    Promise.all([cachedGet<Course[]>('/courses/'), api.get('/learning/courses')]).then(([a, b]) => {
      const list = [...a.data.map(c => ({ value: `class:${c.id}`, label: `${c.name} (${c.code})` })), ...b.data.filter((c: any) => c.can_manage).map((c: any) => ({ value: `online:${c.id}`, label: `${c.title} (online course)` }))]
      setPlaces(list); setTarget(t => t || list[0]?.value || '')
    }).catch(err => toastApiError(err, 'Could not load courses'))
  }, [learningCourseId])
  const create = async () => {
    setBusy(true)
    const [kind, id] = target.split(':')
    try {
      const { data } = await api.post('/exams/', {
        [kind === 'class' ? 'course_id' : 'learning_course_id']: id, title: title.trim(), duration_minutes: minutes,
        starts_at: new Date(start).toISOString(), ends_at: new Date(end).toISOString(),
      })
      onCreated(data.id)
    } catch (err) { toastApiError(err, 'Could not create the exam'); setBusy(false) }
  }
  return (
    <Modal title="New exam" onClose={onClose} footer={<button className="btn btn-primary" disabled={busy || !title.trim() || !target || !start || !end} onClick={create}>Create and add questions</button>}>
      <div className="form-grid">
        <Field label="Title"><input className="input" autoFocus maxLength={200} value={title} onChange={e => setTitle(e.target.value)} placeholder="Mid-semester exam" /></Field>
        {!learningCourseId && <Field label="For"><select className="input" value={target} onChange={e => setTarget(e.target.value)}>{places.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}</select></Field>}
        <div className="grid-2">
          <Field label="Opens"><input className="input" type="datetime-local" value={start} onChange={e => setStart(e.target.value)} /></Field>
          <Field label="Closes"><input className="input" type="datetime-local" value={end} onChange={e => setEnd(e.target.value)} /></Field>
        </div>
        <Field label="Minutes each student gets"><input className="input" type="number" min={1} max={600} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></Field>
      </div>
    </Modal>
  )
}
