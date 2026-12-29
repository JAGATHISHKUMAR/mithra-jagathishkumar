/**
 * Role-based access, mapped by the org admin (Admin → Users → Roles & access) and enforced here for every
 * record read and write (data.ts) and every team screen (people, claims, incentives, reports, meetings).
 * See shared/access.ts for the model.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { accessFor, BASE_ROLES, defaultAccess, describeAccess, FULL, LEVELS, MAPPABLE_ROLES, mergeAccess, SCREEN_KEYS, SCREENS, type AccessMap, type BaseRole, type RecordAccess, type ScreenKey } from '../../shared/access.ts'
import { fieldsOf, TEAM_OBJECT, type Snapshot } from '../../shared/metadata.ts'
import { currentActor, newId, nowIso, platformDb, tenantId, type Actor } from './db.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { DATA_SCOPES, DATA_SCOPE_LABEL } from '../../shared/org.ts'
import { roleLabels } from './terms.ts'
import { parse } from './auth.ts'

/** The record types, and whether a record can belong to one person (a lookup to the team, or a work assignee). */
export function accessObjects(snap: Snapshot) {
  return Object.values(snap.objects)
    .map((o) => ({
      api_name: o.api_name,
      label: o.label,
      plural_label: o.plural_label ?? o.label,
      is_team: o.api_name === TEAM_OBJECT,
      assignable: !!o.work?.assignee_field || fieldsOf(snap, o.api_name).some((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT),
    }))
    .sort((a, b) => a.label.localeCompare(b.label))
}

type RoleRow = { role_id: string; name: string | null; description: string | null; base: string; access: string; changed_by: string; changed_at: string }
const rowOf = (id: string) => platformDb().prepare('SELECT * FROM access_role WHERE tenant_id = ? AND role_id = ?').get(tenantId(), id) as RoleRow | undefined

/** A role's access: its stored mapping over the base role's (stored, else default) mapping. */
function roleAccess(snap: Snapshot, base: BaseRole, customId: string | null): AccessMap {
  const def = defaultAccess(base, accessObjects(snap))
  if (base === 'org_admin') return def
  const baseRow = rowOf(`base:${base}`)
  const forBase = baseRow ? mergeAccess(def, JSON.parse(baseRow.access)) : def
  if (!customId) return forBase
  const c = rowOf(customId)
  return c && c.base === base ? mergeAccess(forBase, JSON.parse(c.access)) : forBase
}

const cache = new WeakMap<Actor, { hash: string; map: AccessMap }>()
const ALL_SCREENS = Object.fromEntries(SCREEN_KEYS.map((k) => [k, true])) as Record<ScreenKey, boolean>

/** What the current person may do. The system and org admins may do everything. */
export function myAccess(): AccessMap {
  const a = currentActor()
  if (a.role === 'system' || a.role === 'org_admin' || a.role === 'super_admin' || a.role === 'billing') return { data: 'all', records: {}, other: FULL, screens: ALL_SCREENS }
  const { snap } = latestSnapshot()
  const hit = cache.get(a)
  if (hit && hit.hash === snap.hash) return hit.map
  // Keys for other systems: what a branch manager may do, within the key's own record types (apiKeys.ts).
  const map = a.id.startsWith('key:') ? defaultAccess('branch_manager', accessObjects(snap)) : roleAccess(snap, a.role as BaseRole, a.access_role ?? null)
  cache.set(a, { hash: snap.hash, map })
  return map
}

export const recordAccess = (object: string): RecordAccess => accessFor(myAccess(), object)
export const can = (screen: ScreenKey): boolean => myAccess().screens[screen]

const SCREEN_LABEL = Object.fromEntries(SCREENS.map((s) => [s.key, s.label])) as Record<ScreenKey, string>
export function needScreen(screen: ScreenKey) {
  if (!can(screen)) throw new PlatformError(403, 'FORBIDDEN', `Your role does not include ${SCREEN_LABEL[screen].toLowerCase()}.`, { remediation: 'Ask your org admin to add it to your role (Admin → Users → Roles & access).' })
}

// ---------- The admin's API (mounted at /access, org admins only; /access/me for everyone) ----------

export const myAccessRouter = Router()
myAccessRouter.get('/me', (_req, res) => res.json({ access: myAccess() }))

export const accessRouter = Router()

function listRoles(snap: Snapshot) {
  const labels = roleLabels() as Record<string, string>
  const count = (where: string, ...args: string[]) => (platformDb().prepare(`SELECT COUNT(*) AS n FROM app_user WHERE tenant_id = ? AND active = 1 AND ${where}`).get(tenantId(), ...args) as { n: number }).n
  const custom = platformDb().prepare("SELECT * FROM access_role WHERE tenant_id = ? AND role_id NOT LIKE 'base:%' ORDER BY name").all(tenantId()) as RoleRow[]
  const changedOf = (id: string) => { const r = rowOf(id); return r ? { by: userName(r.changed_by), at: r.changed_at } : null }
  return [
    ...BASE_ROLES.map((b) => ({
      id: `base:${b}`, name: labels[b] ?? b, base: b, custom: false, editable: b !== 'org_admin',
      description: b === 'org_admin' ? 'Always has full access, so the organisation can never be locked out.' : null,
      people: count("role = ? AND (access_role IS NULL OR access_role NOT IN (SELECT role_id FROM access_role WHERE tenant_id = app_user.tenant_id AND base = app_user.role))", b),
      access: roleAccess(snap, b, null), changed: b === 'org_admin' ? null : changedOf(`base:${b}`),
    })),
    ...custom.map((c) => ({ id: c.role_id, name: c.name ?? c.role_id, base: c.base, custom: true, editable: true, description: c.description, people: count('access_role = ? AND role = ?', c.role_id, c.base), access: roleAccess(snap, c.base as BaseRole, c.role_id), changed: { by: userName(c.changed_by), at: c.changed_at } })),
  ]
}
const userName = (id: string) => (platformDb().prepare('SELECT display_name FROM app_user WHERE user_id = ?').get(id) as { display_name: string } | undefined)?.display_name ?? id

accessRouter.get('/', (_req, res) => {
  const { snap } = latestSnapshot()
  const people = platformDb().prepare('SELECT user_id AS id, display_name AS name, role, access_role FROM app_user WHERE tenant_id = ? AND active = 1 ORDER BY display_name').all(tenantId())
  res.json({ roles: listRoles(snap), objects: accessObjects(snap), screens: SCREENS, people })
})

const Level = z.enum(LEVELS)
const RecordBody = z.object({ see: Level, add: z.boolean(), edit: Level, remove: Level })
const AccessBody = z.object({ data: z.enum(DATA_SCOPES).optional(), records: z.record(z.string(), RecordBody), other: RecordBody, screens: z.record(z.string(), z.boolean()) })
const RoleBody = z.object({ name: z.string().trim().min(2, 'Give the role a name.').max(60), description: z.string().trim().max(200).nullish(), base: z.enum(MAPPABLE_ROLES) })

const invalid = (path: string, message: string) => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code: 'INVALID', message, path }] })

/** Store only what differs from what the role would have anyway, so later defaults (new record types) still apply. */
function save(id: string, base: BaseRole, name: string | null, description: string | null, access: z.infer<typeof AccessBody>, parentId: string | null) {
  const { snap } = latestSnapshot()
  const known = new Set(Object.keys(snap.objects))
  const unknown = Object.keys(access.records).find((k) => !known.has(k))
  if (unknown) throw invalid(`records.${unknown}`, `There is no record type "${unknown}".`)
  const parent = parentId === null ? defaultAccess(base, accessObjects(snap)) : roleAccess(snap, base, null)
  const merged = mergeAccess(parent, access)
  const diff = {
    records: Object.fromEntries(Object.entries(merged.records).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(parent.records[k]))),
    data: merged.data,
    other: merged.other,
    screens: merged.screens,
  }
  platformDb()
    .prepare('INSERT INTO access_role (tenant_id, role_id, name, description, base, access, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, role_id) DO UPDATE SET name = excluded.name, description = excluded.description, access = excluded.access, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
    .run(tenantId(), id, name, description, base, JSON.stringify(diff), currentActor().id, nowIso())
  return { merged, parent }
}

/** What changed, in words, for the audit log. */
function changesOf(before: AccessMap, after: AccessMap) {
  const out: string[] = []
  for (const [k, v] of Object.entries(after.records)) if (JSON.stringify(v) !== JSON.stringify(before.records[k])) out.push(`${k}: ${describeAccess(v)}`)
  if (after.data !== before.data) out.push(`Covers: ${DATA_SCOPE_LABEL[after.data]}`)
  for (const k of SCREEN_KEYS) if (after.screens[k] !== before.screens[k]) out.push(`${SCREEN_LABEL[k]}: ${after.screens[k] ? 'on' : 'off'}`)
  return out
}

accessRouter.put('/roles/:id', (req, res) => {
  const id = String(req.params.id)
  const body = parse(AccessBody, req.body?.access)
  const { snap } = latestSnapshot()
  if (id.startsWith('base:')) {
    const base = id.slice(5)
    if (base === 'org_admin') throw new PlatformError(409, 'ROLE_FIXED', 'Org admins always have full access.')
    if (!(MAPPABLE_ROLES as readonly string[]).includes(base)) throw new PlatformError(404, 'ROLE_NOT_FOUND', 'No such role.')
    const before = roleAccess(snap, base as BaseRole, null)
    const { merged } = save(id, base as BaseRole, null, null, body, null)
    recordAudit('access.role_changed', { role: id, changes: changesOf(before, merged) })
  } else {
    const r = rowOf(id)
    if (!r) throw new PlatformError(404, 'ROLE_NOT_FOUND', 'No such role.')
    const meta = req.body?.name !== undefined ? parse(RoleBody, { ...req.body, base: r.base }) : { name: r.name ?? '', description: r.description }
    const before = roleAccess(snap, r.base as BaseRole, id)
    const { merged } = save(id, r.base as BaseRole, meta.name, meta.description ?? null, body, id)
    recordAudit('access.role_changed', { role: id, name: meta.name, changes: changesOf(before, merged) })
  }
  res.json({ roles: listRoles(latestSnapshot().snap) })
})

accessRouter.post('/roles', (req, res) => {
  const body = parse(RoleBody, req.body)
  if (platformDb().prepare('SELECT 1 FROM access_role WHERE tenant_id = ? AND lower(name) = lower(?)').get(tenantId(), body.name)) throw invalid('name', 'There is already a role with this name.')
  const id = newId('rol')
  const { snap } = latestSnapshot()
  const start = roleAccess(snap, body.base, null)
  save(id, body.base, body.name, body.description ?? null, req.body?.access ? parse(AccessBody, req.body.access) : start, id)
  recordAudit('access.role_created', { role: id, name: body.name, base: body.base })
  res.status(201).json({ id, roles: listRoles(snap) })
})

/** Custom roles by name (lower case), for uploads and configuration files. */
export function customRolesByName(): Map<string, { id: string; base: BaseRole }> {
  const rows = platformDb().prepare("SELECT role_id, name, base FROM access_role WHERE tenant_id = ? AND role_id NOT LIKE 'base:%'").all(tenantId()) as { role_id: string; name: string | null; base: string }[]
  return new Map(rows.filter((r) => r.name).map((r) => [r.name!.toLowerCase(), { id: r.role_id, base: r.base as BaseRole }]))
}

/**
 * A role from an industry preset or a configuration file: created on its sign-in role's access if no role has this
 * name, else what it covers is set (its other access, which the admin may have mapped, is kept).
 */
export function upsertRole(name: string, base: (typeof MAPPABLE_ROLES)[number], data: AccessMap['data'], description: string | null): { id: string; created: boolean } {
  const { snap } = latestSnapshot()
  const found = customRolesByName().get(name.toLowerCase())
  if (found && found.base !== base) throw invalid('roles', `${name} already exists on another sign-in role.`)
  const id = found?.id ?? newId('rol')
  const current = roleAccess(snap, base, found ? id : null)
  const r = found ? rowOf(id) : undefined
  save(id, base, name, description ?? r?.description ?? null, { ...current, data }, id)
  recordAudit(found ? 'access.role_changed' : 'access.role_created', { role: id, name, base, changes: [`Covers: ${DATA_SCOPE_LABEL[data]}`] })
  return { id, created: !found }
}

accessRouter.delete('/roles/:id', (req, res) => {
  const id = String(req.params.id)
  const r = rowOf(id)
  if (id.startsWith('base:') || !r) throw new PlatformError(404, 'ROLE_NOT_FOUND', 'No such custom role.')
  const moved = platformDb().prepare('UPDATE app_user SET access_role = NULL, updated_at = ? WHERE tenant_id = ? AND access_role = ?').run(nowIso(), tenantId(), id).changes
  platformDb().prepare('DELETE FROM access_role WHERE tenant_id = ? AND role_id = ?').run(tenantId(), id)
  recordAudit('access.role_deleted', { role: id, name: r.name, people_moved_to_base: moved })
  res.json({ moved, roles: listRoles(latestSnapshot().snap) })
})

/** Give a person a custom role (of their sign-in role), or none: their sign-in role's access. */
accessRouter.put('/people/:userId', (req, res) => {
  const roleId = parse(z.object({ role_id: z.string().max(80).nullable() }), req.body).role_id
  const u = platformDb().prepare('SELECT user_id, display_name, role FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenantId(), String(req.params.userId)) as { user_id: string; display_name: string; role: string } | undefined
  if (!u) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such person.')
  if (roleId) {
    const r = rowOf(roleId)
    if (!r || roleId.startsWith('base:')) throw invalid('role_id', 'No such custom role.')
    if (r.base !== u.role) throw invalid('role_id', `${r.name} is built on another sign-in role; change ${u.display_name}’s sign-in role first.`)
  }
  platformDb().prepare('UPDATE app_user SET access_role = ?, updated_at = ? WHERE user_id = ?').run(roleId, nowIso(), u.user_id)
  recordAudit('access.person_role_set', { user: u.user_id, role: roleId })
  res.json({ ok: true })
})
