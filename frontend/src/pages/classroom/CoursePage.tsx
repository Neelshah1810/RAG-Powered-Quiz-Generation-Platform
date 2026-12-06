// ============================================================
// Academix AI — Course Page
// Google Classroom parity: Stream / Classwork / People tabs
// Multi-file Drag & Drop Uploads + Course-wide Material Re-indexing
// ============================================================
import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/useAuth'
import api, { toastApiError, apiErrorMessage } from '@/lib/api'
import type { Course, StreamItem, Material, Assignment, Enrollment } from '@/lib/types'
import { ArrowLeft, Upload, Plus, FileText, ClipboardList, Clock, Download, RefreshCw, X, CheckCircle2, AlertCircle, Trash2, BookOpen, Eye, Pencil } from 'lucide-react'
import { format } from 'date-fns'
import toast from 'react-hot-toast'
import FilePreviewModal from '@/components/common/FilePreviewModal'
import { displayFileName } from '@/lib/files'

type Tab = 'stream' | 'classwork' | 'my-materials' | 'people'

interface BatchFileItem {
  file: File
  title: string
  sourceType: string
  examType: string
  year: string
  status: 'idle' | 'uploading' | 'done' | 'error'
}

function statusBadgeClass(status?: string) {
  if (status === 'indexed') return 'badge-green'
  if (status === 'failed') return 'badge-red'
  if (status === 'processing' || status === 'pending') return 'badge-yellow'
  return 'badge-gray'
}

function statusLabel(m: Material) {
  const status = m.ingestion_status || 'not_indexed'
  if (status === 'indexed') {
    const n = m.chunk_count || 0
    return n ? `indexed · ${n} chunks` : 'indexed'
  }
  if (status === 'processing') return 'indexing…'
  if (status === 'pending') return 'queued'
  if (status === 'failed') return 'failed'
  return status.replace('_', ' ')
}

export default function CoursePage() {
  const { courseId } = useParams<{ courseId: string }>()
  const { user } = useAuth()
  const navigate = useNavigate()
  const [course, setCourse] = useState<Course | null>(null)
  const [tab, setTab] = useState<Tab>('stream')
  const [stream, setStream] = useState<StreamItem[]>([])
  const [materials, setMaterials] = useState<Material[]>([])
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [people, setPeople] = useState<Enrollment[]>([])
  const [loading, setLoading] = useState(true)
  const [courseLoadFailed, setCourseLoadFailed] = useState(false)
  const [reindexingIds, setReindexingIds] = useState<Record<string, boolean>>({})
  const [reindexingAll, setReindexingAll] = useState(false)
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null)

  // Student personal materials
  const [studentMaterials, setStudentMaterials] = useState<any[]>([])
  const [showStudentUpload, setShowStudentUpload] = useState(false)
  const [studentUploadFile, setStudentUploadFile] = useState<File | null>(null)
  const [studentUploadTitle, setStudentUploadTitle] = useState('')
  const [studentUploading, setStudentUploading] = useState(false)
  const studentFileRef = useRef<HTMLInputElement | null>(null)

  const [showUpload, setShowUpload] = useState(false)
  const [showAssignment, setShowAssignment] = useState(false)
  const [showAnnounce, setShowAnnounce] = useState(false)

  const [announceText, setAnnounceText] = useState('')
  const [assignTitle, setAssignTitle] = useState('')
  const [assignInstructions, setAssignInstructions] = useState('')
  const [assignDue, setAssignDue] = useState('')
  const [assignPoints, setAssignPoints] = useState(100)
  const [assignAllowHandIn, setAssignAllowHandIn] = useState(false)
  // Assignment being edited in the modal (null = creating).
  const [editingAssignment, setEditingAssignment] = useState<Assignment | null>(null)
  const [savingAssignment, setSavingAssignment] = useState(false)
  const [assignAttachments, setAssignAttachments] = useState<{file_url: string; file_name: string; preview_url: string; download_url: string}[]>([])
  const [assignAttachUploading, setAssignAttachUploading] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewFileName, setPreviewFileName] = useState('')

  // Drag and drop / Batch Upload states
  const [selectedFiles, setSelectedFiles] = useState<BatchFileItem[]>([])
  const [isDragOver, setIsDragOver] = useState(false)
  const [batchUploading, setBatchUploading] = useState(false)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const refreshMaterials = useCallback(async () => {
    if (!courseId) return [] as Material[]
    const { data } = await api.get(`/classroom/${courseId}/materials`)
    const list = (data || []) as Material[]
    setMaterials(list)
    return list
  }, [courseId])

  const refreshStudentMaterials = useCallback(async () => {
    if (!courseId) return []
    try {
      const { data } = await api.get(`/classroom/${courseId}/student-materials`)
      const list = data || []
      setStudentMaterials(list)
      return list
    } catch { return [] }
  }, [courseId])

  useEffect(() => {
    if (!courseId) return
    const load = async () => {
      // Independent requests: one failing must not blank the others.
      const [c, s, m, a, p] = await Promise.allSettled([
        api.get(`/courses/${courseId}`),
        api.get(`/classroom/${courseId}/stream`),
        api.get(`/classroom/${courseId}/materials`),
        api.get(`/classroom/${courseId}/assignments`),
        api.get(`/courses/${courseId}/enrollments`),
      ])
      const list = (r: PromiseSettledResult<any>) =>
        r.status === 'fulfilled' && Array.isArray(r.value.data) ? r.value.data : []
      if (c.status === 'fulfilled' && c.value.data?.id) {
        setCourse(c.value.data)
        setCourseLoadFailed(false)
      } else {
        setCourseLoadFailed(true)
      }
      setStream(list(s))
      setMaterials(list(m))
      setAssignments(list(a))
      setPeople(list(p))
      if ([s, m, a, p].some(r => r.status === 'rejected') && c.status === 'fulfilled') {
        toast.error('Some parts of this course could not be loaded. Refresh to try again.', { id: 'course-partial' })
      }
      // Load student personal materials
      await refreshStudentMaterials()
      setLoading(false)
    }
    load()
  }, [courseId, refreshStudentMaterials])

  const needsPoll = materials.some(m =>
    m.ingestion_status === 'pending' || m.ingestion_status === 'processing'
  ) || Object.keys(reindexingIds).length > 0 || reindexingAll
    || studentMaterials.some(sm => sm.status === 'pending' || sm.status === 'processing')

  useEffect(() => {
    if (!needsPoll || !courseId) {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
      return
    }

    if (pollRef.current) return

    pollRef.current = setInterval(async () => {
      try {
        const list = await refreshMaterials()
        await refreshStudentMaterials()
        const stillBusy = list.some(m =>
          m.ingestion_status === 'pending' || m.ingestion_status === 'processing'
        )
        const studentBusy = studentMaterials.some(sm =>
          sm.status === 'pending' || sm.status === 'processing'
        )
        if (!stillBusy && !studentBusy) {
          setReindexingIds({})
          setReindexingAll(false)
          const failed = list.filter(m => m.ingestion_status === 'failed')
          if (failed.length) {
            toast.error(`${failed.length} material(s) failed to index`)
          } else {
            toast.success('All materials indexed successfully')
          }
        }
      } catch { /* keep polling */ }
    }, 2500)

    return () => {
      if (pollRef.current) {
        clearInterval(pollRef.current)
        pollRef.current = null
      }
    }
  }, [needsPoll, courseId, refreshMaterials, refreshStudentMaterials, studentMaterials])

  const handleFilesAdded = (files: FileList | File[]) => {
    const arr = Array.from(files)
    if (arr.length === 0) return
    const newItems: BatchFileItem[] = arr.map(f => ({
      file: f,
      title: f.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' '),
      sourceType: 'notes',
      examType: 'internal',
      year: String(new Date().getFullYear()),
      status: 'idle',
    }))
    setSelectedFiles(prev => [...prev, ...newItems])
  }

  const removeFileFromQueue = (index: number) => {
    setSelectedFiles(prev => prev.filter((_, i) => i !== index))
  }

  const updateQueueItem = (index: number, field: keyof BatchFileItem, value: any) => {
    setSelectedFiles(prev =>
      prev.map((item, i) => (i === index ? { ...item, [field]: value } : item))
    )
  }

  const uploadBatchMaterials = async () => {
    if (selectedFiles.length === 0) return
    setBatchUploading(true)
    let successCount = 0

    for (let i = 0; i < selectedFiles.length; i++) {
      const item = selectedFiles[i]
      if (item.status === 'done') continue

      setSelectedFiles(prev =>
        prev.map((f, idx) => (idx === i ? { ...f, status: 'uploading' } : f))
      )

      const form = new FormData()
      form.append('file', item.file)
      form.append('title', item.title || item.file.name)
      form.append('source_type', item.sourceType)
      if (item.sourceType === 'pyq') {
        form.append('exam_type', item.examType)
        if (item.year) form.append('year', item.year)
      }

      try {
        await api.post(`/classroom/${courseId}/materials`, form, {
          headers: { 'Content-Type': 'multipart/form-data' },
        })
        setSelectedFiles(prev =>
          prev.map((f, idx) => (idx === i ? { ...f, status: 'done' } : f))
        )
        successCount++
      } catch (err: any) {
        setSelectedFiles(prev =>
          prev.map((f, idx) => (idx === i ? { ...f, status: 'error' } : f))
        )
        toast.error(`Failed to upload ${item.file.name}: ${apiErrorMessage(err, 'Error')}`)
      }
    }

    setBatchUploading(false)
    if (successCount > 0) {
      toast.success(`Successfully uploaded ${successCount} file(s) for RAG indexing`)
      await refreshMaterials()
      setShowUpload(false)
      setSelectedFiles([])
    }
  }

  const reindexAllMaterials = async () => {
    if (!courseId) return
    setReindexingAll(true)
    setMaterials(prev => prev.map(m => ({ ...m, ingestion_status: 'processing' })))
    try {
      await api.post(`/rag/courses/${courseId}/reindex-all`)
      toast.success('Started full re-indexing of all course materials!')
      await refreshMaterials()
    } catch (err: any) {
      setReindexingAll(false)
      toastApiError(err, 'Re-indexing failed')
      await refreshMaterials()
    }
  }

  const postAnnouncement = async () => {
    if (!announceText.trim()) return
    try {
      await api.post(`/classroom/${courseId}/announcements`, {
        course_id: courseId, text: announceText.trim()
      })
      toast.success('Announcement posted')
      setAnnounceText('')
      setShowAnnounce(false)
      const s = await api.get(`/classroom/${courseId}/stream`)
      setStream(Array.isArray(s.data) ? s.data : [])
    } catch (err) { toastApiError(err, 'Failed to post') }
  }

  const deleteAnnouncement = async (item: StreamItem) => {
    if (!window.confirm('Delete this announcement?')) return
    try {
      await api.delete(`/classroom/${courseId}/announcements/${item.id}`)
      setStream(st => st.filter(x => !(x.type === 'announcement' && x.id === item.id)))
      toast.success('Announcement deleted')
    } catch (err) { toastApiError(err, 'Could not delete announcement') }
  }

  const resetAssignmentForm = () => {
    setEditingAssignment(null)
    setAssignTitle(''); setAssignInstructions(''); setAssignDue(''); setAssignPoints(100); setAssignAllowHandIn(false); setAssignAttachments([])
  }

  const openCreateAssignment = () => { resetAssignmentForm(); setShowAssignment(true) }

  const openEditAssignment = (a: Assignment) => {
    setEditingAssignment(a)
    setAssignTitle(a.title)
    setAssignInstructions(a.instructions || '')
    setAssignDue(a.due_at ? format(new Date(a.due_at), "yyyy-MM-dd'T'HH:mm") : '')
    setAssignPoints(a.max_points)
    setAssignAllowHandIn(Boolean(a.allow_hand_in))
    setAssignAttachments((a.attachment_urls || []).map(url => ({
      file_url: url, file_name: displayFileName(url), preview_url: '', download_url: '',
    })))
    setShowAssignment(true)
  }

  const reloadAssignments = async () => {
    const [a, s] = await Promise.allSettled([
      api.get(`/classroom/${courseId}/assignments`),
      api.get(`/classroom/${courseId}/stream`),
    ])
    if (a.status === 'fulfilled' && Array.isArray(a.value.data)) setAssignments(a.value.data)
    if (s.status === 'fulfilled' && Array.isArray(s.value.data)) setStream(s.value.data)
  }

  const saveAssignment = async () => {
    if (!assignTitle.trim()) return
    if (!Number.isFinite(assignPoints) || assignPoints < 1 || assignPoints > 1000) {
      toast.error('Max points must be between 1 and 1000')
      return
    }
    // datetime-local has no timezone: convert the teacher's local time to UTC,
    // otherwise the deadline shifts by their UTC offset.
    const dueIso = assignDue ? new Date(assignDue).toISOString() : null
    const body = {
      title: assignTitle.trim(),
      instructions: assignInstructions,
      max_points: assignPoints,
      allow_hand_in: assignAllowHandIn,
      attachment_urls: assignAttachments.map(a => a.file_url),
    }
    setSavingAssignment(true)
    try {
      if (editingAssignment) {
        await api.patch(`/classroom/${courseId}/assignments/${editingAssignment.id}`, {
          ...body,
          ...(dueIso ? { due_at: dueIso } : { clear_due_date: Boolean(editingAssignment.due_at) }),
        })
        toast.success('Assignment updated')
      } else {
        await api.post(`/classroom/${courseId}/assignments`, { ...body, due_at: dueIso })
        toast.success('Assignment created')
      }
      setShowAssignment(false)
      resetAssignmentForm()
      await reloadAssignments()
    } catch (err) {
      toastApiError(err, editingAssignment ? 'Failed to update assignment' : 'Failed to create assignment')
    } finally {
      setSavingAssignment(false)
    }
  }

  const deleteAssignment = async (a: Assignment) => {
    if (!window.confirm(`Delete "${a.title}"? All submissions and grades for it will be deleted too. This cannot be undone.`)) return
    try {
      await api.delete(`/classroom/${courseId}/assignments/${a.id}`)
      setAssignments(list => list.filter(x => x.id !== a.id))
      setStream(st => st.filter(x => !(x.type === 'assignment' && x.id === a.id)))
      toast.success('Assignment deleted')
    } catch (err) { toastApiError(err, 'Could not delete assignment') }
  }

  const uploadAssignAttachment = async (file: File) => {
    setAssignAttachUploading(true)
    try {
      const form = new FormData()
      form.append('file', file)
      const { data } = await api.post(`/classroom/${courseId}/assignments/upload-attachment`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      setAssignAttachments(prev => [...prev, data])
      toast.success(`Attached: ${data.file_name}`)
    } catch {
      toast.error('Failed to upload attachment')
    }
    setAssignAttachUploading(false)
  }

  const downloadMaterial = async (materialId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const { data } = await api.get(`/classroom/${courseId}/materials/${materialId}/download`)
      if (data.download_url) {
        window.open(data.download_url, '_blank')
      } else {
        toast.error(data.error || 'Download not available')
      }
    } catch {
      toast.error('Failed to get download link')
    }
  }

  const previewMaterial = async (materialId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    try {
      const { data } = await api.get(`/classroom/${courseId}/materials/${materialId}/download`)
      const url = data.preview_url || data.download_url
      if (url) {
        setPreviewUrl(url)
        setPreviewFileName(data.file_name || 'Document')
      } else {
        toast.error(data.error || 'Preview not available')
      }
    } catch {
      toast.error('Failed to load preview')
    }
  }

  const deleteMaterial = async (materialId: string, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!confirm('Are you sure you want to delete this material? It will also be removed from the AI knowledge base.')) return
    try {
      await api.delete(`/classroom/${courseId}/materials/${materialId}`)
      toast.success('Material deleted successfully')
      await refreshMaterials()
    } catch {
      toast.error('Failed to delete material')
    }
  }

  const reindexMaterial = async (m: Material, e: React.MouseEvent) => {
    e.stopPropagation()
    if (!m.document_id) {
      toast.error('This material has no RAG document yet — re-upload it')
      return
    }
    setReindexingIds(prev => ({ ...prev, [m.id]: true }))
    setMaterials(prev => prev.map(row =>
      row.id === m.id
        ? { ...row, ingestion_status: 'processing', ingestion_error: undefined }
        : row
    ))
    try {
      await api.post(`/rag/documents/${m.document_id}/reindex`)
      toast.success(`Re-indexing “${m.title}”…`)
      await refreshMaterials()
    } catch (err: any) {
      setReindexingIds(prev => {
        const next = { ...prev }
        delete next[m.id]
        return next
      })
      toastApiError(err, 'Reindex failed')
      await refreshMaterials()
    }
  }

  const isTeacher = user?.role === 'teacher' || user?.role === 'admin'
  const isStudent = user?.role === 'student'

  const uploadStudentMaterial = async () => {
    if (!studentUploadFile || !courseId) return
    setStudentUploading(true)
    const form = new FormData()
    form.append('file', studentUploadFile)
    form.append('title', studentUploadTitle || studentUploadFile.name)
    try {
      await api.post(`/classroom/${courseId}/student-materials`, form, {
        headers: { 'Content-Type': 'multipart/form-data' },
      })
      toast.success('Personal material uploaded! Indexing for RAG…')
      setShowStudentUpload(false)
      setStudentUploadFile(null)
      setStudentUploadTitle('')
      await refreshStudentMaterials()
    } catch (err: any) {
      toastApiError(err, 'Upload failed')
    }
    setStudentUploading(false)
  }

  const downloadStudentMaterial = async (docId: string) => {
    try {
      const { data } = await api.get(`/classroom/${courseId}/student-materials/${docId}/download`)
      if (data.download_url) {
        window.open(data.download_url, '_blank')
      } else {
        toast.error('Download not available')
      }
    } catch {
      toast.error('Failed to get download link')
    }
  }

  const previewStudentMaterial = async (docId: string, fileName: string) => {
    try {
      const { data } = await api.get(`/classroom/${courseId}/student-materials/${docId}/download`)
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

  const deleteStudentMaterial = async (docId: string) => {
    if (!confirm('Delete this personal material? Its RAG chunks will also be removed.')) return
    try {
      await api.delete(`/classroom/${courseId}/student-materials/${docId}`)
      toast.success('Material deleted')
      await refreshStudentMaterials()
    } catch {
      toast.error('Failed to delete material')
    }
  }

  const indexingCount = materials.filter(m =>
    m.ingestion_status === 'pending' || m.ingestion_status === 'processing' || reindexingIds[m.id] || reindexingAll
  ).length

  if (loading) return <div className="skeleton" style={{ height: 400, borderRadius: 12 }} />

  if (courseLoadFailed || !course) {
    return (
      <div className="card flex-center" style={{ padding: 48, flexDirection: 'column', gap: 12, maxWidth: 560, margin: '40px auto' }}>
        <h3>This course couldn't be opened</h3>
        <p className="text-muted" style={{ textAlign: 'center' }}>It may not exist, you may not be enrolled, or the server is unreachable.</p>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={() => navigate('/classroom')}>Back to Classroom</button>
          <button className="btn btn-primary" onClick={() => window.location.reload()}>Retry</button>
        </div>
      </div>
    )
  }

  return (
    <div>
      {/* Banner */}
      <div className="banner-art" style={{
        background: course?.banner_color || '#4285F4',
        borderRadius: 12,
        padding: '24px 28px',
        color: 'white',
        marginBottom: 24,
      }}>
        <button className="btn btn-ghost" onClick={() => navigate('/classroom')}
          style={{ color: 'white', marginBottom: 8, padding: '4px 8px' }}>
          <ArrowLeft size={18} /> Back
        </button>
        <h1 style={{ color: 'white', fontSize: 24 }}>{course?.name}</h1>
        <p style={{ opacity: 0.85, marginTop: 4 }}>
          {course?.code} {course?.department_name ? `· ${course.department_name}` : ''}
        </p>
      </div>

      <div className="tabs" style={{ marginBottom: 24 }}>
        {(isStudent
          ? (['stream', 'classwork', 'my-materials', 'people'] as Tab[])
          : (['stream', 'classwork', 'people'] as Tab[])
        ).map(t => (
          <div key={t} className={`tab ${tab === t ? 'active' : ''}`} onClick={() => setTab(t)}
            style={{ textTransform: 'capitalize' }}>{t === 'my-materials' ? 'My Study Materials' : t}</div>
        ))}
      </div>

      {tab === 'stream' && (
        <div style={{ maxWidth: 720, margin: '0 auto' }}>
          {isTeacher && (
            <div className="card" style={{ padding: 16, marginBottom: 16 }}>
              {showAnnounce ? (
                <div>
                  <textarea className="input" value={announceText}
                    onChange={e => setAnnounceText(e.target.value)}
                    placeholder="Share something with your class..." rows={3} autoFocus />
                  <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                    <button className="btn btn-ghost" onClick={() => setShowAnnounce(false)}>Cancel</button>
                    <button className="btn btn-primary" onClick={postAnnouncement}>Post</button>
                  </div>
                </div>
              ) : (
                <div onClick={() => setShowAnnounce(true)} style={{
                  padding: '10px 16px', borderRadius: 24, background: 'var(--color-surface-2)',
                  cursor: 'text', color: 'var(--color-text-3)',
                }}>
                  Announce something to your class...
                </div>
              )}
            </div>
          )}

          {stream.map(item => (
            <div key={item.id} className="stream-item" style={{ marginBottom: 12 }}>
              <div className="avatar">
                {item.author_name ? item.author_name.trim().charAt(0).toUpperCase() : (user?.full_name ? user.full_name.trim().charAt(0).toUpperCase() : 'U')}
              </div>
              <div style={{ flex: 1 }}>
                <div className="flex-between">
                  <span className="font-medium">{item.author_name || user?.full_name || 'User'}</span>
                  <span className="text-muted text-small">
                    {item.created_at ? format(new Date(item.created_at), 'MMM d, h:mm a') : ''}
                  </span>
                </div>
                {item.type === 'announcement' && (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 6 }}>
                    <p style={{ flex: 1, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{item.text}</p>
                    {isTeacher && (
                      <button className="btn btn-ghost btn-icon" title="Delete announcement"
                        style={{ color: 'var(--color-danger)', width: 30, height: 30, padding: 0 }}
                        onClick={() => void deleteAnnouncement(item)}>
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                )}
                {item.type === 'material' && (
                  <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8 }}>
                    <FileText size={16} color="var(--color-primary)" />
                    <span>Posted new material: <strong>{item.title}</strong></span>
                  </div>
                )}
                {item.type === 'assignment' && (
                  <div style={{ marginTop: 6 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <ClipboardList size={16} color="var(--color-primary)" />
                      <span>Posted new assignment: <strong>{item.title}</strong></span>
                    </div>
                    {item.due_at && (
                      <span className="text-muted text-small" style={{ display: 'flex', alignItems: 'center', gap: 4, marginTop: 4 }}>
                        <Clock size={12} /> Due {format(new Date(item.due_at), 'MMM d, h:mm a')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          ))}
          {stream.length === 0 && <p className="text-muted" style={{ textAlign: 'center', padding: 40 }}>No activity yet</p>}
        </div>
      )}

      {tab === 'classwork' && (
        <div style={{ maxWidth: 780, margin: '0 auto' }}>
          {isTeacher && (
            <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
              <button className="btn btn-primary" onClick={openCreateAssignment}>
                <Plus size={16} /> Assignment
              </button>
              <button className="btn btn-secondary" onClick={() => setShowUpload(true)}>
                <Upload size={16} /> Upload Material (Multi / Drag & Drop)
              </button>
              <button
                className="btn btn-secondary"
                onClick={reindexAllMaterials}
                disabled={reindexingAll || materials.length === 0}
                title="Re-index all course materials for RAG vector search"
              >
                <RefreshCw size={16} className={reindexingAll ? 'spin' : ''} /> Re-index All Course Material
              </button>

              {indexingCount > 0 && (
                <span className="badge badge-yellow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <RefreshCw size={12} className="spin" />
                  Indexing {indexingCount} file{indexingCount === 1 ? '' : 's'}…
                </span>
              )}
            </div>
          )}

          <h3 style={{ marginBottom: 12 }}>Assignments</h3>
          {assignments.map(a => (
            <div key={a.id} className="card" style={{ padding: 16, marginBottom: 8 }}>
              <div className="flex-between" style={{ cursor: 'pointer' }}
                onClick={() => navigate(`/classroom/${courseId}/assignment/${a.id}`)}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <ClipboardList size={20} color="var(--color-primary)" />
                  <div>
                    <div className="font-medium">{a.title}</div>
                    <div className="text-muted text-small">
                      {a.due_at ? `Due ${format(new Date(a.due_at), 'MMM d, h:mm a')}` : 'No due date'} · {a.max_points} pts
                      {a.allow_hand_in && <span className="badge badge-blue" style={{ marginLeft: 8, fontSize: 11 }}>Hand-in</span>}
                    </div>
                  </div>
                </div>
                {isTeacher && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={e => e.stopPropagation()}>
                    <span className="badge badge-blue">{a.submission_count || 0} submitted</span>
                    <button className="btn btn-ghost btn-icon" title="Edit assignment" onClick={() => openEditAssignment(a)}>
                      <Pencil size={15} />
                    </button>
                    <button className="btn btn-ghost btn-icon" title="Delete assignment" style={{ color: 'var(--color-danger)' }}
                      onClick={() => void deleteAssignment(a)}>
                      <Trash2 size={15} />
                    </button>
                  </div>
                )}
              </div>
              {/* Attachment list */}
              {a.attachment_urls && a.attachment_urls.length > 0 && (
                <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {a.attachment_urls.map((url, idx) => {
                    const name = displayFileName(url, `Attachment ${idx + 1}`)
                    return (
                      <div key={idx} style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        background: 'var(--color-surface-2)', borderRadius: 6, padding: '5px 10px',
                      }}>
                        <FileText size={14} color="var(--color-primary)" />
                        <span style={{ flex: 1, fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</span>
                        <button className="btn btn-ghost btn-icon" title="Preview" onClick={async (e) => {
                          e.stopPropagation()
                          try {
                            const { data } = await api.get(`/classroom/${courseId}/assignments/${a.id}/attachments/${idx}/download`)
                            setPreviewUrl(data.preview_url || data.download_url)
                            setPreviewFileName(data.file_name || name)
                          } catch { toast.error('Preview failed') }
                        }}><Eye size={14} /></button>
                        <button className="btn btn-ghost btn-icon" title="Download" onClick={async (e) => {
                          e.stopPropagation()
                          try {
                            const { data } = await api.get(`/classroom/${courseId}/assignments/${a.id}/attachments/${idx}/download`)
                            window.open(data.download_url, '_blank')
                          } catch { toast.error('Download failed') }
                        }}><Download size={14} /></button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          ))}

          <h3 style={{ margin: '24px 0 12px' }}>Course Material & RAG Corpus</h3>
          {materials.length === 0 && (
            <p className="text-muted" style={{ marginBottom: 16 }}>No materials uploaded yet</p>
          )}
          {materials.map(m => {
            const busy = Boolean(reindexingIds[m.id])
              || m.ingestion_status === 'pending'
              || m.ingestion_status === 'processing'
              || reindexingAll
            return (
              <div key={m.id} className="card" style={{ padding: 16, marginBottom: 8 }}>
                <div className="flex-between" style={{ gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <FileText size={20} color="#0F9D58" />
                    <div style={{ minWidth: 0 }}>
                      <div className="font-medium">{m.title}</div>
                      <div className="text-muted text-small" style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {m.file_name}
                        {m.source_type ? ` · ${m.source_type}` : ''}
                        {m.source_type === 'pyq' && m.exam_type ? ` (${m.exam_type})` : ''}
                      </div>
                      {m.ingestion_status === 'failed' && m.ingestion_error && (
                        <div className="text-small" style={{ color: 'var(--color-danger)', marginTop: 4 }}>
                          {m.ingestion_error}
                        </div>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span
                      className={`badge ${statusBadgeClass(busy && m.ingestion_status !== 'failed' ? 'processing' : m.ingestion_status)}`}
                      title={m.ingestion_error || m.ingestion_status || ''}
                    >
                      {busy && m.ingestion_status !== 'failed' ? 'indexing…' : statusLabel(m)}
                    </span>
                    {isTeacher && m.document_id && (
                      <button
                        className="btn btn-ghost btn-icon"
                        onClick={(e) => reindexMaterial(m, e)}
                        disabled={busy}
                        title="Re-index file for RAG"
                      >
                        <RefreshCw size={18} className={busy ? 'spin' : undefined} />
                      </button>
                    )}
                    <button className="btn btn-ghost btn-icon" onClick={(e) => previewMaterial(m.id, e)} title="Preview">
                      <Eye size={18} />
                    </button>
                    <button className="btn btn-ghost btn-icon" onClick={(e) => downloadMaterial(m.id, e)} title="Download">
                      <Download size={18} />
                    </button>
                    {isTeacher && (
                      <button className="btn btn-ghost btn-icon" onClick={(e) => deleteMaterial(m.id, e)} title="Delete" style={{ color: 'var(--color-danger)' }}>
                        <Trash2 size={18} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* ── My Study Materials tab (student-only) ────────────── */}
      {tab === 'my-materials' && isStudent && (
        <div style={{ maxWidth: 720, margin: '0 auto' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
            <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <BookOpen size={20} color="#7B61FF" />
              My Study Materials
            </h3>
            <button className="btn btn-secondary" onClick={() => setShowStudentUpload(true)}>
              <Upload size={16} /> Upload Personal Material
            </button>
          </div>
          <p className="text-muted text-small" style={{ marginBottom: 16 }}>
            Private to you — upload your own notes, references, or PDFs. They'll be available in your RAG chat for this course.
          </p>
          {studentMaterials.length === 0 && (
            <div className="card" style={{ padding: 32, textAlign: 'center' }}>
              <BookOpen size={36} color="var(--color-text-3)" style={{ marginBottom: 10 }} />
              <p className="text-muted">No personal materials yet. Upload your notes to use them in AI chat!</p>
            </div>
          )}
          {studentMaterials.map(sm => {
            const smBusy = sm.status === 'pending' || sm.status === 'processing'
            return (
              <div key={sm.id} className="card" style={{ padding: 16, marginBottom: 8 }}>
                <div className="flex-between" style={{ gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                    <FileText size={20} color="#7B61FF" />
                    <div style={{ minWidth: 0 }}>
                      <div className="font-medium">{sm.file_name}</div>
                      <div className="text-muted text-small">
                        {sm.file_size ? `${(sm.file_size / 1024).toFixed(1)} KB` : ''}
                        {sm.chunk_count ? ` · ${sm.chunk_count} chunks` : ''}
                      </div>
                      {sm.status === 'failed' && sm.error_message && (
                        <div className="text-small" style={{ color: 'var(--color-danger)', marginTop: 4 }}>
                          {sm.error_message}
                        </div>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                    <span className={`badge ${statusBadgeClass(smBusy ? 'processing' : (sm.status === 'indexed' ? 'indexed' : sm.status))}`}>
                      {smBusy ? 'indexing…' : sm.status === 'indexed' ? `indexed${sm.chunk_count ? ` · ${sm.chunk_count} chunks` : ''}` : sm.status}
                    </span>
                    <button className="btn btn-ghost btn-icon" onClick={() => previewStudentMaterial(sm.id, sm.file_name)} title="Preview">
                      <Eye size={18} />
                    </button>
                    <button className="btn btn-ghost btn-icon" onClick={() => downloadStudentMaterial(sm.id)} title="Download">
                      <Download size={18} />
                    </button>
                    <button className="btn btn-ghost btn-icon" onClick={() => deleteStudentMaterial(sm.id)} title="Delete" style={{ color: 'var(--color-danger)' }}>
                      <Trash2 size={18} />
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {tab === 'people' && (
        <div style={{ maxWidth: 720, margin: '0 auto' }}>
          <h3 style={{ marginBottom: 12 }}>Teachers ({people.filter(p => p.role === 'teacher').length})</h3>
          {people.filter(p => p.role === 'teacher').map(p => (
            <div key={p.id} style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: '10px 0', borderBottom: '1px solid var(--color-border)',
            }}>
              <div className="avatar">
                {p.user_name ? p.user_name.trim().charAt(0).toUpperCase() : (p.user_email ? p.user_email.trim().charAt(0).toUpperCase() : 'T')}
              </div>
              <div>
                <div className="font-medium">{p.user_name}</div>
                <div className="text-muted text-small">{p.user_email}</div>
              </div>
            </div>
          ))}
          <h3 style={{ margin: '24px 0 12px' }}>Students ({people.filter(p => p.role === 'student').length})</h3>
          {people.filter(p => p.role === 'student').map(p => (
            <div key={p.id} style={{
              display: 'flex', alignItems: 'center', gap: 12,
              padding: '10px 0', borderBottom: '1px solid var(--color-border)',
            }}>
              <div className="avatar" style={{ width: 32, height: 32, fontSize: 12 }}>
                {p.user_name ? p.user_name.trim().charAt(0).toUpperCase() : (p.user_email ? p.user_email.trim().charAt(0).toUpperCase() : 'S')}
              </div>
              <div>
                <div className="font-medium">{p.user_name}</div>
                <div className="text-muted text-small">{p.user_email}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Multi-File Upload & Drag-and-Drop Modal */}
      {showUpload && (
        <div className="modal-overlay" onClick={() => setShowUpload(false)}>
          <div
            className="modal"
            style={{ maxWidth: 700, width: '90%' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3>Upload Course Materials (Multi-File / Drag & Drop)</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowUpload(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              {/* Drag and Drop Zone */}
              <div
                style={{
                  border: `2px dashed ${isDragOver ? '#4285F4' : 'var(--color-border)'}`,
                  borderRadius: 12,
                  padding: '30px 20px',
                  textAlign: 'center',
                  background: isDragOver ? '#E8F0FE' : 'var(--color-surface-2)',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                }}
                onDragOver={e => {
                  e.preventDefault()
                  setIsDragOver(true)
                }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={e => {
                  e.preventDefault()
                  setIsDragOver(false)
                  if (e.dataTransfer.files) {
                    handleFilesAdded(e.dataTransfer.files)
                  }
                }}
                onClick={() => fileInputRef.current?.click()}
              >
                <Upload size={36} color="#4285F4" style={{ marginBottom: 8 }} />
                <p className="font-medium">Drag & Drop multiple files here, or click to browse</p>
                <p className="text-muted text-small" style={{ marginTop: 4 }}>
                  Supports any document, text file, code file, PDF, DOCX, PPTX, CSV, JSON, LOG, etc.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  style={{ display: 'none' }}
                  onChange={e => {
                    if (e.target.files) handleFilesAdded(e.target.files)
                  }}
                />
              </div>

              {/* Queue List */}
              {selectedFiles.length > 0 && (
                <div>
                  <h4 style={{ marginBottom: 10 }}>Selected Files ({selectedFiles.length})</h4>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxHeight: 260, overflowY: 'auto' }}>
                    {selectedFiles.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          padding: 12,
                          borderRadius: 8,
                          border: '1px solid var(--color-border)',
                          background: 'var(--color-surface)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 8,
                        }}
                      >
                        <div className="flex-between">
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            <FileText size={18} color="#4285F4" />
                            <span className="font-medium text-small text-ellipsis" title={item.file.name}>
                              {item.file.name} ({(item.file.size / 1024).toFixed(1)} KB)
                            </span>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {item.status === 'done' && <CheckCircle2 size={16} color="#0F9D58" />}
                            {item.status === 'uploading' && <RefreshCw size={16} className="spin" color="#4285F4" />}
                            {item.status === 'error' && <AlertCircle size={16} color="#DB4437" />}
                            <button
                              className="btn btn-ghost btn-icon text-small"
                              onClick={() => removeFileFromQueue(idx)}
                              disabled={batchUploading}
                            >
                              <X size={14} />
                            </button>
                          </div>
                        </div>

                        <div className="grid-3" style={{ gap: 8 }}>
                          <input
                            className="input"
                            style={{ fontSize: 12, padding: '4px 8px' }}
                            placeholder="Title"
                            value={item.title}
                            onChange={e => updateQueueItem(idx, 'title', e.target.value)}
                          />

                          <select
                            className="input"
                            style={{ fontSize: 12, padding: '4px 8px' }}
                            value={item.sourceType}
                            onChange={e => updateQueueItem(idx, 'sourceType', e.target.value)}
                          >
                            <option value="notes">Notes</option>
                            <option value="textbook">Textbook</option>
                            <option value="pyq">PYQ</option>
                          </select>

                          {item.sourceType === 'pyq' ? (
                            <select
                              className="input"
                              style={{ fontSize: 12, padding: '4px 8px' }}
                              value={item.examType}
                              onChange={e => updateQueueItem(idx, 'examType', e.target.value)}
                            >
                              <option value="internal">Internal</option>
                              <option value="external">External</option>
                            </select>
                          ) : (
                            <div className="text-muted text-small" style={{ display: 'flex', alignItems: 'center' }}>
                              Auto RAG Index
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowUpload(false)} disabled={batchUploading}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={uploadBatchMaterials}
                disabled={selectedFiles.length === 0 || batchUploading}
              >
                {batchUploading ? 'Uploading & Indexing...' : `Upload & Index ${selectedFiles.length} File(s)`}
              </button>
            </div>
          </div>
        </div>
      )}

      {showAssignment && (
        <div className="modal-overlay" onClick={() => setShowAssignment(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>{editingAssignment ? 'Edit Assignment' : 'Create Assignment'}</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowAssignment(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="input-group">
                <label className="input-label">Title</label>
                <input className="input" value={assignTitle} onChange={e => setAssignTitle(e.target.value)}
                  placeholder="Assignment title" />
              </div>
              <div className="input-group">
                <label className="input-label">Instructions</label>
                <textarea className="input" value={assignInstructions} onChange={e => setAssignInstructions(e.target.value)}
                  placeholder="Assignment instructions..." rows={3} />
              </div>
              <div className="grid-2">
                <div className="input-group">
                  <label className="input-label">Due Date</label>
                  <input className="input" type="datetime-local" value={assignDue} onChange={e => setAssignDue(e.target.value)} />
                </div>
                <div className="input-group">
                  <label className="input-label">Max Points</label>
                  <input className="input" type="number" min={1} max={1000} value={Number.isFinite(assignPoints) ? assignPoints : ''} onChange={e => setAssignPoints(e.target.value === '' ? NaN : Number(e.target.value))} />
                </div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 12 }}>
                <input 
                  type="checkbox" 
                  id="allowHandIn" 
                  checked={assignAllowHandIn} 
                  onChange={e => setAssignAllowHandIn(e.target.checked)} 
                  style={{ width: 16, height: 16, cursor: 'pointer' }}
                />
                <label htmlFor="allowHandIn" style={{ cursor: 'pointer', margin: 0, userSelect: 'none' }}>
                  Allow Hand-in (Students can upload work)
                </label>
              </div>

              {/* Attachment upload section */}
              <div className="input-group" style={{ marginTop: 4 }}>
                <label className="input-label">Attachments (optional)</label>
                <div
                  style={{
                    border: '2px dashed var(--color-border)',
                    borderRadius: 8,
                    padding: '12px 16px',
                    cursor: assignAttachUploading ? 'not-allowed' : 'pointer',
                    textAlign: 'center',
                    fontSize: 13,
                    color: 'var(--color-text-2)',
                    transition: 'border-color 0.2s',
                  }}
                  onClick={() => {
                    if (assignAttachUploading) return
                    const inp = document.createElement('input')
                    inp.type = 'file'
                    inp.multiple = true
                    inp.onchange = async (e) => {
                      const files = (e.target as HTMLInputElement).files
                      if (!files) return
                      for (const f of Array.from(files)) {
                        await uploadAssignAttachment(f)
                      }
                    }
                    inp.click()
                  }}
                >
                  {assignAttachUploading ? (
                    <span>Uploading…</span>
                  ) : (
                    <span><Upload size={14} style={{ verticalAlign: 'middle', marginRight: 6 }} />Click to attach files</span>
                  )}
                </div>
                {assignAttachments.length > 0 && (
                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                    {assignAttachments.map((att, i) => (
                      <div key={i} style={{
                        display: 'flex', alignItems: 'center', gap: 8,
                        background: 'var(--color-surface-2)', borderRadius: 6,
                        padding: '6px 10px',
                      }}>
                        <FileText size={14} color="var(--color-primary)" />
                        <span style={{ flex: 1, fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {att.file_name}
                        </span>
                        {att.preview_url && (
                          <button className="btn btn-ghost btn-icon" title="Preview"
                            onClick={() => { setPreviewUrl(att.preview_url); setPreviewFileName(att.file_name) }}>
                            <Eye size={14} />
                          </button>
                        )}
                        <button className="btn btn-ghost btn-icon" title="Remove"
                          onClick={() => setAssignAttachments(prev => prev.filter((_, j) => j !== i))}
                          style={{ color: 'var(--color-danger)' }}>
                          <X size={14} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowAssignment(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={saveAssignment} disabled={!assignTitle.trim() || assignAttachUploading || savingAssignment}>
                {savingAssignment ? 'Saving…' : editingAssignment ? 'Save changes' : 'Create'}
              </button>

            </div>
          </div>
        </div>
      )}

      {/* Student Personal Material Upload Modal */}
      {showStudentUpload && (
        <div className="modal-overlay" onClick={() => setShowStudentUpload(false)}>
          <div
            className="modal"
            style={{ maxWidth: 500, width: '90%' }}
            onClick={e => e.stopPropagation()}
          >
            <div className="modal-header">
              <h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BookOpen size={20} color="#7B61FF" />
                Upload Personal Material
              </h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowStudentUpload(false)}>
                <X size={18} />
              </button>
            </div>

            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <p className="text-muted text-small">
                Upload your own notes, references, or PDFs. They're private to you and will be indexed for use in your AI chat.
              </p>

              <div
                style={{
                  border: `2px dashed ${studentUploadFile ? '#7B61FF' : 'var(--color-border)'}`,
                  borderRadius: 12,
                  padding: '24px 20px',
                  textAlign: 'center',
                  background: studentUploadFile ? '#F3EEFF' : 'var(--color-surface-2)',
                  cursor: 'pointer',
                  transition: 'all 0.2s ease',
                }}
                onClick={() => studentFileRef.current?.click()}
              >
                {studentUploadFile ? (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center' }}>
                    <FileText size={20} color="#7B61FF" />
                    <span className="font-medium">{studentUploadFile.name}</span>
                    <span className="text-muted text-small">({(studentUploadFile.size / 1024).toFixed(1)} KB)</span>
                  </div>
                ) : (
                  <>
                    <Upload size={28} color="#7B61FF" style={{ marginBottom: 6 }} />
                    <p className="font-medium">Click to choose a file</p>
                    <p className="text-muted text-small">PDF, DOCX, TXT, PPTX, etc.</p>
                  </>
                )}
                <input
                  ref={studentFileRef}
                  type="file"
                  style={{ display: 'none' }}
                  onChange={e => {
                    const f = e.target.files?.[0]
                    if (f) {
                      setStudentUploadFile(f)
                      if (!studentUploadTitle) {
                        setStudentUploadTitle(f.name.replace(/\.[^/.]+$/, '').replace(/[-_]/g, ' '))
                      }
                    }
                  }}
                />
              </div>

              <div className="input-group">
                <label className="input-label">Title (optional)</label>
                <input
                  className="input"
                  value={studentUploadTitle}
                  onChange={e => setStudentUploadTitle(e.target.value)}
                  placeholder="e.g. Chapter 5 Summary"
                />
              </div>
            </div>

            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowStudentUpload(false)} disabled={studentUploading}>
                Cancel
              </button>
              <button
                className="btn btn-primary"
                onClick={uploadStudentMaterial}
                disabled={!studentUploadFile || studentUploading}
                style={{ background: '#7B61FF' }}
              >
                {studentUploading ? 'Uploading…' : 'Upload & Index'}
              </button>
            </div>
          </div>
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
