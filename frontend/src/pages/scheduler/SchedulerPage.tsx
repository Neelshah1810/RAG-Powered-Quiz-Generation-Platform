// ============================================================
// Academix AI — Scheduler Page
// Google Calendar-style month grid with color-coded events
// ============================================================
import { useState, useEffect, useCallback } from 'react'
import { useAuth } from '@/contexts/useAuth'
import api, { toastApiError, cachedGet } from '@/lib/api'
import type { CalendarEvent, User } from '@/lib/types'
import { ChevronLeft, ChevronRight, Plus, X, Trash2, Pencil, Loader2 } from 'lucide-react'
import {
  format, startOfMonth, endOfMonth, startOfWeek, endOfWeek,
  eachDayOfInterval, isSameMonth, isToday, startOfDay, endOfDay,
  addMonths, subMonths,
} from 'date-fns'
import toast from 'react-hot-toast'

// Event colors matching backend EVENT_TYPE_COLORS
const EVENT_COLORS: Record<string, string> = {
  lecture: '#FBC02D',       // Yellow
  meeting: '#4285F4',      // Blue
  exam: '#DB4437',         // Red
  assignment_due: '#F4B400', // Yellow
  holiday: '#0F9D58',      // Green
  other: '#9E9E9E',        // Grey
}

// ── Start/End pickers ─────────────────────────────────────────
// Values are local "yyyy-MM-ddTHH:mm" strings. Each is edited as a date
// input plus a time dropdown in 15-minute steps — far easier than the
// browser's segmented datetime-local field (Safari has no time picker).
const pad = (n: number) => String(n).padStart(2, '0')
const splitLocal = (v: string) => ({ date: v.slice(0, 10), time: v.slice(11, 16) })
const joinLocal = (date: string, time: string) => (date && time ? `${date}T${time}` : '')
const shiftLocal = (v: string, minutes: number) => {
  const d = new Date(v)
  d.setMinutes(d.getMinutes() + minutes)
  return format(d, "yyyy-MM-dd'T'HH:mm")
}
const minutesBetween = (a: string, b: string) => Math.round((new Date(b).getTime() - new Date(a).getTime()) / 60000)
const timeLabel = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}:${pad(m)} ${h < 12 ? 'AM' : 'PM'}`
}
const durationLabel = (mins: number) => {
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60), m = mins % 60
  return m ? `${h} hr ${m} min` : `${h} hr${h > 1 ? 's' : ''}`
}
const TIME_SLOTS = Array.from({ length: 96 }, (_, i) => `${pad(Math.floor(i / 4))}:${pad((i % 4) * 15)}`)

function TimeSelect({ value, onChange, after, ariaLabel }: {
  value: string
  onChange: (hhmm: string) => void
  /** For the end time on the same day as the start: hide earlier slots, show durations. */
  after?: string
  ariaLabel: string
}) {
  const slots = TIME_SLOTS.includes(value) || !value ? TIME_SLOTS : [...TIME_SLOTS, value].sort()
  const visible = after ? slots.filter(t => t > after) : slots
  const toMins = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
  return (
    <select className="input" value={value} onChange={e => onChange(e.target.value)} aria-label={ariaLabel}>
      {!value && <option value="">Select time</option>}
      {value && after && value <= after && <option value={value}>{timeLabel(value)}</option>}
      {visible.map(t => (
        <option key={t} value={t}>
          {timeLabel(t)}{after ? ` (${durationLabel(toMins(t) - toMins(after))})` : ''}
        </option>
      ))}
    </select>
  )
}

export default function SchedulerPage() {
  const { user } = useAuth()
  const [currentMonth, setCurrentMonth] = useState(new Date())
  const [events, setEvents] = useState<CalendarEvent[]>([])
  const [selectedEvent, setSelectedEvent] = useState<CalendarEvent | null>(null)
  const [showCreate, setShowCreate] = useState(false)
  // Event being edited in the modal (null = creating a new one).
  const [editing, setEditing] = useState<CalendarEvent | null>(null)
  const [saving, setSaving] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)

  // Form state
  const [formTitle, setFormTitle] = useState('')
  const [formType, setFormType] = useState(user?.role === 'student' ? 'meeting' : 'lecture')
  const [formStart, setFormStart] = useState('')
  const [formEnd, setFormEnd] = useState('')
  const [formDate, setFormDate] = useState('') // Date-only for holidays
  const [formDesc, setFormDesc] = useState('')
  const [formLocation, setFormLocation] = useState('')
  const [formCourseId, setFormCourseId] = useState('')
  const [formPersonId, setFormPersonId] = useState('')
  const [formSemester, setFormSemester] = useState('everyone')
  const [courses, setCourses] = useState<any[]>([])
  const [staffList, setStaffList] = useState<User[]>([])

  // Courses an event can be attached to: the ones you teach (admins: all).
  // Students cannot post course events, so they get none.
  const postableCourses = user?.role === 'admin'
    ? courses
    : user?.role === 'teacher' ? courses.filter(c => c.my_role === 'teacher') : []

  useEffect(() => {
    cachedGet('/courses/').then(r => setCourses(Array.isArray(r.data) ? r.data : [])).catch(() => {})
    api.get('/users/staff').then(r => setStaffList(Array.isArray(r.data) ? r.data : [])).catch(() => {})
  }, [])

  const fetchEvents = useCallback(async () => {
    try {
      // Fetch the whole visible grid (it includes days of the adjacent months).
      const start = startOfWeek(startOfMonth(currentMonth), { weekStartsOn: 0 }).toISOString()
      const end = endOfWeek(endOfMonth(currentMonth), { weekStartsOn: 0 }).toISOString()
      const { data } = await api.get('/scheduler/events', { params: { start_date: start, end_date: end } })
      return Array.isArray(data) ? data as CalendarEvent[] : []
    } catch (err) {
      toastApiError(err, 'Could not load events')
      return null
    }
  }, [currentMonth])

  const applyEvents = useCallback((list: CalendarEvent[] | null) => {
    if (list) { setEvents(list); setLoadError(false) } else setLoadError(true)
    setLoading(false)
  }, [])

  // Reload when the month changes; a slow response for a previous month is dropped.
  useEffect(() => {
    let cancelled = false
    fetchEvents().then(list => { if (!cancelled) applyEvents(list) })
    return () => { cancelled = true }
  }, [fetchEvents, applyEvents])

  const loadEvents = async () => { setLoading(true); applyEvents(await fetchEvents()) }
  // Changing month refetches (via the effect); show the spinner meanwhile.
  const goToMonth = (d: Date) => { setLoading(true); setCurrentMonth(d) }

  const toLocalInput = (iso: string) => format(new Date(iso), "yyyy-MM-dd'T'HH:mm")

  const openEdit = (ev: CalendarEvent) => {
    setEditing(ev)
    setFormTitle(ev.title)
    setFormType(ev.event_type)
    setFormDesc(ev.description || '')
    setFormLocation(ev.location || '')
    setFormCourseId(ev.course_id || '')
    setFormPersonId(ev.invitee_id || '')
    setFormSemester(ev.semester || 'everyone')
    if (ev.event_type === 'holiday') {
      setFormDate(format(new Date(ev.start_at), 'yyyy-MM-dd'))
    } else {
      setFormStart(toLocalInput(ev.start_at))
      setFormEnd(toLocalInput(ev.end_at))
    }
    setSelectedEvent(null)
    setShowCreate(true)
  }

  const saveEvent = async () => {
    if (!formTitle.trim()) { toast.error('Title is required'); return }

    let startAt: string
    let endAt: string

    if (formType === 'holiday') {
      if (!formDate) { toast.error('Date is required'); return }
      startAt = new Date(formDate + 'T00:00:00').toISOString()
      endAt = new Date(formDate + 'T23:59:59').toISOString()
    } else {
      if (!formStart || !formEnd) { toast.error('Start and end time required'); return }
      if (new Date(formEnd) <= new Date(formStart)) { toast.error('The event must end after it starts'); return }
      startAt = new Date(formStart).toISOString()
      endAt = new Date(formEnd).toISOString()
    }

    setSaving(true)
    try {
      if (editing) {
        await api.patch(`/scheduler/events/${editing.id}`, {
          title: formTitle.trim(),
          event_type: formType,
          start_at: startAt,
          end_at: endAt,
          description: formDesc,
          location: formLocation,
        })
        toast.success('Event updated')
      } else {
        const payload: any = {
          title: formTitle.trim(), event_type: formType,
          start_at: startAt,
          end_at: endAt,
          description: formDesc || null,
          location: formLocation || null,
          course_id: null,
        }

        if (formType === 'holiday') {
          payload.semester = formSemester
          payload.description = formSemester === 'everyone'
            ? `Holiday for entire department${formDesc ? ' - ' + formDesc : ''}`
            : `Holiday for Semester ${formSemester}${formDesc ? ' - ' + formDesc : ''}`
        } else {
          if ((formType === 'meeting' || formType === 'lecture') && formPersonId) {
            const person = staffList.find(s => s.id === formPersonId)
            // The invitee gets a notice and sees the event on their calendar.
            payload.invitee_id = formPersonId
            if (person) {
              const prefix = formType === 'meeting' ? 'Meeting with' : 'Lecture by'
              payload.description = `${prefix} ${person.full_name}${formDesc ? ' - ' + formDesc : ''}`
            }
          }
          if (formType !== 'meeting') payload.course_id = formCourseId || null
        }

        await api.post('/scheduler/events', payload)
        toast.success('Event created')
      }
      setShowCreate(false)
      setEditing(null)
      resetForm()
      void loadEvents()
    } catch (err) {
      toastApiError(err, editing ? 'Failed to update event' : 'Failed to create event')
    } finally {
      setSaving(false)
    }
  }

  const deleteEvent = async (ev: CalendarEvent) => {
    const warn = ev.course_id ? ' Everyone in the course will be notified.' : ''
    if (!window.confirm(`Delete "${ev.title}"?${warn}`)) return
    try {
      await api.delete(`/scheduler/events/${ev.id}`)
      toast.success('Event deleted')
      setSelectedEvent(null)
      void loadEvents()
    } catch (err) {
      toastApiError(err, 'Failed to delete event')
    }
  }

  // Double-click a date → the create form opens pre-filled for that day (9–10 AM).
  const openCreateForDay = (day: Date, hour = 9) => {
    resetForm()
    const start = new Date(day)
    start.setHours(hour, 0, 0, 0)
    const value = format(start, "yyyy-MM-dd'T'HH:mm")
    setFormDate(value.slice(0, 10))
    setFormStart(value)
    setFormEnd(shiftLocal(value, 60))
    setEditing(null)
    setSelectedEvent(null)
    setShowCreate(true)
  }

  // Moving the start moves the end too, keeping the event's length.
  const changeStart = (next: string) => {
    if (!next) return
    const duration = formStart && formEnd ? minutesBetween(formStart, formEnd) : 60
    setFormStart(next)
    setFormEnd(shiftLocal(next, duration > 0 ? duration : 60))
  }

  const resetForm = () => {
    setFormTitle('')
    setFormType(user?.role === 'student' ? 'meeting' : 'lecture')
    setFormStart('')
    setFormEnd('')
    setFormDate('')
    setFormDesc('')
    setFormLocation('')
    setFormCourseId('')
    setFormPersonId('')
    setFormSemester('everyone')
  }

  // Calendar grid
  const monthStart = startOfMonth(currentMonth)
  const monthEnd = endOfMonth(currentMonth)
  const calStart = startOfWeek(monthStart, { weekStartsOn: 0 })
  const calEnd = endOfWeek(monthEnd, { weekStartsOn: 0 })
  const days = eachDayOfInterval({ start: calStart, end: calEnd })

  // Overlap test, so multi-day events show on every day they cover.
  const getEventsForDay = (day: Date) =>
    events.filter(e => new Date(e.start_at) <= endOfDay(day) && new Date(e.end_at) >= startOfDay(day))

  const getEventColor = (eventType: string) => EVENT_COLORS[eventType] || '#9E9E9E'

  // Event type options based on role
  const getEventTypeOptions = () => {
    if (user?.role === 'student') {
      return [
        { value: 'meeting', label: 'Meeting' },
        { value: 'other', label: 'Other' },
      ]
    }
    return [
      { value: 'lecture', label: 'Lecture' },
      { value: 'meeting', label: 'Meeting' },
      { value: 'exam', label: 'Exam' },
      { value: 'holiday', label: 'Holiday' },
      { value: 'other', label: 'Other' },
    ]
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title" style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          Scheduler
          {loading && <Loader2 size={18} className="spin" color="var(--color-text-3)" />}
        </h1>
        <button className="btn btn-primary" onClick={() => openCreateForDay(new Date(), Math.min(new Date().getHours() + 1, 23))}>
          <Plus size={16} /> New Event
        </button>
      </div>

      {/* Color Legend */}
      <div style={{ display: 'flex', gap: 16, marginBottom: 12, flexWrap: 'wrap' }}>
        {Object.entries(EVENT_COLORS).filter(([k]) => k !== 'assignment_due').map(([type, color]) => (
          <div key={type} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
            <div style={{ width: 12, height: 12, borderRadius: 3, background: color }} />
            <span style={{ textTransform: 'capitalize' }}>{type}</span>
          </div>
        ))}
      </div>

      {/* Month Navigation */}
      <div className="flex-between" style={{ marginBottom: 16, gap: 8, flexWrap: 'wrap' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button className="btn btn-ghost btn-icon" onClick={() => goToMonth(subMonths(currentMonth, 1))}>
            <ChevronLeft size={20} />
          </button>
          <h2 style={{ fontSize: 20, minWidth: 'min(200px, 40vw)', textAlign: 'center' }}>
            {format(currentMonth, 'MMMM yyyy')}
          </h2>
          <button className="btn btn-ghost btn-icon" onClick={() => goToMonth(addMonths(currentMonth, 1))}>
            <ChevronRight size={20} />
          </button>
        </div>
        <button className="btn btn-secondary" onClick={() => goToMonth(new Date())}>Today</button>
      </div>

      {loadError && !loading && (
        <div className="card" style={{ padding: 12, marginBottom: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderColor: 'var(--color-danger)' }}>
          <span className="text-small">Couldn't load events for this month.</span>
          <button className="btn btn-secondary btn-sm" onClick={() => void loadEvents()}>Retry</button>
        </div>
      )}

      {/* Calendar Grid */}
      <div className="calendar-grid">
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(d => (
          <div key={d} className="calendar-day-header">{d}</div>
        ))}
        {days.map(day => {
          const dayEvents = getEventsForDay(day)
          return (
            <div key={day.toISOString()}
              className={`calendar-day ${!isSameMonth(day, currentMonth) ? 'other-month' : ''} ${isToday(day) ? 'today' : ''}`}
              onDoubleClick={() => openCreateForDay(day)}
              title={`Double-click to add an event on ${format(day, 'd MMM yyyy')}`}>
              <div className={isToday(day) ? 'day-number' : ''} style={{ fontSize: 13, marginBottom: 4, fontWeight: isToday(day) ? 600 : 400 }}>
                {format(day, 'd')}
              </div>
              {dayEvents.slice(0, 3).map(ev => {
                const color = getEventColor(ev.event_type)
                return (
                  <div key={ev.id} className="event-chip"
                    style={{ background: color + '22', color: color, borderLeft: `3px solid ${color}` }}
                    onClick={() => setSelectedEvent(ev)}
                    onDoubleClick={e => e.stopPropagation()} title={ev.title}>
                    {ev.title}
                  </div>
                )
              })}
              {dayEvents.length > 3 && (
                <div className="text-muted" style={{ fontSize: 10, padding: '0 4px' }}>
                  +{dayEvents.length - 3} more
                </div>
              )}
            </div>
          )
        })}
      </div>

      {/* Event Detail Slide-over */}
      {selectedEvent && (
        <>
          <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.2)', zIndex: 499 }}
            onClick={() => setSelectedEvent(null)} />
          <div className="slideover" style={{ padding: 24 }}>
            <div className="flex-between" style={{ marginBottom: 20 }}>
              <h3>{selectedEvent.title}</h3>
              <div style={{ display: 'flex', gap: 8 }}>
                {selectedEvent.can_edit && (
                  <>
                    <button className="btn btn-ghost btn-icon" onClick={() => openEdit(selectedEvent)} title="Edit event">
                      <Pencil size={17} />
                    </button>
                    <button className="btn btn-ghost btn-icon" onClick={() => deleteEvent(selectedEvent)}
                      title="Delete event" style={{ color: '#DB4437' }}>
                      <Trash2 size={18} />
                    </button>
                  </>
                )}
                <button className="btn btn-ghost btn-icon" onClick={() => setSelectedEvent(null)}>
                  <X size={20} />
                </button>
              </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <span className="text-muted text-small">Type</span>
                <p className="font-medium" style={{ textTransform: 'capitalize', color: getEventColor(selectedEvent.event_type) }}>
                  {selectedEvent.event_type.replace('_', ' ')}
                </p>
              </div>
              <div>
                <span className="text-muted text-small">When</span>
                <p className="font-medium">
                  {selectedEvent.event_type === 'holiday'
                    ? format(new Date(selectedEvent.start_at), 'PPP') + ' (Full Day)'
                    : `${format(new Date(selectedEvent.start_at), 'PPp')} — ${format(new Date(selectedEvent.end_at),
                        startOfDay(new Date(selectedEvent.start_at)).getTime() === startOfDay(new Date(selectedEvent.end_at)).getTime() ? 'p' : 'PPp')}`
                  }
                </p>
              </div>
              {selectedEvent.course_name && (
                <div>
                  <span className="text-muted text-small">Course</span>
                  <p className="font-medium">{selectedEvent.course_name}</p>
                </div>
              )}
              {selectedEvent.location && (
                <div>
                  <span className="text-muted text-small">Location</span>
                  <p className="font-medium">{selectedEvent.location}</p>
                </div>
              )}
              {selectedEvent.description && (
                <div>
                  <span className="text-muted text-small">Description</span>
                  <p>{selectedEvent.description}</p>
                </div>
              )}
              <div>
                <span className="text-muted text-small">Created by</span>
                <p className="font-medium">{selectedEvent.creator_name || 'Unknown'}</p>
              </div>
            </div>
          </div>
        </>
      )}

      {/* Create Event Modal */}
      {showCreate && (
        <div className="modal-overlay" onClick={() => { setShowCreate(false); setEditing(null) }}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editing ? 'Edit Event' : 'New Event'}</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => { setShowCreate(false); setEditing(null) }}><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="input-group">
                <label className="input-label">Title *</label>
                <input className="input" value={formTitle} onChange={e => setFormTitle(e.target.value)} placeholder="Event title" />
              </div>
              <div className="grid-2">
                <div className="input-group">
                  <label className="input-label">Type</label>
                  <select className="input" value={formType} onChange={e => setFormType(e.target.value)} disabled={!!editing && editing.event_type === 'holiday'}>
                    {getEventTypeOptions().map(opt => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </select>
                </div>
                <div className="input-group">
                  {editing ? (
                    <>
                      <label className="input-label">Location</label>
                      <input className="input" value={formLocation} onChange={e => setFormLocation(e.target.value)} placeholder="Room / link" />
                    </>
                  ) : formType === 'meeting' || formType === 'lecture' ? (
                    <>
                      <label className="input-label">{formType === 'lecture' ? 'Teacher' : 'Person'}</label>
                      <select className="input" value={formPersonId} onChange={e => setFormPersonId(e.target.value)}>
                        <option value="">Select {formType === 'lecture' ? 'teacher' : 'person'}...</option>
                        {staffList.filter(s => formType === 'meeting' || s.role === 'teacher').map(s => (
                          <option key={s.id} value={s.id}>
                            {s.full_name} ({s.role})
                          </option>
                        ))}
                      </select>
                      {formType === 'lecture' && postableCourses.length > 0 && (
                        <div style={{ marginTop: 12 }}>
                          <label className="input-label">Course</label>
                          <select className="input" value={formCourseId} onChange={e => setFormCourseId(e.target.value)}>
                            <option value="">None (Personal)</option>
                            {postableCourses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        </div>
                      )}
                    </>
                  ) : formType === 'holiday' ? (
                    <>
                      <label className="input-label">Applies To</label>
                      <select className="input" value={formSemester} onChange={e => setFormSemester(e.target.value)}>
                        <option value="everyone">Everyone (Whole Department)</option>
                        {Array.from({ length: 10 }, (_, i) => (
                          <option key={i + 1} value={String(i + 1)}>Semester {i + 1}</option>
                        ))}
                      </select>
                    </>
                  ) : postableCourses.length > 0 ? (
                    <>
                      <label className="input-label">Course</label>
                      <select className="input" value={formCourseId} onChange={e => setFormCourseId(e.target.value)}>
                        <option value="">None (Personal)</option>
                        {postableCourses.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
                      </select>
                    </>
                  ) : (
                    <>
                      <label className="input-label">Location</label>
                      <input className="input" value={formLocation} onChange={e => setFormLocation(e.target.value)} placeholder="Room / link" />
                    </>
                  )}
                </div>
              </div>

              {/* Date/Time inputs — Holiday gets date-only, others get datetime */}
              {formType === 'holiday' ? (
                <div className="input-group">
                  <label className="input-label">Date *</label>
                  <input className="input" type="date" value={formDate} onChange={e => setFormDate(e.target.value)} />
                </div>
              ) : (
                <>
                  <div className="input-group">
                    <label className="input-label">Start *</label>
                    <div className="sched-when">
                      <input className="input" type="date" aria-label="Start date" value={splitLocal(formStart).date}
                        onChange={e => changeStart(joinLocal(e.target.value, splitLocal(formStart).time || '09:00'))} />
                      <TimeSelect ariaLabel="Start time" value={splitLocal(formStart).time}
                        onChange={t => changeStart(joinLocal(splitLocal(formStart).date || format(new Date(), 'yyyy-MM-dd'), t))} />
                    </div>
                  </div>
                  <div className="input-group">
                    <label className="input-label">End *</label>
                    <div className="sched-when">
                      <input className="input" type="date" aria-label="End date" value={splitLocal(formEnd).date}
                        min={splitLocal(formStart).date || undefined}
                        onChange={e => setFormEnd(joinLocal(e.target.value, splitLocal(formEnd).time || '10:00'))} />
                      <TimeSelect ariaLabel="End time" value={splitLocal(formEnd).time}
                        after={splitLocal(formEnd).date === splitLocal(formStart).date ? splitLocal(formStart).time : undefined}
                        onChange={t => setFormEnd(joinLocal(splitLocal(formEnd).date || splitLocal(formStart).date, t))} />
                    </div>
                  </div>
                </>
              )}

              <div className="input-group">
                <label className="input-label">Description</label>
                <textarea className="input" value={formDesc} onChange={e => setFormDesc(e.target.value)} rows={2} />
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => { setShowCreate(false); setEditing(null) }}>Cancel</button>
              <button className="btn btn-primary" onClick={saveEvent} disabled={saving}>
                {saving ? 'Saving…' : editing ? 'Save Changes' : 'Create Event'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
