/**
 * Bulk upload, the same way for every kind of data: download the template (required columns end in " *"), fill it
 * in Excel or Google Sheets, check it (every row's problems, nothing saved), then import.
 *
 *   places              the zones, regions, branches… of the account's own levels
 *   users               people with their sign-in, role, place, manager and verticals
 *   records:<type>      any record type: its fields by label, plus Place code and Vertical
 *
 * A row is matched to what exists by its code (places), employee code (users), so uploading the same sheet again
 * updates rather than duplicates. The browser reads the file (CSV or Excel) and sends its rows by column heading.
 */
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, type FieldDef } from '../../../shared/metadata.ts'
import { isBlank, type RecordData } from '../../../shared/records.ts'
import { MAPPABLE_ROLES, type MappableRole } from '../../../shared/access.ts'
import { currentActor, nowIso, platformDb, tenantId, tx } from '../db.ts'
import { latestSnapshot, PlatformError, recordAudit } from '../registry.ts'
import { checkContact, finishPasswords, insertUser, parse } from '../auth.ts'
import { assertLicence } from '../billing.ts'
import { createRecord } from '../data.ts'
import { firstPassword, makeResolver, nextCode, usernameFor } from '../onboarding.ts'
import { roleLabels } from '../terms.ts'
import { customRolesByName } from '../access.ts'
import { addPlace, changePlace, orgSettings, placePerson } from './structure.ts'
import * as store from './store.ts'

export type Column = { name: string; required: boolean; help: string; example: string }

const UploadBody = z.object({
  rows: z.array(z.record(z.string(), z.unknown())).min(1, 'The file has no rows.').max(5000, 'Upload at most 5,000 rows at a time.'),
  check: z.boolean().optional(),
})

/** "Place code *" and "place code" are the same column. */
const key = (s: string) => s.replace(/\*/g, '').trim().toLowerCase().replace(/\s+/g, ' ')
const cell = (row: Record<string, unknown>, name: string) => {
  for (const [k, v] of Object.entries(row)) if (key(k) === key(name)) return v == null ? '' : String(v).trim()
  return ''
}

// ---------- Columns of each kind ----------

const hasPlaces = () => store.places.count() > 0

function placeColumns(): Column[] {
  const levels = orgSettings().levels
  return [
    { name: 'Level', required: true, help: `One of: ${levels.map((l) => l.name).join(', ')}.`, example: levels.at(-1)!.name },
    { name: 'Name', required: true, help: 'What people call it.', example: 'Jayanagar' },
    { name: 'Code', required: true, help: 'Unique; letters, digits and - _ . /', example: 'BR-JAY' },
    { name: 'Parent code', required: false, help: `The code of the place it is under (not for ${levels[0].name}).`, example: 'AR-BLR-S' },
    { name: 'Address', required: false, help: 'Full address.', example: '12, 4th Block, Jayanagar, Bengaluru' },
    { name: 'Latitude', required: false, help: 'From the map, e.g. 12.9299.', example: '12.9299' },
    { name: 'Longitude', required: false, help: 'From the map, e.g. 77.5826.', example: '77.5826' },
    { name: 'Phone', required: false, help: 'Office phone.', example: '08022223333' },
  ]
}

function userColumns(): Column[] {
  const labels = roleLabels()
  const roles = [...MAPPABLE_ROLES.map((r) => labels[r]), ...[...customRolesByName().keys()]]
  return [
    { name: 'Name', required: true, help: 'Full name.', example: 'Priya Sharma' },
    { name: 'Employee code', required: true, help: 'Unique in your company; used to match rows and managers.', example: 'E1024' },
    { name: 'Mobile', required: true, help: '10-digit mobile; they sign in with it.', example: '9876543210' },
    { name: 'Role', required: true, help: `One of: ${roles.join(', ')}.`, example: labels.field_officer },
    { name: 'Place code', required: hasPlaces(), help: 'The code of the place they sit at.', example: 'BR-JAY' },
    { name: 'Reports to', required: false, help: 'Their manager’s employee code.', example: 'E1001' },
    { name: orgSettings().vertical_label, required: false, help: 'Codes or names, separated by ; ', example: store.verticals.all()[0]?.code ?? '' },
    { name: 'Email', required: false, help: 'Optional: to sign in with Google.', example: 'priya@company.com' },
  ]
}

/** Fields people type (not photos, signatures, calculated or filled-in ones). */
const importable = (f: FieldDef) => !['photo', 'signature', 'formula', 'score', 'line_items'].includes(f.datatype) && !f.fill_from

function recordColumns(object: string): Column[] {
  const { snap } = latestSnapshot()
  const o = snap.objects[object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', 'No such record type.')
  const help: Partial<Record<string, string>> = { date: 'A date, e.g. 31/12/2026.', checkbox: 'Yes or No.', geo_point: 'Latitude, longitude, e.g. 12.9716, 77.5946.', currency: 'Amount in rupees.' }
  const cols: Column[] = fieldsOf(snap, object).filter(importable).map((f) => ({
    name: f.label,
    required: f.required,
    help: f.datatype === 'picklist' || f.datatype === 'multi_picklist' ? `One of: ${(f.picklist_values ?? []).map((p) => p.label).join(', ')}.` : f.datatype === 'lookup' ? `The name or code of the ${snap.objects[f.lookup_object ?? '']?.label.toLowerCase() ?? 'record'}.` : (help[f.datatype] ?? ''),
    example: '',
  }))
  if (hasPlaces()) cols.push({ name: 'Place code', required: false, help: 'Where it belongs; else its assignee’s place.', example: '' })
  if (store.verticals.all().some((v) => v.active)) cols.push({ name: orgSettings().vertical_label, required: false, help: 'Code or name.', example: '' })
  return cols
}

export function columnsOf(kind: string): Column[] {
  if (kind === 'places') return placeColumns()
  if (kind === 'users') return userColumns()
  if (kind.startsWith('records:')) return recordColumns(kind.slice('records:'.length))
  throw new PlatformError(404, 'UPLOAD_KIND_NOT_FOUND', 'Upload places, users or records:<record type>.')
}

/** The template: headings (required ones end in " *"), then one example row only where every column has an example. */
export function templateCsv(kind: string) {
  const cols = columnsOf(kind)
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  return [cols.map((c) => q(c.name + (c.required ? ' *' : ''))).join(',')].join('\n') + '\n'
}

// ---------- Import ----------

type Result = { row: number; ok: boolean; action?: 'added' | 'updated'; id?: string; errors?: string[]; sign_in?: { name: string; username: string; password: string } }
class CheckOnly extends Error {}

/** Required cells first, so a row says everything that is missing at once. */
function missing(row: Record<string, unknown>, cols: Column[]) {
  return cols.filter((c) => c.required && !cell(row, c.name)).map((c) => `${c.name} is required.`)
}

const errorsOf = (e: unknown): string[] => {
  if (e instanceof PlatformError) return e.issues?.length ? e.issues.map((i) => i.message) : [e.message]
  if (e instanceof z.ZodError) return e.issues.map((i) => i.message)
  throw e
}

function importPlaces(rows: Record<string, unknown>[], results: Result[]) {
  const cols = placeColumns()
  const levels = orgSettings().levels
  const levelOf = (s: string) => levels.findIndex((l) => key(l.name) === key(s) || l.key === key(s))
  // Parents first, whatever order the sheet is in.
  const order = rows.map((r, i) => ({ r, i })).sort((a, b) => levelOf(cell(a.r, 'Level')) - levelOf(cell(b.r, 'Level')))
  for (const { r, i } of order) {
    const errs = missing(r, cols)
    const li = levelOf(cell(r, 'Level'))
    if (cell(r, 'Level') && li < 0) errs.push(`Level “${cell(r, 'Level')}” is not one of ${levels.map((l) => l.name).join(', ')}.`)
    const parentCode = cell(r, 'Parent code')
    const parent = parentCode ? store.places.byCode(parentCode) : undefined
    if (parentCode && !parent) errs.push(`No place has the code ${parentCode} (add it in this sheet or first).`)
    const lat = cell(r, 'Latitude'), lng = cell(r, 'Longitude')
    if ((lat && isNaN(Number(lat))) || (lng && isNaN(Number(lng)))) errs.push('Latitude and longitude must be numbers.')
    if (errs.length) { results.push({ row: i, ok: false, errors: errs }); continue }
    const body = { level: levels[li].key, name: cell(r, 'Name'), code: cell(r, 'Code'), parent_id: parent?.id ?? null, address: cell(r, 'Address') || null, lat: lat ? Number(lat) : null, lng: lng ? Number(lng) : null, phone: cell(r, 'Phone') || null }
    try {
      const existing = store.places.byCode(body.code)
      // Matched without regard to case; the stored spelling stays.
      const p = existing ? changePlace(existing.id, { ...body, code: existing.code }) : addPlace(body)
      results.push({ row: i, ok: true, action: existing ? 'updated' : 'added', id: p.id })
    } catch (e) {
      results.push({ row: i, ok: false, errors: errorsOf(e) })
    }
  }
}

function importUsers(rows: Record<string, unknown>[], results: Result[], pending: { id: string; password: string }[]) {
  const cols = userColumns()
  const labels = roleLabels()
  const custom = customRolesByName()
  const verticalLabel = orgSettings().vertical_label
  const roleOf = (s: string): { base: MappableRole; custom: string | null } | null => {
    const k = key(s)
    const c = custom.get(k)
    if (c && c.base !== 'org_admin') return { base: c.base, custom: c.id }
    const b = MAPPABLE_ROLES.find((r) => key(labels[r]) === k || r === k.replace(/ /g, '_'))
    return b ? { base: b, custom: null } : null
  }
  const { snap } = latestSnapshot()
  const codes = new Set((platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND object = ?').all(tenantId(), TEAM_OBJECT) as { data: string }[]).map((r) => String(JSON.parse(r.data).mw__code ?? '')))
  const done = new Map<number, string>() // row → user id
  // Pass 1: the people.
  rows.forEach((r, i) => {
    const errs = missing(r, cols)
    const role = cell(r, 'Role') ? roleOf(cell(r, 'Role')) : null
    if (cell(r, 'Role') && !role) errs.push(`Role “${cell(r, 'Role')}” is not one of your roles.`)
    const placeCode = cell(r, 'Place code')
    const place = placeCode ? store.places.byCode(placeCode) : undefined
    if (placeCode && !place) errs.push(`No place has the code ${placeCode}.`)
    const vs = cell(r, verticalLabel).split(/[;,]/).map((x) => x.trim()).filter(Boolean)
    const vIds = vs.map((v) => store.verticals.byCodeOrName(v)?.id)
    vs.forEach((v, j) => !vIds[j] && errs.push(`${verticalLabel} “${v}” does not exist.`))
    if (errs.length || !role) return void results.push({ row: i, ok: false, errors: errs })
    const code = cell(r, 'Employee code')
    try {
      const existing = store.people.byEmployeeCode(code)
      let userId: string
      let signIn: Result['sign_in']
      let fresh: { id: string; password: string } | null = null
      tx(() => {
        if (existing) userId = existing.user_id
        else {
          const name = cell(r, 'Name')
          const phone = checkContact({ phone: cell(r, 'Mobile') }, null, '').phone ?? null
          let person: string | null = null
          if (role.base === 'field_officer' && snap.objects[TEAM_OBJECT]) {
            const teamCode = codes.has(code) ? nextCode(codes) : code
            person = createRecord(TEAM_OBJECT, { mw__name: name, mw__code: teamCode, mw__phone: phone }, undefined, `system:import:${currentActor().id}`, { place: place?.id ?? null }).id
            codes.add(teamCode)
          }
          assertLicence(role.base)
          const username = usernameFor(name)
          const password = firstPassword()
          userId = insertUser({ tenant: tenantId(), username, name, role: role.base, password, deferHash: true, phone, email: cell(r, 'Email') || null, person })
          if (role.custom) store.people.setAccessRole(userId, role.custom, nowIso())
          signIn = { name, username, password }
          fresh = { id: userId, password }
        }
        placePerson(userId, { place_id: place?.id ?? undefined, employee_code: code, verticals: vIds as string[] })
      })
      done.set(i, userId!)
      if (fresh) pending.push(fresh)
      results.push({ row: i, ok: true, action: existing ? 'updated' : 'added', id: userId!, sign_in: signIn })
    } catch (e) {
      results.push({ row: i, ok: false, errors: errorsOf(e) })
    }
  })
  // Pass 2: who they report to (managers may be further down the sheet).
  rows.forEach((r, i) => {
    const boss = cell(r, 'Reports to')
    const me = done.get(i)
    if (!boss || !me) return
    const m = store.people.byEmployeeCode(boss)
    const res = results.find((x) => x.row === i)!
    if (!m) return void Object.assign(res, { ok: false, errors: [`Saved without a manager: no one has the employee code ${boss}.`] })
    try {
      placePerson(me, { manager_id: m.user_id })
    } catch (e) {
      Object.assign(res, { ok: false, errors: errorsOf(e).map((x) => `Saved without a manager: ${x}`) })
    }
  })
}

function importRecords(object: string, rows: Record<string, unknown>[], results: Result[]) {
  const { snap } = latestSnapshot()
  const cols = recordColumns(object)
  const fields = fieldsOf(snap, object).filter(importable)
  const resolve = makeResolver(snap)
  const verticalLabel = orgSettings().vertical_label
  const actor = `system:import:${currentActor().id}`
  rows.forEach((r, i) => {
    const errs = missing(r, cols)
    const data: RecordData = {}
    for (const f of fields) {
      const raw = cell(r, f.label)
      if (isBlank(raw)) continue
      const v = resolve(f, raw)
      if ('error' in v) errs.push(v.error)
      else data[f.api_name] = v.value as RecordData[string]
    }
    if (errs.length) return void results.push({ row: i, ok: false, errors: errs })
    try {
      const rec = createRecord(object, data, undefined, actor, { place: cell(r, 'Place code') || null, vertical: cell(r, verticalLabel) || null })
      results.push({ row: i, ok: true, action: 'added', id: rec.id })
    } catch (e) {
      results.push({ row: i, ok: false, errors: errorsOf(e) })
    }
  })
}

/** Check (nothing saved) or import. A check runs the very same import and rolls it back. */
export async function runUpload(kind: string, input: unknown) {
  columnsOf(kind) // unknown kinds and record types fail here
  const body = parse(UploadBody, input)
  const results: Result[] = []
  const pending: { id: string; password: string }[] = []
  const run = () => {
    if (kind === 'places') importPlaces(body.rows, results)
    else if (kind === 'users') importUsers(body.rows, results, pending)
    else importRecords(kind.slice('records:'.length), body.rows, results)
    if (body.check) throw new CheckOnly()
  }
  try {
    tx(run)
  } catch (e) {
    if (!(e instanceof CheckOnly)) throw e
  }
  // A check made nothing, so nothing is hashed; a real import gets its password hashes before anyone is shown a password.
  if (!body.check) await finishPasswords(pending)
  results.sort((a, b) => a.row - b.row)
  const ok = results.filter((r) => r.ok)
  if (!body.check) recordAudit('org.uploaded', { kind, added: ok.filter((r) => r.action === 'added').length, updated: ok.filter((r) => r.action === 'updated').length, failed: results.length - ok.length })
  return {
    kind,
    checked_only: !!body.check,
    added: ok.filter((r) => r.action === 'added').length,
    updated: ok.filter((r) => r.action === 'updated').length,
    failed: results.length - ok.length,
    // A check shows problems only; first passwords exist only after a real import.
    results: results.map((r) => (body.check ? { row: r.row, ok: r.ok, action: r.action, errors: r.errors } : r)),
  }
}
