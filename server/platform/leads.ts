/**
 * Sales leads from the field (Sourcing). A lead belongs to the person who captured it; the people who cover that
 * person see it and can move it on. Stored as the app's own JSON, so the screens stay the one place that shapes it.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { covers } from './people/common.ts'
import { PlatformError } from './registry.ts'

const Id = z.string().regex(/^LEAD-[A-Z0-9-]{1,40}$/)
const Lead = z.looseObject({
  id: Id,
  name: z.string().trim().min(1).max(120),
  phone: z.string().max(20),
  stage: z.string().min(1).max(40),
  location: z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }),
})

type Row = { lead_id: string; owner_user: string; data: string }
const byId = (id: string) => platformDb().prepare('SELECT lead_id, owner_user, data FROM lead WHERE tenant_id = ? AND lead_id = ?').get(tenantId(), id) as Row | undefined
const mayChange = (r: Row) => r.owner_user === currentActor().id || (currentActor().role !== 'field_officer' && covers(r.owner_user))

export const leadsRouter = Router()

leadsRouter.get('/', (_req, res) => {
  const rows = platformDb().prepare('SELECT lead_id, owner_user, data FROM lead WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 2000').all(tenantId()) as Row[]
  res.json({ leads: rows.filter(mayChange).map((r) => JSON.parse(r.data) as unknown) })
})

leadsRouter.put('/:id', (req, res) => {
  const body = Lead.safeParse(req.body)
  if (!body.success || body.data.id !== req.params.id) throw new PlatformError(422, 'VALIDATION_FAILED', 'This lead is missing its name, phone or place.')
  const data = JSON.stringify(body.data)
  if (data.length > 20_000) throw new PlatformError(413, 'TOO_LARGE', 'This lead has too much in it. Shorten the notes.')
  const old = byId(body.data.id)
  if (old && !mayChange(old)) throw new PlatformError(403, 'FORBIDDEN', 'This lead is someone else’s.')
  const at = nowIso()
  platformDb()
    .prepare('INSERT INTO lead (tenant_id, lead_id, owner_user, data, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, lead_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .run(tenantId(), body.data.id, currentActor().id, data, at, at)
  res.json({ saved: body.data.id })
})

leadsRouter.delete('/:id', (req, res) => {
  const old = byId(String(req.params.id))
  // Only the person who captured it takes it back.
  if (!old) throw new PlatformError(404, 'NOT_FOUND', 'That lead does not exist.')
  if (old.owner_user !== currentActor().id) throw new PlatformError(403, 'FORBIDDEN', 'Only the person who added this lead can remove it.')
  platformDb().prepare('DELETE FROM lead WHERE tenant_id = ? AND lead_id = ?').run(tenantId(), String(req.params.id))
  res.json({ deleted: req.params.id })
})
