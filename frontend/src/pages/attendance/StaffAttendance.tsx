// ============================================================
// Attendance (teacher / admin): run a class, reports, Face ID review,
// campus locations.
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import api, { cachedGet, toastApiError } from '@/lib/api'
import type { Course } from '@/lib/types'
import { useAuth } from '@/contexts/useAuth'
import { bestPosition } from '@/lib/camera'
import { when } from '@/lib/time'
import Modal from '@/components/common/Modal'
import { Check, Empty, Field, LoadFailed, Loading, Tabs } from '@/components/common/Bits'
import { CalendarCheck, Download, LocateFixed, MapPin, Pencil, Plus, ScanFace, Trash2, Wifi } from 'lucide-react'
import LiveSession from './LiveSession'
import { STATUS_BADGE } from './StudentAttendance'

export interface CampusLocation {
  id: string; name: string; kind: 'campus' | 'room'; latitude: number | null; longitude: number | null
  radius_m: number; ip_ranges: string[]; is_active: boolean
}
interface SessionRow { id: string; title: string; status: 'open' | 'closed'; opened_at: string; counts: Record<string, number> }
type Tab = 'classes' | 'report' | 'faces' | 'places'

export default function StaffAttendance() {
  const { user } = useAuth()
  const [tab, setTab] = useState<Tab>('classes')
  const [courses, setCourses] = useState<Course[] | null>(null)
  const [courseId, setCourseId] = useState('')
  const [failed, setFailed] = useState(false)
  const [live, setLive] = useState<string | null>(null)

  const load = useCallback(() => {
    cachedGet<Course[]>('/courses/').then(r => {
      setCourses(r.data); setFailed(false)
      setCourseId(id => id || r.data[0]?.id || '')
    }).catch(() => setFailed(true))
  }, [])
  useEffect(load, [load])

  if (live) return <LiveSession id={live} onBack={() => setLive(null)} />
  const needsCourse = tab === 'classes' || tab === 'report'
  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Attendance</h1>
        {needsCourse && courses && courses.length > 0 && (
          <select className="input" style={{ width: 'auto', maxWidth: 320 }} aria-label="Course" value={courseId} onChange={e => setCourseId(e.target.value)}>
            {courses.map(c => <option key={c.id} value={c.id}>{c.name} ({c.code})</option>)}
          </select>
        )}
      </div>
      <Tabs<Tab> value={tab} onChange={setTab} tabs={[
        { id: 'classes', label: 'Classes' }, { id: 'report', label: 'Report' }, { id: 'faces', label: 'Face IDs' }, { id: 'places', label: 'Locations' },
      ]} />
      {needsCourse && (failed ? <LoadFailed what="your courses" onRetry={load} /> : !courses ? <Loading /> : !courseId
        ? <Empty icon={CalendarCheck} title="You have no courses yet">Ask an admin to assign you to one.</Empty>
        : tab === 'classes' ? <Classes key={courseId} courseId={courseId} onOpen={setLive} /> : <Report key={courseId} course={courses.find(c => c.id === courseId)!} />)}
      {tab === 'faces' && <Faces />}
      {tab === 'places' && <Places canEdit={user?.role === 'admin'} />}
    </div>
  )
}

// ── Classes ──────────────────────────────────────────────────
function Classes({ courseId, onOpen }: { courseId: string; onOpen: (id: string) => void }) {
  const [rows, setRows] = useState<SessionRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [creating, setCreating] = useState(false)

  const load = useCallback(() => {
    api.get('/attendance/sessions', { params: { course_id: courseId } }).then(r => { setRows(r.data); setFailed(false) }).catch(() => setFailed(true))
  }, [courseId])
  useEffect(load, [load])

  if (failed) return <LoadFailed what="classes" onRetry={load} />
  if (!rows) return <Loading />
  return (
    <>
      <div style={{ marginBottom: 16 }}><button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={18} /> Take attendance</button></div>
      {rows.length === 0 ? <Empty icon={CalendarCheck} title="No attendance taken yet">Start your first one with the button above.</Empty> : (
        <div className="card list-card">
          {rows.map(s => (
            <button key={s.id} className="list-row list-button" onClick={() => onOpen(s.id)}>
              <span><strong>{s.title}</strong><br /><span className="text-muted text-small">{when(s.opened_at)}</span></span>
              <span className="row-badges">
                {s.status === 'open' && <span className="badge badge-blue">Open now</span>}
                {(['present', 'late', 'absent', 'excused'] as const).filter(k => s.counts[k]).map(k => <span key={k} className={`badge ${STATUS_BADGE[k]}`}>{s.counts[k]} {k}</span>)}
              </span>
            </button>
          ))}
        </div>
      )}
      {creating && <StartSession courseId={courseId} onClose={() => setCreating(false)} onStarted={onOpen} />}
    </>
  )
}

function StartSession({ courseId, onClose, onStarted }: { courseId: string; onClose: () => void; onStarted: (id: string) => void }) {
  const [title, setTitle] = useState('')
  const [mode, setMode] = useState<'class' | 'campus' | 'none'>('class')
  const [places, setPlaces] = useState<CampusLocation[]>([])
  const [room, setRoom] = useState('here')
  const [radius, setRadius] = useState(60)
  const [minutes, setMinutes] = useState(15)
  const [late, setLate] = useState(10)
  const [face, setFace] = useState(true)
  const [code, setCode] = useState(true)
  const [busy, setBusy] = useState('')

  useEffect(() => { api.get('/attendance/locations').then(r => setPlaces(r.data)).catch(() => {}) }, [])
  const rooms = places.filter(p => p.is_active && p.kind === 'room')

  const start = async () => {
    const body: Record<string, unknown> = {
      course_id: courseId, title, location_mode: mode, radius_m: radius, duration_minutes: minutes, late_after_minutes: late, require_face: face, require_code: code,
    }
    try {
      if (mode === 'class' && room === 'here') {
        setBusy('Finding your location…')
        const p = await bestPosition()
        if (p.accuracy_m > 150 && !confirm(`Your position is only accurate to about ${Math.round(p.accuracy_m)} m, so students may be refused by mistake. A phone gives a better position. Start anyway?`)) { setBusy(''); return }
        body.latitude = p.latitude; body.longitude = p.longitude
      } else if (mode === 'class') body.location_id = room
    } catch (err) { toast.error((err as Error).message); setBusy(''); return }
    setBusy('Starting…')
    try {
      const { data } = await api.post('/attendance/sessions', body)
      onStarted(data.id)
    } catch (err) { toastApiError(err, 'Could not start attendance'); setBusy('') }
  }

  return (
    <Modal title="Take attendance" onClose={onClose} footer={<button className="btn btn-primary" disabled={!!busy} onClick={start}>{busy || 'Open attendance'}</button>}>
      <div className="form-grid">
        <Field label="Class name (optional)"><input className="input" value={title} maxLength={160} placeholder="Unit 3 lecture" onChange={e => setTitle(e.target.value)} /></Field>
        <Field label="Where must students be?">
          <select className="input" value={mode} onChange={e => setMode(e.target.value as typeof mode)}>
            <option value="class">In this classroom</option><option value="campus">Anywhere on campus</option><option value="none">Anywhere (online class)</option>
          </select>
        </Field>
        {mode === 'class' && <>
          <Field label="Classroom position">
            <select className="input" value={room} onChange={e => setRoom(e.target.value)}>
              <option value="here">Where I am now</option>
              {rooms.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
            </select>
          </Field>
          {room === 'here' && <Field label="Allowed distance (metres)" hint="GPS drifts indoors; 60 m suits most rooms."><input className="input" type="number" min={10} max={5000} value={radius} onChange={e => setRadius(Number(e.target.value))} /></Field>}
        </>}
        <div className="grid-2">
          <Field label="Open for (minutes)"><input className="input" type="number" min={1} max={480} value={minutes} onChange={e => setMinutes(Number(e.target.value))} /></Field>
          <Field label="Late after (minutes)"><input className="input" type="number" min={0} max={480} value={late} onChange={e => setLate(Number(e.target.value))} /></Field>
        </div>
        <Check label="Face ID" hint="A live scan must match the student's registered face." checked={face} onChange={setFace} />
        <Check label="Changing code on the class screen" hint="Shows only students who can see the screen." checked={code} onChange={setCode} />
      </div>
    </Modal>
  )
}

// ── Report ───────────────────────────────────────────────────
interface ReportData {
  sessions: { id: string; title: string; date: string }[]
  students: { id: string; full_name: string; email: string; percent: number | null; marks: Record<string, string> }[]
}
const LETTER: Record<string, string> = { present: 'P', late: 'L', absent: 'A', excused: 'E' }

function Report({ course }: { course: Course }) {
  const [data, setData] = useState<ReportData | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => {
    api.get(`/attendance/courses/${course.id}/report`).then(r => { setData(r.data); setFailed(false) }).catch(() => setFailed(true))
  }, [course.id])
  useEffect(load, [load])
  if (failed) return <LoadFailed what="the report" onRetry={load} />
  if (!data) return <Loading />
  if (!data.sessions.length) return <Empty icon={CalendarCheck} title="No finished classes to report on yet" />

  const download = () => {
    // A leading =, +, - or @ would run as a formula in Excel.
    const cell = (v: string) => `"${(/^[=+\-@\t]/.test(v) ? `'${v}` : v).replace(/"/g, '""')}"`
    const lines = [
      ['Name', 'Email', 'Attendance %', ...data.sessions.map(s => `${when(s.date)} ${s.title}`)],
      ...data.students.map(s => [s.full_name, s.email, s.percent === null ? '' : String(s.percent), ...data.sessions.map(x => s.marks[x.id] || '')]),
    ]
    const url = URL.createObjectURL(new Blob(['﻿' + lines.map(l => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url; a.download = `attendance-${course.code}.csv`; a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <>
      <div className="flex-between" style={{ marginBottom: 12 }}>
        <span className="text-muted">{data.sessions.length} {data.sessions.length === 1 ? 'class' : 'classes'} · P present, L late, A absent, E excused</span>
        <button className="btn btn-secondary" onClick={download}><Download size={16} /> CSV</button>
      </div>
      <div className="card table-wrap">
        <table className="data-table">
          <thead><tr><th>Student</th><th>%</th>{data.sessions.map(s => <th key={s.id} title={`${s.title}, ${when(s.date)}`}>{new Date(s.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</th>)}</tr></thead>
          <tbody>
            {data.students.map(s => (
              <tr key={s.id}>
                <td>{s.full_name}</td>
                <td><strong style={{ color: s.percent !== null && s.percent < 75 ? 'var(--color-danger)' : undefined }}>{s.percent === null ? '–' : `${s.percent}%`}</strong></td>
                {data.sessions.map(x => <td key={x.id}><span className={`mark mark-${s.marks[x.id] || 'none'}`} title={s.marks[x.id]}>{LETTER[s.marks[x.id]] || '·'}</span></td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}

// ── Face IDs ─────────────────────────────────────────────────
interface FaceRow { student: { id: string; full_name: string; email: string }; status: 'pending' | 'approved'; photo: string | null; created_at: string }

function Faces() {
  const [rows, setRows] = useState<FaceRow[] | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => { api.get('/attendance/face/profiles').then(r => { setRows(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [])
  useEffect(load, [load])
  const review = async (row: FaceRow, approve: boolean) => {
    if (!approve && !confirm(`Remove the Face ID of ${row.student.full_name}? They will have to register again.`)) return
    try {
      await api.post(`/attendance/face/profiles/${row.student.id}/review`, { approve })
      setRows(list => approve ? list!.map(r => (r === row ? { ...r, status: 'approved' } : r)) : list!.filter(r => r !== row))
    } catch (err) { toastApiError(err, 'Could not save') }
  }
  if (failed) return <LoadFailed what="Face IDs" onRetry={load} />
  if (!rows) return <Loading />
  if (!rows.length) return <Empty icon={ScanFace} title="No student has registered a Face ID yet" />
  return (
    <>
      <p className="text-muted" style={{ marginBottom: 14 }}>Confirm that each photo really is that student. This stops someone registering a friend's face.</p>
      <div className="face-grid">
        {rows.map(r => (
          <div key={r.student.id} className="card face-tile">
            {r.photo ? <img src={r.photo} alt={`Registered face of ${r.student.full_name}`} /> : <div className="face-none"><ScanFace size={32} /></div>}
            <strong>{r.student.full_name}</strong>
            <span className="text-muted text-small">{r.student.email}</span>
            {r.status === 'approved' ? <span className="badge badge-green">Confirmed</span> : <button className="btn btn-primary btn-sm" onClick={() => review(r, true)}>Confirm</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => review(r, false)}>Remove</button>
          </div>
        ))}
      </div>
    </>
  )
}

// ── Locations ────────────────────────────────────────────────
const NEW_PLACE = { id: '', name: '', kind: 'campus', latitude: null, longitude: null, radius_m: 300, ip_ranges: [], is_active: true } as CampusLocation

function Places({ canEdit }: { canEdit: boolean }) {
  const [rows, setRows] = useState<CampusLocation[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState<CampusLocation | null>(null)
  const load = useCallback(() => { api.get('/attendance/locations').then(r => { setRows(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [])
  useEffect(load, [load])
  const remove = async (p: CampusLocation) => {
    if (!confirm(`Delete “${p.name}”?`)) return
    try { await api.delete(`/attendance/locations/${p.id}`); load() } catch (err) { toastApiError(err, 'Could not delete') }
  }
  if (failed) return <LoadFailed what="locations" onRetry={load} />
  if (!rows) return <Loading />
  return (
    <>
      <div className="flex-between gap-12" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
        <span className="text-muted">Students count as on campus inside these circles, or on these networks.</span>
        {canEdit && <button className="btn btn-primary" onClick={() => setEditing(NEW_PLACE)}><Plus size={18} /> Add location</button>}
      </div>
      {!rows.length ? <Empty icon={MapPin} title="No locations yet">{canEdit ? 'Add the campus first, then rooms if you need them.' : 'An admin can add the campus and its rooms.'}</Empty> : (
        <div className="card list-card">
          {rows.map(p => (
            <div key={p.id} className="list-row">
              <span><strong>{p.name}</strong> <span className="badge badge-gray">{p.kind}</span>{!p.is_active && <span className="badge badge-red">off</span>}<br />
                <span className="text-muted text-small">
                  {p.latitude !== null && <><MapPin size={12} className="cx-inline-icon" />{p.latitude.toFixed(5)}, {p.longitude!.toFixed(5)} · {p.radius_m} m </>}
                  {p.ip_ranges.length > 0 && <><Wifi size={12} className="cx-inline-icon" />{p.ip_ranges.join(', ')}</>}
                </span></span>
              {canEdit && <span className="row-badges">
                <button className="btn btn-icon btn-ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil size={16} /></button>
                <button className="btn btn-icon btn-ghost" aria-label={`Delete ${p.name}`} onClick={() => remove(p)}><Trash2 size={16} /></button>
              </span>}
            </div>
          ))}
        </div>
      )}
      {editing && <PlaceForm place={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load() }} />}
    </>
  )
}

function PlaceForm({ place, onClose, onSaved }: { place: CampusLocation; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ ...place, lat: place.latitude?.toString() ?? '', lon: place.longitude?.toString() ?? '', ips: place.ip_ranges.join('\n') })
  const [busy, setBusy] = useState(false)
  const here = async () => {
    setBusy(true)
    try {
      const p = await bestPosition()
      setF(x => ({ ...x, lat: p.latitude.toFixed(6), lon: p.longitude.toFixed(6) }))
      toast.success(`Position set, accurate to about ${Math.round(p.accuracy_m)} m`)
    } catch (err) { toast.error((err as Error).message) }
    setBusy(false)
  }
  const network = async () => {
    try {
      const { data } = await api.get('/attendance/network')
      if (data.ip) setF(x => ({ ...x, ips: [...new Set([...x.ips.split('\n').filter(Boolean), data.ip])].join('\n') }))
    } catch (err) { toastApiError(err, 'Could not read the network address') }
  }
  const save = async () => {
    setBusy(true)
    const body = {
      name: f.name.trim(), kind: f.kind, radius_m: f.radius_m, is_active: f.is_active,
      latitude: f.lat.trim() ? Number(f.lat) : null, longitude: f.lon.trim() ? Number(f.lon) : null,
      ip_ranges: f.ips.split(/[\n,]/).map(s => s.trim()).filter(Boolean),
    }
    try {
      if (place.id) await api.put(`/attendance/locations/${place.id}`, body)
      else await api.post('/attendance/locations', body)
      onSaved()
    } catch (err) { toastApiError(err, 'Could not save the location'); setBusy(false) }
  }
  return (
    <Modal title={place.id ? 'Edit location' : 'Add location'} onClose={onClose} footer={<button className="btn btn-primary" disabled={busy || !f.name.trim()} onClick={save}>Save</button>}>
      <div className="form-grid">
        <Field label="Name"><input className="input" value={f.name} maxLength={120} placeholder="Main campus" onChange={e => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Type"><select className="input" value={f.kind} onChange={e => setF({ ...f, kind: e.target.value as 'campus' | 'room' })}><option value="campus">Whole campus or building</option><option value="room">Classroom or lab</option></select></Field>
        <div className="grid-3">
          <Field label="Latitude"><input className="input" inputMode="decimal" value={f.lat} onChange={e => setF({ ...f, lat: e.target.value })} /></Field>
          <Field label="Longitude"><input className="input" inputMode="decimal" value={f.lon} onChange={e => setF({ ...f, lon: e.target.value })} /></Field>
          <Field label="Radius (m)"><input className="input" type="number" min={10} max={5000} value={f.radius_m} onChange={e => setF({ ...f, radius_m: Number(e.target.value) })} /></Field>
        </div>
        <button className="btn btn-secondary" type="button" disabled={busy} onClick={here}><LocateFixed size={16} /> Use where I am now</button>
        <Field label="Campus network addresses" hint="One public IP or range per line. Anyone on this Wi-Fi counts as being here.">
          <textarea className="input" rows={3} value={f.ips} placeholder="103.21.5.0/24" onChange={e => setF({ ...f, ips: e.target.value })} />
        </Field>
        <button className="btn btn-secondary" type="button" onClick={network}><Wifi size={16} /> Add the network I am on</button>
        <Check label="In use" checked={f.is_active} onChange={v => setF({ ...f, is_active: v })} />
      </div>
    </Modal>
  )
}
