import { useEffect, useState } from 'react'
import api, { cachedGet, toastApiError } from '@/lib/api'
import type { Course } from '@/lib/types'
import { useAuth } from '@/contexts/useAuth'
import Modal from '@/components/common/Modal'
import { Field } from '@/components/common/Bits'
import type { LearningCourse } from './types'

const COLORS = ['#4285F4', '#0F9D58', '#AB47BC', '#DB4437', '#F09300', '#00838F']

export default function CourseForm({ course, onClose, onSaved }: { course?: LearningCourse; onClose: () => void; onSaved: (c: LearningCourse) => void }) {
  const { user } = useAuth()
  const [classes, setClasses] = useState<Course[]>([])
  const [busy, setBusy] = useState(false)
  const [f, setF] = useState({
    title: course?.title || '', summary: course?.summary || '', category: course?.category || '', level: course?.level || 'beginner', kind: course?.kind || 'internal',
    provider: course?.provider || '', external_url: course?.external_url || '', course_id: course?.course_id || '',
    estimated_hours: course?.estimated_hours?.toString() || '', banner_color: course?.banner_color || COLORS[0],
  })
  useEffect(() => { cachedGet<Course[]>('/courses/').then(r => setClasses(r.data)).catch(() => {}) }, [])
  const save = async () => {
    setBusy(true)
    const body = { ...f, summary: f.summary || null, category: f.category || null, provider: f.provider || null, external_url: f.kind === 'external' ? f.external_url : null, course_id: f.course_id || null, estimated_hours: f.estimated_hours ? Number(f.estimated_hours) : null }
    try {
      const { data } = course ? await api.put(`/learning/courses/${course.id}`, body) : await api.post('/learning/courses', body)
      onSaved(data)
    } catch (err) { toastApiError(err, 'Could not save the course'); setBusy(false) }
  }
  return (
    <Modal title={course ? 'Edit course' : 'New online course'} onClose={onClose} footer={<button className="btn btn-primary" disabled={busy || !f.title.trim() || (f.kind === 'external' && !f.external_url.trim())} onClick={save}>{course ? 'Save' : 'Create'}</button>}>
      <div className="form-grid">
        {!course && <Field label="Type">
          <select className="input" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as typeof f.kind })}><option value="internal">Build it here, lesson by lesson</option><option value="external">Link to an outside course (Coursera, NPTEL, YouTube…)</option></select>
        </Field>}
        {f.kind === 'external' && <>
          <Field label="Link to the course"><input className="input" type="url" placeholder="https://www.coursera.org/learn/…" value={f.external_url} onChange={e => setF({ ...f, external_url: e.target.value })} /></Field>
          <Field label="Provider"><input className="input" maxLength={80} placeholder="Coursera" value={f.provider} onChange={e => setF({ ...f, provider: e.target.value })} /></Field>
        </>}
        <Field label="Title"><input className="input" maxLength={200} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="What students will learn"><textarea className="input" rows={3} maxLength={5000} value={f.summary} onChange={e => setF({ ...f, summary: e.target.value })} /></Field>
        <Field label="Who can join"><select className="input" value={f.course_id} onChange={e => setF({ ...f, course_id: e.target.value })}><option value="">Every student on the platform</option>{classes.map(c => <option key={c.id} value={c.id}>Only {c.name} ({c.code})</option>)}</select></Field>
        <div className="grid-3">
          <Field label="Level"><select className="input" value={f.level} onChange={e => setF({ ...f, level: e.target.value as typeof f.level })}><option value="beginner">Beginner</option><option value="intermediate">Intermediate</option><option value="advanced">Advanced</option></select></Field>
          <Field label="Topic"><input className="input" maxLength={80} value={f.category} onChange={e => setF({ ...f, category: e.target.value })} /></Field>
          <Field label="Hours"><input className="input" type="number" min={0.5} step={0.5} value={f.estimated_hours} onChange={e => setF({ ...f, estimated_hours: e.target.value })} /></Field>
        </div>
        <div className="swatches" role="radiogroup" aria-label="Colour">{COLORS.map(c => <button key={c} type="button" role="radio" aria-checked={f.banner_color === c} aria-label={c} style={{ background: c }} className={f.banner_color === c ? 'on' : ''} onClick={() => setF({ ...f, banner_color: c })} />)}</div>
        {user?.role === 'teacher' && <small className="text-muted">You can also create an exam for the course once it exists.</small>}
      </div>
    </Modal>
  )
}
