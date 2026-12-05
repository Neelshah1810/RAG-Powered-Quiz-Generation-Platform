// ============================================================
// Academix AI — Account settings (all roles)
// ============================================================
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import { Eye, EyeOff, KeyRound, Loader2, LogOut, MonitorSmartphone, User as UserIcon } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/contexts/AuthContext'

export default function SettingsPage() {
  const { user, signOut } = useAuth()
  const navigate = useNavigate()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [confirm, setConfirm] = useState('')
  const [show, setShow] = useState(false)
  const [saving, setSaving] = useState(false)
  const [signingOut, setSigningOut] = useState(false)

  if (!user) return null

  const tooShort = next.length > 0 && next.length < 8
  const mismatch = confirm.length > 0 && next !== confirm
  const canSave = !saving && current.length > 0 && next.length >= 8 && next === confirm && next !== current

  const changePassword = async () => {
    if (!canSave) return
    setSaving(true)
    try {
      // Verify the current password first so a walk-up session can't change it.
      const { error: verifyError } = await supabase.auth.signInWithPassword({ email: user.email, password: current })
      if (verifyError) { toast.error('Current password is incorrect'); return }
      const { error } = await supabase.auth.updateUser({ password: next })
      if (error) { toast.error(error.message || 'Could not change password'); return }
      setCurrent(''); setNext(''); setConfirm('')
      // A changed password should end other sessions (e.g. a stolen login).
      const { error: othersError } = await supabase.auth.signOut({ scope: 'others' })
      toast.success(othersError ? 'Password changed' : 'Password changed — other devices were signed out')
    } finally {
      setSaving(false)
    }
  }

  const signOutEverywhere = async () => {
    if (!window.confirm('Sign out of SESTECH on every device, including this one?')) return
    setSigningOut(true)
    try {
      await supabase.auth.signOut({ scope: 'global' })
      await signOut()
      navigate('/login')
    } finally {
      setSigningOut(false)
    }
  }

  const pwType = show ? 'text' : 'password'

  return (
    <div style={{ maxWidth: 720, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">Settings</h1>
          <p className="text-muted" style={{ marginTop: 4 }}>Manage your account and security</p>
        </div>
      </div>

      <div className="card" style={{ padding: 24, marginBottom: 20 }}>
        <h3 style={{ fontSize: 16, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}><UserIcon size={18} /> Account</h3>
        <p className="text-muted" style={{ fontSize: 13, marginBottom: 12 }}>
          Signed in as <strong>{user.email}</strong> ({user.role}).
        </p>
        <button className="btn btn-secondary btn-sm" onClick={() => navigate('/profile')}>Edit profile</button>
      </div>

      <div className="card" style={{ padding: 24, marginBottom: 20 }}>
        <div className="flex-between" style={{ marginBottom: 16 }}>
          <h3 style={{ fontSize: 16, display: 'flex', alignItems: 'center', gap: 8 }}><KeyRound size={18} /> Change password</h3>
          <button className="btn btn-ghost btn-sm" onClick={() => setShow(s => !s)}>
            {show ? <EyeOff size={15} /> : <Eye size={15} />} {show ? 'Hide' : 'Show'}
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="input-group">
            <label className="input-label">Current password</label>
            <input className="input" type={pwType} autoComplete="current-password" value={current} onChange={e => setCurrent(e.target.value)} />
          </div>
          <div className="input-group">
            <label className="input-label">New password</label>
            <input className="input" type={pwType} autoComplete="new-password" value={next} onChange={e => setNext(e.target.value)} />
            <span style={{ fontSize: 11, marginTop: 4, color: tooShort ? 'var(--color-danger)' : 'var(--color-text-3)' }}>At least 8 characters.</span>
          </div>
          <div className="input-group">
            <label className="input-label">Confirm new password</label>
            <input
              className="input" type={pwType} autoComplete="new-password" value={confirm}
              onChange={e => setConfirm(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void changePassword() }}
            />
            {mismatch && <span style={{ fontSize: 11, marginTop: 4, color: 'var(--color-danger)' }}>Passwords don't match.</span>}
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
          <button className="btn btn-primary" disabled={!canSave} onClick={changePassword}>
            {saving && <Loader2 size={16} className="spin" />} Update password
          </button>
        </div>
      </div>

      <div className="card" style={{ padding: 24 }}>
        <h3 style={{ fontSize: 16, marginBottom: 4, display: 'flex', alignItems: 'center', gap: 8 }}><MonitorSmartphone size={18} /> Sessions</h3>
        <p className="text-muted" style={{ fontSize: 13, marginBottom: 12 }}>
          Signed in on a shared or lost device? Sign out everywhere and log in again here.
        </p>
        <button className="btn btn-danger btn-sm" onClick={signOutEverywhere} disabled={signingOut}>
          {signingOut ? <Loader2 size={15} className="spin" /> : <LogOut size={15} />} Sign out of all devices
        </button>
      </div>
    </div>
  )
}
