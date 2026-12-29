/**
 * The content library: brochures, rate cards, product sheets, how-to guides and links the team needs in the field.
 *
 *   everyone            sees the items meant for their role, opens them; opening is recorded
 *   manager roles       (org admin, branch manager, head office, HR) add, change, pin and remove items, and see
 *                       who has opened each one ("seen by 7 of 12")
 * Files are PDFs or images, up to 10 MB, kept in their own table (field photos are swept after a day; these are not)
 * and counted in the plan's storage. Links must be https.
 */
import { createHash } from 'node:crypto'
import express, { Router } from 'express'
import { z } from 'zod/v4'
import { currentActor, newId, nowIso, platformDb, tenantId, tx, type Role } from './db.ts'
import { parse } from './auth.ts'
import { PlatformError, recordAudit } from './registry.ts'
import { storageUse } from './billing.ts'

export const MAX_LIBRARY_BYTES = 10 * 1024 * 1024
const ORPHAN_HOURS = 24
const FIELD_ROLES: Role[] = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer']
const MANAGERS: Role[] = ['org_admin', 'branch_manager', 'head_office', 'hr']

const isManager = () => MANAGERS.includes(currentActor().role as Role)
function needManager() {
  if (!isManager()) throw new PlatformError(403, 'FORBIDDEN', 'Only managers can change the library.', { remediation: 'Ask your manager to add or change it.' })
}
const notFound = () => new PlatformError(404, 'NOT_FOUND', 'That library item does not exist or is not shared with you.')

type ItemRow = { item_id: string; title: string; description: string | null; kind: 'file' | 'link'; file_id: string | null; url: string | null; roles: string; pinned: number; created_by: string; created_at: string; updated_at: string }

/** The file type the bytes really are, whatever the request said. */
function sniff(b: Buffer): string | null {
  if (b.length > 5 && b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf'
  if (b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  if (b.length > 12 && b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp'
  return null
}

const rolesOf = (r: ItemRow) => JSON.parse(r.roles) as Role[]
const meantForMe = (r: ItemRow) => {
  const roles = rolesOf(r)
  return isManager() || !roles.length || roles.includes(currentActor().role as Role)
}
const itemById = (id: string) => platformDb().prepare('SELECT * FROM library_item WHERE tenant_id = ? AND item_id = ? AND deleted_at IS NULL').get(tenantId(), id) as ItemRow | undefined

function audience(roles: Role[]) {
  const all = platformDb().prepare("SELECT user_id, role FROM app_user WHERE tenant_id = ? AND active = 1 AND role NOT IN ('super_admin', 'billing')").all(tenantId()) as { user_id: string; role: Role }[]
  return roles.length ? all.filter((u) => roles.includes(u.role)) : all
}

export function listLibrary() {
  const rows = (platformDb().prepare('SELECT * FROM library_item WHERE tenant_id = ? AND deleted_at IS NULL ORDER BY pinned DESC, updated_at DESC').all(tenantId()) as ItemRow[]).filter(meantForMe)
  const files = new Map((platformDb().prepare('SELECT file_id, name, mime, size FROM library_file WHERE tenant_id = ?').all(tenantId()) as { file_id: string; name: string; mime: string; size: number }[]).map((f) => [f.file_id, f]))
  const mine = new Map((platformDb().prepare('SELECT item_id, last_at FROM library_view WHERE tenant_id = ? AND user_id = ?').all(tenantId(), currentActor().id) as { item_id: string; last_at: string }[]).map((v) => [v.item_id, v.last_at]))
  const manager = isManager()
  const names = manager ? new Map((platformDb().prepare('SELECT user_id, display_name FROM app_user WHERE tenant_id = ?').all(tenantId()) as { user_id: string; display_name: string }[]).map((u) => [u.user_id, u.display_name])) : new Map<string, string>()
  return {
    can_manage: manager,
    roles: FIELD_ROLES,
    items: rows.map((r) => {
      const f = r.file_id ? files.get(r.file_id) : undefined
      let seen: { by: number; of: number; people: { name: string; at: string; count: number }[] } | null = null
      if (manager) {
        const who = new Set(audience(rolesOf(r)).map((u) => u.user_id))
        const views = (platformDb().prepare('SELECT user_id, last_at, count FROM library_view WHERE tenant_id = ? AND item_id = ? ORDER BY last_at DESC').all(tenantId(), r.item_id) as { user_id: string; last_at: string; count: number }[]).filter((v) => who.has(v.user_id))
        seen = { by: views.length, of: who.size, people: views.map((v) => ({ name: names.get(v.user_id) ?? 'Someone', at: v.last_at, count: v.count })) }
      }
      return {
        id: r.item_id,
        title: r.title,
        description: r.description,
        kind: r.kind,
        url: r.kind === 'link' ? r.url : null,
        file: f ? { id: f.file_id, name: f.name, mime: f.mime, size: f.size } : null,
        roles: rolesOf(r),
        pinned: !!r.pinned,
        updated_at: r.updated_at,
        opened_at: mine.get(r.item_id) ?? null,
        seen,
      }
    }),
  }
}

export function saveLibraryFile(bytes: Buffer, name: string) {
  needManager()
  if (!bytes.length) throw new PlatformError(422, 'FILE_EMPTY', 'The upload was empty.')
  if (bytes.length > MAX_LIBRARY_BYTES) throw new PlatformError(413, 'FILE_TOO_LARGE', 'Library files can be at most 10 MB.', { remediation: 'Compress the PDF, or share it as a link instead.' })
  const mime = sniff(bytes)
  if (!mime) throw new PlatformError(415, 'FILE_TYPE', 'Only PDF, JPEG, PNG and WebP files can go in the library.', { remediation: 'Save the document as a PDF, or add it as a link.' })
  const at = nowIso()
  const d = platformDb()
  // Files uploaded but never added to an item are removed after a day.
  d.prepare('DELETE FROM library_file WHERE tenant_id = ? AND created_at < ? AND file_id NOT IN (SELECT file_id FROM library_item WHERE tenant_id = ? AND file_id IS NOT NULL)').run(tenantId(), new Date(Date.now() - ORPHAN_HOURS * 3_600_000).toISOString(), tenantId())
  const store = storageUse(tenantId())
  if (store.limit_bytes !== null && store.used_bytes + bytes.length > store.limit_bytes)
    throw new PlatformError(507, 'STORAGE_FULL', `Storage for your organisation is full (${Math.round(store.used_bytes / 1048576)} of ${Math.round(store.limit_bytes / 1048576)} MB).`, { remediation: 'Remove old library items, or ask MITHRA about a plan with more storage.' })
  const clean = (name || 'document').replace(/[^\w .()-]+/g, '_').slice(0, 120) || 'document'
  const id = newId('LBF')
  d.prepare('INSERT INTO library_file (file_id, tenant_id, name, mime, size, sha256, bytes, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, tenantId(), clean, mime, bytes.length, createHash('sha256').update(bytes).digest('hex'), bytes, currentActor().id, at)
  return { id, name: clean, mime, size: bytes.length }
}

const Https = z.string().trim().max(2000).refine((u) => {
  try {
    return new URL(u).protocol === 'https:'
  } catch {
    return false
  }
}, 'Links must start with https://')
const ItemBody = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).nullish(),
  kind: z.enum(['file', 'link']),
  file_id: z.string().max(60).nullish(),
  url: Https.nullish(),
  roles: z.array(z.enum(FIELD_ROLES as [Role, ...Role[]])).max(5).default([]),
  pinned: z.boolean().default(false),
})

function checkTarget(b: { kind: 'file' | 'link'; file_id?: string | null; url?: string | null }, currentFile?: string | null) {
  if (b.kind === 'link') {
    if (!b.url) throw new PlatformError(422, 'VALIDATION_FAILED', 'Add the link.', { issues: [{ path: 'url', code: 'required', message: 'Add the link (https://…).' }] })
    return { file_id: null, url: b.url }
  }
  if (!b.file_id) throw new PlatformError(422, 'VALIDATION_FAILED', 'Choose a file.', { issues: [{ path: 'file_id', code: 'required', message: 'Choose a PDF or image.' }] })
  const f = platformDb().prepare('SELECT file_id FROM library_file WHERE tenant_id = ? AND file_id = ?').get(tenantId(), b.file_id)
  if (!f) throw new PlatformError(422, 'VALIDATION_FAILED', 'That file was not found; upload it again.', { issues: [{ path: 'file_id', code: 'not_found', message: 'Upload the file again.' }] })
  const used = platformDb().prepare('SELECT item_id FROM library_item WHERE tenant_id = ? AND file_id = ? AND deleted_at IS NULL').get(tenantId(), b.file_id)
  if (used && b.file_id !== currentFile) throw new PlatformError(409, 'FILE_IN_USE', 'That file already belongs to another library item.')
  return { file_id: b.file_id, url: null }
}

export function addLibraryItem(raw: unknown) {
  needManager()
  const b = parse(ItemBody, raw)
  const target = checkTarget(b)
  const at = nowIso()
  const id = newId('LIB')
  tx(() => {
    platformDb().prepare('INSERT INTO library_item (item_id, tenant_id, title, description, kind, file_id, url, roles, pinned, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, tenantId(), b.title, b.description || null, b.kind, target.file_id, target.url, JSON.stringify(b.roles), b.pinned ? 1 : 0, currentActor().id, at, at)
    recordAudit('library.added', { item: id, title: b.title, kind: b.kind })
  })
  return { id }
}

export function updateLibraryItem(id: string, raw: unknown) {
  needManager()
  const r = itemById(id)
  if (!r) throw notFound()
  const b = parse(ItemBody, raw)
  const target = checkTarget(b, r.file_id)
  tx(() => {
    platformDb().prepare('UPDATE library_item SET title = ?, description = ?, kind = ?, file_id = ?, url = ?, roles = ?, pinned = ?, updated_at = ? WHERE item_id = ?').run(b.title, b.description || null, b.kind, target.file_id, target.url, JSON.stringify(b.roles), b.pinned ? 1 : 0, nowIso(), id)
    // A replaced file is no longer needed.
    if (r.file_id && r.file_id !== target.file_id) platformDb().prepare('DELETE FROM library_file WHERE tenant_id = ? AND file_id = ?').run(tenantId(), r.file_id)
    recordAudit('library.changed', { item: id, title: b.title })
  })
  return { id }
}

export function removeLibraryItem(id: string) {
  needManager()
  const r = itemById(id)
  if (!r) throw notFound()
  tx(() => {
    platformDb().prepare('UPDATE library_item SET deleted_at = ? WHERE item_id = ?').run(nowIso(), id)
    if (r.file_id) platformDb().prepare('DELETE FROM library_file WHERE tenant_id = ? AND file_id = ?').run(tenantId(), r.file_id)
    recordAudit('library.removed', { item: id, title: r.title })
  })
  return { removed: id }
}

/** Records that the signed-in person opened the item; returns where it is. */
export function openLibraryItem(id: string) {
  const r = itemById(id)
  if (!r || !meantForMe(r)) throw notFound()
  const at = nowIso()
  platformDb().prepare('INSERT INTO library_view (tenant_id, item_id, user_id, first_at, last_at, count) VALUES (?, ?, ?, ?, ?, 1) ON CONFLICT (tenant_id, item_id, user_id) DO UPDATE SET last_at = excluded.last_at, count = count + 1').run(tenantId(), id, currentActor().id, at, at)
  return r.kind === 'link' ? { kind: 'link' as const, url: r.url } : { kind: 'file' as const, file_id: r.file_id }
}

export function libraryFile(fileId: string) {
  const f = platformDb().prepare('SELECT file_id, name, mime, bytes FROM library_file WHERE tenant_id = ? AND file_id = ?').get(tenantId(), fileId) as { file_id: string; name: string; mime: string; bytes: Uint8Array } | undefined
  if (!f) throw notFound()
  // Only someone the item is meant for (or a manager, who may be previewing a fresh upload) gets the bytes.
  const item = platformDb().prepare('SELECT * FROM library_item WHERE tenant_id = ? AND file_id = ? AND deleted_at IS NULL').get(tenantId(), fileId) as ItemRow | undefined
  if (!isManager() && (!item || !meantForMe(item))) throw notFound()
  return f
}

export const libraryRouter = Router()
libraryRouter.use((_req, _res, next) => {
  if (currentActor().id.startsWith('key:')) throw new PlatformError(403, 'FORBIDDEN', 'Keys for other systems cannot open the library.')
  next()
})
const p = (v: string | string[] | undefined) => String(Array.isArray(v) ? v[0] : v ?? '')
libraryRouter.get('/', (_req, res) => res.json(listLibrary()))
libraryRouter.post('/files', express.raw({ type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'], limit: MAX_LIBRARY_BYTES + 1 }), (req, res) => {
  if (!Buffer.isBuffer(req.body)) throw new PlatformError(415, 'FILE_TYPE', 'Send the file itself as the body, as application/pdf or an image type.')
  res.status(201).json({ file: saveLibraryFile(req.body, String(req.query.name ?? '')) })
})
libraryRouter.get('/files/:id', (req, res) => {
  const f = libraryFile(p(req.params.id))
  const headers: Record<string, string> = { 'Content-Type': f.mime, 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': `inline; filename="${f.name.replace(/"/g, '')}"` }
  if (f.mime.startsWith('image/')) headers['Content-Security-Policy'] = "default-src 'none'"
  res.set(headers)
  res.send(Buffer.from(f.bytes))
})
libraryRouter.post('/', (req, res) => res.status(201).json(addLibraryItem(req.body)))
libraryRouter.patch('/:id', (req, res) => res.json(updateLibraryItem(p(req.params.id), req.body)))
libraryRouter.delete('/:id', (req, res) => res.json(removeLibraryItem(p(req.params.id))))
libraryRouter.post('/:id/open', (req, res) => res.json(openLibraryItem(p(req.params.id))))
