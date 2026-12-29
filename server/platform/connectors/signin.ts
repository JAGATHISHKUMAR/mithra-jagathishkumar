/** Signing in to the other system: keys, user name and password, OAuth 2 tokens; waiting when it says to slow down. */
import { platformDb } from '../db.ts'
import { httpCall, postForm, type HttpAnswer } from '../webhooks.ts'
import { ORIGIN_PLACEHOLDER, type Pull, type Row, type SecretSet, secretsOf, setSecrets } from './model.ts'

// ---------- Signing in to the other system ----------

export type Token = { value: string; until: number; instance_url?: string; api_domain?: string }
export const tokens = new Map<string, Token>()
export const forgetToken = (id: string) => tokens.delete(id)

export class PullError extends Error {}

/** A token for an OAuth connector, kept until a minute before it runs out. A new refresh token (rotation) is kept. */
export async function tokenFor(c: Row, auth: Extract<Pull['auth'], { kind: 'oauth2' }>, secrets: SecretSet): Promise<Token> {
  const cached = tokens.get(c.connector_id)
  if (cached && cached.until > Date.now()) return cached
  if (!secrets.client_secret) throw new PullError('The client secret is not saved: add it in the connector.')
  const grant = auth.grant === 'client_credentials' ? 'client_credentials' : 'refresh_token'
  if (grant === 'refresh_token' && !secrets.refresh_token) throw new PullError(auth.grant === 'authorization_code' ? 'Not signed in yet: press “Sign in” on the connector.' : 'The refresh token is not saved: add it in the connector.')
  const form: Record<string, string> = { grant_type: grant }
  const headers: Record<string, string> = {}
  if (auth.client_auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(auth.client_id)}:${encodeURIComponent(secrets.client_secret)}`).toString('base64')}`
  else Object.assign(form, { client_id: auth.client_id, client_secret: secrets.client_secret })
  if (grant === 'refresh_token') form.refresh_token = secrets.refresh_token!
  if (auth.scope && grant === 'client_credentials') form.scope = auth.scope
  let got: Awaited<ReturnType<typeof postForm>>
  try {
    got = await postForm(auth.token_url, form, headers)
  } catch (e) {
    throw new PullError(`Could not reach the sign-in address: ${e instanceof Error ? e.message : 'no answer'}.`)
  }
  const j = (got.json ?? {}) as Record<string, unknown>
  if (got.status < 200 || got.status >= 300 || typeof j.access_token !== 'string')
    throw new PullError(`Sign-in was refused (${got.status}${typeof j.error === 'string' ? `: ${j.error}` : ''}). Check the client ID, secret${grant === 'refresh_token' ? ' and refresh token (or sign in again)' : ''}.`)
  if (typeof j.refresh_token === 'string' && j.refresh_token && j.refresh_token !== secrets.refresh_token) setSecrets(c.connector_id, { ...secretsOf(byIdAny(c.connector_id) ?? c), refresh_token: j.refresh_token })
  const life = typeof j.expires_in === 'number' ? j.expires_in : Number(j.expires_in) || 3600
  const t: Token = { value: j.access_token, until: Date.now() + Math.max(60, life - 60) * 1000, instance_url: typeof j.instance_url === 'string' ? j.instance_url : undefined, api_domain: typeof j.api_domain === 'string' ? j.api_domain : undefined }
  tokens.set(c.connector_id, t)
  return t
}
export const byIdAny = (id: string) => platformDb().prepare('SELECT * FROM connector WHERE connector_id = ?').get(id) as Row | undefined

/** Headers for the other system, and a function that fills origin placeholders and adds a key parameter to an address. */
export async function signIn(c: Row, p: Pull, secrets = secretsOf(c)): Promise<{ headers: Record<string, string>; address: (u: string) => string }> {
  const headers: Record<string, string> = {}
  let origin: Token | null = null
  let query: [string, string] | null = null
  if (p.auth.kind === 'header') {
    if (!secrets.header_value) throw new PullError('The key for the header is not saved: add it in the connector.')
    headers[p.auth.header_name] = secrets.header_value
  } else if (p.auth.kind === 'query') {
    if (!secrets.header_value) throw new PullError('The key is not saved: add it in the connector.')
    query = [p.auth.param, secrets.header_value]
  } else if (p.auth.kind === 'basic') {
    if (!secrets.password) throw new PullError('The password is not saved: add it in the connector.')
    headers.Authorization = `Basic ${Buffer.from(`${p.auth.username}:${secrets.password}`).toString('base64')}`
  } else if (p.auth.kind === 'oauth2') {
    origin = await tokenFor(c, p.auth, secrets)
    headers.Authorization = `${p.auth.token_prefix} ${origin.value}`
  }
  const address = (u: string) => {
    const filled = u.replace(ORIGIN_PLACEHOLDER, (_m, k: 'instance_url' | 'api_domain') => {
      const v = origin?.[k]
      if (!v) throw new PullError(`The sign-in answer has no ${k}; use the full address instead.`)
      return v.replace(/\/$/, '')
    })
    if (!query) return filled
    const x = new URL(filled)
    x.searchParams.set(query[0], query[1])
    return x.toString()
  }
  return { headers, address }
}

export const RETRY_STATUS = new Set([429, 502, 503, 504])
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** Seconds to wait from Retry-After (seconds or a date), or null. */
export function retryAfter(h: string | string[] | undefined, now = Date.now()): number | null {
  const v = Array.isArray(h) ? h[0] : h
  if (!v) return null
  if (/^\d+$/.test(v.trim())) return Number(v.trim())
  const d = Date.parse(v)
  return Number.isNaN(d) ? null : Math.max(0, Math.ceil((d - now) / 1000))
}
/** Seconds MITHRA waits in all for one call when told to slow down; the next scheduled pull carries on after that. */
export const BACKOFF_BUDGET_S = { value: 45 }

/** Call, and when the other system says to slow down (429) or is briefly unavailable, wait as told and try again. */
export async function callPolitely(url: string, o: Parameters<typeof httpCall>[1]): Promise<HttpAnswer> {
  let waited = 0
  for (let attempt = 0; ; attempt++) {
    let got: HttpAnswer
    try {
      got = await httpCall(url, o)
    } catch (e) {
      throw new PullError(`Could not reach the other system: ${e instanceof Error ? e.message : 'no answer'}.`)
    }
    if (!RETRY_STATUS.has(got.status) || attempt >= 4) {
      if (got.status === 429) throw new PullError(`The other system asked MITHRA to slow down (429) and did not recover within ${waited} seconds; the next pull carries on.`)
      return got
    }
    // Asked to wait longer than 30 seconds, or longer than is left: stop; the next scheduled pull carries on.
    const wait = retryAfter(got.headers['retry-after']) ?? 2 ** attempt
    if (wait > 30 || waited + wait > BACKOFF_BUDGET_S.value) {
      if (got.status === 429) throw new PullError(`The other system asked MITHRA to slow down (429, wait ${wait} s); the next pull carries on.`)
      return got
    }
    waited += wait
    await sleep(wait * 1000)
  }
}
