/**
 * Customers, at /api/v1/customers: the records the organisation's field work happens at, whatever the industry calls
 * them (customers, borrowers, outlets, doctors, sites, posts). Which record types count is worked out from the
 * account's own setup (onboarding.ts clientObjects), so a new module or a renamed type needs no code here.
 *
 *   GET /customers                          the client types, with counts and what each one's fields mean
 *   GET /customers/:object                  the ones this person covers: branch, account manager, status, open and
 *                                           overdue work, next visit, last done (?q, ?place, ?status, ?owner), a page
 *                                           at a time (?limit, default 100, at most 500; ?cursor from next_cursor).
 *                                           ?view=map gives the first 2,000 that have a location (capped says if more).
 *                                           matched counts every match, not just the page; the totals count all covered.
 *   GET /customers/:object/:id              one customer: the summary plus every record linked to it, work first
 *   PUT /customers/:object/:id/place        move to another branch / vertical { place, vertical } (null clears)
 *
 * Row access and organisation coverage apply everywhere: a branch manager sees their branches' customers only.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, workflowOf, type FieldDef, type Snapshot, type WorkDef } from '../../shared/metadata.ts'
import { recordName, type GeoValue } from '../../shared/records.ts'
import { can, recordAccess } from './access.ts'
import { parse } from './auth.ts'
import { canEdit, countVisible, countVisibleIn, eachSlim, listAllRecordsNamed, lookupNames, namesOfIds, readByIds, readSlim, readSlimIn, readVisible, recordNames, scopeKey, todayIst, type StoredRecord, visibleDistinct, visibleTally } from './data.ts'
import { memoForTypes } from './recMemo.ts'
import { lowersTheSame } from './welSql.ts'
import { tx } from './db.ts'
import { clientObjects } from './onboarding.ts'
import { moveRecord } from './org/placing.ts'
import { myDataLimit, recordWithin, subtree } from './org/scope.ts'
import * as orgStore from './org/store.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { workObjects, workReader } from './work.ts'

export const customersRouter = Router()

type State = { value: string; label: string; category: 'open' | 'in_progress' | 'closed' }

/** What each field of a client type is for, found from its data types and names (never from a fixed list of modules). */
function roles(snap: Snapshot, object: string) {
  const fs = fieldsOf(snap, object)
  const named = (re: RegExp, types: FieldDef['datatype'][]) => fs.find((f) => types.includes(f.datatype) && re.test(f.api_name))?.api_name ?? null
  const first = (t: FieldDef['datatype']) => fs.find((f) => f.datatype === t)?.api_name ?? null
  const wf = workflowOf(snap, object)
  const statusPick = wf ? null : named(/status|stage/, ['picklist'])
  return {
    phone: first('phone'),
    email: first('email'),
    address: named(/address/, ['long_text', 'text']),
    location: first('geo_point'),
    contact: named(/contact/, ['text']),
    owner: fs.find((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT)?.api_name ?? null,
    status_field: wf?.state_field ?? statusPick,
    statuses: wf
      ? (wf.states.map((s) => ({ value: s.value, label: s.label, category: s.category })) as State[])
      : statusPick
        ? (fs.find((f) => f.api_name === statusPick)?.picklist_values ?? []).map((o) => ({ value: o.value, label: o.label, category: 'open' as const }))
        : [],
  }
}

/** The work types that point at this client type, and the field that points (a visit's borrower, a job's site). */
function workLinks(snap: Snapshot, object: string): { object: string; work: WorkDef; field: string }[] {
  const out: { object: string; work: WorkDef; field: string }[] = []
  for (const w of workObjects(snap)) {
    if (recordAccess(w.object).see === 'none') continue
    const f = fieldsOf(snap, w.object).find((x) => x.datatype === 'lookup' && x.lookup_object === object)
    if (f) out.push({ ...w, field: f.api_name })
  }
  return out
}

type WorkStat = { open: number; overdue: number; done: number; next_due: string | null; last_done: string | null }
const emptyStat = (): WorkStat => ({ open: 0, overdue: 0, done: 0, next_due: null, last_done: null })

/**
 * Work per customer id, counted the way My work counts it. Reads only the few fields that counting looks at, and either
 * only the work at `only` (through the customer field's index) or all of it.
 */
function workStats(snap: Snapshot, object: string, only?: string[]): Map<string, WorkStat> {
  const today = todayIst()
  const by = new Map<string, WorkStat>()
  for (const link of workLinks(snap, object)) {
    const reader = workReader(snap, link.object, link.work)
    const fields = [link.field, ...reader.fields]
    for (const r of only ? readSlimIn(link.object, link.field, only, fields) : eachSlim(link.object, fields)) {
      const cid = r.data[link.field]
      if (typeof cid !== 'string') continue
      const s = by.get(cid) ?? emptyStat()
      const due = reader.due(r.data).date
      if (reader.done(r, today)) {
        s.done++
        const at = r.updated_at.slice(0, 10)
        if (!s.last_done || at > s.last_done) s.last_done = at
      } else {
        s.open++
        if (reader.overdue(r.data, false, due, today)) s.overdue++
        if (due && (!s.next_due || due < s.next_due)) s.next_due = due
      }
      by.set(cid, s)
    }
  }
  return by
}

/** The work of every customer, remembered until a record of one of its work types changes (or the day, or the configuration, or the person's view). */
function allWorkStats(snap: Snapshot, object: string): Map<string, WorkStat> {
  const links = workLinks(snap, object)
  return memoForTypes(links.map((l) => l.object), `work-stats|${object}`, `${snap.seq}|${todayIst()}|${links.map((l) => scopeKey(l.object)).join('~')}`, () => workStats(snap, object), (m) => Math.ceil(m.size * 1.5))
}

function clientTypeOrThrow(snap: Snapshot, object: string) {
  const t = clientObjects(snap).find((o) => o.api_name === object)
  if (!t) throw new PlatformError(404, 'NOT_A_CUSTOMER_TYPE', `${object} is not one of this organisation's customer types.`)
  if (recordAccess(object).see === 'none') throw new PlatformError(403, 'FORBIDDEN', `Your role cannot see ${t.plural_label.toLowerCase()}.`, { remediation: 'Ask your org admin (Admin → Users → Roles & access).' })
  return t
}

const placeNames = () => new Map(orgStore.places.all().map((p) => [p.id, p.name]))
const verticalNames = () => new Map(orgStore.verticals.all().map((v) => [v.id, v.name]))

function summary(snap: Snapshot, object: string, r: StoredRecord, ro: ReturnType<typeof roles>, names: Record<string, string>, places: Map<string, string>, verticals: Map<string, string>, work: WorkStat) {
  const d = r.data
  const str = (k: string | null) => (k && typeof d[k] === 'string' && d[k] ? (d[k] as string) : null)
  const g = ro.location ? (d[ro.location] as GeoValue | null) : null
  const sv = str(ro.status_field)
  const owner = str(ro.owner)
  return {
    id: r.id,
    name: recordName(snap, object, r),
    contact: str(ro.contact),
    phone: str(ro.phone),
    email: str(ro.email),
    address: str(ro.address) ?? (g?.label || null),
    location: g && typeof g.lat === 'number' && typeof g.lng === 'number' ? { lat: g.lat, lng: g.lng } : null,
    status: sv ? (ro.statuses.find((s) => s.value === sv) ?? { value: sv, label: sv, category: 'open' as const }) : null,
    owner: owner ? { id: owner, name: names[owner] ?? owner } : null,
    place: r.place_id ? { id: r.place_id, name: places.get(r.place_id) ?? r.place_id } : null,
    vertical: r.vertical_id ? { id: r.vertical_id, name: verticals.get(r.vertical_id) ?? r.vertical_id } : null,
    work,
    synthetic: r.created_by === 'system:sample-data',
    updated_at: r.updated_at,
  }
}

customersRouter.get('/', (_req, res) => {
  const { snap } = latestSnapshot()
  const types = clientObjects(snap)
    .filter((o) => recordAccess(o.api_name).see !== 'none')
    .map((o) => {
      const ro = roles(snap, o.api_name)
      return {
        object: o.api_name,
        label: o.label,
        plural_label: o.plural_label,
        count: countVisible(o.api_name),
        can_add: recordAccess(o.api_name).add,
        has_location: !!ro.location,
        has_owner: !!ro.owner,
        statuses: ro.statuses,
        work: workLinks(snap, o.api_name).map((w) => ({ object: w.object, noun: w.work.noun, label: snap.objects[w.object].label, field: w.field })),
      }
    })
  const limit = myDataLimit()
  const places = orgStore.places.all().filter((p) => p.active && recordWithin(limit, p.id, null))
  res.json({ types, places: places.map((p) => ({ id: p.id, name: p.name, level: p.level, parent_id: p.parent_id })), verticals: orgStore.verticals.all().filter((v) => v.active) })
})

/** A page of customers: the list is shown 100 at a time. The map shows the first MAP_LIMIT that have a location. */
const PAGE = 100
const MAP_LIMIT = 2000
const SAFE = /^[A-Za-z][A-Za-z0-9_]{0,62}$/
const collator = new Intl.Collator()

customersRouter.get('/:object', (req, res) => {
  const { snap } = latestSnapshot()
  const object = String(req.params.object)
  const t = clientTypeOrThrow(snap, object)
  const ro = roles(snap, object)
  const q = String(req.query.q ?? '').trim().toLowerCase()
  const placeFilter = typeof req.query.place === 'string' && req.query.place ? (req.query.place === 'none' ? 'none' : subtree([req.query.place])) : null
  const statusFilter = typeof req.query.status === 'string' && req.query.status ? req.query.status : null
  const ownerFilter = typeof req.query.owner === 'string' && req.query.owner ? req.query.owner : null
  const map = req.query.view === 'map'
  const limit = map ? MAP_LIMIT : Math.min(Math.max(Math.floor(Number(req.query.limit ?? PAGE)) || PAGE, 1), 500)
  const offset = map ? 0 : Math.min(Math.max(Math.floor(Number(req.query.cursor ?? 0)) || 0, 0), Number.MAX_SAFE_INTEGER)

  const stats = allWorkStats(snap, object)
  const places = placeNames()
  const verticals = verticalNames()
  const nameField = snap.objects[object].name_field
  const val = (f: string) => `json_extract(data, '$.${f}')`
  /** A field that holds a non-empty text (what the summary reads as a value): always 1 or 0, never "unknown" for a field that is missing (NOT of unknown is unknown). */
  const text = (f: string) => `COALESCE(json_type(data, '$.${f}') = 'text' AND ${val(f)} <> '', 0)`
  const owner = ro.owner && SAFE.test(ro.owner) ? ro.owner : null
  const geo = ro.location && SAFE.test(ro.location) ? ro.location : null
  const located = geo ? `(json_type(data, '$.${geo}.lat') IN ('integer', 'real') AND json_type(data, '$.${geo}.lng') IN ('integer', 'real'))` : '0'

  // Answers are remembered until something they depend on changes. Those that depend only on the customers (and the team,
  // whose names are shown) stay when a task is finished; those that also depend on the work wait for a record of that work to
  // change (or the day, the configuration, or the person's view). The next page, or a new search, never works them out again.
  const links = workLinks(snap, object)
  const own = [object, TEAM_OBJECT]
  const types = [...own, ...links.map((l) => l.object)]
  const ownStanding = `${snap.seq}|${own.map(scopeKey).join('~')}`
  const standing = `${snap.seq}|${todayIst()}|${types.map(scopeKey).join('~')}`
  // Everything here counts customers this person can see, before any filter.
  const base = memoForTypes(own, `customers-base|${object}`, ownStanding, () => {
    const tally = visibleTally(object, { unassigned: owner ? `NOT ${text(owner)}` : '1', unplaced: 'place_id IS NULL', located })
    const ownerIds = owner ? visibleDistinct(object, owner) : []
    const ownerNames = namesOfIds(snap, ownerIds)
    return { tally, owners: ownerIds.map((id) => ({ id, name: ownerNames[id] ?? id })).sort((a, b) => collator.compare(a.name, b.name)) }
  }, (b) => b.owners.length + 1)

  // What the database can narrow to, from the same rules the list always applied.
  type Part = { sql: string; args: (string | number)[] }
  const parts: Part[] = []
  if (placeFilter === 'none') parts.push({ sql: 'place_id IS NULL', args: [] })
  else if (placeFilter) parts.push({ sql: placeFilter.size ? `place_id IN (${[...placeFilter].map(() => '?').join(',')})` : '0', args: [...placeFilter] })
  if (statusFilter) parts.push(ro.status_field && SAFE.test(ro.status_field) ? { sql: `(${text(ro.status_field)} AND ${val(ro.status_field)} = ?)`, args: [statusFilter] } : { sql: '0', args: [] })
  if (ownerFilter === 'none') {
    if (owner) parts.push({ sql: `NOT ${text(owner)}`, args: [] })
  } else if (ownerFilter) parts.push(owner ? { sql: `(${text(owner)} AND ${val(owner)} = ?)`, args: [ownerFilter] } : { sql: '0', args: [] })
  let searchInMemory = false
  if (q) {
    if (!lowersTheSame(q)) searchInMemory = true
    else {
      const any: Part[] = [{ sql: 'instr(lower(id), ?) > 0', args: [q] }]
      const has = (f: string): Part => ({ sql: `(json_type(data, '$.${f}') = 'text' AND instr(lower(${val(f)}), ?) > 0)`, args: [q] })
      if (nameField && SAFE.test(nameField)) any.push(has(nameField))
      for (const f of [ro.contact, ro.phone, ro.email]) if (f && SAFE.test(f)) any.push(has(f))
      // The address is the address field when it holds text, else the location's label.
      const label: Part | null = geo ? { sql: `(json_type(data, '$.${geo}.label') = 'text' AND instr(lower(json_extract(data, '$.${geo}.label')), ?) > 0)`, args: [q] } : null
      if (ro.address && SAFE.test(ro.address)) any.push({ sql: `CASE WHEN ${text(ro.address)} THEN instr(lower(${val(ro.address)}), ?) > 0 ELSE ${label?.sql ?? '0'} END`, args: [q, ...(label?.args ?? [])] })
      else if (label) any.push(label)
      // A branch or a person whose name matches matches all the customers placed there or looked after by them.
      const hitPlaces = [...places].filter(([, name]) => name.toLowerCase().includes(q)).map(([id]) => id)
      if (hitPlaces.length) any.push({ sql: `place_id IN (${hitPlaces.map(() => '?').join(',')})`, args: hitPlaces })
      if (owner) {
        const hit = base.owners.filter((o) => o.name.toLowerCase().includes(q)).map((o) => o.id)
        if (hit.length) any.push({ sql: `(${text(owner)} AND ${val(owner)} IN (${hit.map(() => '?').join(',')}))`, args: hit })
      }
      parts.push({ sql: `(${any.map((p) => p.sql).join(' OR ')})`, args: any.flatMap((p) => p.args) })
    }
  }
  if (map) parts.push({ sql: located, args: [] })

  const withOverdue = memoForTypes(types, `customers-overdue|${object}`, standing, () => countVisibleIn(object, [...stats].filter(([, s]) => s.overdue > 0).map(([id]) => id)), () => 1)
  const { tally, owners } = base
  const summary0 = { type: { object, label: t.label, plural_label: t.plural_label }, total: tally.total, owners, unassigned: tally.unassigned, unplaced: tally.unplaced, with_overdue: withOverdue, without_location: ro.location ? tally.total - tally.located : null }

  if (searchInMemory) {
    // A search with letters whose case the database folds differently (é, İ): the exact, slower way.
    const all = readByIds(object, readSlim(object, []).map((r) => r.id))
    const names = lookupNames(snap, object, all)
    const rows = all
      .map((r) => summary(snap, object, r, ro, names, places, verticals, stats.get(r.id) ?? emptyStat()))
      .filter((c) => {
        if (placeFilter === 'none' ? !!c.place : placeFilter && !(c.place && placeFilter.has(c.place.id))) return false
        if (statusFilter && c.status?.value !== statusFilter) return false
        if (ownerFilter && (ownerFilter === 'none' ? !!c.owner : c.owner?.id !== ownerFilter)) return false
        if (map && !c.location) return false
        return [c.name, c.contact, c.phone, c.email, c.address, c.place?.name, c.owner?.name, c.id].some((v) => v && v.toLowerCase().includes(q))
      })
    rows.sort((a, b) => b.work.overdue - a.work.overdue || collator.compare(a.name, b.name))
    const page = rows.slice(offset, offset + limit)
    return void res.json({ ...summary0, matched: rows.length, customers: page, next_cursor: !map && offset + limit < rows.length ? String(offset + limit) : null, capped: map && rows.length > limit })
  }

  // The matching customers by name only, put in order (overdue work first, then by name); whole records for the page alone.
  // The order of the names is remembered apart from the overdue work, so finishing a task does not read and sort every name again.
  const clause = parts.map((p) => ` AND (${p.sql})`).join('')
  const clauseArgs = parts.flatMap((p) => p.args)
  const asked = `${object}|${clause}|${clauseArgs.join('\u0001')}`
  const byName = memoForTypes(own, `customers-names|${asked}`, ownStanding, () => {
    const found = readSlim(object, nameField && SAFE.test(nameField) ? [nameField] : [], {}, [clause, clauseArgs]).map((r) => {
      const v = nameField ? r.data[nameField] : null
      return { id: r.id, name: typeof v === 'string' && v.trim() ? v : r.id }
    })
    found.sort((a, b) => collator.compare(a.name, b.name))
    return found
  }, (rows) => Math.ceil(rows.length * 2.5))
  const matching = memoForTypes(types, `customers-order|${asked}`, standing, () => {
    // Overdue work first; the sort is stable, so customers with the same overdue count keep their order by name.
    const rows = byName.map((r) => ({ id: r.id, overdue: stats.get(r.id)?.overdue ?? 0 }))
    if (rows.some((r) => r.overdue > 0)) rows.sort((a, b) => b.overdue - a.overdue)
    return rows.map((r) => r.id)
  }, (ids) => Math.ceil(ids.length * 0.7))
  const page = readByIds(object, matching.slice(offset, offset + limit))
  const names = lookupNames(snap, object, page)
  res.json({
    ...summary0,
    matched: matching.length,
    customers: page.map((r) => summary(snap, object, r, ro, names, places, verticals, stats.get(r.id) ?? emptyStat())),
    next_cursor: !map && offset + limit < matching.length ? String(offset + limit) : null,
    capped: map && matching.length > limit,
  })
})

customersRouter.get('/:object/:id', (req, res) => {
  const { snap } = latestSnapshot()
  const object = String(req.params.object)
  const id = String(req.params.id)
  const t = clientTypeOrThrow(snap, object)
  const r = readVisible(object, id)
  const ro = roles(snap, object)
  const today = todayIst()
  const owner = ro.owner && typeof r.data[ro.owner] === 'string' ? (r.data[ro.owner] as string) : null
  const work = workStats(snap, object, [id]).get(id) ?? emptyStat()
  const c = summary(snap, object, r, ro, owner ? recordNames([owner]) : {}, placeNames(), verticalNames(), work)

  // Everything linked to this customer: work first, then any other record type that points at it.
  const workObjs = new Set(workObjects(snap).map((w) => w.object))
  const related: {
    object: string; label: string; plural_label: string; field: string; is_work: boolean; noun: string | null; total: number; can_add: boolean
    records: { id: string; name: string; state: State | null; due: string | null; done: boolean | null; overdue: boolean; assignee: string | null; updated_at: string }[]
  }[] = []
  for (const o of Object.values(snap.objects)) {
    if (o.api_name === object || recordAccess(o.api_name).see === 'none') continue
    const f = fieldsOf(snap, o.api_name).find((x) => x.datatype === 'lookup' && x.lookup_object === object)
    if (!f) continue
    const { records, names } = listAllRecordsNamed(o.api_name, { where: `${f.api_name}:${id}` })
    const work = o.work && workObjs.has(o.api_name) ? o.work : null
    const reader = work ? workReader(snap, o.api_name, work) : null
    const wf = workflowOf(snap, o.api_name)
    const rows = records.map((x) => {
      const due = reader ? reader.due(x.data).date : null
      const done = reader ? reader.done(x, today) : null
      const sv = wf ? (x.data[wf.state_field] as string | undefined) : undefined
      const st = wf && sv ? wf.states.find((s) => s.value === sv) : undefined
      const who = work && typeof x.data[work.assignee_field] === 'string' ? (x.data[work.assignee_field] as string) : null
      return {
        id: x.id, name: recordName(snap, o.api_name, x),
        state: st ? { value: st.value, label: st.label, category: st.category } : null,
        due, done, overdue: !!reader?.overdue(x.data, !!done, due, today), assignee: who ? (names[who] ?? who) : null, updated_at: x.updated_at,
      }
    })
    // Open work by due date, then finished; other records newest first.
    rows.sort((a, b) => (work ? Number(a.done) - Number(b.done) || (a.due ?? '9999').localeCompare(b.due ?? '9999') : 0) || b.updated_at.localeCompare(a.updated_at))
    related.push({ object: o.api_name, label: o.label, plural_label: o.plural_label, field: f.api_name, is_work: !!work, noun: work?.noun ?? null, total: rows.length, can_add: recordAccess(o.api_name).add, records: rows.slice(0, 50) })
  }
  related.sort((a, b) => Number(b.is_work) - Number(a.is_work) || b.total - a.total)
  res.json({
    type: { object, label: t.label, plural_label: t.plural_label, has_owner: !!ro.owner, owner_field: ro.owner },
    customer: c,
    can_edit: canEdit(r),
    can_move: mayMove(r) && (orgStore.places.count() > 0 || orgStore.verticals.all().some((v) => v.active)),
    related,
  })
})

/** Moving a customer between branches is a manager's call: their role may change it and assign work. */
const mayMove = (r: StoredRecord) => canEdit(r) && can('assign_work')

const MoveBody = z.object({ place: z.string().trim().max(80).nullish(), vertical: z.string().trim().max(80).nullish() })

customersRouter.put('/:object/:id/place', (req, res) => {
  const { snap } = latestSnapshot()
  const object = String(req.params.object)
  const id = String(req.params.id)
  clientTypeOrThrow(snap, object)
  const body = parse(MoveBody, req.body)
  const r = readVisible(object, id)
  if (!mayMove(r)) throw new PlatformError(403, 'FORBIDDEN', `Your role cannot move ${snap.objects[object].plural_label.toLowerCase()} to another branch.`, { remediation: 'Ask your manager, or your org admin (Admin → Users → Roles & access).' })
  const before = { place_id: r.place_id, vertical_id: r.vertical_id }
  const after = tx(() => {
    const at = moveRecord(id, { place: body.place, vertical: body.vertical })
    recordAudit('record.moved', { object, id, name: recordName(snap, object, r), from: before, to: at })
    return at
  })
  const places = placeNames()
  const verticals = verticalNames()
  res.json({
    place: after.place_id ? { id: after.place_id, name: places.get(after.place_id) ?? after.place_id } : null,
    vertical: after.vertical_id ? { id: after.vertical_id, name: verticals.get(after.vertical_id) ?? after.vertical_id } : null,
  })
})
