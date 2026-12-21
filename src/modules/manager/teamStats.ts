/**
 * Branch-level figures for the manager dashboard. Everything is counted from the task store and
 * visit records (synthetic seed data plus changes made on this device); nothing is estimated.
 * "Today's work" means the same as on the field dashboard: tasks due today plus open overdue ones.
 */
import { branches, customers, officers } from '../../data/demo'
import { getCustomer, getGroup, isOpen, isOverdue, taskSubject, todaysTasks } from '../../data/selectors'
import { MARKER_COLOURS } from '../../services/mappls/config'
import type { Officer, Task, VisitRecord, VisitStatus } from '../../types'
import { today } from '../../utils/date'
import { formatINR } from '../../utils/format'

/** Mutually exclusive buckets, so they can be stacked. */
export type Breakdown = { completed: number; pending: number; inProgress: number; overdue: number }

export const BREAKDOWN_KEYS = ['completed', 'pending', 'inProgress', 'overdue'] as const
/** Order chosen so overdue (red) never sits next to pending (amber); checked with the palette validator. */
export const BREAKDOWN_META: Record<keyof Breakdown, { label: string; colour: string }> = {
  completed: { label: 'Completed', colour: '#16a34a' },
  pending: { label: 'Not started', colour: '#d97706' },
  inProgress: { label: 'In progress', colour: '#2563eb' },
  overdue: { label: 'Overdue', colour: '#dc2626' },
}

export function breakdown(list: Task[], day = today()): Breakdown {
  const b: Breakdown = { completed: 0, pending: 0, inProgress: 0, overdue: 0 }
  for (const t of list) {
    if (t.status === 'completed') b.completed++
    else if (isOverdue(t, day)) b.overdue++
    else if (t.status === 'in-progress') b.inProgress++
    else b.pending++
  }
  return b
}

export type OfficerRow = {
  officer: Officer
  today: Task[]
  breakdown: Breakdown
  assigned: number
  open: number
  groupMeetings: number
  followUps: number
  /** Open tasks after today (future workload). */
  upcoming: number
  reportsToday: number
  collectedToday: number
  progress: number
}

const isFollowUp = (t: Task) => t.type === 'follow-up' || t.type === 'ptp-follow-up'

export function officerRows(branchId: string | 'all', tasks: Task[], visits: VisitRecord[], day = today()): OfficerRow[] {
  return officers
    .filter((o) => branchId === 'all' || o.branchId === branchId)
    .map((officer) => {
      const list = todaysTasks(officer.id, tasks, day)
      const b = breakdown(list, day)
      const todaysVisits = visits.filter((v) => v.officerId === officer.id && v.date === day)
      return {
        officer,
        today: list,
        breakdown: b,
        assigned: list.length,
        open: b.pending + b.inProgress + b.overdue,
        groupMeetings: list.filter((t) => t.type === 'group-meeting').length,
        followUps: list.filter(isFollowUp).length,
        upcoming: tasks.filter((t) => t.officerId === officer.id && isOpen(t) && t.dueDate > day).length,
        reportsToday: todaysVisits.length,
        collectedToday: todaysVisits.reduce((s, v) => s + v.amountCollected, 0),
        progress: list.length ? b.completed / list.length : 0,
      }
    })
}

export function overview(rows: OfficerRow[]) {
  const sum = (f: (r: OfficerRow) => number) => rows.reduce((s, r) => s + f(r), 0)
  return {
    officers: rows.length,
    assigned: sum((r) => r.assigned),
    completed: sum((r) => r.breakdown.completed),
    pending: sum((r) => r.open),
    overdue: sum((r) => r.breakdown.overdue),
    groupMeetings: sum((r) => r.groupMeetings),
    followUps: sum((r) => r.followUps),
    reports: sum((r) => r.reportsToday),
    collected: sum((r) => r.collectedToday),
  }
}

export function branchRows(tasks: Task[], visits: VisitRecord[], day = today()) {
  return branches.map((branch) => {
    const rows = officerRows(branch.id, tasks, visits, day)
    return { branch, customers: customers.filter((c) => c.branchId === branch.id).length, ...overview(rows) }
  })
}

export type Insight = { id: string; tone: 'overdue' | 'pending' | 'brand'; text: string; basis: string; officerId?: string }

const firstName = (o: Officer) => o.name.split(' ')[0]
const names = (list: Task[]) => list.map((t) => taskSubject(t).name).join(', ').replace(/\.$/, '')
const listOf = (items: string[]) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)

/**
 * Explainable, rule-based observations for the manager. Each states the rule (basis) that
 * produced it and only uses counts from the records above.
 */
export function managerInsights(rows: OfficerRow[], tasks: Task[], day = today()): Insight[] {
  const out: Insight[] = []
  if (!rows.length) return out

  const most = Math.max(...rows.map((r) => r.breakdown.overdue))
  if (most > 0) {
    const leaders = rows.filter((r) => r.breakdown.overdue === most)
    const plural = most > 1 ? 's' : ''
    if (leaders.length === 1) {
      const top = leaders[0]
      out.push({
        id: 'overdue',
        tone: 'overdue',
        officerId: top.officer.id,
        text: `${top.officer.name} has ${most} overdue task${plural} (${names(top.today.filter((t) => isOverdue(t, day)))}), the most in the branch.`,
        basis: 'Open tasks whose due date has passed, counted per officer.',
      })
    } else {
      const total = rows.reduce((s, r) => s + r.breakdown.overdue, 0)
      out.push({
        id: 'overdue',
        tone: 'overdue',
        text: `${total} overdue tasks across the team: ${listOf(leaders.map((r) => firstName(r.officer)))} each have ${most}.`,
        basis: 'Open tasks whose due date has passed, counted per officer.',
      })
    }
  }

  const ptp = rows.flatMap((r) => r.today.filter((t) => t.type === 'ptp-follow-up' && isOpen(t)))
  if (ptp.length) {
    const promised = ptp.reduce((s, t) => s + (t.customerId ? (getCustomer(t.customerId)?.loan.overdueAmount ?? 0) : 0), 0)
    out.push({
      id: 'ptp',
      tone: 'pending',
      text: `${ptp.length} promise-to-pay follow-up${ptp.length > 1 ? 's are' : ' is'} open today: ${names(ptp)}.${promised ? ` Together these customers have ${formatINR(promised)} overdue.` : ''}`,
      basis: 'Open promise-to-pay follow-ups due today or earlier; the amount is the customers’ recorded overdue balance.',
    })
  }

  const withWork = rows.filter((r) => r.assigned > 0)
  if (withWork.length >= 2) {
    const sorted = [...withWork].sort((a, b) => b.open - a.open)
    const most = sorted[0]
    const least = sorted[sorted.length - 1]
    if (most.open - least.open >= 3) {
      out.push({
        id: 'balance',
        tone: 'brand',
        officerId: most.officer.id,
        text: `${firstName(most.officer)} has ${most.open} open tasks today against ${firstName(least.officer)}’s ${least.open}. Consider moving a nearby visit.`,
        basis: 'Flagged when the gap in open tasks between two officers is 3 or more.',
      })
    }
  }

  // Customers well past due with nothing scheduled.
  const scheduled = new Set(tasks.filter((t) => isOpen(t) && t.customerId).map((t) => t.customerId))
  const unattended = customers.filter((c) => rows.some((r) => r.officer.id === c.officerId) && c.loan.daysPastDue >= 15 && !scheduled.has(c.id))
  if (unattended.length) {
    out.push({
      id: 'unscheduled',
      tone: 'overdue',
      text: `${unattended.length} customer${unattended.length > 1 ? 's' : ''} 15+ days past due with no visit scheduled: ${unattended.map((c) => `${c.name} (${c.loan.daysPastDue} days)`).join(', ')}.`,
      basis: 'Customers with 15 or more days past due and no open task.',
    })
  }

  const verifications = rows.flatMap((r) => r.today.filter((t) => t.type === 'verification' && isOpen(t)))
  if (verifications.length) {
    out.push({
      id: 'verification',
      tone: 'pending',
      text: `${verifications.length} customer verification${verifications.length > 1 ? 's' : ''} still open today, which hold up disbursement: ${names(verifications)}.`,
      basis: 'Open verification tasks due today or earlier.',
    })
  }

  const meetings = rows.flatMap((r) => r.today.filter((t) => t.type === 'group-meeting' && isOpen(t)))
  if (meetings.length) {
    out.push({
      id: 'meetings',
      tone: 'brand',
      text: `${meetings.length} group meeting${meetings.length > 1 ? 's' : ''} still to happen today: ${meetings.map((t) => `${getGroup(t.groupId ?? '')?.name ?? t.groupId} at ${t.dueTime}`).join(', ')}.`,
      basis: 'Open group-meeting tasks due today.',
    })
  }

  if (!out.length) out.push({ id: 'clear', tone: 'brand', text: 'No overdue work, open promises or workload gaps today.', basis: 'None of the rules found anything to flag.' })
  return out
}

/** Map filter chips: customer visit status, derived from tasks. */
export const STATUS_FILTERS: { id: VisitStatus; label: string; colour: string }[] = [
  { id: 'overdue', label: 'Overdue', colour: MARKER_COLOURS.overdue },
  { id: 'pending', label: 'Pending', colour: MARKER_COLOURS.pending },
  { id: 'completed', label: 'Visited today', colour: MARKER_COLOURS.completed },
  { id: 'none', label: 'Nothing due', colour: MARKER_COLOURS.none },
]
