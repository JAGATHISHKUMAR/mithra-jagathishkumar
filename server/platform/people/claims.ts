/**
 * Expense claims: drafted, sent, approved by the person's reporting manager, then (if the account asks for it,
 * Admin → Organisation) approved by finance, then paid. A person with no reporting manager is approved by someone
 * who may approve claims and covers them (their zone, branch or vertical).
 */
import { Router } from 'express'
import { z } from 'zod/v4'
import { CLAIM_KINDS, claimProblems, policyFor, MONTH, round2, travelAmount, VEHICLES, type ClaimKind, type Vehicle } from '../../../shared/people.ts'
import { isoDay } from '../../../shared/dates.ts'
import { actorStore, currentActor, newId, nowIso, platformDb, tenantId, tx, type Role } from '../db.ts'
import { parse } from '../auth.ts'
import { PlatformError, recordAudit } from '../registry.ts'
import { todayIst } from '../data.ts'
import { can } from '../access.ts'
import { orgSettings } from '../org/structure.ts'
import { visiblePeople } from '../org/scope.ts'
import * as org from '../org/store.ts'
import { forbidden, isPayer, needPayer, notFound, payPolicy, peopleNames } from './common.ts'
import { closeStaleDays, dayById } from './workday.ts'
import * as store from './store.ts'

export const claimsRouter = Router()

// ---------- Claims ----------

export type ClaimRow = {
  claim_id: string
  user_id: string
  work_date: string
  kind: ClaimKind
  /** What is approved and paid. The person's own amount is in claimed_amount once an approver changed it. */
  amount: number
  claimed_amount: number | null
  adjusted_by: string | null
  adjusted_at: string | null
  adjust_note: string | null
  km: number | null
  vehicle: string | null
  rate: number | null
  distance_basis: string | null
  day_id: string | null
  note: string | null
  receipt_file: string | null
  flags: string
  status: 'draft' | 'submitted' | 'manager_approved' | 'approved' | 'rejected' | 'paid'
  created_at: string
  updated_at: string
  submitted_at: string | null
  manager_by: string | null
  manager_at: string | null
  decided_by: string | null
  decided_at: string | null
  decision_note: string | null
  paid_by: string | null
  paid_at: string | null
  payment_ref: string | null
}

// ---------- Who decides ----------

export type Deciders = { me: string; admin: boolean; payer: boolean; approver: boolean; covered: Set<string> | null; managerOf: Map<string, string | null>; twoStep: boolean; payers: () => string[] }

/** Everyone who can approve claims for finance. */
function allPayers(): string[] {
  const rows = platformDb().prepare("SELECT user_id, display_name, role, person_object, person_record_id, access_role FROM app_user WHERE tenant_id = ? AND active = 1 AND role NOT IN ('super_admin', 'billing', 'field_officer')").all(tenantId()) as
    { user_id: string; display_name: string; role: Role; person_object: string | null; person_record_id: string | null; access_role: string | null }[]
  return rows.filter((u) => actorStore.run({ id: u.user_id, name: u.display_name, role: u.role, tenant_id: tenantId(), person_object: u.person_object, person_record_id: u.person_record_id, access_role: u.access_role }, isPayer)).map((u) => u.user_id)
}

export function deciders(): Deciders {
  let payers: string[] | undefined
  const a = currentActor()
  return {
    me: a.id,
    admin: a.role === 'org_admin',
    payer: isPayer(),
    approver: can('claims_approve'),
    covered: visiblePeople(),
    managerOf: new Map(org.people.all().map((p) => [p.user_id, p.manager_id])),
    twoStep: orgSettings().claim_approval === 'manager_then_finance',
    payers: () => (payers ??= allPayers()),
  }
}

/** Who the claim waits for now. */
export const waitingFor = (c: Pick<ClaimRow, 'status'>) => (c.status === 'submitted' ? 'manager' : c.status === 'manager_approved' ? 'finance' : c.status === 'approved' ? 'payment' : null)

/** They approved it as the manager, and someone else in finance can take the second step. (With nobody else there, the claim would be stuck.) */
const tookFirstStep = (c: ClaimRow, d: Deciders) => waitingFor(c) === 'finance' && c.manager_by === d.me && d.payers().some((u) => u !== d.me && u !== c.user_id)

/** Whether the signed-in person decides this claim at its current step. Nobody decides their own, nor both steps of one. */
export function canDecide(c: ClaimRow, d: Deciders): boolean {
  if (c.user_id === d.me) return false
  const step = waitingFor(c)
  if (step === 'finance') return d.payer && !tookFirstStep(c, d)
  if (step !== 'manager') return false
  const boss = d.managerOf.get(c.user_id) ?? null
  if (boss) return boss === d.me || d.admin
  return d.approver && (!d.covered || d.covered.has(c.user_id))
}

/** The team's claims the signed-in person sees: finance and admins all; others those they cover or manage. */
const seesClaimOf = (user: string, d: Deciders) => d.payer || d.admin || d.managerOf.get(user) === d.me || (d.approver && (!d.covered || d.covered.has(user)))

export function claimView(c: ClaimRow, people: Map<string, string>, policy = payPolicy(), d?: Deciders) {
  return {
    id: c.claim_id,
    user: { id: c.user_id, name: people.get(c.user_id) ?? 'Someone who left' },
    date: c.work_date,
    kind: c.kind,
    amount: c.amount,
    adjusted: c.claimed_amount !== null ? { claimed: c.claimed_amount, by: people.get(c.adjusted_by ?? '') ?? 'Someone', at: c.adjusted_at, note: c.adjust_note } : null,
    km: c.km,
    vehicle: c.vehicle,
    rate: c.rate,
    distance_basis: c.distance_basis,
    day_id: c.day_id,
    note: c.note,
    receipt: c.receipt_file,
    flags: JSON.parse(c.flags) as string[],
    status: c.status,
    problems: c.status === 'draft' || c.status === 'rejected' ? claimProblems({ kind: c.kind, amount: c.amount, receipt: c.receipt_file, km: c.km, vehicle: c.vehicle as Vehicle | null }, policyFor(policy, c.user_id)) : [],
    created_at: c.created_at,
    submitted_at: c.submitted_at,
    waiting_for: waitingFor(c),
    can_decide: d ? canDecide(c, d) : false,
    manager_approved: c.manager_at ? { by: people.get(c.manager_by ?? '') ?? 'Someone', at: c.manager_at } : null,
    decided: c.decided_at ? { by: people.get(c.decided_by ?? '') ?? 'Someone', at: c.decided_at, note: c.decision_note } : null,
    paid: c.paid_at ? { by: people.get(c.paid_by ?? '') ?? 'Someone', at: c.paid_at, ref: c.payment_ref } : null,
  }
}
export type ClaimView = ReturnType<typeof claimView>
export const claimById = store.claims.byId

export function ownClaim(id: string): ClaimRow {
  const c = claimById(id)
  if (!c || c.user_id !== currentActor().id) throw notFound('That claim')
  return c
}

claimsRouter.get('/claims', (req, res) => {
  closeStaleDays()
  const q = parse(z.object({ scope: z.enum(['me', 'team']).default('me'), status: z.enum(['draft', 'submitted', 'manager_approved', 'approved', 'rejected', 'paid', 'open']).optional(), month: z.string().regex(MONTH).optional(), user: z.string().max(60).optional() }), req.query)
  const d = deciders()
  const manages = [...d.managerOf.values()].includes(d.me)
  if (q.scope === 'team' && !(d.approver || d.payer || d.admin || manages)) throw forbidden('Your role does not include approving claims.')
  // A team's drafts are their own business until sent.
  const rows = store.claims.list({
    user: q.scope === 'me' ? currentActor().id : q.user,
    team: q.scope === 'team',
    open: q.status === 'open',
    status: q.status === 'open' ? undefined : q.status,
    month: q.month,
  })
  const people = peopleNames()
  const policy = payPolicy()
  const seen = q.scope === 'team' ? rows.filter((c) => c.user_id !== d.me && seesClaimOf(c.user_id, d)) : rows
  res.json({ claims: seen.map((c) => claimView(c, people, policy, d)), policy: policyFor(policy, currentActor().id), can_pay: d.payer, two_step: d.twoStep, me: d.me })
})

export const ClaimBody = z.object({
  date: isoDay('Choose the day of the spend.'),
  kind: z.enum(CLAIM_KINDS, 'Choose what the claim is for.'),
  // Whole paise: 10.005 is kept as 10.01, so totals add up exactly.
  amount: z.number('Enter the amount.').min(0).max(1_000_000).transform(round2),
  note: z.string().trim().max(500).nullish(),
  receipt: z.string().regex(/^FIL-[0-9A-Z]{10,30}$/).nullish(),
  km: z.number().min(0).max(2000).nullish(),
  vehicle: z.enum(VEHICLES).nullish(),
})

const OLDEST_DAYS = 60
const tooOld = (date: string) => Date.parse(todayIst()) - Date.parse(date) > OLDEST_DAYS * 86_400_000
/** A typed distance beyond the day's limit is marked, and needs the approver's reason. */
const longTyped = (kind: string, km: number | null | undefined, userId: string) => kind === 'travel' && km != null && km > policyFor(payPolicy(), userId).travel.max_km_per_day

export function checkClaimBody(b: z.infer<typeof ClaimBody>, newDate = true) {
  if (newDate && tooOld(b.date)) throw new PlatformError(422, 'VALIDATION_FAILED', `A claim can be for the last ${OLDEST_DAYS} days only.`, { issues: [{ code: 'INVALID', message: 'Choose a later day.', path: 'date' }] })
  if (b.date > todayIst()) throw new PlatformError(422, 'VALIDATION_FAILED', 'A claim cannot be for a day that has not happened yet.', { issues: [{ code: 'INVALID', message: 'Choose today or an earlier day.', path: 'date' }] })
  if (b.receipt) {
    if (!store.claims.receiptExists(b.receipt)) throw new PlatformError(422, 'VALIDATION_FAILED', 'The receipt photo did not upload. Take it again.')
  }
}

claimsRouter.post('/claims', (req, res) => {
  const b = parse(ClaimBody, req.body)
  checkClaimBody(b)
  const at = nowIso()
  const id = newId('clm')
  const flags = b.kind === 'travel' ? ['distance_stated'] : []
  if (longTyped(b.kind, b.km, currentActor().id)) flags.push('over_daily_km')
  store.claims.create({ id, user: currentActor().id, date: b.date, kind: b.kind, amount: b.amount, km: b.km ?? null, vehicle: b.vehicle ?? null, rate: null, basis: b.kind === 'travel' && b.km != null ? 'stated' : null, day: null, note: b.note ?? null, receipt: b.receipt ?? null, flags, at })
  res.status(201).json({ claim: claimView(claimById(id)!, peopleNames()) })
})

claimsRouter.patch('/claims/:id', (req, res) => {
  const c = ownClaim(String(req.params.id))
  if (c.status !== 'draft' && c.status !== 'rejected') throw new PlatformError(409, 'CLAIM_LOCKED', 'A claim that was sent can no longer be changed.')
  const b = parse(ClaimBody.partial(), req.body)
  const merged = { date: b.date ?? c.work_date, kind: b.kind ?? c.kind, amount: b.amount ?? c.amount, note: b.note === undefined ? c.note : b.note, receipt: b.receipt === undefined ? c.receipt_file : b.receipt, km: b.km === undefined ? c.km : b.km, vehicle: (b.vehicle === undefined ? c.vehicle : b.vehicle) as Vehicle | null }
  checkClaimBody(merged, merged.date !== c.work_date)
  // A travel claim from a tracked day keeps its distance: only the vehicle can change it (and the amount with it).
  let amount = merged.amount
  let km = merged.km
  let rate = c.rate
  if (c.day_id && c.kind === 'travel') {
    km = c.km
    const v = (merged.vehicle ?? 'two_wheeler') as Vehicle
    const mine = policyFor(payPolicy(), c.user_id)
    const auto = travelAmount(km ?? 0, v, mine)
    if (auto !== null && b.vehicle !== undefined) {
      amount = auto
      rate = mine.travel.rate_per_km[v]
    }
  }
  store.claims.edit(c.claim_id, { date: c.day_id ? c.work_date : merged.date, kind: c.day_id ? c.kind : merged.kind, amount, note: merged.note ?? null, receipt: merged.receipt ?? null, km: km ?? null, vehicle: merged.vehicle ?? null, rate, at: nowIso() })
  res.json({ claim: claimView(claimById(c.claim_id)!, peopleNames()) })
})

claimsRouter.delete('/claims/:id', (req, res) => {
  const c = ownClaim(String(req.params.id))
  if (c.status !== 'draft' && c.status !== 'rejected') throw new PlatformError(409, 'CLAIM_LOCKED', 'A claim that was sent cannot be deleted.')
  store.claims.remove(c.claim_id)
  res.json({ deleted: c.claim_id })
})

claimsRouter.post('/claims/submit', (req, res) => {
  const { ids: asked } = parse(z.object({ ids: z.array(z.string().max(60)).min(1).max(100) }), req.body)
  // The same claim named twice is one claim.
  const ids = [...new Set(asked)]
  const policy = payPolicy()
  const claims = ids.map(ownClaim)
  for (const c of claims) {
    if (c.status !== 'draft' && c.status !== 'rejected') throw new PlatformError(409, 'CLAIM_LOCKED', 'One of these claims was already sent.')
    const problems = claimProblems({ kind: c.kind, amount: c.amount, receipt: c.receipt_file, km: c.km, vehicle: c.vehicle as Vehicle | null }, policyFor(policy, c.user_id))
    if (problems.length) throw new PlatformError(422, 'CLAIM_INCOMPLETE', problems[0], { remediation: 'Fix the claim, then send it.' })
    if (c.day_id) {
      const d = dayById(c.day_id)
      if (d && !d.ended_at) throw new PlatformError(409, 'DAY_OPEN', 'End your day before sending its travel claim.')
    }
  }
  const at = nowIso()
  tx(() => {
    for (const c of claims) {
      // Flagged, not refused: two bus tickets of the same price are real. Earlier ones of this batch count as sent.
      const flags = (JSON.parse(String(c.flags || '[]')) as string[]).filter((f) => f !== 'possible_duplicate')
      if (store.claims.twinSent(c)) flags.push('possible_duplicate')
      if (!c.day_id && longTyped(c.kind, c.km, c.user_id) && !flags.includes('over_daily_km')) flags.push('over_daily_km')
      store.claims.setFlags(c.claim_id, JSON.stringify(flags))
      store.claims.submit(c.claim_id, at)
    }
  })
  res.json({ submitted: claims.length })
})

/**
 * The amount an approver sets instead of the one waiting. Always one claim, always with a reason. Less than claimed
 * is a part approval; more must still be within the account's pay rules, as if the person had claimed it.
 */
function checkAdjusted(claims: ClaimRow[], decision: 'approve' | 'reject', amount: number, note: string | null): number {
  const invalid = (message: string, path: string) => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code: 'INVALID', message, path }] })
  if (decision === 'reject') throw invalid('A rejected claim has no amount to approve.', 'amount')
  if (claims.length !== 1) throw invalid('Change the amount of one claim at a time.', 'amount')
  const [c] = claims
  if (amount < 0.01) throw invalid('Enter an amount above zero, or reject the claim.', 'amount')
  if (amount !== c.amount && !note) throw invalid('Say why the amount is changed. The person sees this.', 'note')
  if (amount > (c.claimed_amount ?? c.amount)) {
    const problems = claimProblems({ kind: c.kind, amount, receipt: c.receipt_file, km: c.km, vehicle: c.vehicle as Vehicle | null }, policyFor(payPolicy(), c.user_id))
    if (problems.length) throw invalid(`More than the pay rules allow. ${problems[0]}`, 'amount')
  }
  return amount
}

claimsRouter.post('/claims/decide', (req, res) => {
  const b = parse(z.object({ ids: z.array(z.string().max(60)).min(1).max(200), decision: z.enum(['approve', 'reject']), note: z.string().trim().max(500).nullish(), amount: z.number('Enter the amount to approve.').min(0).max(1_000_000).transform(round2).nullish() }), req.body)
  if (b.decision === 'reject' && !b.note) throw new PlatformError(422, 'VALIDATION_FAILED', 'Say why the claim is rejected, so it can be fixed.', { issues: [{ code: 'INVALID', message: 'Give a reason.', path: 'note' }] })
  const d = deciders()
  const me = d.me
  const claims = [...new Set(b.ids)].map((id) => {
    const c = claimById(id)
    if (!c) throw notFound('That claim')
    if (c.user_id === me) throw forbidden('You cannot approve your own claim.')
    if (!waitingFor(c) || waitingFor(c) === 'payment') throw new PlatformError(409, 'CLAIM_DECIDED', 'One of these claims was already decided.')
    if (d.payer && tookFirstStep(c, d)) throw forbidden('You approved this claim as the manager, so someone else in finance must approve it.')
    if (!canDecide(c, d)) throw forbidden(waitingFor(c) === 'finance' ? 'This claim waits for finance’s approval.' : 'This claim waits for the person’s reporting manager.')
    return c
  })
  const long = claims.find((c) => !c.day_id && (JSON.parse(String(c.flags || '[]')) as string[]).includes('over_daily_km'))
  if (b.decision === 'approve' && long && !b.note) throw new PlatformError(422, 'VALIDATION_FAILED', `${long.km} km was typed in, more than the daily limit. Say why you are approving it.`, { issues: [{ code: 'INVALID', message: 'Give a reason.', path: 'note' }] })
  // Another amount than the one waiting: part of it, or a corrected one.
  const adjusted = b.amount != null ? checkAdjusted(claims, b.decision, b.amount, b.note ?? null) : null
  const at = nowIso()
  // The reason for another amount is kept with the amount, not a second time as the decision's note.
  const note = adjusted !== null && adjusted !== claims[0].amount && adjusted !== (claims[0].claimed_amount ?? claims[0].amount) ? null : (b.note ?? null)
  let toFinance = 0
  tx(() => {
    for (const c of claims) {
      if (adjusted !== null && adjusted !== c.amount) {
        const claimed = c.claimed_amount ?? c.amount
        const back = adjusted === claimed
        store.claims.adjust(c.claim_id, { amount: adjusted, claimed: back ? null : claimed, by: back ? null : me, note: back ? null : b.note!, at })
      }
      if (b.decision === 'reject') {
        // It goes back to the person as they claimed it.
        if (c.claimed_amount !== null) store.claims.adjust(c.claim_id, { amount: c.claimed_amount, claimed: null, by: null, note: null, at })
        store.claims.decide(c.claim_id, 'rejected', me, b.note ?? null, at)
      }
      // The manager's approval sends it on to finance when the account asks for both.
      else if (waitingFor(c) === 'manager' && d.twoStep) {
        store.claims.managerApprove(c.claim_id, me, note, at)
        toFinance++
      } else store.claims.decide(c.claim_id, 'approved', me, note, at)
    }
    recordAudit(`people.claims_${b.decision === 'approve' ? 'approved' : 'rejected'}`, { claims: claims.map((c) => ({ id: c.claim_id, user: c.user_id, amount: adjusted ?? c.amount, ...(adjusted !== null && adjusted !== c.amount ? { was: c.amount, claimed: c.claimed_amount ?? c.amount } : {}), step: waitingFor(c) })), note: b.note ?? null })
  })
  res.json({ decided: claims.length, sent_to_finance: toFinance })
})

claimsRouter.post('/claims/pay', (req, res) => {
  needPayer()
  const b = parse(z.object({ ids: z.array(z.string().max(60)).min(1).max(500), payment_ref: z.string().trim().min(1, 'Enter the payment reference.').max(80) }), req.body)
  const claims = [...new Set(b.ids)].map((id) => {
    const c = claimById(id)
    if (!c) throw notFound('That claim')
    if (c.status !== 'approved') throw new PlatformError(409, 'CLAIM_NOT_APPROVED', 'Only approved claims can be marked as paid.')
    return c
  })
  const at = nowIso()
  tx(() => {
    for (const c of claims) store.claims.markPaid(c.claim_id, currentActor().id, b.payment_ref, at)
    recordAudit('people.claims_paid', { claims: claims.map((c) => c.claim_id), total: round2(claims.reduce((s, c) => s + c.amount, 0)), payment_ref: b.payment_ref })
  })
  res.json({ paid: claims.length })
})
