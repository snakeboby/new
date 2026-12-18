import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'

export interface ToastOptions {
  message: string
  kind?: 'info' | 'error' | 'success'
  duration?: number
  actionLabel?: string
  onAction?: () => void
}

interface ToastItem extends ToastOptions {
  id: number
}

const ToastContext = createContext<{ toast: (o: ToastOptions) => void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const counter = useRef(0)

  const toast = useCallback((options: ToastOptions) => {
    const id = ++counter.current
    setItems((list) => [...list.slice(-2), { ...options, id }])
    const ttl = options.duration ?? (options.kind === 'error' ? 6000 : 3200)
    window.setTimeout(() => setItems((list) => list.filter((t) => t.id !== id)), ttl)
  }, [])

  const value = useMemo(() => ({ toast }), [toast])

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
            <span className="grow">{t.message}</span>
            {t.actionLabel && (
              <button
                className="btn btn-sm btn-ghost"
                onClick={() => {
                  t.onAction?.()
                  setItems((list) => list.filter((x) => x.id !== t.id))
                }}
              >
                {t.actionLabel}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast должен вызываться внутри ToastProvider')
  return ctx.toast
}

/** Копирование в буфер обмена с тостом */
export function useCopy() {
  const toast = useToast()
  return useCallback(
    async (text: string, label = 'Скопировано') => {
      try {
        await navigator.clipboard.writeText(text)
        toast({ message: label, kind: 'success' })
      } catch {
        toast({ message: 'Не удалось скопировать', kind: 'error' })
      }
    },
    [toast],
  )
}

/** Закрытие по Escape и блокировка прокрутки под шитом */
export function useSheetBehaviour(open: boolean, onClose: () => void) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = prev
    }
  }, [open, onClose])
}