import { useState } from 'react'
import api, { toastApiError } from '@/lib/api'
import Modal from '@/components/common/Modal'
import { Field } from '@/components/common/Bits'
import { Plus, Trash2 } from 'lucide-react'
import type { Lesson, QuizQuestion } from './types'

const newQuestion = (): QuizQuestion => ({ prompt: '', options: ['', ''], correct: 0, explanation: '' })

export default function LessonForm({ courseId, lesson, lessons, onClose, onSaved }: { courseId: string; lesson?: Lesson; lessons: Lesson[]; onClose: () => void; onSaved: (id: string) => void }) {
  const last = lessons[lessons.length - 1]
  const [f, setF] = useState({
    module: lesson?.module || last?.module || 'Module 1', title: lesson?.title || '', kind: lesson?.kind || 'text' as Lesson['kind'], content: lesson?.content || '', url: lesson?.url || '',
    quiz: lesson?.quiz.length ? lesson.quiz : [newQuestion()], pass_percent: lesson?.pass_percent ?? 60, duration_minutes: lesson?.duration_minutes?.toString() || '',
    position: lesson?.position ?? (last ? last.position + 1 : 0),
  })
  const [busy, setBusy] = useState(false)
  const setQ = (i: number, p: Partial<QuizQuestion>) => setF({ ...f, quiz: f.quiz.map((q, n) => (n === i ? { ...q, ...p } : q)) })
  const save = async () => {
    setBusy(true)
    const body = { ...f, content: f.content || null, url: f.url || null, duration_minutes: f.duration_minutes ? Number(f.duration_minutes) : null, quiz: f.kind === 'quiz' ? f.quiz.map(q => ({ ...q, explanation: q.explanation || null })) : [] }
    try {
      const { data } = lesson ? await api.put(`/learning/courses/${courseId}/lessons/${lesson.id}`, body) : await api.post(`/learning/courses/${courseId}/lessons`, body)
      onSaved(data.id)
    } catch (err) { toastApiError(err, 'Could not save the lesson'); setBusy(false) }
  }
  return (
    <Modal title={lesson ? 'Edit lesson' : 'Add lesson'} onClose={onClose} width={680} footer={<button className="btn btn-primary" disabled={busy || !f.title.trim() || !f.module.trim()} onClick={save}>Save lesson</button>}>
      <div className="form-grid">
        <Field label="Title"><input className="input" maxLength={200} value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid-2">
          <Field label="Module"><input className="input" list="modules" maxLength={120} value={f.module} onChange={e => setF({ ...f, module: e.target.value })} /><datalist id="modules">{[...new Set(lessons.map(l => l.module))].map(m => <option key={m} value={m} />)}</datalist></Field>
          <Field label="Type"><select className="input" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as Lesson['kind'] })}><option value="text">Reading</option><option value="video">Video</option><option value="link">Link</option><option value="quiz">Exercise</option></select></Field>
          <Field label="Minutes (optional)"><input className="input" type="number" min={1} max={1000} value={f.duration_minutes} onChange={e => setF({ ...f, duration_minutes: e.target.value })} /></Field>
          <Field label="Order"><input className="input" type="number" min={0} value={f.position} onChange={e => setF({ ...f, position: Number(e.target.value) })} /></Field>
        </div>
        {(f.kind === 'video' || f.kind === 'link') && <Field label={f.kind === 'video' ? 'Video link (YouTube, Vimeo or an .mp4 file)' : 'Link'}><input className="input" type="url" value={f.url} onChange={e => setF({ ...f, url: e.target.value })} /></Field>}
        <Field label={f.kind === 'text' ? 'Text (Markdown works)' : 'Notes (optional)'}><textarea className="input" rows={f.kind === 'text' ? 12 : 3} value={f.content} onChange={e => setF({ ...f, content: e.target.value })} /></Field>
        {f.kind === 'quiz' && <>
          <Field label="Score needed to pass (%)"><input className="input" type="number" min={0} max={100} value={f.pass_percent} onChange={e => setF({ ...f, pass_percent: Number(e.target.value) })} /></Field>
          {f.quiz.map((q, i) => (
            <div key={i} className="q-edit" style={{ border: '1px solid var(--color-border)', borderRadius: 12 }}>
              <div className="flex-between"><strong>Question {i + 1}</strong>{f.quiz.length > 1 && <button className="btn btn-icon btn-ghost" aria-label={`Delete question ${i + 1}`} onClick={() => setF({ ...f, quiz: f.quiz.filter((_, n) => n !== i) })}><Trash2 size={16} /></button>}</div>
              <textarea className="input" rows={2} aria-label={`Question ${i + 1}`} value={q.prompt} onChange={e => setQ(i, { prompt: e.target.value })} />
              {q.options.map((o, n) => (
                <div key={n} className="q-option">
                  <input type="radio" name={`ex${i}`} checked={q.correct === n} onChange={() => setQ(i, { correct: n })} aria-label={`Option ${n + 1} is correct`} />
                  <input className="input" placeholder={`Option ${n + 1}`} aria-label={`Option ${n + 1}`} value={o} onChange={e => setQ(i, { options: q.options.map((x, k) => (k === n ? e.target.value : x)) })} />
                  {q.options.length > 2 && <button className="btn btn-icon btn-ghost" aria-label={`Remove option ${n + 1}`} onClick={() => setQ(i, { options: q.options.filter((_, k) => k !== n), correct: q.correct! > n ? q.correct! - 1 : q.correct === n ? 0 : q.correct })}><Trash2 size={14} /></button>}
                </div>
              ))}
              {q.options.length < 8 && <button className="btn btn-ghost btn-sm" onClick={() => setQ(i, { options: [...q.options, ''] })}><Plus size={14} /> Option</button>}
              <input className="input" placeholder="Explanation shown after passing (optional)" value={q.explanation || ''} onChange={e => setQ(i, { explanation: e.target.value })} />
            </div>
          ))}
          <button className="btn btn-secondary btn-sm" onClick={() => setF({ ...f, quiz: [...f.quiz, newQuestion()] })}><Plus size={14} /> Question</button>
        </>}
      </div>
    </Modal>
  )
}
