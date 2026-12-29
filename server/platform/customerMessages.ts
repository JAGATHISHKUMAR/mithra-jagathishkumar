/**
 * Messages to customers (Bible Ch.19): a notification may also go to the phone number or e-mail address kept on the
 * record itself, e.g. a borrower's reminder or a delivery customer's "on the way".
 *
 * Rules, all enforced here (the screens only explain them):
 * - Only when the record's consent tick box is ticked (the registry requires one).
 * - Never to an address that has asked to stop. Every message carries a link to stop (a signed token, so the page
 *   needs no sign-in); outside test delivery ("log" providers) the server must know its public address (PUBLIC_URL)
 *   or nothing is sent, because a message without a way to stop must not go out.
 * - Normal messages wait for 09:00 India time when they would arrive between 21:00 and 09:00; urgent ones go at
 *   once. At most CUSTOMER_DAILY_LIMIT normal messages to one address a day; the same message about the same
 *   record is not repeated within ten minutes.
 * - Never from a sandbox.
 * SMS sender registration (DLT) and WhatsApp template approval are the operator's paperwork with the provider; this
 * code does not do them.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Channel, NotificationDef } from '../../shared/metadata.ts'
import type { RecordData } from '../../shared/records.ts'
import { newId, nowIso, platformDb, tenantId } from './db.ts'
import { dltRequired, providerOf, quietUntil, type OutTpl } from './channels.ts'
import { PlatformError, recordAudit } from './registry.ts'

export const CUSTOMER_QUIET = { from: '21:00', to: '09:00' }
export const CUSTOMER_DAILY_LIMIT = 5
const DEDUP_MINUTES = 10
const env = (k: string) => (process.env[k] ?? '').trim()

// ---------- Stop links ----------

let key: Buffer | null = null
/** The key that signs stop links: OPTOUT_SECRET, or made once and kept in the database. */
function optoutKey(): Buffer {
  if (key) return key
  const fromEnv = env('OPTOUT_SECRET')
  if (fromEnv) return (key = Buffer.from(fromEnv, 'utf8'))
  const d = platformDb()
  const row = d.prepare("SELECT value FROM server_setting WHERE name = 'optout_key'").get() as { value: string } | undefined
  if (row) return (key = Buffer.from(row.value, 'base64url'))
  const made = randomBytes(32)
  d.prepare("INSERT INTO server_setting (name, value) VALUES ('optout_key', ?)").run(made.toString('base64url'))
  return (key = made)
}

const mac = (payload: string) => createHmac('sha256', optoutKey()).update(payload).digest().subarray(0, 18).toString('base64url')

export function optoutToken(tenant: string, address: string): string {
  const payload = Buffer.from(JSON.stringify([tenant, address]), 'utf8').toString('base64url')
  return `${payload}.${mac(payload)}`
}

function readToken(token: string): { tenant: string; address: string } {
  const [payload, sig] = token.split('.')
  const bad = () => new PlatformError(404, 'LINK_NOT_VALID', 'This link is not valid. Copy the whole link from the message.')
  if (!payload || !sig) throw bad()
  const want = Buffer.from(mac(payload))
  const got = Buffer.from(sig)
  if (want.length !== got.length || !timingSafeEqual(want, got)) throw bad()
  try {
    const [tenant, address] = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as [string, string]
    if (typeof tenant !== 'string' || typeof address !== 'string') throw bad()
    return { tenant, address }
  } catch {
    throw bad()
  }
}

const mask = (s: string) => (s.includes('@') ? s.replace(/^(.).*(@.*)$/, '$1•••$2') : `${s.slice(0, 3)}•••${s.slice(-2)}`)
const orgName = (tenant: string) => (platformDb().prepare('SELECT name FROM tenant WHERE tenant_id = ?').get(tenant) as { name: string } | undefined)?.name ?? 'this organisation'

/** What the stop page shows: who is sending, to which (masked) address, and whether it has already stopped. */
export function optoutInfo(token: string) {
  const { tenant, address } = readToken(token)
  return { organisation: orgName(tenant), address: mask(address), stopped: isOptedOut(address, tenant) }
}

/** Stop all messages from this organisation to this address. Repeating it is harmless. */
export function optOut(token: string) {
  const { tenant, address } = readToken(token)
  const d = platformDb()
  d.prepare('INSERT OR IGNORE INTO ntf_optout (tenant_id, address, created_at) VALUES (?, ?, ?)').run(tenant, address, nowIso())
  // Anything still waiting to go to this address is dropped.
  d.prepare("UPDATE ntf_outbox SET status = 'failed', error = 'The customer asked to stop these messages.' WHERE tenant_id = ? AND to_addr = ? AND status IN ('queued', 'digest')").run(tenant, address)
  return { organisation: orgName(tenant), address: mask(address), stopped: true }
}

/** Let messages go to this address again (an admin, when the customer asks to start again). */
export function optIn(address: string) {
  const r = platformDb().prepare('DELETE FROM ntf_optout WHERE tenant_id = ? AND address = ?').run(tenantId(), normalise(address))
  if (!r.changes) throw new PlatformError(404, 'NOT_STOPPED', 'That address has not asked to stop. Type it exactly as it is on the record.')
  recordAudit('customer.messages_restarted', { address: mask(normalise(address)) })
}

export function isOptedOut(address: string, tenant = tenantId()): boolean {
  return !!platformDb().prepare('SELECT 1 FROM ntf_optout WHERE tenant_id = ? AND address = ?').get(tenant, address)
}

export function optouts() {
  const rows = platformDb().prepare('SELECT address, created_at FROM ntf_optout WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 500').all(tenantId()) as { address: string; created_at: string }[]
  return { optouts: rows.map((r) => ({ address: mask(r.address), created_at: r.created_at })) }
}

// ---------- Sending ----------

const normalise = (s: string) => (s.includes('@') ? s.trim().toLowerCase() : s.replace(/[\s()-]/g, ''))

export type CustomerOutcome = { queued: number; skipped: string | null }

/** Queue the customer's copy of a filled-in message. Says why when nothing is queued. */
export function queueCustomer(def: NotificationDef, record: { id: string; data: RecordData }, title: string, body: string, now = Date.now(), tpl: OutTpl = {}): CustomerOutcome {
  const c = def.recipients.contact
  if (!c) return { queued: 0, skipped: null }
  const d = platformDb()
  const skip = (why: string): CustomerOutcome => ({ queued: 0, skipped: why })
  if (d.prepare('SELECT 1 FROM sandbox WHERE tenant_id = ?').get(tenantId())) return skip('this is the sandbox, which never messages customers')
  if (record.data[c.consent_field] !== true) return skip('the customer has not agreed to messages')
  const raw = record.data[c.field]
  if (typeof raw !== 'string' || !raw.trim()) return skip('the record has no address for the customer')
  const to = normalise(raw)
  if (isOptedOut(to)) return skip('the customer asked to stop these messages')
  const isEmail = to.includes('@')
  const channels = (def.channels ?? []).filter((ch): ch is Channel => (isEmail ? ch === 'email' : ch === 'sms' || ch === 'whatsapp'))
  // SMS to an Indian number goes only from a DLT-registered text when the server requires it.
  const ready = channels.filter((ch) => providerOf(ch) && !(ch === 'sms' && dltRequired(to) && !tpl.sms))
  if (!ready.length && channels.includes('sms') && dltRequired(to) && !tpl.sms) return skip('SMS to Indian numbers needs a DLT-registered text, and this message has none')
  if (!ready.length) return skip(`${channels.map((ch) => (ch === 'email' ? 'e-mail' : ch === 'sms' ? 'SMS' : 'WhatsApp')).join(' and ') || 'no channel'} is not set up on this server`)
  const publicUrl = env('PUBLIC_URL').replace(/\/$/, '')
  if (!publicUrl && ready.some((ch) => providerOf(ch) !== 'log')) return skip('the server has no PUBLIC_URL, so a message could not carry its link to stop')
  const user = `contact:${record.id}`
  const source = `${def.object}.${def.api_name}`
  const since = new Date(now - DEDUP_MINUTES * 60_000).toISOString()
  if (d.prepare('SELECT 1 FROM ntf_outbox WHERE tenant_id = ? AND user_id = ? AND source = ? AND to_addr = ? AND subject = ? AND created_at >= ? LIMIT 1').get(tenantId(), user, source, to, title.slice(0, 200), since))
    return skip('the customer already had this message in the last ten minutes')
  if (def.urgency === 'normal') {
    const day = new Date(now - 86_400_000).toISOString()
    const n = (d.prepare("SELECT COUNT(*) AS n FROM ntf_outbox WHERE tenant_id = ? AND to_addr = ? AND user_id LIKE 'contact:%' AND urgency = 'normal' AND created_at >= ?").get(tenantId(), to, day) as { n: number }).n
    if (n >= CUSTOMER_DAILY_LIMIT) return skip(`the customer already had ${CUSTOMER_DAILY_LIMIT} messages today`)
  }
  const stop = `${publicUrl || '(test delivery)'}/optout/${optoutToken(tenantId(), to)}`
  const text = `${body}\n\n— ${orgName(tenantId())}. To stop these messages: ${stop}`
  const due = def.urgency === 'urgent' ? now : (quietUntil(CUSTOMER_QUIET, now) ?? now)
  const withStop = (t: string) => t.replaceAll('{stop_link}', stop)
  for (const ch of ready) {
    const own = ch === 'sms' && tpl.sms ? { sms: { ...tpl.sms, text: withStop(tpl.sms.text) } } : ch === 'whatsapp' && tpl.whatsapp ? { whatsapp: { ...tpl.whatsapp, variables: tpl.whatsapp.variables.map(withStop) } } : null
    d.prepare("INSERT INTO ntf_outbox (out_id, tenant_id, user_id, message_id, source, channel, to_addr, subject, body, link, urgency, status, attempts, created_at, due_at, tpl) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, ?, 'queued', 0, ?, ?, ?)")
      .run(newId('out'), tenantId(), user, source, ch, to, title.slice(0, 200), text.slice(0, 2000), def.urgency, new Date(now).toISOString(), new Date(due).toISOString(), own ? JSON.stringify(own) : null)
  }
  return { queued: ready.length, skipped: null }
}
