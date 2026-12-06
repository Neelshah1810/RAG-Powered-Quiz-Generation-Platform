// Choose a built-in profile picture (no uploads), GitHub/Google-account style.
import { useEffect, useState } from 'react'
import { Check, Loader2, X } from 'lucide-react'
import { AVATAR_GROUPS, AVATAR_PRESETS, PRESET_PREFIX, findPreset, type AvatarGroup } from '@/lib/avatarPresets'
import { PresetArt } from './UserAvatar'

interface Props {
  current?: string | null
  initials: string
  initialsColor: string
  /** Puts the matching section first: students see the fun picks, teachers the classic ones. */
  role?: string
  onClose: () => void
  /** Persist the choice: "preset:<id>", or "" for initials. */
  onSave: (value: string) => Promise<void>
}

export default function AvatarPicker({ current, initials, initialsColor, role, onClose, onSave }: Props) {
  const first: AvatarGroup | undefined = role === 'student' ? 'students' : role === 'teacher' || role === 'admin' ? 'teachers' : undefined
  const groups = [...AVATAR_GROUPS].sort((a, b) => Number(b.id === first) - Number(a.id === first))
  const [selected, setSelected] = useState<string>(findPreset(current) ? current! : '')
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const unchanged = selected === (findPreset(current) ? current : '')
  const save = async () => {
    setSaving(true)
    try { await onSave(selected) } finally { setSaving(false) }
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal avatar-picker" role="dialog" aria-modal="true" aria-labelledby="avatar-picker-title"
        onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3 id="avatar-picker-title" style={{ fontSize: 17 }}>Choose a profile picture</h3>
          <button className="btn btn-ghost btn-icon" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">
          <div role="radiogroup" aria-label="Profile pictures">
            <div className="avatar-picker-grid">
              <button type="button" role="radio" aria-checked={selected === ''}
                className={`avatar-choice ${selected === '' ? 'selected' : ''}`} onClick={() => setSelected('')}>
                <span className="avatar-choice-img" style={{ background: initialsColor }}>{initials}</span>
                <span className="avatar-choice-label">Initials</span>
                {selected === '' && <span className="avatar-choice-check"><Check size={12} /></span>}
              </button>
            </div>
            {groups.map(g => (
              <section key={g.id} className="avatar-picker-section">
                <h4>{g.label}{g.id === first && <span className="avatar-picker-tag">Suggested</span>}</h4>
                <div className="avatar-picker-grid">
                  {AVATAR_PRESETS.filter(p => p.group === g.id).map(p => {
                    const value = PRESET_PREFIX + p.id
                    const on = selected === value
                    return (
                      <button key={p.id} type="button" role="radio" aria-checked={on}
                        className={`avatar-choice ${on ? 'selected' : ''}`} onClick={() => setSelected(value)}>
                        <span className="avatar-choice-img"><PresetArt preset={p} size={64} /></span>
                        <span className="avatar-choice-label">{p.label}</span>
                        {on && <span className="avatar-choice-check"><Check size={12} /></span>}
                      </button>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        </div>
        <div className="modal-footer">
          <button className="btn btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" onClick={save} disabled={saving || unchanged}>
            {saving ? <Loader2 size={16} className="spin" /> : <Check size={16} />} Save
          </button>
        </div>
      </div>
    </div>
  )
}
