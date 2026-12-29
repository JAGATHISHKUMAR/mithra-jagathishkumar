/**
 * Workflow engine (Product Bible Ch.11): named transitions between states, with guards, required fields,
 * roles, and multi-step approvals with SLAs. Reads only the published snapshot (D-009).
 *
 * - A record's state lives in the workflow's picklist field and changes only through a transition.
 * - A transition with an approval moves the record to its waiting state and opens an approval request with the
 *   steps that apply to the record at that moment. Each step is decided by someone holding one of its roles who
 *   did not submit the request. Approving the last step moves the record on; rejecting sends it to the reject state.
 * - Steps run one after another ("sequence"), or all at once ("together": parallel sign-offs; all must approve,
 *   one rejection rejects, and one person decides at most one step of a request).
 * - A step can be handed to a named person (reassign), and someone away can let another person decide for them
 *   for a few days (out of office). Both are in the request's history.
 * - A step can need a one-time code sent to the customer's mobile (code_check, stepCodes.ts).
 * - A transition out of the waiting state (e.g. "Withdraw") closes the request as withdrawn.
 * - Every move is in the record history; every decision in wf_decision (append-only).
 */
import { z } from 'zod/v4'
import { isoDay } from '../../shared/dates.ts'
import { fieldOf, workflowOf, type WorkflowDef, type WorkflowRole, type WorkflowTransition } from '../../shared/metadata.ts'
import { isBlank, recordName, type RecordData } from '../../shared/records.ts'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { actorStore, currentActor, newId, nowIso, platformDb, tenantId, type Actor, type Role } from './db.ts'
import { canSee, canTouch, pendingApprovalId, readVisible, todayIst, writeUpdate, type StoredRecord } from './data.ts'
import { latestSnapshot, PlatformError } from './registry.ts'
import { assertFreshSignatures, checkCode, codeBlocks, codeCheckView, mayWaive, sendCode } from './stepCodes.ts'
import { deliver } from './notifications.ts'

type Step = {
  label: string
  roles: WorkflowRole[]
  sla_hours?: number
  /** Handed to this person (reassigned): only they, or whoever stands in for them, decide it. */
  assignee?: string
  /** "together" requests: this step is approved already. */
  done?: boolean
}

type ApprovalRow = {
  approval_id: string
  object: string
  record_id: string
  workflow: string
  snapshot_seq: number
  transition: string
  transition_label: string
  from_state: string
  pending_state: string
  to_state: string
  reject_state: string
  steps: string
  step_index: number
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn'
  mode: 'sequence' | 'together'
  submitted_by: string
  submitted_at: string
  step_started_at: string
  decided_at: string | null
}

type Decision = { step_index: number; action: string; comment: string | null; actor: string; at: string; on_behalf_of: string | null }

const ROLE_LABEL: Record<WorkflowRole, string> = { org_admin: 'Org admin', branch_manager: 'Branch manager', head_office: 'Head office', hr: 'HR', field_officer: 'Field officer' }
/** Who may hand any open step to someone else. */
const REASSIGNERS: string[] = ['org_admin', 'branch_manager', 'head_office']

function workflowFor(object: string): WorkflowDef {
  const { snap } = latestSnapshot()
  const wf = workflowOf(snap, object)
  if (!wf) throw new PlatformError(404, 'NO_WORKFLOW', `${snap.objects[object]?.label ?? object} has no workflow.`)
  return wf
}

/** A blank state counts as the initial one (records created before the workflow existed). */
const stateOf = (wf: WorkflowDef, data: RecordData) => (isBlank(data[wf.state_field]) ? wf.initial_state : String(data[wf.state_field]))

const welTrue = (src: string, data: RecordData, r: StoredRecord) => {
  const c = compileWel(src)
  return c.ok && evaluateWel(c, { record: { ...data, id: r.id, created_at: r.created_at, updated_at: r.updated_at }, today: todayIst() }) === true
}

const actorRole = () => currentActor().role
const mayStart = (t: WorkflowTransition) => {
  const role = actorRole()
  return role === 'system' || !t.roles?.length || (t.roles as string[]).includes(role)
}

function userNames(ids: string[]): Record<string, string> {
  const want = [...new Set(ids.filter((x) => x && x !== 'system'))]
  const out: Record<string, string> = { system: 'System' }
  if (!want.length) return out
  const rows = platformDb().prepare(`SELECT user_id, display_name FROM app_user WHERE user_id IN (${want.map(() => '?').join(',')})`).all(...want) as { user_id: string; display_name: string }[]
  for (const r of rows) out[r.user_id] = r.display_name
  return out
}

const stepsOf = (a: ApprovalRow) => JSON.parse(a.steps) as Step[]
const decisionsOf = (a: ApprovalRow) =>
  platformDb().prepare('SELECT step_index, action, comment, actor, at, on_behalf_of FROM wf_decision WHERE approval_id = ? ORDER BY decision_id').all(a.approval_id) as Decision[]

/** The steps waiting for a decision now: the current one, or (together) every one not yet approved. */
function openSteps(a: ApprovalRow): number[] {
  if (a.status !== 'pending') return []
  const steps = stepsOf(a)
  return a.mode === 'together' ? steps.flatMap((s, i) => (s.done ? [] : [i])) : [a.step_index]
}

/** When each open step is due (together: all started when the request was submitted). */
export function openStepDues(a: Pick<ApprovalRow, 'approval_id' | 'status' | 'steps' | 'step_index' | 'mode' | 'submitted_at' | 'step_started_at'>): { index: number; label: string; due_at: string }[] {
  const row = a as ApprovalRow
  const steps = stepsOf(row)
  const start = Date.parse(row.mode === 'together' ? row.submitted_at : row.step_started_at)
  return openSteps(row).flatMap((i) => (steps[i]?.sla_hours ? [{ index: i, label: steps[i].label, due_at: new Date(start + steps[i].sla_hours! * 3_600_000).toISOString() }] : []))
}

function dueAt(a: ApprovalRow): string | null {
  const dues = openStepDues(a).map((d) => d.due_at).sort()
  return dues[0] ?? null
}

// ---------- Who may decide ----------

type Standin = { user: string; role: string; name: string }

/** People who are away and have asked the current user to decide for them today. */
function standingInFor(userId: string): Standin[] {
  if (userId === 'system') return []
  const today = todayIst()
  return platformDb()
    .prepare(
      `SELECT d.from_user AS user, u.role, u.display_name AS name FROM wf_delegation d JOIN app_user u ON u.user_id = d.from_user
       WHERE d.tenant_id = ? AND d.to_user = ? AND d.cancelled_at IS NULL AND d.starts_on <= ? AND d.ends_on >= ? AND u.active = 1`,
    )
    .all(tenantId(), userId, today, today) as Standin[]
}

/** Whether `me` may decide this step: by role or as its assignee, or standing in for someone who may. */
function stepFits(step: Step, me: Actor, standins: Standin[]): { ok: boolean; for?: Standin } {
  if (me.role === 'system') return { ok: true }
  if (step.assignee) {
    if (step.assignee === me.id) return { ok: true }
    const s = standins.find((x) => x.user === step.assignee)
    return s ? { ok: true, for: s } : { ok: false }
  }
  if ((step.roles as string[]).includes(me.role)) return { ok: true }
  const s = standins.find((x) => (step.roles as string[]).includes(x.role))
  return s ? { ok: true, for: s } : { ok: false }
}

/** Who has approved a step of this request. Every step is decided by a different person. */
const approversOf = (a: ApprovalRow) => new Set(decisionsOf(a).filter((d) => d.action === 'approved').map((d) => d.actor))

/** One after another, and nobody but those who already approved (or the submitter) can take the open step: it must be handed on. */
function needsHanding(a: ApprovalRow): boolean {
  if (a.status !== 'pending' || a.mode === 'together' || a.step_index === 0) return false
  const step = stepsOf(a)[a.step_index]
  if (!step || step.assignee || !step.roles.length) return false
  const taken = approversOf(a).add(a.submitted_by)
  const could = platformDb().prepare(`SELECT user_id FROM app_user WHERE tenant_id = ? AND active = 1 AND role IN (${step.roles.map(() => '?').join(',')})`).all(tenantId(), ...step.roles) as { user_id: string }[]
  return could.every((u) => taken.has(u.user_id))
}

/** The step the current user would decide now, or why they cannot. */
function myStep(a: ApprovalRow, standins = standingInFor(currentActor().id)): { index: number; for?: Standin } | { reason: string } {
  if (a.status !== 'pending') return { reason: 'This request is already closed.' }
  const me = currentActor()
  if (a.submitted_by === me.id) return { reason: 'You submitted this request, so someone else must decide it.' }
  const steps = stepsOf(a)
  const open = openSteps(a)
  const approvers = steps.length > 1 && me.role !== 'system' ? approversOf(a) : new Set<string>()
  if (approvers.has(me.id)) return { reason: 'You have approved one step of this request already; another person decides the others.' }
  // Nor may a stand-in decide a second step for someone who took one themselves.
  const others = standins.filter((s) => !approvers.has(s.user))
  for (const i of open) {
    const fit = stepFits(steps[i], me, others)
    if (fit.ok) return { index: i, for: fit.for }
  }
  const step = steps[open[0]]
  if (!step) return { reason: 'Nothing is waiting for a decision.' }
  if (step.assignee) return { reason: `This step was handed to ${userNames([step.assignee])[step.assignee] ?? 'someone else'}.` }
  return { reason: `This step needs ${step.roles.map((r) => ROLE_LABEL[r]).join(' or ')}.` }
}

const cannotDecide = (a: ApprovalRow, standins?: Standin[]) => {
  const s = myStep(a, standins)
  return 'reason' in s ? s.reason : null
}

/** Whether the current user may hand open steps of this request to someone else. */
function mayReassign(a: ApprovalRow): boolean {
  if (a.status !== 'pending') return false
  const me = currentActor()
  return me.role === 'system' || REASSIGNERS.includes(me.role) || !('reason' in myStep(a))
}

/** How late each step was (or is): the SLA report. Steps without a deadline never count. */
function lateSteps(a: ApprovalRow, steps: Step[], decisions: Decision[]): { label: string; due_at: string; done_at: string | null; hours_late: number }[] {
  const out: { label: string; due_at: string; done_at: string | null; hours_late: number }[] = []
  const closedAt = a.decided_at ? Date.parse(a.decided_at) : null
  let start = Date.parse(a.submitted_at)
  steps.forEach((s, i) => {
    const decided = decisions.find((d) => d.step_index === i && (d.action === 'approved' || d.action === 'rejected'))
    const begin = a.mode === 'together' ? Date.parse(a.submitted_at) : start
    const reached = a.mode === 'together' || i <= a.step_index || a.status === 'approved'
    if (reached && s.sla_hours) {
      const due = begin + s.sla_hours * 3_600_000
      const end = decided ? Date.parse(decided.at) : a.status === 'pending' ? Date.now() : closedAt
      if (end !== null && end > due) out.push({ label: s.label, due_at: new Date(due).toISOString(), done_at: decided?.at ?? null, hours_late: Math.round(((end - due) / 3_600_000) * 10) / 10 })
    }
    if (decided) start = Date.parse(decided.at)
  })
  return out
}

function describeApproval(a: ApprovalRow, wf: WorkflowDef | undefined, standins?: Standin[]) {
  const decisions = decisionsOf(a)
  const steps = stepsOf(a)
  const names = userNames([a.submitted_by, ...decisions.flatMap((x) => [x.actor, x.on_behalf_of ?? '']), ...steps.map((s) => s.assignee ?? '')])
  const due = dueAt(a)
  const label = (s: string) => wf?.states.find((x) => x.value === s)?.label ?? s
  const open = openSteps(a)
  const mine = myStep(a, standins)
  const stepState = (s: Step, i: number) => {
    if (a.status === 'approved' || s.done) return 'approved'
    if (a.mode === 'together') return a.status === 'pending' ? 'current' : decisions.some((d) => d.step_index === i && d.action === 'rejected') ? 'rejected' : a.status === 'rejected' ? 'waiting' : a.status
    return i < a.step_index ? 'approved' : i === a.step_index ? (a.status === 'pending' ? 'current' : a.status) : 'waiting'
  }
  const late = lateSteps(a, steps, decisions)
  return {
    id: a.approval_id,
    object: a.object,
    record_id: a.record_id,
    transition: a.transition,
    transition_label: a.transition_label,
    from_state: { value: a.from_state, label: label(a.from_state) },
    to_state: { value: a.to_state, label: label(a.to_state) },
    reject_state: { value: a.reject_state, label: label(a.reject_state) },
    status: a.status,
    mode: a.mode,
    step_index: open[0] ?? a.step_index,
    open_steps: open,
    steps: steps.map((s, i) => ({
      label: s.label,
      roles: s.roles,
      role_labels: s.roles.map((r) => ROLE_LABEL[r]),
      sla_hours: s.sla_hours ?? null,
      assignee: s.assignee ? { id: s.assignee, name: names[s.assignee] ?? s.assignee } : null,
      state: stepState(s, i),
    })),
    submitted_by: { id: a.submitted_by, name: names[a.submitted_by] ?? a.submitted_by },
    submitted_at: a.submitted_at,
    step_started_at: a.step_started_at,
    due_at: due,
    overdue: due ? Date.now() > Date.parse(due) : false,
    decided_at: a.decided_at,
    decisions: decisions.map((x) => ({ ...x, actor_name: names[x.actor] ?? x.actor, on_behalf_of_name: x.on_behalf_of ? (names[x.on_behalf_of] ?? x.on_behalf_of) : null })),
    can_decide: !('reason' in mine),
    cannot_decide_reason: 'reason' in mine ? mine.reason : null,
    /** The step the current user would decide, and for whom when they stand in for someone away. */
    my_step: 'reason' in mine ? null : mine.index,
    on_behalf_of: 'reason' in mine || !mine.for ? null : { id: mine.for.user, name: mine.for.name },
    can_reassign: mayReassign(a),
    /** Nobody else can take the open step, so someone has to hand it on. */
    needs_handing: needsHanding(a),
    late_steps: late,
  }
}

const getApproval = (id: string) => {
  const a = platformDb().prepare('SELECT * FROM wf_approval WHERE tenant_id = ? AND approval_id = ?').get(tenantId(), id) as ApprovalRow | undefined
  if (!a) throw new PlatformError(404, 'APPROVAL_NOT_FOUND', 'No such approval request.')
  return a
}

// ---------- Reading a record's workflow ----------

export function recordWorkflow(object: string, id: string) {
  const wf = workflowFor(object)
  const { snap } = latestSnapshot()
  const r = readVisible(object, id)
  const state = stateOf(wf, r.data)
  const st = wf.states.find((s) => s.value === state)
  const pendingId = pendingApprovalId(id)
  const transitions = wf.transitions
    .filter((t) => t.from.includes(state))
    .map((t) => {
      let reason: string | null = null
      if (!canTouch(r)) reason = 'It belongs to a place above yours.'
      else if (!mayStart(t)) reason = `Only ${(t.roles ?? []).map((x) => ROLE_LABEL[x]).join(' or ')} can do this.`
      else if (t.guard && !welTrue(t.guard, r.data, r)) reason = t.guard_message ?? 'The record does not meet the condition for this action yet.'
      const code = reason === null ? codeCheckView(object, r, t) : null
      reason ??= codeBlocks(code, t)
      return {
        api_name: t.api_name,
        label: t.label,
        to: { value: t.to, label: wf.states.find((s) => s.value === t.to)?.label ?? t.to },
        available: reason === null,
        reason,
        comment_required: !!t.comment_required,
        code_check: code,
        withdraws: !!pendingId,
        required_fields: (t.required_fields ?? []).map((f) => ({ api_name: f, label: fieldOf(snap, object, f)?.label ?? f, filled: !isBlank(r.data[f]) })),
        approval: t.approval
          ? {
              pending_state: t.approval.pending_state,
              mode: t.approval.mode ?? 'sequence',
              steps: t.approval.steps.filter((s) => !s.when || welTrue(s.when, r.data, r)).map((s) => ({ label: s.label, role_labels: s.roles.map((x) => ROLE_LABEL[x]), sla_hours: s.sla_hours ?? null })),
            }
          : null,
      }
    })
  const approvals = (platformDb().prepare('SELECT * FROM wf_approval WHERE tenant_id = ? AND record_id = ? ORDER BY submitted_at DESC LIMIT 20').all(tenantId(), id) as ApprovalRow[]).map((a) => describeApproval(a, wf))
  return {
    workflow: { api_name: wf.api_name, label: wf.label, state_field: wf.state_field, states: wf.states },
    record_version: r.system_version,
    state: { value: state, label: st?.label ?? state, category: st?.category ?? null, known: !!st },
    transitions,
    pending: approvals.find((a) => a.status === 'pending') ?? null,
    approvals,
  }
}

// ---------- Running a transition ----------

type TransitionBody = { values?: RecordData; comment?: string; expected_version?: number | null; /** The code the customer read out. */ code?: string; /** Go on without it: only waive_roles, with a reason. */ without_code?: boolean }

/** The record and the action, when the signed-in person may start it from where the record stands. */
function startable(object: string, id: string, name: string) {
  const wf = workflowFor(object)
  const t = wf.transitions.find((x) => x.api_name === name)
  if (!t) throw new PlatformError(404, 'TRANSITION_NOT_FOUND', `${wf.label} has no action "${name}".`)
  const r = readVisible(object, id)
  const state = stateOf(wf, r.data)
  if (!t.from.includes(state)) {
    const label = wf.states.find((s) => s.value === state)?.label ?? state
    throw new PlatformError(409, 'TRANSITION_NOT_ALLOWED', `"${t.label}" is not possible while the record is ${label}.`, { remediation: 'Reload the record to see the actions available now.' })
  }
  if (!mayStart(t)) throw new PlatformError(403, 'FORBIDDEN', `Only ${(t.roles ?? []).map((x) => ROLE_LABEL[x]).join(' or ')} can ${t.label.toLowerCase()}.`)
  return { wf, t, r, state }
}

/** Send the customer the one-time code that this action needs. */
export async function sendTransitionCode(object: string, id: string, name: string) {
  const { t, r } = startable(object, id, name)
  if (!t.code_check) throw new PlatformError(409, 'NO_CODE_NEEDED', `${t.label} does not need a code.`)
  if (!canTouch(r)) throw new PlatformError(403, 'FORBIDDEN', 'It belongs to a place above yours.')
  return sendCode(object, r, t)
}

export function runTransition(object: string, id: string, name: string, body: TransitionBody) {
  const { wf, t, r, state } = startable(object, id, name)
  const comment = body.comment?.trim() || null
  if (t.comment_required && !comment) throw new PlatformError(422, 'COMMENT_REQUIRED', `Add a comment to ${t.label.toLowerCase()}.`, { issues: [{ code: 'COMMENT_REQUIRED', message: 'Add a comment.', path: '_comment' }] })
  if (comment && comment.length > 1000) throw new PlatformError(422, 'COMMENT_TOO_LONG', 'Keep the comment under 1,000 characters.')

  // Only the fields the transition asks for may be set with it, plus nothing else.
  const allowed = new Set(t.required_fields ?? [])
  const values = body.values ?? {}
  const extra = Object.keys(values).filter((k) => !allowed.has(k))
  if (extra.length) throw new PlatformError(422, 'FIELD_NOT_PART_OF_TRANSITION', `${t.label} cannot change ${extra.join(', ')}.`, { remediation: 'Save other changes with Edit first.' })
  const merged = { ...r.data, ...values }
  const { snap } = latestSnapshot()
  const missing = (t.required_fields ?? []).filter((f) => isBlank(merged[f]))
  if (missing.length)
    throw new PlatformError(422, 'VALIDATION_FAILED', missing.length === 1 ? `${fieldOf(snap, object, missing[0])?.label ?? missing[0]} is needed to ${t.label.toLowerCase()}.` : `${missing.length} fields are needed to ${t.label.toLowerCase()}.`, {
      issues: missing.map((f) => ({ code: 'REQUIRED', message: `${fieldOf(snap, object, f)?.label ?? f} is needed for this step.`, path: f })),
    })
  if (t.guard && !welTrue(t.guard, merged, r)) throw new PlatformError(422, 'GUARD_FAILED', t.guard_message ?? `The record does not meet the condition to ${t.label.toLowerCase()}.`)
  assertFreshSignatures(object, id, values)
  // Last of the checks, so a missing field never costs the customer a try.
  let confirmed: ReturnType<typeof checkCode> | null = null
  const without = !!t.code_check && !!body.without_code
  if (without) {
    if (!mayWaive(t)) throw new PlatformError(403, 'CODE_WAIVE_FORBIDDEN', `You cannot ${t.label.toLowerCase()} without the customer’s code.`)
    if (!comment) throw new PlatformError(422, 'COMMENT_REQUIRED', 'Say why there is no code from the customer.', { issues: [{ code: 'COMMENT_REQUIRED', message: 'Say why there is no code from the customer.', path: '_comment' }] })
  } else if (t.code_check) confirmed = checkCode(object, r, t, body.code)

  const me = currentActor()
  const at = nowIso()
  const d = platformDb()
  const pending = pendingApprovalId(id)
  const steps: Step[] = t.approval ? t.approval.steps.filter((s) => !s.when || welTrue(s.when, merged, r)).map((s) => ({ label: s.label, roles: s.roles, ...(s.sla_hours ? { sla_hours: s.sla_hours } : {}) })) : []
  const target = t.approval ? t.approval.pending_state : t.to
  const approvalId = t.approval ? newId('apr') : null

  const updated = writeUpdate(object, id, { ...values, [wf.state_field]: target }, body.expected_version ?? null, {
    action: 'transition',
    force: true,
    note: { transition: t.api_name, label: t.label, comment, ...(approvalId ? { approval: approvalId } : {}), ...(pending ? { withdrew: pending } : {}), ...(confirmed ? { code_phone: confirmed.phone } : {}), ...(without ? { without_code: true } : {}) },
    also: () => {
      confirmed?.use()
      // Leaving the waiting state by any action closes its request as withdrawn.
      if (pending) {
        const p = getApproval(pending)
        d.prepare("UPDATE wf_approval SET status = 'withdrawn', decided_at = ? WHERE approval_id = ? AND status = 'pending'").run(at, pending)
        d.prepare('INSERT INTO wf_decision (approval_id, step_index, action, comment, actor, at) VALUES (?, ?, ?, ?, ?, ?)').run(pending, p.step_index, 'withdrawn', comment, me.id, at)
      }
      if (t.approval && approvalId) {
        d.prepare(
          `INSERT INTO wf_approval (approval_id, tenant_id, object, record_id, workflow, snapshot_seq, transition, transition_label, from_state, pending_state, to_state, reject_state, steps, step_index, status, mode, submitted_by, submitted_at, step_started_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'pending', ?, ?, ?, ?)`,
        ).run(approvalId, tenantId(), object, id, wf.api_name, snap.seq, t.api_name, t.label, state, t.approval.pending_state, t.to, t.approval.reject_state, JSON.stringify(steps), t.approval.mode ?? 'sequence', me.id, at, at)
        d.prepare('INSERT INTO wf_decision (approval_id, step_index, action, comment, actor, at) VALUES (?, ?, ?, ?, ?, ?)').run(approvalId, 0, 'submitted', comment, me.id, at)
      }
    },
  })
  return { record: updated, workflow: recordWorkflow(object, id) }
}

// ---------- Deciding ----------

export function decideApproval(approvalId: string, body: { decision?: string; comment?: string }) {
  const a = getApproval(approvalId)
  const decision = body.decision
  if (decision !== 'approve' && decision !== 'reject') throw new PlatformError(400, 'BAD_DECISION', 'decision must be "approve" or "reject".')
  const comment = body.comment?.trim() || null
  if (decision === 'reject' && !comment) throw new PlatformError(422, 'COMMENT_REQUIRED', 'Say why you are rejecting it, so the submitter knows what to fix.', { issues: [{ code: 'COMMENT_REQUIRED', message: 'Add the reason.', path: 'comment' }] })
  if (comment && comment.length > 1000) throw new PlatformError(422, 'COMMENT_TOO_LONG', 'Keep the comment under 1,000 characters.')
  const r = readVisible(a.object, a.record_id) // also hides requests on records the approver may not see
  if (a.status !== 'pending') throw new PlatformError(409, 'APPROVAL_CLOSED', `This request was already ${a.status}.`, { remediation: 'Reload to see the outcome.' })
  const mine = myStep(a)
  if ('reason' in mine) throw new PlatformError(403, 'FORBIDDEN', mine.reason)
  const wf = workflowOf(latestSnapshot().snap, a.object)
  const stateField = wf?.state_field
  if (!stateField) throw new PlatformError(409, 'NO_WORKFLOW', 'The workflow of this record was removed.')
  if (r.data[stateField] !== a.pending_state)
    throw new PlatformError(409, 'STALE_RECORD', 'The record is no longer waiting for this approval.', { remediation: 'Reload the record.' })

  const steps = stepsOf(a)
  const i = mine.index
  const me = currentActor()
  const behalf = mine.for?.user ?? null
  const at = nowIso()
  const d = platformDb()
  const approve = decision === 'approve'
  const together = a.mode === 'together'
  const nextSteps = together && approve ? steps.map((s, j) => (j === i ? { ...s, done: true } : s)) : steps
  const finished = together ? nextSteps.every((s) => s.done) : i >= steps.length - 1
  const outcome: 'pending' | 'approved' | 'rejected' = !approve ? 'rejected' : finished ? 'approved' : 'pending'
  const record = () => {
    // Compare-and-set on the request too, so two approvers cannot both decide the same step.
    const nextIndex = together ? i : outcome === 'pending' ? a.step_index + 1 : a.step_index
    const u = d
      .prepare("UPDATE wf_approval SET status = ?, step_index = ?, steps = ?, step_started_at = ?, decided_at = ? WHERE approval_id = ? AND status = 'pending' AND step_index = ? AND steps = ?")
      .run(outcome, nextIndex, JSON.stringify(nextSteps), together ? a.step_started_at : at, outcome === 'pending' ? null : at, a.approval_id, a.step_index, a.steps)
    if (!u.changes) throw new PlatformError(409, 'APPROVAL_CLOSED', 'Someone else decided this step first.', { remediation: 'Reload to see the outcome.' })
    d.prepare('INSERT INTO wf_decision (approval_id, step_index, action, comment, actor, at, on_behalf_of) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.approval_id, i, approve ? 'approved' : 'rejected', comment, me.id, at, behalf)
  }
  const note = { transition: a.transition, label: approve ? 'Approved' : 'Rejected', comment, approval: a.approval_id, step: steps[i].label, ...(mine.for ? { on_behalf_of: mine.for.name } : {}) }
  if (outcome === 'pending') writeUpdate(a.object, a.record_id, {}, r.system_version, { action: 'transition', force: true, note, also: record })
  else writeUpdate(a.object, a.record_id, { [stateField]: outcome === 'approved' ? a.to_state : a.reject_state }, r.system_version, { action: 'transition', force: true, note, also: record })
  return describeApproval(getApproval(a.approval_id), wf)
}

// ---------- Reassigning a step ----------

type UserRow = { user_id: string; display_name: string; role: Role; person_object: string | null; person_record_id: string | null; access_role: string | null; active: number }
const activeUser = (id: string) =>
  platformDb().prepare('SELECT user_id, display_name, role, person_object, person_record_id, access_role, active FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenantId(), id) as UserRow | undefined
const actorOfRow = (u: UserRow): Actor => ({ id: u.user_id, name: u.display_name, role: u.role, tenant_id: tenantId(), person_object: u.person_object, person_record_id: u.person_record_id, access_role: u.access_role })
const STAFF = ['super_admin', 'billing']

export const ReassignBody = z.object({
  user_id: z.string().min(1).max(80),
  /** Which open step; the first open one when left out. */
  step: z.number().int().min(0).max(10).optional(),
  comment: z.string().max(1000).optional(),
})

/**
 * Hand an open step to a named person (Kissflow's "reassign"): org admins, branch managers and head office, or
 * someone who could decide the step themselves. That person must be able to see the record and must not have
 * submitted the request. It is told in their inbox; the request's history keeps who handed it on and why.
 */
export function reassignStep(approvalId: string, body: z.infer<typeof ReassignBody>) {
  const a = getApproval(approvalId)
  const r = readVisible(a.object, a.record_id)
  if (a.status !== 'pending') throw new PlatformError(409, 'APPROVAL_CLOSED', `This request was already ${a.status}.`)
  if (!mayReassign(a)) throw new PlatformError(403, 'FORBIDDEN', 'Only an org admin, a branch manager, head office or someone who could decide this step can hand it on.')
  const open = openSteps(a)
  const i = body.step ?? open[0]
  if (!open.includes(i)) throw new PlatformError(422, 'STEP_NOT_OPEN', 'That step is not waiting for a decision.')
  const u = activeUser(body.user_id)
  if (!u || !u.active || STAFF.includes(u.role)) throw new PlatformError(422, 'USER_NOT_FOUND', 'Choose an active person in your organisation.')
  if (u.user_id === a.submitted_by) throw new PlatformError(422, 'REASSIGN_TO_SUBMITTER', `${u.display_name} submitted this request, so cannot decide it.`)
  if (approversOf(a).has(u.user_id)) throw new PlatformError(422, 'REASSIGN_TO_APPROVER', `${u.display_name} approved another step of this request, so someone else must decide this one.`)
  const steps = stepsOf(a)
  if (steps[i].assignee === u.user_id) throw new PlatformError(422, 'REASSIGN_SAME', `${steps[i].label} is already with ${u.display_name}.`)
  const sees = actorStore.run(actorOfRow(u), () => {
    try { readVisible(a.object, a.record_id); return true } catch { return false }
  })
  if (!sees) throw new PlatformError(422, 'REASSIGN_CANNOT_SEE', `${u.display_name} cannot see this record, so could not decide it.`, { remediation: 'Choose someone whose role sees it, or change their access in Roles & access.' })
  const comment = body.comment?.trim() || null
  const me = currentActor()
  const at = nowIso()
  const d = platformDb()
  const next = steps.map((s, j) => (j === i ? { ...s, assignee: u.user_id } : s))
  writeUpdate(a.object, a.record_id, {}, r.system_version, {
    action: 'transition',
    force: true,
    note: { transition: a.transition, label: `Handed to ${u.display_name}`, comment, approval: a.approval_id, step: steps[i].label },
    also: () => {
      const ch = d.prepare("UPDATE wf_approval SET steps = ? WHERE approval_id = ? AND status = 'pending' AND steps = ?").run(JSON.stringify(next), a.approval_id, a.steps)
      if (!ch.changes) throw new PlatformError(409, 'APPROVAL_CLOSED', 'The request changed while you were handing it on.', { remediation: 'Reload and try again.' })
      d.prepare('INSERT INTO wf_decision (approval_id, step_index, action, comment, actor, at, on_behalf_of) VALUES (?, ?, ?, ?, ?, ?, ?)').run(a.approval_id, i, 'reassigned', comment, me.id, at, u.user_id)
    },
  })
  const { snap } = latestSnapshot()
  deliver([u.user_id], {
    title: `Approval handed to you: ${a.transition_label}`,
    body: `${me.name} asked you to decide “${steps[i].label}” for ${recordName(snap, a.object, { id: a.record_id, data: r.data })}.${comment ? ` “${comment}”` : ''}`,
    urgency: 'normal',
    source: 'system:approvals',
    object: a.object,
    record_id: a.record_id,
  })
  return describeApproval(getApproval(a.approval_id), workflowOf(snap, a.object))
}

/**
 * People to hand work to: names and roles only. For a request, only those who could see its record and did not
 * submit it or approve another step of it; without one (out of office), everyone active except the current user.
 */
export function approvalPeople(approvalId?: string) {
  const me = currentActor()
  const rows = platformDb()
    .prepare("SELECT user_id, display_name, role, person_object, person_record_id, access_role, active FROM app_user WHERE tenant_id = ? AND active = 1 AND role NOT IN ('super_admin', 'billing') ORDER BY display_name LIMIT 500")
    .all(tenantId()) as UserRow[]
  let list = rows.filter((u) => u.user_id !== me.id)
  if (approvalId) {
    const a = getApproval(approvalId)
    readVisible(a.object, a.record_id)
    const approvers = approversOf(a)
    list = list.filter((u) => u.user_id !== a.submitted_by && !approvers.has(u.user_id) && actorStore.run(actorOfRow(u), () => { try { readVisible(a.object, a.record_id); return true } catch { return false } }))
  }
  return { people: list.map((u) => ({ id: u.user_id, name: u.display_name, role: u.role, role_label: ROLE_LABEL[u.role as WorkflowRole] ?? u.role })) }
}

// ---------- Out of office ----------

export const DelegationBody = z.object({
  to_user: z.string().min(1).max(80),
  starts_on: isoDay('Use a real date.'),
  ends_on: isoDay('Use a real date.'),
  note: z.string().trim().max(200).optional(),
})

type DelegationRow = { delegation_id: string; from_user: string; to_user: string; starts_on: string; ends_on: string; note: string | null; created_at: string; cancelled_at: string | null }

const describeDelegation = (r: DelegationRow, names: Record<string, string>) => {
  const today = todayIst()
  return {
    id: r.delegation_id,
    from: { id: r.from_user, name: names[r.from_user] ?? r.from_user },
    to: { id: r.to_user, name: names[r.to_user] ?? r.to_user },
    starts_on: r.starts_on,
    ends_on: r.ends_on,
    note: r.note,
    status: r.cancelled_at ? 'cancelled' : r.ends_on < today ? 'ended' : r.starts_on > today ? 'planned' : 'active',
  }
}

/** The current user's out-of-office arrangements: theirs, and the ones where they stand in for someone. */
export function listDelegations() {
  const me = currentActor().id
  const rows = platformDb()
    .prepare('SELECT * FROM wf_delegation WHERE tenant_id = ? AND (from_user = ? OR to_user = ?) AND cancelled_at IS NULL AND ends_on >= ? ORDER BY starts_on')
    .all(tenantId(), me, me, todayIst()) as DelegationRow[]
  const names = userNames(rows.flatMap((r) => [r.from_user, r.to_user]))
  return { mine: rows.filter((r) => r.from_user === me).map((r) => describeDelegation(r, names)), for_others: rows.filter((r) => r.to_user === me).map((r) => describeDelegation(r, names)) }
}

/** While I am away, this person decides the approval steps I could decide (at most 60 days, one arrangement at a time). */
export function createDelegation(body: z.infer<typeof DelegationBody>) {
  const me = currentActor()
  if (me.role === 'system' || me.role === 'field_officer') throw new PlatformError(403, 'FORBIDDEN', 'Only people who decide approvals can hand them on while away.')
  const today = todayIst()
  if (body.ends_on < body.starts_on) throw new PlatformError(422, 'DATES', 'The last day is before the first day.', { issues: [{ code: 'DATES', message: 'The last day is before the first day.', path: 'ends_on' }] })
  if (body.ends_on < today) throw new PlatformError(422, 'DATES', 'Those days are over already.', { issues: [{ code: 'DATES', message: 'Choose today or later.', path: 'ends_on' }] })
  if ((Date.parse(body.ends_on) - Date.parse(body.starts_on)) / 86_400_000 > 60) throw new PlatformError(422, 'DATES', 'At most 60 days at a time.', { issues: [{ code: 'DATES', message: 'At most 60 days at a time.', path: 'ends_on' }] })
  const u = activeUser(body.to_user)
  if (!u || !u.active || STAFF.includes(u.role)) throw new PlatformError(422, 'USER_NOT_FOUND', 'Choose an active person in your organisation.', { issues: [{ code: 'USER_NOT_FOUND', message: 'Choose a person.', path: 'to_user' }] })
  if (u.user_id === me.id) throw new PlatformError(422, 'DELEGATE_SELF', 'Choose someone else.', { issues: [{ code: 'DELEGATE_SELF', message: 'Choose someone else.', path: 'to_user' }] })
  const d = platformDb()
  const overlap = d
    .prepare('SELECT starts_on, ends_on FROM wf_delegation WHERE tenant_id = ? AND from_user = ? AND cancelled_at IS NULL AND starts_on <= ? AND ends_on >= ?')
    .get(tenantId(), me.id, body.ends_on, body.starts_on) as { starts_on: string; ends_on: string } | undefined
  if (overlap) throw new PlatformError(409, 'DELEGATION_OVERLAP', `You already have someone standing in from ${overlap.starts_on} to ${overlap.ends_on}.`, { remediation: 'Cancel that one first.' })
  // Someone standing in for others does not pass the work on again: no chains.
  const id = newId('dlg')
  d.prepare('INSERT INTO wf_delegation (delegation_id, tenant_id, from_user, to_user, starts_on, ends_on, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, tenantId(), me.id, u.user_id, body.starts_on, body.ends_on, body.note || null, nowIso())
  deliver([u.user_id], {
    title: `You stand in for ${me.name}`,
    body: `From ${body.starts_on} to ${body.ends_on} you can decide the approvals ${me.name} could decide.${body.note ? ` “${body.note}”` : ''}`,
    urgency: 'normal',
    source: 'system:approvals',
    link: '/approvals',
  })
  const row = d.prepare('SELECT * FROM wf_delegation WHERE delegation_id = ?').get(id) as DelegationRow
  return describeDelegation(row, userNames([row.from_user, row.to_user]))
}

export function cancelDelegation(id: string) {
  const me = currentActor()
  const d = platformDb()
  const r = d.prepare('SELECT * FROM wf_delegation WHERE tenant_id = ? AND delegation_id = ?').get(tenantId(), id) as DelegationRow | undefined
  if (!r || (r.from_user !== me.id && me.role !== 'org_admin')) throw new PlatformError(404, 'DELEGATION_NOT_FOUND', 'No such arrangement.')
  if (!r.cancelled_at) d.prepare('UPDATE wf_delegation SET cancelled_at = ? WHERE delegation_id = ?').run(nowIso(), id)
}

// ---------- Inbox ----------

/**
 * Approval requests the current user can see. `box=mine` (default): waiting for a decision the user may make
 * (including for someone they stand in for). `box=submitted`: requests the user started. `box=all`: everything
 * visible, newest first. `box=late`: requests where a step passed its deadline (the SLA report).
 */
export function listApprovals(query: { box?: string; status?: string }) {
  const box = query.box ?? 'mine'
  const d = platformDb()
  const args: string[] = [tenantId()]
  let sql = 'SELECT * FROM wf_approval WHERE tenant_id = ?'
  if (box === 'mine') sql += " AND status = 'pending'"
  else if (query.status) {
    sql += ' AND status = ?'
    args.push(query.status)
  }
  if (box === 'submitted') {
    sql += ' AND submitted_by = ?'
    args.push(currentActor().id)
  }
  sql += ' ORDER BY submitted_at DESC LIMIT 500'
  const rows = d.prepare(sql).all(...args) as ApprovalRow[]
  const { snap } = latestSnapshot()
  const standins = standingInFor(currentActor().id)
  const out = []
  const recCache = new Map<string, { data: RecordData; deleted: boolean; created_by: string; place_id: string | null; vertical_id: string | null } | null>()
  for (const a of rows) {
    // A request that nobody else can take stays with those who can hand it on, so it is never forgotten.
    if (box === 'mine' && cannotDecide(a, standins) && !(mayReassign(a) && needsHanding(a))) continue
    if (!recCache.has(a.record_id)) {
      const rr = d.prepare('SELECT data, deleted_at, created_by, place_id, vertical_id FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), a.record_id) as { data: string; deleted_at: string | null; created_by: string; place_id: string | null; vertical_id: string | null } | undefined
      recCache.set(a.record_id, rr ? { data: JSON.parse(rr.data) as RecordData, deleted: !!rr.deleted_at, created_by: rr.created_by, place_id: rr.place_id, vertical_id: rr.vertical_id } : null)
    }
    const rec = recCache.get(a.record_id)
    if (!rec || !canSee(a.object, rec.data, rec.created_by, rec)) continue
    const described = describeApproval(a, workflowOf(snap, a.object), standins)
    if (box === 'late' && !described.late_steps.length) continue
    out.push({
      ...described,
      record_name: recordName(snap, a.object, { id: a.record_id, data: rec.data }),
      object_label: snap.objects[a.object]?.label ?? a.object,
    })
  }
  if (box === 'mine') out.sort((x, y) => Number(y.overdue) - Number(x.overdue) || (x.due_at ?? '9').localeCompare(y.due_at ?? '9') || x.submitted_at.localeCompare(y.submitted_at))
  if (box === 'late') out.sort((x, y) => Math.max(...y.late_steps.map((s) => s.hours_late)) - Math.max(...x.late_steps.map((s) => s.hours_late)))
  const late = box === 'late' ? summariseLate(out) : null
  return { approvals: out, counts: { waiting_for_me: box === 'mine' ? out.length : null }, ...(late ? { late } : {}) }
}

/** The SLA report's headline: how many steps ran late, by step, and the average delay. */
function summariseLate(list: { late_steps: { label: string; hours_late: number; done_at: string | null }[]; status: string }[]) {
  const by = new Map<string, { label: string; count: number; hours: number; open: number }>()
  for (const a of list)
    for (const s of a.late_steps) {
      const e = by.get(s.label) ?? by.set(s.label, { label: s.label, count: 0, hours: 0, open: 0 }).get(s.label)!
      e.count++
      e.hours += s.hours_late
      if (!s.done_at && a.status === 'pending') e.open++
    }
  return {
    requests: list.length,
    still_waiting: list.filter((a) => a.status === 'pending').length,
    by_step: [...by.values()].map((e) => ({ label: e.label, late: e.count, still_waiting: e.open, average_hours_late: Math.round((e.hours / e.count) * 10) / 10 })).sort((x, y) => y.late - x.late),
  }
}

/** How many requests are waiting for the current user (nav badge). */
export function myApprovalCount(): { waiting: number; overdue: number } {
  const { approvals } = listApprovals({ box: 'mine' })
  return { waiting: approvals.length, overdue: approvals.filter((a) => a.overdue).length }
}

export function getApprovalDetail(id: string) {
  const a = getApproval(id)
  readVisible(a.object, a.record_id)
  const { snap } = latestSnapshot()
  return describeApproval(a, workflowOf(snap, a.object))
}
