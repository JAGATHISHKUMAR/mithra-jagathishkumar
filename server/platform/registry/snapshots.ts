/** Snapshots (Bible §7.10): the published configuration every screen and device reads. */
import { type AutomationDef, type NotificationDef, type ReportDef, type Snapshot } from '../../../shared/metadata.ts'
import { nowIso, platformDb, tenantId } from '../db.ts'
import { canonical, loadComponents, sha256 } from './core.ts'

// ---------- Snapshots (Bible §7.10) ----------

/**
 * The snapshot's maps are keyed by names people choose (record types, fields). As plain objects they would also
 * "contain" "constructor", "__proto__", "toString"…: a request for a record type of that name would find Object's own
 * members and crash. These maps have no prototype, so only names that were really published exist.
 */
const DICTIONARIES = ['objects', 'fields', 'forms', 'list_views', 'validation_rules', 'workflows', 'automations', 'notifications', 'reports'] as const
export function withoutPrototypes<T extends Omit<Snapshot, 'hash'>>(snap: T): T {
  const bag = snap as unknown as Record<string, unknown>
  for (const k of DICTIONARIES) if (bag[k] && typeof bag[k] === 'object') bag[k] = Object.assign(Object.create(null), bag[k])
  return snap
}

export function buildSnapshotContent(seq: number, at: string): Snapshot {
  const snap: Omit<Snapshot, 'hash'> = withoutPrototypes({ seq, published_at: at, objects: {}, fields: {}, forms: {}, list_views: {}, validation_rules: {}, workflows: {}, apps: [] })
  const push = <T>(m: Record<string, T[]>, k: string, v: T) => (m[k] ??= []).push(v)
  for (const c of loadComponents().values()) {
    if (c.status !== 'published') continue
    const d = c.def
    if (d.type === 'object') snap.objects[d.api_name] = d
    else if (d.type === 'field') push(snap.fields, d.object, d)
    else if (d.type === 'form') push(snap.forms, d.object, d)
    else if (d.type === 'list_view') push(snap.list_views, d.object, d)
    else if (d.type === 'validation_rule') push(snap.validation_rules, d.object, d)
    else if (d.type === 'workflow') snap.workflows![d.object] = d
    else if (d.type === 'automation') push((snap.automations ??= Object.create(null) as Record<string, AutomationDef[]>), d.object, d)
    else if (d.type === 'notification') push((snap.notifications ??= Object.create(null) as Record<string, NotificationDef[]>), d.object, d)
    else if (d.type === 'report') push((snap.reports ??= Object.create(null) as Record<string, ReportDef[]>), d.object, d)
    else if (d.type === 'app') snap.apps.push(d)
  }
  return { ...snap, hash: `sha256:${sha256(canonical({ ...snap, published_at: null }))}` }
}

export function buildSnapshot(changesetId: string): number {
  const d = platformDb()
  const last = d.prepare('SELECT COALESCE(MAX(seq), 0) AS seq FROM md_snapshot WHERE tenant_id = ?').get(tenantId()) as { seq: number }
  const seq = last.seq + 1
  const at = nowIso()
  const snap = buildSnapshotContent(seq, at)
  d.prepare('INSERT INTO md_snapshot (tenant_id, seq, changeset_id, content, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(tenantId(), seq, changesetId, JSON.stringify(snap), snap.hash, at)
  return seq
}

/** Per customer organisation: each has its own published configuration. */
export const snapshotCache = new Map<string, { snap: Snapshot; json: string }>()

/** The latest published snapshot. Runtime code reads only this, never the registry tables (Bible D-009). */
export function latestSnapshot(): { snap: Snapshot; json: string } {
  const cached = snapshotCache.get(tenantId())
  if (cached) return cached
  const row = platformDb().prepare('SELECT content FROM md_snapshot WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1').get(tenantId()) as { content: string } | undefined
  const snap = row ? withoutPrototypes(JSON.parse(row.content) as Snapshot) : buildSnapshotContent(0, new Date(0).toISOString())
  const out = { snap, json: row?.content ?? JSON.stringify(snap) }
  snapshotCache.set(tenantId(), out)
  return out
}
