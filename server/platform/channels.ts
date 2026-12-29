/**
 * Delivery outside the MITHRA inbox (Bible Ch.19): e-mail, SMS, WhatsApp and phone/browser notifications (Web Push).
 *
 * Every inbox message may also be queued here, once per channel the template allows AND the person has turned on
 * (off / urgent only / everything), held through their quiet hours, or bundled into one daily digest. A worker
 * sends the queue every few seconds and retries failures (three attempts). A channel is "ready" only when this
 * server has a provider for it; otherwise nothing is queued for it and the screens say so.
 *
 * Providers (environment):
 *   EMAIL_PROVIDER     sendgrid | log      SENDGRID_API_KEY, EMAIL_FROM
 *   SMS_PROVIDER       twilio | log        TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID
 *   WHATSAPP_PROVIDER  twilio | log        TWILIO_* as above and TWILIO_WHATSAPP_FROM (an approved WhatsApp sender)
 *   VAPID_SUBJECT      mailto: or https: contact for Web Push (turns push on); keys are made once and kept in the
 *                      database unless VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY (base64url) are given.
 *   FCM_SERVICE_ACCOUNT  path of a Firebase service-account JSON: push to the Android app (fcm.ts).
 *   SMS_DLT_ENTITY_ID  the DLT Principal Entity ID: when set, SMS to Indian numbers goes only from a notification's
 *                      registered text (sms_template), never as free text that operators would block.
 *   WhatsApp messages with an approved template go by its Content SID (Twilio ContentSid / ContentVariables).
 * "log" providers send nothing: they record the message (for development and tests) and print a masked line.
 */
import { createECDH, createPrivateKey, createCipheriv, generateKeyPairSync, hkdfSync, randomBytes, sign, type KeyObject } from 'node:crypto'
import { z } from 'zod/v4'
import { CHANNELS, type Channel } from '../../shared/metadata.ts'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { appDevices, FcmError, fcmReady, fcmSend } from './fcm.ts'
import { PlatformError } from './registry.ts'

export const CHANNEL_KEYS = Object.keys(CHANNELS) as Channel[]
type Mode = 'off' | 'urgent' | 'all'
export type Prefs = { channels: Record<Channel, Mode>; quiet: { from: string; to: string } | null; digest_hour: number | null }
export const DEFAULT_PREFS: Prefs = { channels: { push: 'all', email: 'off', sms: 'off', whatsapp: 'off' }, quiet: null, digest_hour: null }
export const MAX_ATTEMPTS = 3

// ---------- Providers ----------

const env = (k: string) => (process.env[k] ?? '').trim()
const twilioReady = () => !!(env('TWILIO_ACCOUNT_SID') && env('TWILIO_AUTH_TOKEN'))

export function providerOf(c: Channel): string | null {
  if (c === 'email') {
    const p = env('EMAIL_PROVIDER').toLowerCase()
    if (p === 'log') return 'log'
    return p === 'sendgrid' && env('SENDGRID_API_KEY') && env('EMAIL_FROM') ? 'sendgrid' : null
  }
  if (c === 'sms') {
    const p = env('SMS_PROVIDER').toLowerCase()
    if (p === 'log') return 'log'
    return p === 'twilio' && twilioReady() && (env('TWILIO_FROM') || env('TWILIO_MESSAGING_SERVICE_SID')) ? 'twilio' : null
  }
  if (c === 'whatsapp') {
    const p = env('WHATSAPP_PROVIDER').toLowerCase()
    if (p === 'log') return 'log'
    return p === 'twilio' && twilioReady() && env('TWILIO_WHATSAPP_FROM') ? 'twilio' : null
  }
  // Push: Web Push to browsers (VAPID_SUBJECT) and/or Firebase to the Android app (FCM_SERVICE_ACCOUNT).
  return env('VAPID_SUBJECT') ? 'webpush' : fcmReady() ? 'fcm' : null
}

export const channelStatus = () => Object.fromEntries(CHANNEL_KEYS.map((c) => [c, { label: CHANNELS[c], ready: !!providerOf(c), provider: providerOf(c) }])) as Record<Channel, { label: string; ready: boolean; provider: string | null }>

class SendError extends Error {
  gone: boolean
  constructor(message: string, gone = false) {
    super(message)
    this.gone = gone
  }
}

async function post(url: string, init: RequestInit): Promise<Response> {
  const r = await fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }).catch((e: unknown) => {
    throw new SendError(`Could not reach the provider (${e instanceof Error ? e.name : 'network'}).`)
  })
  return r
}

async function twilio(to: string, body: string | null, content?: { content_sid: string; variables: string[] }) {
  const form = new URLSearchParams({ To: to })
  // An approved template: ContentSid instead of Body, its {{1}}, {{2}}… as ContentVariables (Twilio Messages API).
  if (content) {
    form.set('ContentSid', content.content_sid)
    if (content.variables.length) form.set('ContentVariables', JSON.stringify(Object.fromEntries(content.variables.map((v, i) => [String(i + 1), v]))))
  } else form.set('Body', body ?? '')
  if (to.startsWith('whatsapp:')) form.set('From', `whatsapp:${env('TWILIO_WHATSAPP_FROM').replace(/^whatsapp:/, '')}`)
  else if (env('TWILIO_MESSAGING_SERVICE_SID')) form.set('MessagingServiceSid', env('TWILIO_MESSAGING_SERVICE_SID'))
  else form.set('From', env('TWILIO_FROM'))
  const sid = env('TWILIO_ACCOUNT_SID')
  const r = await post(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${sid}:${env('TWILIO_AUTH_TOKEN')}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
  })
  if (!r.ok) throw new SendError(`The provider refused it (HTTP ${r.status}).`)
}

/** One SMS right away, outside the outbox (a code the person is waiting for). */
export const sendSms = (to: string, text: string) => twilio(to, text)

type Attachment = { filename: string; type: string; content: string }

async function sendgrid(to: string, subject: string, text: string, attachment: Attachment | null = null) {
  // A calendar invite also goes as a text/calendar part, which is what makes Gmail and Outlook show Accept / Decline.
  const content: { type: string; value: string }[] = [{ type: 'text/plain', value: text }]
  if (attachment?.type.startsWith('text/calendar')) content.push({ type: attachment.type, value: Buffer.from(attachment.content, 'base64').toString('utf8') })
  const r = await post('https://api.sendgrid.com/v3/mail/send', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env('SENDGRID_API_KEY')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      personalizations: [{ to: [{ email: to }] }],
      from: { email: env('EMAIL_FROM'), name: 'MITHRA' },
      subject,
      content,
      ...(attachment ? { attachments: [{ filename: attachment.filename, type: attachment.type.split(';')[0], content: attachment.content, disposition: 'attachment' }] } : {}),
    }),
  })
  if (!r.ok) throw new SendError(`The provider refused it (HTTP ${r.status}).`)
}

// ---------- Web Push (RFC 8291 message encryption, RFC 8188 aes128gcm, RFC 8292 VAPID) ----------

const b64u = (b: Buffer | Uint8Array) => Buffer.from(b).toString('base64url')
type Vapid = { publicKey: string; privateKey: KeyObject }
let vapid: Vapid | null = null

/** The server's push identity: from the environment, or made once and kept in the database. */
export function vapidKeys(): Vapid {
  if (vapid) return vapid
  let pub = env('VAPID_PUBLIC_KEY')
  let priv = env('VAPID_PRIVATE_KEY')
  if (!pub || !priv) {
    const d = platformDb()
    const row = d.prepare("SELECT value FROM server_setting WHERE name = 'vapid'").get() as { value: string } | undefined
    if (row) ({ pub, priv } = JSON.parse(row.value) as { pub: string; priv: string })
    else {
      const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
      const jwk = publicKey.export({ format: 'jwk' })
      pub = b64u(Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, 'base64url'), Buffer.from(jwk.y!, 'base64url')]))
      priv = privateKey.export({ format: 'jwk' }).d!
      d.prepare("INSERT INTO server_setting (name, value) VALUES ('vapid', ?)").run(JSON.stringify({ pub, priv }))
    }
  }
  const raw = Buffer.from(pub, 'base64url')
  const privateKey = createPrivateKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)), d: priv }, format: 'jwk' })
  vapid = { publicKey: pub, privateKey }
  return vapid
}

/** Encrypt a push message for one browser subscription (aes128gcm, one record). */
export function encryptPush(plaintext: Buffer, p256dh: string, auth: string, salt = randomBytes(16)): Buffer {
  const uaPublic = Buffer.from(p256dh, 'base64url')
  const authSecret = Buffer.from(auth, 'base64url')
  // A new key pair for every message, as the standard requires.
  const ecdh = createECDH('prime256v1')
  ecdh.generateKeys()
  const asPublic = ecdh.getPublicKey()
  const secret = ecdh.computeSecret(uaPublic)
  const ikm = Buffer.from(hkdfSync('sha256', secret, authSecret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32))
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const cipher = createCipheriv('aes-128-gcm', cek, nonce)
  const body = Buffer.concat([cipher.update(Buffer.concat([plaintext, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()])
  const header = Buffer.alloc(21)
  salt.copy(header, 0)
  header.writeUInt32BE(4096, 16)
  header.writeUInt8(asPublic.length, 20)
  return Buffer.concat([header, asPublic, body])
}

function vapidHeader(endpoint: string): string {
  const { publicKey, privateKey } = vapidKeys()
  const head = b64u(Buffer.from(JSON.stringify({ typ: 'JWT', alg: 'ES256' })))
  const claims = b64u(Buffer.from(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env('VAPID_SUBJECT') })))
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey}`
}

/** Push services browsers use. Anything else would let a subscription make this server call any address. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/]
export function allowedEndpoint(endpoint: string): boolean {
  let u: URL
  try {
    u = new URL(endpoint)
  } catch {
    return false
  }
  const extra = env('PUSH_ALLOWED_HOSTS').split(',').map((s) => s.trim()).filter(Boolean)
  if (extra.includes(u.host)) return true
  return u.protocol === 'https:' && PUSH_HOSTS.some((h) => h.test(u.hostname))
}

async function webPush(sub: { endpoint: string; p256dh: string; auth: string }, payload: object, urgent: boolean) {
  if (!allowedEndpoint(sub.endpoint)) throw new SendError('Not a known push service.', true)
  const r = await post(sub.endpoint, {
    method: 'POST',
    headers: { 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: urgent ? 'high' : 'normal', Authorization: vapidHeader(sub.endpoint) },
    body: new Uint8Array(encryptPush(Buffer.from(JSON.stringify(payload)), sub.p256dh, sub.auth)),
  })
  if (r.status === 404 || r.status === 410) throw new SendError('The device is no longer subscribed.', true)
  if (!r.ok) throw new SendError(`The push service refused it (HTTP ${r.status}).`)
}

// ---------- Preferences ----------

const Hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM.')
export const PrefsBody = z.object({
  channels: z.object(Object.fromEntries(CHANNEL_KEYS.map((c) => [c, z.enum(['off', 'urgent', 'all'])])) as Record<Channel, z.ZodEnum<{ off: 'off'; urgent: 'urgent'; all: 'all' }>>),
  quiet: z.object({ from: Hhmm, to: Hhmm }).refine((q) => q.from !== q.to, 'Quiet hours need a start and an end.').nullable(),
  digest_hour: z.number().int().min(0).max(23).nullable(),
})

export function prefsOf(userId: string, tenant = tenantId()): Prefs {
  const r = platformDb().prepare('SELECT prefs FROM ntf_pref WHERE tenant_id = ? AND user_id = ?').get(tenant, userId) as { prefs: string } | undefined
  if (!r) return structuredClone(DEFAULT_PREFS)
  const p = JSON.parse(r.prefs) as Prefs
  return { ...DEFAULT_PREFS, ...p, channels: { ...DEFAULT_PREFS.channels, ...p.channels } }
}

export function myPreferences() {
  const me = currentActor()
  const u = platformDb().prepare('SELECT email, phone FROM app_user WHERE user_id = ?').get(me.id) as { email: string | null; phone: string | null } | undefined
  const devices = (platformDb().prepare('SELECT COUNT(*) AS n FROM ntf_push_sub WHERE tenant_id = ? AND user_id = ?').get(tenantId(), me.id) as { n: number }).n
  return { prefs: prefsOf(me.id), channels: channelStatus(), contact: { email: u?.email ?? null, phone: u?.phone ?? null }, push: { public_key: env('VAPID_SUBJECT') ? vapidKeys().publicKey : null, devices, app: fcmReady(), app_devices: appDevices(me.id) } }
}

export function setPreferences(body: z.infer<typeof PrefsBody>) {
  platformDb()
    .prepare('INSERT INTO ntf_pref (tenant_id, user_id, prefs, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, user_id) DO UPDATE SET prefs = excluded.prefs, updated_at = excluded.updated_at')
    .run(tenantId(), currentActor().id, JSON.stringify(body), nowIso())
  return myPreferences()
}

export const SubscriptionBody = z.object({ endpoint: z.string().url().max(1000), keys: z.object({ p256dh: z.string().min(80).max(120), auth: z.string().min(16).max(40) }) })

export function subscribe(body: z.infer<typeof SubscriptionBody>, userAgent: string | undefined) {
  if (!env('VAPID_SUBJECT')) throw new PlatformError(409, 'CHANNEL_NOT_READY', 'Phone and browser notifications are not set up on this server.', { remediation: 'Ask the MITHRA operator to set VAPID_SUBJECT.' })
  if (!allowedEndpoint(body.endpoint)) throw new PlatformError(422, 'VALIDATION_FAILED', 'That is not a push service this server sends to.')
  const raw = Buffer.from(body.keys.p256dh, 'base64url')
  if (raw.length !== 65 || raw[0] !== 4) throw new PlatformError(422, 'VALIDATION_FAILED', 'The device key is not valid.')
  const d = platformDb()
  d.prepare('DELETE FROM ntf_push_sub WHERE endpoint = ?').run(body.endpoint)
  d.prepare('INSERT INTO ntf_push_sub (sub_id, tenant_id, user_id, endpoint, p256dh, auth, user_agent, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(newId('psub'), tenantId(), currentActor().id, body.endpoint, body.keys.p256dh, body.keys.auth, (userAgent ?? '').slice(0, 200), nowIso())
  return myPreferences()
}

export function unsubscribe(endpoint: string) {
  platformDb().prepare('DELETE FROM ntf_push_sub WHERE tenant_id = ? AND user_id = ? AND endpoint = ?').run(tenantId(), currentActor().id, endpoint)
  return myPreferences()
}

// ---------- Queueing ----------

const IST = 330
const istMinute = (t: number) => (((Math.floor(t / 60_000) + IST) % 1440) + 1440) % 1440
const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3))

/** When the person's quiet hours end, if `at` falls inside them; null otherwise. */
export function quietUntil(q: Prefs['quiet'], at: number): number | null {
  if (!q) return null
  const m = istMinute(at)
  const from = toMin(q.from)
  const to = toMin(q.to)
  const inside = from < to ? m >= from && m < to : m >= from || m < to
  if (!inside) return null
  const wait = (to - m + 1440) % 1440
  return Math.floor(at / 60_000) * 60_000 + wait * 60_000
}

/** Registered templates, already filled in for one record. */
export type OutTpl = { sms?: { text: string; dlt_template_id: string }; whatsapp?: { content_sid: string; variables: string[] } }
type Out = { messageId: string; title: string; body: string; urgency: 'urgent' | 'normal'; source: string; link: string | null; tpl?: OutTpl }

/** With SMS_DLT_ENTITY_ID set, an SMS to an Indian number must use a DLT-registered text. */
export const dltRequired = (phone: string) => !!env('SMS_DLT_ENTITY_ID') && /^\+91\d{10}$/.test(phone)

/** Queue an inbox message for the person's other channels. Returns how many sends were queued (now or later). */
export function queueExternal(userId: string, allowed: Channel[] | undefined, m: Out, now = Date.now()): number {
  if (!allowed?.length) return 0
  const d = platformDb()
  const prefs = prefsOf(userId)
  const user = d.prepare('SELECT email, phone FROM app_user WHERE user_id = ?').get(userId) as { email: string | null; phone: string | null } | undefined
  let queued = 0
  const add = (channel: Channel, to: string, status: 'queued' | 'digest', due: number) => {
    const tpl = channel === 'sms' && m.tpl?.sms ? { sms: m.tpl.sms } : channel === 'whatsapp' && m.tpl?.whatsapp ? { whatsapp: m.tpl.whatsapp } : null
    // A registered template goes as it is: never bundled into a digest (that text was never registered).
    const st = tpl ? 'queued' : status
    d.prepare('INSERT INTO ntf_outbox (out_id, tenant_id, user_id, message_id, source, channel, to_addr, subject, body, link, urgency, status, attempts, created_at, due_at, tpl) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .run(newId('out'), tenantId(), userId, m.messageId, m.source, channel, to, m.title.slice(0, 200), m.body.slice(0, 2000), m.link, m.urgency, st, new Date(now).toISOString(), new Date(due).toISOString(), tpl ? JSON.stringify(tpl) : null)
    queued++
  }
  for (const c of allowed) {
    const mode = prefs.channels[c]
    if (mode === 'off' || (mode === 'urgent' && m.urgency !== 'urgent') || !providerOf(c)) continue
    // Urgent messages ignore quiet hours and the digest; normal ones wait for them.
    const due = m.urgency === 'urgent' ? now : (quietUntil(prefs.quiet, now) ?? now)
    const digest = m.urgency === 'normal' && prefs.digest_hour !== null && c !== 'push'
    if (c === 'push') {
      if (env('VAPID_SUBJECT')) for (const s of d.prepare('SELECT sub_id FROM ntf_push_sub WHERE tenant_id = ? AND user_id = ?').all(tenantId(), userId) as { sub_id: string }[]) add(c, s.sub_id, 'queued', due)
      if (fcmReady()) for (const s of d.prepare('SELECT fcm_id FROM ntf_fcm_token WHERE tenant_id = ? AND user_id = ?').all(tenantId(), userId) as { fcm_id: string }[]) add(c, s.fcm_id, 'queued', due)
    } else if (c === 'email' && user?.email) add(c, user.email, digest ? 'digest' : 'queued', due)
    else if (c === 'sms' && user?.phone && dltRequired(user.phone) && !m.tpl?.sms) continue
    else if ((c === 'sms' || c === 'whatsapp') && user?.phone) add(c, user.phone, digest ? 'digest' : 'queued', due)
  }
  return queued
}

// ---------- The worker ----------

type OutRow = { out_id: string; tenant_id: string; user_id: string; channel: Channel; to_addr: string; subject: string; body: string; link: string | null; urgency: string; attempts: number; attachment?: string | null; tpl?: string | null }

const mask = (s: string) => (s.includes('@') ? s.replace(/^(.).*(@.*)$/, '$1•••$2') : s.length > 6 ? `${s.slice(0, 3)}•••${s.slice(-2)}` : '•••')
/** Outside the app a link needs the server's address (PUBLIC_URL); without it the message says where to look. */
const isCustomer = (r: { user_id: string }) => r.user_id.startsWith('contact:')
/** A customer's copy already ends with who sent it and how to stop; it has no MITHRA link (customers do not sign in). */
const plain = (r: OutRow) => (isCustomer(r) ? `${r.subject}\n\n${r.body}` : `${r.subject}\n\n${r.body}\n\n${env('PUBLIC_URL') && r.link ? `Open in MITHRA: ${env('PUBLIC_URL').replace(/\/$/, '')}${r.link}` : 'Open MITHRA to see it.'}`)

async function sendOne(r: OutRow): Promise<string> {
  const provider = providerOf(r.channel)
  if (!provider) throw new SendError('This channel is no longer set up on the server.')
  if (r.channel === 'push' && r.to_addr.startsWith('fcm_')) {
    const dev = platformDb().prepare('SELECT token FROM ntf_fcm_token WHERE fcm_id = ?').get(r.to_addr) as { token: string } | undefined
    if (!dev) throw new SendError('The app on that phone is no longer registered.', true)
    try {
      await fcmSend(dev.token, { title: r.subject, body: r.body, url: r.link ?? '/inbox', tag: r.out_id, urgent: r.urgency === 'urgent' })
    } catch (e) {
      if (e instanceof FcmError) {
        if (e.gone) platformDb().prepare('DELETE FROM ntf_fcm_token WHERE fcm_id = ?').run(r.to_addr)
        throw new SendError(e.message, e.gone)
      }
      throw e
    }
    platformDb().prepare('UPDATE ntf_fcm_token SET last_ok_at = ? WHERE fcm_id = ?').run(nowIso(), r.to_addr)
    return 'fcm'
  }
  if (r.channel === 'push') {
    const sub = platformDb().prepare('SELECT endpoint, p256dh, auth FROM ntf_push_sub WHERE sub_id = ?').get(r.to_addr) as { endpoint: string; p256dh: string; auth: string } | undefined
    if (!sub) throw new SendError('The device is no longer subscribed.', true)
    await webPush(sub, { title: r.subject, body: r.body, url: r.link ?? '/inbox', tag: r.out_id }, r.urgency === 'urgent')
    return provider
  }
  const tpl = r.tpl ? (JSON.parse(r.tpl) as OutTpl) : null
  if (r.channel === 'sms' && !tpl?.sms && dltRequired(r.to_addr)) throw new SendError('SMS to Indian numbers needs a DLT-registered text, and this message has none.', true)
  if (provider === 'log') {
    const how = tpl?.sms ? ` (DLT template ${tpl.sms.dlt_template_id})` : tpl?.whatsapp ? ` (WhatsApp template ${tpl.whatsapp.content_sid})` : ''
    console.log(`[${r.channel}, test delivery] ${mask(r.to_addr)}: ${r.subject}${how}`)
    return 'log'
  }
  if (r.channel === 'email') await sendgrid(r.to_addr, r.subject, plain(r), r.attachment ? (JSON.parse(r.attachment) as Attachment) : null)
  // A registered SMS goes exactly as registered; Twilio matches it to the DLT template registered with them.
  else if (r.channel === 'sms') await twilio(r.to_addr, tpl?.sms ? tpl.sms.text : `${r.subject}: ${r.body}`.slice(0, isCustomer(r) ? 1000 : 600))
  else if (tpl?.whatsapp) await twilio(`whatsapp:${r.to_addr}`, null, tpl.whatsapp)
  else await twilio(`whatsapp:${r.to_addr}`, plain(r).slice(0, 1500))
  return provider
}

/** Bundle each person's waiting digest messages into one, at their digest hour (India time). */
export function bundleDigests(now = Date.now()) {
  const d = platformDb()
  const hour = Math.floor(istMinute(now) / 60)
  const waiting = d.prepare("SELECT DISTINCT tenant_id, user_id, channel, to_addr FROM ntf_outbox WHERE status = 'digest'").all() as { tenant_id: string; user_id: string; channel: Channel; to_addr: string }[]
  let made = 0
  for (const w of waiting) {
    if (prefsOf(w.user_id, w.tenant_id).digest_hour !== hour) continue
    const rows = d.prepare("SELECT out_id, subject FROM ntf_outbox WHERE status = 'digest' AND tenant_id = ? AND user_id = ? AND channel = ? AND to_addr = ? ORDER BY created_at").all(w.tenant_id, w.user_id, w.channel, w.to_addr) as { out_id: string; subject: string }[]
    const list = rows.slice(0, 30).map((r) => `• ${r.subject}`).join('\n') + (rows.length > 30 ? `\n…and ${rows.length - 30} more` : '')
    const at = new Date(now).toISOString()
    d.prepare("INSERT INTO ntf_outbox (out_id, tenant_id, user_id, message_id, source, channel, to_addr, subject, body, link, urgency, status, attempts, created_at, due_at) VALUES (?, ?, ?, NULL, 'system:digest', ?, ?, ?, ?, '/inbox', 'normal', 'queued', 0, ?, ?)")
      .run(newId('out'), w.tenant_id, w.user_id, w.channel, w.to_addr, `MITHRA: ${rows.length} message${rows.length === 1 ? '' : 's'} today`, list, at, at)
    d.prepare(`UPDATE ntf_outbox SET status = 'bundled', sent_at = ? WHERE out_id IN (${rows.map(() => '?').join(',')})`).run(at, ...rows.map((r) => r.out_id))
    made++
  }
  return made
}

let running = false
/** Send what is due. Failures are retried after 1 and 5 minutes, then marked failed. */
export async function runOutbox(now = Date.now()) {
  if (running) return { sent: 0, failed: 0 }
  running = true
  const d = platformDb()
  let sent = 0
  let failed = 0
  try {
    bundleDigests(now)
    const due = d.prepare("SELECT out_id, tenant_id, user_id, channel, to_addr, subject, body, link, urgency, attempts, attachment, tpl FROM ntf_outbox WHERE status = 'queued' AND due_at <= ? ORDER BY due_at LIMIT 50").all(new Date(now).toISOString()) as OutRow[]
    for (const r of due) {
      try {
        const provider = await sendOne(r)
        d.prepare("UPDATE ntf_outbox SET status = 'sent', provider = ?, attempts = attempts + 1, sent_at = ?, error = NULL WHERE out_id = ?").run(provider, nowIso(), r.out_id)
        if (r.channel === 'push') d.prepare('UPDATE ntf_push_sub SET last_ok_at = ? WHERE sub_id = ?').run(nowIso(), r.to_addr)
        sent++
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Sending failed.'
        const gone = e instanceof SendError && e.gone
        if (gone && r.channel === 'push') d.prepare('DELETE FROM ntf_push_sub WHERE sub_id = ?').run(r.to_addr)
        const attempts = r.attempts + 1
        if (gone || attempts >= MAX_ATTEMPTS) {
          d.prepare("UPDATE ntf_outbox SET status = 'failed', attempts = ?, error = ? WHERE out_id = ?").run(attempts, msg.slice(0, 300), r.out_id)
          failed++
        } else d.prepare('UPDATE ntf_outbox SET attempts = ?, error = ?, due_at = ? WHERE out_id = ?').run(attempts, msg.slice(0, 300), new Date(now + (attempts === 1 ? 60_000 : 300_000)).toISOString(), r.out_id)
      }
    }
  } finally {
    running = false
  }
  return { sent, failed }
}

/** Delivery outside the inbox for the organisation, newest first: for admins checking that messages go out. */
export function deliveryLog(limit = 100) {
  const rows = platformDb()
    .prepare('SELECT o.out_id, o.source, o.channel, o.to_addr, o.subject, o.status, o.provider, o.attempts, o.error, o.created_at, o.sent_at, o.user_id, u.display_name FROM ntf_outbox o LEFT JOIN app_user u ON u.user_id = o.user_id WHERE o.tenant_id = ? ORDER BY o.created_at DESC LIMIT ?')
    .all(tenantId(), Math.min(Math.max(limit, 1), 500)) as Record<string, unknown>[]
  return {
    channels: channelStatus(),
    deliveries: rows.map(({ user_id, ...r }) => ({ ...r, ...(String(user_id).startsWith('contact:') ? { display_name: 'Customer', customer_of: String(user_id).slice(8) } : {}), to_addr: r.channel === 'push' ? 'a device' : mask(String(r.to_addr)) })),
  }
}
