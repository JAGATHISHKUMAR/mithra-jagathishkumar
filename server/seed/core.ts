/**
 * The machinery of the demo seed: one organisation per industry, built through the same code the app uses
 * (the operator's account creation, the industry module, the organisation's places, people, records, workflow
 * approvals, work days and claims), so what it creates behaves exactly as real data does.
 * Everything it creates is labelled as sample data: records are created by "system:sample-data", work days
 * come from the "sample" source, and every organisation's name ends in "(demo)".
 */
import { cleanTrack, DEFAULT_POLICY, haversineM, stepFrom, type Fix, type IncentiveRule, type PayPolicy, type Vehicle } from '../../shared/people.ts'
import { TEAM_OBJECT } from '../../shared/metadata.ts'
import type { RecordData } from '../../shared/records.ts'
import { customRolesByName } from '../platform/access.ts'
import { insertUser } from '../platform/auth.ts'
import { ensureBilling, operatorAudit } from '../platform/billing.ts'
import { createRecord, pendingApprovalId, type StoredRecord } from '../platform/data.ts'
import { actorStore, asTenant, newId, nowIso, platformDb, tx, type Actor, type Role } from '../platform/db.ts'
import { setUpIndustry } from '../platform/operator.ts'
import { addPlace, applyPreset, changePlace, orgSettings, placePerson } from '../platform/org/structure.ts'
import * as orgStore from '../platform/org/store.ts'
import { draftDayClaims } from '../platform/people/workday.ts'
import * as peopleStore from '../platform/people/store.ts'
import { PlatformError } from '../platform/registry.ts'
import { decideApproval, runTransition } from '../platform/workflow.ts'
import { around, atTime, fakePhone, istAt, istDate, istWeekday, rng, type LatLng, type NameRegion, type Rng } from './lib.ts'

// ---------- What an organisation is made of ----------

export type PlaceSpec = { code: string; name: string; level: string; parent?: string; at: LatLng; address?: string }

export type PersonSpec = {
  /** Sign-in name, unique on the whole server. */
  u: string
  name: string
  /** A sign-in role (org_admin, hr, branch_manager, head_office, field_officer) or the name of one of the industry's roles. */
  role: string
  place?: string
  /** The username of the person they report to. */
  boss?: string
  /** Names of verticals (business lines) they belong to. */
  verticals?: string[]
  /** Field officers: how they travel (two-wheeler unless said). */
  vehicle?: Vehicle
  /** Field officers: a sample work day is in progress now, so the live map has people on it. The others have none today and can start one. */
  live?: boolean
}

export type OrgSpec = {
  key: string
  module: string
  company: string
  /** One line for the login sheet. */
  about: string
  admin: { u: string; name: string }
  places: PlaceSpec[]
  people: PersonSpec[]
  incentives: IncentiveRule[]
  /** Builds the industry's records. */
  data: (c: Ctx) => void
  /** Sends some of them through the workflow, as the people who would. */
  approvals?: (c: Ctx) => void
  /** Name pool for generated people. */
  names: NameRegion
  /** A few things worth trying, for the login sheet. */
  try: string[]
}

export type Seeded = {
  u: string
  name: string
  role: string
  base: Role
  userId: string
  /** The team record a field officer signs in as. */
  personId: string | null
  place: string | null
  boss: string | null
  vehicle: Vehicle
  live: boolean
}

export type Ctx = {
  spec: OrgSpec
  tenant: string
  r: Rng
  /** Days are counted from this moment, so a run is internally consistent. */
  now: number
  people: Map<string, Seeded>
  placeAt(code: string): PlaceSpec
  /** Codes of a place and every place under it. */
  within(code: string): string[]
  /** Field officers at a place, or under it. */
  officers(code?: string): Seeded[]
  /** The people at a place (managers, or anyone) with the given sign-in role. */
  at(code: string, base: Role): Seeded[]
  /** A record, created as sample data at a time in the past (days ago, at an hour of the day in India). */
  create(object: string, data: RecordData, o?: { place?: string; vertical?: string; daysAgo?: number; hour?: number }): StoredRecord
  /** Run as one of the organisation's people (a workflow action, an approval). */
  as<T>(u: string, fn: () => T): T
  /** Move a record to another state the way people do (an action, then approvals). Returns false when the workflow refused. */
  transition(u: string, object: string, id: string, action: string, o?: { values?: RecordData; comment?: string; daysAgo?: number; hour?: number }): boolean
  decide(u: string, object: string, id: string, decision: 'approve' | 'reject', comment?: string, o?: { daysAgo?: number; hour?: number }): boolean
  note: (line: string) => void
  counts: Map<string, number>
}

// ---------- Building one organisation ----------

export type Options = { password: string; log: (s: string) => void }

export const tenantIdOf = (key: string) => `tnt_demo_${key}`

const SOURCE = 'system:sample-data'

function addTenant(spec: OrgSpec, password: string): string {
  const id = tenantIdOf(spec.key)
  const at = nowIso()
  ensureBilling()
  tx(() => {
    platformDb()
      .prepare("INSERT INTO tenant (tenant_id, name, status, plan_id, modules, trial_ends_at, status_reason, created_at, updated_at) VALUES (?, ?, 'active', 'enterprise', ?, NULL, NULL, ?, ?)")
      .run(id, `${spec.company} (demo)`, JSON.stringify([spec.module]), at, at)
    const adminId = insertUser({ tenant: id, username: spec.admin.u, name: spec.admin.name, role: 'org_admin', password })
    operatorAudit('tenant.created', id, { name: `${spec.company} (demo)`, plan: 'enterprise', modules: [spec.module], status: 'active', admin: { id: adminId, username: spec.admin.u }, sample: true }, 'Demo organisation made by the seed (sample data)')
  })
  return id
}

const ROLE_BASES: Role[] = ['org_admin', 'hr', 'field_officer', 'branch_manager', 'head_office']

/**
 * Makes one organisation, all or nothing: it is built in one transaction, so a failure leaves no half-made organisation.
 * (The database is locked for writing meanwhile, for a few seconds.)
 */
export function buildOrg(spec: OrgSpec, o: Options): { tenant: string; people: Seeded[]; counts: Record<string, number> } {
  return tx(() => buildOrgIn(spec, o))
}

function buildOrgIn(spec: OrgSpec, o: Options): { tenant: string; people: Seeded[]; counts: Record<string, number> } {
  const tenant = addTenant(spec, o.password)
  const people = new Map<string, Seeded>()
  const counts = new Map<string, number>()
  const r = rng(`demo:${spec.key}`)
  const now = Date.now()
  const notes: string[] = []

  asTenant(tenant, () => {
    o.log(`  industry: ${spec.module}`)
    setUpIndustry(spec.module)
    applyPreset()

    // ---- Places, parents first.
    const placeIds = new Map<string, string>()
    const levelOrder = orgSettings().levels.map((l) => l.key)
    const ordered = [...spec.places].sort((a, b) => levelOrder.indexOf(a.level) - levelOrder.indexOf(b.level))
    for (const p of ordered) {
      const made = addPlace({ level: p.level, name: p.name, code: p.code, parent_id: p.parent ? placeIds.get(p.parent) : null, address: p.address ?? null, lat: p.at.lat, lng: p.at.lng })
      placeIds.set(p.code, made.id)
    }
    o.log(`  places: ${spec.places.length}`)

    // ---- People: the admin first, then the rest; managers (who report to whom) once everyone exists.
    const admin = platformDb().prepare('SELECT user_id FROM app_user WHERE tenant_id = ? AND username = ?').get(tenant, spec.admin.u) as { user_id: string }
    people.set(spec.admin.u, { u: spec.admin.u, name: spec.admin.name, role: 'org_admin', base: 'org_admin', userId: admin.user_id, personId: null, place: null, boss: null, vehicle: 'two_wheeler', live: false })
    const roles = customRolesByName()
    let teamNo = 0
    // Two people in one organisation never share a name (a middle initial tells them apart).
    const taken = new Set<string>([spec.admin.name])
    const unique = (name: string) => {
      if (!taken.has(name)) return taken.add(name) && name
      const [first, ...rest] = name.split(' ')
      for (const letter of 'KRSMPTNAVDGHJ') {
        const next = [first, `${letter}.`, ...rest].join(' ')
        if (!taken.has(next)) return taken.add(next) && next
      }
      throw new Error(`${spec.key}: cannot find a different name for ${name}`)
    }
    for (const p0 of spec.people) {
      const p = { ...p0, name: unique(p0.name) }
      const custom = ROLE_BASES.includes(p.role as Role) ? null : roles.get(p.role.toLowerCase())
      if (!ROLE_BASES.includes(p.role as Role) && !custom) throw new Error(`${spec.key}: ${p.u} has the role “${p.role}”, which is neither a sign-in role nor one of the industry’s roles.`)
      const base = (custom ? custom.base : p.role) as Role
      const placeSpec = p.place ? spec.places.find((x) => x.code === p.place) : undefined
      if (p.place && !placeSpec) throw new Error(`${spec.key}: ${p.u} sits at ${p.place}, which is not a place.`)
      let personId: string | null = null
      if (base === 'field_officer') {
        teamNo++
        const home = placeSpec ? around(r, placeSpec.at, 250) : null
        personId = createRecord(TEAM_OBJECT, { mw__name: p.name, mw__code: `${spec.key.toUpperCase()}-${String(teamNo).padStart(2, '0')}`, mw__phone: fakePhone(teamNo), mw__zone: placeSpec?.name ?? '', ...(home ? { mw__last_position: { lat: home.lat, lng: home.lng } } : {}) }, undefined, SOURCE, { place: p.place ?? null }).id
      }
      const userId = insertUser({ tenant, username: p.u, name: p.name, role: base, password: o.password, person: personId })
      if (custom) orgStore.people.setAccessRole(userId, custom.id, nowIso())
      const verticalIds = (p.verticals ?? []).map((v) => {
        const hit = orgStore.verticals.byCodeOrName(v)
        if (!hit) throw new Error(`${spec.key}: no vertical called ${v}`)
        return hit.id
      })
      placePerson(userId, { place_id: p.place ? placeIds.get(p.place) : null, employee_code: `E${spec.key.toUpperCase()}${String(people.size + 1).padStart(3, '0')}`, verticals: verticalIds })
      people.set(p.u, { u: p.u, name: p.name, role: p.role, base, userId, personId, place: p.place ?? null, boss: p.boss ?? null, vehicle: p.vehicle ?? (base === 'field_officer' && r.chance(0.1) ? 'four_wheeler' : 'two_wheeler'), live: !!p.live })
    }
    for (const p of spec.people) {
      const me = people.get(p.u)!
      if (!p.boss) continue
      const boss = people.get(p.boss)
      if (!boss) throw new Error(`${spec.key}: ${p.u} reports to ${p.boss}, who does not exist.`)
      placePerson(me.userId, { manager_id: boss.userId })
    }
    // Each place's own manager: the first manager seated at it.
    for (const p of spec.places) {
      const head = spec.people.find((x) => x.place === p.code && people.get(x.u)!.base !== 'field_officer')
      if (head) changePlace(placeIds.get(p.code)!, { manager_id: people.get(head.u)!.userId })
    }
    o.log(`  people: ${people.size}`)

    // ---- Pay policy: the industry's incentives.
    const policy: PayPolicy = { ...DEFAULT_POLICY, incentives: { rules: spec.incentives } }
    peopleStore.policy.save(JSON.stringify(policy), admin.user_id, nowIso())

    // ---- Records.
    const placeByCode = new Map(spec.places.map((p) => [p.code, p]))
    const kids = new Map<string, string[]>()
    for (const p of spec.places) if (p.parent) kids.set(p.parent, [...(kids.get(p.parent) ?? []), p.code])
    const within = (code: string): string[] => [code, ...(kids.get(code) ?? []).flatMap(within)]
    const ctx: Ctx = {
      spec, tenant, r, now, people,
      placeAt: (code) => {
        const p = placeByCode.get(code)
        if (!p) throw new Error(`${spec.key}: no place ${code}`)
        return p
      },
      within,
      officers: (code) => [...people.values()].filter((x) => x.base === 'field_officer' && (!code || (x.place && within(code).includes(x.place)))),
      at: (code, base) => [...people.values()].filter((x) => x.base === base && x.place === code),
      create: (object, data, opt = {}) => {
        const planned = istAt(-(opt.daysAgo ?? 0), opt.hour ?? r.int(9, 18), r.int(0, 59), now)
        // Saved as it stands after everything it says has happened (delivered on, last call), never before that.
        const happened = ['mw__delivered_on', 'mw__received_on', 'mw__last_call', 'mw__visit_date'].map((k) => Date.parse(`${String(data[k] ?? '')}T12:00:00+05:30`)).filter((t) => t <= now)
        const at = Math.max(planned, ...happened)
        const made = atTime(Math.min(at, now), () => createRecord(object, data, undefined, SOURCE, { place: opt.place ?? null, vertical: opt.vertical ?? null }))
        counts.set(object, (counts.get(object) ?? 0) + 1)
        return made
      },
      as: (u, fn) => actorStore.run(actorOf(tenant, people.get(u)!.userId), fn),
      transition: (u, object, id, action, opt = {}) => {
        try {
          const at = Math.min(istAt(-(opt.daysAgo ?? 0), opt.hour ?? r.int(9, 18), r.int(0, 59), now), now)
          atTime(at, () => actorStore.run(actorOf(tenant, people.get(u)!.userId), () => runTransition(object, id, action, { values: opt.values, comment: opt.comment })))
          return true
        } catch (e) {
          notes.push(`${object} ${id}: ${action} as ${u} was refused: ${e instanceof PlatformError ? e.message : String(e)}`)
          return false
        }
      },
      decide: (u, object, id, decision, comment, opt = {}) => {
        try {
          const approval = pendingApprovalId(id)
          if (!approval) throw new PlatformError(409, 'NO_APPROVAL', 'No approval is waiting.')
          const at = Math.min(istAt(-(opt.daysAgo ?? 0), opt.hour ?? r.int(9, 18), r.int(0, 59), now), now)
          atTime(at, () => actorStore.run(actorOf(tenant, people.get(u)!.userId), () => decideApproval(approval, { decision, comment })))
          return true
        } catch (e) {
          notes.push(`${object} ${id}: ${decision} as ${u} was refused: ${e instanceof PlatformError ? e.message : String(e)}`)
          return false
        }
      },
      note: (line) => notes.push(line),
      counts,
    }
    spec.data(ctx)
    o.log(`  records: ${[...counts].map(([k, v]) => `${k.replace(/^mw__/, '')} ${v}`).join(', ')}`)
    spec.approvals?.(ctx)
    const days = seedWorkDays(ctx)
    o.log(`  work days: ${days.days}, with ${days.claims} claims`)
  })
  for (const n of notes) o.log(`  note: ${n}`)
  return { tenant, people: [...people.values()], counts: Object.fromEntries(counts) }
}

function actorOf(tenant: string, userId: string): Actor {
  const u = platformDb().prepare('SELECT user_id, display_name, role, person_object, person_record_id, access_role FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenant, userId) as
    | { user_id: string; display_name: string; role: Role; person_object: string | null; person_record_id: string | null; access_role: string | null }
    | undefined
  if (!u) throw new Error(`No such user ${userId}`)
  return { id: u.user_id, name: u.display_name, role: u.role, tenant_id: tenant, person_object: u.person_object, person_record_id: u.person_record_id, access_role: u.access_role }
}

// ---------- Work days, trails and claims ----------

const SAMPLE_SOURCE = 'sample'

/** A believable day on the road: leave the office, call at six to nine places (a few minutes' ride, then a stay), lunch, back. */
function buildTrail(r: Rng, home: LatLng, radiusM: number, startMs: number, stops: number): { fixes: Fix[]; endMs: number } {
  const route = [home, ...Array.from({ length: stops }, () => around(r, home, radiusM, 500)), home]
  const fixes: Fix[] = []
  let t = startMs
  const push = (p: LatLng, acc: number, speed: number | null) => fixes.push({ t, lat: p.lat, lng: p.lng, accuracy: acc, speed })
  push(home, r.int(6, 15), 0)
  const lunchAfter = Math.floor(stops / 2)
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1]
    const b = route[i]
    const dist = haversineM(a, b)
    const speed = r.int(15, 27) / 3.6 // metres per second
    const legMs = (dist / speed) * 1000
    const steps = Math.max(1, Math.round(legMs / 150_000))
    for (let s = 1; s <= steps; s++) {
      t += legMs / steps
      const f = s / steps
      const p = { lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f }
      push(around(r, p, 12), r.int(6, 28), speed * 3.6)
    }
    if (i === route.length - 1) break
    // A stay at the stop (and lunch after the middle one): positions that hardly move.
    const stayMin = i === lunchAfter ? r.int(35, 50) : r.int(22, 48)
    for (let m = 5; m <= stayMin; m += 5) {
      t += 5 * 60_000
      push(around(r, b, 7), r.int(8, 22), 0)
    }
  }
  return { fixes, endMs: t }
}

type Counter = { days: number; claims: number }

function seedWorkDays(c: Ctx): Counter {
  const out: Counter = { days: 0, claims: 0 }
  const hr = [...c.people.values()].find((p) => p.base === 'hr')
  const ins = peopleStore.points.inserter()
  const nowIst = new Date(c.now + 5.5 * 3_600_000)
  const minutesIntoDay = nowIst.getUTCHours() * 60 + nowIst.getUTCMinutes()
  for (const fo of c.officers()) {
    const spot = fo.place ? c.placeAt(fo.place) : null
    if (!spot) continue
    const r = rng(`days:${c.spec.key}:${fo.u}`)
    const radius = 3500
    const boss = fo.boss ? c.people.get(fo.boss) : undefined
    for (let ago = 14; ago >= 0; ago--) {
      // Sundays off, except today: a demo opened on a Sunday still has people on the live map.
      if (ago > 0 && istWeekday(-ago, c.now) === 0) continue
      if (ago > 0 && r.chance(0.1)) continue
      const today = ago === 0
      // Today: only the people marked live have a day, begun a few hours ago and still going (whatever the hour: night
      // shifts exist), unless it is too early in the day for anything to have happened.
      if (today && (!fo.live || minutesIntoDay < 90)) continue
      const open = today
      const date = istDate(-ago, c.now)
      const startMs = today ? Math.max(istAt(0, 0, 5, c.now), c.now - r.int(200, 290) * 60_000) : istAt(-ago, 9, r.int(0, 40), c.now)
      const { fixes } = buildTrail(r, spot.at, radius, startMs, r.int(5, 9))
      // Today's day is still open: it has only the positions up to a few minutes ago.
      const until = open ? c.now - 3 * 60_000 : Infinity
      const kept = fixes.filter((f) => f.t <= until)
      if (kept.length < 2) continue
      const endT = kept[kept.length - 1].t
      const id = newId('day')
      const startIso = new Date(startMs).toISOString()
      const first = kept[0]
      tx(() => {
        peopleStore.days.start({ id, user: fo.userId, date, at: startIso, source: SAMPLE_SOURCE, lat: first.lat, lng: first.lng, acc: first.accuracy ?? null, t: first.t })
        ins(id, { t: first.t, lat: first.lat, lng: first.lng, acc: first.accuracy ?? null, speed: null, counts: true })
        peopleStore.days.setFirstPoint(id)
        let last: Fix = first
        let gps = 0
        let added = 0
        let lastKept: Fix = first
        for (const f of kept.slice(1)) {
          const step = stepFrom(lastKept, f)
          if (!ins(id, { t: f.t, lat: f.lat, lng: f.lng, acc: f.accuracy ?? null, speed: f.speed ?? null, counts: step.counts })) continue
          added++
          if (step.counts) {
            gps += step.metres
            lastKept = f
          }
          last = f
        }
        peopleStore.days.saveTrack(id, { gps, added, kept: { t: lastKept.t, lat: lastKept.lat, lng: lastKept.lng }, last: { t: last.t, lat: last.lat, lng: last.lng, acc: last.accuracy ?? null }, battery: open ? Math.round((0.35 + r.next() * 0.55) * 100) / 100 : null })
      })
      out.days++
      if (open) continue
      // The day ends where the last position was; the distance is the GPS one (no road snapping was asked of Mappls World).
      const endIso = new Date(endT + r.int(2, 9) * 60_000).toISOString()
      const lastFix = kept[kept.length - 1]
      peopleStore.days.end(id, endIso, lastFix.lat, lastFix.lng, fo.vehicle)
      const track = cleanTrack(kept)
      peopleStore.days.setGpsDistance(id, track.metres)
      peopleStore.days.setRoadStatus(id, 'unavailable')
      actorStore.run(actorOf(c.tenant, fo.userId), () => draftDayClaims(id))
      // Move the day's claims on, according to how long ago it was.
      for (const kind of ['travel', 'daily_allowance'] as const) {
        const claim = peopleStore.claims.ofDayAndKind(id, kind)
        if (!claim) continue
        out.claims++
        advanceClaim(c, r, claim.claim_id, ago, boss, hr)
      }
    }
  }
  return out
}

function advanceClaim(c: Ctx, r: Rng, id: string, ago: number, boss: Seeded | undefined, hr: Seeded | undefined) {
  const stage = ago <= 1 ? 'draft' : ago <= 3 ? r.weighted([['draft', 3], ['submitted', 7]] as const) : ago <= 6 ? r.weighted([['submitted', 5], ['manager_approved', 5]] as const) : ago <= 10 ? r.weighted([['manager_approved', 3], ['approved', 3], ['paid', 4]] as const) : r.weighted([['paid', 80], ['approved', 8], ['rejected', 8], ['manager_approved', 4]] as const)
  if (stage === 'draft') return
  const day = (hh: number, mm = 0) => new Date(istAt(-Math.max(0, ago - 1), hh, mm, c.now)).toISOString()
  const submitted = day(10, r.int(0, 50))
  peopleStore.claims.submit(id, submitted)
  if (stage === 'submitted' || !boss) return
  const managerAt = new Date(istAt(-Math.max(0, ago - 2), 11, r.int(0, 55), c.now)).toISOString()
  if (stage === 'rejected') {
    peopleStore.claims.decide(id, 'rejected', boss.userId, 'The distance looks high for these visits. Please check the day’s route and send it again.', managerAt)
    return
  }
  peopleStore.claims.managerApprove(id, boss.userId, null, managerAt)
  if (stage === 'manager_approved' || !hr) return
  const financeAt = new Date(istAt(-Math.max(0, ago - 3), 15, r.int(0, 55), c.now)).toISOString()
  peopleStore.claims.decide(id, 'approved', hr.userId, null, financeAt)
  if (stage === 'approved') return
  const paidAt = new Date(istAt(-Math.max(0, ago - 4), 12, r.int(0, 55), c.now)).toISOString()
  peopleStore.claims.markPaid(id, hr.userId, `DEMO-PAY-${id.slice(-6).toUpperCase()}`, paidAt)
}

// ---------- Removing a demo organisation ----------

/** Every table that holds a tenant_id column, found from the database itself. */
function tenantTables(): string[] {
  const d = platformDb()
  const names = (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name)
  return names.filter((n) => (d.prepare(`PRAGMA table_info("${n}")`).all() as { name: string }[]).some((col) => col.name === 'tenant_id'))
}

/**
 * Removes a demo organisation completely, so it can be made again with fresh dates. Only organisations of this seed
 * (ids that start with tnt_demo_) can be removed. The registry and the audit logs refuse deletes by design, so for
 * this one transaction those guards are lifted and put back; if anything goes wrong the whole thing is undone.
 */
export function removeOrg(key: string): boolean {
  const id = tenantIdOf(key)
  if (!id.startsWith('tnt_demo_')) throw new Error('Only demo organisations can be removed.')
  const d = platformDb()
  if (!d.prepare('SELECT 1 FROM tenant WHERE tenant_id = ?').get(id)) return false
  tx(() => {
    d.exec('PRAGMA defer_foreign_keys = ON')
    const guards = d.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%BEFORE DELETE%'").all() as { name: string; sql: string }[]
    for (const g of guards) d.exec(`DROP TRIGGER "${g.name}"`)
    const by = (sql: string) => d.prepare(sql).run(id)
    // Tables that reach the organisation only through another table.
    by('DELETE FROM md_dependency WHERE from_version_id IN (SELECT version_id FROM md_version WHERE component_id IN (SELECT component_id FROM md_component WHERE tenant_id = ?))')
    by('DELETE FROM md_version WHERE component_id IN (SELECT component_id FROM md_component WHERE tenant_id = ?)')
    by('DELETE FROM md_changeset_item WHERE changeset_id IN (SELECT changeset_id FROM md_changeset WHERE tenant_id = ?)')
    by('DELETE FROM wf_decision WHERE approval_id IN (SELECT approval_id FROM wf_approval WHERE tenant_id = ?)')
    by('DELETE FROM track_point WHERE day_id IN (SELECT day_id FROM work_day WHERE tenant_id = ?)')
    by('DELETE FROM app_session WHERE user_id IN (SELECT user_id FROM app_user WHERE tenant_id = ?)')
    by('DELETE FROM app_identity WHERE user_id IN (SELECT user_id FROM app_user WHERE tenant_id = ?)')
    for (const t of tenantTables()) if (t !== 'tenant') by(`DELETE FROM "${t}" WHERE tenant_id = ?`)
    by('DELETE FROM tenant WHERE tenant_id = ?')
    for (const g of guards) d.exec(g.sql)
  })
  return true
}
