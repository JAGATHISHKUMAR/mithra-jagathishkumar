import type { LucideIcon } from 'lucide-react'
import { Card } from './Card'

type Tone = 'brand' | 'completed' | 'pending' | 'overdue' | 'group'

/**
 * One key figure: what it is, the number, and an optional line of context.
 * Colour is spent only where it carries meaning: a warning tone colours the number when it is
 * not zero (3 overdue is red, 0 overdue is not). The icon is a quiet label mark, not decoration.
 */
export function StatCard({ label, value, icon: Icon, tone = 'brand', hint }: { label: string; value: number | string; icon: LucideIcon; tone?: Tone; hint?: string }) {
  const alarming = (tone === 'overdue' || tone === 'pending') && value !== 0 && value !== '0'
  const valueColour = alarming ? (tone === 'overdue' ? 'text-status-overdue' : 'text-status-pending') : 'text-ink-900'
  return (
    <Card className="px-4 py-3.5">
      <p className="flex items-center gap-1.5 text-xs font-medium text-ink-500">
        <Icon className="size-3.5 shrink-0 text-ink-300" aria-hidden />
        <span className="truncate">{label}</span>
      </p>
      <p className={`mt-1.5 text-2xl font-semibold leading-none tracking-tight tabular-nums ${valueColour}`}>{value}</p>
      {hint && <p className="mt-1 truncate text-xs text-ink-500">{hint}</p>}
    </Card>
  )
}
