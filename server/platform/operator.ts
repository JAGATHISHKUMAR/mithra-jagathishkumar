/**
 * Super Admin: the vendor's operators manage customer accounts (Product Bible Ch.36), mounted at /api/v1/operator.
 * Operators live in the platform account and see accounts, plans and usage, never customers' records.
 * Every change names a reason and is written to the operator log and to that customer's own audit log.
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { TENANT_STATUSES, type PlanDefinition } from '../../shared/billing.ts'
import { Contact, createOperator, insertUser, Name, parse, Password, requireRole, Username, userByName } from './auth.ts'
import { accountSummary, assertLicence, listPlans, listTenants, operatorAudit, planById, tenantById, UNATTRIBUTED, usageByDay, usageForMonth } from './billing.ts'
import { asTenant, currentActor, newId, nowIso, PLATFORM_TENANT, platformDb, tx } from './db.ts'
import { financeRouter, putSupplier } from './finance.ts'
import { applyChangeset, computePlan, openChangeset, PlatformError, stageComponent } from './registry.ts'
import { TEMPLATES } from './templates.ts'

export const operatorRouter = Router()
// MITHRA staff: operators (super_admin) do everything here; finance (billing) reads accounts and runs billing.
operatorRouter.use(requireRole('super_admin', 'billing'))
/** Plans, modules, new customers, their admins and MITHRA staff: operators only. */
const opsOnly = requireRole('super_admin')
operatorRouter.use(financeRouter)

const p = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : (v ?? ''))
const Reason = z.string().trim().min(3, 'Say why (at least 3 characters); the customer can read this.').max(500)
const ModuleIds = z.array(z.enum(TEMPLATES.map((t) => t.id) as [string, ...string[]])).max(TEMPLATES.length)
const Limit = z.number().int().min(0).max(100_000_000).nullable()
/** Rupees for one user for a month; null = quoted per customer. */
const Price = z.number().int().min(0).max(1_000_000).nullable()

function checkModules(planId: string, modules: string[]) {
  const max = planById(planId).definition.max_modules
  if (max !== null && new Set(modules).size > max)
    throw new PlatformError(422, 'TOO_MANY_MODULES', `The ${planById(planId).label} plan includes ${max} module${max === 1 ? '' : 's'}.`, {
      remediation: 'Choose fewer modules or a bigger plan.',
    })
}

/** A customer works in one industry: MITHRA sets the account up with one module; their admin builds the rest. */
function checkOneIndustry(modules: string[]) {
  if (new Set(modules).size > 1)
    throw new PlatformError(422, 'ONE_INDUSTRY', 'A customer works in one industry: choose one module.', {
      remediation: 'Their admin builds anything else as their own forms and logic.',
    })
}

const unique = (xs: string[]) => [...new Set(xs)]

// ---------- Overview ----------

operatorRouter.get('/overview', (_req, res) => {
  res.json({
    tenants: listTenants().map((t) => accountSummary(t.tenant_id)),
    unattributed: usageForMonth(UNATTRIBUTED),
    modules: TEMPLATES.map((t) => ({ id: t.id, label: t.label, industry: t.industry, pattern: t.pattern })),
    plans: listPlans(),
  })
})

// ---------- Plans ----------

operatorRouter.get('/plans', (_req, res) => res.json({ plans: listPlans() }))

const PlanBody = z.object({
  label: z.string().trim().min(1).max(60),
  definition: z.object({
    per_user_inr_month: z.object({ full: Price, field: Price }),
    licences: z.object({ full: Limit, field: Limit }),
    max_modules: z.number().int().min(0).max(100).nullable(),
    trial_days: z.number().int().min(1).max(365).optional(),
    storage_mb: z.number().int().min(0).max(100_000_000).nullable().optional(),
  }),
  reason: Reason,
})

// MITHRA's own GST details for tax invoices: operators only (finance reads them).
operatorRouter.put('/settings/tax', opsOnly, (req, res) => res.json({ supplier: putSupplier(req.body) }))

operatorRouter.patch('/plans/:id', opsOnly, (req, res) => {
  const before = planById(p(req.params.id))
  const body = parse(PlanBody, req.body)
  const definition: PlanDefinition = body.definition
  platformDb()
    .prepare('UPDATE plan SET label = ?, price_inr_month = NULL, definition = ? WHERE plan_id = ?')
    .run(body.label, JSON.stringify(definition), before.id)
  operatorAudit('plan.changed', null, { plan: before.id, before: { label: before.label, definition: before.definition }, after: { label: body.label, definition } }, body.reason)
  res.json({ plan: planById(before.id) })
})

// ---------- Customer accounts ----------

const NewTenant = z.object({
  name: z.string().trim().min(2, 'Enter the customer’s name.').max(120),
  plan_id: z.string().min(1, 'Choose a plan.'),
  modules: ModuleIds,
  status: z.enum(['trial', 'active']),
  admin: z.object({ name: Name, username: Username, password: z.union([z.literal(''), Password]).nullish(), ...Contact }),
  reason: Reason,
  /** Publish the industry's forms, workflow, rules and app now, so the admin starts with them ready. */
  setup_industry: z.boolean().optional(),
})

/** Installs and publishes an industry module in the current tenant, as the system (its own changeset in the log). */
export function setUpIndustry(moduleId: string) {
  const t = TEMPLATES.find((x) => x.id === moduleId)
  if (!t) return null
  const cs = openChangeset(`Set up industry: ${t.label}`, 'package')
  for (const c of t.components) stageComponent(cs, c)
  const plan = computePlan(cs)
  const applied = applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  return { module: t.id, label: t.label, changeset_id: cs, snapshot_seq: applied.snapshot_seq }
}

operatorRouter.post('/tenants', opsOnly, (req, res) => {
  const body = parse(NewTenant, req.body)
  const plan = planById(body.plan_id)
  const modules = unique(body.modules)
  checkModules(plan.id, modules)
  checkOneIndustry(modules)
  if (userByName(body.admin.username))
    throw new PlatformError(422, 'VALIDATION_FAILED', 'That username is taken.', { issues: [{ code: 'DUPLICATE_VALUE', message: 'That username is taken.', path: 'admin.username' }] })
  const at = nowIso()
  const id = newId('tnt')
  const trialEnds = body.status === 'trial' ? new Date(Date.now() + (plan.definition.trial_days ?? 30) * 86_400_000).toISOString() : null
  let adminId = ''
  tx(() => {
    platformDb()
      .prepare('INSERT INTO tenant (tenant_id, name, status, plan_id, modules, trial_ends_at, status_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
      .run(id, body.name, body.status, plan.id, JSON.stringify(modules), trialEnds, at, at)
    adminId = insertUser({ tenant: id, username: body.admin.username, name: body.admin.name, role: 'org_admin', password: body.admin.password || null, email: body.admin.email, phone: body.admin.phone }, 'admin.')
    operatorAudit('tenant.created', id, { name: body.name, plan: plan.id, modules, status: body.status, trial_ends_at: trialEnds, admin: { id: adminId, username: body.admin.username } }, body.reason)
  })
  // After the account exists: a failed set-up leaves the customer usable, and the admin can install it themselves.
  let industry: ReturnType<typeof setUpIndustry> = null
  let industry_error: string | null = null
  if (body.setup_industry && modules.length === 1) {
    try {
      industry = asTenant(id, () => setUpIndustry(modules[0]))
    } catch (e) {
      industry_error = e instanceof Error ? e.message : String(e)
    }
  }
  res.status(201).json({ account: accountSummary(id), industry, industry_error })
})

operatorRouter.get('/tenants/:id', (req, res) => {
  const id = p(req.params.id)
  const days = Math.min(Math.max(Number(req.query.days ?? 30) || 30, 1), 366)
  const people = platformDb().prepare('SELECT role, active, COUNT(*) AS n FROM app_user WHERE tenant_id = ? GROUP BY role, active').all(id) as { role: string; active: number; n: number }[]
  const audit = platformDb().prepare('SELECT * FROM op_audit WHERE tenant_id = ? ORDER BY op_audit_id DESC LIMIT 100').all(id) as Record<string, unknown>[]
  res.json({
    account: accountSummary(id),
    usage_by_day: usageByDay(id, days),
    people,
    operator_log: audit.map((a) => ({ ...a, detail: JSON.parse(String(a.detail)) })),
  })
})

/**
 * Another admin for a customer: when their admin leaves or forgets the password, or for the demo organisation.
 * The operator sets a first password and passes it on; the admin then invites everyone else from Admin → Users.
 * Takes one of the customer's full licences.
 */
operatorRouter.post('/tenants/:id/admins', opsOnly, (req, res) => {
  if (p(req.params.id) === PLATFORM_TENANT) throw new PlatformError(422, 'NOT_A_CUSTOMER', 'The MITHRA operators account has no customer admins.')
  const t = tenantById(p(req.params.id))
  const body = parse(z.object({ name: Name, username: Username, password: z.union([z.literal(''), Password]).nullish(), reason: Reason, ...Contact }), req.body)
  if (userByName(body.username))
    throw new PlatformError(422, 'VALIDATION_FAILED', 'That username is taken.', { issues: [{ code: 'DUPLICATE_VALUE', message: 'That username is taken.', path: 'username' }] })
  asTenant(t.tenant_id, () => assertLicence('org_admin'))
  let id = ''
  tx(() => {
    id = insertUser({ tenant: t.tenant_id, username: body.username, name: body.name, role: 'org_admin', password: body.password || null, email: body.email, phone: body.phone })
    operatorAudit('tenant.admin_added', t.tenant_id, { admin: { id, username: body.username, name: body.name } }, body.reason)
  })
  res.status(201).json({ admin: { id, username: body.username, name: body.name }, account: accountSummary(t.tenant_id) })
})

const TenantPatch = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  plan_id: z.string().min(1).optional(),
  modules: ModuleIds.optional(),
  status: z.enum(TENANT_STATUSES).optional(),
  /** Days from now; for a trial. */
  extend_trial_days: z.number().int().min(1).max(365).optional(),
  reason: Reason,
})

operatorRouter.patch('/tenants/:id', opsOnly, (req, res) => {
  const t = tenantById(p(req.params.id))
  const body = parse(TenantPatch, req.body)
  const plan = planById(body.plan_id ?? t.plan_id)
  const modules = body.modules ? unique(body.modules) : t.modules
  if (body.plan_id || body.modules) checkModules(plan.id, modules)
  if (body.modules) checkOneIndustry(modules)
  const status = body.status ?? t.status
  let trialEnds = t.trial_ends_at
  if (body.extend_trial_days) {
    if (status !== 'trial') throw new PlatformError(422, 'NOT_A_TRIAL', 'Only a trial can be extended.')
    trialEnds = new Date(Date.now() + body.extend_trial_days * 86_400_000).toISOString()
  } else if (status === 'trial' && t.status !== 'trial') trialEnds = new Date(Date.now() + (plan.definition.trial_days ?? 30) * 86_400_000).toISOString()
  else if (status !== 'trial') trialEnds = null
  const statusReason = status === 'suspended' || status === 'closed' ? body.reason : null
  const before = { name: t.name, plan: t.plan_id, modules: t.modules, status: t.status, trial_ends_at: t.trial_ends_at }
  const after = { name: body.name ?? t.name, plan: plan.id, modules, status, trial_ends_at: trialEnds }
  tx(() => {
    platformDb()
      .prepare('UPDATE tenant SET name = ?, plan_id = ?, modules = ?, status = ?, trial_ends_at = ?, status_reason = ?, updated_at = ? WHERE tenant_id = ?')
      .run(after.name, after.plan, JSON.stringify(after.modules), after.status, after.trial_ends_at, statusReason, nowIso(), t.tenant_id)
    // Switching an account off signs everyone in it out.
    if (status === 'suspended' || status === 'closed')
      platformDb().prepare('DELETE FROM app_session WHERE user_id IN (SELECT user_id FROM app_user WHERE tenant_id = ?)').run(t.tenant_id)
    operatorAudit('tenant.changed', t.tenant_id, { before, after }, body.reason)
  })
  res.json({ account: accountSummary(t.tenant_id) })
})

// ---------- MITHRA staff ----------

type StaffRow = { user_id: string; username: string; display_name: string; role: 'super_admin' | 'billing'; active: number; email: string | null; created_at: string }

operatorRouter.get('/staff', opsOnly, (_req, res) => {
  const rows = platformDb().prepare("SELECT user_id, username, display_name, role, active, email, created_at FROM app_user WHERE tenant_id = ? AND role IN ('super_admin', 'billing') ORDER BY created_at").all(PLATFORM_TENANT) as StaffRow[]
  res.json({ staff: rows.map((r) => ({ id: r.user_id, username: r.username, name: r.display_name, role: r.role, active: !!r.active, email: r.email, created_at: r.created_at })) })
})

/** Another operator, or someone from finance. They sign in at the Console link with the password set here. */
operatorRouter.post('/staff', opsOnly, (req, res) => {
  const body = parse(z.object({ name: Name, username: Username, password: Password, role: z.enum(['super_admin', 'billing']), ...Contact }), req.body)
  const u = createOperator({ name: body.name, username: body.username, password: body.password, email: body.email, phone: body.phone, role: body.role })
  operatorAudit('staff.added', null, { user: u.user_id, username: u.username, role: body.role }, `Added ${body.role === 'billing' ? 'finance' : 'operator'} ${body.name}`)
  res.status(201).json({ staff: { id: u.user_id, username: u.username, name: u.display_name, role: body.role, active: true } })
})

operatorRouter.patch('/staff/:id', opsOnly, (req, res) => {
  const body = parse(z.object({ active: z.boolean() }), req.body)
  const r = platformDb().prepare("SELECT user_id, display_name, role, active FROM app_user WHERE tenant_id = ? AND user_id = ? AND role IN ('super_admin', 'billing')").get(PLATFORM_TENANT, p(req.params.id)) as StaffRow | undefined
  if (!r) throw new PlatformError(404, 'NOT_FOUND', 'No such MITHRA staff member.')
  if (!body.active && r.user_id === currentActor().id) throw new PlatformError(409, 'NOT_YOURSELF', 'You cannot switch yourself off.', { remediation: 'Ask another operator.' })
  tx(() => {
    platformDb().prepare('UPDATE app_user SET active = ?, updated_at = ? WHERE user_id = ?').run(body.active ? 1 : 0, nowIso(), r.user_id)
    if (!body.active) platformDb().prepare('DELETE FROM app_session WHERE user_id = ?').run(r.user_id)
    operatorAudit(body.active ? 'staff.switched_on' : 'staff.switched_off', null, { user: r.user_id, name: r.display_name, role: r.role }, `${body.active ? 'Switched on' : 'Switched off'} ${r.display_name}`)
  })
  res.json({ ok: true })
})

// ---------- Operator log ----------

operatorRouter.get('/audit', (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit ?? 200) || 200, 1), 1000)
  const rows = platformDb().prepare('SELECT * FROM op_audit ORDER BY op_audit_id DESC LIMIT ?').all(limit) as Record<string, unknown>[]
  const names = new Map(listTenants().map((t) => [t.tenant_id, t.name]))
  res.json({ entries: rows.map((a) => ({ ...a, tenant_name: a.tenant_id ? (names.get(String(a.tenant_id)) ?? a.tenant_id) : null, detail: JSON.parse(String(a.detail)) })) })
})
