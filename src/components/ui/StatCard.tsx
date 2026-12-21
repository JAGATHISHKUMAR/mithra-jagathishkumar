import type { LucideIcon } from 'lucide-react'
import { Card } from './Card'

export function StatCard({ label, value, icon: Icon, tone = 'brand', hint }: { label: string; value: number | string; icon: LucideIcon; tone?: 'brand' | 'completed' | 'pending' | 'overdue' | 'group'; hint?: string }) {
  const tones = {
    brand: 'bg-brand-50 text-brand-700',
    completed: 'bg-green-50 text-status-completed',
    pending: 'bg-amber-50 text-status-pending',
    overdue: 'bg-red-50 text-status-overdue',
    group: 'bg-violet-50 text-status-group',
  }
  return (
    <Card className="flex items-center gap-3 p-4">
      <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${tones[tone]}`}>
        <Icon className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <p className="text-2xl font-semibold leading-none tabular-nums">{value}</p>
        <p className="mt-1 text-xs font-medium leading-tight text-ink-500">{label}</p>
        {hint && <p className="truncate text-xs text-ink-300">{hint}</p>}
      </div>
    </Card>
  )
}
