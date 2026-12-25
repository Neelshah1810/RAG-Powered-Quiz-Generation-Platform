// Online courses: everything the user can join or manage.
import { useCallback, useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import api from '@/lib/api'
import { useAuth } from '@/contexts/useAuth'
import { Bar, Empty, LoadFailed, Loading, Tabs } from '@/components/common/Bits'
import { ExternalLink, MonitorPlay, Plus } from 'lucide-react'
import CourseForm from './CourseForm'
import type { LearningCourse } from './types'

type Tab = 'all' | 'mine'

export default function LearningPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const student = user?.role === 'student'
  const [courses, setCourses] = useState<LearningCourse[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [tab, setTab] = useState<Tab>('all')
  const [creating, setCreating] = useState(false)
  const load = useCallback(() => { api.get('/learning/courses').then(r => { setCourses(r.data); setFailed(false) }).catch(() => setFailed(true)) }, [])
  useEffect(load, [load])
  const shown = courses?.filter(c => tab === 'all' || (student ? c.enrollment : c.can_manage))

  return (
    <div>
      <div className="page-header"><h1 className="page-title">Online Courses</h1>{!student && <button className="btn btn-primary" onClick={() => setCreating(true)}><Plus size={18} /> New course</button>}</div>
      {user?.role !== 'admin' && <Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'all', label: 'All courses' }, { id: 'mine', label: student ? 'My learning' : 'My courses' }]} />}
      {failed && !courses ? <LoadFailed what="courses" onRetry={load} /> : !shown ? <Loading /> : !shown.length
        ? <Empty icon={MonitorPlay} title={tab === 'mine' ? 'Nothing here yet' : 'No online courses yet'}>{student ? (tab === 'mine' ? 'Join a course and it shows up here.' : 'Courses your teachers publish appear here.') : 'Build one lesson by lesson, or link one from Coursera and other sites.'}</Empty>
        : <div className="learn-grid stagger">
          {shown.map(c => (
            <button key={c.id} className="course-card learn-card" onClick={() => navigate(`/learning/${c.id}`)}>
              <div className="course-card-banner banner-art" style={{ backgroundColor: c.banner_color }}><h3>{c.title}</h3></div>
              <div className="course-card-body">
                <div className="row-badges">
                  {c.kind === 'external' ? <span className="badge badge-purple"><ExternalLink size={12} /> {c.provider || 'Outside course'}</span> : <span className="badge badge-blue">{c.lesson_count} {c.lesson_count === 1 ? 'lesson' : 'lessons'}</span>}
                  <span className="badge badge-gray" style={{ textTransform: 'capitalize' }}>{c.level}</span>
                  {c.status === 'draft' && <span className="badge badge-yellow">Draft</span>}
                  {!!c.to_review && <span className="badge badge-red">{c.to_review} to review</span>}
                </div>
                {c.summary && <p className="text-muted learn-summary">{c.summary}</p>}
                {c.enrollment ? <div className="learn-progress"><Bar percent={c.enrollment.progress_percent} tone={c.enrollment.completed_at ? 'var(--color-secondary)' : undefined} /><span className="text-small text-muted">{c.enrollment.completed_at ? 'Completed' : c.enrollment.review_status === 'pending' ? 'Certificate waiting for review' : `${c.enrollment.progress_percent}% done`}</span></div>
                  : <span className="text-small text-muted">{[c.estimated_hours && `${c.estimated_hours} h`, c.class_name, !student && `${c.learner_count} ${c.learner_count === 1 ? 'learner' : 'learners'}`].filter(Boolean).join(' · ')}</span>}
              </div>
            </button>
          ))}
        </div>}
      {creating && <CourseForm onClose={() => setCreating(false)} onSaved={c => navigate(`/learning/${c.id}`)} />}
    </div>
  )
}
