/**
 * Tasks and visit reports for the field screens.
 *
 * On platform records (normal): every change is shown at once and written to the platform in the background:
 * task status/reschedule → PATCH mw__field_task, visit reports → new mw__collection_visit records, follow-up tasks →
 * new mw__field_task records. A failed write is reported and the screens re-read the platform's records.
 * Tasks about sourcing leads stay on this device (leads are not platform records yet).
 *
 * On the built-in demo data (platform not reachable or template not installed): changes are kept in
 * localStorage for the current day only, because the synthetic data is regenerated relative to "today".
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { dataSource, tasks as dataTasks, visitHistory } from '../../data/demo'
import { useFieldData } from '../../data/fieldDataContext'
import { createRecord, deleteRecord, FIELD_OBJECTS, patchRecord, syncMessage, taskToRecord, visitToRecord } from '../../data/platformFieldData'
import type { Task, VisitRecord } from '../../types'
import { today } from '../../utils/date'
import { TaskContext, type TaskStoreValue } from './useTasks'

const STORAGE_KEY = 'mithra.tasks.v2'
/** On platform records only tasks about leads are kept on the device. */
const LOCAL_KEY = 'mithra.leadtasks.v1'

type State = { tasks: Task[]; visits: VisitRecord[] }
const onDevice = (t: Task) => !!t.leadId

function loadDemo(seed: State): State {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return seed
    const saved = JSON.parse(raw) as { day: string } & State
    if (saved.day !== today() || !Array.isArray(saved.tasks) || !Array.isArray(saved.visits)) return seed
    // Every seeded task must still be there; anything else was created on this device.
    const ids = new Set(saved.tasks.map((t) => t.id))
    if (!seed.tasks.every((t) => ids.has(t.id))) return seed
    return { tasks: saved.tasks, visits: saved.visits }
  } catch {
    return seed
  }
}

function loadLeadTasks(): Task[] {
  try {
    const saved = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null') as { day: string; tasks: Task[] } | null
    return saved && saved.day === today() && Array.isArray(saved.tasks) ? saved.tasks : []
  } catch {
    return []
  }
}

/** The state the screens start from for the current field data. */
function initial(): { platform: boolean; seed: State; state: State } {
  const platform = dataSource === 'platform'
  const seed: State = { tasks: dataTasks, visits: platform ? visitHistory : [] }
  if (platform) return { platform, seed, state: { tasks: [...dataTasks, ...loadLeadTasks()], visits: visitHistory } }
  return { platform, seed, state: loadDemo(seed) }
}

export function TaskProvider({ children }: { children: ReactNode }) {
  const { version, source, reload, reportSyncError } = useFieldData()
  const [init, setInit] = useState(initial)
  const [state, setState] = useState<State>(init.state)
  // New field data (platform loaded, a re-read, or the device copy confirmed by the platform): start again from it.
  const dataId = `${version}:${source}`
  const [seen, setSeen] = useState(dataId)
  if (seen !== dataId) {
    const next = initial()
    setSeen(dataId)
    setInit(next)
    setState(next.state)
  }
  const { platform, seed } = init

  // Persist what belongs on the device.
  useEffect(() => {
    try {
      localStorage.removeItem('mithra.tasks.v1')
      if (platform) {
        const local = state.tasks.filter(onDevice)
        if (local.length) localStorage.setItem(LOCAL_KEY, JSON.stringify({ day: today(), tasks: local }))
        else localStorage.removeItem(LOCAL_KEY)
      } else if (state === seed) localStorage.removeItem(STORAGE_KEY)
      else localStorage.setItem(STORAGE_KEY, JSON.stringify({ day: today(), ...state }))
    } catch {
      // Storage full or blocked (private mode): changes still work for this session.
    }
  }, [state, platform, seed])

  // Records created from this device: local id → platform record id (once the server answers).
  const created = useRef(new Map<string, Promise<string>>())
  const recordId = useCallback((id: string) => created.current.get(id) ?? Promise.resolve(id), [])
  const write = useCallback(
    (op: () => Promise<unknown>) => {
      op().catch((e: unknown) => {
        reportSyncError(`Not saved to MITHRA: ${syncMessage(e)} The screens now show the saved records.`)
        reload()
      })
    },
    [reload, reportSyncError],
  )

  const tasksRef = useRef(state.tasks)
  useEffect(() => {
    tasksRef.current = state.tasks
  }, [state.tasks])
  const update = useCallback(
    (id: string, fn: (t: Task) => Task) => {
      const before = tasksRef.current.find((t) => t.id === id)
      if (!before) return
      const after = fn(before)
      tasksRef.current = tasksRef.current.map((t) => (t.id === id ? after : t))
      setState((s) => ({ ...s, tasks: s.tasks.map((t) => (t.id === id ? after : t)) }))
      if (platform && !onDevice(after)) write(async () => patchRecord(FIELD_OBJECTS.task, await recordId(id), taskToRecord(after)))
    },
    [platform, write, recordId],
  )

  const store = useMemo<TaskStoreValue>(
    () => ({
      tasks: state.tasks,
      visits: platform ? state.visits : [...state.visits, ...visitHistory],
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
      addTask: (task) => {
        tasksRef.current = [...tasksRef.current, task]
        setState((s) => ({ ...s, tasks: [...s.tasks, task] }))
        if (platform && !onDevice(task)) {
          const p = createRecord(FIELD_OBJECTS.task, taskToRecord(task))
          created.current.set(task.id, p)
          write(() => p)
        }
      },
      removeTask: (id) => {
        const task = tasksRef.current.find((t) => t.id === id)
        tasksRef.current = tasksRef.current.filter((t) => t.id !== id)
        setState((s) => ({ ...s, tasks: s.tasks.filter((t) => t.id !== id) }))
        if (platform && task && !onDevice(task)) write(async () => deleteRecord(FIELD_OBJECTS.task, await recordId(id)))
      },
      addVisit: (visit) => {
        setState((s) => ({ ...s, visits: [visit, ...s.visits] }))
        if (platform) {
          const p = createRecord(FIELD_OBJECTS.visit, visitToRecord(visit))
          created.current.set(visit.id, p)
          write(() => p)
        }
      },
      removeVisit: (id) => {
        setState((s) => ({ ...s, visits: s.visits.filter((v) => v.id !== id) }))
        if (platform) write(async () => deleteRecord(FIELD_OBJECTS.visit, await recordId(id)))
      },
      reset: () => (platform ? reload() : setState(seed)),
      isModified: !platform && state !== seed,
    }),
    [state, platform, seed, update, write, recordId, reload],
  )

  return <TaskContext value={store}>{children}</TaskContext>
}
