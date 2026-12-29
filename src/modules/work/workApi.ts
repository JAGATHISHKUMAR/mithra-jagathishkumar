import { useCallback, useEffect, useState } from 'react'
import { papi } from '../../services/platform/api'

/** One piece of field work from any module (a task, an order, a delivery, an inspection…), as GET /work returns it. */
export type WorkItem = {
  object: string
  object_label: string
  noun: string
  id: string
  title: string
  due: string | null
  due_time: string | null
  overdue: boolean
  done: boolean
  state: { value: string; label: string; category: 'open' | 'in_progress' | 'closed' } | null
  assignee: { id: string; name: string } | null
  location: { lat: number; lng: number; from: string } | null
  subjects: { field: string; label: string; datatype: string; value: unknown; display: string }[]
  app: { api_name: string; label: string; color?: string; icon?: string } | null
  updated_at: string
  synthetic: boolean
}

export type WorkList = {
  items: WorkItem[]
  /** YYYY-MM-DD, India time, as the server counts days. */
  today: string
  /** The field-team member the signed-in user is; null for admins and managers who are not on the team. */
  person: { id: string; name: string } | null
  /** The kinds of work the installed modules declare. */
  objects: { object: string; noun: string; label: string }[]
}

export type WorkScope = 'me' | 'team'

/** Loads the work list; `reload` asks again (after a change, or "Try again"). */
export function useWork(scope: WorkScope) {
  const [data, setData] = useState<{ scope: WorkScope; list: WorkList } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<WorkList>(`/work?scope=${scope}`, { signal: ctrl.signal }).then(
      (list) => {
        setData({ scope, list })
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [scope, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  return { list: data?.scope === scope ? data.list : null, error, reload }
}

const DAY_MS = 86_400_000
const dayNumber = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS

/** "Overdue · 3 days", "Today 14:30", "Tomorrow", "Fri 26 Dec" or "No date". */
export function dueText(w: Pick<WorkItem, 'due' | 'due_time' | 'overdue' | 'done'>, today: string): string {
  if (!w.due) return 'No date'
  const diff = dayNumber(w.due) - dayNumber(today)
  const time = w.due_time ? ` ${w.due_time}` : ''
  if (w.overdue) return `Overdue · ${-diff} day${diff === -1 ? '' : 's'}`
  if (diff === 0) return `Today${time}`
  if (diff === 1) return `Tomorrow${time}`
  if (diff === -1) return `Yesterday${time}`
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${w.due}T00:00:00Z`)) + time
}

export type Bucket = 'overdue' | 'today' | 'upcoming' | 'undated' | 'done'

export function bucketOf(w: WorkItem, today: string): Bucket {
  if (w.done) return 'done'
  if (w.overdue) return 'overdue'
  if (!w.due) return 'undated'
  return w.due <= today ? 'today' : 'upcoming'
}

/** A My work tab: everything not done, or one bucket. */
export type Tab = 'open' | Bucket

export const inTab = (w: WorkItem, tab: Tab, today: string) => (tab === 'open' ? !w.done : bucketOf(w, today) === tab)

export const workLink = (w: Pick<WorkItem, 'object' | 'id'>) => `/o/${w.object}/${w.id}`
