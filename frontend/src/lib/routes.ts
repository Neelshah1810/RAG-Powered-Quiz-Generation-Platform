// ============================================================
// Academix AI — Lazily-loaded pages
// Each page is a separate chunk. `prefetchPages` warms the most-used ones
// in the background after sign-in so navigating to them is instant.
// ============================================================
import { lazy } from 'react'
import type { ComponentType } from 'react'

type Loader = () => Promise<{ default: ComponentType<any> }>

const loaders = {
  DashboardPage: () => import('@/pages/dashboard/DashboardPage'),
  ClassroomPage: () => import('@/pages/classroom/ClassroomPage'),
  CoursePage: () => import('@/pages/classroom/CoursePage'),
  AssignmentPage: () => import('@/pages/classroom/AssignmentPage'),
  QuizGenerationPage: () => import('@/pages/rag/QuizGenerationPage'),
  QuizHistoryPage: () => import('@/pages/rag/QuizHistoryPage'),
  PaperStylePage: () => import('@/pages/rag/PaperStylePage'),
  SchedulerPage: () => import('@/pages/scheduler/SchedulerPage'),
  NoticeBoardPage: () => import('@/pages/notices/NoticeBoardPage'),
  ChatPage: () => import('@/pages/chat/ChatPage'),
  ProfilePage: () => import('@/pages/account/ProfilePage'),
  SettingsPage: () => import('@/pages/account/SettingsPage'),
  AttendancePage: () => import('@/pages/attendance/AttendancePage'),
  ExamsPage: () => import('@/pages/exams/ExamsPage'),
  ExamManagePage: () => import('@/pages/exams/ExamManagePage'),
  ExamRoom: () => import('@/pages/exams/ExamRoom'),
  LearningPage: () => import('@/pages/learning/LearningPage'),
  LearningCoursePage: () => import('@/pages/learning/LearningCoursePage'),
  ManageUsersPage: () => import('@/pages/admin/ManageUsersPage'),
  ManageCoursesPage: () => import('@/pages/admin/ManageCoursesPage'),
} satisfies Record<string, Loader>

type PageName = keyof typeof loaders

/**
 * After a deploy, an open tab may request a chunk name that no longer exists.
 * Reload once to pick up the new build instead of showing an error screen.
 */
function withReloadOnStaleChunk(load: Loader): Loader {
  return () => load().catch((err) => {
    const key = 'academix:chunk-reload'
    let reloaded = false
    try { reloaded = sessionStorage.getItem(key) === '1' } catch { /* storage blocked */ }
    if (!reloaded) {
      try { sessionStorage.setItem(key, '1') } catch { /* ignore */ }
      window.location.reload()
      return new Promise<never>(() => {})
    }
    throw err
  }).then((mod) => {
    try { sessionStorage.removeItem('academix:chunk-reload') } catch { /* ignore */ }
    return mod
  })
}

export const pages = Object.fromEntries(
  Object.entries(loaders).map(([name, load]) => [name, lazy(withReloadOnStaleChunk(load))]),
) as Record<PageName, ReturnType<typeof lazy>>

/** Warm the chunks a user is likely to open next, when the browser is idle. */
export function prefetchPages(role?: string) {
  const common: PageName[] = ['DashboardPage', 'ClassroomPage', 'CoursePage', 'ChatPage', 'SchedulerPage', 'NoticeBoardPage', 'AttendancePage', 'ExamsPage', 'LearningPage']
  const byRole: Record<string, PageName[]> = {
    student: ['ExamRoom', 'QuizGenerationPage', 'QuizHistoryPage', 'AssignmentPage'],
    teacher: ['PaperStylePage', 'AssignmentPage'],
    admin: ['ManageUsersPage', 'ManageCoursesPage'],
  }
  const list = [...common, ...(role ? byRole[role] || [] : [])]
  const idle = (cb: () => void) =>
    'requestIdleCallback' in window
      ? (window as any).requestIdleCallback(cb, { timeout: 3000 })
      : setTimeout(cb, 1500)
  idle(() => { list.forEach(name => { loaders[name]().catch(() => {}) }) })
}
