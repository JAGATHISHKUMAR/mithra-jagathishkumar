import { ChevronLeft, ChevronRight, CircleCheck, Target } from 'lucide-react'
import { ProgressBar } from '../../components/ui/ProgressBar'
import type { Statement } from '../../services/people/peopleApi'
import { rupees } from '../../../shared/people'
import { monthName, shiftMonth, whenAt } from './format'

/** ‹ December 2026 › — never past the current month. */
export function MonthPicker({ month, current, onChange }: { month: string; current: string; onChange: (m: string) => void }) {
  return (
    <div role="group" aria-label="Month" className="flex items-center gap-1 rounded-xl border border-line bg-surface p-1">
      <button type="button" onClick={() => onChange(shiftMonth(month, -1))} className="grid size-8 place-items-center rounded-lg hover:bg-canvas" aria-label="Previous month"><ChevronLeft className="size-4" aria-hidden /></button>
      <span className="min-w-32 text-center text-sm font-medium" aria-live="polite">{monthName(month)}</span>
      <button type="button" onClick={() => onChange(shiftMonth(month, 1))} disabled={month >= current} className="grid size-8 place-items-center rounded-lg hover:bg-canvas disabled:opacity-40" aria-label="Next month"><ChevronRight className="size-4" aria-hidden /></button>
    </div>
  )
}

const STATUS_WORDS: Record<Statement['status'], string> = { estimate: 'Estimate so far', approved: 'Approved · to be paid', paid: 'Paid', not_linked: 'Not on the field team' }

export function StatementBadge({ status }: { status: Statement['status'] }) {
  const cls = status === 'paid' ? 'bg-green-50 text-green-800 ring-green-200' : status === 'approved' ? 'bg-brand-50 text-brand-700 ring-brand-200' : 'bg-canvas text-ink-700 ring-line'
  return <span className={`inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>{STATUS_WORDS[status]}</span>
}

/** The month's incentive, rule by rule, with progress towards targets. */
export function StatementLines({ s }: { s: Statement }) {
  if (!s.linked) return <p className="text-sm text-ink-500">Incentives come from finished work assigned to a field-team member. This account is not linked to one.</p>
  if (!s.lines.length) return <p className="text-sm text-ink-500">No incentives are set up yet. HR or your org admin sets them under Pay &amp; incentives.</p>
  return (
    <>
      <ul className="divide-y divide-line">
        {s.lines.map((l) => (
          <li key={l.rule} className="flex items-start justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm">
                {l.kind === 'target' ? (l.met ? <CircleCheck className="size-4 text-status-completed" aria-hidden /> : <Target className="size-4 text-ink-500" aria-hidden />) : null}
                {l.label}
              </p>
              <p className="text-xs text-ink-500">
                {l.kind === 'target' && l.progress ? (l.met ? `Reached: ${l.count} finished` : `${l.progress.done} of ${l.progress.of} so far`) : l.kind === 'share_of_field' ? `${l.count} finished · ${rupees(l.base ?? 0)} in all` : l.kind === 'levels' ? `${l.count} finished · ${l.base !== null ? `${rupees(l.base)} each` : 'no level reached yet'}${l.progress ? ` · next level at ${l.progress.of}` : ''}` : `${l.count} finished`}
              </p>
              {l.kind === 'target' && l.progress && !l.met && <div className="mt-1 max-w-56"><ProgressBar value={l.progress.done / l.progress.of} label={`${l.progress.done} of ${l.progress.of}`} /></div>}
            </div>
            <p className="shrink-0 font-medium tabular-nums">{rupees(l.amount)}</p>
          </li>
        ))}
      </ul>
      <p className="mt-2 flex justify-between border-t border-line pt-2 font-semibold"><span>Total</span><span className="tabular-nums">{rupees(s.total)}</span></p>
      {s.status === 'estimate' && <p className="mt-1 text-xs text-ink-500">Counted from work finished this month (by the day it was last changed after being done). HR approves the final amount.</p>}
      {s.approved && <p className="mt-1 text-xs text-ink-500">Approved by {s.approved.by} · {whenAt(s.approved.at)}</p>}
      {s.paid && <p className="mt-1 text-xs text-ink-500">Paid {whenAt(s.paid.at)}{s.paid.ref ? ` · ref. ${s.paid.ref}` : ''}</p>}
    </>
  )
}
