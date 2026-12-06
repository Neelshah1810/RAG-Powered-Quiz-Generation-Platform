// ============================================================
// Academix AI — My Profile (all roles)
// ============================================================
import { useState } from 'react'
import toast from 'react-hot-toast'
import { Building2, Calendar, Loader2, Mail, Pencil, Phone, Save, Shield, User as UserIcon } from 'lucide-react'
import { format } from 'date-fns'
import api from '@/lib/api'
import { useAuth } from '@/contexts/useAuth'
import { errorDetail, initials } from '@/lib/chat'
import BrandLogo from '@/components/common/BrandLogo'
import UserAvatar from '@/components/common/UserAvatar'
import AvatarPicker from '@/components/common/AvatarPicker'

const ROLE_COLOR: Record<string, string> = { admin: '#C62828', teacher: '#7B1FA2', student: '#1565C0' }

export default function ProfilePage() {
  const { user, refreshProfile } = useAuth()
  const [fullName, setFullName] = useState(user?.full_name || '')
  const [department, setDepartment] = useState(user?.department || '')
  const [phone, setPhone] = useState(user?.phone || '')
  const [saving, setSaving] = useState(false)
  const [pickerOpen, setPickerOpen] = useState(false)

  // Reset the form when the signed-in profile changes (React's
  // "adjust state while rendering" pattern instead of an effect).
  const [shownUser, setShownUser] = useState(user)
  if (user !== shownUser) {
    setShownUser(user)
    setFullName(user?.full_name || '')
    setDepartment(user?.department || '')
    setPhone(user?.phone || '')
  }

  if (!user) return null

  const dirty = fullName.trim() !== (user.full_name || '')
    || department.trim() !== (user.department || '')
    || phone.trim() !== (user.phone || '')

  const save = async () => {
    if (!fullName.trim()) { toast.error('Name cannot be empty'); return }
    if (phone.trim() && !/^[+\d][\d\s-]{6,19}$/.test(phone.trim())) { toast.error('Enter a valid phone number'); return }
    setSaving(true)
    try {
      await api.patch('/auth/me', { full_name: fullName.trim(), department: department.trim(), phone: phone.trim() })
      await refreshProfile()
      toast.success('Profile updated')
    } catch (err: any) {
      const s = err?.response?.status
      if (!(s === 403 || (s && s >= 500))) toast.error(errorDetail(err, 'Could not update profile'))
    } finally {
      setSaving(false)
    }
  }

  const saveAvatar = async (value: string) => {
    try {
      await api.patch('/auth/me', { avatar_url: value })
      await refreshProfile()
      toast.success('Profile picture updated')
      setPickerOpen(false)
    } catch (err: any) {
      const s = err?.response?.status
      if (!(s === 403 || (s && s >= 500))) toast.error(errorDetail(err, 'Could not update profile picture'))
    }
  }

  return (
    <div style={{ maxWidth: 820, margin: '0 auto' }}>
      <div className="page-header">
        <div>
          <h1 className="page-title">My Profile</h1>
          <p className="text-muted" style={{ marginTop: 4 }}>Your personal details at SESTECH</p>
        </div>
      </div>

      <div className="card" style={{ padding: 0, overflow: 'hidden', marginBottom: 24 }}>
        <div className="profile-banner" style={{ background: 'linear-gradient(135deg, #1A237E, #283593)', height: 96, position: 'relative', overflow: 'hidden' }}>
          <BrandLogo size={56} style={{ position: 'absolute', right: 20, top: 20, border: '2px solid #fff' }} />
        </div>
        <div style={{ padding: '0 24px 24px', display: 'flex', alignItems: 'flex-end', gap: 16, flexWrap: 'wrap', marginTop: -40, position: 'relative' }}>
          <div className="profile-avatar-wrap">
            <UserAvatar avatarUrl={user.avatar_url} fallback={initials(user.full_name)} size={88} fontSize={32}
              background={ROLE_COLOR[user.role]} style={{ border: '4px solid var(--color-surface)' }} />
            <button type="button" className="profile-avatar-edit" onClick={() => setPickerOpen(true)}
              title="Change profile picture" aria-label="Change profile picture">
              <Pencil size={14} />
            </button>
          </div>
          <div style={{ flex: 1, minWidth: 200, paddingBottom: 6, paddingTop: 44 }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{user.full_name}</div>
            <div className="text-muted" style={{ fontSize: 13 }}>{user.email}</div>
          </div>
          <span className="badge" style={{ background: ROLE_COLOR[user.role], color: '#fff', textTransform: 'capitalize', marginBottom: 10 }}>
            <Shield size={12} style={{ marginRight: 4 }} />{user.role}
          </span>
        </div>
      </div>

      <div className="card" style={{ padding: 24 }}>
        <h3 style={{ fontSize: 16, marginBottom: 16 }}>Personal information</h3>
        <div className="grid-2" style={{ gap: 16 }}>
          <Field icon={UserIcon} label="Full name">
            <input className="input" value={fullName} maxLength={200} onChange={e => setFullName(e.target.value)} />
          </Field>
          <Field icon={Mail} label="Email" hint="Contact an administrator to change your email.">
            <input className="input" value={user.email} disabled />
          </Field>
          <Field icon={Building2} label="Department">
            <input className="input" value={department} maxLength={120} placeholder="e.g. Computer Engineering" onChange={e => setDepartment(e.target.value)} />
          </Field>
          <Field icon={Phone} label="Phone">
            <input className="input" value={phone} maxLength={20} placeholder="+91 98765 43210" onChange={e => setPhone(e.target.value)} />
          </Field>
          <Field icon={Shield} label="Role" hint="Roles are managed by administrators.">
            <input className="input" value={user.role.charAt(0).toUpperCase() + user.role.slice(1)} disabled />
          </Field>
          {user.created_at && (
            <Field icon={Calendar} label="Member since">
              <input className="input" value={format(new Date(user.created_at), 'd MMMM yyyy')} disabled />
            </Field>
          )}
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 20 }}>
          <button
            className="btn btn-secondary" disabled={!dirty || saving}
            onClick={() => { setFullName(user.full_name || ''); setDepartment(user.department || ''); setPhone(user.phone || '') }}
          >
            Reset
          </button>
          <button className="btn btn-primary" disabled={!dirty || saving} onClick={save}>
            {saving ? <Loader2 size={16} className="spin" /> : <Save size={16} />} Save changes
          </button>
        </div>
      </div>
      {pickerOpen && (
        <AvatarPicker current={user.avatar_url} initials={initials(user.full_name)} initialsColor={ROLE_COLOR[user.role]} role={user.role}
          onClose={() => setPickerOpen(false)} onSave={saveAvatar} />
      )}
    </div>
  )
}

function Field({ icon: Icon, label, hint, children }: { icon: typeof UserIcon; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="input-group">
      <label className="input-label" style={{ display: 'flex', alignItems: 'center', gap: 6 }}><Icon size={14} /> {label}</label>
      {children}
      {hint && <span className="text-muted" style={{ fontSize: 11, marginTop: 4 }}>{hint}</span>}
    </div>
  )
}
