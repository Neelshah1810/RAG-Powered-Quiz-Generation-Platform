import type { ReactNode } from 'react'
import { X } from 'lucide-react'

/** Standard dialog. Clicking outside (or Esc, see AppShell) closes it. */
export default function Modal({ title, onClose, children, footer, width = 560 }: {
  title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; width?: number
}) {
  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal modal-tall" role="dialog" aria-modal="true" aria-label={title} style={{ maxWidth: width }} onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <h3>{title}</h3>
          <button className="btn btn-icon btn-ghost" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-footer">{footer}</div>}
      </div>
    </div>
  )
}
