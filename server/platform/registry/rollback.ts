/** Rollback (Bible §7.7.2): a rollback is itself a changeset. */
import { type ComponentType } from '../../../shared/metadata.ts'
import { platformDb, tenantId } from '../db.ts'
import { loadComponents, PlatformError, ref } from './core.ts'
import { getChangeset, openChangeset, stage } from './changesets.ts'

// ---------- Rollback (Bible §7.7.2: a rollback is itself a changeset) ----------

export function createRollback(changesetId: string): string {
  const cs = getChangeset(changesetId)
  if (cs.status !== 'applied') throw new PlatformError(409, 'NOT_APPLIED', 'Only published changesets can be rolled back.')
  if (cs.rolled_back_by) throw new PlatformError(409, 'ALREADY_ROLLED_BACK', 'This changeset was already rolled back.')
  const d = platformDb()
  const touched = d
    .prepare("SELECT action, component_type, component_key, from_version, to_version FROM md_audit WHERE tenant_id = ? AND changeset_id = ? AND action LIKE 'component.%' ORDER BY audit_id")
    .all(tenantId(), changesetId) as { action: string; component_type: ComponentType; component_key: string; from_version: number | null; to_version: number | null }[]
  const later = d
    .prepare(
      `SELECT DISTINCT cs.title FROM md_audit a JOIN md_changeset cs ON cs.changeset_id = a.changeset_id
       WHERE a.tenant_id = ? AND cs.applied_at > ? AND a.action LIKE 'component.%' AND (a.component_type || ':' || a.component_key) IN (${touched.map(() => '?').join(',') || "''"})`,
    )
    .all(tenantId(), cs.applied_at, ...touched.map((t) => ref(t.component_type, t.component_key))) as { title: string }[]
  if (later.length)
    throw new PlatformError(409, 'ROLLBACK_SUPERSEDED', `Later changes touch the same components: ${later.map((l) => `"${l.title}"`).join(', ')}.`, { remediation: 'Roll those back first, newest first.' })

  const comps = loadComponents()
  const rbId = openChangeset(`Roll back: ${cs.title}`, 'rollback', changesetId)
  for (const t of touched) {
    const cur = comps.get(ref(t.component_type, t.component_key))!
    if (t.action === 'component.create') {
      stage(rbId, 'delete', t.component_type, t.component_key, null, cur.current_version)
    } else {
      const v = d
        .prepare('SELECT v.definition FROM md_version v JOIN md_component c ON c.component_id = v.component_id WHERE c.tenant_id = ? AND c.component_type = ? AND c.key = ? AND v.version_number = ?')
        .get(tenantId(), t.component_type, t.component_key, t.from_version) as { definition: string }
      stage(rbId, 'upsert', t.component_type, t.component_key, v.definition, cur.current_version)
    }
  }
  return rbId
}
