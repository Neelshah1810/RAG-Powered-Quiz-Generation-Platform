// ============================================================
// The running exam: questions, clock, autosave and proctoring.
// The server decides about warnings and ending; this screen reports.
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AxiosError } from 'axios'
import api, { apiErrorMessage } from '@/lib/api'
import { openCamera, snapshot, stopCamera } from '@/lib/camera'
import { enterFullscreen } from '@/lib/fullscreen'
import { loadProctor, observe, Watcher } from '@/lib/proctor'
import type { FlagKind } from '@/lib/proctor'
import { loadFaceId, readFace } from '@/lib/faceId'
import { hms } from '@/lib/time'
import MarkdownRenderer from '@/components/common/MarkdownRenderer'
import { AlertTriangle, Bookmark, ChevronLeft, ChevronRight, CloudOff } from 'lucide-react'
import CodeEditor from './CodeEditor'
import type { Answer, AttemptState, Sheet } from './types'
import { TYPE_LABEL } from './types'

export interface ExamEnd { kind: 'done' | 'terminated' | 'elsewhere'; title: string; text: string }
type Leave = 'fullscreen_exit' | 'tab_hidden' | 'window_blur' | 'camera_off'

const LEAVE_TEXT: Record<Leave, string> = {
  fullscreen_exit: 'You left full screen.', tab_hidden: 'You switched to another tab or minimised the window.',
  window_blur: 'You opened another window or app.', camera_off: 'Your camera stopped.',
}
const NOTICE: Record<string, string> = {
  no_face: 'Your face is not visible. Move into the picture.', multiple_faces: 'Someone else is in the picture. You must be alone.',
  looking_away: 'Keep your eyes on the screen.', phone_detected: 'A phone is visible. Put it away.', book_detected: 'A book is visible. Put it away.',
}
const RETURN_SECONDS = 20
const HEARTBEAT_MS = 20_000
const FACE_CHECK_MS = 60_000

const answered = (a?: Answer) => !!(a?.choice?.length || a?.text?.trim() || a?.code?.trim())
const permanent = (err: unknown) => { const s = (err as AxiosError)?.response?.status; return !!s && s < 500 && s !== 408 && s !== 429 }

export default function ExamSheet({ sheet, stream, onEnd }: { sheet: Sheet; stream: MediaStream | null; onEnd: (e: ExamEnd) => void }) {
  const { settings } = sheet.exam
  const { id: attemptId, token } = sheet.attempt
  const url = `/exams/attempts/${attemptId}`
  const [answers, setAnswers] = useState(sheet.answers)
  const [at, setAt] = useState(0)
  const [marked, setMarked] = useState<Set<string>>(new Set())
  const [left, setLeft] = useState(sheet.seconds_left)
  const [violations, setViolations] = useState(sheet.attempt.violations)
  const [away, setAway] = useState<{ kind: Leave; until: number } | null>(null)
  const [backIn, setBackIn] = useState(RETURN_SECONDS)
  const [returnError, setReturnError] = useState('')
  const [offline, setOffline] = useState(false)
  const [notice, setNotice] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [handingIn, setHandingIn] = useState(false)

  const video = useRef<HTMLVideoElement>(null)
  const camera = useRef<MediaStream | null>(stream)
  const [cameraRun, setCameraRun] = useState(0)
  const over = useRef(false)
  const current = useRef(sheet.answers)
  const dirty = useRef(new Set<string>())
  const deadline = useRef(performance.now() + sheet.seconds_left * 1000)
  const armedAt = useRef(performance.now() + 1500)
  const awayRef = useRef(false)
  const pending = useRef<{ kind: Leave; timer: ReturnType<typeof setTimeout> } | null>(null)
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const done = useRef(onEnd)
  useEffect(() => { done.current = onEnd })

  // ── Ending ─────────────────────────────────────────────────
  const finish = useCallback((e: ExamEnd) => {
    if (over.current) return
    over.current = true
    stopCamera(camera.current)
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    done.current(e)
  }, [])
  const apply = useCallback((state: AttemptState) => {
    if (state.status !== 'in_progress') {
      finish(state.status === 'terminated'
        ? { kind: 'terminated', title: 'Your exam was ended', text: `${state.end_reason || 'The exam rules were broken'}. The answers you gave were handed in. If this was a mistake, tell your teacher.` }
        : { kind: 'done', title: 'Exam handed in', text: 'Your time is up and your answers were handed in.' })
      return
    }
    setViolations(state.violations)
    deadline.current = performance.now() + state.seconds_left * 1000
  }, [finish])
  const refused = useCallback((err: unknown) => {
    finish({ kind: 'elsewhere', title: 'This window can no longer be used', text: apiErrorMessage(err, 'The exam continues in another window.') })
  }, [finish])

  // ── Talking to the server, one request at a time ───────────
  const flush = useCallback(async () => {
    const ids = [...dirty.current]
    const sent = Object.fromEntries(ids.map(id => [id, current.current[id] || {}]))
    const { data } = await api.post(`${url}/save`, { token, answers: sent })
    ids.forEach(id => { if (current.current[id] === sent[id]) dirty.current.delete(id) })
    setOffline(false)
    return data as AttemptState
  }, [url, token])

  const enqueue = useCallback((work: () => Promise<AttemptState | void>, untilSent: boolean) => {
    const attempt = async (): Promise<void> => {
      while (!over.current) {
        try {
          const state = await work()
          if (state) apply(state)
          return
        } catch (err) {
          if (permanent(err)) { if ([404, 409].includes((err as AxiosError).response!.status)) refused(err); return }
          setOffline(true)
          if (!untilSent) return
          await new Promise(r => setTimeout(r, 3000))
        }
      }
    }
    chain.current = chain.current.then(attempt)
    return chain.current
  }, [apply, refused])

  const save = useCallback(() => enqueue(flush, false), [enqueue, flush])
  const report = useCallback((kind: string, detail?: string, picture = false) => {
    const shot = picture && video.current ? snapshot(video.current) : undefined
    const violation = kind in LEAVE_TEXT || kind === 'not_returned'
    return enqueue(async () => {
      // The answers first: this report may end the exam.
      if (violation && dirty.current.size) await flush().catch(() => {})
      const { data } = await api.post(`${url}/events`, { token, kind, detail, snapshot: shot })
      setOffline(false)
      return data
    }, true)
  }, [enqueue, flush, url, token])

  const handIn = useCallback((timeUp: boolean) => {
    setHandingIn(true)
    return enqueue(async () => {
      await api.post(`${url}/submit`, { token, answers: current.current })
      finish({ kind: 'done', title: 'Exam handed in', text: timeUp ? 'Your time is up and your answers were handed in.' : 'Your answers were handed in. You will see the result here once your teacher releases it.' })
    }, true).then(() => { if (!over.current) setHandingIn(false) })
  }, [enqueue, finish, url, token])

  // ── Answers ────────────────────────────────────────────────
  const soon = useRef<ReturnType<typeof setTimeout>>(undefined)
  const answer = (id: string, value: Answer) => {
    current.current = { ...current.current, [id]: value }
    dirty.current.add(id)
    setAnswers(current.current)
    clearTimeout(soon.current)
    soon.current = setTimeout(save, 1500)
  }
  useEffect(() => {
    const beat = setInterval(save, HEARTBEAT_MS)
    return () => { clearInterval(beat); clearTimeout(soon.current) }
  }, [save])

  // ── Clock ──────────────────────────────────────────────────
  const timeUp = useRef(false)
  useEffect(() => {
    const t = setInterval(() => {
      const s = Math.max(0, Math.ceil((deadline.current - performance.now()) / 1000))
      setLeft(s)
      if (s === 0 && !timeUp.current) { timeUp.current = true; void handIn(true) }
    }, 500)
    return () => clearInterval(t)
  }, [handIn])

  // ── Leaving the exam ───────────────────────────────────────
  const problem = useCallback((): Leave | null => {
    if (settings.require_fullscreen && !document.fullscreenElement) return 'fullscreen_exit'
    if (document.hidden) return 'tab_hidden'
    if (!document.hasFocus()) return 'window_blur'
    return null
  }, [settings.require_fullscreen])

  const leave = useCallback((kind: Leave) => {
    if (over.current || awayRef.current || performance.now() < armedAt.current) return
    if (pending.current) { if (pending.current.kind === 'window_blur') pending.current.kind = kind; return }
    // One incident fires several signals; gather them for a moment.
    const timer = setTimeout(() => {
      const k = pending.current!.kind
      pending.current = null
      // Focus lost for under a second (a system popup) is not leaving.
      if (over.current || (k === 'window_blur' && !problem())) return
      awayRef.current = true
      setReturnError(''); setConfirming(false)
      setAway({ kind: k, until: performance.now() + RETURN_SECONDS * 1000 })
      void report(k)
    }, 800)
    pending.current = { kind, timer }
  }, [problem, report])

  const settle = useCallback((ms: number) => {
    armedAt.current = performance.now() + ms
    return setTimeout(() => { const p = problem(); if (p) leave(p) }, ms + 50)
  }, [problem, leave])

  useEffect(() => {
    const first = settle(1500)
    const onFull = () => { if (settings.require_fullscreen && !document.fullscreenElement) leave('fullscreen_exit') }
    const onHide = () => { if (document.hidden) leave('tab_hidden') }
    const onBlur = () => leave('window_blur')
    const onUnload = (e: BeforeUnloadEvent) => { if (!over.current) e.preventDefault() }
    document.addEventListener('fullscreenchange', onFull)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('blur', onBlur)
    window.addEventListener('beforeunload', onUnload)
    return () => {
      clearTimeout(first)
      if (pending.current) { clearTimeout(pending.current.timer); pending.current = null }
      document.removeEventListener('fullscreenchange', onFull)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('blur', onBlur)
      window.removeEventListener('beforeunload', onUnload)
    }
  }, [leave, settle, settings.require_fullscreen])

  useEffect(() => {
    if (!away) return
    const t = setInterval(() => {
      const s = Math.ceil((away.until - performance.now()) / 1000)
      setBackIn(Math.max(0, s))
      if (s <= 0) { setAway({ ...away, until: performance.now() + RETURN_SECONDS * 1000 }); void report('not_returned') }
    }, 250)
    return () => clearInterval(t)
  }, [away, report])

  const comeBack = async () => {
    setReturnError('')
    if (settings.require_fullscreen) {
      try { await enterFullscreen() } catch (err) { setReturnError((err as Error).message); return }
    }
    if (settings.require_camera && !camera.current?.getVideoTracks().some(t => t.readyState === 'live')) {
      try { camera.current = await openCamera(); setCameraRun(n => n + 1) } catch (err) { setReturnError((err as Error).message); return }
    }
    awayRef.current = false
    setAway(null)
    settle(1500)
  }

  // ── Copying, pasting, second display ───────────────────────
  useEffect(() => {
    if (!settings.block_copy_paste) return
    let own = '', last = -Infinity
    const block = (e: Event) => {
      e.preventDefault()
      if (performance.now() - last > 10_000) { last = performance.now(); void report('copy_attempt', e.type) }
    }
    // Moving your own words around inside an answer stays possible.
    const onCopy = (e: ClipboardEvent) => {
      const el = e.target
      if (el instanceof HTMLTextAreaElement) own = el.value.slice(el.selectionStart, el.selectionEnd)
      else block(e)
    }
    const same = (a: string, b: string) => a.replace(/\r/g, '') === b.replace(/\r/g, '')
    const onPaste = (e: ClipboardEvent) => { const t = e.clipboardData?.getData('text') || ''; if (!own || !same(t, own)) block(e) }
    const silent = (e: Event) => e.preventDefault()
    document.addEventListener('copy', onCopy); document.addEventListener('cut', onCopy); document.addEventListener('paste', onPaste)
    document.addEventListener('drop', block); document.addEventListener('contextmenu', silent)
    return () => {
      document.removeEventListener('copy', onCopy); document.removeEventListener('cut', onCopy); document.removeEventListener('paste', onPaste)
      document.removeEventListener('drop', block); document.removeEventListener('contextmenu', silent)
    }
  }, [settings.block_copy_paste, report])
  useEffect(() => { if ((window.screen as any).isExtended) void report('second_screen') }, [report])

  // ── Camera ─────────────────────────────────────────────────
  useEffect(() => {
    if (!settings.require_camera) return
    const el = video.current, feed = camera.current
    if (!el || !feed) return
    let live = true
    el.srcObject = feed
    void el.play().catch(() => {})
    const track = feed.getVideoTracks()[0]
    const lost = () => { if (live) leave('camera_off') }
    track?.addEventListener('ended', lost)

    const watcher = new Watcher()
    const flag = (kind: FlagKind) => { setNotice(NOTICE[kind]); void report(kind, undefined, true) }
    const watch = async () => {
      let human, errors = 0
      try { human = await loadProctor(settings.detect_objects) } catch { void report('monitor_failed'); return }
      while (live && !over.current) {
        const began = performance.now()
        try {
          if (el.readyState >= 2) {
            watcher.next(observe(await human.detect(el)), performance.now()).forEach(k => { if (live && !over.current) flag(k) })
          }
          errors = 0
        } catch { if (++errors === 5) { void report('monitor_failed'); return } }
        await new Promise(r => setTimeout(r, Math.max(150, 500 - (performance.now() - began))))
      }
    }
    const identify = async () => {
      try { await loadFaceId() } catch { void report('monitor_failed', 'identity'); return }
      while (live && !over.current) {
        await new Promise(r => setTimeout(r, FACE_CHECK_MS))
        if (!live || over.current) return
        const face = await readFace(el).catch(() => null)
        // Only judge a face seen straight on; the watcher covers the rest.
        if (face?.count !== 1 || Math.abs(face.turn) > 0.3 || face.size < 0.12) continue
        const picture = snapshot(el)
        void enqueue(async () => (await api.post(`${url}/face`, { token, descriptors: [face.descriptor], snapshot: picture })).data, false)
      }
    }
    void watch()
    if (settings.require_face) void identify()
    return () => { live = false; track?.removeEventListener('ended', lost) }
  }, [cameraRun, settings, leave, report, enqueue, url, token])
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(''), 6000); return () => clearTimeout(t) }, [notice])

  // ── Screen ─────────────────────────────────────────────────
  const q = sheet.questions[at]
  const count = useMemo(() => sheet.questions.filter(x => answered(answers[x.id])).length, [answers, sheet.questions])
  const value = answers[q.id]
  const pick = (id: number) => answer(q.id, { choice: q.type === 'multi' ? (value?.choice?.includes(id) ? value.choice.filter(c => c !== id) : [...(value?.choice || []), id]) : [id] })
  const lastChance = settings.max_violations - violations <= 1

  return (
    <div className="exam-room">
      <header className="exam-bar">
        <strong>{sheet.exam.title}</strong>
        <div className="row-badges">
          {offline && <span className="badge badge-yellow" role="status"><CloudOff size={14} /> Offline, trying again</span>}
          {violations > 0 && <span className="badge badge-red">Warning {violations} of {settings.max_violations}</span>}
          <span className={`exam-clock ${left < 300 ? 'low' : ''}`} role="timer">{hms(left)}</span>
          <button className="btn btn-primary btn-sm" disabled={handingIn} onClick={() => setConfirming(true)}>{handingIn ? 'Handing in…' : 'Hand in'}</button>
        </div>
      </header>
      {/* Hidden, not just covered, so nothing can be read while away. */}
      <div className="exam-body" style={away ? { visibility: 'hidden' } : undefined}>
        <main className="card exam-question" key={q.id}>
          <div className="flex-between gap-12">
            <span className="text-muted">Question {at + 1} of {sheet.questions.length} · {TYPE_LABEL[q.type]}</span>
            <span><strong>{q.marks} {q.marks === 1 ? 'mark' : 'marks'}</strong>{q.negative_marks > 0 && <span className="text-muted">, −{q.negative_marks} if wrong</span>}</span>
          </div>
          <div className={settings.block_copy_paste ? 'exam-prompt no-select' : 'exam-prompt'}><MarkdownRenderer content={q.prompt} /></div>
          {q.options.length > 0 && (
            <div className="exam-options" role={q.type === 'multi' ? 'group' : 'radiogroup'}>
              {q.type === 'multi' && <span className="text-muted text-small">Choose all that are correct.</span>}
              {q.options.map(o => (
                <label key={o.id} className={`exam-option ${value?.choice?.includes(o.id) ? 'on' : ''}`}>
                  <input type={q.type === 'multi' ? 'checkbox' : 'radio'} name={q.id} checked={!!value?.choice?.includes(o.id)} onChange={() => pick(o.id)} />
                  <span>{o.text}</span>
                </label>
              ))}
              {!!value?.choice?.length && <button className="btn btn-ghost btn-sm" onClick={() => answer(q.id, {})}>Clear</button>}
            </div>
          )}
          {(q.type === 'short' || q.type === 'long') && <>
            <textarea className="input" rows={q.type === 'short' ? 5 : 14} maxLength={50000} value={value?.text || ''} onChange={e => answer(q.id, { text: e.target.value })} aria-label="Your answer" spellCheck={false} />
            <span className="text-muted text-small">{(value?.text || '').trim().split(/\s+/).filter(Boolean).length} words</span>
          </>}
          {q.type === 'coding' && <CodeEditor language={q.language!} value={value?.code ?? q.starter_code ?? ''} onChange={code => answer(q.id, { code })} tests={q.tests || []} hidden={q.hidden_tests} />}
          <div className="flex-between" style={{ marginTop: 'auto', paddingTop: 16 }}>
            <button className="btn btn-secondary" disabled={at === 0} onClick={() => setAt(at - 1)}><ChevronLeft size={16} /> Previous</button>
            <button className="btn btn-ghost" onClick={() => setMarked(m => { const n = new Set(m); if (!n.delete(q.id)) n.add(q.id); return n })}><Bookmark size={16} fill={marked.has(q.id) ? 'currentColor' : 'none'} /> {marked.has(q.id) ? 'Marked for review' : 'Mark for review'}</button>
            <button className="btn btn-secondary" disabled={at === sheet.questions.length - 1} onClick={() => setAt(at + 1)}>Next <ChevronRight size={16} /></button>
          </div>
        </main>
        <aside className="exam-side">
          {settings.require_camera && <video ref={video} className="camera-preview" muted playsInline />}
          <div className="card" style={{ padding: 14 }}>
            <div className="text-muted text-small" style={{ marginBottom: 8 }}>{count} of {sheet.questions.length} answered</div>
            <div className="exam-palette">
              {sheet.questions.map((x, i) => <button key={x.id} aria-label={`Question ${i + 1}${answered(answers[x.id]) ? ', answered' : ''}${marked.has(x.id) ? ', marked for review' : ''}`} aria-current={i === at} className={`${answered(answers[x.id]) ? 'done' : ''} ${marked.has(x.id) ? 'review' : ''} ${i === at ? 'at' : ''}`} onClick={() => setAt(i)}>{i + 1}</button>)}
            </div>
          </div>
        </aside>
      </div>
      {notice && !away && <div className="exam-notice" role="alert"><AlertTriangle size={18} /> {notice}</div>}
      {away && (
        <div className="exam-cover" role="alertdialog" aria-modal="true" aria-label="You left the exam">
          <div className="card empty-state" style={{ maxWidth: 480, padding: 32 }}>
            <AlertTriangle size={52} color="var(--color-danger)" />
            <h2>{violations > 1 ? `Warning ${violations}` : 'Warning'}</h2>
            <p>{LEAVE_TEXT[away.kind]} {lastChance ? 'If it happens once more, your exam ends and your answers are handed in.' : 'This was recorded.'}</p>
            <p>Return within <strong>{backIn}</strong> seconds, or it counts again.</p>
            {returnError && <p className="error-text">{returnError}</p>}
            <button className="btn btn-primary" onClick={comeBack}>Return to the exam</button>
          </div>
        </div>
      )}
      {confirming && !away && (
        <div className="exam-cover light" role="dialog" aria-modal="true" aria-label="Hand in">
          <div className="card empty-state" style={{ maxWidth: 440, padding: 32 }}>
            <h2>Hand in your exam?</h2>
            <p>{count === sheet.questions.length ? 'You answered every question.' : `${sheet.questions.length - count} of ${sheet.questions.length} questions have no answer.`} You cannot change anything afterwards.</p>
            <div className="flex-center gap-8">
              <button className="btn btn-secondary" onClick={() => setConfirming(false)}>Keep working</button>
              <button className="btn btn-primary" disabled={handingIn} onClick={() => { setConfirming(false); void handIn(false) }}>Hand in</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
