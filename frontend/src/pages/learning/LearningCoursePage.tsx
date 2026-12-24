// ============================================================
// One online course. Students: join, learn, take exercises.
// Staff: the same view plus lesson editing, learners and exams.
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { toastApiError } from '@/lib/api'
import { useAuth } from '@/contexts/useAuth'
import { when } from '@/lib/time'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import { Bar, Empty, Field, LoadFailed, Loading, Tabs } from '@/components/common/Bits'
import { ArrowLeft, CheckCircle2, Circle, ExternalLink, FileCheck2, FileText, HelpCircle, Link2, Pencil, PlayCircle, Plus, Send, Trash2, Users } from 'lucide-react'
import { NewExam } from '@/pages/exams/StaffExams'
import CourseForm from './CourseForm'
import LessonForm from './LessonForm'
import type { Enrollment, LearningCourse, Lesson } from './types'

const ICON = { text: FileText, video: PlayCircle, link: Link2, quiz: HelpCircle }
type Tab = 'course' | 'learners' | 'exams'

export default function LearningCoursePage() {
  const { id } = useParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const [course, setCourse] = useState<LearningCourse | null>(null)
  const [failed, setFailed] = useState(false)
  const [current, setCurrent] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('course')
  const [editing, setEditing] = useState(false)
  const [lessonForm, setLessonForm] = useState<Lesson | 'new' | null>(null)
  const [newExam, setNewExam] = useState(false)

  const load = useCallback(async () => {
    try {
      const { data } = await api.get(`/learning/courses/${id}`)
      setCourse(data); setFailed(false)
      setCurrent(c => (data.lessons.some((l: Lesson) => l.id === c) ? c : (data.lessons.find((l: Lesson) => !l.done) || data.lessons[0])?.id ?? null))
    } catch { setFailed(true) }
  }, [id])
  useEffect(() => { void load() }, [load])

  const modules = useMemo(() => {
    const out = new Map<string, Lesson[]>()
    course?.lessons?.forEach(l => out.set(l.module, [...(out.get(l.module) || []), l]))
    return [...out]
  }, [course])

  if (failed && !course) return <LoadFailed what="this course" onRetry={load} />
  if (!course) return <Loading />
  const lessons = course.lessons || [], manage = course.can_manage, e = course.enrollment
  const lesson = lessons.find(l => l.id === current)
  const canRead = manage || !!e

  const act = async (work: () => Promise<unknown>, fail: string, ok?: string) => {
    try { await work(); if (ok) toast.success(ok); await load(); return true } catch (err) { toastApiError(err, fail); return false }
  }
  const remove = async () => {
    if (!confirm(`Delete “${course.title}” with its lessons, progress and exams? This cannot be undone.`)) return
    try { await api.delete(`/learning/courses/${course.id}`); navigate('/learning') } catch (err) { toastApiError(err, 'Could not delete the course') }
  }
  const finished = async (enrollment: Enrollment) => {
    if (enrollment.completed_at && !e?.completed_at) toast.success('You completed the course!')
    await load()
  }
  const next = lesson && lessons[lessons.indexOf(lesson) + 1]

  return (
    <div>
      <button className="btn btn-ghost btn-sm" onClick={() => navigate('/learning')}><ArrowLeft size={16} /> Online courses</button>
      <div className="learn-hero banner-art" style={{ backgroundColor: course.banner_color }}>
        <h1>{course.title}</h1>
        <span>{[course.kind === 'external' ? course.provider || 'Outside course' : `${lessons.length} ${lessons.length === 1 ? 'lesson' : 'lessons'}`, course.level, course.estimated_hours && `${course.estimated_hours} hours`, course.category].filter(Boolean).join(' · ')}</span>
      </div>
      {manage && (
        <div className="row-badges" style={{ marginBottom: 14 }}>
          <span className={`badge ${course.status === 'published' ? 'badge-green' : 'badge-yellow'}`}>{course.status === 'published' ? 'Published' : 'Draft, only you see it'}</span>
          <button className="btn btn-primary btn-sm" onClick={() => act(() => api.post(`/learning/courses/${course.id}/publish`, { published: course.status !== 'published' }), 'Could not change that')}><Send size={14} /> {course.status === 'published' ? 'Unpublish' : 'Publish'}</button>
          <button className="btn btn-secondary btn-sm" onClick={() => setEditing(true)}><Pencil size={14} /> Edit details</button>
          <button className="btn btn-ghost btn-sm" onClick={remove}><Trash2 size={14} /> Delete</button>
        </div>
      )}
      {manage && <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'course', label: 'Course' }, { id: 'learners', label: 'Learners' }, { id: 'exams', label: 'Exams' }]} />}

      {tab === 'learners' ? <Learners course={course} /> : tab === 'exams' ? (
        <>
          <button className="btn btn-primary" style={{ marginBottom: 14 }} onClick={() => setNewExam(true)}><Plus size={18} /> New exam</button>
          {!course.exams?.length ? <Empty icon={FileCheck2} title="No exam for this course yet" /> : <div className="card list-card">{course.exams.map(x => <button key={x.id} className="list-row list-button" onClick={() => navigate(`/exams/${x.id}`)}><strong>{x.title}</strong><span className="text-muted text-small">{when(x.starts_at)} · {x.status}</span></button>)}</div>}
        </>
      ) : <>
        {course.summary && <p style={{ whiteSpace: 'pre-wrap', maxWidth: 800, margin: '0 0 16px' }}>{course.summary}</p>}
        {user?.role === 'student' && !e && <button className="btn btn-primary" style={{ marginBottom: 16 }} onClick={() => act(() => api.post(`/learning/courses/${course.id}/join`), 'Could not join', 'You joined the course')}>Join course</button>}
        {e && course.kind === 'internal' && <div className="card" style={{ padding: 16, marginBottom: 16 }}><div className="flex-between"><strong>{e.completed_at ? 'Course completed' : 'Your progress'}</strong><span>{e.progress_percent}%</span></div><Bar percent={e.progress_percent} tone={e.completed_at ? 'var(--color-secondary)' : undefined} /></div>}
        {!manage && e && !!course.exams?.length && (
          <div className="card notice-strip" style={{ marginBottom: 16 }}><FileCheck2 size={26} color="var(--color-primary)" /><div><strong>{course.exams.map(x => x.title).join(', ')}</strong><div className="text-muted">Opens {when(course.exams[0].starts_at)}</div></div><button className="btn btn-secondary" onClick={() => navigate('/exams')}>Go to exams</button></div>
        )}

        {course.kind === 'external' ? <Outside course={course} onChange={load} /> : (
          <div className="learn-layout">
            <nav className="card learn-outline" aria-label="Lessons">
              {modules.map(([name, items]) => (
                <div key={name}>
                  <div className="learn-module">{name}</div>
                  {items.map(l => {
                    const Icon = ICON[l.kind]
                    return <button key={l.id} disabled={!canRead} aria-current={l.id === current} className={l.id === current && canRead ? 'on' : ''} onClick={() => setCurrent(l.id)}>
                      {e ? (l.done ? <CheckCircle2 size={16} color="var(--color-secondary)" aria-label="Done" /> : <Circle size={16} color="var(--color-text-3)" />) : <Icon size={16} />}
                      <span>{l.title}</span>{l.duration_minutes && <small className="text-muted">{l.duration_minutes} min</small>}
                    </button>
                  })}
                </div>
              ))}
              {!lessons.length && <p className="text-muted" style={{ padding: 14 }}>No lessons yet.</p>}
              {manage && <button className="learn-add" onClick={() => setLessonForm('new')}><Plus size={16} /> Add lesson</button>}
            </nav>
            {canRead && lesson && (
              <section className="card learn-lesson" key={lesson.id}>
                <div className="flex-between gap-12"><h2>{lesson.title}</h2>{manage && <span className="row-badges">
                  <button className="btn btn-icon btn-ghost" aria-label="Edit lesson" onClick={() => setLessonForm(lesson)}><Pencil size={16} /></button>
                  <button className="btn btn-icon btn-ghost" aria-label="Delete lesson" onClick={() => { if (confirm(`Delete the lesson “${lesson.title}”?`)) void act(() => api.delete(`/learning/courses/${course.id}/lessons/${lesson.id}`), 'Could not delete') }}><Trash2 size={16} /></button></span>}</div>
                <LessonBody courseId={course.id} lesson={lesson} student={!!e} onDone={finished} />
                {next && (lesson.done || manage) && <button className="btn btn-secondary" style={{ alignSelf: 'end' }} onClick={() => setCurrent(next.id)}>Next: {next.title}</button>}
              </section>
            )}
          </div>
        )}
      </>}

      {editing && <CourseForm course={course} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void load() }} />}
      {lessonForm && <LessonForm courseId={course.id} lesson={lessonForm === 'new' ? undefined : lessonForm} lessons={lessons} onClose={() => setLessonForm(null)} onSaved={lid => { setLessonForm(null); setCurrent(lid); void load() }} />}
      {newExam && <NewExam learningCourseId={course.id} onClose={() => setNewExam(false)} onCreated={x => navigate(`/exams/${x}`)} />}
    </div>
  )
}

/** Address to embed for the usual video sites; null when it can only be linked. */
function embed(url: string): { frame?: string; file?: string } {
  try {
    const u = new URL(url), host = u.hostname.replace(/^(www|m)\./, '')
    if (host === 'youtu.be') return { frame: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(u.pathname.slice(1))}` }
    if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      const v = u.searchParams.get('v') || u.pathname.match(/^\/(?:embed|shorts|live)\/([\w-]+)/)?.[1]
      const list = u.searchParams.get('list')
      if (v) return { frame: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(v)}` }
      if (list) return { frame: `https://www.youtube-nocookie.com/embed/videoseries?list=${encodeURIComponent(list)}` }
    }
    if (host === 'vimeo.com') { const v = u.pathname.match(/^\/(\d+)/)?.[1]; if (v) return { frame: `https://player.vimeo.com/video/${v}` } }
    if (/\.(mp4|webm|ogg)$/i.test(u.pathname)) return { file: url }
  } catch { /* not a link */ }
  return {}
}

function LessonBody({ courseId, lesson, student, onDone }: { courseId: string; lesson: Lesson; student: boolean; onDone: (e: Enrollment) => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const video = lesson.kind === 'video' && lesson.url ? embed(lesson.url) : {}
  const complete = async () => {
    setBusy(true)
    try { await onDone((await api.post(`/learning/courses/${courseId}/lessons/${lesson.id}/complete`)).data) } catch (err) { toastApiError(err, 'Could not save your progress') }
    setBusy(false)
  }
  return (
    <>
      {video.frame && <div className="video-frame"><iframe src={video.frame} title={lesson.title} allow="fullscreen; encrypted-media; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin" /></div>}
      {video.file && <video className="video-file" src={video.file} controls preload="metadata" />}
      {lesson.url && !video.file && <a className="btn btn-secondary" style={{ alignSelf: 'start' }} href={lesson.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> {video.frame ? 'Open in a new tab' : 'Open the lesson'}</a>}
      {lesson.content && <MarkdownRenderer content={lesson.content} />}
      {lesson.kind === 'quiz' ? <Exercise courseId={courseId} lesson={lesson} student={student} onDone={onDone} />
        : student && (lesson.done ? <div className="step-done"><CheckCircle2 size={18} /> Completed</div> : <button className="btn btn-primary" style={{ alignSelf: 'start' }} disabled={busy} onClick={complete}><CheckCircle2 size={16} /> Mark as completed</button>)}
    </>
  )
}

interface QuizResult { score: number; passed: boolean; pass_percent: number; results: { right: boolean; correct?: number; explanation?: string | null }[]; enrollment: Enrollment }

function Exercise({ courseId, lesson, student, onDone }: { courseId: string; lesson: Lesson; student: boolean; onDone: (e: Enrollment) => Promise<void> }) {
  const [picked, setPicked] = useState<(number | null)[]>(() => lesson.quiz.map(() => null))
  const [result, setResult] = useState<QuizResult | null>(null)
  const [busy, setBusy] = useState(false)
  const check = async () => {
    setBusy(true)
    try {
      const { data } = await api.post(`/learning/courses/${courseId}/lessons/${lesson.id}/quiz`, { answers: picked })
      setResult(data); await onDone(data.enrollment)
    } catch (err) { toastApiError(err, 'Could not check your answers') }
    setBusy(false)
  }
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <span className="text-muted">You need {lesson.pass_percent}% to pass.{lesson.score !== null && ` Your best: ${lesson.score}%.`}{lesson.done && ' Passed.'}</span>
      {lesson.quiz.map((q, i) => {
        const r = result?.results[i], key = student ? r?.correct : q.correct
        return (
          <fieldset key={i} className="quiz-q">
            <legend>{i + 1}. {q.prompt}</legend>
            {q.options.map((o, n) => (
              <label key={n} className={`exam-option ${picked[i] === n ? 'on' : ''} ${key === n ? 'right' : ''} ${r && !r.right && picked[i] === n ? 'wrong' : ''}`}>
                <input type="radio" name={`${lesson.id}-${i}`} disabled={!student || !!result} checked={picked[i] === n} onChange={() => setPicked(picked.map((p, x) => (x === i ? n : p)))} /><span>{o}</span>
              </label>
            ))}
            {(student ? r?.explanation : q.explanation) && <p className="feedback">{student ? r!.explanation : q.explanation}</p>}
          </fieldset>
        )
      })}
      {student && (result
        ? <div className="row-badges"><strong style={{ color: result.passed ? 'var(--color-secondary)' : 'var(--color-danger)' }}>{result.score}%: {result.passed ? 'passed' : `not passed yet, ${result.results.filter(r => !r.right).length} wrong`}</strong><button className="btn btn-secondary" onClick={() => { setResult(null); setPicked(lesson.quiz.map(() => null)) }}>Try again</button></div>
        : <button className="btn btn-primary" style={{ justifySelf: 'start' }} disabled={busy || picked.includes(null)} onClick={check}>Check answers</button>)}
    </div>
  )
}

/** A course on another site: those sites do not share progress, so the student reports it. */
function Outside({ course, onChange }: { course: LearningCourse; onChange: () => Promise<void> }) {
  const e = course.enrollment
  const [percent, setPercent] = useState(e?.progress_percent ?? 0)
  const [link, setLink] = useState(e?.certificate_url || '')
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await api.post(`/learning/courses/${course.id}/external-progress`, { progress_percent: percent, certificate_url: link || null }); toast.success(percent === 100 ? 'Sent to your teacher for review' : 'Progress saved'); await onChange() } catch (err) { toastApiError(err, 'Could not save your progress') }
    setBusy(false)
  }
  return (
    <div className="card" style={{ padding: 22, maxWidth: 640, display: 'grid', gap: 16 }}>
      <a className="btn btn-primary" style={{ justifySelf: 'start' }} href={course.external_url!} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} /> Open on {course.provider || new URL(course.external_url!).hostname}</a>
      {e?.review_status === 'approved' ? <div className="step-done"><CheckCircle2 size={18} /> Completed and confirmed by your teacher</div> : e && <>
        <p className="text-muted" style={{ margin: 0 }}>This course runs on another site, so update your progress here. At 100%, add your certificate and your teacher confirms it.</p>
        {e.review_status === 'pending' && <span className="badge badge-yellow" style={{ justifySelf: 'start' }}>Waiting for your teacher's review</span>}
        {e.review_status === 'rejected' && <p className="error-text">Your certificate was not accepted{e.review_note && `: ${e.review_note}`}. Fix the link and send it again.</p>}
        <Field label={`Progress: ${percent}%`}><input type="range" min={0} max={100} step={5} value={percent} onChange={x => setPercent(Number(x.target.value))} /></Field>
        <Field label="Certificate link"><input className="input" type="url" placeholder="https://coursera.org/verify/…" value={link} onChange={x => setLink(x.target.value)} /></Field>
        <button className="btn btn-secondary" style={{ justifySelf: 'start' }} disabled={busy} onClick={save}>{percent === 100 ? 'Send for review' : 'Save progress'}</button>
      </>}
    </div>
  )
}

interface Learner extends Enrollment { id: string; student_id: string; enrolled_at: string; student: { full_name: string; email: string } | null }

function Learners({ course }: { course: LearningCourse }) {
  const [rows, setRows] = useState<Learner[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => { api.get(`/learning/courses/${course.id}/learners`).then(r => { setRows(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [course.id])
  useEffect(load, [load])
  const review = async (r: Learner, approve: boolean) => {
    const note = approve ? null : prompt('Why is it not accepted? The student sees this.', '')
    if (!approve && note === null) return
    try { await api.post(`/learning/courses/${course.id}/learners/${r.student_id}/review`, { approve, note: note || null }); load() } catch (err) { toastApiError(err, 'Could not save') }
  }
  if (failed) return <LoadFailed what="learners" onRetry={load} />
  if (!rows) return <Loading />
  if (!rows.length) return <Empty icon={Users} title="No one has joined yet" />
  return (
    <div className="card table-wrap"><table className="data-table">
      <thead><tr><th>Student</th><th>Progress</th><th>Last active</th><th>Status</th></tr></thead>
      <tbody>{rows.map(r => (
        <tr key={r.id}>
          <td>{r.student?.full_name || 'Student'}<br /><span className="text-muted text-small">{r.student?.email}</span></td>
          <td style={{ minWidth: 140 }}><Bar percent={r.progress_percent} /><span className="text-small">{r.progress_percent}%</span></td>
          <td className="text-muted">{when(r.last_activity_at)}</td>
          <td>{r.review_status === 'pending'
            ? <span className="row-badges"><a href={r.certificate_url!} target="_blank" rel="noopener noreferrer">Certificate</a><button className="btn btn-primary btn-sm" onClick={() => review(r, true)}>Accept</button><button className="btn btn-ghost btn-sm" onClick={() => review(r, false)}>Reject</button></span>
            : r.completed_at ? <span className="badge badge-green">Completed</span> : r.review_status === 'rejected' ? <span className="badge badge-red">Certificate rejected</span> : <span className="badge badge-gray">Learning</span>}</td>
        </tr>))}</tbody>
    </table></div>
  )
}
