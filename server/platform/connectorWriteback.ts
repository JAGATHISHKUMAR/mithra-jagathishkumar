/**
 * Write-back: changes made in MITHRA sent to the other system in its own format (a visit's outcome to the CRM, a
 * customer's new phone to SAP). Each connector says which MITHRA fields go to which of their fields (paths like
 * properties.phone or data[0].Phone), JSON or XML, and the addresses to update ({id}: the record's ID there) and,
 * optionally, to create. It signs in like the connector's pull.
 *
 * - Changes the connector itself brought in are never sent back (no echo).
 * - Queued in the change's transaction (a change rolled back sends nothing), sent from an outbox: the record as it
 *   is when sent, retried after 1, 5 and 30 minutes and 2 hours when the other system is down or busy (429), then
 *   marked failed. A refusal (4xx) fails at once with its reason; admins can send it again.
 * - A record made in MITHRA and created there gets their new ID back in its match field.
 */
import { Router } from 'express'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { onRecordEvent } from './automation.ts'
import { toXml, decodePayload } from './connectorFormats.ts'
import { at, byId, forgetToken, pullOf, PullError, signIn, writebackOf, type Row, type Writeback } from './connectors.ts'
import { updateRecord } from './data.ts'
import { actorStore, asTenant, newId, nowIso, platformDb, SYSTEM_ACTOR, tenantId } from './db.ts'
import { httpCall, WEBHOOK_RETRIES_MIN } from './webhooks.ts'
import { fieldsOf } from '../../shared/metadata.ts'

type Kind = 'create' | 'update'
type OutboxRow = { tenant_id: string; outbox_id: string; connector_id: string; record_id: string; kind: Kind; status: 'queued' | 'sent' | 'failed' | 'cancelled'; attempts: number; next_at: string; last_status: number | null; last_error: string | null; created_at: string; sent_at: string | null }

const blank = (v: unknown) => v === undefined || v === null || v === ''
const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

/** Queue a write-back for every connector that wants this change. */
onRecordEvent((e) => {
  const rows = platformDb().prepare('SELECT * FROM connector WHERE tenant_id = ? AND object = ? AND active = 1 AND writeback IS NOT NULL').all(e.tenant, e.object) as Row[]
  for (const c of rows) {
    if (e.by === `system:connector:${c.connector_id}`) continue
    const w = writebackOf(c)
    if (!w || !e.after) continue
    const theirId = e.after[c.match_field]
    let kind: Kind | null = null
    if (blank(theirId)) {
      // Not there yet: added when the connector creates records there.
      if (w.on.includes('created') && w.create) kind = 'create'
    } else if (w.on.includes('updated') && (e.kind === 'updated' ? w.fields.some((f) => !same(e.before?.[f.from], e.after?.[f.from])) : w.on.includes('created'))) kind = 'update'
    if (!kind) continue
    // One waiting write-back per record is enough: it sends the record as it is then.
    const waiting = platformDb().prepare("SELECT 1 FROM connector_outbox WHERE connector_id = ? AND record_id = ? AND status = 'queued'").get(c.connector_id, e.record_id)
    if (waiting) continue
    platformDb()
      .prepare('INSERT INTO connector_outbox (tenant_id, outbox_id, connector_id, record_id, kind, status, attempts, next_at, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)')
      .run(e.tenant, newId('cwb'), c.connector_id, e.record_id, kind, 'queued', nowIso(), nowIso())
  }
})

/** Set a value at a path like properties.phone or data[0].Phone, making objects and lists on the way. */
export function setAt(obj: Record<string, unknown>, path: string, value: unknown) {
  const parts = path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)
  let cur: Record<string, unknown> | unknown[] = obj
  parts.forEach((p, i) => {
    const last = i === parts.length - 1
    const key: string | number = Array.isArray(cur) ? Number(p) : p
    if (last) return void ((cur as Record<string | number, unknown>)[key] = value)
    const nextIsIndex = /^\d+$/.test(parts[i + 1])
    const existing = (cur as Record<string | number, unknown>)[key]
    if (!existing || typeof existing !== 'object') (cur as Record<string | number, unknown>)[key] = nextIsIndex ? [] : {}
    cur = (cur as Record<string | number, unknown>)[key] as Record<string, unknown> | unknown[]
  })
  return obj
}

/** The body to send: the mapped fields of the record, in their shape, as JSON or XML. */
export function buildBody(w: Writeback, data: Record<string, unknown>) {
  const out: Record<string, unknown> = {}
  for (const f of w.fields) if (data[f.from] !== undefined) setAt(out, f.to, data[f.from])
  return w.format === 'xml' ? { body: toXml(w.xml_root, out), type: 'application/xml; charset=utf-8' } : { body: JSON.stringify(out), type: 'application/json' }
}

class Refused extends Error {}

async function send(c: Row, o: OutboxRow) {
  const w = writebackOf(c)
  const p = pullOf(c)
  if (!w || !p) throw new Refused('Write-back is no longer set up on this connector.')
  const rec = platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(c.tenant_id, o.record_id) as { data: string } | undefined
  if (!rec) throw new Refused('The record was removed in MITHRA.')
  const data = JSON.parse(rec.data) as Record<string, unknown>
  const theirId = data[c.match_field]
  const kind: Kind = blank(theirId) ? 'create' : 'update'
  if (kind === 'create' && !w.create) throw new Refused('The record has no ID there yet, and creating records there is not set up.')
  const { headers, address } = await signIn(c, p)
  const target = kind === 'update' ? w.update : w.create!
  const url = address(target.url.replace(/\{id\}/g, encodeURIComponent(String(theirId ?? ''))))
  const { body, type } = buildBody(w, data)
  const got = await httpCall(url, { method: target.method, headers: { ...headers, 'Content-Type': type, Accept: 'application/json, application/xml;q=0.9' }, body, maxBytes: 1_000_000 })
  if (got.status === 401 || got.status === 403) forgetToken(c.connector_id)
  if (got.status >= 200 && got.status < 300) {
    if (kind === 'create' && w.create) {
      let answer: unknown = null
      try {
        answer = got.body.length ? decodePayload(got.body, String(got.headers['content-type'] ?? '')) : null
      } catch {
        // No readable answer: their ID cannot be kept.
      }
      const newId = at(answer, w.create.id_path)
      if (blank(newId)) return { status: got.status, note: `Created there, but their answer has no ${w.create.id_path}; later changes cannot find it.` }
      // Kept as the connector, so this change is not sent back again.
      actorStore.run({ ...SYSTEM_ACTOR, id: `system:connector:${c.connector_id}`, name: c.name, tenant_id: c.tenant_id }, () => updateRecord(c.object, o.record_id, { [c.match_field]: String(newId) }, null))
    }
    return { status: got.status, note: null }
  }
  const reason = `${got.status}${got.body.length ? `: ${got.body.toString('utf8').slice(0, 200).replace(/\s+/g, ' ')}` : ''}`
  if (got.status === 408 || got.status === 429 || got.status >= 500 || got.status === 401 || got.status === 403) throw Object.assign(new Error(`They answered ${reason}`), { status: got.status })
  throw Object.assign(new Refused(`They refused it (${reason}).`), { status: got.status })
}

let running = false
/** Send the write-backs that are due, across organisations (run every 10 seconds by the server). */
export async function runWritebacks(now = Date.now()) {
  if (running) return 0
  running = true
  let n = 0
  try {
    const due = platformDb().prepare("SELECT o.* FROM connector_outbox o JOIN tenant t ON t.tenant_id = o.tenant_id WHERE o.status = 'queued' AND o.next_at <= ? AND t.status IN ('active', 'trial') ORDER BY o.next_at LIMIT 50").all(new Date(now).toISOString()) as OutboxRow[]
    for (const o of due) {
      n++
      const c = platformDb().prepare('SELECT * FROM connector WHERE connector_id = ?').get(o.connector_id) as Row | undefined
      const attempts = o.attempts + 1
      const finish = (status: OutboxRow['status'], code: number | null, error: string | null, next = o.next_at) =>
        platformDb().prepare('UPDATE connector_outbox SET status = ?, attempts = ?, last_status = ?, last_error = ?, next_at = ?, sent_at = ? WHERE outbox_id = ?').run(status, attempts, code, error, next, status === 'sent' ? nowIso() : null, o.outbox_id)
      if (!c || !c.active) {
        finish('cancelled', null, 'The connector was removed or switched off.')
        continue
      }
      try {
        const r = await asTenant(o.tenant_id, () => send(c, o))
        finish('sent', r.status, r.note)
      } catch (e) {
        const code = (e as { status?: number }).status ?? null
        const msg = e instanceof Error ? e.message : String(e)
        if (e instanceof Refused) finish('failed', code, msg)
        else if (e instanceof PullError || e instanceof Error) {
          const wait = WEBHOOK_RETRIES_MIN[attempts - 1]
          if (wait === undefined) finish('failed', code, `${msg} (gave up after ${attempts} tries)`)
          else finish('queued', code, msg, new Date(now + wait * 60_000).toISOString())
        }
      }
    }
  } finally {
    running = false
  }
  return n
}

// ---------- Admin: what was sent back ----------

export const writebackRouter = Router()

writebackRouter.get('/', (req, res) => {
  const connector = typeof req.query.connector === 'string' ? req.query.connector : null
  const rows = platformDb()
    .prepare(`SELECT * FROM connector_outbox WHERE tenant_id = ?${connector ? ' AND connector_id = ?' : ''} ORDER BY created_at DESC LIMIT 50`)
    .all(...(connector ? [tenantId(), connector] : [tenantId()])) as OutboxRow[]
  const { snap } = latestSnapshot()
  res.json({
    items: rows.map((o) => {
      const c = platformDb().prepare('SELECT object, name FROM connector WHERE connector_id = ?').get(o.connector_id) as { object: string; name: string } | undefined
      const rec = c ? (platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ?').get(o.tenant_id, o.record_id) as { data: string } | undefined) : undefined
      const nameField = c ? (fieldsOf(snap, c.object).find((f) => f.api_name === 'mw__name') ?? fieldsOf(snap, c.object).find((f) => f.datatype === 'text'))?.api_name : undefined
      return { ...o, connector: c?.name ?? 'Removed connector', record_label: rec && nameField ? String((JSON.parse(rec.data) as Record<string, unknown>)[nameField] ?? o.record_id) : o.record_id }
    }),
  })
})

/** Send a failed write-back again now. */
writebackRouter.post('/:id/resend', (req, res) => {
  const o = platformDb().prepare('SELECT * FROM connector_outbox WHERE tenant_id = ? AND outbox_id = ?').get(tenantId(), String(req.params.id)) as OutboxRow | undefined
  if (!o) throw new PlatformError(404, 'NOT_FOUND', 'No such write-back.')
  byId(o.connector_id)
  platformDb().prepare("UPDATE connector_outbox SET status = 'queued', attempts = 0, next_at = ?, last_error = NULL WHERE outbox_id = ?").run(nowIso(), o.outbox_id)
  recordAudit('connector.writeback_resent', { id: o.outbox_id, connector: o.connector_id })
  res.json({ queued: o.outbox_id })
})
