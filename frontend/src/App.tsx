// ============================================================
// Academix AI — App Router
// ============================================================
import { Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import { AuthProvider } from '@/contexts/AuthContext'
import AppShell from '@/components/layout/AppShell'
import ErrorBoundary from '@/components/ErrorBoundary'
import RoleRoute from '@/components/RoleRoute'

// Pages. Login is in the main bundle (first screen); every other page is its
// own chunk, downloaded on first visit (and prefetched while idle — see
// lib/routes.ts), so the app's first load ships a fraction of the code.
import LoginPage from '@/pages/auth/LoginPage'
import { pages } from '@/lib/routes'

const {
  DashboardPage, ClassroomPage, CoursePage, AssignmentPage, QuizGenerationPage, QuizHistoryPage,
  PaperStylePage, SchedulerPage, NoticeBoardPage, ChatPage, ProfilePage,
  AttendancePage, ExamsPage, ExamManagePage, ExamRoom, LearningPage, LearningCoursePage,
  SettingsPage, ManageUsersPage, ManageCoursesPage,
} = pages

export default function App() {
  return (
    <>
      <BrowserRouter>
        <ErrorBoundary>
          <AuthProvider>
          <Routes>
            {/* Public */}
            <Route path="/login" element={<LoginPage />} />

            {/* A running exam has the whole screen; it checks the sign-in itself. */}
            <Route path="/exam/:examId" element={<Suspense fallback={null}><ExamRoom /></Suspense>} />

            {/* Authenticated (App Shell) */}
            <Route element={<AppShell />}>
              <Route path="/dashboard" element={<DashboardPage />} />
              <Route path="/classroom" element={<ClassroomPage />} />
              <Route path="/classroom/:courseId" element={<CoursePage />} />
              <Route path="/classroom/:courseId/assignment/:assignmentId" element={<AssignmentPage />} />
              <Route path="/quiz" element={
                <RoleRoute roles={['student']}><QuizGenerationPage /></RoleRoute>
              } />
              <Route path="/quiz/history" element={
                <RoleRoute roles={['student']}><QuizHistoryPage /></RoleRoute>
              } />
              <Route path="/quiz/history/:setId" element={
                <RoleRoute roles={['student']}><QuizHistoryPage /></RoleRoute>
              } />
              <Route path="/paper-style" element={
                <RoleRoute roles={['teacher', 'admin']}><PaperStylePage /></RoleRoute>
              } />
              <Route path="/attendance" element={<AttendancePage />} />
              <Route path="/exams" element={<ExamsPage />} />
              <Route path="/exams/:examId" element={
                <RoleRoute roles={['teacher', 'admin']}><ExamManagePage /></RoleRoute>
              } />
              <Route path="/learning" element={<LearningPage />} />
              <Route path="/learning/:id" element={<LearningCoursePage />} />
              <Route path="/scheduler" element={<SchedulerPage />} />
              <Route path="/notices" element={<NoticeBoardPage />} />
              <Route path="/chat" element={<ChatPage />} />
              <Route path="/chat/:groupId" element={<ChatPage />} />
              <Route path="/profile" element={<ProfilePage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/admin/users" element={
                <RoleRoute roles={['admin']}><ManageUsersPage /></RoleRoute>
              } />
              <Route path="/admin/courses" element={
                <RoleRoute roles={['admin']}><ManageCoursesPage /></RoleRoute>
              } />
            </Route>

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
          </AuthProvider>
        </ErrorBoundary>
      </BrowserRouter>

      {/* A toast that fails to render must not take the whole app down. */}
      <ErrorBoundary silent>
      <Toaster
        position="bottom-right"
        toastOptions={{
          duration: 3000,
          style: {
            background: '#1f2937',
            color: '#fff',
            borderRadius: '12px',
            fontSize: '14px',
            padding: '10px 14px',
            boxShadow: '0 10px 30px rgba(16,24,40,.22)',
          },
          success: { iconTheme: { primary: '#34d399', secondary: '#1f2937' } },
          error: { iconTheme: { primary: '#f87171', secondary: '#1f2937' } },
        }}
      />
      </ErrorBoundary>
    </>
  )
}
