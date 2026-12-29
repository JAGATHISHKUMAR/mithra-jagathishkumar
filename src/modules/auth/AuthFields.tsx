import { ArrowRight, Eye, EyeOff } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { inputCls } from '../sourcing/formStyles'
import type { FormMessage } from './serverErrors'

export function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-medium text-ink-900">{label}</label>
      {children}
      {error ? <p id={`${id}-err`} className="mt-1 text-xs font-medium text-status-overdue">{error}</p> : hint ? <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">{hint}</p> : null}
    </div>
  )
}

export function PasswordInput({ id, value, onChange, error, autoComplete }: { id: string; value: string; onChange: (v: string) => void; error?: string; autoComplete: string }) {
  const [show, setShow] = useState(false)
  return (
    <div className="relative">
      <input
        id={id}
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} pr-10`}
        autoComplete={autoComplete}
        aria-invalid={!!error || undefined}
        aria-describedby={error ? `${id}-err` : undefined}
      />
      <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show} className="absolute right-1 top-1/2 mt-0.5 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-ink-500 hover:bg-canvas">
        {show ? <EyeOff className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
      </button>
    </div>
  )
}

export function FormError({ message }: { message: FormMessage | null }) {
  if (!message) return null
  return (
    <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">
      <p>{message.text}</p>
      {message.link && (
        <Link to={message.link.path} className="mt-1 inline-flex items-center gap-1 font-semibold text-red-900 underline underline-offset-2">
          Go to {message.link.title} <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      )}
    </div>
  )
}
