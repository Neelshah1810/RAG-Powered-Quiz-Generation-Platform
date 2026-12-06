// ============================================================
// Academix AI — Manage Users Page (Admin)
// User list with search and 3 role tabs (Admin, Teachers, Students)
// ============================================================
import { useState, useEffect, useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import api, { toastApiError } from '@/lib/api'
import { useAuth } from '@/contexts/useAuth'
import type { User } from '@/lib/types'
import { Plus, Search, Trash2, KeyRound, X } from 'lucide-react'
import toast from 'react-hot-toast'

type RoleTab = 'admin' | 'teacher' | 'student'

function isValidTab(value: string | null): value is RoleTab {
  return value === 'admin' || value === 'teacher' || value === 'student'
}

export default function ManageUsersPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const [users, setUsers] = useState<User[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const { user: me } = useAuth()
  const [resetFor, setResetFor] = useState<User | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [creating, setCreating] = useState(false)

  // Initialise tab from the URL query parameter, default to 'admin'
  const tabFromUrl = searchParams.get('tab')
  const [activeTab, setActiveTab] = useState<RoleTab>(
    isValidTab(tabFromUrl) ? tabFromUrl : 'admin'
  )

  const [showCreate, setShowCreate] = useState(false)

  const [formEmail, setFormEmail] = useState('')
  const [formName, setFormName] = useState('')
  const [formPassword, setFormPassword] = useState('')
  const [formRole, setFormRole] = useState('student')
  const [formDept, setFormDept] = useState('')

  // Sync the URL when the tab changes, so browser back/forward works
  const changeTab = (tab: RoleTab) => {
    if (tab !== activeTab) setLoading(true)
    setActiveTab(tab)
    setSearchParams(tab === 'admin' ? {} : { tab }, { replace: true })
  }

  // Also react if someone navigates here with a different ?tab while already mounted
  useEffect(() => {
    const newTab = searchParams.get('tab')
    if (isValidTab(newTab) && newTab !== activeTab) {
      setActiveTab(newTab)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams])

  // Debounce typing so each keystroke doesn't fire a request.
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search.trim()), 300)
    return () => clearTimeout(t)
  }, [search])

  const fetchUsers = useCallback(async (): Promise<User[] | null> => {
    try {
      const params: any = { role: activeTab, limit: 1000 }
      if (debouncedSearch) params.search = debouncedSearch
      const { data } = await api.get('/users/', { params })
      return Array.isArray(data) ? data : []
    } catch (err) {
      toastApiError(err, 'Could not load users')
      return null
    }
  }, [activeTab, debouncedSearch])

  const applyUsers = useCallback((list: User[] | null) => {
    if (list) setUsers(list)
    setLoading(false)
  }, [])

  // Reload on tab/search change; a slower, older response never overwrites newer results.
  useEffect(() => {
    let cancelled = false
    fetchUsers().then(list => { if (!cancelled) applyUsers(list) })
    return () => { cancelled = true }
  }, [fetchUsers, applyUsers])

  // Reload after an action (create, delete, role change).
  const loadUsers = async () => { setLoading(true); applyUsers(await fetchUsers()) }


  const createUser = async () => {
    if (!formEmail.trim() || !formName.trim() || !formPassword) { toast.error('Fill all required fields'); return }
    if (formPassword.length < 8) { toast.error('Password must be at least 8 characters'); return }
    setCreating(true)
    try {
      await api.post('/auth/signup', {
        email: formEmail, full_name: formName,
        password: formPassword, role: formRole,
        department: formDept || null,
        send_invite: true,
      })
      toast.success(`User created. Invitation emailed to ${formEmail.trim()}`)
      setShowCreate(false)
      setFormEmail(''); setFormName(''); setFormPassword(''); setFormRole('student'); setFormDept('')
      loadUsers()
    } catch (err: any) {
      toastApiError(err, 'Failed to create user')
    } finally {
      setCreating(false)
    }
  }

  const deleteUser = async (u: User) => {
    let warning = ''
    if (u.role === 'teacher' || u.role === 'admin') {
      try {
        const { data } = await api.get(`/users/${u.id}/courses`)
        const n = Array.isArray(data) ? data.length : 0
        if (n) warning = `\n\nThey are enrolled in ${n} course${n === 1 ? '' : 's'}. Content they posted stays in those courses.`
      } catch { /* the confirm still works without the count */ }
    } else {
      warning = "\n\nTheir submissions, grades and quiz attempts will be deleted."
    }
    if (!confirm(`Delete user "${u.full_name}" (${u.email})? This cannot be undone.${warning}`)) return
    try {
      await api.delete(`/users/${u.id}`)
      toast.success('User deleted')
      loadUsers()
    } catch (err) { toastApiError(err, 'Failed to delete user') }
  }

  const changeRole = async (u: User, role: User['role']) => {
    if (role === u.role) return
    if (!confirm(`Change ${u.full_name}'s role from ${u.role} to ${role}?`)) return
    try {
      await api.patch(`/users/${u.id}/role`, { role })
      toast.success(`${u.full_name} is now a ${role}`)
      loadUsers()
    } catch (err) { toastApiError(err, 'Could not change role') }
  }

  const resetPassword = async () => {
    if (!resetFor) return
    if (newPassword.length < 8) { toast.error('Password must be at least 8 characters'); return }
    try {
      await api.post(`/users/${resetFor.id}/password`, { password: newPassword })
      toast.success(`Password updated for ${resetFor.full_name}`)
      setResetFor(null); setNewPassword('')
    } catch (err) { toastApiError(err, 'Could not reset password') }
  }

  const roleColors: Record<string, string> = { admin: 'badge-purple', teacher: 'badge-blue', student: 'badge-green' }
  const tabCounts: Record<RoleTab, string> = {
    admin: 'Admins',
    teacher: 'Teachers',
    student: 'Students',
  }

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Manage Users</h1>
        <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
          <Plus size={16} /> Add User
        </button>
      </div>

      {/* Search */}
      <div style={{ marginBottom: 16 }}>
        <div style={{ position: 'relative' }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', color: 'var(--color-text-3)' }} />
          <input className="input" placeholder="Search by name or email..."
            value={search} onChange={e => setSearch(e.target.value)}
            style={{ paddingLeft: 36 }} />
        </div>
      </div>

      {/* 3 Role Tabs */}
      <div className="tabs" style={{ marginBottom: 20 }}>
        {(['admin', 'teacher', 'student'] as RoleTab[]).map(role => (
          <div key={role}
            className={`tab ${activeTab === role ? 'active' : ''}`}
            onClick={() => changeTab(role)}>
            {tabCounts[role]}
          </div>
        ))}
      </div>

      {/* Users Table */}
      <div className="card" style={{ overflow: 'hidden' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr style={{ background: 'var(--color-surface-2)', borderBottom: '1px solid var(--color-border)' }}>
              <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--color-text-2)', textTransform: 'uppercase' }}>User</th>
              <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--color-text-2)', textTransform: 'uppercase' }}>Email</th>
              <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--color-text-2)', textTransform: 'uppercase' }}>Role</th>
              <th style={{ padding: '12px 16px', textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--color-text-2)', textTransform: 'uppercase' }}>Department</th>
              <th style={{ padding: '12px 16px', width: 100 }}></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={5} style={{ padding: 40, textAlign: 'center' }} className="text-muted">Loading...</td></tr>
            ) : users.length === 0 ? (
              <tr><td colSpan={5} style={{ padding: 40, textAlign: 'center' }} className="text-muted">No {tabCounts[activeTab].toLowerCase()} found</td></tr>
            ) : users.map(u => (
              <tr key={u.id} style={{ borderBottom: '1px solid var(--color-border)' }}>
                <td style={{ padding: '12px 16px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <div className="avatar" style={{ width: 32, height: 32, fontSize: 12 }}>
                      {(u.full_name || u.email || '?').trim().charAt(0).toUpperCase()}
                    </div>
                    <span className="font-medium">{u.full_name}</span>
                  </div>
                </td>
                <td style={{ padding: '12px 16px' }} className="text-muted">{u.email}</td>
                <td style={{ padding: '12px 16px' }}>
                  {u.id === me?.id ? (
                    <span className={`badge ${roleColors[u.role] || 'badge-gray'}`}>{u.role} (you)</span>
                  ) : (
                    <select className="input" value={u.role} onChange={e => void changeRole(u, e.target.value as User['role'])}
                      style={{ padding: '4px 8px', width: 'auto', fontSize: 13 }} aria-label={`Role of ${u.full_name}`}>
                      <option value="student">student</option>
                      <option value="teacher">teacher</option>
                      <option value="admin">admin</option>
                    </select>
                  )}
                </td>
                <td style={{ padding: '12px 16px' }} className="text-muted">{u.department || '—'}</td>
                <td style={{ padding: '12px 16px', whiteSpace: 'nowrap' }}>
                  <button className="btn btn-ghost btn-icon" title="Reset password" onClick={() => { setResetFor(u); setNewPassword('') }}>
                    <KeyRound size={16} />
                  </button>
                  {u.id !== me?.id && (
                    <button className="btn btn-ghost btn-icon" title="Delete user" onClick={() => void deleteUser(u)}
                      style={{ color: 'var(--color-danger)' }}>
                      <Trash2 size={16} />
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Create User Modal */}
      {showCreate && (
        <div className="modal-overlay" onClick={() => setShowCreate(false)}>
          <div className="modal" onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Add User</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setShowCreate(false)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="input-group">
                <label className="input-label">Full Name *</label>
                <input className="input" value={formName} onChange={e => setFormName(e.target.value)} />
              </div>
              <div className="input-group">
                <label className="input-label">Email *</label>
                <input className="input" type="email" value={formEmail} onChange={e => setFormEmail(e.target.value)} />
              </div>
              <div className="input-group">
                <label className="input-label">Password *</label>
                <input className="input" type="password" value={formPassword} minLength={8} placeholder="At least 8 characters" onChange={e => setFormPassword(e.target.value)} />
              </div>
              <div className="grid-2">
                <div className="input-group">
                  <label className="input-label">Role</label>
                  <select className="input" value={formRole} onChange={e => setFormRole(e.target.value)}>
                    <option value="student">Student</option>
                    <option value="teacher">Teacher</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
                <div className="input-group">
                  <label className="input-label">Department</label>
                  <input className="input" value={formDept} onChange={e => setFormDept(e.target.value)} />
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setShowCreate(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={createUser} disabled={creating}>{creating ? 'Creating…' : 'Create User'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Reset Password Modal */}
      {resetFor && (
        <div className="modal-overlay" onClick={() => setResetFor(null)}>
          <div className="modal" style={{ maxWidth: 420 }} onClick={e => e.stopPropagation()}>
            <div className="modal-header">
              <h3>Reset password</h3>
              <button className="btn btn-ghost btn-icon" onClick={() => setResetFor(null)} aria-label="Close"><X size={18} /></button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p className="text-muted text-small">Set a new password for <strong>{resetFor.full_name}</strong> ({resetFor.email}). Share it with them securely.</p>
              <input className="input" type="password" autoFocus placeholder="New password (min 8 characters)"
                value={newPassword} onChange={e => setNewPassword(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void resetPassword() }} />
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setResetFor(null)}>Cancel</button>
              <button className="btn btn-primary" onClick={resetPassword} disabled={newPassword.length < 8}>Set password</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
