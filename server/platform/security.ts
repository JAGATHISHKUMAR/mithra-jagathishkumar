/**
 * Sign-in security an org admin sets for the organisation (Admin → Security):
 *
 *   - sign out after a time without use (every request moves the clock on; checked on the server, so a stolen
 *     token left unused stops working),
 *   - how many devices one person may be signed in on at once (the oldest session ends when a new one starts),
 *   - office network ranges: people in the chosen roles may only use MITHRA from those IPv4 or IPv6 ranges. Field roles are
 *     normally left out because they work on mobile data.
 *
 * When a session ends this way the app clears what it kept on the device (src/services/auth/session.ts), so
 * switching someone off or signing them out everywhere also clears their phone on its next contact.
 */
import { Router, type Request } from 'express'
import { z } from 'zod/v4'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { PlatformError, recordAudit } from './registry.ts'

export const SECURITY_ROLES = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] as const
type SecurityRole = (typeof SECURITY_ROLES)[number]

export type SecurityPolicy = {
  idle_minutes: number | null
  max_sessions: number | null
  ip_ranges: string[]
  ip_roles: SecurityRole[]
  updated_by: string | null
  updated_at: string | null
}

const DEFAULT_IP_ROLES: SecurityRole[] = ['org_admin', 'branch_manager', 'head_office', 'hr']

type Row = { idle_minutes: number | null; max_sessions: number | null; ip_ranges: string | null; ip_roles: string | null; updated_by: string; updated_at: string }

export function securityPolicy(tenant: string): SecurityPolicy {
  const r = platformDb().prepare('SELECT * FROM tenant_security WHERE tenant_id = ?').get(tenant) as Row | undefined
  if (!r) return { idle_minutes: null, max_sessions: null, ip_ranges: [], ip_roles: DEFAULT_IP_ROLES, updated_by: null, updated_at: null }
  return {
    idle_minutes: r.idle_minutes,
    max_sessions: r.max_sessions,
    ip_ranges: r.ip_ranges ? (JSON.parse(r.ip_ranges) as string[]) : [],
    ip_roles: r.ip_roles ? (JSON.parse(r.ip_roles) as SecurityRole[]) : DEFAULT_IP_ROLES,
    updated_by: r.updated_by,
    updated_at: r.updated_at,
  }
}

// ---------- Address ranges (IPv4 and IPv6) ----------

const IPV4 = /^(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}$/

/** The address as Express sees it, without the IPv6 wrapper an IPv4 client gets ("::ffff:10.0.0.5"). */
export const clientIp = (req: Pick<Request, 'ip' | 'socket'>) => (req.ip ?? req.socket?.remoteAddress ?? '').replace(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/, '$1').replace(/%.*$/, '')

type Addr = { v: 4 | 6; n: bigint }

function v6(ip: string): bigint | null {
  if (!/^[0-9a-f:]+$/i.test(ip)) return null
  const parts = ip.split('::')
  if (parts.length > 2) return null
  const head = parts[0] ? parts[0].split(':') : []
  const tail = parts.length === 2 && parts[1] ? parts[1].split(':') : []
  const fill = parts.length === 2 ? 8 - head.length - tail.length : 0
  if (parts.length === 2 ? fill < 1 : head.length !== 8) return null
  const groups = [...head, ...Array<string>(fill).fill('0'), ...tail]
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return null
  return groups.reduce((n, g) => (n << 16n) + BigInt(parseInt(g, 16)), 0n)
}

function addr(ip: string): Addr | null {
  if (IPV4.test(ip)) return { v: 4, n: ip.split('.').reduce((n, part) => (n << 8n) + BigInt(part), 0n) }
  const n = v6(ip)
  return n === null ? null : { v: 6, n }
}

/** A range is "10.1.0.0/16", "2001:db8::/48" or one address ("203.0.113.7", "2001:db8::7"). Null for anything else. */
export function parseRange(text: string): { v: 4 | 6; base: bigint; bits: number } | null {
  const [ip, bitsText, extra] = text.trim().split('/')
  const a = extra === undefined ? addr(ip) : null
  if (!a) return null
  const max = a.v === 4 ? 32 : 128
  const bits = bitsText === undefined ? max : /^\d{1,3}$/.test(bitsText) ? Number(bitsText) : NaN
  // Very wide ranges (a /4 of the internet) are almost always a typing mistake.
  if (!(bits >= (a.v === 4 ? 8 : 16) && bits <= max)) return null
  return { v: a.v, base: a.n, bits }
}

export function ipInRanges(ip: string, ranges: string[]): boolean {
  const a = addr(ip)
  if (!a) return false
  return ranges.some((text) => {
    const r = parseRange(text)
    if (!r || r.v !== a.v) return false
    const shift = BigInt((r.v === 4 ? 32 : 128) - r.bits)
    return a.n >> shift === r.base >> shift
  })
}

const appliesTo = (p: SecurityPolicy, role: string) => p.ip_ranges.length > 0 && (p.ip_roles as string[]).includes(role)

/** Refuses a sign-in, or a request, from outside the office ranges for a role they apply to. */
export function assertIpAllowed(tenant: string, role: string, req: Pick<Request, 'ip' | 'socket'>) {
  const p = securityPolicy(tenant)
  if (!appliesTo(p, role)) return
  const ip = clientIp(req)
  if (!ipInRanges(ip, p.ip_ranges))
    throw new PlatformError(403, 'IP_NOT_ALLOWED', `Your organisation allows this account only from its office network. This device’s address (${ip || 'unknown'}) is not on the list.`, {
      remediation: 'Connect to the office network (or its VPN), or ask your org admin to add this address in Admin → Security.',
    })
}

// ---------- Sessions ----------

/**
 * Checks a session on use: ended when it was idle too long; otherwise its last use moves on (written at most once a
 * minute, so busy pages do not write on every call).
 */
export function touchSession(tokenHash: string, tenant: string, lastSeen: string | null, createdAt: string) {
  const p = securityPolicy(tenant)
  const now = Date.now()
  const last = Date.parse(lastSeen ?? createdAt)
  if (p.idle_minutes && now - last > p.idle_minutes * 60_000) {
    platformDb().prepare('DELETE FROM app_session WHERE token_hash = ?').run(tokenHash)
    throw new PlatformError(401, 'UNAUTHENTICATED', `You were signed out after ${p.idle_minutes} minutes without use. Sign in again.`)
  }
  if (now - last > 60_000) platformDb().prepare('UPDATE app_session SET last_seen_at = ? WHERE token_hash = ?').run(new Date(now).toISOString(), tokenHash)
}

/** After a new sign-in: ends the oldest sessions beyond the organisation's limit. */
export function trimSessions(userId: string, tenant: string) {
  const p = securityPolicy(tenant)
  if (!p.max_sessions) return
  const rows = platformDb().prepare('SELECT token_hash FROM app_session WHERE user_id = ? ORDER BY created_at DESC').all(userId) as { token_hash: string }[]
  for (const r of rows.slice(p.max_sessions)) platformDb().prepare('DELETE FROM app_session WHERE token_hash = ?').run(r.token_hash)
}

export const signedInDevices = (userId: string) =>
  (platformDb().prepare('SELECT COUNT(*) AS n FROM app_session WHERE user_id = ? AND expires_at > ?').get(userId, nowIso()) as { n: number }).n

// ---------- Admin ----------

const Body = z.object({
  idle_minutes: z.number().int().min(5, 'At least 5 minutes.').max(24 * 60, 'At most 24 hours (1440 minutes).').nullable(),
  max_sessions: z.number().int().min(1, 'At least 1 device.').max(10, 'At most 10 devices.').nullable(),
  ip_ranges: z.array(z.string().trim().max(49)).max(50, 'At most 50 ranges.'),
  ip_roles: z.array(z.enum(SECURITY_ROLES)).max(SECURITY_ROLES.length),
})

export const securityRouter = Router()

securityRouter.use((_req, _res, next) => {
  if (currentActor().role !== 'org_admin') throw new PlatformError(403, 'FORBIDDEN', 'Only org admins can change sign-in security.')
  next()
})

securityRouter.get('/', (req, res) => {
  res.json({ policy: securityPolicy(tenantId()), your_ip: clientIp(req) })
})

/** Saves the policy; `ip` is the address of the admin saving it (they may not lock themselves out). */
export function saveSecurity(raw: unknown, ip: string) {
  const r = Body.safeParse(raw)
  if (!r.success)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'Some settings need attention.', { issues: r.error.issues.map((i) => ({ path: i.path.join('.'), code: 'INVALID', message: i.message })) })
  const b = r.data
  const ranges = [...new Set(b.ip_ranges.filter(Boolean))]
  const bad = ranges.filter((x) => !parseRange(x))
  if (bad.length)
    throw new PlatformError(422, 'VALIDATION_FAILED', `${bad.join(', ')} ${bad.length === 1 ? 'is' : 'are'} not an IPv4 address or range.`, {
      issues: [{ path: 'ip_ranges', code: 'INVALID_RANGE', message: 'Write an address (203.0.113.7, 2001:db8::7) or a range (10.20.0.0/16, 2001:db8::/48).' }],
    })
  if (ranges.length && !b.ip_roles.length)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'Choose who the office ranges apply to.', { issues: [{ path: 'ip_roles', code: 'REQUIRED', message: 'Choose at least one role.' }] })
  // Never lock out the admin making the change.
  const me = currentActor()
  if (ranges.length && (b.ip_roles as string[]).includes(me.role) && !ipInRanges(ip, ranges))
    throw new PlatformError(422, 'WOULD_LOCK_YOU_OUT', `Your own address (${ip || 'unknown'}) is not in these ranges, so saving would sign you out for good.`, {
      issues: [{ path: 'ip_ranges', code: 'WOULD_LOCK_YOU_OUT', message: `Add ${ip} (or its range) first.` }],
      remediation: `Add ${ip} or your office range to the list.`,
    })
  platformDb()
    .prepare(
      `INSERT INTO tenant_security (tenant_id, idle_minutes, max_sessions, ip_ranges, ip_roles, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (tenant_id) DO UPDATE SET idle_minutes = excluded.idle_minutes, max_sessions = excluded.max_sessions, ip_ranges = excluded.ip_ranges, ip_roles = excluded.ip_roles, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    )
    .run(tenantId(), b.idle_minutes, b.max_sessions, JSON.stringify(ranges), JSON.stringify(b.ip_roles), me.id, nowIso())
  recordAudit('security.updated', { idle_minutes: b.idle_minutes, max_sessions: b.max_sessions, ip_ranges: ranges, ip_roles: b.ip_roles })
  return { policy: securityPolicy(tenantId()), your_ip: ip }
}

securityRouter.put('/', (req, res) => res.json(saveSecurity(req.body, clientIp(req))))
