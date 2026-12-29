/**
 * An organisation's own names for the sign-in roles, e.g. "Branch manager" → "Area lead". Only names change:
 * the roles, their permissions and every workflow that names them stay as they are.
 */
import { z } from 'zod/v4'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { recordAudit } from './registry.ts'

export const ROLE_DEFAULTS = { org_admin: 'Org admin', branch_manager: 'Branch manager', head_office: 'Head office', hr: 'HR', field_officer: 'Field officer' } as const
export type RoleLabels = Record<keyof typeof ROLE_DEFAULTS, string>

const Name = z.string().trim().min(1, 'Give every role a name.').max(40)
export const RoleLabelsBody = z.object({ roles: z.object({ org_admin: Name, branch_manager: Name, head_office: Name.optional(), hr: Name.optional(), field_officer: Name }) })

export function roleLabels(): RoleLabels {
  const row = platformDb().prepare('SELECT roles FROM org_terms WHERE tenant_id = ?').get(tenantId()) as { roles: string } | undefined
  const saved = row ? (JSON.parse(row.roles) as Partial<RoleLabels>) : {}
  return { ...ROLE_DEFAULTS, ...saved }
}

export function setRoleLabels(given: Partial<RoleLabels>): RoleLabels {
  const before = roleLabels()
  // Names not sent keep what they were (older apps send only the first three roles).
  const roles: RoleLabels = { ...before, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v !== undefined)) }
  // Store only names that differ from the defaults, so a later change of a default still reaches this organisation.
  const own = Object.fromEntries(Object.entries(roles).filter(([k, v]) => ROLE_DEFAULTS[k as keyof RoleLabels] !== v))
  platformDb()
    .prepare('INSERT INTO org_terms (tenant_id, roles, changed_by, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET roles = excluded.roles, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
    .run(tenantId(), JSON.stringify(own), currentActor().id, nowIso())
  const after = roleLabels()
  const changed = Object.fromEntries(Object.keys(after).filter((k) => before[k as keyof RoleLabels] !== after[k as keyof RoleLabels]).map((k) => [k, { from: before[k as keyof RoleLabels], to: after[k as keyof RoleLabels] }]))
  if (Object.keys(changed).length) recordAudit('terms.roles.renamed', changed)
  return after
}
