/**
 * What can no longer change on a record, so an approval or a finished job means something:
 *   finished (a closed stage of its workflow):   everything that was filled in;
 *   approved:                                    everything that was filled in when it was approved;
 *   past a step that checked a value:            that value (an order confirmed because it was under the limit
 *                                                cannot be raised above it afterwards).
 * Empty fields can still be filled (a note, a late photo), and the work can still be given to someone else. Going back
 * to the first stage (revise, reopen) opens it again. Org admins, automations and connected systems are not held.
 */
import { fieldsOf, workflowOf, type Snapshot, type WorkflowDef, type WorkflowTransition } from '../../shared/metadata.ts'
import { isBlank, type RecordData } from '../../shared/records.ts'
import { compileWel } from '../../shared/wel.ts'
import { currentActor, platformDb, tenantId } from './db.ts'

export type Settled = { fields: Set<string>; state: string }
const OPEN: Settled = { fields: new Set(), state: '' }

/** Where each step can lead: its target, or its waiting state and what is decided there. */
const leadsTo = (t: WorkflowTransition) => (t.approval ? [t.approval.pending_state, t.to, t.approval.reject_state] : [t.to])

function reachable(wf: WorkflowDef, from: string[]): Set<string> {
  const seen = new Set(from)
  const queue = [...from]
  while (queue.length) {
    const s = queue.pop()!
    for (const t of wf.transitions) if (t.from.includes(s)) for (const n of leadsTo(t)) if (!seen.has(n)) { seen.add(n); queue.push(n) }
  }
  return seen
}

/** Per workflow and state: the fields that the steps already passed looked at. */
const passedCache = new WeakMap<WorkflowDef, Map<string, string[]>>()
function checkedBefore(wf: WorkflowDef, state: string): string[] {
  let by = passedCache.get(wf)
  if (!by) passedCache.set(wf, (by = new Map()))
  let out = by.get(state)
  if (!out) {
    const ahead = reachable(wf, [state])
    const refs = new Set<string>()
    for (const t of wf.transitions) {
      const rules = [t.guard, ...(t.approval?.steps ?? []).map((s) => s.when)].filter((x): x is string => !!x)
      // Passed: the state comes after this step, and the step cannot come again.
      if (!rules.length || t.from.some((s) => ahead.has(s)) || !reachable(wf, [t.to]).has(state)) continue
      for (const src of rules) {
        const c = compileWel(src)
        if (c.ok) for (const r of c.refs) refs.add(r)
      }
    }
    by.set(state, (out = [...refs]))
  }
  return out
}

/** The request that was approved last, unless the record has gone back to where it was asked from. */
function approved(wf: WorkflowDef, id: string, state: string): boolean {
  const a = platformDb().prepare("SELECT transition FROM wf_approval WHERE tenant_id = ? AND record_id = ? AND status = 'approved' ORDER BY decided_at DESC LIMIT 1").get(tenantId(), id) as { transition: string } | undefined
  const t = a && wf.transitions.find((x) => x.api_name === a.transition)
  if (!t) return false
  const ahead = reachable(wf, [state])
  return !t.from.some((s) => ahead.has(s))
}

/** Money taken from a customer: an amount and how it was paid. */
export const isCashRecord = (data: RecordData) => Number(data.mw__amount) > 0 && !isBlank(data.mw__mode)
/** What says how much was taken, how, from whom, when and by whom. */
export const CASH_FIELDS = ['mw__amount', 'mw__mode', 'mw__outcome', 'mw__borrower', 'mw__visit_date', 'mw__officer']

/** What can no longer change: the workflow's rules, and for a field officer a saved cash record (a manager corrects it). */
export function settledFields(snap: Snapshot, object: string, r: { id: string; data: RecordData }): Settled {
  const held = settledByWorkflow(snap, object, r)
  if (currentActor().role !== 'field_officer' || !isCashRecord(r.data)) return held
  return { fields: new Set([...held.fields, ...CASH_FIELDS]), state: held.state || 'a cash record' }
}

function settledByWorkflow(snap: Snapshot, object: string, r: { id: string; data: RecordData }): Settled {
  const a = currentActor()
  if (a.role === 'system' || a.role === 'org_admin' || a.role === 'super_admin' || a.id.startsWith('key:')) return OPEN
  const wf = workflowOf(snap, object)
  if (!wf || isBlank(r.data[wf.state_field])) return OPEN
  const value = String(r.data[wf.state_field])
  const st = wf.states.find((s) => s.value === value)
  if (!st) return OPEN
  const filled = (k: string) => !isBlank(r.data[k]) && r.data[k] !== false
  const assignee = snap.objects[object]?.work?.assignee_field
  const fields = st.category === 'closed' || approved(wf, r.id, value)
    ? fieldsOf(snap, object).map((f) => f.api_name).filter((k) => k !== assignee && k !== wf.state_field && filled(k))
    : checkedBefore(wf, value)
  return { fields: new Set(fields), state: st.label.toLowerCase() }
}

/** The changed fields that only a manager may change, when a field officer made the change. */
export function managersOnlyChanged(snap: Snapshot, object: string, changes: Record<string, unknown>) {
  if (currentActor().role !== 'field_officer') return []
  return fieldsOf(snap, object).filter((f) => f.managers_only && f.api_name in changes)
}
