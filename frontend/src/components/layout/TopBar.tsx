// ============================================================
// Academix AI — Top App Bar
// Google Workspace-style top bar with search + account
// ============================================================
import { useEffect, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import api from '@/lib/api'
import { Search, Bell } from 'lucide-react'

export default function TopBar() {
  const navigate = useNavigate()
  const location = useLocation()
  const [params] = useSearchParams()
  const [query, setQuery] = useState(params.get('q') || '')
  const [unreadNotices, setUnreadNotices] = useState(0)

  // Keep the box in sync when the URL's ?q= changes (e.g. back button).
  const urlQuery = params.get('q') || ''
  const [shownUrlQuery, setShownUrlQuery] = useState(urlQuery)
  if (urlQuery !== shownUrlQuery) { setShownUrlQuery(urlQuery); setQuery(urlQuery) }

  // Notice badge: refresh on navigation (cheap count endpoint).
  useEffect(() => {
    let cancelled = false
    api.get('/notices/unread-count')
      .then(r => { if (!cancelled) setUnreadNotices(Number(r.data?.unread_count) || 0) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [location.pathname])

  const runSearch = () => {
    const q = query.trim()
    navigate(q ? `/classroom?q=${encodeURIComponent(q)}` : '/classroom')
  }


  return (
    <header className="app-topbar">
      {/* Search */}
      <div style={{
        flex: 1,
        maxWidth: 560,
        position: 'relative'
      }}>
        <Search
          size={18}
          style={{
            position: 'absolute',
            left: 14,
            top: '50%',
            transform: 'translateY(-50%)',
            color: 'var(--color-text-3)',
          }}
        />
        <input
          className="input"
          placeholder="Search your courses…"
          aria-label="Search courses"
          value={query}
          onChange={e => setQuery(e.target.value)}
          onKeyDown={e => { if (e.key === 'Enter') runSearch() }}
          style={{
            paddingLeft: 42,
            borderRadius: 24,
            background: 'var(--color-surface-2)',
            border: 'none',
          }}
        />
      </div>

      <div style={{ flex: 1 }} />

      {/* Notifications */}
      <button
        className="btn btn-icon btn-ghost"
        onClick={() => navigate('/notices')}
        title="Notifications"
        style={{ position: 'relative' }}
      >
        <Bell size={20} />
        {unreadNotices > 0 && (
          <span className="cx-unread" style={{ position: 'absolute', top: 2, right: 0, minWidth: 18, height: 18, fontSize: 10, background: 'var(--color-danger)' }}>
            {unreadNotices > 99 ? '99+' : unreadNotices}
          </span>
        )}
      </button>

    </header>
  )
}
