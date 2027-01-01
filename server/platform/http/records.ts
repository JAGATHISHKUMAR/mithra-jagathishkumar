import { currentActor, tenantId } from '../db.ts'
/** Work across modules and the generated record API (Bible Ch.14). */
import { Router } from 'express'
import { z } from 'zod/v4'
import type { RecordData } from '../../../shared/records.ts'
import { attachFile, createRecord, deleteRecord, getRecord, listRecords, recordHistory, restoreRecord, updateRecord, visibleRecordCounts, type ListQuery } from '../data.ts'
import { PlatformError } from '../registry.ts'
import { assignRouter } from '../assign.ts'
import { planRouter } from '../plan.ts'
import { listWork } from '../work.ts'
import { idempotentRecord, rememberIdempotent } from '../apiKeys.ts'
import { p } from './util.ts'

export const recordsRoutes = Router()

// ---------- Work across modules ----------

/** Open work (and work finished today) from every module that declares field work: ?scope=me|team. */
recordsRoutes.use('/work/assign', assignRouter)
recordsRoutes.use('/work/plan', planRouter)
recordsRoutes.get('/work', (req, res) => {
  const scope = req.query.scope === 'team' ? 'team' : 'me'
  res.json(listWork(scope))
})

// ---------- Generated data API ----------

/** Records per object that the signed-in user may see. */
recordsRoutes.get('/records/counts', (_req, res) => res.json({ records_by_object: visibleRecordCounts() }))

recordsRoutes.get('/data/:object', (req, res) => res.json(listRecords(p(req.params.object), req.query as ListQuery)))

// A double tap, or a save sent again on a slow line: the same person, the same values, within a few seconds.
const justMade = new Map<string, { id: string; at: number }>()
const SAME_SAVE_MS = 5_000

/** The record as it was just made: not one that has been changed or deleted since. */
function untouched(object: string, id: string) {
  try {
    const r = getRecord(object, id).record
    return r.deleted_at || r.system_version !== 1 ? null : r
  } catch {
    return null
  }
}

/** What the save says, or null when it is too deeply nested to write out (the validation then refuses it). */
function saveKey(parts: unknown[]) {
  try {
    return JSON.stringify(parts)
  } catch {
    return null
  }
}

recordsRoutes.post('/data/:object', (req, res) => {
  const body = req.body
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new PlatformError(400, 'BAD_REQUEST', 'Send the record’s field values as a JSON object.')
  // Another system may send Idempotency-Key, so a retried create does not make a second record.
  const keyId = res.locals.apiKey as string | undefined
  const idem = keyId ? idempotentRecord(keyId, req.headers['idempotency-key']) : null
  if (idem?.record_id) {
    const again = getRecord(p(req.params.object), idem.record_id).record
    return void res.status(200).setHeader('Idempotent-Replayed', 'true').setHeader('ETag', `"${again.system_version}"`).json({ record: again })
  }
  // ?place= and ?vertical= file it somewhere other than its assignee's or creator's place (org/placing.ts).
  const placing = { place: typeof req.query.place === 'string' ? req.query.place : null, vertical: typeof req.query.vertical === 'string' ? req.query.vertical : null }
  const now = Date.now()
  for (const [k, v] of justMade) if (now - v.at > SAME_SAVE_MS) justMade.delete(k)
  const key = keyId ? null : saveKey([tenantId(), currentActor().id, req.originalUrl, body])
  const twin = key ? justMade.get(key) : undefined
  if (twin) {
    const again = untouched(p(req.params.object), twin.id)
    if (again) return void res.status(200).setHeader('ETag', `"${again.system_version}"`).json({ record: again })
  }
  const r = createRecord(p(req.params.object), body as RecordData, req.query.form ? p(req.query.form as string) : undefined, undefined, placing)
  if (key) justMade.set(key, { id: r.id, at: now })
  if (idem && keyId) rememberIdempotent(keyId, idem.idem, r.id)
  res.status(201).setHeader('ETag', `"${r.system_version}"`).json({ record: r })
})

recordsRoutes.get('/data/:object/:id', (req, res) => {
  const r = getRecord(p(req.params.object), p(req.params.id))
  res.setHeader('ETag', `"${r.record.system_version}"`)
  res.json(r)
})

recordsRoutes.patch('/data/:object/:id', (req, res) => {
  const ifMatch = req.headers['if-match']
  const expected = ifMatch ? Number(String(ifMatch).replace(/"/g, '')) : null
  if (expected !== null && !Number.isInteger(expected)) throw new PlatformError(400, 'BAD_IF_MATCH', 'If-Match must be the record’s system_version.')
  const r = updateRecord(p(req.params.object), p(req.params.id), (req.body ?? {}) as RecordData, expected, req.query.form ? p(req.query.form as string) : undefined)
  res.setHeader('ETag', `"${r.system_version}"`).json({ record: r })
})

recordsRoutes.delete('/data/:object/:id', (req, res) => {
  deleteRecord(p(req.params.object), p(req.params.id))
  res.status(204).end()
})

recordsRoutes.post('/data/:object/:id/attach', (req, res) => {
  const body = z.object({ field: z.string().max(60), file_id: z.string().max(80) }).safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { field, file_id }.')
  res.json({ record: attachFile(p(req.params.object), p(req.params.id), body.data.field, body.data.file_id) })
})
recordsRoutes.post('/data/:object/:id/restore', (req, res) => res.json({ record: restoreRecord(p(req.params.object), p(req.params.id)) }))

recordsRoutes.get('/data/:object/:id/history', (req, res) => res.json({ history: recordHistory(p(req.params.object), p(req.params.id)) }))
