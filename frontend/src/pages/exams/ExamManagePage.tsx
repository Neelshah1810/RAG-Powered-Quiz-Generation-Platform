// One exam for staff: questions, rules, live view and marking.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { toastApiError } from '@/lib/api'
import { toLocalInput, when } from '@/lib/time'
import { Check, Field, LoadFailed, Loading, Tabs } from '@/components/common/Bits'
import { ArrowLeft, Send, Trash2 } from 'lucide-react'
import QuestionsEditor from './QuestionsEditor'
import ExamMonitor from './ExamMonitor'
import AttemptReview from './AttemptReview'
import type { Exam, ExamSettings } from './types'

type Tab = 'questions' | 'rules' | 'students'

export default function ExamManagePage() {
  const { examId } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [exam, setExam] = useState<Exam | null>(null)
  const [failed, setFailed] = useState(false)
  const [tab, setTab] = useState<Tab | null>(null)
  const attempt = params.get('attempt')

  const load = useCallback(() => {
    api.get(`/exams/${examId}`).then(r => { setExam(r.data); setFailed(false); setTab(t => t || (r.data.status === 'published' ? 'students' : 'questions')) }).catch(() => setFailed(true))
  }, [examId])
  useEffect(load, [load])

  if (failed && !exam) return <LoadFailed what="this exam" onRetry={load} />
  if (!exam || !tab) return <Loading />
  if (attempt) return <AttemptReview id={attempt} onBack={() => setParams({})} />

  const act = async (path: string, body?: object, ok?: string) => {
    try { await api.post(`/exams/${exam.id}/${path}`, body); if (ok) toast.success(ok); load() } catch (err) { toastApiError(err, 'Could not do that') }
  }
  const remove = async () => {
    if (!confirm(`Delete “${exam.title}” with all its questions, answers and results? This cannot be undone.`)) return
    try { await api.delete(`/exams/${exam.id}`); navigate('/exams') } catch (err) { toastApiError(err, 'Could not delete the exam') }
  }
  return (
    <div>
      <div className="page-header">
        <div>
          <button className="btn btn-ghost btn-sm" onClick={() => navigate('/exams')}><ArrowLeft size={16} /> Exams</button>
          <h1 className="page-title">{exam.title}</h1>
          <span className="text-muted">{exam.course_name} · {when(exam.starts_at)} to {when(exam.ends_at)}</span>
        </div>
        <div className="row-badges">
          <span className={`badge ${exam.status === 'published' ? 'badge-green' : 'badge-gray'}`}>{exam.status === 'published' ? 'Published' : 'Draft'}</span>
          {exam.status === 'draft'
            ? <button className="btn btn-primary" onClick={() => { if (confirm('Publish this exam? Students of the course are told about it and get their exam ID.')) void act('publish', undefined, 'Exam published') }}><Send size={16} /> Publish</button>
            : <>
              <button className="btn btn-ghost" onClick={() => act('unpublish')}>Unpublish</button>
              <button className={exam.results_released ? 'btn btn-secondary' : 'btn btn-primary'} onClick={() => act('release', { released: !exam.results_released }, exam.results_released ? 'Results hidden' : 'Results released')}>{exam.results_released ? 'Hide results' : 'Release results'}</button>
            </>}
          <button className="btn btn-icon btn-ghost" aria-label="Delete exam" onClick={remove}><Trash2 size={18} /></button>
        </div>
      </div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'questions', label: 'Questions' }, { id: 'rules', label: 'Schedule and rules' }, { id: 'students', label: 'Students' }]} />
      {/* Kept mounted so unsaved questions survive a look at another tab. */}
      <div hidden={tab !== 'questions'}><QuestionsEditor exam={exam} onSaved={questions => setExam({ ...exam, questions })} /></div>
      {tab === 'rules' && <Rules exam={exam} onSaved={load} />}
      {tab === 'students' && (exam.status === 'published' ? <ExamMonitor exam={exam} onOpen={id => setParams({ attempt: id })} /> : <p className="text-muted">Publish the exam to see its students here.</p>)}
    </div>
  )
}

function Rules({ exam, onSaved }: { exam: Exam; onSaved: () => void }) {
  const [f, setF] = useState({ ...exam, instructions: exam.instructions || '', starts_at: toLocalInput(exam.starts_at), ends_at: toLocalInput(exam.ends_at) })
  const [busy, setBusy] = useState(false)
  const rule = (patch: Partial<ExamSettings>) => setF(x => ({ ...x, settings: { ...x.settings, ...patch } }))
  const s = f.settings
  const save = async () => {
    setBusy(true)
    try {
      await api.put(`/exams/${exam.id}`, {
        title: f.title, instructions: f.instructions || null, duration_minutes: f.duration_minutes, pass_percent: f.pass_percent, settings: s,
        starts_at: new Date(f.starts_at).toISOString(), ends_at: new Date(f.ends_at).toISOString(),
      })
      toast.success('Saved'); onSaved()
    } catch (err) { toastApiError(err, 'Could not save') }
    setBusy(false)
  }
  return (
    <div className="card" style={{ padding: 24 }}>
      <div className="form-grid" style={{ maxWidth: 720 }}>
        <Field label="Title"><input className="input" maxLength={200} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
        <Field label="Instructions for students"><textarea className="input" rows={4} maxLength={5000} value={f.instructions} onChange={e => setF({ ...f, instructions: e.target.value })} /></Field>
        <div className="grid-2">
          <Field label="Opens"><input className="input" type="datetime-local" value={f.starts_at} onChange={e => setF({ ...f, starts_at: e.target.value })} /></Field>
          <Field label="Closes"><input className="input" type="datetime-local" value={f.ends_at} onChange={e => setF({ ...f, ends_at: e.target.value })} /></Field>
          <Field label="Minutes each student gets" hint="Changing this does not affect someone already in the exam."><input className="input" type="number" min={1} max={600} value={f.duration_minutes} onChange={e => setF({ ...f, duration_minutes: Number(e.target.value) })} /></Field>
          <Field label="Pass mark (%)"><input className="input" type="number" min={0} max={100} value={f.pass_percent} onChange={e => setF({ ...f, pass_percent: Number(e.target.value) })} /></Field>
        </div>
        <h3>Security</h3>
        <Check label="Full screen" hint="Leaving it counts as leaving the exam. Phones that cannot do full screen cannot take it." checked={s.require_fullscreen} onChange={v => rule({ require_fullscreen: v })} />
        <Field label="How many times may a student leave before the exam ends?" hint="Switching tab or window, leaving full screen, reloading, or turning the camera off.">
          <select className="input" value={s.max_violations} onChange={e => rule({ max_violations: Number(e.target.value) })}>
            <option value={1}>Never: the first time ends it</option><option value={2}>Once: warning, then the second time ends it</option>
            {[3, 4, 5, 10].map(n => <option key={n} value={n}>{n - 1} warnings, then it ends</option>)}
          </select>
        </Field>
        <Check label="Face ID at the start" hint="The student must match their registered face, and is checked again every minute while the camera is on." checked={s.require_face} onChange={v => rule({ require_face: v })} />
        <Check label="Camera monitoring" hint="Watches for no face, several people and looking away (head and eyes)." checked={s.require_camera} onChange={v => rule({ require_camera: v })} />
        <Check label="Look for phones and books" checked={s.detect_objects} disabled={!s.require_camera} onChange={v => rule({ detect_objects: v })} />
        <Field label="End the exam after this many camera warnings (0 = never)" hint="The camera can be wrong. At 0 the warnings are only shown to you, with a picture.">
          <input className="input" type="number" min={0} max={100} value={s.max_flags} onChange={e => rule({ max_flags: Number(e.target.value) })} />
        </Field>
        <Check label="Block copying and pasting" checked={s.block_copy_paste} onChange={v => rule({ block_copy_paste: v })} />
        <Check label="Different question order for each student" checked={s.shuffle_questions} onChange={v => rule({ shuffle_questions: v })} />
        <Check label="Different option order for each student" checked={s.shuffle_options} onChange={v => rule({ shuffle_options: v })} />
        <h3>Results</h3>
        <Check label="Show the score straight away" hint="Only when every answer can be marked automatically. Otherwise you release results yourself." checked={s.auto_release} onChange={v => rule({ auto_release: v })} />
        {exam.learning_course_id && <Check label="Only after finishing all lessons" checked={s.require_completion} onChange={v => rule({ require_completion: v })} />}
        <div><button className="btn btn-primary" disabled={busy || !f.title.trim() || !f.starts_at || !f.ends_at} onClick={save}>Save</button></div>
      </div>
    </div>
  )
}
