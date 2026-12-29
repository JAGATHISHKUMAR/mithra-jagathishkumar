/**
 * Nudges: the next best things to do, worked out by fixed rules from the work, positions and incentive rules the
 * organisation already has. Each one says why it was suggested, and goes away by itself when its cause does
 * (nothing to dismiss, nothing learnt behind anyone's back).
 *
 * For the person in the field ("me"): work going cold, other work close to the next stop, the
 * nearest incentive step, tomorrow's work. For managers ("team"): work nobody has, people with a pile of overdue
 * work, people with nothing today, days not started, work going cold across the team, questions about incentives.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { can } from './access.ts'
import { parse } from './auth.ts'
import { todayIst } from './data.ts'
import { currentActor, platformDb, tenantId } from './db.ts'
import { metresBetween } from './geofence.ts'
import { incentiveStepFor } from './people.ts'
import { listWork, type WorkItem } from './work.ts'

export type Nudge = {
  id: string
  tone: 'urgent' | 'act' | 'tip'
  title: string
  why: string
  action: { label: string; to: string } | null
}

/** No update for this many days and still open: "going cold". */
export const STALE_DAYS = 5
/** Other work this close (straight line) to the next stop is worth doing on the same trip. */
export const NEARBY_M = 1500
/** After this time (India) a day that has work but no start is worth a word. */
const LATE_START = '10:30'

const DAY_MS = 86_400_000
const link = (w: Pick<WorkItem, 'object' | 'id'>) => `/o/${w.object}/${w.id}`
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const nameList = (names: string[]) => (names.length <= 2 ? names.join(' and ') : `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`)
const istNow = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(11, 16)
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10)
const daysSince = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / DAY_MS)
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1)} km`)

function goingCold(items: WorkItem[], today: string) {
  return items.filter((w) => !w.done && !w.overdue && w.due !== today && daysSince(w.updated_at) >= STALE_DAYS).sort((a, b) => a.updated_at.localeCompare(b.updated_at))
}

/** Nudges for the signed-in field person, most pressing first. */
export function myNudges(): Nudge[] {
  const list = listWork('me')
  if (!list.person) return []
  const { items, today } = list
  const open = items.filter((w) => !w.done)
  const out: Nudge[] = []

  // Overdue work is not repeated here: Today already leads with it (Next up, the Overdue list).

  // The next stop: what Today shows first. Other open work near it can be done on the same trip.
  const next = open.find((w) => w.overdue) ?? open.find((w) => w.due === today)
  if (next?.location) {
    const near = open
      .filter((w) => w !== next && w.location)
      .map((w) => ({ w, m: metresBetween(next.location!, w.location!) }))
      .filter((x) => x.m <= NEARBY_M)
      .sort((a, b) => a.m - b.m)
    if (near.length)
      out.push({
        id: 'nearby',
        tone: 'act',
        title: near.length === 1 ? `“${near[0].w.title}” is ${metres(near[0].m)} from your next stop` : `${near.length} other pieces of work are within ${metres(NEARBY_M)} of your next stop`,
        why: `Your next stop is “${next.title}”. Doing nearby work on the same trip saves a journey (straight-line distance, not the road).`,
        action: { label: 'See them on the map', to: `/work/map?focus=${next.object}:${next.id}` },
      })
  }

  const cold = goingCold(open, today)
  for (const w of cold.slice(0, 2))
    out.push({
      id: `cold:${w.id}`,
      tone: 'act',
      title: `No update on “${w.title}” for ${daysSince(w.updated_at)} days`,
      why: `Open work with no change for ${STALE_DAYS} days or more tends to slip. Add a note or move it on.`,
      action: { label: 'Open it', to: link(w) },
    })

  const step = incentiveStepFor(currentActor().id)
  if (step)
    out.push({
      id: 'incentive',
      tone: 'tip',
      title: step.words.charAt(0).toUpperCase() + step.words.slice(1),
      why: 'From your organisation’s incentive rules and the work you finished this month. An estimate until it is approved.',
      action: { label: 'My month', to: '/my-month' },
    })

  const tomorrow = addDays(today, 1)
  const dueTomorrow = open.filter((w) => w.due === tomorrow)
  if (dueTomorrow.length)
    out.push({
      id: 'tomorrow',
      tone: 'tip',
      title: `${plural(dueTomorrow.length, 'piece', 'pieces')} of work due tomorrow`,
      why: 'Planning the order the day before makes the route shorter.',
      action: { label: 'Plan tomorrow', to: '/work/plan' },
    })
  return out
}

/** Coaching nudges for a manager about the people and work they can see. */
export function teamNudges(): Nudge[] {
  if (!can('assign_work') && !can('team_tracking') && !can('pay')) return []
  const out: Nudge[] = []
  const canAssign = can('assign_work')
  const { items, today } = listWork('team')
  const open = items.filter((w) => !w.done)

  if (canAssign) {
    const nobody = open.filter((w) => !w.assignee)
    const rules = (platformDb().prepare('SELECT object FROM allocation_rule WHERE tenant_id = ? AND active = 1').all(tenantId()) as { object: string }[]).map((r) => r.object)
    if (nobody.length) {
      const auto = nobody.filter((w) => rules.includes(w.object)).length
      out.push({
        id: 'unassigned',
        tone: nobody.some((w) => w.overdue || w.due === today) ? 'urgent' : 'act',
        title: `${plural(nobody.length, 'piece', 'pieces')} of work ${nobody.length === 1 ? 'has' : 'have'} nobody on ${nobody.length === 1 ? 'it' : 'them'}`,
        why: auto ? `Auto-assign could not place ${auto} of them (nobody suitable was free). Give them out by hand.` : 'Nobody will see this work in their day until it is given to someone. Auto-assign can do this as work arrives.',
        action: { label: 'Assign work', to: '/team/assign' },
      })
    }

    // Load by person, from the work the manager can see.
    const by = new Map<string, { name: string; open: number; overdue: number; today: number }>()
    for (const w of open) {
      if (!w.assignee) continue
      const p = by.get(w.assignee.id) ?? { name: w.assignee.name, open: 0, overdue: 0, today: 0 }
      p.open++
      if (w.overdue) p.overdue++
      if (w.due === today) p.today++
      by.set(w.assignee.id, p)
    }
    const piled = [...by.values()].filter((p) => p.overdue >= 3).sort((a, b) => b.overdue - a.overdue)
    if (piled.length)
      out.push({
        id: 'overdue-people',
        tone: 'urgent',
        title: piled.length === 1 ? `${piled[0].name} has ${piled[0].overdue} overdue` : `${nameList(piled.map((p) => `${p.name} (${p.overdue})`))} have a pile of overdue work`,
        why: 'Three or more overdue pieces of work usually means too much on one person or a blocker. Check in, or move some to someone with less.',
        action: { label: 'Rebalance', to: '/team/assign' },
      })

    // People who can sign in and have nothing today, while other work waits.
    const team = platformDb().prepare("SELECT person_record_id AS id, display_name AS name FROM app_user WHERE tenant_id = ? AND active = 1 AND role = 'field_officer' AND person_record_id IS NOT NULL").all(tenantId()) as { id: string; name: string }[]
    const free = team.filter((t) => !(by.get(t.id)?.today ?? 0) && !(by.get(t.id)?.overdue ?? 0))
    const waiting = open.filter((w) => !w.assignee || w.overdue).length
    if (free.length && waiting && free.length < team.length)
      out.push({
        id: 'free',
        tone: 'tip',
        title: `${nameList(free.map((f) => f.name))} ${free.length === 1 ? 'has' : 'have'} nothing due today`,
        why: `${plural(waiting, 'piece', 'pieces')} of work ${waiting === 1 ? 'is' : 'are'} waiting (with nobody, or overdue). They could take some.`,
        action: { label: 'Assign work', to: '/team/assign' },
      })

    // Days not started: only where the organisation tracks the work day at all.
    const tracks = can('team_tracking') && platformDb().prepare('SELECT 1 FROM work_day WHERE tenant_id = ? LIMIT 1').get(tenantId())
    if (tracks && istNow() >= LATE_START) {
      const started = new Set((platformDb().prepare('SELECT u.person_record_id AS id FROM work_day d JOIN app_user u ON u.user_id = d.user_id WHERE d.tenant_id = ? AND d.work_date = ?').all(tenantId(), today) as { id: string }[]).map((r) => r.id))
      const late = team.filter((t) => (by.get(t.id)?.today ?? 0) > 0 && !started.has(t.id))
      if (late.length)
        out.push({
          id: 'not-started',
          tone: 'act',
          title: `${nameList(late.map((l) => l.name))} ${late.length === 1 ? 'has' : 'have'} work today but ${late.length === 1 ? 'has' : 'have'} not started the day`,
          why: `It is after ${LATE_START} and the app has no day start for them. They may be on leave, or forgot to press Start day.`,
          action: { label: 'Live team', to: '/team/live' },
        })
    }
  }

  const cold = goingCold(open, today)
  if (cold.length)
    out.push({
      id: 'team-cold',
      tone: 'tip',
      title: `${plural(cold.length, 'piece', 'pieces')} of open work ${cold.length === 1 ? 'has' : 'have'} had no update for ${STALE_DAYS}+ days`,
      why: `The oldest is “${cold[0].title}” (${daysSince(cold[0].updated_at)} days${cold[0].assignee ? `, ${cold[0].assignee.name}` : ''}).`,
      action: { label: 'Open it', to: link(cold[0]) },
    })

  if (can('pay')) {
    const q = (platformDb().prepare("SELECT COUNT(*) AS n FROM incentive_query WHERE tenant_id = ? AND status = 'open'").get(tenantId()) as { n: number }).n
    if (q)
      out.push({
        id: 'incentive-queries',
        tone: 'act',
        title: `${plural(q, 'question')} about incentives ${q === 1 ? 'is' : 'are'} waiting for an answer`,
        why: 'Someone thinks a month’s incentive looks wrong. An answer keeps trust in the numbers.',
        action: { label: 'Answer', to: '/team/incentives?queries=1' },
      })
  }
  const rank = { urgent: 0, act: 1, tip: 2 }
  return out.sort((a, b) => rank[a.tone] - rank[b.tone])
}

export const nudgesRouter = Router()

nudgesRouter.get('/', (req, res) => {
  const q = parse(z.object({ scope: z.enum(['me', 'team']).default('me') }), req.query)
  res.json({ today: todayIst(), rules: { stale_days: STALE_DAYS, nearby_m: NEARBY_M }, nudges: q.scope === 'me' ? myNudges() : teamNudges() })
})
