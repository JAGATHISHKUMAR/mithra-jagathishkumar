import { customers, groups } from '../../data/demo'
import { isOpen, isOverdue, TASK_TYPE_LABEL } from '../../data/selectors'
import type { LatLng, Task } from '../../types'
import { today } from '../../utils/date'

export type Candidate = {
  /** Customer or group id (also the map focus id). */
  id: string
  kind: 'customer' | 'group'
  name: string
  place: string
  location: LatLng
  /** Today's (or overdue) open task for this place, if any. */
  task?: Task
  taskLabel?: string
  overdue: boolean
}

/** Places an officer may visit: their customers and group meetings, with today's open task attached. */
export function candidatesFor(officerId: string, tasks: Task[]): Candidate[] {
  const day = today()
  const due = tasks.filter((t) => t.officerId === officerId && isOpen(t) && t.dueDate <= day)
  const taskFor = (id: string) => due.filter((t) => t.customerId === id || t.groupId === id).sort((a, b) => (a.dueDate + a.dueTime).localeCompare(b.dueDate + b.dueTime))[0]
  const list: Candidate[] = [
    ...groups.filter((g) => g.officerId === officerId).map((g) => ({ id: g.id, kind: 'group' as const, name: g.name, place: g.address.split(',')[1]?.trim() ?? '', location: g.location })),
    ...customers.filter((c) => c.officerId === officerId).map((c) => ({ id: c.id, kind: 'customer' as const, name: c.name, place: c.locality, location: c.location })),
  ].map((c) => {
    const task = taskFor(c.id)
    return { ...c, task, taskLabel: task ? `${TASK_TYPE_LABEL[task.type]} · ${task.dueTime}` : undefined, overdue: task ? isOverdue(task, day) : false }
  })
  // Places with work due first (overdue, then by time); the rest after.
  return list.sort((a, b) => Number(!!b.task) - Number(!!a.task) || Number(b.overdue) - Number(a.overdue) || (a.task?.dueTime ?? '').localeCompare(b.task?.dueTime ?? ''))
}
