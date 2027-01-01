/**
 * Generated record API (Product Bible Ch.14, D-024): every published object gets create, read, update,
 * soft-delete, restore, list (WEL filter, text search, map radius) and history, from metadata alone.
 */
import { keyName } from './apiKeys.ts'
import { checkFiles, fileInfo } from './files.ts'
import { fieldOf, fieldsOf, TEAM_OBJECT, workflowOf, type FieldDef, type FormDef, type ListViewDef, type Snapshot } from '../../shared/metadata.ts'
import type { Level } from '../../shared/access.ts'
import { recordAccess } from './access.ts'
import { isBlank, recordName, validateRecord, type GeoValue, type RecordData } from '../../shared/records.ts'
import { compileWel, distanceMetres, evaluateWel } from '../../shared/wel.ts'
import { currentActor, nowIso, platformDb, tenantId, tx, ulid } from './db.ts'
import { latestSnapshot, PlatformError } from './registry.ts'
import { emit } from './automation.ts'
import { myDataLimit, recordWithin, recordWithinSql, withPlacesAbove, type DataLimit } from './org/scope.ts'
import { PERSON_OBJECT } from './auth.ts'
import { CASH_FIELDS, isCashRecord, managersOnlyChanged, settledFields } from './settled.ts'
import { clientObjects } from './clients.ts'
import { placeForNewRecord, placeAfterReassign, type Placing } from './org/placing.ts'
import { conjuncts, lowersTheSame, welToSql, type SqlPart } from './welSql.ts'
import { memoForTypes } from './recMemo.ts'

// ---------- Row access (Bible Ch.9): what each role may see and change, as the org admin mapped it (access.ts) ----------

/** "Their own" records: assigned to them (the lookup to their team record) or added by them. */
type Own = { none?: false; field: string | null; value: string; by: string }
/** null: every record; none: no record; else their own. */
/** A key for another system limited to one value of one field (e.g. its branch): only those records. */
type Limit = { field: string; value: string }
/**
 * Someone who may see all records of a type, but whose role covers only part of the organisation (their zone,
 * branch, vertical; org/scope.ts): records placed within it, plus their own.
 */
type Within = { org: DataLimit; own: Own }
type BaseScope = null | { none: true } | Own | Within
type Scope = BaseScope | { limit: Limit; inner: BaseScope }
/** Where a record sits (rec.place_id, rec.vertical_id). */
type At = { place_id?: string | null; vertical_id?: string | null }

/** How a record of `object` belongs to the current person: a work item by its assignee, anything else by its first lookup to the team. */
function ownOf(snap: Snapshot, object: string): Own {
  const a = currentActor()
  const assigneeField = snap.objects[object]?.work?.assignee_field
  const f = fieldsOf(snap, object).find((x) => x.datatype === 'lookup' && x.lookup_object === TEAM_OBJECT && (!assigneeField || x.api_name === assigneeField))
    ?? fieldsOf(snap, object).find((x) => x.datatype === 'lookup' && x.lookup_object === TEAM_OBJECT)
  return { field: f && a.person_record_id ? f.api_name : null, value: a.person_record_id ?? '', by: a.id }
}

const scopeAt = (snap: Snapshot, object: string, level: Level): BaseScope => (level === 'all' ? null : level === 'none' ? { none: true } : ownOf(snap, object))
const clientTypes = new WeakMap<Snapshot, Set<string>>()
function isClient(snap: Snapshot, object: string): boolean {
  let t = clientTypes.get(snap)
  if (!t) clientTypes.set(snap, (t = new Set(clientObjects(snap).map((o) => o.api_name))))
  return t.has(object)
}

/** Whether the record is within what the person looks after: a customer of the city above them can be seen, not changed. */
function withinReach(snap: Snapshot, r: StoredRecord): boolean {
  const limit = recordAccess(r.object).see === 'all' ? myDataLimit() : null
  return !limit || recordWithin(limit, r.place_id, r.vertical_id) || inScope(ownOf(snap, r.object), r.data, r.created_by, r)
}
const outOfReach = (snap: Snapshot, r: StoredRecord) =>
  forbidden(`This ${(snap.objects[r.object]?.label ?? 'record').toLowerCase()} belongs to a place above yours, so you can see it but not change it.`, 'Ask the manager of that place, or your org admin.')

/** The records of `object` the current person may see. */
function scopeOf(snap: Snapshot, object: string): Scope {
  const see = recordAccess(object).see
  const limit = see === 'all' ? myDataLimit() : null
  const org = limit && isClient(snap, object) ? withPlacesAbove(limit) : limit
  const inner: BaseScope = org ? { org, own: ownOf(snap, object) } : scopeAt(snap, object, see)
  const lim = limitOf(snap, object)
  return lim ? { limit: lim, inner } : inner
}

/** The key's field limit, for the record types it covers that have that field. */
export function limitOf(snap: Snapshot, object: string): Limit | null {
  const l = currentActor().key_limit
  if (!l || !l.objects.includes(object) || !fieldsOf(snap, object).some((f) => f.api_name === l.field)) return null
  return { field: l.field, value: l.value }
}

const inScope = (scope: Scope, data: RecordData, createdBy: string | null, at: At): boolean => {
  if (scope && 'limit' in scope) return data[scope.limit.field] === scope.limit.value && inScope(scope.inner, data, createdBy, at)
  if (scope && 'org' in scope) return recordWithin(scope.org, at.place_id, at.vertical_id) || inScope(scope.own, data, createdBy, at)
  return !scope || (!scope.none && ((!!scope.field && data[scope.field] === scope.value) || createdBy === scope.by))
}

/** The same test in SQL, for lists and counts. */
function scopeSql(scope: Scope): [string, string[]] {
  if (!scope) return ['', []]
  if ('limit' in scope) {
    const [w, a] = scopeSql(scope.inner)
    return [`${w} AND json_extract(data, '$.${scope.limit.field}') = ?`, [...a, scope.limit.value]]
  }
  if ('org' in scope) {
    const [w, a] = recordWithinSql(scope.org)
    const [ow, oa] = scopeSql(scope.own)
    return [` AND ((1${w}) OR (1${ow}))`, [...a, ...oa]]
  }
  if (scope.none) return [' AND 0', []]
  return scope.field ? [` AND (json_extract(data, '$.${scope.field}') = ? OR created_by = ?)`, [scope.value, scope.by]] : [' AND created_by = ?', [scope.by]]
}

/** Who the rows of `object` are narrowed to for the current person, as text: a key for answers that are the same for everyone with the same view. */
export function scopeKey(object: string): string {
  const { snap } = latestSnapshot()
  const [where, args] = scopeSql(scopeOf(snap, object))
  return `${where}|${args.join(',')}`
}

const labelOf = (snap: Snapshot, object: string) => (snap.objects[object]?.plural_label ?? snap.objects[object]?.label ?? object).toLowerCase()

const forbidden = (message: string, remediation = 'Ask your branch manager or org admin to make this change.') => new PlatformError(403, 'FORBIDDEN', message, { remediation })

/** A record the current user may not see is reported as missing, so its existence is not disclosed. */
function visibleRow(snap: Snapshot, object: string, id: string, includeDeleted = false): StoredRecord {
  const r = getRow(object, id, includeDeleted)
  if (!inScope(scopeOf(snap, object), r.data, r.created_by, r)) throw new PlatformError(404, 'RECORD_NOT_FOUND', 'This record is not here any more, or it is outside the area you work in.')
  return r
}

const ACCESS_HELP = 'Ask your org admin to change your role (Admin → Users → Roles & access).'

export type StoredRecord = {
  id: string
  object: string
  data: RecordData
  system_version: number
  created_at: string
  created_by: string
  updated_at: string
  updated_by: string
  deleted_at: string | null
  /** Where in the organisation it sits (Admin → Organisation); null until the account sets up places. */
  place_id: string | null
  vertical_id: string | null
}

type Row = Omit<StoredRecord, 'data'> & { data: string }
const fromRow = (r: Row): StoredRecord => ({ ...r, data: JSON.parse(r.data) as RecordData })
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10) // IST

function objectOrThrow(snap: Snapshot, object: string) {
  const o = snap.objects[object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', `There is no object "${object}".`, { remediation: 'Check the api_name in the Studio, or GET /api/v1/metadata/snapshot.' })
  return o
}

function getRow(object: string, id: string, includeDeleted = false): StoredRecord {
  const r = platformDb().prepare(`SELECT * FROM rec WHERE tenant_id = ? AND object = ? AND id = ? ${includeDeleted ? '' : 'AND deleted_at IS NULL'}`).get(tenantId(), object, id) as Row | undefined
  if (!r) throw new PlatformError(404, 'RECORD_NOT_FOUND', 'This record is not here any more, or it is outside the area you work in.')
  return fromRow(r)
}

/** Server-only checks: lookups must point at live records of the right object; unique fields must be unique. */
function checkReferences(snap: Snapshot, object: string, data: RecordData, selfId: string | null, prior: RecordData | null = null) {
  const d = platformDb()
  const issues: { field: string; code: string; message: string }[] = []
  for (const f of fieldsOf(snap, object)) {
    const v = data[f.api_name]
    if (isBlank(v)) continue
    if (f.datatype === 'lookup') {
      const target = d.prepare('SELECT object, data, created_by, place_id, vertical_id FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), String(v)) as ({ object: string; data: string; created_by: string } & At) | undefined
      // Nobody may link to a record they cannot see themselves; a link they did not change only has to exist.
      const kept = prior !== null && prior[f.api_name] === v
      const visible = target && target.object === f.lookup_object && (kept || inScope(scopeOf(snap, target.object), JSON.parse(target.data) as RecordData, target.created_by, target))
      if (!visible) issues.push({ field: f.api_name, code: 'LOOKUP_NOT_FOUND', message: `${f.label}: that record does not exist.` })
    }
    if (f.datatype === 'photo' || f.datatype === 'signature') issues.push(...checkFiles(f, v))
    if (f.unique) {
      const dup = d
        .prepare(`SELECT id FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL AND json_extract(data, '$.${f.api_name}') = ? AND id <> ? LIMIT 1`)
        .get(tenantId(), object, typeof v === 'object' ? JSON.stringify(v) : (v as string | number), selfId ?? '') as { id: string } | undefined
      if (dup) issues.push({ field: f.api_name, code: 'DUPLICATE_VALUE', message: `${f.label} must be unique; ${dup.id} already has this value.` })
    }
  }
  return issues
}

/**
 * Fields filled from the linked record (a lookup's record): copied when the record is created, when the link is set
 * or changed, or when someone tries to type the field. A typed value never wins over the linked record's.
 */
function fillFromLinks(snap: Snapshot, object: string, input: RecordData, prior: RecordData | null): RecordData {
  const filled = fieldsOf(snap, object).filter((f) => f.fill_from)
  if (!filled.length) return input
  const out = { ...input }
  const cache = new Map<string, RecordData | null>()
  const linked = (id: string, target: string | undefined) => {
    if (!cache.has(id)) {
      const r = platformDb().prepare('SELECT object, data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), id) as { object: string; data: string } | undefined
      cache.set(id, r && r.object === target ? (JSON.parse(r.data) as RecordData) : null)
    }
    return cache.get(id)!
  }
  for (const f of filled) {
    const { lookup, field } = f.fill_from!
    if (prior && !(lookup in input) && !(f.api_name in input)) continue
    const link = lookup in input ? input[lookup] : prior?.[lookup]
    const lf = fieldOf(snap, object, lookup)
    if (isBlank(link) || typeof link !== 'string') {
      if (lookup in input || f.api_name in input) out[f.api_name] = null
      continue
    }
    const data = linked(link, lf?.lookup_object)
    // An unknown link is reported by the reference check; leave the value alone here.
    if (data) out[f.api_name] = data[field] ?? null
  }
  return out
}

function formFor(snap: Snapshot, object: string, formName?: string): FormDef | undefined {
  if (!formName) return undefined
  const f = (snap.forms[object] ?? []).find((x) => x.api_name === formName)
  if (!f) throw new PlatformError(422, 'FORM_NOT_FOUND', `${object} has no form "${formName}".`)
  return f
}

function changedFields(before: RecordData, after: RecordData): Record<string, [unknown, unknown]> {
  const out: Record<string, [unknown, unknown]> = {}
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)]))
    if (JSON.stringify(before[k] ?? null) !== JSON.stringify(after[k] ?? null)) out[k] = [before[k] ?? null, after[k] ?? null]
  return out
}

function history(object: string, id: string, version: number, action: string, changes: unknown) {
  platformDb()
    .prepare('INSERT INTO rec_history (tenant_id, object, record_id, version, action, changes, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tenantId(), object, id, version, action, changes ? JSON.stringify(changes) : null, currentActor().id, nowIso())
}

const invalid = (issues: { field?: string; code: string; message: string }[]) =>
  new PlatformError(422, 'VALIDATION_FAILED', issues.length === 1 ? issues[0].message : `${issues.length} fields need attention.`, {
    issues: issues.map((i) => ({ code: i.code, message: i.message, path: i.field })),
  })

// ---------- Workflow rules on plain edits (Bible Ch.11) ----------

const stateNeedsTransition = (label: string) =>
  new PlatformError(422, 'STATE_NEEDS_TRANSITION', `${label} changes only through the workflow's actions.`, {
    remediation: 'Use one of the actions shown on the record (for example "Submit for approval").',
    issues: [{ code: 'STATE_NEEDS_TRANSITION', message: `${label} changes only through the workflow's actions.` }],
  })

/** The waiting approval of a record, if any. */
export function pendingApprovalId(recordId: string): string | null {
  const r = platformDb().prepare("SELECT approval_id FROM wf_approval WHERE tenant_id = ? AND record_id = ? AND status = 'pending' LIMIT 1").get(tenantId(), recordId) as { approval_id: string } | undefined
  return r?.approval_id ?? null
}

const lockedForApproval = () =>
  new PlatformError(409, 'RECORD_LOCKED', 'This record is waiting for approval, so it cannot be changed now.', { remediation: 'Wait for the decision, or withdraw the request first.' })

type CreatedHook = (object: string, id: string, data: RecordData, actor: string) => void
const createdHooks: CreatedHook[] = []
/** Runs after a record is saved, before createRecord returns (auto-assign uses it). */
export const afterCreate = (fn: CreatedHook) => void createdHooks.push(fn)

export function createRecord(object: string, input: RecordData, formName?: string, actor = currentActor().id, placing: Placing = {}): StoredRecord {
  const { snap } = latestSnapshot()
  const o = objectOrThrow(snap, object)
  const acc = recordAccess(object)
  if (!acc.add) throw forbidden(`Your role cannot add ${labelOf(snap, object)}.`, ACCESS_HELP)
  const own = ownOf(snap, object)
  if (acc.see !== 'all' && own.field) {
    // Someone who sees only their own: their new records are theirs (assigned to them), and cannot name someone else.
    if (isBlank(input[own.field])) input = { ...input, [own.field]: own.value }
    else if (input[own.field] !== own.value) throw forbidden('You can only create records assigned to you.')
  }
  const lim = limitOf(snap, object)
  if (lim) {
    // A key limited to one branch (one value of a field): what it creates is in that branch.
    if (isBlank(input[lim.field])) input = { ...input, [lim.field]: lim.value }
    else if (input[lim.field] !== lim.value) throw forbidden(`This key can only create records with ${lim.field} = ${lim.value}.`)
  }
  const wf = workflowOf(snap, object)
  // New records start in the workflow's first state. Only the system (templates, imports) may seed other states.
  if (wf && !actor.startsWith('system')) {
    const given = input[wf.state_field]
    if (!isBlank(given) && given !== wf.initial_state) throw stateNeedsTransition(fieldOf(snap, object, wf.state_field)?.label ?? wf.state_field)
    input = { ...input, [wf.state_field]: wf.initial_state }
  }
  input = fillFromLinks(snap, object, input, null)
  const { data, issues } = validateRecord(snap, object, input, { prior: null, form: formFor(snap, object, formName), today: today(), filled: true })
  if (issues.length) throw invalid(issues)
  const refIssues = checkReferences(snap, object, data, null)
  if (refIssues.length) throw invalid(refIssues)
  implausible(snap, object, changedFields({}, data), data)
  const theirs = managersOnlyChanged(snap, object, changedFields({}, data)).filter((f) => JSON.stringify(data[f.api_name]) !== JSON.stringify(f.default))
  if (theirs.length) throw invalid(theirs.map((f) => ({ field: f.api_name, code: 'MANAGERS_ONLY', message: `Only a manager can set ${f.label.toLowerCase()}. Leave it empty.` })))
  const id = `${o.key_prefix}-${ulid()}`
  const at = nowIso()
  const where = placeForNewRecord(snap, object, data, actor, placing)
  tx(() => {
    platformDb()
      .prepare('INSERT INTO rec (tenant_id, object, id, data, system_version, created_at, created_by, updated_at, updated_by, place_id, vertical_id) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)')
      .run(tenantId(), object, id, JSON.stringify(data), at, actor, at, actor, where.place_id, where.vertical_id)
    history(object, id, 1, 'create', o.behaviors.trackable_history ? changedFields({}, data) : null)
  })
  // Sample data and template seeding (system:…) do not start automations.
  if (!actor.startsWith('system:')) emit({ kind: 'created', object, record_id: id, before: null, after: data })
  for (const fn of createdHooks) fn(object, id, data, actor)
  return getRow(object, id)
}

/** Partial update with optimistic concurrency: `expectedVersion` must match (If-Match), else 409 with the current record. */
export function updateRecord(object: string, id: string, input: RecordData, expectedVersion: number | null, formName?: string): StoredRecord {
  const { snap } = latestSnapshot()
  const wf = workflowOf(snap, object)
  if (wf && currentActor().role !== 'system') {
    const current = visibleRow(snap, object, id)
    if (pendingApprovalId(id)) throw lockedForApproval()
    const before = current.data[wf.state_field]
    if (wf.state_field in input && (input[wf.state_field] ?? null) !== (before ?? null)) {
      // An admin may put a record that fell outside the workflow (e.g. after the workflow changed) back into it.
      const outside = !isBlank(before) && !wf.states.some((s) => s.value === before)
      const intoWorkflow = wf.states.some((s) => s.value === input[wf.state_field])
      if (!(currentActor().role === 'org_admin' && outside && intoWorkflow)) throw stateNeedsTransition(fieldOf(snap, object, wf.state_field)?.label ?? wf.state_field)
    }
  }
  return writeUpdate(object, id, input, expectedVersion, { formName })
}

/**
 * The shared write path of edits and workflow transitions: scope, If-Match, validation, references, then a
 * compare-and-set on system_version. `also` runs inside the same transaction (approval rows, decisions).
 */
export function writeUpdate(
  object: string,
  id: string,
  input: RecordData,
  expectedVersion: number | null,
  opts: { formName?: string; action?: 'update' | 'transition'; note?: Record<string, unknown>; also?: (version: number) => void; force?: boolean; /** A photo or signature taken earlier, arriving now. */ evidence?: boolean } = {},
): StoredRecord {
  const { snap } = latestSnapshot()
  const o = objectOrThrow(snap, object)
  const current = visibleRow(snap, object, id)
  if (!withinReach(snap, current)) throw outOfReach(snap, current)
  const lim = limitOf(snap, object)
  if (lim && lim.field in input && input[lim.field] !== lim.value) throw forbidden(`This key cannot move records out of ${lim.field} = ${lim.value}.`)
  // Workflow actions are governed by the workflow's own roles; plain edits by the role's access.
  if (opts.action !== 'transition') {
    const acc = recordAccess(object)
    if (acc.edit === 'none') throw forbidden(`Your role cannot change ${labelOf(snap, object)}.`, ACCESS_HELP)
    const own = ownOf(snap, object)
    if (acc.edit === 'own') {
      if (!inScope(own, current.data, current.created_by, current)) throw forbidden(`Your role can change only your own ${labelOf(snap, object)}.`, ACCESS_HELP)
      if (own.field && own.field in input && input[own.field] !== own.value) throw forbidden('You cannot reassign a record to someone else.')
    }
  }
  if (expectedVersion !== null && expectedVersion !== current.system_version)
    throw Object.assign(new PlatformError(409, 'STALE_RECORD', 'Someone else changed this record after you opened it.', { remediation: 'Review their changes, then save again.' }), { current })
  input = fillFromLinks(snap, object, input, current.data)
  const { data, issues } = validateRecord(snap, object, input, { prior: current.data, form: formFor(snap, object, opts.formName), today: today(), partial: true, filled: true })
  if (issues.length) throw invalid(issues)
  const refIssues = checkReferences(snap, object, data, id, current.data)
  if (refIssues.length) throw invalid(refIssues)
  const changes = changedFields(current.data, data)
  implausible(snap, object, changes, data)
  if (opts.action !== 'transition' && !opts.evidence) {
    const locked = settledFields(snap, object, current)
    const touched = Object.keys(changes).filter((k) => locked.fields.has(k))
    if (touched.length)
      throw invalid(touched.map((k) => ({ field: k, code: 'SETTLED', message: `${fieldOf(snap, object, k)?.label ?? k} cannot change now: the ${o.label.toLowerCase()} is ${locked.state}.` })))
    // A manager may correct a cash record, and says why in its notes.
    const manager = ['branch_manager', 'head_office', 'hr'].includes(currentActor().role)
    if (manager && isCashRecord(current.data) && CASH_FIELDS.some((k) => k in changes) && fieldOf(snap, object, 'mw__notes') && !('mw__notes' in changes))
      throw invalid([{ field: 'mw__notes', code: 'REASON_NEEDED', message: 'This is a cash record: write why you are correcting it in Notes.' }])
    const theirs = managersOnlyChanged(snap, object, changes)
    if (theirs.length) throw invalid(theirs.map((f) => ({ field: f.api_name, code: 'MANAGERS_ONLY', message: `Only a manager can change ${f.label.toLowerCase()}.` })))
  }
  if (!Object.keys(changes).length && !opts.force) return current
  const version = current.system_version + 1
  tx(() => {
    const r = platformDb()
      .prepare('UPDATE rec SET data = ?, system_version = ?, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND id = ? AND system_version = ?')
      .run(JSON.stringify(data), version, nowIso(), currentActor().id, tenantId(), id, current.system_version)
    if (!r.changes) throw new PlatformError(409, 'STALE_RECORD', 'Someone else changed this record while you were saving.', { remediation: 'Reload and save again.' })
    const logged = o.behaviors.trackable_history || opts.action === 'transition' ? { ...changes, ...(opts.note ? { _workflow: opts.note } : {}) } : null
    history(object, id, version, opts.action ?? 'update', logged)
    placeAfterReassign(snap, object, id, current.data, data)
    opts.also?.(version)
  })
  emit({ kind: 'updated', object, record_id: id, before: current.data, after: data })
  return getRow(object, id)
}

/**
 * Attach a photo or signature to a saved record: evidence taken while the device had no connection, sent when it
 * comes back (the record was saved without it). Only the person who took it can attach it; a photo field keeps its
 * other photos and its "at most" limit. It is a normal edit (history, automations), but not held by a pending
 * approval: the evidence was taken before the record was sent.
 */
export function attachFile(object: string, id: string, field: string, fileId: string): StoredRecord {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const f = fieldOf(snap, object, field)
  if (!f || (f.datatype !== 'photo' && f.datatype !== 'signature')) throw new PlatformError(422, 'NOT_A_FILE_FIELD', `${field} is not a photo or signature field of ${object}.`)
  const current = visibleRow(snap, object, id)
  const info = fileInfo(fileId)
  if (info.uploaded_by !== currentActor().id) throw forbidden('Only the person who took a photo can attach it.')
  if (info.kind !== f.datatype) throw new PlatformError(422, 'WRONG_FILE_KIND', `${f.label} takes a ${f.datatype}, not a ${info.kind}.`)
  const before = current.data[field]
  if (f.datatype === 'photo') {
    const list = Array.isArray(before) ? (before as string[]) : []
    if (list.includes(fileId)) return current
    return writeUpdate(object, id, { [field]: [...list, fileId] }, null, { evidence: true })
  }
  if (before === fileId) return current
  return writeUpdate(object, id, { [field]: fileId }, null, { evidence: isBlank(before) })
}

/** Read a record the current user may see (workflow engine). */
export function readVisible(object: string, id: string): StoredRecord {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  return visibleRow(snap, object, id)
}

/** Whether the current user may see this record (approval inbox). */
export function canSee(object: string, data: RecordData, createdBy: string | null = null, at: At = {}): boolean {
  const { snap } = latestSnapshot()
  return inScope(scopeOf(snap, object), data, createdBy, at)
}

/** Whether the record is within what the current user looks after (some they see belong to the place above theirs). */
export const canTouch = (r: StoredRecord) => withinReach(latestSnapshot().snap, r)

/** Whether the current user's role may change this record (the same test a plain edit makes). */
export function canEdit(r: StoredRecord): boolean {
  const { snap } = latestSnapshot()
  const acc = recordAccess(r.object)
  if (acc.edit === 'none' || !withinReach(snap, r)) return false
  return acc.edit === 'all' || inScope(ownOf(snap, r.object), r.data, r.created_by, r)
}

export const todayIst = today

/** Removing and restoring: all, none, or (their own) only records they added themselves. */
function checkOwnRecord(r: StoredRecord) {
  const { snap } = latestSnapshot()
  if (!withinReach(snap, r)) throw outOfReach(snap, r)
  const level = recordAccess(r.object).remove
  if (level === 'none') throw forbidden(`Your role cannot remove ${labelOf(snap, r.object)}.`, ACCESS_HELP)
  if (level === 'own' && r.created_by !== currentActor().id) throw forbidden('You can only delete records you created.')
}

/** Limits that no form rule says: a task is not due years ago, and cash taken has to be possible. */
function implausible(snap: Snapshot, object: string, changes: Record<string, unknown>, data: RecordData) {
  const role = currentActor().role
  if (role === 'system' || currentActor().id.startsWith('key:')) return
  const due = snap.objects[object]?.work?.due_field
  if (due && due in changes && typeof data[due] === 'string') {
    const yearAgo = `${Number(today().slice(0, 4)) - 1}${today().slice(4)}`
    if ((data[due] as string) < yearAgo) throw invalid([{ field: due, code: 'OUT_OF_RANGE', message: 'That date is more than a year ago. Check the year.' }])
  }
  if (object !== 'mw__collection_visit' || !('mw__amount' in changes || 'mw__mode' in changes || 'mw__borrower' in changes)) return
  const amount = Number(data.mw__amount)
  if (!(amount > 0)) return
  const refuse = (message: string) => { throw invalid([{ field: 'mw__amount', code: 'OUT_OF_RANGE', message }]) }
  if (data.mw__mode === 'Cash' && amount >= 200_000) refuse('Cash of ₹2,00,000 or more cannot be taken in one payment. Use another payment mode.')
  if (role !== 'field_officer') return
  const b = platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), String(data.mw__borrower)) as { data: string } | undefined
  const owed = b && (JSON.parse(b.data) as RecordData).mw__outstanding
  if (typeof owed === 'number' && amount > owed) refuse(`This is more than the ₹${owed.toLocaleString('en-IN')} the customer owes. Ask your manager to record it.`)
}

/** Someone who signs in as this person would be left with no record of their own. */
function signsInAs(object: string, id: string): string | null {
  if (object !== PERSON_OBJECT) return null
  const u = platformDb().prepare('SELECT display_name FROM app_user WHERE tenant_id = ? AND person_record_id = ? AND active = 1').get(tenantId(), id) as { display_name: string } | undefined
  return u?.display_name ?? null
}

/** A customer who owes money, or has paid some, is not removed by a field officer. */
function keptForMoney(object: string, r: StoredRecord): boolean {
  if (object !== 'mw__borrower' || currentActor().role !== 'field_officer') return false
  if (['mw__loan_amount', 'mw__outstanding', 'mw__overdue'].some((k) => Number(r.data[k]) > 0)) return true
  return !!platformDb()
    .prepare("SELECT 1 FROM rec WHERE tenant_id = ? AND object = 'mw__collection_visit' AND deleted_at IS NULL AND json_extract(data, '$.mw__borrower') = ? AND json_extract(data, '$.mw__amount') > 0 LIMIT 1")
    .get(tenantId(), r.id)
}

export function deleteRecord(object: string, id: string) {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const current = visibleRow(snap, object, id)
  checkOwnRecord(current)
  const user = signsInAs(object, id)
  if (user) throw new PlatformError(409, 'RECORD_IN_USE', `${user} signs in with this record. Switch off their sign-in first (Users), then delete it.`)
  if (keptForMoney(object, current)) throw new PlatformError(409, 'RECORD_SETTLED', 'This customer has a loan or has paid money, so they stay on record.', { remediation: 'Ask your manager if they were added by mistake.' })
  if (pendingApprovalId(id)) throw lockedForApproval()
  const settled = settledFields(snap, object, current)
  if (settled.fields.size) throw new PlatformError(409, 'RECORD_SETTLED', `This ${snap.objects[object].label.toLowerCase()} is ${settled.state}, so it stays on record.`, { remediation: 'Ask your manager or org admin if it was a mistake.' })
  // Records that look this one up keep their link; it shows as deleted until restored (no silent cascades).
  tx(() => {
    platformDb().prepare('UPDATE rec SET deleted_at = ?, system_version = system_version + 1, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND id = ?').run(nowIso(), nowIso(), currentActor().id, tenantId(), id)
    history(object, id, current.system_version + 1, 'delete', null)
  })
  emit({ kind: 'deleted', object, record_id: id, before: current.data, after: null })
}

export function restoreRecord(object: string, id: string): StoredRecord {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const current = visibleRow(snap, object, id, true)
  checkOwnRecord(current)
  if (!current.deleted_at) return current
  tx(() => {
    platformDb().prepare('UPDATE rec SET deleted_at = NULL, system_version = system_version + 1, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND id = ?').run(nowIso(), currentActor().id, tenantId(), id)
    history(object, id, current.system_version + 1, 'restore', null)
  })
  return getRow(object, id)
}

function canRemove(snap: Snapshot, r: StoredRecord): boolean {
  const level = recordAccess(r.object).remove
  return withinReach(snap, r) && (level === 'all' || (level === 'own' && r.created_by === currentActor().id))
}

/** The ids on these records' links that the person may not open. */
function closedLinks(snap: Snapshot, object: string, ...records: StoredRecord[]): string[] {
  const lookups = fieldsOf(snap, object).filter((f) => f.datatype === 'lookup')
  const ids = new Set(records.flatMap((r) => lookups.map((f) => r.data[f.api_name])).filter((id): id is string => typeof id === 'string' && !!id))
  const read = platformDb().prepare('SELECT object, data, created_by, place_id, vertical_id FROM rec WHERE tenant_id = ? AND id = ?')
  const scopes = new Map<string, Scope>()
  return [...ids].filter((id) => {
    const t = read.get(tenantId(), id) as ({ object: string; data: string; created_by: string } & At) | undefined
    if (!t || !snap.objects[t.object]) return true
    let scope = scopes.get(t.object)
    if (!scope) scopes.set(t.object, (scope = scopeOf(snap, t.object)))
    return !inScope(scope, JSON.parse(t.data) as RecordData, t.created_by, t)
  })
}

export function getRecord(object: string, id: string) {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const r = visibleRow(snap, object, id, true)
  const settled = settledFields(snap, object, r)
  const mine = currentActor().role === 'field_officer' ? fieldsOf(snap, object).filter((f) => f.managers_only).map((f) => f.api_name) : []
  return {
    record: r,
    names: lookupNames(snap, object, [r]),
    /** Linked records this person cannot open: shown by name, without a link. */
    closed_links: closedLinks(snap, object, r),
    can_edit: canEdit(r),
    can_remove: canRemove(snap, r) && !settled.fields.size && !keptForMoney(object, r) && !signsInAs(object, r.id),
    /** Fields that cannot change now, and the state that settled them. */
    locked_fields: [...new Set([...settled.fields, ...mine])],
    settled: settled.fields.size ? settled.state : null,
  }
}

export function recordHistory(object: string, id: string) {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  visibleRow(snap, object, id, true)
  return platformDb()
    .prepare(
      `SELECT h.version, h.action, h.changes, h.actor, h.at, u.display_name AS actor_name
       FROM rec_history h LEFT JOIN app_user u ON u.user_id = h.actor
       WHERE h.tenant_id = ? AND h.record_id = ? ORDER BY h.history_id DESC LIMIT 200`,
    )
    .all(tenantId(), id)
    .map((r) => {
      const row = r as { actor: string; actor_name: string | null; changes: string | null }
      // Changes made by an automation are shown under its name.
      const auto = row.actor.startsWith('automation:') ? Object.values(snap.automations ?? {}).flat().find((a) => `automation:${a.object}.${a.api_name}` === row.actor) : undefined
      return { ...(r as Record<string, unknown>), actor_name: row.actor_name ?? (auto ? `Automation: ${auto.label}` : row.actor.startsWith('automation:') ? 'Automation' : row.actor.startsWith('key:') ? `Key: ${keyName(row.actor.slice(4)) ?? 'revoked'}` : null), changes: row.changes ? JSON.parse(row.changes) : null }
    })
}

/** Display names of records by id, across objects (notifications, reports). */
export function recordNames(ids: string[]): Record<string, string> {
  const { snap } = latestSnapshot()
  const list = [...new Set(ids)]
  const out: Record<string, string> = {}
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500)
    const rows = platformDb().prepare(`SELECT id, object, data FROM rec WHERE tenant_id = ? AND id IN (${chunk.map(() => '?').join(',')})`).all(tenantId(), ...chunk) as { id: string; object: string; data: string }[]
    for (const r of rows) out[r.id] = recordName(snap, r.object, { id: r.id, data: JSON.parse(r.data) })
  }
  return out
}

/** Every live record of an object that the current user may see (reports run through this, Bible §21.2). */
export function visibleRows(object: string, limit?: number): StoredRecord[] {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const args: string[] = [tenantId(), object]
  let sql = 'SELECT * FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL'
  const [scopeWhere, scopeArgs] = scopeSql(scopeOf(snap, object))
  sql += scopeWhere
  args.push(...scopeArgs)
  return (platformDb().prepare(sql + (limit ? ` LIMIT ${Math.floor(limit)}` : '')).all(...args) as Row[]).map(fromRow)
}

/** Display names for every lookup value on these records, so lists render links without extra calls. */
export function lookupNames(snap: Snapshot, object: string, rows: StoredRecord[]): Record<string, string> {
  const ids = new Set<string>()
  for (const f of fieldsOf(snap, object)) if (f.datatype === 'lookup') for (const r of rows) if (typeof r.data[f.api_name] === 'string') ids.add(r.data[f.api_name] as string)
  return namesOfIds(snap, ids)
}

/** The display name of each record id (a record that was deleted says so). */
export function namesOfIds(snap: Snapshot, ids: Iterable<string>): Record<string, string> {
  const list = [...new Set(ids)]
  if (!list.length) return {}
  const out: Record<string, string> = {}
  for (let i = 0; i < list.length; i += 500) {
    const chunk = list.slice(i, i + 500)
    const rows2 = platformDb().prepare(`SELECT id, object, data, deleted_at FROM rec WHERE tenant_id = ? AND id IN (${chunk.map(() => '?').join(',')})`).all(tenantId(), ...chunk) as {
      id: string
      object: string
      data: string
      deleted_at: string | null
    }[]
    for (const r of rows2) out[r.id] = recordName(snap, r.object, { id: r.id, data: JSON.parse(r.data) }) + (r.deleted_at ? ' (deleted)' : '')
  }
  return out
}

export type ListQuery = {
  view?: string
  q?: string
  filter?: string
  where?: string
  near?: string
  radius_m?: string
  sort?: string
  limit?: string
  cursor?: string
  deleted?: string
}

/**
 * List records. `where=field:value` is an exact match evaluated in SQL (indexed when the field is hot, unique or a lookup);
 * `filter` (WEL), `q` (text) and `near` (lat,lng with radius_m) refine in memory; demo-scale volumes only.
 */
const indexedFields = new Set<string>()
/**
 * Equality lookups on one field (assigned to, customer, branch) are the hot path: My work, Team,
 * pay and the leaderboard all filter by the person a record is assigned to. Each field that is
 * looked up gets an expression index the first time, so SQLite seeks instead of scanning every record.
 */
function ensureFieldIndex(field: string) {
  if (indexedFields.has(field)) return
  // api_names are identifiers (letters, digits, underscore); anything else is never put into DDL.
  if (!/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(field)) return
  platformDb().exec(`CREATE INDEX IF NOT EXISTS rec_f_${field} ON rec (tenant_id, object, json_extract(data, '$.${field}')) WHERE deleted_at IS NULL`)
  indexedFields.add(field)
}

/**
 * "Near me" on one location field: latitude and longitude kept in an index, so the square around the circle is a seek
 * instead of opening every document of the type. Returns the name of the index.
 */
function ensurePlaceIndex(field: string): string {
  const name = `rec_g_${field}`
  if (!indexedFields.has(name)) {
    platformDb().exec(`CREATE INDEX IF NOT EXISTS ${name} ON rec (tenant_id, object, json_extract(data, '$.${field}.lat'), json_extract(data, '$.${field}.lng')) WHERE deleted_at IS NULL`)
    indexedFields.add(name)
  }
  return name
}

/**
 * Every record of an object that matches the query (scope, where, filters, search, near, sort), with no page limit.
 * For the server's own calculations (pay, team work, assignment): they must never work on a truncated list.
 * listRecords pages the same result for the API.
 */
type Selection = { snap: Snapshot; fields: FieldDef[]; fieldSet: Set<string>; view: ListViewDef | undefined; sql: string; args: (string | number)[] }

/** The part of a list query the database answers: this person's rows of the type, narrowed by `where`. */
function prepareSelect(object: string, query: ListQuery): Selection {
  const { snap } = latestSnapshot()
  objectOrThrow(snap, object)
  const fields = fieldsOf(snap, object)
  const fieldSet = new Set([...fields.map((f) => f.api_name), 'id', 'created_at', 'updated_at'])
  const view = query.view ? (snap.list_views[object] ?? []).find((v) => v.api_name === query.view) : undefined
  if (query.view && !view) throw new PlatformError(404, 'VIEW_NOT_FOUND', `${object} has no list view "${query.view}".`)

  const args: (string | number)[] = [tenantId(), object]
  let sql = `SELECT * FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS ${query.deleted === 'true' ? 'NOT NULL' : 'NULL'}`
  const [scopeWhere, scopeArgs] = scopeSql(scopeOf(snap, object))
  sql += scopeWhere
  args.push(...scopeArgs)
  if (query.where) {
    const [field, ...rest] = query.where.split(':')
    const f = fields.find((x) => x.api_name === field)
    if (!f) throw new PlatformError(400, 'UNKNOWN_FIELD', `where: there is no field "${field}".`)
    const raw = rest.join(':')
    if (query.deleted !== 'true') ensureFieldIndex(field)
    sql += ` AND json_extract(data, '$.${field}') = ?`
    // json_extract returns numbers for numbers and 1/0 for true/false; compare like with like.
    args.push(['number', 'currency', 'percent'].includes(f.datatype) ? Number(raw) : f.datatype === 'checkbox' ? (raw === 'true' ? 1 : 0) : raw)
  }
  return { snap, fields, fieldSet, view, sql, args }
}

/** Newest change first. (Not tie-broken by id: that makes a deep page cost a second at 40,000 rows; ties keep the index order.) */
const NEWEST_FIRST = ' ORDER BY updated_at DESC'

// ---------- Reading only what a query needs ----------
//
// A list of a big record type used to read and parse every document of the type to show one page of it. The database now
// does what it can exactly (the search, the ordering of numbers and dates, the page), and for the rest it reads only the
// few fields the query looks at, from every record, and loads whole records for the page that is shown.

/** A field name that is safe to put into SQL (api names are identifiers). */
const SAFE_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,62}$/
const SYSTEM_COLUMNS = new Set(['id', 'created_at', 'updated_at', 'created_by', 'updated_by'])

/** A record read with only some of its fields: the rest of its document is never parsed. */
export type SlimRecord = Pick<StoredRecord, 'id' | 'created_at' | 'created_by' | 'updated_at' | 'place_id' | 'vertical_id'> & { data: RecordData }

/**
 * The rows of a record query (`select` is the "SELECT * FROM rec WHERE …" that prepareSelect builds), reading only `fields`
 * of each document, in one call to SQLite. A field that is not asked for is simply absent from `data`; one that is asked for
 * has exactly the value it has in the whole document. The rows come one at a time, so a big type is never held in memory as
 * raw text and as records at once; the caller keeps only what it needs. Nothing may be written while it runs.
 */
function* slimEach(select: string, args: (string | number)[], fields: Iterable<string>, order = NEWEST_FIRST): Generator<SlimRecord> {
  const names = [...new Set(fields)].filter((f) => SAFE_FIELD.test(f) && !SYSTEM_COLUMNS.has(f))
  const columns = `id, created_at, created_by, updated_at, place_id, vertical_id${names.length ? `, json_array(${names.map((f) => `data -> '$.${f}'`).join(', ')}) AS j` : ''}`
  const read = platformDb().prepare(select.replace('SELECT * FROM rec', `SELECT ${columns} FROM rec`) + order)
  // One object per row: a rest/spread copy of every row cost as much as reading it at 30,000 rows.
  for (const r of read.iterate(...args) as Iterable<Omit<SlimRecord, 'data'> & { j?: string }>) {
    const data: RecordData = {}
    if (r.j) {
      const v = JSON.parse(r.j) as unknown[]
      for (let k = 0; k < names.length; k++) if (v[k] !== null) data[names[k]] = v[k]
    }
    yield { id: r.id, created_at: r.created_at, created_by: r.created_by, updated_at: r.updated_at, place_id: r.place_id, vertical_id: r.vertical_id, data }
  }
}

const slimRows = (...a: Parameters<typeof slimEach>): SlimRecord[] => [...slimEach(...a)]

/**
 * Records looked up by id go in as one JSON list that drives a join, so SQLite goes straight to each record by its primary key
 * (tenant, id). Written as `WHERE tenant_id = ? AND object = ? AND id IN (…)` it chooses the index on (tenant, object) instead and
 * tests every record of the type: 46 ms for the 100 records of one page at 30,000 records (0.6 ms this way), and 600 ms to count
 * 5,000 ids. `j.vid` is the only column the list adds, so the caller's own conditions read the same as on a plain `FROM rec`.
 */
const BY_ID = 'FROM (SELECT value AS vid FROM json_each(?)) AS j CROSS JOIN rec ON rec.tenant_id = ? AND rec.id = j.vid'
const BY_ID_CHUNK = 20_000

/** Whole records by id, in the order given. */
function loadByIds(object: string, ids: string[]): StoredRecord[] {
  if (!ids.length) return []
  const byId = new Map<string, StoredRecord>()
  const read = platformDb().prepare(`SELECT rec.* ${BY_ID} WHERE rec.object = ?`)
  for (let i = 0; i < ids.length; i += BY_ID_CHUNK) for (const r of read.all(JSON.stringify(ids.slice(i, i + BY_ID_CHUNK)), tenantId(), object) as Row[]) byId.set(r.id, fromRow(r))
  return ids.flatMap((id) => (byId.has(id) ? [byId.get(id)!] : []))
}

/**
 * For the server's own calculations on a big type: every record of `object` this person may see (newest change first),
 * reading only `fields` of each document, never a first page. `and` narrows it with more SQL ("AND …", built by the caller
 * from field names it has checked, with its values as parameters).
 */
export function readSlim(object: string, fields: string[], query: Pick<ListQuery, 'where' | 'deleted'> = {}, and: [string, (string | number)[]] = ['', []], opts: { order?: string; limit?: number } = {}): SlimRecord[] {
  const prep = prepareSelect(object, query)
  return slimRows(prep.sql + and[0], [...prep.args, ...and[1]], fields, `${opts.order ?? NEWEST_FIRST}${opts.limit ? ` LIMIT ${Math.floor(opts.limit)}` : ''}`)
}

/** readSlim one record at a time, for counting over a big type without keeping its records. */
export function eachSlim(object: string, fields: string[], query: Pick<ListQuery, 'where' | 'deleted'> = {}, and: [string, (string | number)[]] = ['', []]): Iterable<SlimRecord> {
  const prep = prepareSelect(object, query)
  return slimEach(prep.sql + and[0], [...prep.args, ...and[1]], fields)
}

/** Whole records of a type this person may see, newest change first, narrowed by more SQL (see readSlim). */
export function readWhole(object: string, query: Pick<ListQuery, 'where' | 'deleted'> = {}, and: [string, (string | number)[]] = ['', []]): StoredRecord[] {
  const prep = prepareSelect(object, query)
  return (platformDb().prepare(prep.sql + and[0] + NEWEST_FIRST).all(...prep.args, ...and[1]) as Row[]).map(fromRow)
}

/** Whole records by id, in the order given (ones that no longer exist are left out). */
export const readByIds = loadByIds

/**
 * Counts over the records this person may see, in one pass: how many in all, and how many meet each condition (SQL over
 * the record's columns and its json_extract(data, …) fields, built by the caller from field names it has checked).
 */
export function visibleTally<K extends string>(object: string, conditions: Record<K, string>): Record<K | 'total', number> {
  const prep = prepareSelect(object, {})
  const keys = Object.keys(conditions) as K[]
  const cols = keys.map((k, i) => `COALESCE(SUM(CASE WHEN ${conditions[k]} THEN 1 ELSE 0 END), 0) AS c${i}`)
  const row = platformDb().prepare(prep.sql.replace('SELECT * FROM rec', `SELECT COUNT(*) AS total${cols.length ? `, ${cols.join(', ')}` : ''} FROM rec`)).get(...prep.args) as Record<string, number>
  const out = { total: row.total } as Record<K | 'total', number>
  keys.forEach((k, i) => (out[k] = row[`c${i}`]))
  return out
}

/** How many of these ids are live records of the type that this person may see. */
export function countVisibleIn(object: string, ids: string[]): number {
  const unique = [...new Set(ids)]
  if (!unique.length) return 0
  const prep = prepareSelect(object, {})
  const where = prep.sql.replace('SELECT * FROM rec WHERE ', '')
  let n = 0
  for (let i = 0; i < unique.length; i += BY_ID_CHUNK) n += (platformDb().prepare(`SELECT COUNT(*) AS n ${BY_ID} WHERE ${where}`).get(JSON.stringify(unique.slice(i, i + BY_ID_CHUNK)), tenantId(), ...prep.args) as { n: number }).n
  return n
}

/** The distinct values of one field over the records this person may see (the people who look after customers, say). */
export function visibleDistinct(object: string, field: string): string[] {
  if (!SAFE_FIELD.test(field)) return []
  const prep = prepareSelect(object, {})
  const x = `json_extract(data, '$.${field}')`
  return (platformDb().prepare(prep.sql.replace('SELECT * FROM rec', `SELECT DISTINCT ${x} AS v FROM rec`) + ` AND json_type(data, '$.${field}') = 'text' AND ${x} <> ''`).all(...prep.args) as { v: string }[]).map((r) => r.v)
}

/** The same for the records whose `field` holds one of `values` (the work at these customers), through that field's index. */
export function readSlimIn(object: string, field: string, values: string[], fields: string[]): SlimRecord[] {
  if (!SAFE_FIELD.test(field)) throw new PlatformError(400, 'UNKNOWN_FIELD', `There is no field "${field}".`)
  ensureFieldIndex(field)
  const prep = prepareSelect(object, {})
  const out: SlimRecord[] = []
  for (let i = 0; i < values.length; i += 500) {
    const chunk = values.slice(i, i + 500)
    out.push(...slimRows(`${prep.sql} AND json_extract(data, '$.${field}') IN (${chunk.map(() => '?').join(',')})`, [...prep.args, ...chunk], fields))
  }
  return out
}

/** How many live records of a type this person may see, counted by the database (no record is read). */
export function countVisible(object: string, query: Pick<ListQuery, 'where'> = {}): number {
  const prep = prepareSelect(object, query)
  return (platformDb().prepare(prep.sql.replace('SELECT * FROM rec', 'SELECT COUNT(*) AS n FROM rec')).get(...prep.args) as { n: number }).n
}

// ---------- Search and sort, in SQL where it means exactly the same ----------

/** The field types a search looks in. */
const SEARCH_TYPES = ['text', 'long_text', 'phone', 'email', 'picklist']

/** The search as SQL, with the meaning of the in-memory test (the id, or any text field, contains it in any case); null when only JavaScript's case folding will do. */
function searchSql(fields: FieldDef[], needle: string): [string, string[]] | null {
  if (!lowersTheSame(needle)) return null
  const names = fields.filter((f) => SEARCH_TYPES.includes(f.datatype) && SAFE_FIELD.test(f.api_name)).map((f) => f.api_name)
  const parts = ['instr(lower(id), ?) > 0', ...names.map((n) => `instr(lower(COALESCE(CAST(json_extract(data, '$.${n}') AS TEXT), '')), ?) > 0`)]
  return [` AND (${parts.join(' OR ')})`, parts.map(() => needle)]
}

/** The datatypes whose values the database orders exactly as sortedBy does: numbers, and dates written year-month-day. */
const SQL_SORTABLE = new Set(['number', 'currency', 'percent', 'date', 'datetime'])

/** ORDER BY for a sort the database can do exactly (blanks last going up, first going down, as sortedBy puts them); null when it cannot. */
function sortSql(spec: string, fields: FieldDef[]): string | null {
  const [field, dir] = spec.split(':')
  const way = dir === 'desc' ? 'DESC' : 'ASC'
  const ties = ', updated_at DESC, rowid DESC'
  if (field === 'id' || field === 'created_at' || field === 'updated_at') return ` ORDER BY ${field} ${way}${ties}`
  const f = fields.find((x) => x.api_name === field)
  if (!f || !SQL_SORTABLE.has(f.datatype) || !SAFE_FIELD.test(field)) return null
  const x = `json_extract(data, '$.${field}')`
  return ` ORDER BY (${x} IS NULL OR ${x} = '') ${way}, ${x} ${way}${ties}`
}

type Compiled = Extract<ReturnType<typeof compileWel>, { ok: true }>
/** A formula, and the part of it the database can test (all of it when `exact`; otherwise only a first cut, the formula still decides). */
type PlannedFilter = { src: string; c: Compiled; sql: SqlPart[]; exact: boolean }
type Plan = {
  prep: Selection
  /** The whole query up to its ORDER BY: this person's rows, `where`, the search and the formulas the database can do. */
  where: string
  args: (string | number)[]
  /** The view's formula and the request's, compiled. */
  filters: PlannedFilter[]
  needle: string | null
  /** The search as SQL, when the database can do it. */
  inSql: [string, string[]] | null
  near: { lat: number; lng: number; radius: number; geo: FieldDef } | null
  /** Ignored when `near` is asked for: nearest first wins. */
  sortSpec: string | undefined
  /** The ordering the database can do exactly. */
  orderSql: string | null
}

/** Check the query and decide who does what. Errors are the ones a bad query always gave. */
function planQuery(object: string, query: ListQuery): Plan {
  const prep = prepareSelect(object, query)
  const { fields, fieldSet, view } = prep
  const fieldMap = new Map(fields.map((f) => [f.api_name, f]))
  const filters = [view?.filter, query.filter]
    .filter((x): x is string => !!x)
    .map((src): PlannedFilter => {
      const c = compileWel(src, fieldSet)
      if (!c.ok) throw new PlatformError(400, c.error.code, `filter: ${c.error.message}`, { remediation: 'Check the WEL expression.' })
      // Each AND-ed part the database can test is tried there; if every part can be, the formula is never run record by record.
      const parts = conjuncts(c.node).map((n) => welToSql(n, fieldMap))
      return { src, c, sql: parts.filter((p): p is SqlPart => !!p), exact: parts.every(Boolean) }
    })
  const needle = query.q?.trim() ? query.q.trim().toLowerCase() : null
  let near: Plan['near'] = null
  if (query.near) {
    // "lat,lng", both written: "," or "12.9," is not the point (0, 0).
    const parts = query.near.split(',')
    const [lat, lng] = parts.map((p) => (p.trim() === '' ? NaN : Number(p)))
    const radius = Number(query.radius_m ?? 5000)
    const geo = fields.find((f) => f.datatype === 'geo_point')
    if (!geo || parts.length !== 2 || !Number.isFinite(lat) || !Number.isFinite(lng) || !Number.isFinite(radius)) throw new PlatformError(400, 'BAD_NEAR', 'near needs lat,lng on a location-aware object.')
    near = { lat, lng, radius, geo }
  }
  const asked = query.sort ?? (view?.sort ? `${view.sort.field}:${view.sort.dir}` : undefined)
  const sortSpec = near ? undefined : asked
  if (sortSpec) {
    const field = sortSpec.split(':')[0]
    if (!fields.some((x) => x.api_name === field) && !['created_at', 'updated_at', 'id'].includes(field)) throw new PlatformError(400, 'UNKNOWN_FIELD', `sort: there is no field "${field}".`)
  }
  const inSql = needle ? searchSql(fields, needle) : null
  // Asking for what is near: the database first drops what is outside the square around the circle (never anything inside it);
  // distances are then measured on the few that are left. Not near a pole or the date line, where a square is not a fair cut.
  let box: SqlPart | null = null
  let placeIndex: string | null = null
  if (near && SAFE_FIELD.test(near.geo.api_name)) {
    const dLat = near.radius / 110_000
    const dLng = near.radius / (110_000 * Math.max(0.01, Math.cos((near.lat * Math.PI) / 180)))
    if (Math.abs(near.lat) + dLat < 85 && Math.abs(near.lng) + dLng < 175) {
      const g = near.geo.api_name
      if (query.deleted !== 'true') placeIndex = ensurePlaceIndex(g)
      box = { sql: `json_extract(data, '$.${g}.lat') BETWEEN ? AND ? AND json_extract(data, '$.${g}.lng') BETWEEN ? AND ?`, args: [near.lat - dLat, near.lat + dLat, near.lng - dLng, near.lng + dLng] }
    }
  }
  const sqlParts = [...filters.flatMap((f) => f.sql), ...(box ? [box] : [])]
  // Without statistics SQLite prefers the index on (tenant, object, deleted, updated) and reads every record: it is told which one.
  const base = placeIndex ? prep.sql.replace('FROM rec WHERE', `FROM rec INDEXED BY ${placeIndex} WHERE`) : prep.sql
  const where = base + (inSql?.[0] ?? '') + sqlParts.map((p) => ` AND (${p.sql})`).join('')
  const args = [...prep.args, ...(inSql?.[1] ?? []), ...sqlParts.flatMap((p) => p.args)]
  return { prep, where, args, filters, needle, inSql, near, sortSpec, orderSql: sortSpec ? sortSql(sortSpec, fields) : null }
}

/** Whether anything is left for memory to do after the database has done its part. */
const needsMemory = (p: Plan) => p.filters.some((f) => !f.exact) || (!!p.needle && !p.inSql) || !!p.near

/** The records that match, as slim rows, after the steps the database could not do (formulas, search, distance, a text sort). */
function matchSlim(plan: Plan): { rows: SlimRecord[]; distances: Map<string, number> | null } {
  const { prep, filters, needle, inSql, near, sortSpec, orderSql } = plan
  const { fields } = prep
  const need = new Set<string>()
  const toEvaluate = filters.filter((f) => !f.exact).map((f) => f.c)
  for (const c of toEvaluate) for (const r of c.refs) need.add(r)
  if (needle && !inSql) for (const f of fields) if (SEARCH_TYPES.includes(f.datatype)) need.add(f.api_name)
  if (near) need.add(near.geo.api_name)
  const sortField = sortSpec?.split(':')[0]
  if (sortField && !orderSql && fields.some((f) => f.api_name === sortField)) need.add(sortField)
  let rows = slimRows(plan.where, plan.args, need, orderSql ?? NEWEST_FIRST)

  const t = today()
  for (const c of toEvaluate) rows = rows.filter((r) => evaluateWel(c, { record: { ...r.data, id: r.id, created_at: r.created_at, updated_at: r.updated_at }, today: t }) === true)
  if (needle && !inSql) {
    const searchable = fields.filter((f) => SEARCH_TYPES.includes(f.datatype)).map((f) => f.api_name)
    rows = rows.filter((r) => r.id.toLowerCase().includes(needle) || searchable.some((k) => String(r.data[k] ?? '').toLowerCase().includes(needle)))
  }
  let distances: Map<string, number> | null = null
  if (near) {
    distances = new Map()
    rows = rows.filter((r) => {
      const g = r.data[near.geo.api_name] as GeoValue | null
      if (!g) return false
      const m = distanceMetres({ lat: near.lat, lng: near.lng }, g)
      distances!.set(r.id, Math.round(m))
      return m <= near.radius
    })
    rows.sort((a, b) => distances!.get(a.id)! - distances!.get(b.id)!)
  } else if (sortSpec && !orderSql) rows = sortedBy(rows, sortSpec, fields)
  return { rows, distances }
}

/** Every matching record, whole (see listRecords for the paged form the API uses). */
function selectRecords(object: string, query: ListQuery) {
  const plan = planQuery(object, query)
  const { prep, sortSpec, orderSql } = plan
  if (needsMemory(plan)) {
    const { rows, distances } = matchSlim(plan)
    return { snap: prep.snap, rows: loadByIds(object, rows.map((r) => r.id)), distances }
  }
  // Nothing for memory but, perhaps, a sort of text: read the whole records, then order them.
  const rows = (platformDb().prepare(plan.where + (orderSql ?? NEWEST_FIRST)).all(...plan.args) as Row[]).map(fromRow)
  return { snap: prep.snap, rows: sortSpec && !orderSql ? sortedBy(rows, sortSpec, prep.fields) : rows, distances: null as Map<string, number> | null }
}

/** All matching records, unpaged (see selectRecords). Not for API responses: those are paged by listRecords. */
export function listAllRecords(object: string, query: Omit<ListQuery, 'limit' | 'cursor'> = {}): StoredRecord[] {
  return selectRecords(object, query).rows
}

/** The same, with the display names of the records their lookup fields point to (as listRecords gives per page). */
export function listAllRecordsNamed(object: string, query: Omit<ListQuery, 'limit' | 'cursor'> = {}) {
  const { snap, rows } = selectRecords(object, query)
  return { records: rows, names: lookupNames(snap, object, rows) }
}

/** One page of matching records for the API: at most 500, with a cursor for the next page. */
export function listRecords(object: string, query: ListQuery) {
  // Whole numbers inside the database's range: SQLite refuses 2.5 or 1e20 as a LIMIT or OFFSET.
  const limit = Math.min(Math.max(Math.floor(Number(query.limit ?? 50)) || 50, 1), 500)
  const offset = Math.min(Math.max(Math.floor(Number(query.cursor ?? 0)) || 0, 0), Number.MAX_SAFE_INTEGER)
  const plan = planQuery(object, query)
  const { prep, sortSpec, orderSql } = plan
  const d = platformDb()
  // The database alone: no formula, no search or distance it cannot do, and a sort (if any) it can do exactly. It counts,
  // orders and cuts the page, so only the page is ever read (1 ms at 40,000 records, where reading every record took 1 s).
  // Only for a list of the whole type, whose order and count an index gives. Narrowed to one person's records, or by a filter, every
  // record is tested, for the count and again for each page (1.5 s a page for a manager at 30,000 records): that goes below, once.
  const wholeType = plan.args.length === 2 && !plan.filters.length
  if (wholeType && !needsMemory(plan) && (orderSql || !sortSpec)) {
    // The page is remembered until a record of the type changes (the names of what its lookups point to are not: those
    // belong to other record types, and are looked up every time).
    const { total, rows } = memoForTypes([object], `page|${object}|${plan.where}|${plan.args.join('\u0001')}|${orderSql ?? ''}|${limit}|${offset}`, `${prep.snap.seq}`, () => {
      const total = (d.prepare(plan.where.replace('SELECT * FROM rec', 'SELECT COUNT(*) AS n FROM rec')).get(...plan.args) as { n: number }).n
      return { total, rows: (d.prepare(`${plan.where}${orderSql ?? NEWEST_FIRST} LIMIT ? OFFSET ?`).all(...plan.args, limit, offset) as Row[]).map(fromRow) }
    }, (v) => v.rows.length * 12 + 1)
    return { total, records: rows, next_cursor: offset + limit < total ? String(offset + limit) : null, names: lookupNames(prep.snap, object, rows), closed_links: closedLinks(prep.snap, object, ...rows), snapshot_seq: prep.snap.seq }
  }
  // Otherwise the few fields the query looks at (if any) are read from every record, and whole records only for the page. Which
  // records match, in what order, is remembered until a record of the type changes: opening the next page, or the same
  // list again, does not read everything again.
  let distances: Map<string, number> | null = null
  let ids: string[]
  if (plan.near) {
    const m = matchSlim(plan)
    ids = m.rows.map((r) => r.id)
    distances = m.distances
  } else {
    const key = `list|${object}|${plan.where}|${plan.args.join('\u0001')}|${plan.sortSpec ?? ''}|${plan.needle && !plan.inSql ? plan.needle : ''}|${plan.filters.filter((f) => !f.exact).map((f) => f.src).join('\u0002')}`
    ids = memoForTypes([object], key, `${prep.snap.seq}|${today()}`, () => matchSlim(plan).rows.map((r) => r.id), (a) => Math.ceil(a.length * 0.7))
  }
  const total = ids.length
  const page = loadByIds(object, ids.slice(offset, offset + limit))
  return {
    total,
    records: page.map((r) => (distances ? { ...r, distance_m: distances.get(r.id) } : r)),
    next_cursor: offset + limit < total ? String(offset + limit) : null,
    names: lookupNames(prep.snap, object, page),
    closed_links: closedLinks(prep.snap, object, ...page),
    snapshot_seq: prep.snap.seq,
  }
}

/** The same collator as String.localeCompare with no arguments, made once (a collator per comparison costs most of a sort). */
const collator = new Intl.Collator()

const NUMERIC = new Set(['number', 'currency', 'percent'])

/**
 * The rows ordered by `field:dir` (a field of the type, or created_at / updated_at / id). Blanks come last going up and first
 * going down; numbers by value; anything else as text in the reader's collation. Each row's key is worked out once, not at
 * every comparison (that was most of the time sorting thirty thousand names). Rows that tie keep the order they came in.
 */
function sortedBy<T extends { data: RecordData }>(rows: T[], spec: string, fields: FieldDef[]): T[] {
  const [field, dir] = spec.split(':')
  const f = fields.find((x) => x.api_name === field)
  const numeric = !!f && NUMERIC.has(f.datatype)
  const mul = dir === 'desc' ? -1 : 1
  const keyed = rows.map((r) => {
    const v = f ? r.data[field] : (r as unknown as Record<string, unknown>)[field]
    const blank = isBlank(v)
    return { r, blank, n: blank || !numeric ? 0 : Number(v), s: blank || numeric ? '' : String(v) }
  })
  keyed.sort((a, b) => (a.blank !== b.blank ? (a.blank ? 1 : -1) * mul : a.blank ? 0 : mul * ((numeric ? a.n - b.n : collator.compare(a.s, b.s)) || 0)))
  return keyed.map((k) => k.r)
}

/** Live records per published object that the current user may see (a field officer counts only their own). */
export function visibleRecordCounts(): Record<string, number> {
  const { snap } = latestSnapshot()
  const all = recordCounts()
  const out: Record<string, number> = {}
  for (const object of Object.keys(snap.objects)) {
    const scope = scopeOf(snap, object)
    const [where, args] = scopeSql(scope)
    out[object] = scope ? (platformDb().prepare(`SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL${where}`).get(tenantId(), object, ...args) as { n: number }).n : (all[object] ?? 0)
  }
  return out
}

export function recordCounts(): Record<string, number> {
  const rows = platformDb().prepare('SELECT object, COUNT(*) AS n FROM rec WHERE tenant_id = ? AND deleted_at IS NULL GROUP BY object').all(tenantId()) as { object: string; n: number }[]
  return Object.fromEntries(rows.map((r) => [r.object, r.n]))
}
