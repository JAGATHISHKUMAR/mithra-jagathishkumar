/**
 * Sign-in and roles (Product Bible Ch.9), kept small: username + password, Google or an SMS code (identity.ts),
 * opaque bearer tokens, five roles
 * in each customer organisation, plus Super Admin operators (the vendor's staff, Ch.36) in the platform account.
 *
 *   org_admin       everything, including the Studio, templates, changesets, audit and users
 *   branch_manager  every record of the branch; no configuration
 *   head_office     like a manager, across every branch: people, approvals, claims; no configuration
 *   hr              people: work days, claims (approves and pays) and incentives; records as a manager; no configuration
 *   field_officer   only records assigned to their own officer record (see scopeOf in data.ts); no configuration
 *
 * Passwords are stored as scrypt hashes with a per-user salt; sessions store only the SHA-256 of the token.
 * The first org admin is created from the setup screen, only on the computer that runs the server.
 */
import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod/v4'
import { homePortalOf, isStaff, PORTAL_IDS, PORTALS, portalAllows, type PortalId } from '../../shared/portals.ts'
import { actorStore, currentActor, newId, nowIso, PLATFORM_TENANT, platformDb, tenantId, tx, type Actor, type Role } from './db.ts'
import { assertLicence, assertTenantUsable, ensureBilling, liveTenantOf, mapTokenFor, tenantById } from './billing.ts'
import { PlatformError, recordAudit } from './registry.ts'
import { actorForKey, KEY_PREFIX } from './apiKeys.ts'
import { assertIpAllowed, signedInDevices, touchSession, trimSessions } from './security.ts'
import { assertMethod, finishPhoneSignIn, normaliseEmail, normalisePhone, signInMethods, startPhoneSignIn, verifyGoogleCredential } from './identity.ts'

export const ROLES = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] as const satisfies readonly Role[]
/** The object whose records stand for field officers. Installed by the BFSI Field Collection template. */
export const PERSON_OBJECT = 'mw__officer'
const SESSION_MS = 30 * 24 * 3_600_000

type UserRow = {
  user_id: string
  tenant_id: string
  username: string
  display_name: string
  password_hash: string
  email: string | null
  phone: string | null
  role: Role
  person_object: string | null
  person_record_id: string | null
  access_role?: string | null
  active: number
  created_at: string
  updated_at: string
}

// ---------- Passwords and tokens ----------

export function hashPassword(password: string): string {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`
}

/** Stored for people who sign in only with Google or an SMS code: no password can match it. */
export const NO_PASSWORD = 'none'
/** A new account whose password hash is still being made on the worker threads (see finishPasswords). No password matches it. */
export const PENDING_PASSWORD = 'pending'

const scryptAsync = promisify(scrypt) as (password: string, salt: Buffer, length: number) => Promise<Buffer>

/**
 * The same hash as hashPassword, made on the worker threads. Hashing is deliberately slow (about 50 ms); done on the
 * request thread, 60 people signing in at once, or a bulk import of 100 people, froze every other request for seconds.
 */
export async function hashPasswordAsync(password: string): Promise<string> {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('hex')}$${(await scryptAsync(password, salt, 64)).toString('hex')}`
}

/**
 * Whether a password matches a stored hash, without blocking other requests. A stored value that is not a hash
 * (a Google-only account, a pending one) is still compared against a real one, so the time taken does not tell a
 * stranger which usernames exist.
 */
async function verifyPasswordAsync(password: string, stored: string): Promise<boolean> {
  const [kind, salt, hash] = stored.split('$')
  const real = kind === 'scrypt' && !!salt && !!hash
  const [, s2, h2] = (real ? stored : DUMMY_HASH).split('$')
  const expected = Buffer.from(h2, 'hex')
  const actual = await scryptAsync(password, Buffer.from(s2, 'hex'), expected.length)
  return timingSafeEqual(actual, expected) && real
}

/**
 * Give new accounts their real password hash. Bulk imports add accounts with PENDING_PASSWORD inside their transaction
 * (so a dry run costs nothing), then call this after it commits and before the first passwords are shown to anyone.
 */
export async function finishPasswords(pairs: { id: string; password: string }[]): Promise<void> {
  const hashes = await Promise.all(pairs.map((p) => hashPasswordAsync(p.password)))
  const d = platformDb()
  tx(() => {
    pairs.forEach((p, i) => d.prepare('UPDATE app_user SET password_hash = ? WHERE user_id = ? AND password_hash = ?').run(hashes[i], p.id, PENDING_PASSWORD))
  })
}

// Compared against when the username does not exist, so a wrong username costs as much time as a wrong password.
const DUMMY_HASH = hashPassword(randomBytes(12).toString('hex'))

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')

function issueSession(u: Pick<UserRow, 'user_id' | 'tenant_id' | 'role'>, req?: Request) {
  // Office network ranges (Admin → Security) are checked before a session exists.
  if (req) assertIpAllowed(u.tenant_id, u.role, req)
  const userId = u.user_id
  const token = randomBytes(32).toString('base64url')
  const now = Date.now()
  const expires = new Date(now + SESSION_MS).toISOString()
  const d = platformDb()
  d.prepare('DELETE FROM app_session WHERE expires_at < ?').run(new Date(now).toISOString())
  d.prepare('INSERT INTO app_session (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES (?, ?, ?, ?, ?)').run(sha256(token), userId, new Date(now).toISOString(), expires, new Date(now).toISOString())
  trimSessions(userId, u.tenant_id)
  return { token, expires_at: expires, map_token: mapTokenFor({ id: userId, tenant_id: u.tenant_id }, expires) }
}

/** A new session for a user, as sign-in returns it (the sandbox opens one for an admin's sandbox user). */
export function sessionFor(userId: string) {
  const u = platformDb().prepare('SELECT * FROM app_user WHERE user_id = ? AND active = 1').get(userId) as UserRow | undefined
  if (!u) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such user.')
  assertTenantUsable(u.tenant_id)
  return { ...issueSession(u), user: publicUser(u) }
}

// ---------- Users ----------

/** Customer users in every organisation (operators do not count): the setup screen is only for a brand-new server. */
const userCount = () => (platformDb().prepare("SELECT COUNT(*) AS n FROM app_user WHERE role NOT IN ('super_admin', 'billing')").get() as { n: number }).n
const operatorCount = () => (platformDb().prepare("SELECT COUNT(*) AS n FROM app_user WHERE role = 'super_admin'").get() as { n: number }).n
const userById = (id: string, tenant = tenantId()) => platformDb().prepare('SELECT * FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenant, id) as UserRow | undefined
/** Usernames are unique across every organisation, so people sign in with a username alone. */
export const userByName = (username: string) => platformDb().prepare('SELECT * FROM app_user WHERE username = ?').get(username.toLowerCase()) as UserRow | undefined

const toActor = (u: UserRow): Actor => ({ id: u.user_id, name: u.display_name, role: u.role, tenant_id: u.tenant_id, person_object: u.person_object, person_record_id: u.person_record_id, access_role: u.access_role ?? null })

/** The officer record a user is linked to, with its code (FO-01…) so the field screens can open as that officer. */
function personOf(u: Pick<UserRow, 'person_record_id' | 'tenant_id'>) {
  if (!u.person_record_id) return null
  const r = platformDb().prepare('SELECT id, data, deleted_at FROM rec WHERE tenant_id = ? AND id = ?').get(u.tenant_id, u.person_record_id) as { id: string; data: string; deleted_at: string | null } | undefined
  if (!r) return null
  const data = JSON.parse(r.data) as Record<string, unknown>
  return { id: r.id, name: String(data.mw__name ?? r.id), code: typeof data.mw__code === 'string' ? data.mw__code : null, deleted: !!r.deleted_at }
}

const tenantName = (id: string) => {
  try {
    return tenantById(id).name
  } catch {
    return id
  }
}

const sandboxOf = (id: string) => {
  const live = liveTenantOf(id)
  return live === id ? null : { id: live, name: tenantName(live) }
}

export function publicUser(u: UserRow) {
  return {
    id: u.user_id,
    username: u.username,
    name: u.display_name,
    role: u.role,
    org: { id: u.tenant_id, name: tenantName(u.tenant_id), sandbox_of: sandboxOf(u.tenant_id) },
    person: personOf(u),
    email: u.email,
    phone: u.phone,
    /** The ways this person can sign in. */
    sign_in: {
      password: u.password_hash !== NO_PASSWORD,
      google: !!u.email,
      phone: !!u.phone,
      google_linked: !!platformDb().prepare("SELECT 1 FROM app_identity WHERE user_id = ? AND provider = 'google'").get(u.user_id),
    },
    active: !!u.active,
    created_at: u.created_at,
    updated_at: u.updated_at,
  }
}

// ---------- First org admin ----------

/** True while no one can sign in yet. */
/**
 * A brand-new server: nobody at all can sign in. Setup is one path (SaaS): create the MITHRA operator on the
 * server's own computer; operators then create each customer with its first admin, and admins invite their people.
 */
export const needsSetup = () => userCount() === 0 && operatorCount() === 0

export const isLoopback = (a: string | undefined) => !!a && (a === '::1' || a.startsWith('127.') || a.startsWith('::ffff:127.'))

/**
 * The first org admin can only be created on the computer that runs the server, so nobody else on the network
 * (a phone on the same Wi-Fi, a hosted site) can claim the server first. The Vite dev/preview proxy adds the real
 * client address to X-Forwarded-For; the last entry is the one the proxy added, so earlier (forgeable) ones are ignored.
 */
export function fromThisComputer(req: Request): boolean {
  if (!isLoopback(req.socket.remoteAddress)) return false
  const header = req.headers['x-forwarded-for']
  const hops = (Array.isArray(header) ? header.join(',') : (header ?? '')).split(',').map((s) => s.trim()).filter(Boolean)
  return hops.length === 0 || isLoopback(hops[hops.length - 1])
}

// ---------- Sign-in throttle ----------

/** Wrong passwords for one username from one address. */
const MAX_FAILURES = 5
/**
 * Wrong passwords (and checks still under way) from one address across ALL usernames: someone trying many people's
 * accounts with a list of common passwords never trips the per-username limit. Generous, because an office, or a mobile
 * carrier's address shared by thousands of phones, is one address; LOGIN_ADDRESS_FAILURES changes it.
 */
const MAX_FAILURES_PER_ADDRESS = Number(process.env.LOGIN_ADDRESS_FAILURES) > 0 ? Number(process.env.LOGIN_ADDRESS_FAILURES) : 200
const WINDOW_MS = 15 * 60_000
/** The table is bounded: a flood of made-up usernames must not grow it for ever. */
const MAX_TRACKED = 20_000
const failures = new Map<string, { n: number; first: number }>()

function throttleKey(req: Request, username: string) {
  return `${username.toLowerCase()}|${req.ip ?? ''}`
}
const addressKey = (req: Request) => `*|${req.ip ?? ''}`

function checkThrottle(key: string, max = MAX_FAILURES, what = 'wrong passwords') {
  const f = failures.get(key)
  if (!f) return
  if (Date.now() - f.first > WINDOW_MS) return void failures.delete(key)
  if (f.n >= max) {
    const minutes = Math.ceil((f.first + WINDOW_MS - Date.now()) / 60_000)
    throw new PlatformError(429, 'TOO_MANY_ATTEMPTS', `Too many ${what}. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, { remediation: 'Ask your org admin to reset your password if you have forgotten it.' })
  }
}

function noteFailure(key: string) {
  const f = failures.get(key)
  if (!f || Date.now() - f.first > WINDOW_MS) {
    failures.delete(key)
    failures.set(key, { n: 1, first: Date.now() })
    if (failures.size > MAX_TRACKED) pruneFailures()
  } else f.n++
}

/** Take back one counted attempt (the attempt was right after all). */
function forgive(key: string) {
  const f = failures.get(key)
  if (!f) return
  if (f.n <= 1) failures.delete(key)
  else f.n--
}

/** Drop entries whose window has passed; if the table is still over its bound, drop the oldest. */
function pruneFailures() {
  const now = Date.now()
  for (const [k, f] of failures) if (now - f.first > WINDOW_MS) failures.delete(k)
  for (const k of failures.keys()) {
    if (failures.size <= MAX_TRACKED * 0.8) break
    failures.delete(k)
  }
}

// ---------- Middleware ----------

const unauthenticated = () =>
  new PlatformError(401, 'UNAUTHENTICATED', 'Sign in to continue.', { remediation: 'Send Authorization: Bearer <token> from POST /api/v1/auth/login.' })

/** Resolve the bearer token to a user and run the rest of the request as them. */
export function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!token) throw unauthenticated()
  if (token.startsWith(KEY_PREFIX)) {
    // Another system, with a key an admin made: records API only, within the key's scope.
    const a = actorForKey(token, req)
    assertTenantUsable(a.tenant_id)
    res.locals.apiKey = a.key_id
    return actorStore.run(a, next)
  }
  const u = platformDb()
    .prepare('SELECT u.*, s.expires_at AS session_expires_at, s.last_seen_at AS session_seen_at, s.created_at AS session_created_at FROM app_session s JOIN app_user u ON u.user_id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1')
    .get(sha256(token), nowIso()) as (UserRow & { session_expires_at: string; session_seen_at: string | null; session_created_at: string }) | undefined
  if (!u) throw new PlatformError(401, 'UNAUTHENTICATED', 'Your session has ended. Sign in again.')
  assertTenantUsable(u.tenant_id)
  // Admin → Security: signed out after a time without use; office ranges for some roles.
  touchSession(sha256(token), u.tenant_id, u.session_seen_at, u.session_created_at)
  assertIpAllowed(u.tenant_id, u.role, req)
  res.locals.sessionExpiresAt = u.session_expires_at
  actorStore.run(toActor(u), next)
}

const ROLE_LABEL: Record<Role, string> = { org_admin: 'org admins', branch_manager: 'branch managers', head_office: 'head office', hr: 'HR', field_officer: 'field officers', super_admin: 'MITHRA operators', billing: 'MITHRA finance' }

export function requireRole(...roles: Role[]) {
  return (_req: Request, _res: Response, next: NextFunction) => {
    const r = currentActor().role
    if (r === 'system' || roles.includes(r)) return next()
    throw new PlatformError(403, 'FORBIDDEN', `Only ${roles.map((x) => ROLE_LABEL[x]).join(' and ')} can do this.`, { remediation: 'Ask your org admin.' })
  }
}

// ---------- Routes (mounted at /api/v1/auth) ----------

export const Username = z.string().trim().toLowerCase().regex(/^[a-z0-9._-]{3,40}$/, 'Use 3–40 letters, digits, dots, dashes or underscores.')
// The few everyone tries first: one repeated character, a digit run, or "password".
const GUESSABLE = /^(?:(.)\1+|0?123456789?0?|password\d{0,4}|qwerty(?:ui|uiop|123)?\d{0,2})$/i
export const Password = z.string().min(8, 'Use at least 8 characters.').max(200).refine((p) => !GUESSABLE.test(p), 'That password is too easy to guess.')
export const Name = z.string().trim().min(1, 'Enter a name.').max(80)

export function parse<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body ?? {})
  if (r.success) return r.data
  const issues = r.error.issues.map((i) => ({ code: 'INVALID', message: i.message, path: i.path.join('.') }))
  throw new PlatformError(422, 'VALIDATION_FAILED', issues.length === 1 ? issues[0].message : `${issues.length} fields need attention.`, { issues })
}

/** Optional sign-in email (Google account) and mobile number; an empty string removes one. */
export const Contact = {
  email: z.union([z.literal(''), z.email('Enter an email address like name@gmail.com.').max(120)]).nullish(),
  phone: z.string().trim().max(24).nullish(),
}

const issue = (path: string, message: string, code = 'INVALID') => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code, message, path }] })

/**
 * Normalise an email / phone and check nobody else signs in with it (they are unique across every organisation,
 * because the sign-in screen does not ask which organisation). undefined = leave as is; null = remove.
 */
export function checkContact(input: { email?: string | null; phone?: string | null }, selfId: string | null, prefix = '') {
  const d = platformDb()
  let email: string | null | undefined = input.email === undefined ? undefined : input.email ? normaliseEmail(input.email) : null
  let phone: string | null | undefined = undefined
  if (input.phone !== undefined) {
    if (!input.phone) phone = null
    else {
      phone = normalisePhone(input.phone)
      if (!phone) throw issue(`${prefix}phone`, 'Enter a 10-digit mobile number, or an international number starting with +.')
    }
  }
  if (email && d.prepare('SELECT 1 FROM app_user WHERE email = ? AND user_id <> ?').get(email, selfId ?? ''))
    throw issue(`${prefix}email`, 'Someone already signs in with this email.', 'DUPLICATE_VALUE')
  if (phone && d.prepare('SELECT 1 FROM app_user WHERE phone = ? AND user_id <> ?').get(phone, selfId ?? ''))
    throw issue(`${prefix}phone`, 'Someone already signs in with this mobile number.', 'DUPLICATE_VALUE')
  email = email ?? (input.email === undefined ? undefined : null)
  return { email, phone }
}

/**
 * Add a person. They need at least one way in: a password, a Google email or a mobile number.
 * Shared by org admins (Users), operators (a customer's admin) and nobody else.
 */
export function insertUser(u: { tenant: string; username: string; name: string; role: Role; password?: string | null; /** A hash already made (hashPasswordAsync). */ passwordHash?: string | null; /** Store PENDING_PASSWORD and let the caller call finishPasswords once the transaction has committed. */ deferHash?: boolean; email?: string | null; phone?: string | null; person?: string | null }, prefix = '') {
  const c = checkContact({ email: u.email ?? null, phone: u.phone ?? null }, null, prefix)
  if (!u.password && !u.passwordHash && !c.email && !c.phone)
    throw issue(`${prefix}password`, 'Give them a password, a Google email or a mobile number to sign in with.', 'REQUIRED')
  const at = nowIso()
  const id = newId('usr')
  platformDb()
    .prepare('INSERT INTO app_user (user_id, tenant_id, username, display_name, password_hash, email, phone, role, person_object, person_record_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(id, u.tenant, u.username, u.name, u.passwordHash ?? (u.password ? (u.deferHash ? PENDING_PASSWORD : hashPassword(u.password)) : NO_PASSWORD), c.email ?? null, c.phone ?? null, u.role, u.person ? PERSON_OBJECT : null, u.person ?? null, at, at)
  return id
}

/** A field officer must be linked to a live officer record that no other active user already holds. */
function checkPerson(role: Role, personId: string | null | undefined, selfId: string | null): string | null {
  if (role !== 'field_officer') return null
  if (!personId) throw new PlatformError(422, 'VALIDATION_FAILED', 'Choose the officer record this person signs in as.', { issues: [{ code: 'REQUIRED', message: 'Choose the officer record this person signs in as.', path: 'person_record_id' }] })
  const r = platformDb().prepare('SELECT object FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), personId) as { object: string } | undefined
  if (!r || r.object !== PERSON_OBJECT)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'That officer record does not exist.', { issues: [{ code: 'LOOKUP_NOT_FOUND', message: 'That officer record does not exist.', path: 'person_record_id' }] })
  const taken = platformDb().prepare('SELECT display_name FROM app_user WHERE tenant_id = ? AND person_record_id = ? AND active = 1 AND user_id <> ?').get(tenantId(), personId, selfId ?? '') as { display_name: string } | undefined
  if (taken) throw new PlatformError(422, 'VALIDATION_FAILED', `${taken.display_name} already signs in as this officer.`, { issues: [{ code: 'DUPLICATE_VALUE', message: `${taken.display_name} already signs in as this officer.`, path: 'person_record_id' }] })
  return personId
}

const activeAdmins = (exceptId: string) =>
  (platformDb().prepare("SELECT COUNT(*) AS n FROM app_user WHERE tenant_id = ? AND role = 'org_admin' AND active = 1 AND user_id <> ?").get(tenantId(), exceptId) as { n: number }).n

export const authRouter = Router()

authRouter.get('/status', (req, res) =>
  // setup_allowed_here: this browser may create the operator (the only first-run step).
  res.json({ needs_setup: needsSetup(), setup_allowed_here: needsSetup() && fromThisComputer(req), operator_setup_allowed_here: operatorCount() === 0 && fromThisComputer(req), methods: signInMethods() }),
)

/**
 * The first Super Admin operator (the vendor's staff, not a customer). Like the first org admin, it can only be
 * created on the server's own computer, and only once; further operators are added the same way for now.
 */
authRouter.post('/operator-setup', (req, res) => {
  const body = parse(z.object({ name: Name, username: Username, password: Password }), req.body)
  if (operatorCount() > 0) throw new PlatformError(409, 'ALREADY_SET_UP', 'This server already has a MITHRA operator.', { remediation: 'Sign in instead.' })
  if (!fromThisComputer(req))
    throw new PlatformError(403, 'SETUP_NOT_LOCAL', 'The operator account can only be created on the computer that runs the MITHRA server.', { remediation: 'Open /signin on the MITHRA site in a browser on that computer and set it up there.' })
  const u = createOperator(body)
  res.status(201).json({ ...issueSession(u), user: publicUser(u) })
})

/**
 * Add a MITHRA operator (Super Admin). The web route above allows only the first one, from the server's own
 * computer; `npm run operator` on the server (server/cli.ts) adds any, which is how a hosted server is set up.
 */
export function createOperator(o: { name: string; username: string; password?: string | null; email?: string | null; phone?: string | null; role?: 'super_admin' | 'billing' }) {
  if (userByName(o.username)) throw issue('username', 'That username is taken.', 'DUPLICATE_VALUE')
  ensureBilling()
  const id = insertUser({ tenant: PLATFORM_TENANT, username: o.username, name: o.name, role: o.role ?? 'super_admin', password: o.password, email: o.email, phone: o.phone })
  const u = userById(id, PLATFORM_TENANT)!
  actorStore.run(toActor(u), () => recordAudit('auth.operator_setup', { user: id, username: u.username, role: u.role }))
  return u
}

authRouter.post('/login', async (req, res) => {
  assertMethod('password')
  const body = parse(z.object({ username: z.string().trim().min(1, 'Enter your username.').max(80), password: z.string().min(1, 'Enter your password.').max(200), ...PortalField }), req.body)
  const key = throttleKey(req, body.username)
  const address = addressKey(req)
  checkThrottle(address, MAX_FAILURES_PER_ADDRESS, 'failed sign-ins from this network')
  checkThrottle(key)
  // The check takes a moment (it runs on a worker thread), so the attempt is counted first: sixty guesses sent at once
  // must not all pass the limit before any of them is counted. A right password takes the count back.
  noteFailure(key)
  noteFailure(address)
  const u = userByName(body.username)
  const ok = (await verifyPasswordAsync(body.password, u?.password_hash ?? DUMMY_HASH)) && !!u
  if (!ok || !u) throw new PlatformError(401, 'BAD_CREDENTIALS', 'Wrong username or password.')
  failures.delete(key)
  forgive(address)
  if (!u.active) throw new PlatformError(403, 'USER_INACTIVE', 'This account is switched off.', { remediation: 'Ask your org admin to switch it back on.' })
  assertPortal(u, body.portal)
  assertTenantUsable(u.tenant_id)
  res.json({ ...issueSession(u, req), user: publicUser(u) })
})

/** Which portal the sign-in page belongs to (each has its own link); none = the general sign-in at /. */
const PortalField = { portal: z.enum(PORTAL_IDS).optional() }

/**
 * Each portal lets in only the people it is for, so an operator's account works only in the MITHRA Console and a
 * field officer cannot sign in to the admin's page. The answer names the portal the person should use.
 */
function assertPortal(u: UserRow, portal: PortalId | undefined) {
  if (!portal || portalAllows(portal, u.role)) return
  const home = PORTALS[homePortalOf(u.role)]
  const e = new PlatformError(403, 'WRONG_PORTAL', `This sign-in page is for ${PORTALS[portal].audience.split(':')[0]}. Your account signs in to ${home.title}.`, { remediation: `Open ${home.title} at ${home.path}.` })
  Object.assign(e, { current: { portal: home.id, path: home.path, title: home.title } })
  throw e
}

/** The account a verified Google / phone sign-in belongs to, if it may sign in. */
function signInAs(u: UserRow | undefined, how: string, req: Request, portal?: PortalId) {
  if (!u) throw new PlatformError(403, 'NO_ACCOUNT', `No MITHRA account uses ${how}.`, { remediation: 'Ask your org admin to add it to your account in Admin → Users.' })
  if (!u.active) throw new PlatformError(403, 'USER_INACTIVE', 'This account is switched off.', { remediation: 'Ask your org admin to switch it back on.' })
  assertPortal(u, portal)
  assertTenantUsable(u.tenant_id)
  return { ...issueSession(u, req), user: publicUser(u) }
}

/**
 * Google: the browser gets an ID token from Google Identity Services and sends it here. The first time, the
 * verified email must be the one the admin entered; after that the Google account id is what counts.
 */
authRouter.post('/google', async (req, res) => {
  assertMethod('google')
  const body = parse(z.object({ credential: z.string().min(20).max(4096), ...PortalField }), req.body)
  const g = await verifyGoogleCredential(body.credential)
  const d = platformDb()
  const linked = d.prepare("SELECT u.* FROM app_identity i JOIN app_user u ON u.user_id = i.user_id WHERE i.provider = 'google' AND i.subject = ?").get(g.sub) as UserRow | undefined
  const u = linked ?? (d.prepare('SELECT * FROM app_user WHERE email = ?').get(g.email) as UserRow | undefined)
  if (u?.active) {
    if (linked) d.prepare("UPDATE app_identity SET last_used_at = ?, email = ? WHERE provider = 'google' AND subject = ?").run(nowIso(), g.email, g.sub)
    else d.prepare("INSERT INTO app_identity (provider, subject, user_id, email, created_at, last_used_at) VALUES ('google', ?, ?, ?, ?, ?)").run(g.sub, u.user_id, g.email, nowIso(), nowIso())
  }
  res.json(signInAs(u, g.email, req, body.portal))
})

/** Phone, step 1: send a 6-digit code (if an account has the number). */
authRouter.post('/phone/start', async (req, res) => {
  assertMethod('phone')
  const body = parse(z.object({ phone: z.string().trim().min(1, 'Enter your mobile number.').max(24) }), req.body)
  res.status(202).json(await startPhoneSignIn(body.phone, req.ip))
})

/** Phone, step 2: the code from the SMS. */
authRouter.post('/phone/verify', (req, res) => {
  assertMethod('phone')
  const body = parse(z.object({ otp_id: z.string().min(1).max(60), code: z.string().trim().min(1, 'Enter the code from the SMS.').max(12), ...PortalField }), req.body)
  const userId = finishPhoneSignIn(body.otp_id, body.code)
  res.json(signInAs(platformDb().prepare('SELECT * FROM app_user WHERE user_id = ?').get(userId) as UserRow | undefined, 'this number', req, body.portal))
})

// Everything below needs a signed-in user.
authRouter.use(requireAuth)

authRouter.get('/me', (_req, res) => {
  const a = currentActor()
  res.json({ user: publicUser(userById(a.id)!), map_token: mapTokenFor(a, String(res.locals.sessionExpiresAt)) })
})

authRouter.post('/logout', (req, res) => {
  const token = (req.headers.authorization ?? '').slice(7).trim()
  platformDb().prepare('DELETE FROM app_session WHERE token_hash = ?').run(sha256(token))
  res.status(204).end()
})

authRouter.post('/password', async (req, res) => {
  const body = parse(z.object({ current: z.string().min(1, 'Enter your current password.').max(200), password: Password }), req.body)
  const u = userById(currentActor().id)!
  if (u.password_hash === NO_PASSWORD) throw new PlatformError(409, 'NO_PASSWORD', 'You sign in with Google or an SMS code, so there is no password to change.')
  // Someone holding a stolen session must not be able to guess the password here without limit.
  const guardKey = `password|${u.user_id}`
  checkThrottle(guardKey)
  noteFailure(guardKey) // counted before the check, like a sign-in
  if (!(await verifyPasswordAsync(body.current, u.password_hash))) throw new PlatformError(403, 'BAD_CREDENTIALS', 'Your current password is not right.')
  failures.delete(guardKey)
  const newHash = await hashPasswordAsync(body.password)
  const token = (req.headers.authorization ?? '').slice(7).trim()
  tx(() => {
    platformDb().prepare('UPDATE app_user SET password_hash = ?, updated_at = ? WHERE user_id = ?').run(newHash, nowIso(), u.user_id)
    // Sign out everywhere else.
    platformDb().prepare('DELETE FROM app_session WHERE user_id = ? AND token_hash <> ?').run(u.user_id, sha256(token))
  })
  res.status(204).end()
})

// ---------- User administration (org admins) ----------

authRouter.get('/users', requireRole('org_admin'), (_req, res) => {
  const rows = platformDb().prepare('SELECT * FROM app_user WHERE tenant_id = ? ORDER BY active DESC, display_name').all(tenantId()) as UserRow[]
  res.json({ users: rows.map((r) => ({ ...publicUser(r), devices: signedInDevices(r.user_id) })) })
})

authRouter.post('/users', requireRole('org_admin'), async (req, res) => {
  const body = parse(
    z.object({ username: Username, name: Name, role: z.enum(ROLES, 'Choose a role.'), password: z.union([z.literal(''), Password]).nullish(), person_record_id: z.string().max(80).nullish(), ...Contact }),
    req.body,
  )
  // Hashed first, on a worker thread; every check below runs after it, so two requests for the same username cannot both pass.
  const passwordHash = body.password ? await hashPasswordAsync(body.password) : null
  if (userByName(body.username))
    throw new PlatformError(422, 'VALIDATION_FAILED', 'That username is taken.', { issues: [{ code: 'DUPLICATE_VALUE', message: 'That username is taken.', path: 'username' }] })
  const person = checkPerson(body.role, body.person_record_id, null)
  assertLicence(body.role)
  const id = insertUser({ tenant: tenantId(), username: body.username, name: body.name, role: body.role, password: body.password || null, passwordHash, email: body.email, phone: body.phone, person })
  const made = userById(id)!
  recordAudit('auth.user_created', { user: id, username: body.username, role: body.role, person, email: made.email, phone: made.phone, password: !!body.password })
  res.status(201).json({ user: publicUser(userById(id)!) })
})

authRouter.patch('/users/:id', requireRole('org_admin'), (req, res) => {
  const id = String(req.params.id)
  const u = userById(id)
  if (!u) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such user.')
  const body = parse(z.object({ name: Name.optional(), role: z.enum(ROLES, 'Choose a role.').optional(), person_record_id: z.string().max(80).nullish(), active: z.boolean().optional(), ...Contact }), req.body)
  const c = checkContact({ email: body.email, phone: body.phone }, id)
  const email = c.email === undefined ? u.email : c.email
  const phone = c.phone === undefined ? u.phone : c.phone
  if (u.password_hash === NO_PASSWORD && !email && !phone)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'They would have no way to sign in. Keep an email or a mobile number, or set a password first.', { issues: [{ code: 'REQUIRED', message: 'Keep an email or a mobile number, or set a password first.', path: body.email !== undefined ? 'email' : 'phone' }] })
  const role = body.role ?? u.role
  const active = body.active ?? !!u.active
  if (u.role === 'org_admin' && (role !== 'org_admin' || !active) && activeAdmins(id) === 0)
    throw new PlatformError(409, 'LAST_ADMIN', 'This is the only active org admin.', { remediation: 'Make someone else an org admin first.' })
  const person = checkPerson(role, body.person_record_id === undefined ? u.person_record_id : body.person_record_id, id)
  // Switching someone on takes a licence; moving them to a role of another licence type takes one of that type.
  if (active && !isStaff(role)) {
    if (!u.active) assertLicence(role as Exclude<Role, 'super_admin' | 'billing'>)
    else if (role !== u.role && !isStaff(u.role)) assertLicence(role as Exclude<Role, 'super_admin' | 'billing'>, u.role as Exclude<Role, 'super_admin' | 'billing'>)
  }
  tx(() => {
    platformDb()
      .prepare('UPDATE app_user SET display_name = ?, role = ?, person_object = ?, person_record_id = ?, active = ?, email = ?, phone = ?, updated_at = ? WHERE user_id = ?')
      .run(body.name ?? u.display_name, role, person ? PERSON_OBJECT : null, person, active ? 1 : 0, email, phone, nowIso(), id)
    // A changed email unlinks the Google account that signed in with the old one.
    if (email !== u.email) platformDb().prepare("DELETE FROM app_identity WHERE user_id = ? AND provider = 'google'").run(id)
    // A role change, a new officer link or switching the account off ends that person's sessions.
    if (!active || role !== u.role || person !== u.person_record_id || email !== u.email || phone !== u.phone) platformDb().prepare('DELETE FROM app_session WHERE user_id = ?').run(id)
  })
  recordAudit('auth.user_updated', { user: id, changes: body })
  res.json({ user: publicUser(userById(id)!) })
})

/** Ends every session someone has; each device clears what MITHRA kept on it when it next reaches the server. */
authRouter.post('/users/:id/sign-out', requireRole('org_admin'), (req, res) => {
  const id = String(req.params.id)
  if (!userById(id)) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such user.')
  const ended = Number(platformDb().prepare('DELETE FROM app_session WHERE user_id = ?').run(id).changes)
  recordAudit('auth.signed_out_everywhere', { user: id, sessions: ended })
  res.json({ ended })
})

authRouter.post('/users/:id/password', requireRole('org_admin'), async (req, res) => {
  const id = String(req.params.id)
  if (!userById(id)) throw new PlatformError(404, 'USER_NOT_FOUND', 'No such user.')
  const body = parse(z.object({ password: Password }), req.body)
  const hash = await hashPasswordAsync(body.password)
  tx(() => {
    platformDb().prepare('UPDATE app_user SET password_hash = ?, updated_at = ? WHERE user_id = ?').run(hash, nowIso(), id)
    platformDb().prepare('DELETE FROM app_session WHERE user_id = ?').run(id)
  })
  recordAudit('auth.password_reset', { user: id })
  res.status(204).end()
})
