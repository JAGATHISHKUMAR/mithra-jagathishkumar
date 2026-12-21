import type { TaskStatus, VisitStatus } from '../../types'

const STYLES: Record<VisitStatus | TaskStatus, { label: string; cls: string }> = {
  pending: { label: 'Pending', cls: 'bg-amber-50 text-amber-800 ring-amber-200' },
  completed: { label: 'Completed', cls: 'bg-green-50 text-green-800 ring-green-200' },
  overdue: { label: 'Overdue', cls: 'bg-red-50 text-red-800 ring-red-200' },
  none: { label: 'No open task', cls: 'bg-slate-50 text-slate-600 ring-slate-200' },
  'in-progress': { label: 'In progress', cls: 'bg-blue-50 text-blue-800 ring-blue-200' },
  rescheduled: { label: 'Rescheduled', cls: 'bg-slate-100 text-slate-700 ring-slate-300' },
}

export function StatusPill({ status }: { status: VisitStatus | TaskStatus }) {
  const s = STYLES[status]
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.cls}`}>{s.label}</span>
}
