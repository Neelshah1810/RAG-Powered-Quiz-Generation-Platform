// ============================================================
// Academix AI — Assignment detail (submit / grade)
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '@/contexts/useAuth'
import api, { toastApiError } from '@/lib/api'
import type { Assignment, Submission } from '@/lib/types'
import { ArrowLeft, ClipboardList, Download, Upload, Eye, FileText } from 'lucide-react'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import FilePreviewModal from '@/components/common/FilePreviewModal'
import { displayFileName } from '@/lib/files'

type AssignmentDetail = Assignment & {
  my_status?: string
  my_submitted_at?: string
  my_points?: number
  my_feedback?: string
  instructions?: string
}

export default function AssignmentPage() {
  const { courseId, assignmentId } = useParams<{ courseId: string; assignmentId: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()

  const [assignment, setAssignment] = useState<AssignmentDetail | null>(null)
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [mySubmission, setMySubmission] = useState<Submission | null>(null)
  const [loading, setLoading] = useState(true)
  const [textResponse, setTextResponse] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewFileName, setPreviewFileName] = useState('')
  const [gradeDrafts, setGradeDrafts] = useState<Record<string, { points: string; feedback: string }>>({})

  const isStaff = user?.role === 'teacher' || user?.role === 'admin'
  const isStudent = user?.role === 'student'

  // Fetch everything the page needs; state is applied separately so the
  // mount effect can drop a stale response (switching assignments quickly).
  const fetchAssignment = useCallback(async () => {
    if (!courseId || !assignmentId) return null
    try {
      const { data } = await api.get(`/classroom/${courseId}/assignments/${assignmentId}`)
      if (isStaff) {
        const subs = await api.get(`/classroom/${courseId}/assignments/${assignmentId}/submissions`)
        return { assignment: data, submissions: Array.isArray(subs.data) ? subs.data : [], mine: null }
      }
      const mine = await api.get(`/classroom/${courseId}/assignments/${assignmentId}/my-submission`)
      return { assignment: data, submissions: null, mine: mine.data || null }
    } catch {
      toast.error('Could not load assignment')
      return null
    }
  }, [courseId, assignmentId, isStaff])

  const applyAssignment = useCallback((result: Awaited<ReturnType<typeof fetchAssignment>>) => {
    if (result) {
      setAssignment(result.assignment)
      if (result.submissions) {
        setSubmissions(result.submissions)
        const drafts: Record<string, { points: string; feedback: string }> = {}
        for (const s of result.submissions) {
          drafts[s.id] = {
            points: s.grade?.points_awarded?.toString() ?? '',
            feedback: s.grade?.feedback_text ?? '',
          }
        }
        setGradeDrafts(drafts)
      } else {
        setMySubmission(result.mine)
        if (result.mine?.text_response) setTextResponse(result.mine.text_response)
      }
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    let cancelled = false
    fetchAssignment().then(r => { if (!cancelled) applyAssignment(r) })
    return () => { cancelled = true }
  }, [fetchAssignment, applyAssignment])

  // Reload after an action: show the spinner again.
  const load = async () => { setLoading(true); applyAssignment(await fetchAssignment()) }

  const submitWork = async () => {
    if (!courseId || !assignmentId) return
    if (!file && !textResponse.trim()) {
      toast.error('Attach a file or type a response')
      return
    }
    setSubmitting(true)
    try {
      const form = new FormData()
      if (file) form.append('file', file)
      if (textResponse.trim()) form.append('text_response', textResponse.trim())
      await api.post(`/classroom/${courseId}/assignments/${assignmentId}/submit`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      toast.success('Submitted')
      setFile(null)
      await load()
    } catch (err: any) {
      toastApiError(err, 'Submission failed')
    }
    setSubmitting(false)
  }

  const unsubmit = async () => {
    if (!courseId || !assignmentId) return
    try {
      await api.post(`/classroom/${courseId}/assignments/${assignmentId}/unsubmit`)
      toast.success('Submission withdrawn')
      setTextResponse('')
      setFile(null)
      await load()
    } catch (err: any) {
      toastApiError(err, 'Could not unsubmit')
    }
  }

  const gradeOne = async (submissionId: string) => {
    if (!courseId) return
    const draft = gradeDrafts[submissionId]
    const raw = (draft?.points ?? '').trim()
    // Number('') is 0 — an empty box must not silently record a zero grade.
    const points = Number(raw)
    const max = assignment?.max_points ?? Infinity
    if (raw === '' || Number.isNaN(points) || points < 0 || points > max) {
      toast.error(`Enter a score between 0 and ${max}`)
      return
    }
    try {
      await api.post(`/classroom/${courseId}/grades`, {
        submission_id: submissionId,
        points_awarded: points,
        feedback_text: draft?.feedback || null,
      })
      toast.success('Grade saved')
      await load()
    } catch (err: any) {
      toastApiError(err, 'Grading failed')
    }
  }

  const downloadSubmission = async (submissionId: string) => {
    try {
      const { data } = await api.get(`/classroom/submissions/${submissionId}/download`)
      if (data.download_url) window.open(data.download_url, '_blank')
      else toast.error('No file attached')
    } catch {
      toast.error('Download failed')
    }
  }

  const previewSubmission = async (submissionId: string, fileName: string) => {
    try {
      const { data } = await api.get(`/classroom/submissions/${submissionId}/download`)
      const url = data.preview_url || data.download_url
      if (url) {
        setPreviewUrl(url)
        setPreviewFileName(fileName || 'Document')
      } else {
        toast.error('Preview not available')
      }
    } catch {
      toast.error('Failed to load preview')
    }
  }

  if (loading) return <div className="skeleton" style={{ height: 360, borderRadius: 12 }} />
  if (!assignment) {
    return (
      <div className="card" style={{ padding: 40, textAlign: 'center' }}>
        <p className="text-muted">Assignment not found</p>
        <button className="btn btn-ghost" onClick={() => navigate(-1)}>Go back</button>
      </div>
    )
  }

  const graded = mySubmission?.status === 'graded' || assignment.my_status === 'graded'
  const submitted = Boolean(mySubmission) && mySubmission!.status !== 'not_submitted'

  return (
    <div style={{ maxWidth: 800, margin: '0 auto' }}>
      <button className="btn btn-ghost" onClick={() => navigate(`/classroom/${courseId}`)}
        style={{ marginBottom: 12, padding: '4px 8px' }}>
        <ArrowLeft size={18} /> Back to course
      </button>

      <div className="card" style={{ padding: 24, marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
          <ClipboardList size={24} color="var(--color-primary)" />
          <div style={{ flex: 1 }}>
            <h1 style={{ fontSize: 22, marginBottom: 6 }}>{assignment.title}</h1>
            <p className="text-muted text-small">
              {assignment.due_at
                ? `Due ${format(new Date(assignment.due_at), 'MMM d, yyyy h:mm a')}`
                : 'No due date'}
              {' · '}{assignment.max_points} pts
            </p>
            {assignment.instructions && (
              <p style={{ marginTop: 14, whiteSpace: 'pre-wrap', lineHeight: 1.6 }}>
                {assignment.instructions}
              </p>
            )}
            {/* Attachments */}
            {assignment.attachment_urls && assignment.attachment_urls.length > 0 && (
              <div style={{ marginTop: 14 }}>
                <p className="text-muted text-small" style={{ marginBottom: 6, fontWeight: 600 }}>Attachments</p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {assignment.attachment_urls.map((url, idx) => {
                    const name = displayFileName(url, `Attachment ${idx + 1}`)
                    return (
                      <div key={idx} style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        background: 'var(--color-surface-2)', borderRadius: 6, padding: '6px 12px',
                      }}>
                        <FileText size={16} color="var(--color-primary)" />
                        <span style={{ flex: 1, fontSize: 13 }}>{name}</span>
                        <button className="btn btn-ghost btn-icon" title="Preview" onClick={async () => {
                          try {
                            const { data } = await api.get(`/classroom/${courseId}/assignments/${assignmentId}/attachments/${idx}/download`)
                            setPreviewUrl(data.preview_url || data.download_url)
                            setPreviewFileName(data.file_name || name)
                          } catch { toast.error('Preview failed') }
                        }}><Eye size={16} /></button>
                        <button className="btn btn-ghost btn-icon" title="Download" onClick={async () => {
                          try {
                            const { data } = await api.get(`/classroom/${courseId}/assignments/${assignmentId}/attachments/${idx}/download`)
                            window.open(data.download_url, '_blank')
                          } catch { toast.error('Download failed') }
                        }}><Download size={16} /></button>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Student turn-in */}
      {isStudent && (
        <div className="card" style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 12 }}>Your work</h3>

          {graded && (
            <div style={{
              padding: 14, borderRadius: 8, marginBottom: 16,
              background: 'linear-gradient(135deg, #E6F4EA, #E8F0FE)',
            }}>
              <p className="font-medium">
                Grade: {assignment.my_points ?? mySubmission?.grade?.points_awarded ?? '—'} / {assignment.max_points}
              </p>
              {(assignment.my_feedback || mySubmission?.grade?.feedback_text) && (
                <p className="text-muted" style={{ marginTop: 6 }}>
                  {assignment.my_feedback || mySubmission?.grade?.feedback_text}
                </p>
              )}
            </div>
          )}

          {submitted && !graded && (
            <div style={{ marginBottom: 16 }}>
              <span className={`badge ${mySubmission?.is_late ? 'badge-yellow' : 'badge-blue'}`} style={{ textTransform: 'capitalize' }}>
                {mySubmission?.is_late ? 'Turned in late' : 'Turned in'}
              </span>
              {mySubmission?.submitted_at && (
                <span className="text-muted text-small" style={{ marginLeft: 8 }}>
                  {format(new Date(mySubmission.submitted_at), 'MMM d, h:mm a')}
                </span>
              )}
              {mySubmission?.file_name && (
                <p style={{ marginTop: 8 }}>
                  File: <strong>{mySubmission.file_name}</strong>{' '}
                  <button className="btn btn-ghost btn-icon" onClick={() => previewSubmission(mySubmission.id, mySubmission.file_name || '')} title="Preview">
                    <Eye size={16} />
                  </button>
                  <button className="btn btn-ghost btn-icon" onClick={() => downloadSubmission(mySubmission.id)} title="Download">
                    <Download size={16} />
                  </button>
                </p>
              )}
              {mySubmission?.text_response && (
                <p style={{ marginTop: 8, whiteSpace: 'pre-wrap' }}>{mySubmission.text_response}</p>
              )}
              <button className="btn btn-secondary" style={{ marginTop: 12 }} onClick={unsubmit}>
                Unsubmit
              </button>
            </div>
          )}

          {/* Turned-in work is shown above with Unsubmit (Google Classroom
              behaviour); the form only appears when there is nothing turned in. */}
          {!graded && !submitted && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="input-group">
                <label className="input-label">Written response</label>
                <textarea className="input" rows={4} value={textResponse}
                  onChange={e => setTextResponse(e.target.value)}
                  placeholder="Type your answer..." />
              </div>
              {assignment.allow_hand_in !== false && (
                <div className="input-group">
                  <label className="input-label">Attach file (optional)</label>
                  <input type="file" className="input" onChange={e => setFile(e.target.files?.[0] || null)} />
                </div>
              )}
              <button className="btn btn-primary" onClick={submitWork}
                disabled={submitting || (!file && !textResponse.trim())}>
                <Upload size={16} /> {submitting ? 'Turning in…' : 'Turn in'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Teacher grading list */}
      {isStaff && (
        <div className="card" style={{ padding: 24 }}>
          <h3 style={{ marginBottom: 16 }}>
            Student work ({submissions.filter(s => s.status !== 'not_submitted').length} submitted)
          </h3>
          {submissions.length === 0 ? (
            <p className="text-muted">No enrolled students yet</p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {submissions.map(s => (
                <div key={s.id || s.student_id} style={{
                  padding: 16, borderRadius: 10,
                  border: '1px solid var(--color-border)',
                }}>
                  <div className="flex-between" style={{ marginBottom: 8 }}>
                    <div>
                      <div className="font-medium">{s.student_name || 'Student'}</div>
                      <div className="text-muted text-small">{s.student_email}</div>
                    </div>
                    <div style={{ display: 'flex', gap: 6 }}>
                      {s.is_late && <span className="badge badge-yellow">Late</span>}
                      <span className={`badge ${s.status === 'graded' ? 'badge-green' : s.status === 'not_submitted' ? 'badge-gray' : 'badge-blue'}`} style={{ textTransform: 'capitalize' }}>
                        {s.status === 'late' ? 'submitted' : s.status.replace('_', ' ')}
                      </span>
                    </div>
                  </div>

                  {s.status === 'not_submitted' ? (
                    <p className="text-muted text-small">Not submitted</p>
                  ) : (
                    <>
                      {s.text_response && (
                        <p style={{ marginBottom: 8, whiteSpace: 'pre-wrap' }}>{s.text_response}</p>
                      )}
                      {s.file_url && (
                        <div style={{ marginBottom: 10 }}>
                          <button className="btn btn-ghost" onClick={() => previewSubmission(s.id!, s.file_name || '')} title="Preview">
                            <Eye size={14} /> Preview file
                          </button>
                          <button className="btn btn-ghost" onClick={() => downloadSubmission(s.id!)} title="Download">
                            <Download size={14} /> {s.file_name || 'Download file'}
                          </button>
                        </div>
                      )}
                      <div className="grid-2" style={{ gap: 10 }}>
                        <div className="input-group">
                          <label className="input-label">Points (max {assignment.max_points})</label>
                          <input className="input" type="number" min={0} max={assignment.max_points} step={0.5}
                            value={gradeDrafts[s.id]?.points ?? ''}
                            onChange={e => setGradeDrafts(prev => ({
                              ...prev,
                              [s.id]: { ...prev[s.id], points: e.target.value, feedback: prev[s.id]?.feedback ?? '' },
                            }))} />
                        </div>
                        <div className="input-group">
                          <label className="input-label">Feedback</label>
                          <input className="input"
                            value={gradeDrafts[s.id]?.feedback ?? ''}
                            onChange={e => setGradeDrafts(prev => ({
                              ...prev,
                              [s.id]: { ...prev[s.id], feedback: e.target.value, points: prev[s.id]?.points ?? '' },
                            }))} />
                        </div>
                      </div>
                      <button className="btn btn-primary" style={{ marginTop: 10 }}
                        onClick={() => gradeOne(s.id)}>
                        Save grade
                      </button>
                    </>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* File Preview Modal */}
      {previewUrl && (
        <FilePreviewModal 
          url={previewUrl} 
          fileName={previewFileName} 
          onClose={() => setPreviewUrl(null)} 
        />
      )}
    </div>
  )
}
