import { createContext, use } from 'react'
import type { Task, TaskStatus, VisitRecord } from '../../types'

export type Reschedule = { dueDate: string; dueTime: string; reason?: string }

export type TaskStoreValue = {
  tasks: Task[]
  /** Seeded demo history plus visit reports recorded on this device today. */
  visits: VisitRecord[]
  setStatus: (id: string, status: TaskStatus) => void
  reschedule: (id: string, r: Reschedule) => void
  /** Put a task back exactly as it was (used by Undo). */
  restore: (task: Task) => void
  addTask: (task: Task) => void
  removeTask: (id: string) => void
  addVisit: (visit: VisitRecord) => void
  removeVisit: (id: string) => void
  reset: () => void
  isModified: boolean
}

export const TaskContext = createContext<TaskStoreValue | null>(null)

export function useTasks(): TaskStoreValue {
  const ctx = use(TaskContext)
  if (!ctx) throw new Error('useTasks must be used inside <TaskProvider>')
  return ctx
}
