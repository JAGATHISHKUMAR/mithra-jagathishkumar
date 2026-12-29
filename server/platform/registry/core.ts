/** The error envelope every API answer uses, canonical JSON, and reading components from the registry. */
import { createHash } from 'node:crypto'
import { ComponentDef, type ComponentType, type PlatformIssue } from '../../../shared/metadata.ts'
import { platformDb, tenantId } from '../db.ts'

export class PlatformError extends Error {
  status: number
  code: string
  issues?: PlatformIssue[]
  remediation?: string
  constructor(status: number, code: string, message: string, extra: { issues?: PlatformIssue[]; remediation?: string } = {}) {
    super(message)
    this.status = status
    this.code = code
    this.issues = extra.issues
    this.remediation = extra.remediation
  }
}

export const LIMITS = { objects: 100, fieldsPerObject: 200, hotPerObject: 60 }
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
export const ref = (type: string, key: string) => `${type}:${key}`

/** Stable JSON: sorted keys, so equal definitions hash equally. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`)
      .join(',')}}`
  return JSON.stringify(v)
}

// ---------- Reading the registry ----------

export type ComponentRow = {
  component_id: string
  component_type: ComponentType
  key: string
  label: string
  status: 'published' | 'deleted'
  current_version: number
  parent: string | null
  namespace: string
  created_at: string
  updated_at: string
  definition: string
}
export type Component = Omit<ComponentRow, 'definition'> & { def: ComponentDef }

/** Every component with its current definition, deleted ones (tombstones) included. */
export function loadComponents(): Map<string, Component> {
  const rows = platformDb()
    .prepare(
      `SELECT c.component_id, c.component_type, c.key, c.label, c.status, c.current_version, c.parent, c.namespace, c.created_at, c.updated_at, v.definition
       FROM md_component c JOIN md_version v ON v.component_id = c.component_id AND v.version_number = c.current_version
       WHERE c.tenant_id = ? ORDER BY c.created_at, c.key`,
    )
    .all(tenantId()) as unknown as ComponentRow[]
  const out = new Map<string, Component>()
  for (const r of rows) {
    const { definition, ...rest } = r
    out.set(ref(r.component_type, r.key), { ...rest, def: JSON.parse(definition) as ComponentDef })
  }
  return out
}

export function componentVersions(type: string, key: string) {
  return platformDb()
    .prepare(
      `SELECT v.version_number, v.definition, v.changeset_id, v.published_at, v.published_by, cs.title AS changeset_title
       FROM md_version v JOIN md_component c ON c.component_id = v.component_id LEFT JOIN md_changeset cs ON cs.changeset_id = v.changeset_id
       WHERE c.tenant_id = ? AND c.component_type = ? AND c.key = ? ORDER BY v.version_number DESC`,
    )
    .all(tenantId(), type, key)
    .map((r) => ({ ...(r as Record<string, unknown>), definition: JSON.parse((r as { definition: string }).definition) }))
}

/** Components whose current published version depends on this one ("where used", Bible §37.4). */
export function dependents(type: string, key: string) {
  return platformDb()
    .prepare(
      `SELECT DISTINCT c.component_type AS type, c.key, c.label, d.dependency_kind AS kind
       FROM md_dependency d JOIN md_version v ON v.version_id = d.from_version_id
       JOIN md_component c ON c.component_id = v.component_id AND c.current_version = v.version_number
       WHERE c.tenant_id = ? AND c.status = 'published' AND d.to_type = ? AND d.to_key = ?
       ORDER BY c.component_type, c.key`,
    )
    .all(tenantId(), type, key) as { type: string; key: string; label: string; kind: string }[]
}
