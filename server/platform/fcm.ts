/**
 * Push to the Android app through Firebase Cloud Messaging (HTTP v1 API).
 *
 * Turned on by FCM_SERVICE_ACCOUNT: the path of the Firebase service-account JSON file (Firebase console → Project
 * settings → Service accounts → Generate new private key). The file stays on the server; it is never sent to the
 * browser or the app, and it must not be committed. The app itself needs google-services.json from the same
 * Firebase project when the APK is built (android/app/google-services.json, also git-ignored).
 *
 * - Access: a JWT signed with the service account's key (RS256) is exchanged at its token_uri for an access token
 *   with the firebase.messaging scope; the token is reused until five minutes before it runs out.
 * - Send: POST https://fcm.googleapis.com/v1/projects/{project_id}/messages:send with the device token.
 * - A token FCM reports as UNREGISTERED (404) or INVALID_ARGUMENT (400) is dropped, as Firebase advises.
 */
import { createSign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { z } from 'zod/v4'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { PlatformError } from './registry.ts'

const env = (k: string) => (process.env[k] ?? '').trim()
const ServiceAccount = z.object({ project_id: z.string().min(1), client_email: z.string().email(), private_key: z.string().includes('PRIVATE KEY'), token_uri: z.string().url().default('https://oauth2.googleapis.com/token') })
type ServiceAccount = z.infer<typeof ServiceAccount>

let cached: { path: string; sa: ServiceAccount | null; error: string | null } | null = null
function account(): ServiceAccount | null {
  const path = env('FCM_SERVICE_ACCOUNT')
  if (!path) return null
  if (cached?.path === path) return cached.sa
  try {
    const sa = ServiceAccount.parse(JSON.parse(readFileSync(path, 'utf8')))
    cached = { path, sa, error: null }
  } catch {
    // Never echo the file: it holds a private key.
    cached = { path, sa: null, error: 'FCM_SERVICE_ACCOUNT is not a readable Firebase service-account JSON file.' }
    console.error(cached.error)
  }
  return cached.sa
}

export const fcmReady = () => !!account()

let token: { value: string; until: number } | null = null
const b64u = (b: Buffer | string) => Buffer.from(b).toString('base64url')

/** For tests: send through another fetch. */
let fetcher: typeof fetch = (...a) => fetch(...a)
export const setFcmFetch = (f: typeof fetch | null) => {
  fetcher = f ?? ((...a) => fetch(...a))
  token = null
}

export class FcmError extends Error {
  gone: boolean
  constructor(message: string, gone = false) {
    super(message)
    this.gone = gone
  }
}

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (token && token.until > Date.now() + 5 * 60_000) return token.value
  const now = Math.floor(Date.now() / 1000)
  const head = b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const claims = b64u(JSON.stringify({ iss: sa.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: sa.token_uri, iat: now, exp: now + 3600 }))
  const signer = createSign('RSA-SHA256')
  signer.update(`${head}.${claims}`)
  const jwt = `${head}.${claims}.${b64u(signer.sign(sa.private_key))}`
  const r = await fetcher(sa.token_uri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new FcmError('Could not reach Google to sign in for push.')
  })
  const j = (await r.json().catch(() => ({}))) as { access_token?: string; expires_in?: number }
  if (!r.ok || !j.access_token) throw new FcmError(`Google refused the push sign-in (HTTP ${r.status}). Check the service account.`)
  token = { value: j.access_token, until: Date.now() + (j.expires_in ?? 3600) * 1000 }
  return token.value
}

/** Send one notification to one app install. */
export async function fcmSend(deviceToken: string, m: { title: string; body: string; url: string; tag: string; urgent: boolean }) {
  const sa = account()
  if (!sa) throw new FcmError('Push to the app is not set up on this server.')
  const r = await fetcher(`https://fcm.googleapis.com/v1/projects/${encodeURIComponent(sa.project_id)}/messages:send`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken(sa)}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        notification: { title: m.title.slice(0, 200), body: m.body.slice(0, 1000) },
        data: { url: m.url, tag: m.tag },
        android: { priority: m.urgent ? 'high' : 'normal', ttl: '86400s', notification: { tag: m.tag } },
      },
    }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => {
    throw new FcmError('Could not reach Firebase.')
  })
  if (r.ok) return
  const err = (await r.json().catch(() => ({}))) as { error?: { status?: string; details?: { errorCode?: string }[] } }
  const code = err.error?.details?.find((d) => d.errorCode)?.errorCode ?? err.error?.status ?? ''
  if (r.status === 404 || code === 'UNREGISTERED' || (r.status === 400 && code === 'INVALID_ARGUMENT')) throw new FcmError('The app on that phone is no longer registered.', true)
  if (r.status === 401) token = null
  throw new FcmError(`Firebase refused it (HTTP ${r.status}${code ? `, ${code}` : ''}).`)
}

// ---------- The app installs of each person ----------

export const DeviceBody = z.object({ token: z.string().min(20).max(4096).regex(/^[\w:.-]+$/, 'Not an FCM registration token.'), platform: z.enum(['android']).default('android') })

export function registerDevice(body: z.infer<typeof DeviceBody>) {
  if (!fcmReady()) throw new PlatformError(409, 'CHANNEL_NOT_READY', 'Push to the phone app is not set up on this server.', { remediation: 'Ask the MITHRA operator to set FCM_SERVICE_ACCOUNT.' })
  const d = platformDb()
  // A token belongs to one install; whoever signs in on that phone now gets its messages.
  d.prepare('DELETE FROM ntf_fcm_token WHERE token = ?').run(body.token)
  d.prepare('INSERT INTO ntf_fcm_token (fcm_id, tenant_id, user_id, token, platform, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(newId('fcm'), tenantId(), currentActor().id, body.token, body.platform, nowIso())
  return { registered: true, devices: appDevices(currentActor().id) }
}

export function forgetDevice(deviceToken: string) {
  platformDb().prepare('DELETE FROM ntf_fcm_token WHERE tenant_id = ? AND user_id = ? AND token = ?').run(tenantId(), currentActor().id, deviceToken)
  return { registered: false, devices: appDevices(currentActor().id) }
}

export const appDevices = (userId: string) => (platformDb().prepare('SELECT COUNT(*) AS n FROM ntf_fcm_token WHERE tenant_id = ? AND user_id = ?').get(tenantId(), userId) as { n: number }).n
