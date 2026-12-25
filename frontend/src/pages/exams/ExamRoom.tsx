// ============================================================
// The exam portal: checks before the exam, then the exam itself.
// A route of its own (no sidebar, nothing to click away to).
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import api, { apiErrorMessage } from '@/lib/api'
import { useAuth } from '@/contexts/useAuth'
import { openCamera, stopCamera } from '@/lib/camera'
import { enterFullscreen } from '@/lib/fullscreen'
import { loadProctor } from '@/lib/proctor'
import { when } from '@/lib/time'
import FaceScanner from '@/components/face/FaceScanner'
import type { FaceScan } from '@/components/face/FaceScanner'
import { Loading } from '@/components/common/Bits'
import { ArrowLeft, CheckCircle2, ShieldAlert } from 'lucide-react'
import ExamSheet from './ExamSheet'
import type { ExamEnd } from './ExamSheet'
import type { MyExam, Sheet } from './types'

export default function ExamRoom() {
  const { user, isLoading } = useAuth()
  if (isLoading) return <div className="exam-gate"><Loading /></div>
  if (!user) return <Navigate to="/login" replace />
  if (user.role !== 'student') return <Navigate to="/exams" replace />
  return <Room />
}

function Room() {
  const { examId } = useParams()
  const navigate = useNavigate()
  const [exam, setExam] = useState<MyExam | null>(null)
  const [problem, setProblem] = useState('')
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [scan, setScan] = useState<FaceScan | null>(null)
  const [camera, setCamera] = useState<'idle' | 'starting' | 'ready'>('idle')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [sheet, setSheet] = useState<Sheet | null>(null)
  const [end, setEnd] = useState<ExamEnd | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const preview = useRef<HTMLVideoElement>(null)

  useEffect(() => {
    api.get('/exams/mine').then(r => {
      const found = (r.data as MyExam[]).find(e => e.id === examId)
      if (!found) setProblem('This exam is not available to you.')
      else if (found.attempt && found.attempt.status !== 'in_progress') setProblem('You have already finished this exam.')
      else setExam(found)
    }).catch(() => setProblem('The exam could not be loaded. Check your connection and open it again.'))
    return () => stopCamera(stream.current)
  }, [examId])

  const s = exam?.settings
  const startCamera = useCallback(async () => {
    if (!s) return
    setCamera('starting'); setError('')
    try {
      stopCamera(stream.current)
      stream.current = await openCamera()
      // Downloaded now, so nothing has to load once the clock runs.
      await loadProctor(s.detect_objects).catch(() => { /* reported from inside the exam */ })
      setCamera('ready')
    } catch (err) { setError((err as Error).message); setCamera('idle') }
  }, [s])
  // The preview may only appear after the camera has started, so attach it then.
  useEffect(() => {
    const el = preview.current
    if (camera === 'idle' || !el) return
    const attach = () => {
      if (stream.current && el.srcObject !== stream.current) { el.srcObject = stream.current; void el.play().catch(() => {}) }
    }
    attach()
    const t = setInterval(attach, 200)
    return () => clearInterval(t)
  }, [camera, scan])
  const scanned = (result: FaceScan) => {
    setScan(result); setScanning(false)
    if (s?.require_camera) void startCamera()
  }

  const begin = async () => {
    setError(''); setBusy(true)
    if (s?.require_fullscreen) {
      try { await enterFullscreen() } catch (err) { setError((err as Error).message); setBusy(false); return }
    }
    try {
      const { data } = await api.post(`/exams/${examId}/start`, { exam_code: code, descriptors: scan?.descriptors || [], challenge_passed: !!scan })
      setSheet(data)
    } catch (err) {
      const message = apiErrorMessage(err, 'The exam could not be opened. Try again.')
      setError(message)
      if (/face/i.test(message)) setScan(null)
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {})
    }
    setBusy(false)
  }

  if (end) {
    return (
      <div className="exam-gate"><div className="card empty-state" style={{ padding: 40 }}>
        {end.kind === 'done' ? <CheckCircle2 size={56} color="var(--color-secondary)" /> : <ShieldAlert size={56} color="var(--color-danger)" />}
        <h2>{end.title}</h2><p className="text-muted">{end.text}</p>
        <button className="btn btn-primary" onClick={() => navigate('/exams', { replace: true })}>Back to exams</button>
      </div></div>
    )
  }
  if (sheet) return <ExamSheet sheet={sheet} stream={stream.current} onEnd={e => { stopCamera(stream.current); setEnd(e) }} />
  if (problem) return <div className="exam-gate"><div className="card empty-state"><p>{problem}</p><button className="btn btn-primary" onClick={() => navigate('/exams')}>Back to exams</button></div></div>
  if (!exam || !s) return <div className="exam-gate"><Loading /></div>

  const noFullscreen = s.require_fullscreen && !document.fullscreenEnabled
  const waiting = new Date(exam.starts_at) > new Date()
  const ready = code.trim() && agreed && (!s.require_face || scan) && (!s.require_camera || camera === 'ready')
  return (
    <div className="exam-gate">
      <button className="btn btn-ghost btn-sm" onClick={() => navigate('/exams')}><ArrowLeft size={16} /> Exams</button>
      <h1>{exam.title}</h1>
      <p className="text-muted">{exam.course_name} · {exam.duration_minutes} minutes · {exam.question_count} questions · {exam.total_marks} marks · closes {when(exam.ends_at)}</p>
      {exam.instructions && <div className="card" style={{ padding: 18, whiteSpace: 'pre-wrap' }}>{exam.instructions}</div>}
      {exam.attempt && <p className="error-text">You left this exam while it was running. Coming back counts as leaving it once.</p>}
      {waiting ? <div className="card empty-state">The exam opens {when(exam.starts_at)}. Come back then.</div>
        : noFullscreen ? <div className="card empty-state">This device cannot show the exam in full screen. Use a computer with Chrome, Edge, Firefox or Safari.</div> : <>
          <section className="card exam-step">
            <h3>Rules</h3>
            <ul className="plain-list">
              {s.require_fullscreen && <li>The exam runs in full screen.</li>}
              <li>{s.max_violations === 1 ? 'Leaving the exam (full screen, tab or window) ends it at once.' : `Leaving the exam (full screen, tab or window) gives you a warning. ${s.max_violations === 2 ? 'The second time' : `At number ${s.max_violations}`} it ends and your answers are handed in.`}</li>
              {s.require_camera && <li>Your camera stays on. It checks that you are there, alone, looking at the screen{s.detect_objects && ', without a phone or book'}. The video is not recorded; small pictures are saved for your teacher when something looks wrong.</li>}
              {s.max_flags > 0 && <li>{s.max_flags} camera warnings end the exam.</li>}
              {s.block_copy_paste && <li>Copying the questions and pasting from outside are blocked.</li>}
              <li>Close other apps, turn off notifications, and plug in your laptop. Answers save by themselves.</li>
            </ul>
            <label className="check-row"><input type="checkbox" checked={agreed} onChange={e => setAgreed(e.target.checked)} /><span>I understand and agree to these rules.</span></label>
          </section>
          {s.require_face && (
            <section className="card exam-step">
              <h3>Confirm it is you</h3>
              {scan ? <div className="step-done"><CheckCircle2 size={18} /> Face scanned</div>
                : scanning ? <FaceScanner onDone={scanned} onCancel={() => setScanning(false)} />
                  : <button className="btn btn-primary" disabled={!agreed} onClick={() => setScanning(true)}>Scan my face</button>}
            </section>
          )}
          {s.require_camera && (!s.require_face || scan) && (
            <section className="card exam-step">
              <h3>Camera</h3>
              <video ref={preview} className="camera-preview" muted playsInline hidden={camera === 'idle'} />
              {camera === 'idle' ? <button className="btn btn-primary" disabled={!agreed} onClick={startCamera}>Turn on camera</button>
                : <span className="text-muted">{camera === 'starting' ? 'Preparing the camera check. The first time can take a minute…' : 'Camera ready. Stay in the middle of the picture.'}</span>}
            </section>
          )}
          <section className="card exam-step">
            <h3>Enter your exam ID</h3>
            <input className="input code-input" style={{ textTransform: 'uppercase' }} placeholder="EX-XXXX-XXXX" maxLength={20} value={code} onChange={e => setCode(e.target.value)} aria-label="Exam ID" />
            <small className="text-muted">It is on this exam's card on the Exams page, and works only for you.</small>
            {error && <p className="error-text" role="alert">{error}</p>}
            <button className="btn btn-primary" disabled={!ready || busy} onClick={begin}>{busy ? 'Opening…' : exam.attempt ? 'Return to the exam' : 'Start exam'}</button>
          </section>
        </>}
    </div>
  )
}
