// One class: the changing code for the projector, who has checked in, refused tries.
import { useCallback, useEffect, useMemo, useState } from 'react'
import QRCode from 'qrcode'
import api, { toastApiError } from '@/lib/api'
import { clock, when } from '@/lib/time'
import { LoadFailed, Loading } from '@/components/common/Bits'
import { ArrowLeft, Maximize2, RefreshCw, Square, Trash2 } from 'lucide-react'

interface AttendanceRecord {
  status: string; method: 'self' | 'manual' | 'auto'; place: string | null; distance_m: number | null; accuracy_m: number | null
  ip_address: string | null; face_distance: number | null; flags: string[]; marked_at: string; note: string | null
}
interface Detail {
  session: { id: string; title: string; status: 'open' | 'closed'; opened_at: string; closes_at: string; require_code: boolean; require_face: boolean; location_mode: string; recheck_at: string | null }
  roster: { student: { id: string; full_name: string; email: string }; record: AttendanceRecord | null; recheck_missing: boolean }[]
  attempts: { id: string; student_name: string; reason: string; detail: string; created_at: string }[]
}
const PLACE: Record<string, string> = { in_class: 'In class', on_campus: 'On campus', off_campus: 'Off campus', unknown: 'Unknown place' }
const FLAG: Record<string, string> = { face_not_approved: 'Face ID not confirmed yet', shared_device: 'Same device as another student' }
const REASON: Record<string, string> = {
  wrong_code: 'Wrong class code', wrong_place: 'Outside the allowed place', location_unknown: 'Location not confirmed', face_mismatch: 'Face did not match', not_live: 'Live check not completed',
}

export default function LiveSession({ id, onBack }: { id: string; onBack: () => void }) {
  const [data, setData] = useState<Detail | null>(null)
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => api.get(`/attendance/sessions/${id}`).then(r => { setData(r.data); setFailed(false) }).catch(() => setFailed(true)), [id])
  const open = data?.session.status === 'open'

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!open) return
    const t = setInterval(load, 5000)
    return () => clearInterval(t)
  }, [open, load])

  const act = async (path: string, question: string) => {
    if (!confirm(question)) return
    try { await api.post(`/attendance/sessions/${id}/${path}`); await load() } catch (err) { toastApiError(err, 'Could not do that') }
  }
  const remove = async () => {
    if (!confirm('Delete this class and all its attendance marks? This cannot be undone.')) return
    try { await api.delete(`/attendance/sessions/${id}`); onBack() } catch (err) { toastApiError(err, 'Could not delete') }
  }
  const mark = async (student: string, status: string) => {
    try { await api.put(`/attendance/sessions/${id}/records/${student}`, { status }); await load() } catch (err) { toastApiError(err, 'Could not save') }
  }

  if (!data) return failed ? <LoadFailed what="this class" onRetry={load} /> : <Loading />
  const { session, roster, attempts } = data
  const here = roster.filter(r => r.record && ['present', 'late'].includes(r.record.status)).length
  return (
    <div>
      <div className="page-header">
        <div>
          <button className="btn btn-ghost btn-sm" onClick={onBack}><ArrowLeft size={16} /> All classes</button>
          <h1 className="page-title">{session.title}</h1>
          <span className="text-muted">{when(session.opened_at)} · {open ? `open until ${clock(session.closes_at)}` : 'closed'}</span>
        </div>
        <div className="row-badges">
          {open && (session.require_face || session.location_mode !== 'none') && <button className="btn btn-secondary" onClick={() => act('recheck', 'Ask everyone who checked in to verify again now? Use this to catch students who left.')}><RefreshCw size={16} /> Verify again</button>}
          {open && <button className="btn btn-danger" onClick={() => act('close', 'Close attendance? Everyone who has not checked in is marked absent.')}><Square size={16} /> Close</button>}
          {!open && <button className="btn btn-ghost" onClick={remove}><Trash2 size={16} /> Delete</button>}
        </div>
      </div>

      {open && session.require_code && <RoomCode id={id} onClosed={load} />}

      <div className="card table-wrap" style={{ marginTop: 16 }}>
        <div className="flex-between" style={{ padding: '14px 18px' }}><strong>Students</strong><span className="text-muted">{here} of {roster.length} here</span></div>
        <table className="data-table">
          <thead><tr><th>Name</th><th>Status</th><th>Where</th><th>Notes</th></tr></thead>
          <tbody>
            {roster.map(({ student, record, recheck_missing }) => (
              <tr key={student.id}>
                <td>{student.full_name}<br /><span className="text-muted text-small">{student.email}</span></td>
                <td>
                  <select className={`input status-select status-${record?.status || 'none'}`} aria-label={`Status of ${student.full_name}`} value={record?.status || ''} onChange={e => mark(student.id, e.target.value)}>
                    {!record && <option value="">Waiting</option>}
                    <option value="present">Present</option><option value="late">Late</option><option value="absent">Absent</option><option value="excused">Excused</option>
                  </select>
                </td>
                <td>{record?.place ? <span title={[record.ip_address && `IP ${record.ip_address}`, record.accuracy_m && `accurate to ${Math.round(record.accuracy_m)} m`].filter(Boolean).join(', ')}>{PLACE[record.place]}{record.distance_m !== null && record.distance_m !== undefined && <span className="text-muted text-small"> · {Math.round(record.distance_m)} m away</span>}</span> : <span className="text-muted">–</span>}</td>
                <td className="text-small">
                  {recheck_missing && <span className={`badge ${open ? 'badge-yellow' : 'badge-red'}`}>{open ? 'Not verified again yet' : 'Did not verify again'}</span>}
                  {record?.flags.map(f => <span key={f} className="badge badge-yellow">{FLAG[f] || f}</span>)}
                  {record?.method === 'self' && <span className="text-muted">{clock(record.marked_at)}</span>}
                  {record?.method === 'manual' && <span className="text-muted">Set by hand</span>}
                </td>
              </tr>
            ))}
            {!roster.length && <tr><td colSpan={4} className="text-muted">No students are enrolled in this course.</td></tr>}
          </tbody>
        </table>
      </div>

      {attempts.length > 0 && (
        <div className="card list-card" style={{ marginTop: 16 }}>
          <div style={{ padding: '14px 18px' }}><strong>Refused tries</strong></div>
          {attempts.map(a => (
            <div key={a.id} className="list-row">
              <span>{a.student_name || 'Student'}</span><span className="text-muted">{REASON[a.reason] || a.reason}{['wrong_place', 'location_unknown'].includes(a.reason) && ` (${a.detail})`}</span>
              <span className="text-muted text-small">{clock(a.created_at)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RoomCode({ id, onClosed }: { id: string; onClosed: () => void }) {
  const [code, setCode] = useState('')
  const [until, setUntil] = useState(0)
  const [left, setLeft] = useState(0)
  const [qr, setQr] = useState('')
  const [big, setBig] = useState(false)

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout>
    const next = async () => {
      let wait = 3000
      try {
        const { data } = await api.get(`/attendance/sessions/${id}/code`)
        if (!live) return
        setCode(data.code); setUntil(Date.now() + data.expires_in * 1000)
        wait = data.expires_in * 1000 + 150
      } catch (err: any) { if (err?.response?.status === 409) { onClosed(); return } }
      if (live) timer = setTimeout(next, wait)
    }
    void next()
    return () => { live = false; clearTimeout(timer) }
  }, [id, onClosed])
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 250)
    return () => clearInterval(t)
  }, [until])
  const url = useMemo(() => `${window.location.origin}/attendance?session=${id}&code=${code}`, [id, code])
  useEffect(() => { if (code) QRCode.toDataURL(url, { width: 480, margin: 1 }).then(setQr).catch(() => {}) }, [url, code])

  return (
    <div className={big ? 'room-code big' : 'card room-code'} onClick={() => big && setBig(false)}>
      {qr && <img src={qr} alt="QR code to check in" />}
      <div>
        <span className="text-muted">Scan, or open Attendance and type</span>
        <div className="room-digits" aria-label={`Class code ${code}`}>{code ? `${code.slice(0, 3)} ${code.slice(3)}` : '··· ···'}</div>
        <span className="text-muted">New code in {left} s</span>
      </div>
      {!big && <button className="btn btn-secondary" onClick={() => setBig(true)}><Maximize2 size={16} /> Show large</button>}
    </div>
  )
}
