import { MapPin } from 'lucide-react'
import { Link } from 'react-router'
import { StatusPill } from '../../components/ui/StatusPill'
import { isOverdue, TASK_TYPE_LABEL, taskSubject } from '../../data/selectors'
import type { Task } from '../../types'
import { relativeDay } from '../../utils/date'
import { TaskActions } from './TaskActions'

export function TaskCard({ task, showSubject = true }: { task: Task; showSubject?: boolean }) {
  const sub = taskSubject(task)
  const overdue = isOverdue(task)
  return (
    <article className="py-4" aria-label={task.title}>
      <div className="flex items-start gap-3">
        <div className="w-16 shrink-0">
          <p className="text-sm font-semibold tabular-nums">{task.dueTime}</p>
          <p className={`text-xs ${overdue ? 'font-medium text-status-overdue' : 'text-ink-500'}`}>{relativeDay(task.dueDate)}</p>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {showSubject && (sub.href ? <Link to={sub.href} className="font-medium hover:underline">{sub.name}</Link> : <span className="font-medium">{sub.name}</span>)}
            <span className="rounded-md bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-ink-700 ring-1 ring-inset ring-line">{TASK_TYPE_LABEL[task.type]}</span>
            <StatusPill status={task.status} />
            {overdue && <StatusPill status="overdue" />}
          </div>
          {showSubject && sub.place && (
            <p className="mt-0.5 flex items-center gap-1 text-xs text-ink-500">
              <MapPin className="size-3" aria-hidden />
              {sub.place}
              {sub.mapId && <Link to={`/map?focus=${sub.mapId}`} className="ml-1 text-brand-700 hover:underline">Show on map</Link>}
            </p>
          )}
          {task.notes && <p className="mt-1 text-sm text-ink-700">{task.notes}</p>}
          <div className="mt-3">
            <TaskActions task={task} />
          </div>
        </div>
      </div>
    </article>
  )
}
