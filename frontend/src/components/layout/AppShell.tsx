// ============================================================
// Academix AI — App Shell Layout
// Main layout wrapper with sidebar + topbar + content area
// ============================================================
import { Suspense, useEffect } from 'react'
import { Outlet, Navigate, useLocation } from 'react-router-dom'
import { prefetchPages } from '@/lib/routes'
import ErrorBoundary from '@/components/ErrorBoundary'
import { useAuth } from '@/contexts/AuthContext'
import { ChatProvider } from '@/contexts/ChatContext'
import Sidebar from './Sidebar'
import TopBar from './TopBar'

export default function AppShell() {
  const { user, isLoading, profileUnavailable, refreshProfile, signOut } = useAuth()
  const location = useLocation()

  // Esc closes the topmost modal. Every modal closes when its overlay is
  // clicked, so dispatch that click instead of wiring each modal separately.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const overlays = document.querySelectorAll<HTMLElement>('.modal-overlay')
      const top = overlays[overlays.length - 1]
      if (top) { e.preventDefault(); top.click() }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  // Once signed in, quietly download the pages this user is likely to open.
  useEffect(() => { if (user) prefetchPages(user.role) }, [user?.role])  // eslint-disable-line react-hooks/exhaustive-deps

  if (isLoading) {
    return (
      <div className="flex-center" style={{ minHeight: '100vh' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{
            width: 48, height: 48,
            border: '3px solid var(--color-border)',
            borderTopColor: 'var(--color-primary)',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
            margin: '0 auto 16px',
          }} />
          <p className="text-muted">Loading Academix AI...</p>
        </div>
      </div>
    )
  }

  if (!user && profileUnavailable) {
    // Signed in, but the server couldn't be reached — don't bounce to login.
    return (
      <div className="flex-center" style={{ minHeight: '100vh', padding: 24 }}>
        <div className="card" style={{ padding: 32, maxWidth: 420, textAlign: 'center' }}>
          <h2 style={{ marginBottom: 8 }}>Can't reach the server</h2>
          <p className="text-muted" style={{ marginBottom: 20 }}>Check your connection and try again.</p>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            <button className="btn btn-secondary" onClick={() => void signOut()}>Sign out</button>
            <button className="btn btn-primary" onClick={() => void refreshProfile()}>Retry</button>
          </div>
        </div>
      </div>
    )
  }

  if (!user) {
    return <Navigate to="/login" replace />
  }

  return (
    <ChatProvider>
      <div className="app-shell">
        <Sidebar />
        <TopBar />
        <main className="app-main">
          {/* Page-level boundary: a crashing page keeps the sidebar usable and
              clears itself when you navigate elsewhere. */}
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense fallback={<PageFallback />}>
              {/* Keyed by section (not full path) so the entrance animation plays
                  when you change pages, but e.g. switching chats doesn't remount. */}
              <div key={location.pathname.split('/')[1] || 'home'} className="page-enter">
                <Outlet />
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </ChatProvider>
  )
}

/** Shown for the split second a page's code is still downloading. */
function PageFallback() {
  return (
    <div className="page-fallback" aria-busy="true" aria-label="Loading page">
      <div className="skeleton" style={{ height: 36, width: 240, marginBottom: 20 }} />
      <div className="skeleton" style={{ height: 140, marginBottom: 16 }} />
      <div className="skeleton" style={{ height: 220 }} />
    </div>
  )
}
