/**
 * Self sign-up: a company that has no MITHRA account creates one from the Admin sign-in page, mounted at
 * /api/v1/auth/signup before sign-in is required.
 *
 * The company gets a trial account (the Trial plan: its days, licences and one industry), its industry set up and
 * live, and the person who signs up becomes its org admin and is signed in at once. Operators see the new customer
 * in the Console and in the operator log, and can switch self sign-up off (Console → Plans) or with SELF_SIGNUP=off.
 */
import { Router, type Request } from 'express'
import { z } from 'zod/v4'
import { Contact, hashPasswordAsync, insertUser, Name, parse, Password, sessionFor, Username, userByName } from './auth.ts'
import { accountSummary, ensureBilling, operatorAudit, planById } from './billing.ts'
import { actorStore, asTenant, newId, nowIso, PLATFORM_TENANT, platformDb, SYSTEM_ACTOR, tx, type Actor } from './db.ts'
import { setUpIndustry } from './operator.ts'
import { PlatformError } from './registry.ts'
import { TEMPLATES } from './templates.ts'

export const TRIAL_PLAN = 'trial'
const SETTING = 'self_signup'

/** Open unless an operator switched it off (Console → Plans) or the server runs with SELF_SIGNUP=off. */
export function selfSignupOpen(): boolean {
  if ((process.env.SELF_SIGNUP ?? '').toLowerCase() === 'off') return false
  const row = platformDb().prepare('SELECT value FROM server_setting WHERE name = ?').get(SETTING) as { value: string } | undefined
  return row?.value !== 'off'
}

export const selfSignupLockedByServer = () => (process.env.SELF_SIGNUP ?? '').toLowerCase() === 'off'

export function setSelfSignup(open: boolean) {
  platformDb().prepare('INSERT INTO server_setting (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = excluded.value').run(SETTING, open ? 'on' : 'off')
}

const industries = () => TEMPLATES.map((t) => ({ id: t.id, label: t.label, industry: t.industry, pattern: t.pattern }))

// A few accounts an hour from one address: enough for a team trying it, not for filling the server.
const MAX_PER_HOUR = 5
const recent = new Map<string, number[]>()
/** Forget recent sign-ups (tests that create many accounts from one address). */
export const resetSignupRate = () => recent.clear()
function checkRate(req: Request) {
  const key = req.ip ?? ''
  const now = Date.now()
  const times = (recent.get(key) ?? []).filter((t) => now - t < 3_600_000)
  recent.set(key, times)
  if (times.length >= MAX_PER_HOUR)
    throw new PlatformError(429, 'TOO_MANY_SIGNUPS', 'Too many new accounts from this network in the last hour.', { remediation: 'Try again later, or ask MITHRA to create the account for you.' })
  return () => times.push(now)
}

const SignupBody = z.object({
  company: z.string().trim().min(2, 'Enter your company’s name.').max(120),
  name: Name,
  username: Username,
  password: Password,
  industry: z.enum(TEMPLATES.map((t) => t.id) as [string, ...string[]], { error: 'Choose your industry.' }),
  ...Contact,
})

export const signupRouter = Router()

signupRouter.get('/', (_req, res) => {
  ensureBilling()
  const open = selfSignupOpen()
  const trial = open ? planById(TRIAL_PLAN).definition : null
  res.json({ open, trial_days: trial ? (trial.trial_days ?? 30) : null, industries: open ? industries() : [], ...(trial ? { licences: trial.licences } : {}) })
})

signupRouter.post('/', async (req, res) => {
  if (!selfSignupOpen())
    throw new PlatformError(403, 'SIGNUP_CLOSED', 'New accounts are created by MITHRA on this server.', { remediation: 'Ask your MITHRA contact to create your organisation’s account.' })
  const noteSignup = checkRate(req)
  const body = parse(SignupBody, req.body)
  // On a worker thread, and before the checks below (which then run without a gap before the account is made).
  const passwordHash = await hashPasswordAsync(body.password)
  if (userByName(body.username))
    throw new PlatformError(422, 'VALIDATION_FAILED', 'That username is taken.', { issues: [{ code: 'DUPLICATE_VALUE', message: 'That username is taken. Try adding your company’s name.', path: 'username' }] })
  ensureBilling()
  const plan = planById(TRIAL_PLAN)
  const at = nowIso()
  const id = newId('tnt')
  const trialEnds = new Date(Date.now() + (plan.definition.trial_days ?? 30) * 86_400_000).toISOString()
  // Logged as the person who signed up, in the operator log and in the customer's own audit log.
  const who: Actor = { ...SYSTEM_ACTOR, id: 'signup', name: `${body.name} (self sign-up)`, tenant_id: PLATFORM_TENANT }
  let adminId = ''
  actorStore.run(who, () =>
    tx(() => {
      platformDb()
        .prepare('INSERT INTO tenant (tenant_id, name, status, plan_id, modules, trial_ends_at, status_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)')
        .run(id, body.company, 'trial', plan.id, JSON.stringify([body.industry]), trialEnds, at, at)
      adminId = insertUser({ tenant: id, username: body.username, name: body.name, role: 'org_admin', password: body.password, passwordHash, email: body.email, phone: body.phone })
      operatorAudit('tenant.signed_up', id, { name: body.company, plan: plan.id, modules: [body.industry], status: 'trial', trial_ends_at: trialEnds, admin: { id: adminId, username: body.username }, ip: req.ip ?? null }, 'Created from the sign-up page')
    }),
  )
  noteSignup()
  // After the account exists: a failed set-up leaves it usable; the admin can install the industry from Admin → Industry.
  let industry: ReturnType<typeof setUpIndustry> = null
  let industry_error: string | null = null
  try {
    industry = asTenant(id, () => setUpIndustry(body.industry))
  } catch (e) {
    industry_error = e instanceof Error ? e.message : String(e)
  }
  res.status(201).json({ ...sessionFor(adminId), account: accountSummary(id), industry, industry_error })
})
