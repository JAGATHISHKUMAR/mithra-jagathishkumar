/**
 * The organisation structure's rules (Admin → Organisation): settings, the place tree, verticals, where each person
 * sits and who they report to, and the industry's suggested starting point. Data access is in store.ts.
 */
import { z } from 'zod/v4'
import { OrgSettings, presetFor, Code, DATA_SCOPE_LABEL, CLAIM_APPROVAL_LABEL, type Place } from '../../../shared/org.ts'
import { currentActor, newId, nowIso, tx } from '../db.ts'
import { latestSnapshot, PlatformError, recordAudit } from '../registry.ts'
import { orgIndustry } from '../suggestions.ts'
import { myAccess, upsertRole } from '../access.ts'
import { fieldsOf, TEAM_OBJECT } from '../../../shared/metadata.ts'
import { verticalsOf } from './scope.ts'
import * as store from './store.ts'

const invalid = (path: string, message: string, code = 'INVALID') => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code, message, path }] })

// ---------- Settings ----------

/** The account's own settings, else its industry's starting point (not saved until the admin saves). */
export function orgSettings(): OrgSettings & { saved: boolean } {
  const r = store.settings.get()
  if (r) {
    const p = OrgSettings.safeParse(JSON.parse(r.settings))
    if (p.success) return { ...p.data, saved: true }
  }
  return { ...presetFor(orgIndustry()?.id).settings, saved: false }
}

const levelIndex = (s: OrgSettings) => new Map(s.levels.map((l, i) => [l.key, i]))

export function saveSettings(input: unknown) {
  const next = OrgSettings.parse(input)
  const keys = next.levels.map((l) => l.key)
  if (new Set(keys).size !== keys.length) throw invalid('levels', 'Two levels have the same key.')
  const idx = levelIndex(next)
  const places = store.places.all()
  // A level that places still use stays; and every place's parent must stay above it.
  for (const p of places) {
    if (!idx.has(p.level)) throw invalid('levels', `“${p.name}” is at a level you removed. Move or switch off its places first.`)
    const parent = p.parent_id ? places.find((x) => x.id === p.parent_id) : null
    if (parent && idx.get(parent.level)! >= idx.get(p.level)!) throw invalid('levels', `With this order “${parent.name}” would no longer be above “${p.name}”.`)
  }
  const before = orgSettings()
  store.settings.save(JSON.stringify(next), currentActor().id, nowIso())
  recordAudit('org.settings_changed', { before: before.saved ? { levels: before.levels, vertical_label: before.vertical_label, claim_approval: before.claim_approval } : null, after: next })
  return orgSettings()
}

// ---------- Places ----------

export const PlaceBody = z.object({
  level: z.string().min(1, 'Choose a level.'),
  name: z.string().trim().min(2, 'At least 2 characters.').max(80),
  code: Code,
  parent_id: z.string().max(80).nullish(),
  address: z.string().trim().max(300).nullish(),
  lat: z.number().min(-90).max(90).nullish(),
  lng: z.number().min(-180).max(180).nullish(),
  phone: z.string().trim().max(20).nullish(),
  manager_id: z.string().max(80).nullish(),
  active: z.boolean().optional(),
})
export type PlaceInput = z.infer<typeof PlaceBody>

/** The checks a place must pass, against the settings and the other places. */
function checkPlace(p: PlaceInput, selfId: string | null, settings: OrgSettings) {
  const idx = levelIndex(settings)
  const at = idx.get(p.level)
  if (at === undefined) throw invalid('level', `There is no level “${p.level}”.`)
  const dup = store.places.byCode(p.code)
  if (dup && dup.id !== selfId) throw invalid('code', `${dup.name} already has the code ${p.code}.`, 'DUPLICATE_VALUE')
  if ((p.lat == null) !== (p.lng == null)) throw invalid('lat', 'Give both latitude and longitude, or neither.')
  if (at === 0) {
    if (p.parent_id) throw invalid('parent_id', `${settings.levels[0].name} is the top level; it has nothing above it.`)
  } else {
    if (!p.parent_id) throw invalid('parent_id', `Choose the place this ${settings.levels[at].name.toLowerCase()} is under.`, 'REQUIRED')
    const parent = store.places.byId(p.parent_id)
    if (!parent) throw invalid('parent_id', 'That place does not exist.')
    if ((idx.get(parent.level) ?? 99) >= at) throw invalid('parent_id', `${parent.name} is not above a ${settings.levels[at].name.toLowerCase()}.`)
    if (selfId) {
      // Not under itself.
      for (let q: Place | undefined = parent; q; q = q.parent_id ? store.places.byId(q.parent_id) : undefined)
        if (q.id === selfId) throw invalid('parent_id', 'A place cannot be under itself.')
    }
  }
  if (p.manager_id && !store.people.byId(p.manager_id)) throw invalid('manager_id', 'That person does not exist.')
}

export function addPlace(input: unknown): Place {
  const p = PlaceBody.parse(input)
  checkPlace(p, null, orgSettings())
  const place: Place = { id: newId('plc'), level: p.level, name: p.name, code: p.code, parent_id: p.parent_id ?? null, address: p.address ?? null, lat: p.lat ?? null, lng: p.lng ?? null, phone: p.phone ?? null, manager_id: p.manager_id ?? null, active: true }
  store.places.insert(place, nowIso())
  recordAudit('org.place_added', { place: place.id, name: place.name, code: place.code, level: place.level })
  return place
}

export function changePlace(id: string, input: unknown): Place {
  const cur = store.places.byId(id)
  if (!cur) throw new PlatformError(404, 'PLACE_NOT_FOUND', 'No such place.')
  const p = PlaceBody.partial().parse(input)
  const next = { ...cur, ...Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)) } as Place
  checkPlace({ ...next, active: next.active }, id, orgSettings())
  if (cur.active && !next.active) {
    if (store.places.countChildren(id)) throw invalid('active', `Switch off or move the places under ${cur.name} first.`)
    const people = store.people.countAtPlace().find((x) => x.place_id === id)?.n ?? 0
    if (people) throw invalid('active', `${people} people still sit at ${cur.name}. Move them first.`)
  }
  store.places.update(next, nowIso())
  recordAudit('org.place_changed', { place: id, changes: p })
  return next
}

// ---------- Verticals ----------

export const VerticalBody = z.object({ name: z.string().trim().min(2, 'At least 2 characters.').max(40), code: Code, active: z.boolean().optional() })

export function addVertical(input: unknown) {
  const v = VerticalBody.parse(input)
  const dup = store.verticals.byCodeOrName(v.code) ?? store.verticals.byCodeOrName(v.name)
  if (dup) throw invalid('code', `${dup.name} already uses this name or code.`, 'DUPLICATE_VALUE')
  const row = { id: newId('vrt'), name: v.name, code: v.code, active: v.active ?? true }
  store.verticals.insert(row, nowIso())
  recordAudit('org.vertical_added', { vertical: row.id, name: row.name })
  return row
}

export function changeVertical(id: string, input: unknown) {
  const cur = store.verticals.byId(id)
  if (!cur) throw new PlatformError(404, 'VERTICAL_NOT_FOUND', 'No such vertical.')
  const v = VerticalBody.partial().parse(input)
  const next = { ...cur, ...Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined)) }
  for (const s of [next.code, next.name]) {
    const dup = store.verticals.byCodeOrName(s)
    if (dup && dup.id !== id) throw invalid('code', `${dup.name} already uses this name or code.`, 'DUPLICATE_VALUE')
  }
  store.verticals.update(next)
  recordAudit('org.vertical_changed', { vertical: id, changes: v })
  return next
}

// ---------- People: where they sit, who they report to ----------

export const PlacementBody = z.object({
  place_id: z.string().max(80).nullish(),
  manager_id: z.string().max(80).nullish(),
  employee_code: z.string().trim().max(30).nullish(),
  verticals: z.array(z.string().max(80)).max(20).optional(),
})

export function placePerson(userId: string, input: unknown) {
  const u = store.people.byId(userId)
  if (!u) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such person.')
  const b = PlacementBody.parse(input)
  const next = {
    place_id: b.place_id === undefined ? u.place_id : b.place_id,
    manager_id: b.manager_id === undefined ? u.manager_id : b.manager_id,
    employee_code: b.employee_code === undefined ? u.employee_code : b.employee_code || null,
    verticals: b.verticals ?? verticalsOf(u.verticals),
  }
  if (next.place_id) {
    const p = store.places.byId(next.place_id)
    if (!p || !p.active) throw invalid('place_id', 'That place does not exist or is switched off.')
  }
  if (next.manager_id) {
    if (next.manager_id === userId) throw invalid('manager_id', 'Nobody reports to themselves.')
    // No loops: walk up from the new manager.
    const seen = new Set([userId])
    for (let m = store.people.byId(next.manager_id); m; m = m.manager_id ? store.people.byId(m.manager_id) : undefined) {
      if (seen.has(m.user_id)) throw invalid('manager_id', `${m.display_name} already reports, directly or not, to this person.`)
      seen.add(m.user_id)
    }
    if (!store.people.byId(next.manager_id)) throw invalid('manager_id', 'That person does not exist.')
  }
  if (next.employee_code) {
    const dup = store.people.byEmployeeCode(next.employee_code)
    if (dup && dup.user_id !== userId) throw invalid('employee_code', 'Someone else has this employee code.', 'DUPLICATE_VALUE')
  }
  for (const v of next.verticals) if (!store.verticals.byId(v)) throw invalid('verticals', 'One of those verticals does not exist.')
  let adopted = 0
  tx(() => {
    store.people.place(userId, next, nowIso())
    // Work this person holds or added before places existed follows them to their place.
    if (next.place_id && next.place_id !== u.place_id) adopted = store.records.adoptUnplaced(next.place_id, userId, u.person_record_id, assigneeFields())
  })
  recordAudit('org.person_placed', { user: userId, ...next, records_placed: adopted })
  return { ...next, records_placed: adopted }
}

/** Each record type's field that says whose a record is. */
export function assigneeFields() {
  const { snap } = latestSnapshot()
  return Object.values(snap.objects).flatMap((o) => {
    const f = o.work?.assignee_field ?? fieldsOf(snap, o.api_name).find((x) => x.datatype === 'lookup' && x.lookup_object === TEAM_OBJECT)?.api_name
    return f ? [{ object: o.api_name, field: f }] : []
  })
}

// ---------- The industry's starting point ----------

/** Save the industry's levels (if none are saved yet), add its verticals that are missing, and create its roles. */
export function applyPreset() {
  const industry = orgIndustry()
  const preset = presetFor(industry?.id)
  const out = { settings: false, verticals: 0, roles: 0 }
  tx(() => {
    if (!store.settings.get()) {
      store.settings.save(JSON.stringify(preset.settings), currentActor().id, nowIso())
      out.settings = true
    }
    for (const name of preset.verticals)
      if (!store.verticals.byCodeOrName(name)) {
        store.verticals.insert({ id: newId('vrt'), name, code: name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30), active: true }, nowIso())
        out.verticals++
      }
    for (const r of preset.roles) if (upsertRole(r.name, r.base, r.data, r.description).created) out.roles++
  })
  recordAudit('org.preset_applied', { industry: industry?.id ?? 'generic', ...out })
  return out
}

/** Everything the Organisation screen and the pickers need. */
export function orgOverview() {
  const settings = orgSettings()
  const industry = orgIndustry()
  const counts = new Map(store.people.countAtPlace().map((x) => [x.place_id, x.n]))
  const me = store.people.byId(currentActor().id)
  return {
    settings,
    industry: industry ? { id: industry.id, label: industry.label } : null,
    preset: presetFor(industry?.id),
    places: store.places.all().map((p) => ({ ...p, people: counts.get(p.id) ?? 0 })),
    verticals: store.verticals.all(),
    labels: { data: DATA_SCOPE_LABEL, claim_approval: CLAIM_APPROVAL_LABEL },
    me: { place_id: me?.place_id ?? null, verticals: verticalsOf(me?.verticals ?? null), covers: myAccess().data },
  }
}
