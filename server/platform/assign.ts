/**
 * Assigning work: one board of open work from every module (jobs, tasks, visits, deliveries…) and the field team
 * with where each person is and how much they already have, so a manager can give work to the right person, one
 * item or many at once. Suggestions are worked out on the page from this data (nearest and least loaded), with
 * the reason shown; nothing is assigned without the manager choosing.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, workflowOf } from '../../shared/metadata.ts'
import type { GeoValue } from '../../shared/records.ts'
import { needScreen } from './access.ts'
import { parse } from './auth.ts'
import { listAllRecords, readVisible, updateRecord } from './data.ts'
import { platformDb, tenantId } from './db.ts'
import { todayPositions } from './people.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { listWork, workObjects } from './work.ts'
import { runTransition } from './workflow.ts'

export const assignRouter = Router()
assignRouter.use((_req, _res, next) => { needScreen('assign_work'); next() })

const isGeo = (v: unknown): v is GeoValue => !!v && typeof v === 'object' && typeof (v as GeoValue).lat === 'number' && typeof (v as GeoValue).lng === 'number'

assignRouter.get('/board', (_req, res) => {
  const { snap } = latestSnapshot()
  const work = listWork('team')
  const open = work.items.filter((i) => !i.done)
  const live = todayPositions()
  const signedIn = new Set((platformDb().prepare('SELECT person_record_id AS p FROM app_user WHERE tenant_id = ? AND active = 1 AND person_record_id IS NOT NULL').all(tenantId()) as { p: string }[]).map((r) => r.p))
  const hasPosition = fieldsOf(snap, TEAM_OBJECT).some((f) => f.api_name === 'mw__last_position')
  const team = snap.objects[TEAM_OBJECT]
    ? (listAllRecords(TEAM_OBJECT) as { id: string; data: Record<string, unknown>; created_by: string }[]).map((r) => {
        const mine = open.filter((i) => i.assignee?.id === r.id)
        const l = live.get(r.id)
        const recorded = hasPosition && isGeo(r.data.mw__last_position) ? r.data.mw__last_position : null
        return {
          id: r.id,
          name: String(r.data.mw__name ?? r.id),
          code: typeof r.data.mw__code === 'string' ? r.data.mw__code : null,
          zone: typeof r.data.mw__zone === 'string' ? r.data.mw__zone : null,
          signs_in: signedIn.has(r.id),
          // Where they are: today's phone position, else the position kept on their record (simulated in sample data).
          position: l ? { lat: l.lat, lng: l.lng, at: l.at, source: 'phone' as const, on_duty: l.on_duty } : recorded ? { lat: recorded.lat, lng: recorded.lng, at: null, source: r.created_by === 'system:sample-data' ? ('sample' as const) : ('record' as const), on_duty: false } : null,
          open: mine.length,
          due_today: mine.filter((i) => i.due === work.today).length,
          overdue: mine.filter((i) => i.overdue).length,
        }
      })
    : []
  res.json({ today: work.today, items: open, team, objects: work.objects })
})

const Body = z.object({
  items: z.array(z.object({ object: z.string().max(80), id: z.string().max(80) })).min(1, 'Choose at least one item.').max(200),
  person_id: z.string().max(80).nullable(),
})

/**
 * Gives one piece of work to a person (or takes it off whoever has it) and, where the workflow has an "assign" step
 * from the current stage, takes it too (e.g. New → Assigned). Returns the stage it moved to, if it moved.
 */
export function assignTo(object: string, id: string, assigneeField: string, personId: string | null): string | null {
  const { snap } = latestSnapshot()
  updateRecord(object, id, { [assigneeField]: personId }, null)
  const wf = workflowOf(snap, object)
  const t = wf?.transitions.find((x) => x.api_name === 'assign')
  if (!personId || !wf || !t) return null
  const cur = readVisible(object, id).data[wf.state_field]
  if (typeof cur !== 'string' || !t.from.includes(cur)) return null
  try {
    runTransition(object, id, 'assign', {})
    return wf.states.find((s) => s.value === t.to)?.label ?? t.to
  } catch {
    // The assignment stands; the stage stays where it was (the workflow said no).
    return null
  }
}

/** Give the chosen items to one person (or take them off whoever has them). Each item is saved on its own. */
assignRouter.post('/', (req, res) => {
  const body = parse(Body, req.body)
  const { snap } = latestSnapshot()
  const works = new Map(workObjects(snap).map((w) => [w.object, w.work]))
  let person: { id: string; name: string } | null = null
  if (body.person_id) {
    const r = readVisible(TEAM_OBJECT, body.person_id)
    person = { id: r.id, name: String(r.data.mw__name ?? r.id) }
  }
  const results = body.items.map(({ object, id }) => {
    const work = works.get(object)
    if (!work) return { object, id, ok: false, error: `${object} is not field work.` }
    try {
      return { object, id, ok: true, moved: assignTo(object, id, work.assignee_field, person?.id ?? null) }
    } catch (e) {
      return { object, id, ok: false, error: e instanceof PlatformError ? e.message : 'Could not assign it.' }
    }
  })
  const ok = results.filter((r) => r.ok).length
  recordAudit('work.assigned', { to: person?.id ?? null, items: results.filter((r) => r.ok).map((r) => r.id), failed: results.length - ok })
  res.status(ok ? 200 : 422).json({ assigned: ok, person, results })
})
