/** The audit log: every configuration and people action, who did it and when. */
import { currentActor, nowIso, platformDb, tenantId } from '../db.ts'

export function audit(action: string, type: string | null, key: string | null, from: number | null, to: number | null, changesetId: string | null, detail: unknown) {
  platformDb()
    .prepare('INSERT INTO md_audit (tenant_id, actor, action, component_type, component_key, from_version, to_version, changeset_id, detail, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tenantId(), currentActor().id, action, type, key, from, to, changesetId, detail === null ? null : JSON.stringify(detail), nowIso())
}

export function recordAudit(action: string, detail: unknown) {
  audit(action, null, null, null, null, null, detail)
}

// ---------- Audit log ----------

export function auditLog(limit = 200) {
  return platformDb()
    .prepare(
      `SELECT a.audit_id, a.actor, COALESCE(u.display_name, CASE WHEN a.actor LIKE 'ai_builder:%' THEN 'AI Builder for ' || (SELECT display_name FROM app_user WHERE user_id = substr(a.actor, 12)) END) AS actor_name, a.action, a.component_type, a.component_key, a.from_version, a.to_version, a.changeset_id, a.detail, a.at, cs.title AS changeset_title
       FROM md_audit a LEFT JOIN md_changeset cs ON cs.changeset_id = a.changeset_id LEFT JOIN app_user u ON u.user_id = a.actor
       WHERE a.tenant_id = ? ORDER BY a.audit_id DESC LIMIT ?`,
    )
    .all(tenantId(), Math.min(Math.max(Number.isFinite(limit) ? Math.floor(limit) : 200, 1), 1000))
    .map((r) => ({ ...(r as Record<string, unknown>), detail: (r as { detail: string | null }).detail ? JSON.parse((r as { detail: string }).detail) : null }))
}
