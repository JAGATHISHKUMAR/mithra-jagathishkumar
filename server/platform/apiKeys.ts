/**
 * Keys for other systems (Bible Ch.12, inbound): an admin makes a key so another system (a loan system, an ERP)
 * can read records, or create and change them, through the same records API the app uses.
 *
 * - A key (`mik_…`) is shown once; only its SHA-256 is kept. It is limited to the record types chosen for it, and
 *   to reading, or reading and writing (create and change; never delete, never configuration, users or billing).
 * - It acts as "Key: <name>" with a manager's view of records (all of the organisation's records of those types),
 *   so rules, workflows, automations and history apply as for a person. Every change records the key.
 * - At most KEY_RATE_PER_MINUTE requests a minute per key. A create may carry an Idempotency-Key header: the same
 *   key again within a day returns the record made the first time instead of a second one.
 * - A key may be limited to one value of one field (its branch, region or partner): it then reads only those
 *   records, what it creates gets that value, and it cannot move a record out.
 * - Revoking takes effect at once. A suspended organisation's keys stop with it.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { Request } from 'express'
import { z } from 'zod/v4'
import { currentActor, newId, nowIso, platformDb, tenantId, type Actor } from './db.ts'
import { PlatformError, recordAudit } from './registry.ts'

export const KEY_PREFIX = 'mik_'
export const KEY_RATE_PER_MINUTE = 600
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

type KeyRow = { key_id: string; tenant_id: string; label: string; token_hash: string; hint: string; objects: string; access: 'read' | 'write'; created_by: string; created_at: string; last_used_at: string | null; revoked_at: string | null; row_limit: string | null }
type RowLimit = { field: string; value: string }
const view = (r: KeyRow) => ({ id: r.key_id, label: r.label, hint: r.hint, objects: JSON.parse(r.objects) as string[], access: r.access, limit: r.row_limit ? (JSON.parse(r.row_limit) as RowLimit) : null, created_at: r.created_at, last_used_at: r.last_used_at, revoked_at: r.revoked_at })

export const KeyBody = z.object({
  label: z.string().trim().min(2).max(80),
  objects: z.array(z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}$/)).min(1).max(50),
  access: z.enum(['read', 'write']),
  /**
   * Only the records where this field has this value, e.g. one branch: reads see only them, creates get the value,
   * and a change may not move a record out. Every chosen record type must have the field.
   */
  limit: z.object({ field: z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}$/), value: z.string().trim().min(1).max(200) }).optional(),
})

export function listKeys() {
  const rows = platformDb().prepare('SELECT * FROM api_key WHERE tenant_id = ? ORDER BY revoked_at IS NOT NULL, created_at DESC').all(tenantId()) as KeyRow[]
  return { keys: rows.map(view) }
}

/** Make a key. The key itself is returned this once. */
export function createKey(body: z.infer<typeof KeyBody>, knownObjects: string[], fieldNames: (object: string) => string[] = () => []) {
  const unknown = body.objects.filter((o) => !knownObjects.includes(o))
  if (unknown.length) throw new PlatformError(422, 'VALIDATION_FAILED', `${unknown.join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not published record types.`)
  if (body.limit) {
    // A record type without the field would be readable in full, so every one must have it.
    const without = body.objects.filter((o) => !fieldNames(o).includes(body.limit!.field))
    if (without.length) throw new PlatformError(422, 'KEY_LIMIT_FIELD', `${without.join(', ')} ${without.length === 1 ? 'has' : 'have'} no field ${body.limit.field}, so the key could not be kept to ${body.limit.value} there.`, { remediation: 'Choose record types that all have that field, or make a separate key for the others.' })
  }
  const token = `${KEY_PREFIX}${randomBytes(24).toString('base64url')}`
  const id = newId('key')
  platformDb()
    .prepare('INSERT INTO api_key (key_id, tenant_id, label, token_hash, hint, objects, access, created_by, created_at, row_limit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, tenantId(), body.label, sha256(token), `${token.slice(0, 8)}…`, JSON.stringify([...new Set(body.objects)]), body.access, currentActor().id, nowIso(), body.limit ? JSON.stringify(body.limit) : null)
  recordAudit('api_key.created', { id, label: body.label, objects: body.objects, access: body.access, limit: body.limit ?? null })
  return { key: view(platformDb().prepare('SELECT * FROM api_key WHERE key_id = ?').get(id) as KeyRow), token }
}

export function revokeKey(id: string) {
  const r = platformDb().prepare("UPDATE api_key SET revoked_at = ? WHERE tenant_id = ? AND key_id = ? AND revoked_at IS NULL").run(nowIso(), tenantId(), id)
  if (!r.changes) throw new PlatformError(404, 'KEY_NOT_FOUND', 'No such key, or it is already revoked.')
  recordAudit('api_key.revoked', { id })
}

// ---------- Using a key ----------

const window = new Map<string, { minute: number; n: number }>()

/** What a key may call: records of its types; reading always, creating and changing with write access. */
function allowed(r: KeyRow, method: string, path: string): string | null {
  const m = /^\/data\/([a-z0-9_]+)(?:\/([^/]+))?$/.exec(path)
  if (!m) return 'A key can only use the records API (/api/v1/data/…).'
  const [, object, id] = m
  if (!(JSON.parse(r.objects) as string[]).includes(object)) return `This key is not allowed to use ${object}.`
  if (method === 'GET') return null
  if (r.access !== 'write') return 'This key can only read.'
  if (method === 'POST' && !id) return null
  if (method === 'PATCH' && id) return null
  return 'A key can create and change records, but not delete them.'
}

/** The actor for a request signed with a key, after checking its scope and rate. Throws when refused. */
export function actorForKey(token: string, req: Request): Actor & { key_id: string } {
  const r = platformDb().prepare('SELECT * FROM api_key WHERE token_hash = ?').get(sha256(token)) as KeyRow | undefined
  if (!r || r.revoked_at) throw new PlatformError(401, 'KEY_NOT_VALID', 'This key is not valid or has been revoked.', { remediation: 'Ask the organisation admin for a new key.' })
  const why = allowed(r, req.method, req.path)
  if (why) throw new PlatformError(403, 'KEY_SCOPE', why)
  const minute = Math.floor(Date.now() / 60_000)
  const w = window.get(r.key_id)
  if (w && w.minute === minute && w.n >= KEY_RATE_PER_MINUTE) throw new PlatformError(429, 'RATE_LIMITED', `At most ${KEY_RATE_PER_MINUTE} requests a minute per key.`, { remediation: 'Wait a minute and try again.' })
  window.set(r.key_id, w && w.minute === minute ? { minute, n: w.n + 1 } : { minute, n: 1 })
  const now = nowIso()
  // Written at most once a minute per key.
  if (!r.last_used_at || r.last_used_at.slice(0, 16) !== now.slice(0, 16)) platformDb().prepare('UPDATE api_key SET last_used_at = ? WHERE key_id = ?').run(now, r.key_id)
  const lim = r.row_limit ? (JSON.parse(r.row_limit) as RowLimit) : null
  return { id: `key:${r.key_id}`, name: `Key: ${r.label}`, role: 'branch_manager', tenant_id: r.tenant_id, person_object: null, person_record_id: null, key_id: r.key_id, key_limit: lim ? { ...lim, objects: JSON.parse(r.objects) as string[] } : null }
}

// ---------- Idempotent creates ----------

const IdemKey = z.string().trim().min(1).max(200)
/** The record made earlier with this Idempotency-Key by this key (within a day), if any. */
export function idempotentRecord(keyId: string, raw: unknown): { idem: string; record_id: string | null } | null {
  const p = IdemKey.safeParse(raw)
  if (!p.success) return null
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const row = platformDb().prepare('SELECT record_id FROM api_idem WHERE key_id = ? AND idem = ? AND created_at >= ?').get(keyId, p.data, since) as { record_id: string } | undefined
  return { idem: p.data, record_id: row?.record_id ?? null }
}
export function rememberIdempotent(keyId: string, idem: string, recordId: string) {
  platformDb().prepare('INSERT OR REPLACE INTO api_idem (key_id, idem, record_id, created_at) VALUES (?, ?, ?, ?)').run(keyId, idem, recordId, nowIso())
  platformDb().prepare('DELETE FROM api_idem WHERE created_at < ?').run(new Date(Date.now() - 2 * 86_400_000).toISOString())
}

export const keyName = (id: string) => (platformDb().prepare('SELECT label FROM api_key WHERE key_id = ?').get(id) as { label: string } | undefined)?.label
