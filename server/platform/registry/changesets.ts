/** Changesets: open one, stage or delete components in it, take an item back, discard it. */
import { ComponentDef, componentKey, type ComponentType } from '../../../shared/metadata.ts'
import { currentActor, newId, nowIso, platformDb, tenantId } from '../db.ts'
import { canonical, loadComponents, PlatformError, ref } from './core.ts'

// ---------- Records: what plan needs to know about data ----------

export function objectRecords(object: string): Record<string, unknown>[] {
  return (platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').all(tenantId(), object) as { data: string }[]).map(
    (r) => JSON.parse(r.data) as Record<string, unknown>,
  )
}

// ---------- Changesets ----------

export type ChangesetRow = {
  changeset_id: string
  title: string
  status: 'open' | 'planned' | 'applied' | 'discarded'
  source: string
  plan: string | null
  plan_hash: string | null
  rollback_of: string | null
  rolled_back_by: string | null
  created_by: string
  created_at: string
  applied_at: string | null
  applied_by: string | null
  snapshot_seq: number | null
}
export type ItemRow = { item_id: string; op: 'upsert' | 'delete'; component_type: ComponentType; key: string; definition: string | null; base_version: number | null; staged_at: string }

export function getChangeset(id: string): ChangesetRow {
  const cs = platformDb().prepare('SELECT * FROM md_changeset WHERE tenant_id = ? AND changeset_id = ?').get(tenantId(), id) as ChangesetRow | undefined
  if (!cs) throw new PlatformError(404, 'CHANGESET_NOT_FOUND', 'No such changeset.')
  return cs
}

export function changesetItems(id: string): ItemRow[] {
  return platformDb().prepare('SELECT * FROM md_changeset_item WHERE changeset_id = ? ORDER BY staged_at, key').all(id) as unknown as ItemRow[]
}

export function listChangesets(status?: string) {
  const rows = platformDb()
    .prepare(
      `SELECT cs.changeset_id, cs.title, cs.status, cs.source, cs.created_at, cs.applied_at, cs.rollback_of, cs.rolled_back_by, cs.snapshot_seq,
              (SELECT COUNT(*) FROM md_changeset_item i WHERE i.changeset_id = cs.changeset_id) AS item_count
       FROM md_changeset cs WHERE cs.tenant_id = ? ${status ? 'AND cs.status = ?' : "AND cs.status <> 'discarded'"}
       ORDER BY COALESCE(cs.applied_at, cs.created_at) DESC LIMIT 200`,
    )
    .all(...(status ? [tenantId(), status] : [tenantId()]))
  return rows
}

export function openChangeset(title: string, source: 'studio' | 'api' | 'package' | 'rollback' | 'builder' | 'sandbox' = 'studio', rollbackOf: string | null = null): string {
  const id = newId('cs')
  platformDb()
    .prepare('INSERT INTO md_changeset (changeset_id, tenant_id, title, status, source, rollback_of, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, tenantId(), title.trim().slice(0, 200) || 'Untitled change', 'open', source, rollbackOf, currentActor().id, nowIso())
  return id
}

export function assertEditable(cs: ChangesetRow) {
  if (cs.status === 'applied') throw new PlatformError(409, 'CHANGESET_APPLIED', 'This changeset is already published; start a new one.')
  if (cs.status === 'discarded') throw new PlatformError(409, 'CHANGESET_DISCARDED', 'This changeset was discarded.')
}

/** Save gate (Bible §7.8): schema-check the definition, then stage it. Graph checks run at plan. */
export function stageComponent(changesetId: string, raw: unknown): { item_id: string; key: string } {
  const cs = getChangeset(changesetId)
  assertEditable(cs)
  const parsed = ComponentDef.safeParse(raw)
  if (!parsed.success) {
    throw new PlatformError(422, 'SCHEMA_INVALID', 'The definition is not valid.', {
      issues: parsed.error.issues.map((i) => ({ code: 'SCHEMA_INVALID', path: i.path.join('.'), message: i.message })),
    })
  }
  const def = parsed.data
  const key = componentKey(def)
  const current = loadComponents().get(ref(def.type, key))
  return stage(changesetId, 'upsert', def.type, key, canonical(def), current?.current_version ?? null)
}

export function stageDeletion(changesetId: string, type: ComponentType, key: string) {
  const cs = getChangeset(changesetId)
  assertEditable(cs)
  const current = loadComponents().get(ref(type, key))
  if (!current || current.status !== 'published') throw new PlatformError(404, 'COMPONENT_NOT_FOUND', `${type} ${key} is not published.`)
  return stage(changesetId, 'delete', type, key, null, current.current_version)
}

export function stage(changesetId: string, op: 'upsert' | 'delete', type: ComponentType, key: string, definition: string | null, base: number | null) {
  const d = platformDb()
  const existing = d.prepare('SELECT item_id, base_version FROM md_changeset_item WHERE changeset_id = ? AND component_type = ? AND key = ?').get(changesetId, type, key) as
    | { item_id: string; base_version: number | null }
    | undefined
  // Re-staging keeps the original base, so a concurrent publish since the first edit is still detected.
  if (existing) {
    d.prepare('UPDATE md_changeset_item SET op = ?, definition = ?, staged_at = ? WHERE item_id = ?').run(op, definition, nowIso(), existing.item_id)
  } else {
    d.prepare('INSERT INTO md_changeset_item (item_id, changeset_id, op, component_type, key, definition, base_version, staged_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      newId('item'), changesetId, op, type, key, definition, base, nowIso(),
    )
  }
  // Any edit invalidates a computed plan, and a review of it.
  d.prepare("UPDATE md_changeset SET status = 'open', plan = NULL, plan_hash = NULL, review_status = NULL WHERE changeset_id = ?").run(changesetId)
  return { item_id: existing?.item_id ?? '', key }
}

export function unstageItem(changesetId: string, itemId: string) {
  assertEditable(getChangeset(changesetId))
  const d = platformDb()
  const r = d.prepare('DELETE FROM md_changeset_item WHERE changeset_id = ? AND item_id = ?').run(changesetId, itemId)
  if (!r.changes) throw new PlatformError(404, 'ITEM_NOT_FOUND', 'That change is not in this changeset.')
  d.prepare("UPDATE md_changeset SET status = 'open', plan = NULL, plan_hash = NULL, review_status = NULL WHERE changeset_id = ?").run(changesetId)
}

export function discardChangeset(changesetId: string) {
  assertEditable(getChangeset(changesetId))
  platformDb().prepare("UPDATE md_changeset SET status = 'discarded' WHERE changeset_id = ?").run(changesetId)
}
