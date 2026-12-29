/**
 * A sandbox organisation (Bible §37.6): a copy of an organisation's published configuration where its admins try
 * changes without touching live work. It is a tenant of its own, linked to its live organisation:
 *
 * - Made (or reset) from live: every published component is copied in one changeset, applied in the sandbox.
 *   What was copied is kept as the *base*, so a later promotion can tell who changed what.
 * - Records are not copied: the sandbox starts with no data, so nobody's real customers or photos leave live.
 * - Each live admin works there as a sandbox user of their own (made the first time they open it, with no
 *   password: the only way in is from their live session).
 * - Promotion is a three-way comparison per component: sandbox, base, live now. What only the sandbox changed is
 *   staged in a *live* changeset (source "sandbox"), which then goes through the organisation's normal publishing
 *   rules (review, freezes, warnings). What both changed is reported as a conflict and left out.
 * - Usage in the sandbox counts against the live organisation's plan; a suspended organisation's sandbox is closed too.
 */
import { randomBytes } from 'node:crypto'
import { actorStore, asTenant, currentActor, newId, nowIso, platformDb, tenantId, tx, type Actor } from './db.ts'
import { tenantById } from './billing.ts'
import { applyChangeset, canonical, computePlan, discardChangeset, loadComponents, openChangeset, PlatformError, recordAudit, stageComponent, stageDeletion } from './registry.ts'
import { insertUser, sessionFor } from './auth.ts'
import type { ComponentType } from '../../shared/metadata.ts'

type SandboxRow = { tenant_id: string; live_id: string; base: string; created_by: string; created_at: string; refreshed_at: string }

const rowOfLive = (liveId: string) => platformDb().prepare('SELECT * FROM sandbox WHERE live_id = ?').get(liveId) as SandboxRow | undefined
const rowOfSandbox = (id: string) => platformDb().prepare('SELECT * FROM sandbox WHERE tenant_id = ?').get(id) as SandboxRow | undefined

/** Published components of the current tenant: "type:key" → canonical definition. */
function published(): Map<string, { type: ComponentType; key: string; label: string; json: string }> {
  const out = new Map<string, { type: ComponentType; key: string; label: string; json: string }>()
  for (const [ref, c] of loadComponents()) if (c.status === 'published') out.set(ref, { type: c.component_type as ComponentType, key: c.key, label: c.label, json: canonical(c.def) })
  return out
}

/** Make the current tenant (a sandbox) publish exactly `target`. Returns how many components changed. */
function mirror(target: Map<string, { type: ComponentType; key: string; json: string }>, title: string): number {
  const now = published()
  const cs = openChangeset(title, 'package')
  let n = 0
  for (const [ref, t] of target) {
    if (now.get(ref)?.json === t.json) continue
    stageComponent(cs, JSON.parse(t.json))
    n++
  }
  for (const [ref, c] of now) {
    if (target.has(ref)) continue
    stageDeletion(cs, c.type, c.key)
    n++
  }
  if (!n) {
    discardChangeset(cs)
    return 0
  }
  const plan = computePlan(cs)
  if (plan.status === 'invalid') {
    discardChangeset(cs)
    throw new PlatformError(422, 'SANDBOX_COPY_FAILED', 'The live configuration could not be copied into the sandbox.', { issues: plan.errors })
  }
  applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  return n
}

function liveOnly() {
  if (rowOfSandbox(tenantId())) throw new PlatformError(409, 'IN_SANDBOX', 'This is the sandbox. Go back to live to do this.')
}

export function sandboxStatus() {
  const id = tenantId()
  const asSandbox = rowOfSandbox(id)
  if (asSandbox) return { is_sandbox: true, live: { id: asSandbox.live_id, name: tenantById(asSandbox.live_id).name }, sandbox: view(asSandbox) }
  const r = rowOfLive(id)
  return { is_sandbox: false, live: { id, name: tenantById(id).name }, sandbox: r ? view(r) : null }
}

function view(r: SandboxRow) {
  const changes = pendingChanges(r)
  return { id: r.tenant_id, created_at: r.created_at, refreshed_at: r.refreshed_at, changes: changes.items.length, conflicts: changes.conflicts.length }
}

/** Make the sandbox, or reset an existing one to live (its own changes are lost; records there are kept). */
export function makeSandbox(): { sandbox: ReturnType<typeof view>; copied: number } {
  liveOnly()
  const liveId = tenantId()
  const live = tenantById(liveId)
  const base = published()
  const baseJson = JSON.stringify(Object.fromEntries([...base].map(([k, v]) => [k, v.json])))
  let row = rowOfLive(liveId)
  const created = !row
  const at = nowIso()
  if (!row) {
    const id = newId('sbx')
    tx(() => {
      platformDb()
        .prepare("INSERT INTO tenant (tenant_id, name, status, plan_id, modules, trial_ends_at, status_reason, created_at, updated_at) VALUES (?, ?, 'active', ?, ?, NULL, NULL, ?, ?)")
        .run(id, `${live.name} (sandbox)`, live.plan_id, JSON.stringify(live.modules), at, at)
      platformDb().prepare('INSERT INTO sandbox (tenant_id, live_id, base, created_by, created_at, refreshed_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, liveId, baseJson, currentActor().id, at, at)
    })
    row = rowOfLive(liveId)!
  } else {
    platformDb().prepare('UPDATE tenant SET plan_id = ?, modules = ?, updated_at = ? WHERE tenant_id = ?').run(live.plan_id, JSON.stringify(live.modules), at, row.tenant_id)
    platformDb().prepare('UPDATE sandbox SET base = ?, refreshed_at = ? WHERE tenant_id = ?').run(baseJson, at, row.tenant_id)
  }
  const terms = platformDb().prepare('SELECT roles FROM org_terms WHERE tenant_id = ?').get(liveId) as { roles: string } | undefined
  platformDb().prepare('DELETE FROM org_terms WHERE tenant_id = ?').run(row.tenant_id)
  if (terms) platformDb().prepare('INSERT INTO org_terms (tenant_id, roles, changed_by, changed_at) VALUES (?, ?, ?, ?)').run(row.tenant_id, terms.roles, currentActor().id, at)
  const sbx = row.tenant_id
  const copied = asTenant(sbx, () => mirror(base, 'Copy of the live configuration'))
  recordAudit(created ? 'sandbox.created' : 'sandbox.reset', { sandbox: sbx, components: base.size, changed: copied })
  return { sandbox: view(rowOfLive(liveId)!), copied }
}

/** A session in the sandbox for the signed-in live admin (their own sandbox user, made the first time). */
export function enterSandbox() {
  liveOnly()
  const me = currentActor()
  const r = rowOfLive(tenantId())
  if (!r) throw new PlatformError(404, 'NO_SANDBOX', 'This organisation has no sandbox yet.', { remediation: 'Make one first.' })
  const d = platformDb()
  let link = d.prepare('SELECT sandbox_user_id FROM sandbox_user WHERE live_user_id = ? AND sandbox_id = ?').get(me.id, r.tenant_id) as { sandbox_user_id: string } | undefined
  if (!link) {
    const live = d.prepare('SELECT username, display_name FROM app_user WHERE user_id = ?').get(me.id) as { username: string; display_name: string }
    let username = `${live.username.slice(0, 31)}.sandbox`
    while (d.prepare('SELECT 1 FROM app_user WHERE username = ?').get(username)) username = `${live.username.slice(0, 26)}.sbx-${randomBytes(2).toString('hex')}`
    tx(() => {
      // A long random password nobody is told: the way in is only from the live session.
      const id = insertUser({ tenant: r.tenant_id, username, name: live.display_name, role: 'org_admin', password: randomBytes(24).toString('base64url') })
      d.prepare('INSERT INTO sandbox_user (live_user_id, sandbox_id, sandbox_user_id) VALUES (?, ?, ?)').run(me.id, r.tenant_id, id)
      link = { sandbox_user_id: id }
    })
  }
  return sessionFor(link!.sandbox_user_id)
}

type Change = { type: ComponentType; key: string; label: string; op: 'upsert' | 'delete' }
type Conflict = Change & { reason: string }

function pendingChanges(r: SandboxRow): { items: (Change & { json: string | null })[]; conflicts: Conflict[] } {
  const base = new Map(Object.entries(JSON.parse(r.base) as Record<string, string>))
  const sbx = asTenant(r.tenant_id, published)
  const live = asTenant(r.live_id, published)
  const items: (Change & { json: string | null })[] = []
  const conflicts: Conflict[] = []
  for (const ref of new Set([...sbx.keys(), ...base.keys()])) {
    const s = sbx.get(ref)
    const b = base.get(ref)
    const l = live.get(ref)
    if ((s?.json ?? null) === (b ?? null)) continue // the sandbox did not change it
    if ((l?.json ?? null) === (s?.json ?? null)) continue // live already has it
    const [type, ...rest] = ref.split(':')
    const c: Change = { type: type as ComponentType, key: rest.join(':'), label: s?.label ?? l?.label ?? rest.join(':'), op: s ? 'upsert' : 'delete' }
    if ((l?.json ?? null) !== (b ?? null)) conflicts.push({ ...c, reason: l ? 'It was changed in live too after the sandbox was made.' : 'It was deleted in live after the sandbox was made.' })
    else items.push({ ...c, json: s?.json ?? null })
  }
  return { items, conflicts }
}

export function sandboxChanges() {
  const r = rowOfSandbox(tenantId()) ?? rowOfLive(tenantId())
  if (!r) throw new PlatformError(404, 'NO_SANDBOX', 'This organisation has no sandbox yet.')
  const { items, conflicts } = pendingChanges(r)
  return { changes: items.map(({ json: _json, ...c }) => c), conflicts }
}

/**
 * Stage what only the sandbox changed in a live changeset, as the live admin behind this sandbox user. It is not
 * published here: the live organisation's review and freeze rules apply when someone publishes it.
 */
export function promoteSandbox() {
  const r = rowOfSandbox(tenantId())
  if (!r) throw new PlatformError(409, 'NOT_SANDBOX', 'Promote from inside the sandbox.')
  const d = platformDb()
  const link = d.prepare('SELECT live_user_id FROM sandbox_user WHERE sandbox_user_id = ?').get(currentActor().id) as { live_user_id: string } | undefined
  const liveUser = link && (d.prepare("SELECT user_id, display_name, role, tenant_id FROM app_user WHERE user_id = ? AND active = 1 AND role = 'org_admin'").get(link.live_user_id) as { user_id: string; display_name: string; role: Actor['role']; tenant_id: string } | undefined)
  if (!liveUser) throw new PlatformError(403, 'FORBIDDEN', 'Only an active admin of the live organisation can promote changes.')
  const { items, conflicts } = pendingChanges(r)
  const actor: Actor = { id: liveUser.user_id, name: liveUser.display_name, role: liveUser.role, tenant_id: r.live_id, person_object: null, person_record_id: null }
  if (!items.length) return { changeset_id: null, staged: 0, conflicts }
  const changesetId = actorStore.run(actor, () => {
    const cs = openChangeset(`From the sandbox: ${items.length} change${items.length === 1 ? '' : 's'}`, 'sandbox')
    for (const c of items) {
      if (c.json) stageComponent(cs, JSON.parse(c.json))
      else stageDeletion(cs, c.type, c.key)
    }
    recordAudit('sandbox.promoted', { sandbox: r.tenant_id, changeset: cs, staged: items.length, conflicts: conflicts.length })
    return cs
  })
  return { changeset_id: changesetId, staged: items.length, conflicts }
}

