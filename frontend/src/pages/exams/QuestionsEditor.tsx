import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import api, { toastApiError } from '@/lib/api'
import { when } from '@/lib/time'
import Modal from '@/components/common/Modal'
import { Check, Field } from '@/components/common/Bits'
import { ArrowDown, ArrowUp, FileInput, Plus, Trash2, X } from 'lucide-react'
import { CodeArea } from './CodeEditor'
import type { Exam, Question, QuestionType } from './types'
import { TYPE_LABEL } from './types'

type Draft = Question & { key: number }
let nextKey = 1
const draft = (q: Question): Draft => ({ ...q, key: nextKey++ })
const isChoice = (t: QuestionType) => t === 'mcq' || t === 'multi' || t === 'true_false'

function blank(type: QuestionType): Draft {
  return draft({
    type, prompt: '', options: type === 'true_false' ? ['True', 'False'] : isChoice(type) ? ['', '', '', ''] : [], correct: [], model_answer: null,
    marks: type === 'long' || type === 'coding' ? 5 : 1, negative_marks: 0,
    config: type === 'coding' ? { language: 'python', starter_code: '', tests: [{ input: '', expected: '', hidden: false }] } : {},
  })
}

/** What is wrong with a question, in the order a teacher would fix it. */
function fault(q: Question): string | null {
  if (!q.prompt.trim()) return 'has no text'
  if (!(q.marks > 0)) return 'needs marks above 0'
  if (isChoice(q.type)) {
    const filled = q.options.filter(o => o.trim())
    if (filled.length < 2) return 'needs at least two options'
    if (!q.correct.some(c => q.options[c]?.trim())) return 'has no correct answer marked'
  }
  if (q.type === 'coding' && !q.config.tests?.length) return 'needs a test'
  return null
}

function payload(q: Question) {
  // Empty option boxes are dropped, so the key has to follow the rest.
  const kept = q.options.map((o, i) => ({ o, i })).filter(x => x.o.trim())
  return {
    type: q.type, prompt: q.prompt, options: kept.map(x => x.o), correct: kept.map((x, n) => (q.correct.includes(x.i) ? n : -1)).filter(n => n >= 0),
    model_answer: q.model_answer, marks: q.marks, negative_marks: q.negative_marks, ...q.config,
  }
}

export default function QuestionsEditor({ exam, onSaved }: { exam: Exam; onSaved: (q: Question[]) => void }) {
  const [list, setList] = useState<Draft[]>(() => exam.questions.map(draft))
  const [changed, setChanged] = useState(false)
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!changed) return
    const warn = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [changed])

  const set = (next: Draft[]) => { setList(next); setChanged(true) }
  const patch = (key: number, p: Partial<Question>) => set(list.map(q => (q.key === key ? { ...q, ...p } : q)))
  const move = (i: number, by: number) => { const n = [...list]; [n[i], n[i + by]] = [n[i + by], n[i]]; set(n) }
  const add = (type: QuestionType) => { set([...list, blank(type)]); setTimeout(() => bottom.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }), 50) }

  const save = async () => {
    const bad = list.findIndex(q => fault(q))
    if (bad >= 0) { toast.error(`Question ${bad + 1} ${fault(list[bad])}.`); return }
    setBusy(true)
    try {
      const { data } = await api.put(`/exams/${exam.id}/questions`, { questions: list.map(payload) })
      setList(data.map(draft)); setChanged(false); onSaved(data); toast.success('Questions saved')
    } catch (err) { toastApiError(err, 'Could not save the questions') }
    setBusy(false)
  }

  return (
    <div>
      <div className="sticky-bar card">
        <span>{list.length} questions · {list.reduce((s, q) => s + (q.marks || 0), 0)} marks{changed && <span className="badge badge-yellow" style={{ marginLeft: 8 }}>Not saved</span>}</span>
        <div className="row-badges">
          {exam.course_id && <button className="btn btn-secondary btn-sm" onClick={() => setImporting(true)}><FileInput size={16} /> From Paper Style</button>}
          <button className="btn btn-primary btn-sm" disabled={busy || !changed} onClick={save}>{busy ? 'Saving…' : 'Save questions'}</button>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 14 }}>
        {list.map((q, i) => (
          <div key={q.key} className="card q-edit">
            <div className="flex-between gap-12">
              <strong>{i + 1}. {TYPE_LABEL[q.type]}</strong>
              <div className="row-badges">
                <label className="q-marks">Marks <input className="input" type="number" min={0.5} step={0.5} value={q.marks} onChange={e => patch(q.key, { marks: Number(e.target.value) })} /></label>
                {isChoice(q.type) && <label className="q-marks">Minus if wrong <input className="input" type="number" min={0} step={0.25} value={q.negative_marks} onChange={e => patch(q.key, { negative_marks: Number(e.target.value) })} /></label>}
                <button className="btn btn-icon btn-ghost" aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp size={16} /></button>
                <button className="btn btn-icon btn-ghost" aria-label="Move down" disabled={i === list.length - 1} onClick={() => move(i, 1)}><ArrowDown size={16} /></button>
                <button className="btn btn-icon btn-ghost" aria-label="Delete question" onClick={() => set(list.filter(x => x !== q))}><Trash2 size={16} /></button>
              </div>
            </div>
            <textarea className="input" rows={3} placeholder="Question" aria-label={`Question ${i + 1}`} value={q.prompt} onChange={e => patch(q.key, { prompt: e.target.value })} />
            {isChoice(q.type) && <Options q={q} onChange={p => patch(q.key, p)} />}
            {!isChoice(q.type) && <Field label="Model answer or marking notes" hint="Not shown to students during the exam. Used for the AI mark suggestion."><textarea className="input" rows={3} value={q.model_answer || ''} onChange={e => patch(q.key, { model_answer: e.target.value })} /></Field>}
            {q.type === 'coding' && <Coding q={q} onChange={config => patch(q.key, { config })} />}
          </div>
        ))}
      </div>
      <div className="card add-row" ref={bottom}>
        <span className="text-muted">Add a question</span>
        {(Object.keys(TYPE_LABEL) as QuestionType[]).map(t => <button key={t} className="btn btn-secondary btn-sm" onClick={() => add(t)}><Plus size={14} /> {TYPE_LABEL[t]}</button>)}
      </div>
      {importing && <ImportPaper examId={exam.id} onClose={() => setImporting(false)} onAdd={qs => { set([...list, ...qs.map(draft)]); setImporting(false); toast.success(`${qs.length} questions added. Check them, then save.`) }} />}
    </div>
  )
}

function Options({ q, onChange }: { q: Draft; onChange: (p: Partial<Question>) => void }) {
  const pick = (i: number) => onChange({ correct: q.type === 'multi' ? (q.correct.includes(i) ? q.correct.filter(c => c !== i) : [...q.correct, i]) : [i] })
  return (
    <div className="q-options">
      <span className="text-muted text-small">{q.type === 'multi' ? 'Tick every correct option.' : 'Select the correct option.'}</span>
      {q.options.map((o, i) => (
        <div key={i} className="q-option">
          <input type={q.type === 'multi' ? 'checkbox' : 'radio'} name={`q${q.key}`} checked={q.correct.includes(i)} onChange={() => pick(i)} aria-label={`Option ${i + 1} is correct`} />
          <input className="input" value={o} readOnly={q.type === 'true_false'} placeholder={`Option ${i + 1}`} aria-label={`Option ${i + 1}`} onChange={e => onChange({ options: q.options.map((x, n) => (n === i ? e.target.value : x)) })} />
          {q.type !== 'true_false' && q.options.length > 2 && <button className="btn btn-icon btn-ghost" aria-label={`Remove option ${i + 1}`} onClick={() => onChange({ options: q.options.filter((_, n) => n !== i), correct: q.correct.filter(c => c !== i).map(c => (c > i ? c - 1 : c)) })}><X size={16} /></button>}
        </div>
      ))}
      {q.type !== 'true_false' && q.options.length < 10 && <button className="btn btn-ghost btn-sm" onClick={() => onChange({ options: [...q.options, ''] })}><Plus size={14} /> Option</button>}
    </div>
  )
}

function Coding({ q, onChange }: { q: Draft; onChange: (c: Question['config']) => void }) {
  const c = q.config, tests = c.tests || []
  const test = (i: number, p: object) => onChange({ ...c, tests: tests.map((t, n) => (n === i ? { ...t, ...p } : t)) })
  return (
    <div className="form-grid">
      <Field label="Language"><select className="input" value={c.language} onChange={e => onChange({ ...c, language: e.target.value as 'python' | 'javascript' })}><option value="python">Python</option><option value="javascript">JavaScript</option></select></Field>
      <Field label="Starting code (optional)"><CodeArea label="Starting code" rows={4} value={c.starter_code || ''} onChange={v => onChange({ ...c, starter_code: v })} /></Field>
      <div>
        <span className="input-label">Tests: what the program reads, and what it must print</span>
        {tests.map((t, i) => (
          <div key={i} className="q-test">
            <textarea className="input code-area" rows={2} placeholder="Input" aria-label={`Test ${i + 1} input`} value={t.input} onChange={e => test(i, { input: e.target.value })} />
            <textarea className="input code-area" rows={2} placeholder="Expected output" aria-label={`Test ${i + 1} expected output`} value={t.expected} onChange={e => test(i, { expected: e.target.value })} />
            <Check label="Hidden from students" checked={t.hidden} onChange={v => test(i, { hidden: v })} />
            <button className="btn btn-icon btn-ghost" aria-label={`Remove test ${i + 1}`} onClick={() => onChange({ ...c, tests: tests.filter((_, n) => n !== i) })}><X size={16} /></button>
          </div>
        ))}
        <button className="btn btn-ghost btn-sm" onClick={() => onChange({ ...c, tests: [...tests, { input: '', expected: '', hidden: true }] })}><Plus size={14} /> Test</button>
      </div>
    </div>
  )
}

interface Paper { id: string; exam_type: string | null; status: string; total_marks: number | null; topic_tags: string[] | null; created_at: string }

function ImportPaper({ examId, onClose, onAdd }: { examId: string; onClose: () => void; onAdd: (q: Question[]) => void }) {
  const [papers, setPapers] = useState<Paper[] | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { api.get(`/exams/${examId}/papers`).then(r => setPapers(r.data)).catch(err => { toastApiError(err, 'Could not load papers'); setPapers([]) }) }, [examId])
  const take = async (id: string) => {
    setBusy(true)
    try { onAdd((await api.post(`/exams/${examId}/import`, { set_id: id })).data) } catch (err) { toastApiError(err, 'Could not import the paper'); setBusy(false) }
  }
  return (
    <Modal title="Add from a generated paper" onClose={onClose}>
      {!papers ? <p className="text-muted">Loading…</p> : !papers.length ? <p className="text-muted">This class has no saved papers. Generate one under Paper Style first.</p>
        : papers.map(p => (
          <div key={p.id} className="list-row">
            <span><strong>{(p.topic_tags || []).slice(0, 3).join(', ') || 'Paper'}</strong><br /><span className="text-muted text-small">{[p.exam_type, p.total_marks && `${p.total_marks} marks`, p.status, when(p.created_at)].filter(Boolean).join(' · ')}</span></span>
            <button className="btn btn-secondary btn-sm" disabled={busy} onClick={() => take(p.id)}>Add</button>
          </div>
        ))}
    </Modal>
  )
}
