import type { Customer, Task, VisitRecord, VisitStatus } from '../types'
import { today } from '../utils/date'
import { aliases, branches, customers, groups, officers } from './demo'

/** Find by id, or by a built-in demo id that maps to a platform record (see FieldData.aliases). */
const byId = <T extends { id: string }>(list: T[], id: string) => list.find((x) => x.id === id) ?? (aliases[id] ? list.find((x) => x.id === aliases[id]) : undefined)

export const getOfficer = (id: string) => byId(officers, id)
export const getBranch = (id: string) => byId(branches, id)
export const getCustomer = (id: string) => byId(customers, id)
export const getGroup = (id: string) => byId(groups, id)

const OPEN: Task['status'][] = ['pending', 'in-progress', 'rescheduled']

export const isOpen = (t: Task) => OPEN.includes(t.status)
/** Open task whose due date has passed (a rescheduled task carries its new date). */
export const isOverdue = (t: Task, day = today()) => isOpen(t) && t.dueDate < day

export const tasksForOfficer = (officerId: string, all: Task[]) => all.filter((t) => t.officerId === officerId)

/** Today's work: tasks due today plus anything overdue and still open. */
export function todaysTasks(officerId: string, all: Task[], day = today()): Task[] {
  return tasksForOfficer(officerId, all)
    .filter((t) => t.dueDate === day || isOverdue(t, day))
    .sort((a, b) => (a.dueDate + a.dueTime).localeCompare(b.dueDate + b.dueTime))
}

export function summarise(list: Task[], day = today()) {
  const completed = list.filter((t) => t.status === 'completed').length
  return {
    assigned: list.length,
    completed,
    pending: list.filter(isOpen).length,
    inProgress: list.filter((t) => t.status === 'in-progress').length,
    rescheduled: list.filter((t) => t.status === 'rescheduled').length,
    overdue: list.filter((t) => isOverdue(t, day)).length,
    groupMeetings: list.filter((t) => t.type === 'group-meeting').length,
    followUps: list.filter((t) => t.type === 'follow-up' || t.type === 'ptp-follow-up').length,
    progress: list.length ? completed / list.length : 0,
  }
}

/** Visit status for a customer, derived from their tasks. */
export function customerVisitStatus(customerId: string, all: Task[], day = today()): VisitStatus {
  const mine = all.filter((t) => t.customerId === customerId)
  if (mine.some((t) => isOverdue(t, day))) return 'overdue'
  if (mine.some((t) => isOpen(t) && t.dueDate <= day)) return 'pending'
  if (mine.some((t) => t.status === 'completed' && t.dueDate === day)) return 'completed'
  if (mine.some(isOpen)) return 'pending'
  return 'none'
}

export const customersForOfficer = (officerId: string): Customer[] => customers.filter((c) => c.officerId === officerId)

export const visitsForCustomer = (customerId: string, visits: VisitRecord[]) =>
  visits.filter((v) => v.customerId === customerId).sort((a, b) => b.date.localeCompare(a.date) || Number(a.synthetic) - Number(b.synthetic))

export function nextFollowUp(customerId: string, all: Task[]): Task | undefined {
  return all
    .filter((t) => t.customerId === customerId && isOpen(t))
    .sort((a, b) => (a.dueDate + a.dueTime).localeCompare(b.dueDate + b.dueTime))[0]
}

export const tasksForCustomer = (customerId: string, all: Task[]) =>
  all.filter((t) => t.customerId === customerId).sort((a, b) => (b.dueDate + b.dueTime).localeCompare(a.dueDate + a.dueTime))

/** Customer or group a task is about, for display. */
export function taskSubject(t: Task) {
  if (t.leadId) {
    // Lead tasks carry the prospect's name in their title ("Home verification – Name").
    return { name: t.title.split(' – ').slice(1).join(' – ') || t.leadId, place: 'New customer (sourcing)', href: `/sourcing/${t.leadId}` as string | undefined, mapId: undefined as string | undefined }
  }
  if (t.customerId) {
    const c = getCustomer(t.customerId)
    return { name: c?.name ?? t.customerId, place: c?.locality ?? '', href: `/customers/${t.customerId}` as string | undefined, mapId: t.customerId }
  }
  const g = t.groupId ? getGroup(t.groupId) : undefined
  return { name: g?.name ?? t.groupId ?? '', place: g?.address.split(',')[1]?.trim() ?? '', href: undefined, mapId: t.groupId }
}

export const TASK_TYPE_LABEL: Record<Task['type'], string> = {
  visit: 'Visit',
  'group-meeting': 'Group meeting',
  'follow-up': 'Follow-up',
  'ptp-follow-up': 'PTP follow-up',
  verification: 'Verification',
}
