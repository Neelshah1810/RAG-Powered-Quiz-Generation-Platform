// ============================================================
// Attendance (student): check in to open classes, see your record,
// manage your Face ID.
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api, { apiErrorMessage, toastApiError } from '@/lib/api'
import { bestPosition, deviceId } from '@/lib/camera'
import type { Position } from '@/lib/camera'
import { clock, when } from '@/lib/time'
import FaceScanner from '@/components/face/FaceScanner'
import type { FaceScan } from '@/components/face/FaceScanner'
import Modal from '@/components/common/Modal'
import { Bar, Empty, LoadFailed, Loading, Tabs } from '@/components/common/Bits'
import { CalendarCheck, CheckCircle2, MapPin, ScanFace, ShieldCheck, Trash2 } from 'lucide-react'

interface ActiveSession {
  id: string; title: string; course_name: string; course_code: string; location_mode: 'class' | 'campus' | 'none'
  require_face: boolean; require_code: boolean; closes_at: string; my_status: string | null; recheck_needed: boolean
}
interface CourseSummary {
  id: string; name: string; code: string; percent: number | null; total: number; attended: number
  history: { session_id: string; title: string; date: string; status: string }[]
}
export interface FaceStatus { enrolled: boolean; status: 'pending' | 'approved' | null; photo: string | null; created_at: string | null }

type Tab = 'classes' | 'record' | 'face'
export const STATUS_BADGE: Record<string, string> = { present: 'badge-green', late: 'badge-yellow', absent: 'badge-red', excused: 'badge-gray' }

export default function StudentAttendance() {
  const [params, setParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>('classes')
  const [active, setActive] = useState<ActiveSession[] | null>(null)
  const [summary, setSummary] = useState<CourseSummary[] | null>(null)
  const [face, setFace] = useState<FaceStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [checking, setChecking] = useState<ActiveSession | null>(null)
  const linked = useRef(params.get('session'))

  const load = useCallback(async () => {
    try {
      const [a, s, f] = await Promise.all([api.get('/attendance/active'), api.get('/attendance/me'), api.get('/attendance/face/me')])
      setActive(a.data); setSummary(s.data); setFace(f.data); setFailed(false)
      // Opened from the QR code on the class screen: go straight to check-in.
      const target = linked.current && a.data.find((x: ActiveSession) => x.id === linked.current)
      linked.current = null
      if (target && f.data.enrolled && (!target.my_status || target.recheck_needed)) setChecking(target)
    } catch { setFailed(true) }
  }, [])

  useEffect(() => {
    void load()
    // A class can open attendance at any moment.
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') api.get('/attendance/active').then(r => setActive(r.data)).catch(() => {})
    }, 20_000)
    return () => clearInterval(timer)
  }, [load])

  const closeCheckIn = (changed: boolean) => {
    setChecking(null)
    if (params.has('session')) setParams({}, { replace: true })
    if (changed) void load()
  }

  return (
    <div>
      <div className="page-header"><h1 className="page-title">Attendance</h1></div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'classes', label: 'Check in' }, { id: 'record', label: 'My record' }, { id: 'face', label: 'My Face ID' }]} />

      {failed && !active ? <LoadFailed what="your attendance" onRetry={load} /> : !active || !summary || !face ? <Loading /> : (
        <>
          {tab === 'classes' && (
            <div style={{ display: 'grid', gap: 12 }}>
              {!face.enrolled && (
                <div className="card notice-strip">
                  <ScanFace size={28} color="var(--color-primary)" />
                  <div><strong>Register your Face ID</strong><div className="text-muted">You need it once, to check in to classes and to enter exams.</div></div>
                  <button className="btn btn-primary" onClick={() => setTab('face')}>Set up</button>
                </div>
              )}
              {active.length === 0 && <Empty icon={CalendarCheck} title="No class is taking attendance right now">When your teacher opens attendance, it shows up here.</Empty>}
              {active.map(s => (
                <div key={s.id} className="card notice-strip">
                  <CalendarCheck size={28} color="var(--color-secondary)" />
                  <div>
                    <strong>{s.title}</strong>
                    <div className="text-muted">{s.course_name} · open until {clock(s.closes_at)}</div>
                  </div>
                  {s.my_status && !s.recheck_needed
                    ? <span className={`badge ${STATUS_BADGE[s.my_status]}`}><CheckCircle2 size={14} /> {s.my_status}</span>
                    : <button className="btn btn-primary" disabled={s.require_face && !face.enrolled} onClick={() => setChecking(s)}>{s.recheck_needed ? 'Verify again' : 'Check in'}</button>}
                </div>
              ))}
            </div>
          )}
          {tab === 'record' && <Record courses={summary} />}
          {tab === 'face' && <FaceTab face={face} onChange={f => { setFace(f) }} />}
        </>
      )}
      {checking && <CheckIn session={checking} initialCode={params.get('code') || ''} onClose={closeCheckIn} />}
    </div>
  )
}

function Record({ courses }: { courses: CourseSummary[] }) {
  const [open, setOpen] = useState<string | null>(null)
  if (!courses.length) return <Empty icon={CalendarCheck} title="You are not enrolled in a course yet" />
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {courses.map(c => (
        <div key={c.id} className="card" style={{ padding: 18 }}>
          <div className="flex-between gap-12">
            <div><strong>{c.name}</strong><div className="text-muted text-small">{c.code}</div></div>
            <div style={{ textAlign: 'right' }}>
              <strong style={{ fontSize: 20, color: c.percent !== null && c.percent < 75 ? 'var(--color-danger)' : undefined }}>{c.percent === null ? '–' : `${c.percent}%`}</strong>
              <div className="text-muted text-small">{c.total ? `${c.attended} of ${c.total} classes` : 'No classes yet'}</div>
            </div>
          </div>
          {c.percent !== null && <Bar percent={c.percent} tone={c.percent < 75 ? 'var(--color-danger)' : 'var(--color-secondary)'} />}
          {c.history.length > 0 && (
            <button className="btn btn-ghost btn-sm" style={{ marginTop: 8 }} onClick={() => setOpen(open === c.id ? null : c.id)}>{open === c.id ? 'Hide classes' : 'Show classes'}</button>
          )}
          {open === c.id && c.history.map(h => (
            <div key={h.session_id} className="list-row">
              <span>{h.title}</span><span className="text-muted text-small">{when(h.date)}</span>
              <span className={`badge ${STATUS_BADGE[h.status]}`}>{h.status}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

function FaceTab({ face, onChange }: { face: FaceStatus; onChange: (f: FaceStatus) => void }) {
  const [consent, setConsent] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [busy, setBusy] = useState(false)

  const save = async (scan: FaceScan) => {
    setBusy(true)
    try {
      const { data } = await api.post('/attendance/face/me', { descriptors: scan.descriptors, photo: scan.photo, consent: true })
      onChange(data)
      toast.success('Face ID registered')
    } catch (err) { toastApiError(err, 'Could not register your face') }
    setBusy(false); setScanning(false)
  }
  const remove = async () => {
    if (!confirm('Delete your Face ID? Your face data is erased and you must register again before checking in or taking a proctored exam.')) return
    try {
      await api.delete('/attendance/face/me')
      onChange({ enrolled: false, status: null, photo: null, created_at: null })
      toast.success('Face data erased')
    } catch (err) { toastApiError(err, 'Could not delete your Face ID') }
  }

  if (face.enrolled) {
    return (
      <div className="card face-card">
        {face.photo && <img src={face.photo} alt="Your registered face" />}
        <div>
          <h3>Face ID is set up</h3>
          <p className="text-muted">Registered {when(face.created_at)}</p>
          <span className={`badge ${face.status === 'approved' ? 'badge-green' : 'badge-yellow'}`}>{face.status === 'approved' ? 'Confirmed by your teacher' : 'Waiting for your teacher to confirm'}</span>
          {face.status !== 'approved' && <p className="text-muted text-small">You can already use it. Until it is confirmed, your check-ins are marked for your teacher to look at.</p>}
          <button className="btn btn-ghost" style={{ color: 'var(--color-danger)', marginTop: 8 }} onClick={remove}><Trash2 size={16} /> Delete my face data</button>
        </div>
      </div>
    )
  }
  if (scanning) {
    return <div className="card" style={{ padding: 24 }}>{busy ? <p className="flex-center" style={{ padding: 40 }}>Saving…</p> : <FaceScanner samples={5} onDone={save} onCancel={() => setScanning(false)} />}</div>
  }
  return (
    <div className="card" style={{ padding: 24, maxWidth: 640 }}>
      <ShieldCheck size={32} color="var(--color-primary)" />
      <h3 style={{ margin: '10px 0 6px' }}>Register your Face ID</h3>
      <p className="text-muted">The scan takes about 15 seconds: look at the camera, then follow two short prompts.</p>
      <ul className="plain-list">
        <li>It is used only to mark your attendance and to confirm it is you in exams.</li>
        <li>We store a numeric code of your face and one small photo. No video is uploaded.</li>
        <li>Only your teachers and the admin can see the photo. You can delete everything here at any time.</li>
        <li>If you prefer not to use it, ask your teacher to mark you by hand.</li>
      </ul>
      <label className="check-row"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /><span>I agree to my face data being stored and used this way.</span></label>
      <button className="btn btn-primary" disabled={!consent} onClick={() => setScanning(true)}><ScanFace size={18} /> Start scan</button>
    </div>
  )
}

function CheckIn({ session, initialCode, onClose }: { session: ActiveSession; initialCode: string; onClose: (changed: boolean) => void }) {
  const [code, setCode] = useState(initialCode)
  const [codePass, setCodePass] = useState('')
  const [codeError, setCodeError] = useState('')
  const [scan, setScan] = useState<FaceScan | null>(null)
  const [scanning, setScanning] = useState(session.require_face)
  const [position, setPosition] = useState<Position | null>(null)
  const [placeError, setPlaceError] = useState('')
  const [locating, setLocating] = useState(session.location_mode !== 'none')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<{ status: string } | null>(null)

  const locate = useCallback(async () => {
    setLocating(true); setPlaceError('')
    try { setPosition(await bestPosition()) } catch (err) { setPlaceError((err as Error).message) }
    setLocating(false)
  }, [])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (session.location_mode !== 'none') void locate() }, [])

  // The code changes every 15 seconds, so it is checked as soon as it is in.
  useEffect(() => {
    if (!session.require_code || code.length !== 6 || codePass) return
    let live = true
    api.post(`/attendance/sessions/${session.id}/code`, { code }).then(r => { if (live) { setCodePass(r.data.code_pass); setCodeError('') } })
      .catch(err => { if (live) { setCode(''); setCodeError(apiErrorMessage(err, 'The code could not be checked. Type it again.')) } })
    return () => { live = false }
  }, [code, codePass, session])

  const submit = async () => {
    setBusy(true); setError('')
    try {
      const { data } = await api.post(`/attendance/sessions/${session.id}/check-in`, {
        code_pass: codePass || null, descriptors: scan?.descriptors || [], challenge_passed: !!scan, ...position, device_id: deviceId() || null,
      })
      setResult(data)
    } catch (err) {
      const message = apiErrorMessage(err, 'Could not check you in. Try again.')
      setError(message)
      if (/face/i.test(message)) { setScan(null); setScanning(true) }
      if (/code/i.test(message)) { setCode(''); setCodePass('') }
      if (/where you are|not in the classroom|not on campus/i.test(message)) void locate()
    }
    setBusy(false)
  }

  const ready = (!session.require_code || codePass) && (!session.require_face || scan) && !locating
  return (
    <Modal title={session.title} onClose={() => onClose(!!result)} width={480}
      footer={result
        ? <button className="btn btn-primary" onClick={() => onClose(true)}>Done</button>
        : <button className="btn btn-primary" disabled={!ready || busy} onClick={submit}>{busy ? 'Checking…' : session.recheck_needed ? 'Verify' : 'Mark me present'}</button>}>
      {result ? (
        <div className="empty-state"><CheckCircle2 size={56} color="var(--color-secondary)" /><strong>{result.status === 'late' ? 'Checked in, marked late' : 'You are marked present'}</strong><span className="text-muted">{session.course_name}</span></div>
      ) : (
        <div style={{ display: 'grid', gap: 18 }}>
          {session.require_code && (codePass ? <div className="step-done"><CheckCircle2 size={18} /> Class code accepted</div> : (
            <label className="field">
              <span className="input-label">Code on the class screen</span>
              <input className="input code-input" inputMode="numeric" autoComplete="off" maxLength={6} placeholder="000000" value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} />
              {codeError ? <small className="error-text">{codeError}</small> : <small className="text-muted">It changes every 15 seconds.</small>}
            </label>
          ))}
          {session.require_face && (scan
            ? <div className="step-done"><CheckCircle2 size={18} /> Face scanned</div>
            : scanning && <FaceScanner onDone={s => { setScan(s); setScanning(false) }} />)}
          {session.location_mode !== 'none' && (
            <div className={position ? 'step-done' : 'step-wait'}>
              <MapPin size={18} />
              {locating ? 'Finding your location…' : position ? `Location found (within ${Math.round(position.accuracy_m)} m)` : <span>{placeError} You can still try on the campus Wi-Fi.</span>}
              {!locating && !position && <button className="btn btn-ghost btn-sm" onClick={locate}>Retry</button>}
            </div>
          )}
          {error && <p className="error-text" role="alert">{error}</p>}
        </div>
      )}
    </Modal>
  )
}
