/**
 * Subscriptions, licences, module entitlements and usage metering (Product Bible Ch.36 §36.3–36.4).
 *
 * Three controls, kept apart as the Bible asks:
 *   entitlements  what the plan includes: a price per user per month, user caps, modules, storage
 *   metering      what each customer used, per metric and day (usage_daily): recorded, never billed or limited
 *   status        trial / active / suspended / closed: a suspended or closed customer cannot sign in
 *
 * Mappls World sees one server key for every customer, so attribution happens here: the app sends a signed
 * map token (not a Mappls key) as the SDK's apiKey, and the proxy in server/index.ts counts each call against
 * the customer the token names before forwarding it with the real key.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  DEFAULT_PLANS,
  LICENCE_OF_ROLE,
  METRICS,
  monthlyBill,
  monthOf,
  storageMbOf,
  upgradePlanDefinition,
  type LicenceType,
  type Metric,
  type Plan,
  type PlanDefinition,
  type TenantStatus,
} from '../../shared/billing.ts'
import { actorStore, currentActor, DEFAULT_TENANT, nowIso, PLATFORM_TENANT, platformDb, tenantId, tx, type Actor } from './db.ts'
import { PlatformError, recordAudit } from './registry.ts'
import { TEMPLATES } from './templates.ts'

/** Usage that reached the Mappls proxy without a valid map token (the built-in demo, or an expired session). */
export const UNATTRIBUTED = 'unattributed'

export const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

// ---------- Seed ----------

let seeded = false

/** Plans and the two built-in accounts exist on every database (idempotent). */
export function ensureBilling() {
  if (seeded) return
  const d = platformDb()
  const at = nowIso()
  tx(() => {
    const has = (d.prepare('SELECT COUNT(*) AS n FROM plan').get() as { n: number }).n
    if (!has) {
      DEFAULT_PLANS.forEach((p, i) =>
        d.prepare('INSERT INTO plan (plan_id, label, price_inr_month, definition, sort) VALUES (?, ?, NULL, ?, ?)').run(p.id, p.label, JSON.stringify(p.definition), i),
      )
    }
    // Plans saved before per-user pricing: per-user prices instead of a flat price, and no call allowances.
    for (const r of d.prepare('SELECT plan_id, definition FROM plan').all() as { plan_id: string; definition: string }[]) {
      const up = upgradePlanDefinition(r.plan_id, JSON.parse(r.definition) as PlanDefinition)
      if (up) d.prepare('UPDATE plan SET price_inr_month = NULL, definition = ? WHERE plan_id = ?').run(JSON.stringify(up), r.plan_id)
    }
    // The organisation that existed before accounts did keeps everything it had: Enterprise, every module.
    d.prepare(
      "INSERT OR IGNORE INTO tenant (tenant_id, name, status, plan_id, modules, created_at, updated_at) VALUES (?, 'MITHRA demo organisation', 'active', 'enterprise', ?, ?, ?)",
    ).run(DEFAULT_TENANT, JSON.stringify(TEMPLATES.map((t) => t.id)), at, at)
    d.prepare("INSERT OR IGNORE INTO tenant (tenant_id, name, status, plan_id, modules, created_at, updated_at) VALUES (?, 'MITHRA operators', 'active', 'enterprise', '[]', ?, ?)").run(
      PLATFORM_TENANT,
      at,
      at,
    )
  })
  seeded = true
}

// ---------- Plans and tenants ----------

type PlanRow = { plan_id: string; label: string; definition: string }
type TenantRow = { tenant_id: string; name: string; status: TenantStatus; plan_id: string; modules: string; trial_ends_at: string | null; status_reason: string | null; created_at: string; updated_at: string }

const toPlan = (r: PlanRow): Plan => ({ id: r.plan_id, label: r.label, definition: JSON.parse(r.definition) as PlanDefinition })

export function listPlans(): Plan[] {
  ensureBilling()
  return (platformDb().prepare('SELECT * FROM plan ORDER BY sort, plan_id').all() as PlanRow[]).map(toPlan)
}

export function planById(id: string): Plan {
  ensureBilling()
  const r = platformDb().prepare('SELECT * FROM plan WHERE plan_id = ?').get(id) as PlanRow | undefined
  if (!r) throw new PlatformError(404, 'PLAN_NOT_FOUND', 'No such plan.')
  return toPlan(r)
}

export type Tenant = Omit<TenantRow, 'modules'> & { modules: string[] }

export function tenantById(id: string): Tenant {
  ensureBilling()
  const r = platformDb().prepare('SELECT * FROM tenant WHERE tenant_id = ?').get(id) as TenantRow | undefined
  if (!r) throw new PlatformError(404, 'TENANT_NOT_FOUND', 'No such customer account.')
  return { ...r, modules: JSON.parse(r.modules) as string[] }
}

/** The organisation that pays for and controls a tenant: its live organisation when the tenant is a sandbox. */
export const liveTenantOf = (id: string) => (platformDb().prepare('SELECT live_id FROM sandbox WHERE tenant_id = ?').get(id) as { live_id: string } | undefined)?.live_id ?? id

/** Customer organisations; their sandboxes are part of them and not listed. */
export function listTenants(): Tenant[] {
  ensureBilling()
  return (platformDb().prepare('SELECT * FROM tenant WHERE tenant_id <> ? AND tenant_id NOT IN (SELECT tenant_id FROM sandbox) ORDER BY created_at').all(PLATFORM_TENANT) as TenantRow[]).map((r) => ({ ...r, modules: JSON.parse(r.modules) as string[] }))
}

/** "trial_ended" when a trial's end date has passed: treated like a suspension until an operator acts. */
export function effectiveStatus(t: Pick<Tenant, 'status' | 'trial_ends_at'>): TenantStatus | 'trial_ended' {
  if (t.status === 'trial' && t.trial_ends_at && t.trial_ends_at < nowIso()) return 'trial_ended'
  return t.status
}

/** Refuse sign-in and requests for a customer that is suspended, closed or past its trial. */
export function assertTenantUsable(id: string) {
  if (id === PLATFORM_TENANT) return
  // A sandbox is open only while its organisation is.
  const live = liveTenantOf(id)
  if (live !== id) return assertTenantUsable(live)
  const t = tenantById(id)
  const s = effectiveStatus(t)
  if (s === 'suspended')
    throw new PlatformError(403, 'ACCOUNT_SUSPENDED', `${t.name} is suspended${t.status_reason ? `: ${t.status_reason}` : '.'}`, { remediation: 'Your org admin can contact MITHRA support to restore access. Your data is kept.' })
  if (s === 'closed') throw new PlatformError(403, 'ACCOUNT_CLOSED', `${t.name} is closed.`, { remediation: 'Contact MITHRA support.' })
  if (s === 'trial_ended') throw new PlatformError(403, 'TRIAL_ENDED', `The trial for ${t.name} has ended.`, { remediation: 'Your org admin can contact MITHRA to choose a plan. Your data is kept.' })
}

// ---------- Entitlements ----------

export function licenceUse(id: string): Record<LicenceType, number> {
  const rows = platformDb().prepare('SELECT role, COUNT(*) AS n FROM app_user WHERE tenant_id = ? AND active = 1 GROUP BY role').all(id) as { role: string; n: number }[]
  const out: Record<LicenceType, number> = { full: 0, field: 0 }
  for (const r of rows) {
    const type = LICENCE_OF_ROLE[r.role as keyof typeof LICENCE_OF_ROLE]
    if (type) out[type] += r.n
  }
  return out
}

/**
 * One more active person with this role must fit the plan's licences.
 * `freeing`: the role the person held before (a role change frees that licence).
 */
export function assertLicence(role: keyof typeof LICENCE_OF_ROLE, freeing?: keyof typeof LICENCE_OF_ROLE | null) {
  const id = tenantId()
  const type = LICENCE_OF_ROLE[role]
  if (freeing && LICENCE_OF_ROLE[freeing] === type) return
  const limit = planById(tenantById(id).plan_id).definition.licences[type]
  if (limit === null) return
  const used = licenceUse(id)[type]
  if (used + 1 > limit)
    throw new PlatformError(403, 'LICENCE_LIMIT', `Your plan allows ${limit} ${type === 'full' ? 'admin and manager' : 'field'} users, and all are in use.`, {
      remediation: 'Switch off someone who no longer needs access, or ask MITHRA to move you to a paid plan (billed per user).',
    })
}

export function assertModule(templateId: string, label: string) {
  if (tenantId() === PLATFORM_TENANT) throw new PlatformError(403, 'FORBIDDEN', 'Operators do not install templates; customers do.')
  if (!tenantById(tenantId()).modules.includes(templateId))
    throw new PlatformError(403, 'MODULE_NOT_IN_PLAN', `${label} is not part of your subscription.`, { remediation: 'Ask MITHRA to add this module to your plan.' })
}

export const moduleEnabled = (templateId: string) => tenantId() === PLATFORM_TENANT || tenantById(tenantId()).modules.includes(templateId)

// ---------- Metering ----------

export function usageForMonth(id: string, month = monthOf(todayIst())): Record<Metric, number> {
  const rows = platformDb().prepare("SELECT metric, SUM(qty) AS qty FROM usage_daily WHERE tenant_id = ? AND day LIKE ? || '-%' GROUP BY metric").all(id, month) as { metric: Metric; qty: number }[]
  const out = Object.fromEntries(Object.keys(METRICS).map((m) => [m, 0])) as Record<Metric, number>
  for (const r of rows) out[r.metric] = r.qty
  return out
}

export function usageByDay(id: string, days: number) {
  const from = new Date(Date.now() + 5.5 * 3_600_000 - (days - 1) * 86_400_000).toISOString().slice(0, 10)
  return platformDb().prepare('SELECT day, metric, qty FROM usage_daily WHERE tenant_id = ? AND day >= ? ORDER BY day').all(id, from) as { day: string; metric: Metric; qty: number }[]
}

/**
 * Record `qty` of a metric for a customer. Never refused: the subscription is per user, so use is only counted
 * (for MITHRA's own Mappls World and AI bills). Unattributed usage is recorded under its own name.
 */
export function meter(tenant: string, metric: Metric, qty = 1) {
  ensureBilling()
  // Work in a sandbox counts as its organisation's.
  const id = tenant === UNATTRIBUTED ? tenant : liveTenantOf(tenant)
  platformDb()
    .prepare('INSERT INTO usage_daily (tenant_id, metric, day, qty) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id, metric, day) DO UPDATE SET qty = qty + excluded.qty')
    .run(id, metric, todayIst(), qty)
}

/** Which metric a Mappls proxy path counts towards, or null for calls that are free (config, health). */
export function mapplsMetric(path: string): Metric | null {
  if (path.startsWith('/v1/styles/')) return 'mappls.map_load'
  if (path.startsWith('/v1/tiles/') || path.startsWith('/v1/fonts/') || path.startsWith('/v1/sprites/') || path.startsWith('/v1/models/')) return 'mappls.tiles'
  if (path.startsWith('/v1/config') || path.startsWith('/v1/immersive/config') || path.startsWith('/v1/health')) return null
  return 'mappls.api'
}

// ---------- Account summary (Studio "Plan & usage", Super Admin) ----------

export function accountSummary(id: string) {
  const t = tenantById(id)
  const plan = planById(t.plan_id)
  const used = usageForMonth(id)
  const licences = licenceUse(id)
  return {
    tenant: { id: t.tenant_id, name: t.name, status: t.status, effective_status: effectiveStatus(t), status_reason: t.status_reason, trial_ends_at: t.trial_ends_at, created_at: t.created_at },
    plan,
    month: monthOf(todayIst()),
    modules: TEMPLATES.map((m) => ({ id: m.id, label: m.label, pattern: m.pattern, enabled: t.modules.includes(m.id) })),
    licences: (['full', 'field'] as const).map((type) => ({ type, used: licences[type], limit: plan.definition.licences[type] })),
    bill: monthlyBill(plan.definition, licences),
    usage: (Object.keys(METRICS) as Metric[]).map((m) => ({ metric: m, label: METRICS[m].label, used: used[m] })),
    storage: storageUse(id),
    invoices: invoicesOf(id).slice(0, 12),
  }
}

// ---------- Invoices (issued by MITHRA finance: server/platform/finance.ts) ----------

export type InvoiceRow = {
  invoice_id: string
  number: string
  tenant_id: string
  month: string
  plan_id: string
  lines: string
  amount: number
  issued_at: string
  issued_by: string
  due_on: string
  status: 'due' | 'paid' | 'void'
  paid_on: string | null
  payment_ref: string | null
  closed_by: string | null
  note: string | null
}

/** An invoice as the screens show it: lines parsed, and how many days past due an unpaid one is. */
export function toInvoice(r: InvoiceRow) {
  const today = todayIst()
  const overdueDays = r.status === 'due' && r.due_on < today ? Math.round((Date.parse(today) - Date.parse(r.due_on)) / 86_400_000) : 0
  // The open Razorpay payment link, if finance sent one (server/platform/payments.ts).
  const link = r.status === 'due' ? (platformDb().prepare("SELECT short_url, created_at FROM payment WHERE invoice_id = ? AND kind = 'link' AND status = 'created' ORDER BY created_at DESC LIMIT 1").get(r.invoice_id) as { short_url: string; created_at: string } | undefined) : undefined
  return { ...r, lines: JSON.parse(r.lines) as unknown[], overdue_days: overdueDays, payment_link: link ?? null }
}

export const invoicesOf = (id: string) =>
  (platformDb().prepare('SELECT * FROM invoice WHERE tenant_id = ? ORDER BY month DESC').all(id) as InvoiceRow[]).map(toInvoice)

/** Photo and signature storage of an organisation against its plan (always a hard limit). */
export function storageUse(id: string) {
  // Field photos and the content library share the plan's storage.
  const r = platformDb().prepare('SELECT SUM(files) AS files, SUM(bytes) AS bytes FROM (SELECT COUNT(*) AS files, COALESCE(SUM(size), 0) AS bytes FROM rec_file WHERE tenant_id = ? UNION ALL SELECT COUNT(*), COALESCE(SUM(size), 0) FROM library_file WHERE tenant_id = ?)').get(id, id) as { files: number; bytes: number }
  const mb = storageMbOf(planById(tenantById(id).plan_id).definition)
  return { files: r.files, used_bytes: r.bytes, limit_bytes: mb === null ? null : mb * 1024 * 1024 }
}

// ---------- Map tokens ----------

function tokenSecret(): Buffer {
  const d = platformDb()
  const row = d.prepare("SELECT value FROM server_setting WHERE name = 'map_token_secret'").get() as { value: string } | undefined
  if (row) return Buffer.from(row.value, 'hex')
  const secret = randomBytes(32).toString('hex')
  d.prepare("INSERT OR IGNORE INTO server_setting (name, value) VALUES ('map_token_secret', ?)").run(secret)
  return Buffer.from((d.prepare("SELECT value FROM server_setting WHERE name = 'map_token_secret'").get() as { value: string }).value, 'hex')
}

const sign = (payload: string) => createHmac('sha256', tokenSecret()).update(payload).digest('base64url')

/**
 * A map token names the customer and person for metering. It is not a Mappls key and grants nothing else:
 * the proxy only accepts it for the Mappls endpoints it already allows. It lasts as long as a session.
 */
export function mapTokenFor(actor: Pick<Actor, 'id' | 'tenant_id'>, expiresAt: string): string {
  const payload = `mt1.${actor.tenant_id}.${actor.id}.${Date.parse(expiresAt)}`
  return `${payload}.${sign(payload)}`
}

export function verifyMapToken(token: string | null | undefined): { tenant: string; user: string } | null {
  if (!token?.startsWith('mt1.')) return null
  const parts = token.split('.')
  if (parts.length !== 5) return null
  const payload = parts.slice(0, 4).join('.')
  const want = Buffer.from(sign(payload))
  const got = Buffer.from(parts[4])
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  if (!(Number(parts[3]) > Date.now())) return null
  return { tenant: parts[1], user: parts[2] }
}

// ---------- Operator audit ----------

/**
 * Record an operator action on a customer account: in the operator log, and in that customer's own audit
 * log, so "who at the vendor touched our account, and why" has an answer they can see (Bible §36.1).
 */
export function operatorAudit(action: string, tenant: string | null, detail: Record<string, unknown>, reason: string | null) {
  const op = currentActor()
  platformDb()
    .prepare('INSERT INTO op_audit (at, actor, actor_name, tenant_id, action, detail, reason) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(nowIso(), op.id, op.name, tenant, action, JSON.stringify(detail), reason)
  if (tenant) actorStore.run({ ...op, tenant_id: tenant }, () => recordAudit(`operator.${action}`, { ...detail, operator: op.name, reason }))
}
