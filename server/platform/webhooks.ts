/**
 * Outgoing webhooks (Bible Ch.12 integrations): an automation step "Send to another system" posts a signed JSON
 * event to one of the organisation's connections.
 *
 * - Connections (address and signing secret) are kept per organisation, outside the published metadata, so a
 *   secret never appears in a changeset, an export or the sandbox.
 * - Every delivery is signed: X-Mithra-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<body>")>,
 *   with X-Mithra-Delivery as an idempotency key. The receiver should check both and refuse old timestamps.
 * - Only https, and never to a private, loopback, link-local or reserved address: the address is checked when the
 *   connection is saved and again at the moment of connecting (so a DNS answer cannot be swapped in between).
 *   No redirects are followed. WEBHOOK_ALLOWED_HOSTS (host:port list) lets tests use a local http receiver.
 * - Sent from an outbox, retried after 1, 5 and 30 minutes and 2 hours, then marked failed; admins can send a
 *   failed one again.
 */
import { createHmac, randomBytes } from 'node:crypto'
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import http from 'node:http'
import https from 'node:https'
import net, { isIP, type LookupFunction } from 'node:net'
import tls from 'node:tls'
import { z } from 'zod/v4'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { PlatformError, recordAudit } from './registry.ts'

const env = (k: string) => (process.env[k] ?? '').trim()
export const WEBHOOK_RETRIES_MIN = [1, 5, 30, 120]
const MAX_ATTEMPTS = WEBHOOK_RETRIES_MIN.length + 1
const TIMEOUT_MS = 10_000

// ---------- Addresses ----------

/**
 * Everything an outgoing call must never reach: private, loopback, link-local, carrier-grade NAT, documentation,
 * multicast and reserved ranges, IPv4 and IPv6. net.BlockList also applies the IPv4 rules to IPv4-mapped IPv6
 * (::ffff:127.0.0.1, which a web address parser writes as ::ffff:7f00:1): a hand-written test missed that form and
 * let loopback and the cloud metadata address through.
 */
const NOT_PUBLIC = new net.BlockList()
for (const [base, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]] as const) NOT_PUBLIC.addSubnet(base, bits, 'ipv4')
// ::, ::1, unique-local, link-local, multicast, documentation, discard, and the ranges that carry an IPv4 address inside (NAT64, 6to4, Teredo).
for (const [base, bits] of [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8], ['2001:db8::', 32], ['100::', 64], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['2001::', 32]] as const) NOT_PUBLIC.addSubnet(base, bits, 'ipv6')

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip)
  return v !== 0 && !NOT_PUBLIC.check(ip, v === 4 ? 'ipv4' : 'ipv6')
}

/** Test-only plain-http hosts; never honoured in production. */
export const testHosts = () => (process.env.NODE_ENV === 'production' ? [] : env('WEBHOOK_ALLOWED_HOSTS').split(',').map((s) => s.trim()).filter(Boolean))

/** Why this address cannot be used, or null when it can. */
export function addressProblem(raw: string): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return 'That is not a web address.'
  }
  if (testHosts().includes(u.host)) return null
  // Spaces and control characters (a line break in an address) are never part of a real one.
  if (/[\p{Cc}\s]/u.test(raw.trim()) || raw.length > 2000) return 'That is not a web address.'
  if (u.protocol !== 'https:') return 'Use an https:// address.'
  if (u.username || u.password) return 'Put no user name or password in the address; the signature proves the message is from MITHRA.'
  // "localhost." (a trailing dot) is the same name; compare without it.
  const host = u.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '')
  if (isIP(host) && !isPublicAddress(host)) return 'That address is on a private or internal network.'
  if (/^(localhost|.*\.local|.*\.internal|.*\.localhost)$/i.test(host)) return 'That address is on a private or internal network.'
  // A name with no dot ("intranet", "metadata") is resolved through the server's own network, so it means somewhere internal.
  if (!isIP(host) && !host.includes('.')) return 'Use a full web address, like https://example.com/hook.'
  return null
}

/** DNS lookup that refuses private answers, used for the actual connection. */
const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (err, addresses) => {
    if (err) return callback(err, '', 4)
    const list = addresses as LookupAddress[]
    const bad = list.find((a) => !isPublicAddress(a.address))
    if (bad) return callback(Object.assign(new Error(`${hostname} points to a private or internal address.`), { code: 'EPRIVATE' }), '', 4)
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list)
    callback(null, list[0].address, list[0].family)
  })
}

// ---------- A fixed outgoing address (optional) ----------

/**
 * CONNECTOR_PROXY (http://[user:pass@]host:port) sends every outgoing call (webhooks, pulls, write-backs, SFTP)
 * through one proxy, so other systems can allow a single address. CONNECTOR_EGRESS_IP is that address, shown to
 * admins. Without them MITHRA connects directly from wherever it runs.
 */
export function egress() {
  const ip = env('CONNECTOR_EGRESS_IP')
  return { via_proxy: !!env('CONNECTOR_PROXY'), ip: ip || null }
}
function proxyOf(): URL | null {
  const p = env('CONNECTOR_PROXY')
  if (!p) return null
  const u = new URL(p)
  if (u.protocol !== 'http:') throw new Error('CONNECTOR_PROXY must be an http:// proxy address.')
  return u
}
const proxyAuth = (p: URL) => (p.username ? { 'Proxy-Authorization': `Basic ${Buffer.from(`${decodeURIComponent(p.username)}:${decodeURIComponent(p.password)}`).toString('base64')}` } : {})

/** Refuse a host whose DNS answer is private (the proxy resolves it again; it is checked here first). */
function checkHost(host: string): Promise<void> {
  if (isIP(host)) return isPublicAddress(host) ? Promise.resolve() : Promise.reject(new Error('That address is on a private or internal network.'))
  return new Promise((resolve, reject) => safeLookup(host, { all: true }, (err) => (err ? reject(err) : resolve())))
}

/** A raw TCP tunnel to host:port through the proxy (HTTP CONNECT), or a direct connection when there is none. */
export async function openTunnel(host: string, port: number, local = false): Promise<net.Socket> {
  const p = proxyOf()
  if (!local) await checkHost(host)
  if (!p) {
    return new Promise((resolve, reject) => {
      const s = net.connect({ host, port, ...(local ? {} : { lookup: safeLookup }) })
      s.setTimeout(TIMEOUT_MS, () => s.destroy(new Error(`No answer within ${TIMEOUT_MS / 1000} seconds.`)))
      s.once('connect', () => {
        s.setTimeout(0)
        resolve(s)
      })
      s.once('error', reject)
    })
  }
  return new Promise((resolve, reject) => {
    const req = http.request({ host: p.hostname, port: Number(p.port || 80), method: 'CONNECT', path: `${host}:${port}`, headers: { Host: `${host}:${port}`, ...proxyAuth(p) }, timeout: TIMEOUT_MS })
    req.on('connect', (res, socket, head) => {
      if (res.statusCode !== 200) {
        socket.destroy()
        return reject(new Error(`The outgoing proxy refused the connection (${res.statusCode}).`))
      }
      // Bytes the other end sent straight away (an SSH server's greeting) arrive with the proxy's answer.
      if (head?.length) socket.unshift(head)
      resolve(socket)
    })
    req.on('timeout', () => req.destroy(new Error('The outgoing proxy did not answer.')))
    req.on('error', reject)
    req.end()
  })
}

export type HttpAnswer = { status: number; headers: http.IncomingHttpHeaders; body: Buffer }

/**
 * Call another system with the protections webhooks have: https only (test hosts aside), never a private or
 * internal address, no redirects, a time limit and a size limit. Through CONNECTOR_PROXY when it is set.
 */
export async function httpCall(url: string, o: { method?: string; headers?: Record<string, string>; body?: string | Buffer; maxBytes?: number } = {}): Promise<HttpAnswer> {
  const problem = addressProblem(url)
  if (problem) throw new Error(problem)
  const u = new URL(url)
  const local = testHosts().includes(u.host)
  const p = proxyOf()
  const body = o.body === undefined ? undefined : Buffer.isBuffer(o.body) ? o.body : Buffer.from(o.body)
  const headers: Record<string, string> = { 'User-Agent': 'MITHRA-Connector/1', ...o.headers, ...(body ? { 'Content-Length': String(body.length) } : {}) }
  const max = o.maxBytes ?? 2_000_000
  const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
  let req: http.ClientRequest
  if (p && u.protocol === 'https:') {
    const raw = await openTunnel(u.hostname.replace(/^\[|\]$/g, ''), port, local)
    const secure = tls.connect({ socket: raw, servername: isIP(u.hostname) ? undefined : u.hostname })
    req = https.request(u, { method: o.method ?? 'GET', headers, timeout: TIMEOUT_MS, agent: false, createConnection: () => secure })
  } else if (p) {
    if (!local) await checkHost(u.hostname)
    req = http.request({ host: p.hostname, port: Number(p.port || 80), method: o.method ?? 'GET', path: u.toString(), headers: { ...headers, Host: u.host, ...proxyAuth(p) }, timeout: TIMEOUT_MS })
  } else {
    req = (u.protocol === 'https:' ? https : http).request(u, { method: o.method ?? 'GET', headers, timeout: TIMEOUT_MS, ...(local ? {} : { lookup: safeLookup }) })
  }
  return new Promise((resolve, reject) => {
    req.on('response', (res) => {
      const parts: Buffer[] = []
      let n = 0
      res.on('data', (c: Buffer) => {
        n += c.length
        if (n > max) req.destroy(new Error(`The answer is larger than ${Math.round(max / 1_000_000) || 1} MB.`))
        else parts.push(c)
      })
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(parts) }))
      res.on('error', reject)
    })
    req.on('timeout', () => req.destroy(new Error(`No answer within ${TIMEOUT_MS / 1000} seconds.`)))
    req.on('error', reject)
    req.end(body)
  })
}

const jsonOf = (b: Buffer) => {
  try {
    return JSON.parse(b.toString('utf8')) as unknown
  } catch {
    return null
  }
}

type Sent = { status: number; body: string }
async function post(url: string, body: string, headers: Record<string, string>): Promise<Sent> {
  const r = await httpCall(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'MITHRA-Webhooks/1', ...headers }, body, maxBytes: 64_000 })
  return { status: r.status, body: r.body.toString('utf8').slice(0, 500) }
}

/** GET JSON from another system (see httpCall), at most 2 MB. */
export async function getJson(url: string, headers: Record<string, string>): Promise<{ status: number; json: unknown; text: string }> {
  const r = await httpCall(url, { headers: { Accept: 'application/json', ...headers } })
  return { status: r.status, json: jsonOf(r.body), text: r.body.toString('utf8').slice(0, 500) }
}

/** POST a form (an OAuth token request); JSON answer, at most 100 kB. */
export async function postForm(url: string, form: Record<string, string>, headers: Record<string, string> = {}): Promise<{ status: number; json: unknown; text: string }> {
  const r = await httpCall(url, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json', ...headers }, body: new URLSearchParams(form).toString(), maxBytes: 100_000 })
  return { status: r.status, json: jsonOf(r.body), text: r.body.toString('utf8').slice(0, 300) }
}

export const signature = (secret: string, t: number, body: string) => `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`

// ---------- Connections ----------

type EndpointRow = { tenant_id: string; endpoint_key: string; label: string; url: string; secret: string; active: number; created_by: string; created_at: string; updated_at: string }
const view = (r: EndpointRow) => ({ key: r.endpoint_key, label: r.label, url: r.url, active: !!r.active, created_at: r.created_at, updated_at: r.updated_at, secret_hint: `${r.secret.slice(0, 9)}…` })

export const EndpointBody = z.object({
  label: z.string().trim().min(2).max(80),
  url: z.string().trim().max(500),
})

const keyOf = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'connection'
const newSecret = () => `whsec_${randomBytes(24).toString('base64url')}`

export function listEndpoints() {
  const rows = platformDb().prepare('SELECT * FROM wh_endpoint WHERE tenant_id = ? ORDER BY label').all(tenantId()) as EndpointRow[]
  return rows.map(view)
}

export function endpointOf(key: string) {
  return platformDb().prepare('SELECT * FROM wh_endpoint WHERE tenant_id = ? AND endpoint_key = ?').get(tenantId(), key) as EndpointRow | undefined
}

function checkUrl(url: string) {
  const p = addressProblem(url)
  if (p) throw new PlatformError(422, 'VALIDATION_FAILED', p, { issues: [{ code: 'BAD_ADDRESS', message: p, path: 'url' }] })
}

/** Add a connection. The secret is returned this once; afterwards only its first characters are shown. */
export function addEndpoint(body: z.infer<typeof EndpointBody>) {
  checkUrl(body.url)
  const d = platformDb()
  let key = keyOf(body.label)
  for (let i = 2; endpointOf(key); i++) key = `${keyOf(body.label).slice(0, 36)}_${i}`
  const secret = newSecret()
  const at = nowIso()
  d.prepare('INSERT INTO wh_endpoint (tenant_id, endpoint_key, label, url, secret, active, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?)').run(tenantId(), key, body.label, body.url, secret, currentActor().id, at, at)
  recordAudit('webhook.endpoint_added', { key, label: body.label, host: new URL(body.url).host })
  return { endpoint: view(endpointOf(key)!), secret }
}

export function updateEndpoint(key: string, body: { label?: string; url?: string; active?: boolean; rotate_secret?: boolean }) {
  const r = endpointOf(key)
  if (!r) throw new PlatformError(404, 'CONNECTION_NOT_FOUND', 'No such connection.')
  if (body.url !== undefined) checkUrl(body.url)
  const secret = body.rotate_secret ? newSecret() : r.secret
  platformDb()
    .prepare('UPDATE wh_endpoint SET label = ?, url = ?, active = ?, secret = ?, updated_at = ? WHERE tenant_id = ? AND endpoint_key = ?')
    .run(body.label ?? r.label, body.url ?? r.url, body.active === undefined ? r.active : body.active ? 1 : 0, secret, nowIso(), tenantId(), key)
  recordAudit('webhook.endpoint_changed', { key, url_changed: body.url !== undefined, active: body.active, secret_rotated: !!body.rotate_secret })
  return { endpoint: view(endpointOf(key)!), ...(body.rotate_secret ? { secret } : {}) }
}

export function deleteEndpoint(key: string) {
  if (!endpointOf(key)) throw new PlatformError(404, 'CONNECTION_NOT_FOUND', 'No such connection.')
  platformDb().prepare('DELETE FROM wh_endpoint WHERE tenant_id = ? AND endpoint_key = ?').run(tenantId(), key)
  platformDb().prepare("UPDATE wh_delivery SET status = 'failed', error = 'The connection was deleted.' WHERE tenant_id = ? AND endpoint_key = ? AND status = 'queued'").run(tenantId(), key)
  recordAudit('webhook.endpoint_deleted', { key })
}

// ---------- Deliveries ----------

/** Queue one event for a connection. Throws when the connection does not exist or is switched off. */
export function queueWebhook(key: string, event: string, data: Record<string, unknown>, source: string): string {
  const r = endpointOf(key)
  if (!r) throw new PlatformError(409, 'CONNECTION_NOT_FOUND', `There is no connection "${key}" in this organisation.`, { remediation: 'Add it in Admin → Connections, or change the automation.' })
  if (!r.active) throw new PlatformError(409, 'CONNECTION_OFF', `The connection "${r.label}" is switched off.`)
  const id = newId('whd')
  const at = nowIso()
  const payload = JSON.stringify({ id, event, occurred_at: at, organisation: tenantId(), ...data })
  platformDb()
    .prepare("INSERT INTO wh_delivery (delivery_id, tenant_id, endpoint_key, event, source, payload, status, attempts, created_at, due_at) VALUES (?, ?, ?, ?, ?, ?, 'queued', 0, ?, ?)")
    .run(id, tenantId(), key, event, source, payload, at, at)
  return id
}

type DeliveryRow = { delivery_id: string; tenant_id: string; endpoint_key: string; payload: string; attempts: number }

let running = false
/** Send what is due, across organisations. */
export async function runWebhooks(now = Date.now()) {
  if (running) return { sent: 0, failed: 0 }
  running = true
  const d = platformDb()
  let sent = 0
  let failed = 0
  try {
    const due = d.prepare("SELECT delivery_id, tenant_id, endpoint_key, payload, attempts FROM wh_delivery WHERE status = 'queued' AND due_at <= ? ORDER BY due_at LIMIT 50").all(new Date(now).toISOString()) as DeliveryRow[]
    for (const r of due) {
      const ep = d.prepare('SELECT url, secret, active FROM wh_endpoint WHERE tenant_id = ? AND endpoint_key = ?').get(r.tenant_id, r.endpoint_key) as { url: string; secret: string; active: number } | undefined
      const attempts = r.attempts + 1
      let error: string | null = null
      let code: number | null = null
      if (!ep || !ep.active) error = ep ? 'The connection is switched off.' : 'The connection was deleted.'
      else if (addressProblem(ep.url)) error = addressProblem(ep.url)
      else {
        const t = Math.floor(now / 1000)
        try {
          const res = await post(ep.url, r.payload, { 'X-Mithra-Delivery': r.delivery_id, 'X-Mithra-Signature': signature(ep.secret, t, r.payload) })
          code = res.status
          if (res.status < 200 || res.status >= 300) error = `The receiver answered HTTP ${res.status}${res.status >= 300 && res.status < 400 ? ' (redirects are not followed)' : ''}.`
        } catch (e) {
          error = e instanceof Error ? e.message : 'Sending failed.'
        }
      }
      if (!error) {
        d.prepare("UPDATE wh_delivery SET status = 'sent', attempts = ?, response_code = ?, error = NULL, sent_at = ? WHERE delivery_id = ?").run(attempts, code, nowIso(), r.delivery_id)
        sent++
      } else if (attempts >= MAX_ATTEMPTS || !ep || !ep.active) {
        d.prepare("UPDATE wh_delivery SET status = 'failed', attempts = ?, response_code = ?, error = ? WHERE delivery_id = ?").run(attempts, code, error.slice(0, 300), r.delivery_id)
        failed++
      } else {
        d.prepare('UPDATE wh_delivery SET attempts = ?, response_code = ?, error = ?, due_at = ? WHERE delivery_id = ?').run(attempts, code, error.slice(0, 300), new Date(now + WEBHOOK_RETRIES_MIN[attempts - 1] * 60_000).toISOString(), r.delivery_id)
      }
    }
  } finally {
    running = false
  }
  return { sent, failed }
}

export function deliveries(q: { endpoint?: string; limit?: number }) {
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200)
  const rows = platformDb()
    .prepare(`SELECT delivery_id, endpoint_key, event, source, status, attempts, response_code, error, created_at, due_at, sent_at FROM wh_delivery WHERE tenant_id = ? ${q.endpoint ? 'AND endpoint_key = ?' : ''} ORDER BY created_at DESC LIMIT ?`)
    .all(...(q.endpoint ? [tenantId(), q.endpoint, limit] : [tenantId(), limit]))
  return { deliveries: rows }
}

/** Send a failed delivery again (same id and payload, so the receiver can tell it is the same event). */
export function resend(id: string) {
  const r = platformDb().prepare('SELECT status FROM wh_delivery WHERE tenant_id = ? AND delivery_id = ?').get(tenantId(), id) as { status: string } | undefined
  if (!r) throw new PlatformError(404, 'DELIVERY_NOT_FOUND', 'No such delivery.')
  if (r.status !== 'failed') throw new PlatformError(409, 'NOT_FAILED', 'Only a failed delivery can be sent again.')
  platformDb().prepare("UPDATE wh_delivery SET status = 'queued', attempts = 0, due_at = ?, error = NULL WHERE delivery_id = ?").run(nowIso(), id)
  return { ok: true }
}

/** A test event to a connection, sent at once. */
export async function testEndpoint(key: string) {
  const id = queueWebhook(key, 'test', { message: 'A test from MITHRA. Check the signature with your secret.' }, 'test')
  await runWebhooks()
  return platformDb().prepare('SELECT delivery_id, status, response_code, error, attempts FROM wh_delivery WHERE delivery_id = ?').get(id)
}
