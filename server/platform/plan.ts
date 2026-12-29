/**
 * The planner: a person's work for a week, day by day, and the order they will do one day's work in. A manager
 * plans for anyone (with "Assign work"); a field user plans their own days. The visiting order and the road
 * distance come from Mappls World on the page; the saved order is what the person sees as their plan.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { fieldOf, TEAM_OBJECT } from '../../shared/metadata.ts'
import type { GeoValue } from '../../shared/records.ts'
import { can } from './access.ts'
import { parse } from './auth.ts'
import { readVisible } from './data.ts'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { todayPositions } from './people.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { listWork, workObjects } from './work.ts'

export const planRouter = Router()

const isGeo = (v: unknown): v is GeoValue => !!v && typeof v === 'object' && typeof (v as GeoValue).lat === 'number' && typeof (v as GeoValue).lng === 'number'
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD.').refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), 'That date does not exist.')

/** Whose plan this may be: one's own, or anyone's with "Assign work". */
function personFor(requested: string | undefined) {
  const a = currentActor()
  const own = a.person_object === TEAM_OBJECT ? a.person_record_id : null
  const id = requested || own
  if (!id) throw new PlatformError(422, 'CHOOSE_PERSON', 'Choose whose plan to open.', { issues: [{ code: 'REQUIRED', message: 'Choose whose plan to open.', path: 'person' }] })
  if (id !== own && !can('assign_work')) throw new PlatformError(403, 'FORBIDDEN', 'You can plan only your own work.', { remediation: 'Ask your manager to plan it, or your org admin for "Assign work".' })
  const r = readVisible(TEAM_OBJECT, id)
  return { id: r.id, name: String(r.data.mw__name ?? r.id), recorded: isGeo(r.data.mw__last_position) ? r.data.mw__last_position : null, sample: r.created_by === 'system:sample-data' }
}

planRouter.get('/', (req, res) => {
  const q = req.query as Record<string, string | undefined>
  const person = personFor(q.person)
  const from = q.from ? parse(Day, q.from) : null
  const { snap } = latestSnapshot()
  const work = listWork('team')
  const start = from ?? work.today
  const days = Array.from({ length: 7 }, (_, i) => new Date(Date.parse(`${start}T00:00:00Z`) + i * 86_400_000).toISOString().slice(0, 10))
  const mine = work.items.filter((i) => i.assignee?.id === person.id)
  const plans = Object.fromEntries(
    (platformDb().prepare('SELECT plan_date, item_order, route, planned_by, planned_at FROM day_plan WHERE tenant_id = ? AND person_id = ? AND plan_date >= ? AND plan_date <= ?').all(tenantId(), person.id, days[0], days[6]) as { plan_date: string; item_order: string; route: string | null; planned_by: string; planned_at: string }[]).map((p) => [
      p.plan_date,
      { order: JSON.parse(p.item_order) as string[], route: p.route ? (JSON.parse(p.route) as unknown) : null, planned_by: (platformDb().prepare('SELECT display_name FROM app_user WHERE user_id = ?').get(p.planned_by) as { display_name: string } | undefined)?.display_name ?? p.planned_by, planned_at: p.planned_at },
    ]),
  )
  const live = todayPositions().get(person.id)
  res.json({
    today: work.today,
    days,
    person: { id: person.id, name: person.name },
    start: live ? { lat: live.lat, lng: live.lng, at: live.at, source: 'phone' } : person.recorded ? { lat: person.recorded.lat, lng: person.recorded.lng, at: null, source: person.sample ? 'sample' : 'record' } : null,
    items: mine,
    plans,
    objects: workObjects(snap).map((w) => ({ object: w.object, noun: w.work.noun, due_field: w.work.due_field, due_datatype: fieldOf(snap, w.object, w.work.due_field)?.datatype ?? 'date' })),
    can_plan_others: can('assign_work'),
  })
})

const PlanBody = z.object({
  person: z.string().max(80).optional(),
  date: Day,
  order: z.array(z.string().max(80)).max(60),
  route: z.object({ metres: z.number().nonnegative(), seconds: z.number().nonnegative(), profile: z.enum(['bike', 'car', 'walk']), source: z.enum(['mappls', 'straight_line']) }).nullish(),
})

planRouter.put('/', (req, res) => {
  const body = parse(PlanBody, req.body)
  const person = personFor(body.person)
  // Only work assigned to this person can be in their plan.
  const mine = new Set(listWork('team').items.filter((i) => i.assignee?.id === person.id).map((i) => i.id))
  const stray = body.order.find((id) => !mine.has(id))
  if (stray) throw new PlatformError(422, 'NOT_THEIR_WORK', `${stray} is not ${person.name}’s open work.`, { issues: [{ code: 'INVALID', message: 'Only their own open work can be planned.', path: 'order' }] })
  platformDb()
    .prepare('INSERT INTO day_plan (tenant_id, person_id, plan_date, item_order, route, planned_by, planned_at) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, person_id, plan_date) DO UPDATE SET item_order = excluded.item_order, route = excluded.route, planned_by = excluded.planned_by, planned_at = excluded.planned_at')
    .run(tenantId(), person.id, body.date, JSON.stringify(body.order), body.route ? JSON.stringify(body.route) : null, currentActor().id, nowIso())
  recordAudit('work.day_planned', { person: person.id, date: body.date, items: body.order.length, route: body.route ?? null })
  res.json({ ok: true })
})
