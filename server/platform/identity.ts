/**
 * Ways to sign in besides a username and password: Google, and a one-time code sent by SMS to a mobile number.
 *
 * MITHRA does not create accounts from these. An org admin (or an operator, for a customer's admin) adds the
 * person with their Google email and/or mobile number; signing in proves the person owns that email or number.
 * When Mappls World offers sign-in to other apps, it becomes one more provider here (an `app_identity` row per
 * linked account), and AUTH_METHODS can switch Google and SMS off without touching anyone's account.
 *
 * Configuration (server-side .env, never the browser build):
 *   AUTH_METHODS          comma list of password, google, phone (default: every one that is configured)
 *   GOOGLE_CLIENT_ID      OAuth client id of a "Web application" client (public, not a secret)
 *   SMS_PROVIDER          twilio | log
 *   TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_FROM or TWILIO_MESSAGING_SERVICE_SID   (for twilio)
 *   `log` prints codes in the server window instead of sending them: for trying it out on your own computer;
 *   refused when NODE_ENV=production.
 */
import { createHash, createPublicKey, randomInt, timingSafeEqual, verify as verifySignature, type KeyObject } from 'node:crypto'
import { newId, nowIso, platformDb } from './db.ts'
import { PlatformError } from './registry.ts'

export type Method = 'password' | 'google' | 'phone'

// ---------- Which methods are on ----------

const googleClientId = () => (process.env.GOOGLE_CLIENT_ID ?? '').trim() || null

function smsProvider(): 'twilio' | 'log' | null {
  const p = (process.env.SMS_PROVIDER ?? '').trim().toLowerCase()
  if (p === 'twilio') {
    const e = process.env
    return e.TWILIO_ACCOUNT_SID && e.TWILIO_AUTH_TOKEN && (e.TWILIO_FROM || e.TWILIO_MESSAGING_SERVICE_SID) ? 'twilio' : null
  }
  if (p === 'log') return process.env.NODE_ENV === 'production' ? null : 'log'
  return null
}

function allowed(): Set<Method> {
  const raw = (process.env.AUTH_METHODS ?? '').trim()
  if (!raw) return new Set(['password', 'google', 'phone'])
  return new Set(raw.split(',').map((s) => s.trim().toLowerCase()).filter((s): s is Method => s === 'password' || s === 'google' || s === 'phone'))
}

/** What the sign-in screen may offer. Password stays on unless AUTH_METHODS leaves it out. */
export function signInMethods() {
  const on = allowed()
  const sms = smsProvider()
  return {
    password: on.has('password'),
    google: on.has('google') && googleClientId() ? { client_id: googleClientId()! } : null,
    phone: on.has('phone') && sms ? { test_delivery: sms === 'log' } : null,
    /** Reserved: replaces Google and SMS once Mappls World offers sign-in to other apps. */
    mappls_world: null,
  }
}

export function assertMethod(m: Method) {
  const s = signInMethods()
  const on = m === 'password' ? s.password : m === 'google' ? !!s.google : !!s.phone
  if (!on) throw new PlatformError(404, 'METHOD_OFF', 'This way of signing in is not switched on for this server.', { remediation: 'Use another way to sign in, or ask your org admin.' })
}

// ---------- Emails and phone numbers ----------

export function normaliseEmail(s: string): string {
  return s.trim().toLowerCase()
}

/**
 * Indian 10-digit mobiles get +91; anything else must already be in international form (+ and 8–15 digits).
 * Spaces, dashes and brackets are ignored. Returns null when it is not a usable number.
 */
export function normalisePhone(s: string): string | null {
  const t = s.replace(/[\s\-().]/g, '')
  if (/^[6-9]\d{9}$/.test(t)) return `+91${t}`
  if (/^0[6-9]\d{9}$/.test(t)) return `+91${t.slice(1)}`
  if (/^\+[1-9]\d{7,14}$/.test(t)) return t
  return null
}

/** Shows enough of a number to recognise it: +91 98•••••210. */
export const maskPhone = (p: string) => (p.length > 7 ? `${p.slice(0, 3)} ${p.slice(3, 5)}${'•'.repeat(p.length - 8)}${p.slice(-3)}` : p)

// ---------- Google ----------

const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs'
const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com'])
type Jwk = { kid: string; kty: string; n: string; e: string; alg?: string }
let keyCache: { keys: Map<string, KeyObject>; until: number; fetchedAt: number } | null = null
let keySource: () => Promise<{ keys: Jwk[]; maxAgeS: number }> = async () => {
  const r = await fetch(GOOGLE_CERTS, { signal: AbortSignal.timeout(8000) })
  if (!r.ok) throw new Error(`Google keys: HTTP ${r.status}`)
  const maxAge = /max-age=(\d+)/.exec(r.headers.get('cache-control') ?? '')
  return { keys: ((await r.json()) as { keys: Jwk[] }).keys, maxAgeS: maxAge ? Number(maxAge[1]) : 3600 }
}

/** For tests: sign tokens with your own key pair instead of Google's. */
export function setGoogleKeySource(fn: typeof keySource) {
  keySource = fn
  keyCache = null
}

async function googleKey(kid: string): Promise<KeyObject | undefined> {
  const fresh = keyCache && Date.now() < keyCache.until
  // Google rotates keys; an unknown kid refetches, but at most once a minute.
  if (!fresh || (!keyCache!.keys.has(kid) && Date.now() - keyCache!.fetchedAt > 60_000)) {
    try {
      const { keys, maxAgeS } = await keySource()
      keyCache = { keys: new Map(keys.map((k) => [k.kid, createPublicKey({ key: k, format: 'jwk' })])), until: Date.now() + maxAgeS * 1000, fetchedAt: Date.now() }
    } catch {
      if (!keyCache) throw new PlatformError(502, 'GOOGLE_UNREACHABLE', 'Could not reach Google to check your sign-in.', { remediation: 'Try again in a moment, or use another way to sign in.' })
    }
  }
  return keyCache?.keys.get(kid)
}

const b64json = (s: string) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8')) as Record<string, unknown>

/** Checks a Google ID token (signature, issuer, audience, expiry) and returns the verified Google account. */
export async function verifyGoogleCredential(credential: string): Promise<{ sub: string; email: string; name: string | null }> {
  const bad = (why: string) => new PlatformError(401, 'GOOGLE_TOKEN_INVALID', 'Google sign-in could not be checked. Try again.', { remediation: why })
  const parts = credential.split('.')
  if (parts.length !== 3) throw bad('The token is not a Google ID token.')
  let header: Record<string, unknown>, payload: Record<string, unknown>
  try {
    header = b64json(parts[0])
    payload = b64json(parts[1])
  } catch {
    throw bad('The token could not be read.')
  }
  if (header.alg !== 'RS256' || typeof header.kid !== 'string') throw bad('Unexpected token type.')
  const key = await googleKey(header.kid)
  if (!key) throw bad('The token was signed with an unknown key.')
  const ok = verifySignature('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'))
  if (!ok) throw bad('The signature does not match.')
  const now = Date.now() / 1000
  if (!GOOGLE_ISSUERS.has(String(payload.iss))) throw bad('The token was not issued by Google.')
  if (payload.aud !== googleClientId()) throw bad('The token was made for another app.')
  if (typeof payload.exp !== 'number' || payload.exp < now - 60) throw bad('The token has expired.')
  if (typeof payload.sub !== 'string' || typeof payload.email !== 'string') throw bad('The token has no account or email.')
  if (payload.email_verified !== true) throw new PlatformError(403, 'EMAIL_NOT_VERIFIED', 'Google has not verified this email address.', { remediation: 'Verify it with Google first, or use another way to sign in.' })
  return { sub: payload.sub, email: normaliseEmail(payload.email), name: typeof payload.name === 'string' ? payload.name : null }
}

// ---------- One-time codes by SMS ----------

export const OTP_TTL_MS = 5 * 60_000
export const OTP_MAX_ATTEMPTS = 5
export const OTP_RESEND_S = 30
const SENDS_PER_NUMBER = 3
const SENDS_PER_IP = 10
const SEND_WINDOW_MS = 15 * 60_000

const codeHash = (otpId: string, code: string) => createHash('sha256').update(`${otpId}:${code}`).digest('hex')

/** Codes the `log` provider "sent", for the server window and for tests. Never filled by a real SMS provider. */
const testOutbox = new Map<string, string>()
export const lastTestCode = (phone: string) => testOutbox.get(phone) ?? null

async function deliver(phone: string, code: string) {
  const text = `${code} is your MITHRA sign-in code. It expires in 5 minutes. Do not share it.`
  if (smsProvider() === 'log') {
    testOutbox.set(phone, code)
    console.log(`[sign-in code, test delivery] ${maskPhone(phone)}: ${code}`)
    return
  }
  const e = process.env
  const form = new URLSearchParams({ To: phone, Body: text })
  if (e.TWILIO_MESSAGING_SERVICE_SID) form.set('MessagingServiceSid', e.TWILIO_MESSAGING_SERVICE_SID)
  else form.set('From', String(e.TWILIO_FROM))
  const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(String(e.TWILIO_ACCOUNT_SID))}/Messages.json`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${e.TWILIO_ACCOUNT_SID}:${e.TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form,
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null)
  if (!r || !r.ok) throw new PlatformError(502, 'SMS_FAILED', 'The code could not be sent.', { remediation: 'Check the number and try again in a minute, or use another way to sign in.' })
}

/**
 * Start a phone sign-in. The answer is the same whether or not an account has the number, so nobody can test
 * which numbers are on MITHRA; a code is only sent (and paid for) when one does.
 */
export async function startPhoneSignIn(rawPhone: string, ip: string | undefined) {
  const phone = normalisePhone(rawPhone)
  if (!phone)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'Enter a 10-digit mobile number, or an international number starting with +.', { issues: [{ code: 'INVALID', message: 'Enter a 10-digit mobile number, or an international number starting with +.', path: 'phone' }] })
  const d = platformDb()
  const since = new Date(Date.now() - SEND_WINDOW_MS).toISOString()
  const last = d.prepare('SELECT created_at FROM auth_otp WHERE phone = ? ORDER BY created_at DESC LIMIT 1').get(phone) as { created_at: string } | undefined
  if (last && Date.now() - Date.parse(last.created_at) < OTP_RESEND_S * 1000) {
    const s = Math.ceil(OTP_RESEND_S - (Date.now() - Date.parse(last.created_at)) / 1000)
    throw new PlatformError(429, 'TOO_SOON', `Wait ${s} seconds before asking for another code.`)
  }
  const byNumber = (d.prepare('SELECT COUNT(*) AS n FROM auth_otp WHERE phone = ? AND created_at > ?').get(phone, since) as { n: number }).n
  const byIp = ip ? (d.prepare('SELECT COUNT(*) AS n FROM auth_otp WHERE ip = ? AND created_at > ?').get(ip, since) as { n: number }).n : 0
  if (byNumber >= SENDS_PER_NUMBER || byIp >= SENDS_PER_IP)
    throw new PlatformError(429, 'TOO_MANY_CODES', 'Too many codes asked for. Try again in 15 minutes.', { remediation: 'Or sign in another way.' })
  const user = d.prepare('SELECT user_id FROM app_user WHERE phone = ? AND active = 1').get(phone) as { user_id: string } | undefined
  const otpId = newId('otp')
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const now = Date.now()
  d.prepare('INSERT INTO auth_otp (otp_id, phone, user_id, code_hash, ip, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
    otpId, phone, user?.user_id ?? null, codeHash(otpId, code), ip ?? null, new Date(now).toISOString(), new Date(now + OTP_TTL_MS).toISOString(),
  )
  if (user) await deliver(phone, code)
  // Old codes are no use to anyone.
  d.prepare('DELETE FROM auth_otp WHERE expires_at < ?').run(new Date(now - 24 * 3_600_000).toISOString())
  return { otp_id: otpId, phone: maskPhone(phone), expires_at: new Date(now + OTP_TTL_MS).toISOString(), resend_after_s: OTP_RESEND_S }
}

/** Check a code. Returns the user it signs in; every wrong try counts, and a used code cannot be used again. */
export function finishPhoneSignIn(otpId: string, rawCode: string): string {
  const code = rawCode.replace(/\s/g, '')
  const d = platformDb()
  const row = d.prepare('SELECT * FROM auth_otp WHERE otp_id = ?').get(otpId) as
    | { otp_id: string; user_id: string | null; code_hash: string; expires_at: string; attempts: number; used_at: string | null }
    | undefined
  const wrong = () => new PlatformError(401, 'BAD_CODE', 'That code is not right.', { remediation: 'Check the SMS and try again, or ask for a new code.' })
  if (!row || row.used_at) throw new PlatformError(410, 'CODE_USED', 'This code has been used or replaced. Ask for a new one.')
  if (Date.parse(row.expires_at) < Date.now()) throw new PlatformError(410, 'CODE_EXPIRED', 'This code has expired. Ask for a new one.')
  if (row.attempts >= OTP_MAX_ATTEMPTS) throw new PlatformError(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Ask for a new one.')
  d.prepare('UPDATE auth_otp SET attempts = attempts + 1 WHERE otp_id = ?').run(otpId)
  const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(codeHash(otpId, code), 'hex'), Buffer.from(row.code_hash, 'hex'))
  if (!ok || !row.user_id) throw wrong()
  d.prepare('UPDATE auth_otp SET used_at = ? WHERE otp_id = ?').run(nowIso(), otpId)
  return row.user_id
}
