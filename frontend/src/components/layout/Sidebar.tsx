// ============================================================
// Academix AI — Sidebar Navigation
// Fixed per-role nav per PRD §5, Google Workspace-style
// ============================================================
import { useEffect, useState } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '@/contexts/useAuth'
import { useChat } from '@/contexts/useChat'
import BrandLogo from '@/components/common/BrandLogo'
import UserAvatar from '@/components/common/UserAvatar'
import {
  LayoutDashboard, Sparkles, BookOpen, Calendar,
  Bell, Users, GraduationCap, CalendarCheck, FileCheck2, MonitorPlay, MessagesSquare, User as UserIcon, Settings, LogOut
} from 'lucide-react'

const teacherNav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/paper-style', label: 'Paper Style', icon: Sparkles },
  { to: '/classroom', label: 'Classroom', icon: BookOpen },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/exams', label: 'Exams', icon: FileCheck2 },
  { to: '/learning', label: 'Online Courses', icon: MonitorPlay },
  { to: '/chat', label: 'Chat', icon: MessagesSquare },
  { to: '/scheduler', label: 'Scheduler', icon: Calendar },
  { to: '/notices', label: 'Notice Board', icon: Bell },
]

const studentNav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/quiz', label: 'Quiz Generation', icon: Sparkles },
  { to: '/classroom', label: 'Classroom', icon: BookOpen },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/exams', label: 'Exams', icon: FileCheck2 },
  { to: '/learning', label: 'Online Courses', icon: MonitorPlay },
  { to: '/chat', label: 'Chat', icon: MessagesSquare },
  { to: '/scheduler', label: 'Scheduler', icon: Calendar },
  { to: '/notices', label: 'Notice Board', icon: Bell },
]

const adminNav = [
  { to: '/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/paper-style', label: 'Paper Style', icon: Sparkles },
  { to: '/classroom', label: 'Classroom', icon: BookOpen },
  { to: '/attendance', label: 'Attendance', icon: CalendarCheck },
  { to: '/exams', label: 'Exams', icon: FileCheck2 },
  { to: '/learning', label: 'Online Courses', icon: MonitorPlay },
  { to: '/chat', label: 'Chat', icon: MessagesSquare },
  { to: '/admin/users', label: 'Manage Users', icon: Users },
  { to: '/admin/courses', label: 'Manage Courses', icon: GraduationCap },
  { to: '/scheduler', label: 'Scheduler', icon: Calendar },
  { to: '/notices', label: 'Notice Board', icon: Bell },
]

export default function Sidebar() {
  const { user, signOut } = useAuth()
  const { totalUnread } = useChat()
  const navigate = useNavigate()
  const [menuOpen, setMenuOpen] = useState(false)

  // Escape closes the account menu.
  useEffect(() => {
    if (!menuOpen) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [menuOpen])

  const go = (to: string) => { setMenuOpen(false); navigate(to) }
  const handleLogout = async () => {
    setMenuOpen(false)
    await signOut()
    navigate('/login')
  }
  const displayName = user?.full_name || user?.email?.split('@')[0] || 'User'
  const initial = (user?.full_name || user?.email || 'U').trim().charAt(0).toUpperCase()

  const navItems =
    user?.role === 'admin' ? adminNav :
    user?.role === 'teacher' ? teacherNav :
    user?.role === 'student' ? studentNav :
    []

  return (
    <aside className="app-sidebar">
      <div className="sidebar-logo">
        <BrandLogo size={40} />
        <span className="sidebar-logo-text" style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
          <span style={{ color: '#C62828' }}>SESTECH</span>
          <span style={{ fontSize: 11, fontWeight: 500, color: 'var(--color-text-3)' }}>Academix AI</span>
        </span>
      </div>

      <nav className="nav-items">
        {navItems.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            title={item.label}
            className={({ isActive }) =>
              `nav-item ${isActive ? 'active' : ''}`
            }
          >
            <item.icon size={20} className="nav-icon" />
            <span>{item.label}</span>
            {item.to === '/chat' && totalUnread > 0 && (
              <span className="cx-unread cx-nav-badge">{totalUnread > 99 ? '99+' : totalUnread}</span>
            )}
          </NavLink>
        ))}
      </nav>

      {/* Account: opens Profile / Settings / Sign out */}
      <button
        type="button"
        className={`sidebar-account ${menuOpen ? 'open' : ''}`}
        onClick={() => setMenuOpen(o => !o)}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Account"
      >
        <UserAvatar avatarUrl={user?.avatar_url} fallback={initial} size={32} fontSize={12} />
        <span className="sidebar-account-text">
          <span className="sidebar-account-name">{displayName}</span>
          <span className="sidebar-account-role">{user?.role}</span>
        </span>
      </button>

      {menuOpen && (
        <>
          <div className="sidebar-account-backdrop" onClick={() => setMenuOpen(false)} />
          <div className="card card-elevated sidebar-account-menu" role="menu">
            <div style={{ padding: '12px 16px', borderBottom: '1px solid var(--color-border)' }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{displayName}</div>
              <div className="text-muted text-small">{user?.email}</div>
              <span className="badge badge-blue" style={{ marginTop: 4, textTransform: 'capitalize' }}>{user?.role}</span>
            </div>
            <button className="nav-item" role="menuitem" onClick={() => go('/profile')}>
              <UserIcon size={18} /> <span>Profile</span>
            </button>
            <button className="nav-item" role="menuitem" onClick={() => go('/settings')}>
              <Settings size={18} /> <span>Settings</span>
            </button>
            <div className="divider" style={{ margin: '4px 0' }} />
            <button className="nav-item" role="menuitem" onClick={handleLogout} style={{ color: 'var(--color-danger)' }}>
              <LogOut size={18} /> <span>Sign out</span>
            </button>
          </div>
        </>
      )}
    </aside>
  )
}
