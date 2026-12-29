/** Apply: publish a planned changeset, backfill and recalculate records, keep field indexes in step. */
import { ComponentDef, fieldsOf, isCalculated, namespaceOf, SCHEMA_VERSION, SYSTEM_FIELDS, type ComponentType, type FieldDef } from '../../../shared/metadata.ts'
import { applyFormulas, isBlank } from '../../../shared/records.ts'
import { compileWel } from '../../../shared/wel.ts'
import { currentActor, newId, nowIso, platformDb, tenantId, tx } from '../db.ts'
import { assertMayPublish } from '../governance.ts'
import { canonical, PlatformError, ref, sha256 } from './core.ts'
import { assertEditable, changesetItems, getChangeset } from './changesets.ts'
import { type Backfill, computePlan } from './plan.ts'
import { placeholders } from './checks.ts'
import { buildSnapshot, latestSnapshot, snapshotCache } from './snapshots.ts'
import { audit } from './audit.ts'

// ---------- Apply ----------

export function dependencyEdges(d: ComponentDef): { type: ComponentType; key: string; kind: 'contains' | 'references' }[] {
  const f = (object: string, field: string) => ({ type: 'field' as const, key: `${object}.${field}`, kind: 'references' as const })
  switch (d.type) {
    case 'object': return []
    case 'field': return [{ type: 'object', key: d.object, kind: 'contains' }, ...(d.lookup_object ? [{ type: 'object' as const, key: d.lookup_object, kind: 'references' as const }] : [])]
    case 'form': return [{ type: 'object', key: d.object, kind: 'contains' }, ...d.sections.flatMap((s) => s.fields.map((p) => f(d.object, p.field)))]
    case 'list_view': return [{ type: 'object', key: d.object, kind: 'contains' }, ...d.columns.filter((c) => !(SYSTEM_FIELDS as readonly string[]).includes(c)).map((c) => f(d.object, c))]
    case 'validation_rule': {
      const c = compileWel(d.error_when)
      return [{ type: 'object', key: d.object, kind: 'contains' }, ...(c.ok ? c.refs.map((r) => f(d.object, r)) : [])]
    }
    case 'workflow': {
      const refs = new Set<string>([d.state_field])
      for (const t of d.transitions) {
        for (const r of t.required_fields ?? []) refs.add(r)
        if (t.code_check) refs.add(t.code_check.phone.split('.')[0])
        for (const src of [t.guard, ...(t.approval?.steps.map((s) => s.when) ?? [])]) {
          const c = src ? compileWel(src) : null
          if (c?.ok) for (const r of c.refs) refs.add(r)
        }
      }
      return [{ type: 'object', key: d.object, kind: 'contains' }, ...[...refs].filter((r) => !(SYSTEM_FIELDS as readonly string[]).includes(r)).map((r) => f(d.object, r))]
    }
    case 'automation': {
      const out: { type: ComponentType; key: string; kind: 'contains' | 'references' }[] = [{ type: 'object', key: d.object, kind: 'contains' }]
      const welRefs = (src: string | undefined, object: string) => {
        const c = src ? compileWel(src) : null
        if (c?.ok) for (const r of c.refs) if (!(SYSTEM_FIELDS as readonly string[]).includes(r)) out.push(f(object, r))
      }
      welRefs(d.condition, d.object)
      for (const a of d.actions) {
        if (a.type === 'update_record' || a.type === 'create_record') {
          const target = a.type === 'create_record' ? a.object : d.object
          if (a.type === 'create_record') out.push({ type: 'object', key: a.object, kind: 'references' })
          for (const [k, v] of Object.entries(a.values)) {
            out.push(f(target, k))
            if ('wel' in v) welRefs(v.wel, d.object)
          }
        }
        if (a.type === 'notify') out.push({ type: 'notification', key: `${d.object}.${a.notification}`, kind: 'references' })
      }
      const seen = new Set<string>()
      return out.filter((e) => !seen.has(e.type + e.key) && !!seen.add(e.type + e.key))
    }
    case 'app': return d.objects.map((o) => ({ type: 'object' as const, key: o, kind: 'references' as const }))
    case 'notification':
      return [{ type: 'object', key: d.object, kind: 'contains' }, ...[...new Set([...placeholders(d.title), ...placeholders(d.body)])].filter((r) => r !== 'id').map((r) => f(d.object, r))]
    case 'report': {
      const refs = new Set<string>()
      if (d.measure.field) refs.add(d.measure.field)
      if (d.group_by) refs.add(d.group_by.field.split('.')[0])
      if (d.date_field) refs.add(d.date_field)
      const c = d.filter ? compileWel(d.filter) : null
      if (c?.ok) for (const r of c.refs) refs.add(r)
      return [{ type: 'object', key: d.object, kind: 'contains' }, ...[...refs].filter((r) => !(SYSTEM_FIELDS as readonly string[]).includes(r)).map((r) => f(d.object, r))]
    }
  }
}

export function applyChangeset(changesetId: string, planHash: string, acknowledged: string[]) {
  const cs = getChangeset(changesetId)
  assertEditable(cs)
  const plan = computePlan(changesetId)
  if (plan.status === 'invalid') throw new PlatformError(422, 'PLAN_INVALID', 'This changeset has errors and cannot be published.', { issues: plan.errors })
  if (plan.status === 'empty') throw new PlatformError(422, 'PLAN_EMPTY', 'There is nothing to publish.')
  if (plan.plan_hash !== planHash) throw new PlatformError(409, 'PLAN_DRIFT', 'The configuration changed since this plan was made.', { remediation: 'Review the new plan and publish again.' })
  const missing = plan.warnings.filter((w) => !acknowledged.includes(w.id))
  if (missing.length) throw new PlatformError(422, 'WARNINGS_NOT_ACKNOWLEDGED', 'Every warning must be acknowledged before publishing.', { issues: missing })
  // The organisation's publishing rules: review before publishing, change freezes (Bible §37.5).
  assertMayPublish(cs, plan)

  const items = new Map(changesetItems(changesetId).map((i) => [ref(i.component_type, i.key), i]))
  const d = platformDb()
  const at = nowIso()
  const seq = tx(() => {
    for (const e of plan.diff) {
      if (e.op === 'unchanged') continue
      const item = items.get(ref(e.type, e.key))
      const row = d.prepare('SELECT component_id, current_version, status FROM md_component WHERE tenant_id = ? AND component_type = ? AND key = ?').get(tenantId(), e.type, e.key) as
        | { component_id: string; current_version: number; status: string }
        | undefined
      if (e.op === 'delete') {
        d.prepare("UPDATE md_component SET status = 'deleted', updated_at = ? WHERE component_id = ?").run(at, row!.component_id)
        audit('component.delete', e.type, e.key, row!.current_version, null, changesetId, e.cascade ? { cascade: true } : null)
        if (e.type === 'workflow') withdrawPendingApprovals(e.key.split('.')[0], 'The workflow was deleted.')
        continue
      }
      const def = ComponentDef.parse(JSON.parse(item!.definition!))
      const json = canonical(def)
      const parent = def.type === 'object' || def.type === 'app' ? null : def.object
      let componentId = row?.component_id
      const version = (row?.current_version ?? 0) + 1
      if (!componentId) {
        componentId = newId('cmp')
        d.prepare('INSERT INTO md_component (component_id, tenant_id, component_type, key, namespace, parent, label, current_version, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
          componentId, tenantId(), def.type, e.key, namespaceOf(def.api_name), parent, def.label, version, 'published', currentActor().id, at, at,
        )
      }
      const versionId = newId('ver')
      d.prepare('INSERT INTO md_version (version_id, component_id, version_number, definition, definition_hash, schema_version, changeset_id, published_at, published_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
        versionId, componentId, version, json, sha256(json), SCHEMA_VERSION, changesetId, at, currentActor().id,
      )
      if (row) d.prepare("UPDATE md_component SET current_version = ?, label = ?, status = 'published', updated_at = ? WHERE component_id = ?").run(version, def.label, at, componentId)
      for (const edge of dependencyEdges(def))
        d.prepare('INSERT OR IGNORE INTO md_dependency (from_version_id, to_type, to_key, dependency_kind) VALUES (?, ?, ?, ?)').run(versionId, edge.type, edge.key, edge.kind)
      const action = !row ? 'component.create' : row.status === 'deleted' ? 'component.restore' : 'component.update'
      audit(action, e.type, e.key, row?.current_version ?? null, version, changesetId, null)
    }
    for (const b of plan.backfills) backfill(b, changesetId)
    syncIndexes()
    const seq = buildSnapshot(changesetId)
    d.prepare("UPDATE md_changeset SET status = 'applied', plan = ?, plan_hash = ?, applied_at = ?, applied_by = ?, snapshot_seq = ? WHERE changeset_id = ?").run(
      JSON.stringify(plan), plan.plan_hash, at, currentActor().id, seq, changesetId,
    )
    if (cs.rollback_of) d.prepare('UPDATE md_changeset SET rolled_back_by = ? WHERE changeset_id = ?').run(changesetId, cs.rollback_of)
    audit('changeset.applied', null, null, null, null, changesetId, { title: cs.title, source: cs.source, snapshot_seq: seq, acknowledged })
    return seq
  })
  snapshotCache.delete(tenantId())
  // A new or changed formula applies to the records already there too.
  const recalc = new Set(plan.diff.filter((e) => e.type === 'field' && e.op !== 'delete' && e.op !== 'unchanged').map((e) => items.get(ref(e.type, e.key))?.definition).filter((x): x is string => !!x).map((x) => JSON.parse(x) as ComponentDef).filter((x): x is FieldDef => x.type === 'field' && (isCalculated(x) || !!x.scoring)).map((x) => x.object))
  for (const o of recalc) recalcFormulas(o, changesetId)
  return { snapshot_seq: seq, plan }
}

/** Close every waiting approval of an object; the records stay in the state they are in. */
export function withdrawPendingApprovals(object: string, comment: string) {
  const d = platformDb()
  const at = nowIso()
  const open = d.prepare("SELECT approval_id, step_index FROM wf_approval WHERE tenant_id = ? AND object = ? AND status = 'pending'").all(tenantId(), object) as { approval_id: string; step_index: number }[]
  for (const a of open) {
    d.prepare("UPDATE wf_approval SET status = 'withdrawn', decided_at = ? WHERE approval_id = ?").run(at, a.approval_id)
    d.prepare('INSERT INTO wf_decision (approval_id, step_index, action, comment, actor, at) VALUES (?, ?, ?, ?, ?, ?)').run(a.approval_id, a.step_index, 'withdrawn', comment, currentActor().id, at)
  }
}

/** Fill a newly required field's blanks with its default, with history rows (Bible §8.11). */
export function backfill(b: Backfill, changesetId: string) {
  const d = platformDb()
  const rows = d.prepare('SELECT id, data, system_version FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').all(tenantId(), b.object) as { id: string; data: string; system_version: number }[]
  const at = nowIso()
  for (const r of rows) {
    const data = JSON.parse(r.data) as Record<string, unknown>
    if (!isBlank(data[b.field])) continue
    data[b.field] = b.value
    d.prepare('UPDATE rec SET data = ?, system_version = ?, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND id = ?').run(JSON.stringify(data), r.system_version + 1, at, 'system:backfill', tenantId(), r.id)
    d.prepare('INSERT INTO rec_history (tenant_id, object, record_id, version, action, changes, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      tenantId(), b.object, r.id, r.system_version + 1, 'update', JSON.stringify({ [b.field]: [null, b.value], _changeset: changesetId }), 'system:backfill', at,
    )
  }
}

/** Work calculated fields out again on every record of an object, with history rows. */
export function recalcFormulas(object: string, changesetId: string) {
  const { snap } = latestSnapshot()
  const fields = fieldsOf(snap, object)
  const d = platformDb()
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const at = nowIso()
  tx(() => {
    const rows = d.prepare('SELECT id, data, system_version FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').all(tenantId(), object) as { id: string; data: string; system_version: number }[]
    for (const r of rows) {
      const before = JSON.parse(r.data) as Record<string, unknown>
      const after = applyFormulas(fields, before, null, today)
      const changes = Object.fromEntries(fields.filter((f) => isCalculated(f) && JSON.stringify(before[f.api_name] ?? null) !== JSON.stringify(after[f.api_name] ?? null)).map((f) => [f.api_name, [before[f.api_name] ?? null, after[f.api_name]]]))
      if (!Object.keys(changes).length) continue
      d.prepare('UPDATE rec SET data = ?, system_version = ?, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND id = ?').run(JSON.stringify(after), r.system_version + 1, at, 'system:formula', tenantId(), r.id)
      d.prepare('INSERT INTO rec_history (tenant_id, object, record_id, version, action, changes, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(tenantId(), object, r.id, r.system_version + 1, 'update', JSON.stringify({ ...changes, _changeset: changesetId }), 'system:formula', at)
    }
  })
}

export const INDEX_PREFIX = 'ix_hot_'

/**
 * Hybrid storage (Bible §8.9): hot, unique and lookup fields get a real SQLite expression index over the
 * record JSON, so filtering and uniqueness checks on them use an index. Other fields live only in the JSON.
 * The index key starts with the object, so one index per field name serves every object that has such a field
 * (two objects with a hot `mw__status` share `ix_hot_mw__status` instead of keeping two identical indexes).
 */
export const indexName = (fieldApiName: string) => `${INDEX_PREFIX}${fieldApiName}`.slice(0, 120)

/** Field indexes follow the published fields (made when a changeset is published, and at start-up). */
export function syncIndexes() {
  const d = platformDb()
  const wanted = new Map<string, string>()
  // Indexes are shared by every customer, so they follow the published fields of all of them.
  const all = d.prepare(
    `SELECT v.definition FROM md_component c JOIN md_version v ON v.component_id = c.component_id AND v.version_number = c.current_version
     WHERE c.component_type = 'field' AND c.status = 'published'`,
  ).all() as { definition: string }[]
  for (const row of all) {
    const f = JSON.parse(row.definition) as ComponentDef
    if (f.type !== 'field') continue
    if (!(f.hot || f.unique || f.datatype === 'lookup')) continue
    // api_names are validated as [a-z0-9_], so they are safe inside identifiers and JSON paths.
    const name = indexName(f.api_name)
    wanted.set(name, `CREATE INDEX IF NOT EXISTS "${name}" ON rec (tenant_id, object, json_extract(data, '$.${f.api_name}')) WHERE deleted_at IS NULL`)
  }
  const existing = (d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'ix_hot_%'").all() as { name: string }[]).map((r) => r.name)
  for (const n of existing) if (!wanted.has(n)) d.exec(`DROP INDEX IF EXISTS "${n}"`)
  for (const sql of wanted.values()) d.exec(sql)
}

export function indexedFields(): string[] {
  return (platformDb().prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'ix_hot_%' ORDER BY name").all() as { name: string }[]).map((r) => r.name)
}
