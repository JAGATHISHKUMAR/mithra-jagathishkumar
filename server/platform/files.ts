/**
 * Field evidence (Bible §13.2): photos and signatures taken in MITHRA, kept per organisation. A record's photo or
 * signature field holds file ids; the server checks they exist, are the right kind and, when the field asks for it,
 * carry the device's position. Bytes are checked to really be an image, and are served only to the organisation.
 */
import { createHash } from 'node:crypto'
import { currentActor, nowIso, platformDb, tenantId, ulid } from './db.ts'
import { PlatformError } from './registry.ts'
import { storageUse } from './billing.ts'
import type { FieldDef } from '../../shared/metadata.ts'
import { FILE_ID } from '../../shared/records.ts'

export const MAX_FILE_BYTES = 3 * 1024 * 1024
const KINDS = ['photo', 'signature'] as const
export type FileKind = (typeof KINDS)[number]

export type FileInfo = {
  file_id: string
  kind: FileKind
  mime: string
  size: number
  lat: number | null
  lng: number | null
  accuracy_m: number | null
  captured_at: string | null
  uploaded_by: string
  uploaded_at: string
}

/** The image type the bytes really are, whatever the request said. */
function sniff(b: Buffer): string | null {
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

const num = (v: unknown, lo: number, hi: number) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null
}

export function saveFile(bytes: Buffer, q: Record<string, unknown>): FileInfo {
  const kind = String(q.kind ?? 'photo') as FileKind
  if (!KINDS.includes(kind)) throw new PlatformError(422, 'VALIDATION_FAILED', 'kind must be photo or signature.')
  if (!bytes.length) throw new PlatformError(422, 'FILE_EMPTY', 'The upload was empty.', { remediation: 'Take the photo again.' })
  if (bytes.length > MAX_FILE_BYTES) throw new PlatformError(413, 'FILE_TOO_LARGE', 'Photos can be at most 3 MB.', { remediation: 'MITHRA shrinks photos before sending them; update the app if this keeps happening.' })
  const mime = sniff(bytes)
  if (!mime) throw new PlatformError(415, 'FILE_TYPE', 'Only JPEG, PNG and WebP images can be attached.')
  // The plan's storage allowance is a hard limit (Bible §36.3).
  const store = storageUse(tenantId())
  if (store.limit_bytes !== null && store.used_bytes + bytes.length > store.limit_bytes)
    throw new PlatformError(507, 'STORAGE_FULL', `Storage for your organisation is full (${Math.round(store.used_bytes / 1048576)} of ${Math.round(store.limit_bytes / 1048576)} MB).`, { remediation: 'Ask your org admin: MITHRA can move the organisation to a plan with more storage.' })
  const lat = num(q.lat, -90, 90)
  const lng = num(q.lng, -180, 180)
  const located = lat !== null && lng !== null
  const at = typeof q.captured_at === 'string' && !Number.isNaN(new Date(q.captured_at).getTime()) ? new Date(q.captured_at).toISOString() : null
  const info: FileInfo = {
    file_id: `FIL-${ulid()}`,
    kind,
    mime,
    size: bytes.length,
    lat: located ? Math.round(lat * 1e6) / 1e6 : null,
    lng: located ? Math.round(lng * 1e6) / 1e6 : null,
    accuracy_m: located ? num(q.accuracy, 0, 100_000) : null,
    captured_at: at,
    uploaded_by: currentActor().id,
    uploaded_at: nowIso(),
  }
  platformDb()
    .prepare('INSERT INTO rec_file (tenant_id, file_id, kind, mime, size, sha256, bytes, lat, lng, accuracy_m, captured_at, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(tenantId(), info.file_id, kind, mime, info.size, createHash('sha256').update(bytes).digest('hex'), bytes, info.lat, info.lng, info.accuracy_m, info.captured_at, info.uploaded_by, info.uploaded_at)
  return info
}

const COLS = 'file_id, kind, mime, size, lat, lng, accuracy_m, captured_at, uploaded_by, uploaded_at'

export function fileInfo(id: string): FileInfo {
  const r = FILE_ID.test(id) ? (platformDb().prepare(`SELECT ${COLS} FROM rec_file WHERE tenant_id = ? AND file_id = ?`).get(tenantId(), id) as FileInfo | undefined) : undefined
  if (!r) throw new PlatformError(404, 'FILE_NOT_FOUND', 'That photo or signature does not exist.')
  return r
}

export function fileBytes(id: string): { mime: string; bytes: Uint8Array } {
  const r = FILE_ID.test(id) ? (platformDb().prepare('SELECT mime, bytes FROM rec_file WHERE tenant_id = ? AND file_id = ?').get(tenantId(), id) as { mime: string; bytes: Uint8Array } | undefined) : undefined
  if (!r) throw new PlatformError(404, 'FILE_NOT_FOUND', 'That photo or signature does not exist.')
  return r
}

/** Uploads no record or record history refers to are left from forms nobody saved: cleared after this long. */
export const ORPHAN_HOURS = 24

/** Delete abandoned uploads of the current organisation. Returns how many went. */
export function sweepOrphanFiles(now = Date.now()): number {
  const d = platformDb()
  const before = new Date(now - ORPHAN_HOURS * 3_600_000).toISOString()
  const old = d.prepare('SELECT file_id FROM rec_file WHERE tenant_id = ? AND uploaded_at < ?').all(tenantId(), before) as { file_id: string }[]
  if (!old.length) return 0
  const used = new Set<string>()
  const scan = (s: string | null) => { for (const m of (s ?? '').matchAll(/FIL-[0-9A-Z]{10,30}/g)) used.add(m[0]) }
  // Live, binned and historic values all count: a photo stays while any version of a record shows it.
  for (const r of d.prepare("SELECT data FROM rec WHERE tenant_id = ? AND data LIKE '%FIL-%'").all(tenantId()) as { data: string }[]) scan(r.data)
  for (const r of d.prepare("SELECT changes FROM rec_history WHERE tenant_id = ? AND changes LIKE '%FIL-%'").all(tenantId()) as { changes: string }[]) scan(r.changes)
  // Receipts on expense claims.
  for (const r of d.prepare('SELECT receipt_file FROM expense_claim WHERE tenant_id = ? AND receipt_file IS NOT NULL').all(tenantId()) as { receipt_file: string }[]) scan(r.receipt_file)
  let n = 0
  for (const f of old) if (!used.has(f.file_id)) n += Number(d.prepare('DELETE FROM rec_file WHERE tenant_id = ? AND file_id = ?').run(tenantId(), f.file_id).changes)
  return n
}

/** Server-only check of a photo or signature field's value. */
export function checkFiles(f: FieldDef, value: unknown): { field: string; code: string; message: string }[] {
  const ids = Array.isArray(value) ? (value as string[]) : [String(value)]
  const want: FileKind = f.datatype === 'signature' ? 'signature' : 'photo'
  const issues: { field: string; code: string; message: string }[] = []
  for (const id of ids) {
    const r = platformDb().prepare('SELECT kind, lat FROM rec_file WHERE tenant_id = ? AND file_id = ?').get(tenantId(), id) as { kind: string; lat: number | null } | undefined
    if (!r || r.kind !== want) issues.push({ field: f.api_name, code: 'FILE_NOT_FOUND', message: `${f.label}: one of the ${want === 'photo' ? 'photos' : 'signatures'} was not uploaded.` })
    else if (f.capture?.geotag_required && r.lat === null)
      issues.push({ field: f.api_name, code: 'GEOTAG_REQUIRED', message: `${f.label}: every photo must carry the device's location. Allow location and take it again.` })
  }
  return issues.slice(0, 1)
}
