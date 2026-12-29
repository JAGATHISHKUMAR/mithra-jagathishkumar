/**
 * Auto-assign: new field work that arrives with nobody on it (a web form answer, another system, an import, an
 * office user) is given to someone at once, by a rule the manager chose for that kind of work:
 *
 *   least_loaded  the person with the least open work (ties: alphabetical)
 *   nearest       the person nearest the work (today's phone position, else the position on their record);
 *                 straight-line distance, as a first pick, not a route
 *   round_robin   everyone in turn
 *
 * Optionally only people who can sign in, and only people whose zone matches a field on the work (when nobody in
 * that zone is there, everyone is considered, and the note says so). Every automatic choice writes a note in the
 * record's history with the reason, so it can be checked and changed on the Assign page.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { fieldOf, fieldsOf, TEAM_OBJECT, type Snapshot } from '../../shared/metadata.ts'
import type { GeoValue, RecordData } from '../../shared/records.ts'
import { needScreen } from './access.ts'
import { assignTo } from './assign.ts'
import { parse } from './auth.ts'
import { afterCreate, listAllRecords } from './data.ts'
import { actorStore, currentActor, nowIso, platformDb, SYSTEM_ACTOR, tenantId } from './db.ts'
import { metresBetween } from './geofence.ts'
import { todayPositions } from './people.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { listWork, workObjects } from './work.ts'

export const ALLOCATION_MODES = {
  least_loaded: 'Least open work',
  nearest: 'Nearest to the work',
  round_robin: 'Take turns',
} as const
export type AllocationMode = keyof typeof ALLOCATION_MODES

type RuleRow = { object: string; mode: AllocationMode; signed_in_only: number; same_zone_field: string | null; active: number; last_person: string | null; updated_by: string; updated_at: string }

export type Candidate = { id: string; name: string; zone: string | null; position: { lat: number; lng: number } | null; open: number }

const isGeo = (v: unknown): v is GeoValue => !!v && typeof v === 'object' && typeof (v as GeoValue).lat === 'number' && typeof (v as GeoValue).lng === 'number'

const ruleFor = (object: string) => platformDb().prepare('SELECT * FROM allocation_rule WHERE tenant_id = ? AND object = ?').get(tenantId(), object) as RuleRow | undefined

/** The field team as allocation sees it: who can sign in, where they are, and how much open work each has. */
export function teamLoad(signedInOnly: boolean): Candidate[] {
  const { snap } = latestSnapshot()
  if (!snap.objects[TEAM_OBJECT]) return []
  const signsIn = new Set((platformDb().prepare('SELECT person_record_id AS p FROM app_user WHERE tenant_id = ? AND active = 1 AND person_record_id IS NOT NULL').all(tenantId()) as { p: string }[]).map((r) => r.p))
  const open = new Map<string, number>()
  for (const w of listWork('team').items) if (!w.done && w.assignee) open.set(w.assignee.id, (open.get(w.assignee.id) ?? 0) + 1)
  const live = todayPositions()
  return (listAllRecords(TEAM_OBJECT) as { id: string; data: RecordData }[])
    .filter((r) => !signedInOnly || signsIn.has(r.id))
    .map((r) => {
      const l = live.get(r.id)
      const kept = r.data.mw__last_position
      return {
        id: r.id,
        name: String(r.data.mw__name ?? r.id),
        zone: typeof r.data.mw__zone === 'string' && r.data.mw__zone.trim() ? r.data.mw__zone.trim() : null,
        position: l ? { lat: l.lat, lng: l.lng } : isGeo(kept) ? { lat: kept.lat, lng: kept.lng } : null,
        open: open.get(r.id) ?? 0,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Where a piece of work happens, following its work definition (its own point, or one on a linked record). */
function workPlace(snap: Snapshot, object: string, data: RecordData): { lat: number; lng: number } | null {
  const work = snap.objects[object]?.work
  if (!work) return null
  for (const path of work.location_fields) {
    const [first, second] = path.split('.')
    let v: unknown = data[first]
    if (second && typeof v === 'string') {
      const linked = platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), v) as { data: string } | undefined
      v = linked ? (JSON.parse(linked.data) as RecordData)[second] : null
    }
    if (isGeo(v)) return { lat: v.lat, lng: v.lng }
  }
  return null
}

const km = (m: number) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`)

/** Chooses who gets one piece of work under a rule, with the reason in words. Null when nobody can take it. */
export function choose(rule: Pick<RuleRow, 'mode' | 'signed_in_only' | 'same_zone_field' | 'last_person'>, object: string, data: RecordData, team = teamLoad(!!rule.signed_in_only)): { person: Candidate; reason: string } | null {
  const { snap } = latestSnapshot()
  if (!team.length) return null
  let pool = team
  let zoneNote = ''
  if (rule.same_zone_field) {
    const want = data[rule.same_zone_field]
    const label = fieldOf(snap, object, rule.same_zone_field)?.label ?? rule.same_zone_field
    if (typeof want === 'string' && want.trim()) {
      const inZone = team.filter((c) => c.zone?.toLowerCase() === want.trim().toLowerCase())
      if (inZone.length) {
        pool = inZone
        zoneNote = ` in zone ${want.trim()}`
      } else zoneNote = ` (nobody is in zone ${want.trim()}, so everyone was considered)`
    } else zoneNote = ` (${label} is empty, so everyone was considered)`
  }
  if (rule.mode === 'round_robin') {
    const after = rule.last_person ? pool.findIndex((c) => c.id === rule.last_person) : -1
    // The next one after whoever had the last; when that person left the pool, the first by name.
    const next = pool[(after + 1) % pool.length] ?? pool[0]
    return { person: next, reason: `next in turn${zoneNote}` }
  }
  if (rule.mode === 'nearest') {
    const place = workPlace(snap, object, data)
    const placed = pool.filter((c) => c.position)
    if (place && placed.length) {
      const best = placed.map((c) => ({ c, m: metresBetween(place, c.position!) })).sort((a, b) => a.m - b.m || a.c.open - b.c.open)[0]
      return { person: best.c, reason: `nearest${zoneNote}: about ${km(best.m)} away in a straight line` }
    }
    zoneNote += place ? ' (nobody’s position is known, so by least open work)' : ' (the work has no location yet, so by least open work)'
  }
  const least = [...pool].sort((a, b) => a.open - b.open || a.name.localeCompare(b.name))[0]
  return { person: least, reason: `least open work${zoneNote}: ${least.open} open before this` }
}

function note(object: string, id: string, text: string) {
  const v = platformDb().prepare('SELECT system_version AS v FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), id) as { v: number } | undefined
  platformDb()
    .prepare('INSERT INTO rec_history (tenant_id, object, record_id, version, action, changes, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tenantId(), object, id, v?.v ?? 1, 'note', JSON.stringify({ _note: { text, automation: 'Auto-assign' } }), 'system', nowIso())
}

/** Applies the rule to one unassigned record; returns who got it (and why), or null. Runs as the system. */
function allocate(object: string, id: string, data: RecordData, team?: Candidate[]): { person: Candidate; reason: string } | null {
  const rule = ruleFor(object)
  const work = latestSnapshot().snap.objects[object]?.work
  if (!rule || !rule.active || !work) return null
  if (data[work.assignee_field]) return null
  const pick = choose(rule, object, data, team)
  if (!pick) return null
  actorStore.run({ ...SYSTEM_ACTOR, tenant_id: tenantId() }, () => {
    const moved = assignTo(object, id, work.assignee_field, pick.person.id)
    note(object, id, `Given to ${pick.person.name} automatically: ${pick.reason}.${moved ? ` Moved to ${moved}.` : ''}`)
  })
  platformDb().prepare('UPDATE allocation_rule SET last_person = ? WHERE tenant_id = ? AND object = ?').run(pick.person.id, tenantId(), object)
  return pick
}

// New records, after they are saved.
afterCreate((object, id, data, actor) => {
  // Sample data, template seeding and back-fills (system:…) keep the people they were written with.
  if (actor.startsWith('system:')) return
  try {
    allocate(object, id, data)
  } catch {
    // The record is saved either way; it waits on the Assign page for a person to give it out.
  }
})

// ---------- Settings (managers who can assign work) ----------

const RuleBody = z.object({
  mode: z.enum(Object.keys(ALLOCATION_MODES) as [AllocationMode, ...AllocationMode[]], 'Choose how to pick the person.'),
  active: z.boolean(),
  signed_in_only: z.boolean().default(true),
  same_zone_field: z.string().max(80).nullable().default(null),
})

export const allocationRouter = Router()
allocationRouter.use((_req, _res, next) => {
  needScreen('assign_work')
  next()
})

export function allocationView() {
  const { snap } = latestSnapshot()
  const rules = new Map((platformDb().prepare('SELECT * FROM allocation_rule WHERE tenant_id = ?').all(tenantId()) as RuleRow[]).map((r) => [r.object, r]))
  return {
    modes: ALLOCATION_MODES,
    objects: workObjects(snap).map(({ object, work }) => {
      const r = rules.get(object)
      return {
        object,
        label: snap.objects[object].plural_label,
        noun: work.noun,
        has_location: work.location_fields.length > 0,
        // Fields the zone can be read from: short text and choice fields.
        zone_fields: fieldsOf(snap, object)
          .filter((f) => f.datatype === 'text' || f.datatype === 'picklist')
          .map((f) => ({ api_name: f.api_name, label: f.label })),
        rule: r ? { mode: r.mode, active: !!r.active, signed_in_only: !!r.signed_in_only, same_zone_field: r.same_zone_field, updated_at: r.updated_at } : null,
      }
    }),
  }
}

allocationRouter.get('/', (_req, res) => res.json(allocationView()))

/** Sets (or switches off) the auto-assign rule for one kind of field work. */
export function saveAllocationRule(object: string, raw: unknown) {
  const { snap } = latestSnapshot()
  if (!snap.objects[object]?.work) throw new PlatformError(404, 'NOT_FIELD_WORK', 'That is not a kind of field work.')
  const b = parse(RuleBody, raw)
  if (b.same_zone_field) {
    const f = fieldOf(snap, object, b.same_zone_field)
    if (!f || (f.datatype !== 'text' && f.datatype !== 'picklist'))
      throw new PlatformError(422, 'VALIDATION_FAILED', 'Choose a text or choice field for the zone.', { issues: [{ path: 'same_zone_field', code: 'INVALID', message: 'Choose a text or choice field.' }] })
  }
  platformDb()
    .prepare(
      `INSERT INTO allocation_rule (tenant_id, object, mode, signed_in_only, same_zone_field, active, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id, object) DO UPDATE SET mode = excluded.mode, signed_in_only = excluded.signed_in_only, same_zone_field = excluded.same_zone_field, active = excluded.active, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .run(tenantId(), object, b.mode, b.signed_in_only ? 1 : 0, b.same_zone_field, b.active ? 1 : 0, currentActor().id, nowIso())
  recordAudit('work.allocation_rule', { object, ...b })
  return allocationView()
}

allocationRouter.put('/:object', (req, res) => res.json(saveAllocationRule(String(req.params.object), req.body)))

/** Gives out open work of one kind that nobody has yet, by its rule (at most 200 at a time). */
export function allocateBacklog(object: string) {
  const rule = ruleFor(object)
  if (!rule || !rule.active) throw new PlatformError(409, 'RULE_OFF', 'Switch on auto-assign for this work first.')
  const items = listWork('team').items.filter((w) => w.object === object && !w.done && !w.assignee).slice(0, 200)
  const team = teamLoad(!!rule.signed_in_only)
  const given: { id: string; title: string; person: string; reason: string }[] = []
  for (const w of items) {
    const row = platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), w.id) as { data: string }
    const pick = allocate(object, w.id, JSON.parse(row.data) as RecordData, team)
    if (!pick) continue
    // Count it against them so the next pick sees the new load (and round robin moves on).
    pick.person.open += 1
    given.push({ id: w.id, title: w.title, person: pick.person.name, reason: pick.reason })
  }
  recordAudit('work.allocated', { object, count: given.length })
  return { given, left: items.length - given.length }
}

allocationRouter.post('/:object/run', (req, res) => res.json(allocateBacklog(String(req.params.object))))
