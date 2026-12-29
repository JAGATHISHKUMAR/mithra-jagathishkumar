/** OAuth: an admin signs in to the other system once; MITHRA keeps the token on the server. */
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod/v4'
import { parse } from '../auth.ts'
import { actorStore, asTenant, currentActor, nowIso, platformDb, SYSTEM_ACTOR, tenantId } from '../db.ts'
import { PlatformError, recordAudit } from '../registry.ts'
import { postForm } from '../webhooks.ts'
import { byId, pullOf, secretsOf, setSecrets, sha256 } from './model.ts'
import { byIdAny, tokens } from './signin.ts'
import { connectorsRouter, oauthRedirect } from './admin.ts'

// ---------- OAuth: an admin signs in once ----------

export const STATE_TTL_MS = 10 * 60_000

/** Start "Sign in with …": the address to send the admin's browser to. */
connectorsRouter.post('/:id/oauth/start', (req, res) => {
  const c = byId(String(req.params.id))
  const p = pullOf(c)
  if (p?.auth.kind !== 'oauth2' || p.auth.grant !== 'authorization_code' || !p.auth.authorize_url) throw new PlatformError(422, 'NO_SIGN_IN', 'This connector does not sign in with a browser: choose OAuth with “An admin signs in”.')
  if (!secretsOf(c).client_secret) throw new PlatformError(422, 'NO_SECRET', 'Save the client secret first.')
  const { return_to } = parse(z.object({ return_to: z.string().url().max(300).refine((u) => new URL(u).origin === u.replace(/\/$/, ''), 'An origin like https://app.example.com.') }), req.body)
  const state = randomBytes(24).toString('base64url')
  const redirect = oauthRedirect(req)
  platformDb().prepare('INSERT INTO oauth_state (state_hash, tenant_id, connector_id, user_id, redirect_uri, return_to, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)').run(sha256(state), tenantId(), c.connector_id, currentActor().id, redirect, return_to.replace(/\/$/, ''), nowIso())
  const u = new URL(p.auth.authorize_url)
  u.searchParams.set('response_type', 'code')
  u.searchParams.set('client_id', p.auth.client_id)
  u.searchParams.set('redirect_uri', redirect)
  if (p.auth.scope) u.searchParams.set('scope', p.auth.scope)
  u.searchParams.set('state', state)
  res.json({ url: u.toString(), redirect_uri: redirect })
})

/** The provider sends the admin back here with a code: exchange it, keep the refresh token, return to MITHRA. */
export const oauthCallbackRouter = Router()
oauthCallbackRouter.get('/', async (req, res) => {
  const state = typeof req.query.state === 'string' ? req.query.state : ''
  const row = state ? (platformDb().prepare('SELECT * FROM oauth_state WHERE state_hash = ?').get(sha256(state)) as { tenant_id: string; connector_id: string; user_id: string; redirect_uri: string; return_to: string; created_at: string } | undefined) : undefined
  if (row) platformDb().prepare('DELETE FROM oauth_state WHERE state_hash = ?').run(sha256(state))
  if (!row || Date.parse(row.created_at) + STATE_TTL_MS < Date.now()) return void res.status(400).type('text/plain').send('This sign-in link has expired or was already used. Start again from MITHRA (Admin → Integrations).')
  const back = (q: Record<string, string>) => res.redirect(302, `${row.return_to}/studio/connections?${new URLSearchParams({ tab: 'systems', connector: row.connector_id, ...q }).toString()}`)
  if (typeof req.query.error === 'string') return void back({ oauth: 'refused', message: String(req.query.error_description ?? req.query.error).slice(0, 200) })
  const code = typeof req.query.code === 'string' ? req.query.code : ''
  if (!code) return void back({ oauth: 'refused', message: 'No code came back.' })
  await asTenant(row.tenant_id, async () => {
    const c = byIdAny(row.connector_id)
    const p = c ? pullOf(c) : null
    if (!c || p?.auth.kind !== 'oauth2') return void back({ oauth: 'refused', message: 'The connector changed; start again.' })
    const secrets = secretsOf(c)
    const auth = p.auth
    const form: Record<string, string> = { grant_type: 'authorization_code', code, redirect_uri: row.redirect_uri }
    const headers: Record<string, string> = {}
    if (auth.client_auth === 'basic') headers.Authorization = `Basic ${Buffer.from(`${encodeURIComponent(auth.client_id)}:${encodeURIComponent(secrets.client_secret ?? '')}`).toString('base64')}`
    else Object.assign(form, { client_id: auth.client_id, client_secret: secrets.client_secret ?? '' })
    let got: Awaited<ReturnType<typeof postForm>>
    try {
      got = await postForm(auth.token_url, form, headers)
    } catch (e) {
      return void back({ oauth: 'refused', message: `Could not reach the sign-in address: ${e instanceof Error ? e.message : 'no answer'}.` })
    }
    const j = (got.json ?? {}) as Record<string, unknown>
    if (got.status < 200 || got.status >= 300 || typeof j.access_token !== 'string') return void back({ oauth: 'refused', message: `Sign-in was refused (${got.status}${typeof j.error === 'string' ? `: ${j.error}` : ''}).` })
    if (typeof j.refresh_token !== 'string' || !j.refresh_token) return void back({ oauth: 'refused', message: 'No refresh token came back: ask for offline access (e.g. access_type=offline, or the refresh_token scope).' })
    setSecrets(c.connector_id, { ...secrets, refresh_token: j.refresh_token })
    const life = typeof j.expires_in === 'number' ? j.expires_in : Number(j.expires_in) || 3600
    tokens.set(c.connector_id, { value: j.access_token, until: Date.now() + Math.max(60, life - 60) * 1000, instance_url: typeof j.instance_url === 'string' ? j.instance_url : undefined, api_domain: typeof j.api_domain === 'string' ? j.api_domain : undefined })
    actorStore.run({ ...SYSTEM_ACTOR, id: row.user_id, tenant_id: row.tenant_id }, () => recordAudit('connector.signed_in', { id: c.connector_id }))
    back({ oauth: 'ok' })
  })
})
