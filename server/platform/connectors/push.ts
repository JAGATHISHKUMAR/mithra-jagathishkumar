/** Push: the other system sends records with the connector's key, optionally signed. */
import { createHmac, timingSafeEqual } from 'node:crypto'
import express, { Router, type Express, type Request } from 'express'
import { asTenant, platformDb } from '../db.ts'
import { PlatformError } from '../registry.ts'
import { CONNECTOR_KEY_PREFIX, RATE_PER_MINUTE, type Row, secretsOf, sha256, type Verify, verifyOf } from './model.ts'
import { apply, decode } from './ingest.ts'

// ---------- Push: the other system sends records ----------

export const window = new Map<string, { minute: number; n: number }>()

/** The connector a request's key belongs to: `Authorization: Bearer mck_…`, or Basic with the key as either part. */
export function connectorFor(req: Request): Row {
  const h = String(req.headers.authorization ?? '')
  let token = h.startsWith('Bearer ') ? h.slice(7).trim() : ''
  // Only for systems that cannot set headers on their webhooks; a header is better (addresses end up in logs).
  if (!token && typeof req.query.key === 'string') token = req.query.key
  if (!token && h.startsWith('Basic ')) {
    const [u, p] = Buffer.from(h.slice(6), 'base64').toString('utf8').split(':')
    token = [u, p].find((x) => x?.startsWith(CONNECTOR_KEY_PREFIX)) ?? ''
  }
  if (!token.startsWith(CONNECTOR_KEY_PREFIX)) throw new PlatformError(401, 'UNAUTHENTICATED', 'Send the connector key: Authorization: Bearer mck_…')
  const c = platformDb().prepare('SELECT * FROM connector WHERE token_hash = ?').get(sha256(token)) as Row | undefined
  if (!c) throw new PlatformError(401, 'UNAUTHENTICATED', 'That connector key is not valid.', { remediation: 'Ask the MITHRA admin for the current key.' })
  if (!c.active) throw new PlatformError(403, 'CONNECTOR_OFF', 'This connector is switched off in MITHRA.')
  const t = platformDb().prepare('SELECT status FROM tenant WHERE tenant_id = ?').get(c.tenant_id) as { status: string } | undefined
  if (t && t.status !== 'active' && t.status !== 'trial') throw new PlatformError(403, 'ACCOUNT_SUSPENDED', 'This MITHRA account is not active.')
  const minute = Math.floor(Date.now() / 60_000)
  const w = window.get(c.connector_id)
  const n = w && w.minute === minute ? w.n + 1 : 1
  window.set(c.connector_id, { minute, n })
  if (n > RATE_PER_MINUTE) throw new PlatformError(429, 'RATE_LIMITED', `At most ${RATE_PER_MINUTE} requests a minute.`)
  return c
}

export const SIGNATURE_TOLERANCE_S = 300
/** Check the other system's own signature on the raw body. Throws 401 when it does not match. */
export function checkSignature(v: Verify, secret: string | undefined, raw: Buffer, header: (name: string) => string | undefined, now = Date.now()) {
  if (!secret) throw new PlatformError(401, 'SIGNATURE_NOT_SET', 'This connector checks signatures, but no signing secret is saved in MITHRA.')
  let given = header(v.header) ?? ''
  if (v.prefix && given.startsWith(v.prefix)) given = given.slice(v.prefix.length)
  given = given.trim()
  let signed: Buffer = raw
  if (v.timestamp_header) {
    const ts = header(v.timestamp_header) ?? ''
    const sec = /^\d{13}$/.test(ts) ? Number(ts) / 1000 : Number(ts)
    if (!ts || !Number.isFinite(sec) || Math.abs(now / 1000 - sec) > SIGNATURE_TOLERANCE_S) throw new PlatformError(401, 'SIGNATURE_STALE', `The ${v.timestamp_header} time is missing or more than 5 minutes off.`)
    signed = Buffer.concat([Buffer.from(`${ts}.`), raw])
  }
  const want = createHmac(v.algorithm, secret).update(signed).digest(v.encoding)
  const a = Buffer.from(given)
  const b = Buffer.from(want)
  if (!given || a.length !== b.length || !timingSafeEqual(a, b)) throw new PlatformError(401, 'BAD_SIGNATURE', `The ${v.header} signature does not match.`)
}

export const connectInRouter = Router()
connectInRouter.post('/', (req, res) => {
  const c = connectorFor(req)
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body === undefined ? '' : JSON.stringify(req.body))
  const v = verifyOf(c)
  if (v) checkSignature(v, secretsOf(c).signing_secret, raw, (n) => req.get(n))
  if (!raw.length) throw new PlatformError(422, 'VALIDATION_FAILED', 'Send the records in the body (JSON, XML, CSV or Excel).')
  const name = String(req.query.name ?? req.get('x-file-name') ?? '')
  const payload = decode(raw, String(req.headers['content-type'] ?? ''), name, 'auto')
  res.json(asTenant(c.tenant_id, () => apply(c, payload, 'push', req.query.check === 'true', name || undefined)))
})

/** Raw bodies for pushes and uploads (JSON, XML, CSV, Excel, signed as sent): mount before express.json. */
export function connectorBodies(app: Express, base = '/api/v1') {
  app.use(`${base}/connect/in`, express.raw({ type: () => true, limit: '5mb' }))
  app.use(new RegExp(`^${base.replace(/\//g, '\\/')}\\/connectors\\/[^/]+\\/upload$`), express.raw({ type: () => true, limit: '20mb' }))
}
