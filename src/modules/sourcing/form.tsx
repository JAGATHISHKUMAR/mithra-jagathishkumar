import type { ReactNode } from 'react'
import { STAGE_META } from './leadRules'
import type { LeadStage } from '../../types'


/** Label, control and error message, wired for screen readers (`errId` goes in the control's aria-describedby). */
export function Field({ id, label, error, hint, optional, wide, children }: { id: string; label: string; error?: string; hint?: string; optional?: boolean; wide?: boolean; children: ReactNode }) {
  return (
    <div className={wide ? 'sm:col-span-2' : ''}>
      <label htmlFor={id} className="text-sm font-medium text-ink-900">
        {label} {optional && <span className="font-normal text-ink-500">(optional)</span>}
      </label>
      {children}
      {hint && !error && <p id={`${id}-hint`} className="mt-1 text-xs text-ink-500">{hint}</p>}
      {error && <p id={`${id}-err`} className="mt-1 text-sm text-red-700">{error}</p>}
    </div>
  )
}


export function StagePill({ stage }: { stage: LeadStage }) {
  const m = STAGE_META[stage]
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${m.className}`}>{m.label}</span>
}
