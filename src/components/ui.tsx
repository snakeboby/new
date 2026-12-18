import { useState, type ReactNode } from 'react'
import { useSheetBehaviour } from './Toast'
import { Icon, type IconName } from './Icon'
import { haptic } from '../lib/haptics'

interface SheetProps {
  open: boolean
  title: string
  onClose: () => void
  children: ReactNode
  footer?: ReactNode
}

/** Нижняя шторка (bottom sheet) — основной способ ввода на телефоне */
export function Sheet({ open, title, onClose, children, footer }: SheetProps) {
  useSheetBehaviour(open, onClose)
  if (!open) return null
  return (
    <div
      className="overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="sheet-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Закрыть">
            <Icon name="x" size={22} />
          </button>
        </div>
        {children}
        {footer && <div className="row" style={{ marginTop: 16 }}>{footer}</div>}
      </div>
    </div>
  )
}

interface ConfirmProps {
  open: boolean
  title: string
  message: string
  confirmLabel?: string
  danger?: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function Confirm({
  open,
  title,
  message,
  confirmLabel = 'Удалить',
  danger = true,
  onCancel,
  onConfirm,
}: ConfirmProps) {
  return (
    <Sheet open={open} title={title} onClose={onCancel}>
      <p className="muted" style={{ marginTop: 0 }}>
        {message}
      </p>
      <div className="row" style={{ marginTop: 14 }}>
        <button className="btn grow" onClick={onCancel}>
          Отмена
        </button>
        <button
          className={`btn grow ${danger ? 'btn-danger' : 'btn-primary'}`}
          onClick={() => {
            onConfirm()
            onCancel()
          }}
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  )
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field" style={{ marginBottom: 12 }}>
      <label>{label}</label>
      {children}
    </div>
  )
}

export function Empty({
  icon = 'info',
  title,
  hint,
}: {
  icon?: IconName
  title: string
  hint?: string
}) {
  return (
    <div className="empty">
      <span className="empty-icon" aria-hidden>
        <Icon name={icon} size={28} />
      </span>
      <div className="bold">{title}</div>
      {hint && (
        <div className="small" style={{ marginTop: 2, maxWidth: 300 }}>
          {hint}
        </div>
      )}
    </div>
  )
}

/** Переключатель-сегменты */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T
  options: Array<{ value: T; label: string }>
  onChange: (v: T) => void
}) {
  return (
    <div className="tabs">
      {options.map((o) => (
        <button
          key={o.value}
          className={`chip ${value === o.value ? 'active' : ''}`}
          onClick={() => {
            if (value !== o.value) haptic('selection')
            onChange(o.value)
          }}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

/** Кнопка с подтверждением в два тапа (для опасных действий в списках) */
export function TwoStepButton({
  onConfirm,
  label,
  confirmLabel = 'Точно?',
  className = 'icon-btn',
}: {
  onConfirm: () => void
  label?: ReactNode
  confirmLabel?: string
  className?: string
}) {
  const [armed, setArmed] = useState(false)
  return (
    <button
      className={className}
      style={armed ? { width: 'auto', padding: '0 12px', color: 'var(--danger)' } : undefined}
      onClick={() => {
        if (armed) {
          onConfirm()
          setArmed(false)
        } else {
          setArmed(true)
          window.setTimeout(() => setArmed(false), 3000)
        }
      }}
      aria-label={armed ? confirmLabel : 'Удалить'}
    >
      {armed ? confirmLabel : (label ?? <Icon name="trash" size={20} />)}
    </button>
  )
}