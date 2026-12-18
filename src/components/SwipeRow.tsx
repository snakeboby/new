import { useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent, type ReactNode } from 'react'
import { Icon, type IconName } from './Icon'
import { haptic } from '../lib/haptics'

export interface SwipeAction {
  icon: IconName
  label: string
  tone?: 'ok' | 'danger' | 'accent'
  onAction: () => void
}

interface SwipeRowProps {
  children: ReactNode
  /** свайп вправо (слева от содержимого) */
  leading?: SwipeAction
  /** свайп влево (справа от содержимого) */
  trailing?: SwipeAction
  className?: string
}

const TRIGGER = 72
const MAX_OFFSET = 108

/**
 * Строка списка со свайпами (как в iOS).
 * Вправо — leading-действие, влево — trailing-действие.
 * Действие выполняется при отпускании, если свайп перешагнул порог;
 * обычный тап по содержимому продолжает работать.
 */
export function SwipeRow({ children, leading, trailing, className }: SwipeRowProps) {
  const [dx, setDx] = useState(0)
  const [dragging, setDragging] = useState(false)
  const start = useRef<{ x: number; y: number; id: number } | null>(null)
  const axis = useRef<'none' | 'h' | 'v'>('none')
  const dxRef = useRef(0)
  const suppressClick = useRef(false)
  const suppressTimer = useRef<number | null>(null)

  const applyDx = (value: number) => {
    dxRef.current = value
    setDx(value)
  }

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse') return
    if (e.isPrimary === false) return
    if (suppressTimer.current) {
      window.clearTimeout(suppressTimer.current)
      suppressTimer.current = null
    }
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId }
    axis.current = 'none'
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current
    if (!s || s.id !== e.pointerId) return
    const moveX = e.clientX - s.x
    const moveY = e.clientY - s.y

    if (axis.current === 'none') {
      if (Math.abs(moveX) < 8 && Math.abs(moveY) < 8) return
      // вертикальный жест — отдаём скроллу
      if (Math.abs(moveY) > Math.abs(moveX) * 0.9) {
        axis.current = 'v'
        start.current = null
        return
      }
      axis.current = 'h'
      setDragging(true)
      try {
        e.currentTarget.setPointerCapture(e.pointerId)
      } catch {
        /* не поддерживается */
      }
    }
    if (axis.current !== 'h') return

    let next = moveX
    // нет действия в эту сторону — лёгкое сопротивление
    if (next > 0 && !leading) next *= 0.15
    if (next < 0 && !trailing) next *= 0.15
    const abs = Math.abs(next)
    if (abs > MAX_OFFSET) {
      next = Math.sign(next) * (MAX_OFFSET + (abs - MAX_OFFSET) * 0.25)
    }
    applyDx(next)
  }

  const finish = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current
    if (!s || s.id !== e.pointerId) return
    const wasHorizontal = axis.current === 'h'
    start.current = null
    axis.current = 'none'
    if (!wasHorizontal) return

    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      /* уже отпущен */
    }
    const value = dxRef.current
    setDragging(false)
    applyDx(0)

    // подавляем клик, который браузер может прислать после свайпа
    suppressClick.current = true
    suppressTimer.current = window.setTimeout(() => {
      suppressClick.current = false
      suppressTimer.current = null
    }, 300)

    if (value <= -TRIGGER && trailing) {
      haptic('medium')
      trailing.onAction()
    } else if (value >= TRIGGER && leading) {
      haptic('medium')
      leading.onAction()
    }
  }

  const onPointerCancel = () => {
    start.current = null
    axis.current = 'none'
    setDragging(false)
    applyDx(0)
  }

  const onClickCapture = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (!suppressClick.current) return
    e.stopPropagation()
    e.preventDefault()
    suppressClick.current = false
  }

  const showLeading = dx > 0 && leading
  const showTrailing = dx < 0 && trailing

  return (
    <div className={`swipe-row ${className ?? ''}`}>
      {leading && (
        <div
          className={`swipe-bg left tone-${leading.tone ?? 'accent'}`}
          style={{ opacity: showLeading ? Math.min(1, Math.abs(dx) / 40) : 0 }}
          aria-hidden
        >
          <Icon name={leading.icon} size={20} />
          <span>{leading.label}</span>
        </div>
      )}
      {trailing && (
        <div
          className={`swipe-bg right tone-${trailing.tone ?? 'danger'}`}
          style={{ opacity: showTrailing ? Math.min(1, Math.abs(dx) / 40) : 0 }}
          aria-hidden
        >
          <span>{trailing.label}</span>
          <Icon name={trailing.icon} size={20} />
        </div>
      )}
      <div
        className="swipe-content"
        style={{
          transform: `translate3d(${dx}px, 0, 0)`,
          transition: dragging ? 'none' : 'transform 0.22s cubic-bezier(0.2, 0.8, 0.2, 1)',
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={finish}
        onPointerCancel={onPointerCancel}
        onClickCapture={onClickCapture}
      >
        {children}
      </div>
    </div>
  )
}
