/**
 * Client-side store for the prototype: task status changes, tasks created on this device
 * (for example follow-ups from a visit report) and visit reports recorded on this device.
 * Persisted in localStorage for the current day only: the synthetic seed data is regenerated
 * relative to "today", so yesterday's saved state would no longer line up with it.
 * Will be replaced by the backend database (Supabase) in a later phase.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { tasks as seedTasks, visitHistory } from '../../data/demo'
import type { Task, VisitRecord } from '../../types'
import { today } from '../../utils/date'
import { TaskContext, type TaskStoreValue } from './useTasks'

const STORAGE_KEY = 'mithra.tasks.v2'

type Saved = { day: string; tasks: Task[]; visits: VisitRecord[] }
type State = { tasks: Task[]; visits: VisitRecord[] }

const SEED: State = { tasks: seedTasks, visits: [] }

function load(): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return SEED
    const saved = JSON.parse(raw) as Saved
    if (saved.day !== today() || !Array.isArray(saved.tasks) || !Array.isArray(saved.visits)) return SEED
    // Every seeded task must still be there; anything else was created on this device.
    const ids = new Set(saved.tasks.map((t) => t.id))
    if (!seedTasks.every((t) => ids.has(t.id))) return SEED
    return { tasks: saved.tasks, visits: saved.visits }
  } catch {
    return SEED
  }
}

export function TaskProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<State>(load)

  useEffect(() => {
    try {
      localStorage.removeItem('mithra.tasks.v1')
      if (state === SEED) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: today(), ...state } satisfies Saved))
    } catch {
      // Storage full or blocked (private mode): changes still work for this session.
    }
  }, [state])

  const update = useCallback(
    (id: string, fn: (t: Task) => Task) => setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? fn(t) : t)) })),
    [],
  )

  const store = useMemo<TaskStoreValue>(
    () => ({
      tasks: state.tasks,
      visits: [...state.visits, ...visitHistory],
      setStatus: (id, status) => update(id, (t) => ({ ...t, status })),
      reschedule: (id, r) =>
        update(id, (t) => ({
          ...t,
          status: 'rescheduled',
          dueDate: r.dueDate,
          dueTime: r.dueTime,
          notes: [t.notes, r.reason && `Rescheduled: ${r.reason}`].filter(Boolean).join(' · ') || undefined,
        })),
      restore: (task) => update(task.id, () => task),
      addTask: (task) => setState((s) => ({ ...s, tasks: [...s.tasks, task] })),
      removeTask: (id) => setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) })),
      addVisit: (visit) => setState((s) => ({ ...s, visits: [visit, ...s.visits] })),
      removeVisit: (id) => setState((s) => ({ ...s, visits: s.visits.filter((v) => v.id !== id) })),
      reset: () => setState(SEED),
      isModified: state !== SEED,
    }),
    [state, update],
  )

  return <TaskContext value={store}>{children}</TaskContext>
}
