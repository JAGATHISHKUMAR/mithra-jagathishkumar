import { CheckCircle2, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ToastContext } from './useToast'

type ToastData = { id: number; message: string; undo?: () => void }
/** One toast at a time, announced politely; stays 6 s (longer while hovered/focused). */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<ToastData | null>(null)
  const [held, setHeld] = useState(false)
  const seq = useRef(0)

  const show = useCallback((message: string, undo?: () => void) => setToast({ id: ++seq.current, message, undo }), [])

  useEffect(() => {
    if (!toast || held) return
    const t = setTimeout(() => setToast(null), 6000)
    return () => clearTimeout(t)
  }, [toast, held])

  return (
    <ToastContext value={{ show }}>
      {children}
      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-50 flex justify-center px-4 lg:bottom-6">
        {toast && (
          <div
            key={toast.id}
            className="pointer-events-auto flex max-w-md items-center gap-3 rounded-xl bg-ink-950 py-2.5 pl-4 pr-2 text-sm text-white shadow-card"
            onMouseEnter={() => setHeld(true)}
            onMouseLeave={() => setHeld(false)}
            onFocus={() => setHeld(true)}
            onBlur={() => setHeld(false)}
          >
            <CheckCircle2 className="size-4 shrink-0 text-brand-500" aria-hidden />
            <span className="min-w-0 flex-1">{toast.message}</span>
            {toast.undo && (
              <button
                className="rounded-lg px-2.5 py-1 font-semibold text-brand-100 hover:bg-white/10"
                onClick={() => {
                  toast.undo?.()
                  setToast(null)
                }}
              >
                Undo
              </button>
            )}
            <button className="rounded-lg p-1 text-white/70 hover:bg-white/10" onClick={() => setToast(null)} aria-label="Dismiss">
              <X className="size-4" />
            </button>
          </div>
        )}
      </div>
    </ToastContext>
  )
}
