// ============================================================
// Academix AI — Classroom Page
// Course grid with Google Classroom-style color banner cards
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toastApiError, cachedGet } from '@/lib/api'
import type { Course } from '@/lib/types'
import { Users, BookOpen, X } from 'lucide-react'

export default function ClassroomPage() {
  const navigate = useNavigate()
  const [courses, setCourses] = useState<Course[]>([])
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [params, setParams] = useSearchParams()
  const q = (params.get('q') || '').trim().toLowerCase()

  const fetchCourses = useCallback(() => {
    cachedGet('/courses/')
      .then(r => { setCourses(Array.isArray(r.data) ? r.data : []); setFailed(false) })
      .catch(err => { setFailed(true); toastApiError(err, 'Could not load courses') })
      .finally(() => setLoading(false))
  }, [])

  useEffect(fetchCourses, [fetchCourses])

  // Retry button: show the spinner again, then refetch.
  const load = () => { setLoading(true); fetchCourses() }

  const visible = q
    ? courses.filter(c => [c.name, c.code, c.department_name, c.description].some(v => (v || '').toLowerCase().includes(q)))
    : courses

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Classroom</h1>
        {q && (
          <span className="badge badge-blue" style={{ cursor: 'pointer' }} onClick={() => setParams({})} title="Clear search">
            Search: “{params.get('q')}” <X size={12} style={{ marginLeft: 2 }} />
          </span>
        )}
      </div>

      {loading ? (
        <div className="grid-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton" style={{ height: 180, borderRadius: 12 }} />
          ))}
        </div>
      ) : failed ? (
        <div className="card flex-center" style={{ padding: 60, flexDirection: 'column', gap: 12 }}>
          <p className="text-muted">Couldn't load your courses.</p>
          <button className="btn btn-secondary" onClick={load}>Retry</button>
        </div>
      ) : visible.length === 0 ? (
        <div className="card flex-center" style={{ padding: 60, flexDirection: 'column', gap: 12 }}>
          <BookOpen size={48} color="var(--color-text-3)" />
          <p className="text-muted">
            {q ? 'No courses match your search.' : 'No courses found. Ask your admin to enroll you.'}
          </p>
        </div>
      ) : (
        <div className="grid-3 stagger">
          {visible.map((course) => (
            <div
              key={course.id}
              className="course-card"
              onClick={() => navigate(`/classroom/${course.id}`)}
            >
              <div
                className="course-card-banner banner-art"
                style={{ background: course.banner_color }}
              >
                <div>
                  <h3>{course.name}</h3>
                  <p style={{ color: 'rgba(255,255,255,.8)', fontSize: 12, marginTop: 2 }}>
                    {course.code} {course.semester ? `· Sem ${course.semester}` : ''}
                  </p>
                </div>
              </div>
              <div className="course-card-body">
                <div className="flex-between">
                  <span className="text-muted text-small">
                    {course.department_name || 'General'}
                  </span>
                  <div className="flex-center gap-8">
                    <span className="text-muted text-small flex-center gap-8">
                      <Users size={14} /> {(course.teacher_count || 0) + (course.student_count || 0)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
