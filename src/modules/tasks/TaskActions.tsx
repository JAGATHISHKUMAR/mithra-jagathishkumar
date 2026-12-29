import { CalendarClock, Check, Play, RotateCcw } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { useToast } from '../../components/ui/useToast'
import { taskSubject } from '../../data/selectors'
import type { Task, TaskStatus } from '../../types'
import { isoDay, relativeDay, today } from '../../utils/date'
import { useTasks } from './useTasks'

const STATUS_WORD: Record<TaskStatus, string> = {
  pending: 'pending',
  'in-progress': 'in progress',
  completed: 'completed',
  rescheduled: 'rescheduled',
}

const btn = 'inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors disabled:opacity-50'
const primary = `${btn} bg-brand-600 text-white hover:bg-brand-hover`
const secondary = `${btn} border border-line bg-surface text-ink-900 hover:bg-canvas`

/** Status controls for one task: Start, Complete, Reschedule, Reopen, with Undo through the toast. */
export function TaskActions({ task }: { task: Task }) {
  const { setStatus, reschedule, restore } = useTasks()
  const toast = useToast()
  const [rescheduling, setRescheduling] = useState(false)
  const name = taskSubject(task).name

  const change = (status: TaskStatus) => {
    const before = task
    setStatus(task.id, status)
    toast.show(`${name}: marked ${STATUS_WORD[status]}.`, () => restore(before))
  }

  if (rescheduling) {
    return (
      <RescheduleForm
        task={task}
        onCancel={() => setRescheduling(false)}
        onSave={(r) => {
          const before = task
          reschedule(task.id, r)
          setRescheduling(false)
          toast.show(`${name}: rescheduled to ${relativeDay(r.dueDate)} ${r.dueTime}.`, () => restore(before))
        }}
      />
    )
  }

  return (
    <div className="flex flex-wrap gap-2">
      {(task.status === 'pending' || task.status === 'rescheduled') && (
        <button className={secondary} onClick={() => change('in-progress')}>
          <Play className="size-3.5" aria-hidden /> Start
        </button>
      )}
      {task.status !== 'completed' && (
        <>
          <button className={primary} onClick={() => change('completed')}>
            <Check className="size-3.5" aria-hidden /> Complete
          </button>
          <button className={secondary} onClick={() => setRescheduling(true)}>
            <CalendarClock className="size-3.5" aria-hidden /> Reschedule
          </button>
        </>
      )}
      {task.status === 'in-progress' && (
        <button className={secondary} onClick={() => change('pending')}>
          <RotateCcw className="size-3.5" aria-hidden /> Back to pending
        </button>
      )}
      {task.status === 'completed' && (
        <button className={secondary} onClick={() => change('pending')}>
          <RotateCcw className="size-3.5" aria-hidden /> Reopen
        </button>
      )}
    </div>
  )
}

const REASONS = ['Customer not available', 'Customer requested a later date', 'Route / time constraint', 'Other']

function RescheduleForm({ task, onSave, onCancel }: { task: Task; onSave: (r: { dueDate: string; dueTime: string; reason?: string }) => void; onCancel: () => void }) {
  const uid = useId()
  const [dueDate, setDueDate] = useState(() => (task.dueDate > today() ? task.dueDate : isoDay(1)))
  const [dueTime, setDueTime] = useState(task.dueTime)
  const [reason, setReason] = useState(REASONS[0])
  const [error, setError] = useState<string | null>(null)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!dueDate || dueDate < today()) return setError('Choose today or a later date.')
    if (!dueTime) return setError('Choose a time.')
    onSave({ dueDate, dueTime, reason })
  }

  const field = 'mt-1 w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm'
  return (
    <form onSubmit={submit} className="rounded-xl border border-line bg-canvas p-3" aria-label={`Reschedule ${task.title}`}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="text-xs font-medium text-ink-700" htmlFor={`${uid}-d`}>
          New date
          <input id={`${uid}-d`} type="date" required min={today()} value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={field} />
        </label>
        <label className="text-xs font-medium text-ink-700" htmlFor={`${uid}-t`}>
          Time
          <input id={`${uid}-t`} type="time" required value={dueTime} onChange={(e) => setDueTime(e.target.value)} className={field} />
        </label>
        <label className="text-xs font-medium text-ink-700" htmlFor={`${uid}-r`}>
          Reason
          <select id={`${uid}-r`} value={reason} onChange={(e) => setReason(e.target.value)} className={field}>
            {REASONS.map((r) => <option key={r}>{r}</option>)}
          </select>
        </label>
      </div>
      {error && <p className="mt-2 text-xs text-status-overdue" role="alert">{error}</p>}
      <div className="mt-3 flex gap-2">
        <button type="submit" className={primary}>Save new time</button>
        <button type="button" className={secondary} onClick={onCancel}>Cancel</button>
      </div>
    </form>
  )
}
