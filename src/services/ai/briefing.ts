/**
 * Deterministic, rule-based briefing used while no AI provider is configured.
 * Every recommendation carries the reasons that produced it; nothing is invented
 * beyond the task and loan records passed in.
 */
import { getCustomer, getGroup, isOverdue, summarise, todaysTasks } from '../../data/selectors'
import type { LatLng, Task } from '../../types'
import { today } from '../../utils/date'
import { formatINR, formatKm } from '../../utils/format'
import { haversineMeters } from '../../utils/geo'

/** Recommendations are always ranked by these rules so every pick can be explained. */
export const BRIEFING_SOURCE = 'Rule-based ranking, reasons shown'

export type Recommendation = { task: Task; reasons: string[] }

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)

export function nextBestVisit(officerId: string, from: LatLng | null, all: Task[]): Recommendation | null {
  const day = today()
  const open = todaysTasks(officerId, all, day).filter((t) => t.status === 'pending' || t.status === 'in-progress')
  if (!open.length) return null

  const scored = open.map((t) => {
    const c = t.customerId ? getCustomer(t.customerId) : undefined
    const loc = c?.location ?? (t.groupId ? getGroup(t.groupId)?.location : undefined)
    let score = 0
    const reasons: string[] = []
    if (t.status === 'in-progress') {
      score += 100
      reasons.push('This visit is already in progress')
    }
    if (isOverdue(t, day)) {
      const d = daysBetween(t.dueDate, day)
      score += 50 + d * 5
      reasons.push(`the ${t.type === 'ptp-follow-up' ? 'promise-to-pay follow-up' : 'task'} is ${d} day${d > 1 ? 's' : ''} overdue`)
    }
    if (t.type === 'ptp-follow-up' && !isOverdue(t, day)) {
      score += 30
      reasons.push('a promise-to-pay falls due today')
    }
    if (c && c.loan.overdueAmount > 0) {
      score += Math.min(25, c.loan.daysPastDue)
      reasons.push(`${formatINR(c.loan.overdueAmount)} is overdue (${c.loan.daysPastDue} days past due)`)
    }
    if (from && loc) {
      const m = haversineMeters(from, loc)
      score += Math.max(0, 20 - m / 250)
      reasons.push(`about ${formatKm(m)} away in a straight line`)
    }
    // Earlier slots first when everything else is equal.
    score -= Number(t.dueTime.replace(':', '')) / 1000
    return { task: t, reasons, score }
  })

  scored.sort((a, b) => b.score - a.score)
  const { task, reasons } = scored[0]
  return { task, reasons: reasons.length ? reasons : [`it is the earliest scheduled task (${task.dueTime})`] }
}

export function dailyBriefing(officerId: string, all: Task[]): string[] {
  const list = todaysTasks(officerId, all)
  const s = summarise(list)
  const lines: string[] = []
  if (!list.length) return ['No tasks are scheduled for today.']
  lines.push(`You have ${s.assigned} task${s.assigned === 1 ? '' : 's'} today: ${s.completed} done, ${s.pending} still open.`)
  const overdue = list.filter((t) => isOverdue(t))
  if (overdue.length) {
    const names = overdue.map((t) => (t.customerId ? getCustomer(t.customerId)?.name : getGroup(t.groupId ?? '')?.name)).filter(Boolean)
    lines.push(`${overdue.length} overdue: ${names.join(', ')}${names.at(-1)?.endsWith('.') ? '' : '.'} Clear these first.`)
  }
  const ptp = list.filter((t) => t.type === 'ptp-follow-up' && t.status !== 'completed')
  if (ptp.length) lines.push(`${ptp.length} promise-to-pay follow-up${ptp.length > 1 ? 's' : ''} due.`)
  const ver = list.filter((t) => t.type === 'verification' && t.status !== 'completed')
  if (ver.length) lines.push(`${ver.length} customer verification${ver.length > 1 ? 's' : ''} pending before disbursement.`)
  return lines
}
