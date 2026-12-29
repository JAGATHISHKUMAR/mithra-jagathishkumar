import type { FieldDef, WorkflowDef, WorkflowRole, WorkflowTransition } from '../../../shared/metadata.ts'

/**
 * Workflows described the way people describe their work: the steps of the activity, in order, and the ways it
 * can end early. Each step says who moves the work on, what they must fill in, and whether someone approves it.
 * The states, actions and approval chains of a WorkflowDef are generated from this.
 */
export type ActivityStep = {
  label: string
  /** Kept from an existing state so records keep their value; new steps use the label. */
  value?: string
  /** The button that moves the work into this step. */
  action: string
  by: WorkflowRole[]
  asks: string[]
  approval: { roles: WorkflowRole[]; sla_hours?: number } | null
  /** The action this step was read from: its name, guard, later approval steps and stages are kept. */
  base?: WorkflowTransition
  /** The stage it waits in while approved, as read. */
  pending?: { value: string; label: string }
}
/** reject_only: reached only when an approval is rejected, so it has no button of its own. */
export type Ending = { label: string; value?: string; action: string; by: WorkflowRole[]; comment: boolean; base?: WorkflowTransition; reject_only?: boolean }
export type Activity = { steps: ActivityStep[]; endings: Ending[] }

const step = (label: string, action: string, more: Partial<ActivityStep> = {}): ActivityStep => ({ label, action, by: [], asks: [], approval: null, ...more })
const ending = (label: string, action: string, more: Partial<Ending> = {}): Ending => ({ label, action, by: [], comment: true, ...more })

/** Ready-made activities to start from. */
export const RECIPES: { id: string; label: string; hint: string; activity: Activity }[] = [
  {
    id: 'visit', label: 'Field visit', hint: 'Planned, checked in, completed',
    activity: { steps: [step('Planned', ''), step('Checked in', 'Check in', { by: ['field_officer'] }), step('Completed', 'Complete visit', { by: ['field_officer'] })], endings: [ending('Missed', 'Mark missed', { by: ['field_officer', 'branch_manager'] }), ending('Cancelled', 'Cancel', { by: ['branch_manager', 'org_admin'] })] },
  },
  {
    id: 'request', label: 'Request with approval', hint: 'Draft, approved by a manager, done',
    activity: { steps: [step('Draft', ''), step('Approved', 'Submit for approval', { approval: { roles: ['branch_manager'], sla_hours: 24 } }), step('Done', 'Mark done')], endings: [ending('Withdrawn', 'Withdraw')] },
  },
  {
    id: 'job', label: 'Job or ticket', hint: 'New, assigned, in progress, resolved, closed',
    activity: { steps: [step('New', ''), step('Assigned', 'Assign', { by: ['branch_manager', 'org_admin'] }), step('In progress', 'Start work', { by: ['field_officer'] }), step('Resolved', 'Resolve', { by: ['field_officer'] }), step('Closed', 'Close', { by: ['branch_manager', 'org_admin'] })], endings: [ending('Cancelled', 'Cancel', { by: ['branch_manager', 'org_admin'] })] },
  },
  {
    id: 'order', label: 'Order', hint: 'Draft, confirmed, dispatched, delivered',
    activity: { steps: [step('Draft', ''), step('Confirmed', 'Confirm'), step('Dispatched', 'Dispatch'), step('Delivered', 'Mark delivered')], endings: [ending('Cancelled', 'Cancel')] },
  },
  {
    id: 'simple', label: 'Simple to-do', hint: 'Open, done',
    activity: { steps: [step('Open', ''), step('Done', 'Mark done')], endings: [] },
  },
]

export const slug = (s: string) => {
  const b = s.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36)
  return /^[a-z]/.test(b) ? b : `a_${b}`.slice(0, 40)
}
const waiting = (label: string) => `Waiting for approval: ${label}`.slice(0, 60)

/** Problems that stop an activity from becoming a workflow, in plain words. */
export function activityProblems(a: Activity): string[] {
  const out: string[] = []
  if (a.steps.length < 2) out.push('Add at least two steps: where the work starts and where it finishes.')
  const labels = [...a.steps.map((s) => s.label.trim()), ...a.endings.map((e) => e.label.trim())]
  if (labels.some((l) => !l)) out.push('Every step and ending needs a name.')
  const lower = labels.map((l) => l.toLowerCase())
  if (new Set(lower).size !== lower.length) out.push('Two steps or endings have the same name.')
  a.steps.slice(1).forEach((s, i) => { if (!s.action.trim()) out.push(`Name the button that moves the work to “${s.label || `step ${i + 2}`}”.`) })
  a.endings.forEach((e) => { if (!e.action.trim()) out.push(`Name the button for the ending “${e.label}”.`) })
  a.steps.forEach((s) => { if (s.approval && !s.approval.roles.length) out.push(`Choose who approves “${s.label}”.`) })
  return out
}

/** Build the workflow: one state per step (plus a waiting state per approval), one action per step and ending. */
export function activityToWorkflow(a: Activity, base: Pick<WorkflowDef, 'object' | 'api_name' | 'label' | 'description' | 'state_field'>): WorkflowDef {
  const v = (x: { label: string; value?: string }) => x.value ?? x.label.trim()
  const last = a.steps.length - 1
  const pendingOf = (s: ActivityStep) => (s.base?.approval && s.pending ? s.pending : { value: waiting(s.label.trim()), label: waiting(s.label.trim()) })
  const states: WorkflowDef['states'] = []
  const add = (st: WorkflowDef['states'][number]) => { if (!states.some((x) => x.value === st.value)) states.push(st) }
  a.steps.forEach((s, i) => {
    if (s.approval && i > 0) add({ ...pendingOf(s), category: 'in_progress' })
    add({ value: v(s), label: s.label.trim(), category: i === 0 ? 'open' : i === last ? 'closed' : 'in_progress' })
  })
  for (const e of a.endings) add({ value: v(e), label: e.label.trim(), category: 'closed' })
  const exists = (x: string) => states.some((st) => st.value === x)

  const used = new Set<string>()
  const name = (label: string, keep?: string) => {
    if (keep && !used.has(keep)) { used.add(keep); return keep }
    let n = slug(label)
    for (let k = 2; used.has(n); k++) n = `${slug(label).slice(0, 36)}_${k}`
    used.add(n)
    return n
  }
  const opt = <K extends keyof WorkflowTransition>(k: K, val: WorkflowTransition[K] | undefined, on: boolean) => (on ? { [k]: val } : {})
  const transitions: WorkflowTransition[] = []
  a.steps.forEach((s, i) => {
    if (i === 0) return
    const prev = v(a.steps[i - 1])
    const b = s.base
    const from = b && b.from.includes(prev) ? b.from.filter(exists) : [prev]
    const approval: WorkflowTransition['approval'] = s.approval
      ? b?.approval
        ? { ...b.approval, pending_state: pendingOf(s).value, reject_state: exists(b.approval.reject_state) ? b.approval.reject_state : prev, steps: [{ ...b.approval.steps[0], roles: s.approval.roles, ...(s.approval.sla_hours ? { sla_hours: s.approval.sla_hours } : {}) }, ...b.approval.steps.slice(1)].map((x, j) => (j === 0 && !s.approval!.sla_hours ? (({ sla_hours: _drop, ...rest }) => rest)(x) : x)) }
        : { pending_state: pendingOf(s).value, reject_state: prev, steps: [{ label: 'Approval', roles: s.approval.roles, ...(s.approval.sla_hours ? { sla_hours: s.approval.sla_hours } : {}) }] }
      : undefined
    const { roles: _r, required_fields: _f, approval: _a, ...kept } = b ?? ({} as Partial<WorkflowTransition>)
    transitions.push({
      ...kept,
      api_name: name(s.action, b?.api_name),
      label: s.action.trim(),
      from,
      to: v(s),
      ...opt('roles', s.by, s.by.length > 0),
      ...opt('required_fields', s.asks, s.asks.length > 0),
      ...opt('approval', approval, !!approval),
    })
  })
  const unfinished = a.steps.slice(0, last).map(v)
  for (const e of a.endings) {
    if (e.reject_only) continue
    const b = e.base
    const { roles: _r, comment_required: _c, ...kept } = b ?? ({} as Partial<WorkflowTransition>)
    const from = b ? b.from.filter(exists) : unfinished
    transitions.push({ ...kept, api_name: name(e.action, b?.api_name), label: e.action.trim(), from: from.length ? from : unfinished, to: v(e), ...opt('roles', e.by, e.by.length > 0), ...opt('comment_required', true, e.comment) })
  }
  return { type: 'workflow', ...base, initial_state: v(a.steps[0]), states, transitions }
}

/**
 * Read an existing workflow as steps, as far as it goes: the main path from the start, following each state's
 * first action to a state not yet seen; closed states off the path become endings.
 */
export function workflowToActivity(wf: WorkflowDef): Activity {
  const pending = new Set(wf.transitions.flatMap((t) => (t.approval ? [t.approval.pending_state] : [])))
  const rejects = new Set(wf.transitions.flatMap((t) => (t.approval ? [t.approval.reject_state] : [])))
  const label = (s: string) => wf.states.find((x) => x.value === s)?.label ?? s
  const steps: ActivityStep[] = [{ label: label(wf.initial_state), value: wf.initial_state, action: '', by: [], asks: [], approval: null }]
  const seen = new Set([wf.initial_state])
  let cur = wf.initial_state
  for (;;) {
    const t = wf.transitions.find((x) => x.from.includes(cur) && !seen.has(x.to) && !pending.has(x.to) && wf.states.find((s) => s.value === x.to)?.category !== 'closed')
      ?? wf.transitions.find((x) => x.from.includes(cur) && !seen.has(x.to) && !pending.has(x.to))
    if (!t) break
    steps.push({
      label: label(t.to), value: t.to, action: t.label, by: [...(t.roles ?? [])], asks: [...(t.required_fields ?? [])],
      approval: t.approval ? { roles: [...t.approval.steps[0].roles], sla_hours: t.approval.steps[0].sla_hours } : null,
      base: t, ...(t.approval ? { pending: { value: t.approval.pending_state, label: label(t.approval.pending_state) } } : {}),
    })
    seen.add(t.to)
    cur = t.to
    if (wf.states.find((s) => s.value === cur)?.category === 'closed') break
  }
  const endings: Ending[] = wf.states
    .filter((s) => s.category === 'closed' && !seen.has(s.value))
    .map((s) => {
      const t = wf.transitions.find((x) => x.to === s.value)
      return { label: s.label, value: s.value, action: t?.label ?? s.label, by: [...(t?.roles ?? [])], comment: !!t?.comment_required, base: t, reject_only: !t && rejects.has(s.value) }
    })
  return { steps, endings }
}

const canon = (v: unknown): unknown => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== undefined).sort(([p], [q]) => p.localeCompare(q)).map(([k, x]) => [k, canon(x)])) : v)
const sortBy = <T,>(xs: T[], key: (x: T) => string) => [...xs].sort((p, q) => key(p).localeCompare(key(q)))

/** True when the steps view shows all of the workflow: rebuilding it from its steps gives it back unchanged. */
export function stepsShowAll(wf: WorkflowDef): boolean {
  const re = activityToWorkflow(workflowToActivity(wf), wf)
  const norm = (w: WorkflowDef) => JSON.stringify(canon({ ...w, states: sortBy(w.states, (s) => s.value), transitions: sortBy(w.transitions, (t) => t.api_name).map((t) => ({ ...t, from: [...t.from].sort() })) }))
  return norm(re) === norm(wf)
}

/** The state field after a workflow change: every state a picklist value (labels follow the states); other values kept. */
export function syncStateField(field: FieldDef, wf: WorkflowDef): FieldDef | null {
  const values = [...(field.picklist_values ?? [])]
  let changed = false
  for (const s of wf.states) {
    const i = values.findIndex((p) => p.value === s.value)
    if (i < 0) { values.push({ value: s.value, label: s.label }); changed = true }
    else if (values[i].label !== s.label) { values[i] = { ...values[i], label: s.label }; changed = true }
  }
  return changed ? { ...field, picklist_values: values } : null
}

export type Recipe = (typeof RECIPES)[number]

/**
 * Each industry module's own activities, in its own words, and example questions for a new form. They sit above the
 * general ones when an account starts a form or a workflow; who moves the work on is a role, shown under the
 * account's own name for it (Admin → Users → Roles & access).
 */
export const INDUSTRY_RECIPES: Record<string, { label: string; recipes: Recipe[]; examples: string[] }> = {
  'bfsi-field-collection': {
    label: 'Microfinance and banking',
    examples: ['Amount collected', 'Was the customer met', 'Promise to pay date', 'Reason for not paying'],
    recipes: [
      { id: 'bfsi_collection', label: 'Collection visit', hint: 'Planned, visited, collected; or promise to pay, not met, dispute', activity: { steps: [step('Planned', ''), step('Visited', 'Mark visited', { by: ['field_officer'] }), step('Collected', 'Record collection', { by: ['field_officer'], asks: [] })], endings: [ending('Promise to pay', 'Record promise to pay', { by: ['field_officer'] }), ending('Not met', 'Mark not met', { by: ['field_officer'] }), ending('Dispute', 'Raise dispute', { by: ['field_officer', 'branch_manager'] })] } },
      { id: 'bfsi_waiver', label: 'Waiver or concession request', hint: 'Draft, approved by the branch, applied', activity: { steps: [step('Draft', ''), step('Approved', 'Submit for approval', { approval: { roles: ['branch_manager'], sla_hours: 24 } }), step('Applied', 'Apply waiver', { by: ['branch_manager', 'head_office'] })], endings: [ending('Withdrawn', 'Withdraw', { by: ['field_officer', 'branch_manager'] })] } },
      { id: 'bfsi_kyc', label: 'Customer verification', hint: 'Requested, documents collected, verified by the branch', activity: { steps: [step('Requested', ''), step('Documents collected', 'Mark documents collected', { by: ['field_officer'] }), step('Verified', 'Submit for verification', { approval: { roles: ['branch_manager'], sla_hours: 48 } })], endings: [ending('Rejected', 'Reject', { by: ['branch_manager'] })] } },
    ],
  },
  'fmcg-distribution': {
    label: 'FMCG and distribution',
    examples: ['Shelf stock level', 'Competitor price seen', 'Order quantity', 'Display in place'],
    recipes: [
      { id: 'fmcg_visit', label: 'Outlet visit', hint: 'Planned, checked in, order taken, visit closed', activity: { steps: [step('Planned', ''), step('Checked in', 'Check in', { by: ['field_officer'] }), step('Order taken', 'Record order', { by: ['field_officer'] }), step('Closed', 'Close visit', { by: ['field_officer'] })], endings: [ending('Outlet closed', 'Outlet was closed', { by: ['field_officer'] }), ending('Missed', 'Mark missed', { by: ['field_officer', 'branch_manager'] })] } },
      { id: 'fmcg_order', label: 'Sales order', hint: 'Draft, confirmed (manager approves big ones), dispatched, delivered', activity: { steps: [step('Draft', ''), step('Confirmed', 'Confirm order', { approval: { roles: ['branch_manager'], sla_hours: 24 } }), step('Dispatched', 'Dispatch', { by: ['branch_manager', 'head_office'] }), step('Delivered', 'Mark delivered', { by: ['field_officer', 'branch_manager'] })], endings: [ending('Cancelled', 'Cancel order', { by: ['branch_manager'] })] } },
      { id: 'fmcg_merch', label: 'Merchandising audit', hint: 'Planned, audited, reviewed', activity: { steps: [step('Planned', ''), step('Audited', 'Submit audit', { by: ['field_officer'] }), step('Reviewed', 'Review', { by: ['branch_manager'] })], endings: [] } },
    ],
  },
  'field-service': {
    label: 'Field service and maintenance',
    examples: ['Fault found', 'Parts used', 'Reading before and after', 'Customer sign-off'],
    recipes: [
      { id: 'service_breakdown', label: 'Breakdown call', hint: 'New, assigned, in progress, resolved, closed with sign-off', activity: { steps: [step('New', ''), step('Assigned', 'Assign technician', { by: ['branch_manager', 'org_admin'] }), step('In progress', 'Start work', { by: ['field_officer'] }), step('Resolved', 'Mark resolved', { by: ['field_officer'] }), step('Closed', 'Close after sign-off', { by: ['branch_manager'] })], endings: [ending('Cancelled', 'Cancel', { by: ['branch_manager', 'org_admin'] })] } },
      { id: 'service_pm', label: 'Preventive maintenance', hint: 'Scheduled, started, completed', activity: { steps: [step('Scheduled', ''), step('Started', 'Start', { by: ['field_officer'] }), step('Completed', 'Complete', { by: ['field_officer'] })], endings: [ending('Rescheduled', 'Reschedule', { by: ['field_officer', 'branch_manager'] })] } },
      { id: 'service_parts', label: 'Parts request', hint: 'Requested, approved by the service manager, fitted', activity: { steps: [step('Requested', ''), step('Approved', 'Request approval', { approval: { roles: ['branch_manager'], sla_hours: 24 } }), step('Fitted', 'Mark fitted', { by: ['field_officer'] })], endings: [ending('Withdrawn', 'Withdraw', { by: ['field_officer'] })] } },
    ],
  },
  'pharma-field-force': {
    label: 'Pharma and medical devices',
    examples: ['Products detailed', 'Doctor’s feedback', 'Samples given', 'Next call date'],
    recipes: [
      { id: 'pharma_call', label: 'Doctor or chemist call', hint: 'Planned, call made, notes added', activity: { steps: [step('Planned', ''), step('Call made', 'Record the call', { by: ['field_officer'] }), step('Notes added', 'Add notes', { by: ['field_officer'] })], endings: [ending('Not available', 'Doctor not available', { by: ['field_officer'] })] } },
      { id: 'pharma_sample', label: 'Sample request', hint: 'Requested, approved by the manager, handed over, receipt confirmed', activity: { steps: [step('Requested', ''), step('Approved', 'Submit for approval', { approval: { roles: ['branch_manager'], sla_hours: 48 } }), step('Handed over', 'Record handover', { by: ['field_officer'] }), step('Receipt confirmed', 'Confirm receipt', { by: ['field_officer'] })], endings: [ending('Rejected', 'Reject', { by: ['branch_manager'] })] } },
    ],
  },
  'security-services': {
    label: 'Security and facility services',
    examples: ['What was seen', 'Action taken', 'People involved', 'Client informed'],
    recipes: [
      { id: 'security_incident', label: 'Incident', hint: 'Reported, acknowledged, investigated, resolved, closed after review', activity: { steps: [step('Reported', ''), step('Acknowledged', 'Acknowledge', { by: ['branch_manager', 'field_officer'] }), step('Under investigation', 'Start investigation', { by: ['field_officer', 'branch_manager'] }), step('Resolved', 'Mark resolved', { by: ['field_officer', 'branch_manager'] }), step('Closed', 'Close after review', { approval: { roles: ['head_office'], sla_hours: 48 } })], endings: [ending('False alarm', 'Mark false alarm', { by: ['branch_manager'] })] } },
      { id: 'security_patrol', label: 'Patrol round', hint: 'Scheduled, started, completed', activity: { steps: [step('Scheduled', ''), step('Started', 'Start round', { by: ['field_officer'] }), step('Completed', 'Complete round', { by: ['field_officer'] })], endings: [ending('Missed', 'Mark missed', { by: ['branch_manager'] })] } },
    ],
  },
  'last-mile-delivery': {
    label: 'Delivery and logistics',
    examples: ['Parcel handed to', 'Cash collected', 'Reason it failed', 'Proof of delivery'],
    recipes: [
      { id: 'delivery_drop', label: 'Delivery', hint: 'Created, out for delivery, delivered; or failed attempt, returned', activity: { steps: [step('Created', ''), step('Out for delivery', 'Start delivery', { by: ['field_officer'] }), step('Delivered', 'Mark delivered', { by: ['field_officer'] })], endings: [ending('Failed attempt', 'Mark failed', { by: ['field_officer'] }), ending('Returned to hub', 'Return to hub', { by: ['field_officer', 'branch_manager'] })] } },
      { id: 'delivery_return', label: 'Return to hub', hint: 'Requested, approved by the hub manager, returned', activity: { steps: [step('Requested', ''), step('Approved', 'Request return', { approval: { roles: ['branch_manager'], sla_hours: 24 } }), step('Returned', 'Confirm return', { by: ['field_officer', 'branch_manager'] })], endings: [ending('Cancelled', 'Cancel', { by: ['branch_manager'] })] } },
    ],
  },
  'inspection-audit': {
    label: 'Inspection and audit',
    examples: ['Checklist item passed', 'What was found', 'Fix needed by', 'Photo of the issue'],
    recipes: [
      { id: 'audit_inspection', label: 'Inspection', hint: 'Draft, reviewed by a manager, closed', activity: { steps: [step('Draft', ''), step('Under review', 'Submit for review', { by: ['field_officer'] }), step('Closed', 'Close', { approval: { roles: ['branch_manager'], sla_hours: 48 } })], endings: [ending('Re-inspect', 'Ask for re-inspection', { by: ['branch_manager'] })] } },
      { id: 'audit_capa', label: 'Corrective action', hint: 'Opened, fix done, verified by a manager', activity: { steps: [step('Opened', ''), step('Fix done', 'Mark fix done', { by: ['field_officer'] }), step('Verified', 'Verify fix', { by: ['branch_manager'] })], endings: [ending('Not fixed', 'Fix rejected', { by: ['branch_manager'] })] } },
    ],
  },
}

export const GENERAL_EXAMPLES = ['Shelf stock level', 'Condition found', 'Quantity', 'Notes']

/** The recipes to offer an account: its industry's first, then the general ones. Any id is found by `findRecipe`. */
export function recipesFor(industry: string | null | undefined) {
  const own = industry ? INDUSTRY_RECIPES[industry] : undefined
  return { industry: own ? { label: own.label, recipes: own.recipes } : null, general: RECIPES, examples: own?.examples ?? GENERAL_EXAMPLES }
}
export const findRecipe = (id: string): Recipe | undefined => [...RECIPES, ...Object.values(INDUSTRY_RECIPES).flatMap((i) => i.recipes)].find((r) => r.id === id)
