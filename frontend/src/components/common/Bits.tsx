// Small building blocks shared by the attendance, exam and online-course pages.
import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

export function Empty({ icon: Icon, title, children }: { icon: LucideIcon; title: string; children?: ReactNode }) {
  return (
    <div className="card empty-state">
      <Icon size={40} color="var(--color-text-3)" />
      <strong>{title}</strong>
      {children && <div className="text-muted">{children}</div>}
    </div>
  )
}

export function LoadFailed({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div className="card empty-state">
      <p className="text-muted">Couldn't load {what}.</p>
      <button className="btn btn-secondary" onClick={onRetry}>Retry</button>
    </div>
  )
}

export function Loading({ rows = 3 }: { rows?: number }) {
  return (
    <div style={{ display: 'grid', gap: 12 }} aria-busy="true">
      {Array.from({ length: rows }, (_, i) => <div key={i} className="skeleton" style={{ height: 84, borderRadius: 12 }} />)}
    </div>
  )
}

export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { id: T; label: string }[]; value: T; onChange: (t: T) => void }) {
  return (
    <div className="tabs" role="tablist" style={{ marginBottom: 20 }}>
      {tabs.map(t => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} className={`tab tab-button ${value === t.id ? 'active' : ''}`} onClick={() => onChange(t.id)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function Check({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="check-row">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} />
      <span>{label}{hint && <small className="text-muted">{hint}</small>}</span>
    </label>
  )
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return (
    <label className="field">
      <span className="input-label">{label}</span>
      {children}
      {hint && <small className="text-muted">{hint}</small>}
    </label>
  )
}

export function Bar({ percent, tone }: { percent: number; tone?: string }) {
  return (
    <div className="bar" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${percent}%`, background: tone }} />
    </div>
  )
}
