import { ListChecks, RotateCcw } from 'lucide-react'
import { useMemo, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID, dataSource } from '../../data/demo'
import { isOpen, isOverdue, summarise, TASK_TYPE_LABEL, tasksForOfficer, todaysTasks } from '../../data/selectors'
import type { Task, TaskType } from '../../types'
import { today } from '../../utils/date'
import { TaskCard } from './TaskCard'
import { useTasks } from './useTasks'

type View = 'today' | 'upcoming' | 'overdue' | 'completed' | 'all'
const VIEWS: { id: View; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'overdue', label: 'Overdue' },
  { id: 'upcoming', label: 'Upcoming' },
  { id: 'completed', label: 'Completed' },
  { id: 'all', label: 'All' },
]
const byTime = (a: Task, b: Task) => (a.dueDate + a.dueTime).localeCompare(b.dueDate + b.dueTime)

export function TasksPage() {
  const { tasks, reset, isModified } = useTasks()
  // Filters live in the URL so a filtered list survives reloads and can be linked.
  const [params, setParams] = useSearchParams()
  const view = (VIEWS.some((v) => v.id === params.get('view')) ? params.get('view') : 'today') as View
  const type = (params.get('type') ?? 'all') as TaskType | 'all'
  const setFilter = (key: 'view' | 'type', value: string) => {
    const next = new URLSearchParams(params)
    if ((key === 'view' && value === 'today') || (key === 'type' && value === 'all')) next.delete(key)
    else next.set(key, value)
    setParams(next, { replace: true })
  }

  const mine = useMemo(() => tasksForOfficer(CURRENT_OFFICER_ID, tasks), [tasks])
  const day = today()
  const buckets = useMemo<Record<View, Task[]>>(
    () => ({
      today: todaysTasks(CURRENT_OFFICER_ID, tasks, day),
      overdue: mine.filter((t) => isOverdue(t, day)).sort(byTime),
      upcoming: mine.filter((t) => isOpen(t) && t.dueDate > day).sort(byTime),
      completed: mine.filter((t) => t.status === 'completed').sort((a, b) => byTime(b, a)),
      all: [...mine].sort(byTime),
    }),
    [mine, tasks, day],
  )
  const list = buckets[view].filter((t) => type === 'all' || t.type === type)
  const todayStats = summarise(buckets.today, day)

  let body: ReactNode
  if (list.length === 0) {
    const filtered = type !== 'all'
    body = (
      <EmptyState icon={ListChecks} title={filtered ? 'No tasks of this type here' : view === 'overdue' ? 'Nothing overdue' : 'No tasks here'}>
        {filtered ? (
          <button className="text-brand-700 underline" onClick={() => setFilter('type', 'all')}>Show all task types</button>
        ) : view === 'overdue' ? 'You are on top of your follow-ups.' : 'Try another tab.'}
      </EmptyState>
    )
  } else {
    body = <div className="divide-y divide-line px-4 sm:px-5">{list.map((t) => <TaskCard key={t.id} task={t} />)}</div>
  }

  return (
    <div className="page-left max-w-4xl space-y-4 p-4 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Tasks</h1>
        <div className="flex items-center gap-2">
          <SyntheticBadge />
          {isModified && (
            <button onClick={reset} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-500 hover:bg-surface hover:text-ink-900" title="Discard today's status changes and restore the demo tasks">
              <RotateCcw className="size-3.5" aria-hidden /> {dataSource === 'demo' ? 'Reset demo tasks' : 'Undo changes on this device'}
            </button>
          )}
        </div>
      </div>

      <Card className="p-4">
        <ProgressBar value={todayStats.progress} label={`Today · ${todayStats.completed} of ${todayStats.assigned} done · ${todayStats.overdue} overdue`} />
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Task view" className="flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1">
          {VIEWS.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setFilter('view', v.id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-medium ${view === v.id ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}
            >
              {v.label} <span className={`tabular-nums ${view === v.id ? 'text-brand-700' : 'text-ink-500'}`}>{buckets[v.id].length}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-ink-700">
          Type
          <select value={type} onChange={(e) => setFilter('type', e.target.value)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm">
            <option value="all">All types</option>
            {Object.entries(TASK_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
      </div>

      <Card role="tabpanel" aria-label={`${VIEWS.find((v) => v.id === view)?.label} tasks`}>{body}</Card>
      <p className="text-xs text-ink-500">{dataSource === 'platform' ? 'Status changes are saved to MITHRA as field task records.' : 'Status changes are saved on this device for today only, because the platform server is not in use.'}</p>
    </div>
  )
}
