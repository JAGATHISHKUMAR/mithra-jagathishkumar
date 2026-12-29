/**
 * Automation engine (Product Bible Ch.12): trigger → condition → actions, stateless, beside the workflow engine.
 *
 * - Record writes, missed approval deadlines, the daily schedule and record buttons raise events. Events go on
 *   one queue that is worked off after the change that raised them has committed, so an automation never sees
 *   a change that was later rolled back, and the person saving never waits on a failing automation.
 * - Each automation runs as the system, under its own name ("automation:<object>.<name>"), so history shows
 *   which automation changed what.
 * - Safety rails (§12.3): a chain of automation-caused changes stops after AUTOMATION_MAX_DEPTH steps; an
 *   automation does not start itself again on the same record in one chain unless it allows it; each
 *   automation and each organisation has a daily budget; any automation can be switched off at once; failed
 *   and over-budget runs keep their original event and can be replayed after a fix.
 * - Every run is stored (auto_run): trigger, condition result, each step's outcome, duration and chain.
 */
import {
  AUTOMATION_ACTIONS,
  automationsOf,
  componentKey,
  notificationsOf,
  workflowOf,
  type ActionValue,
  type AutomationAction,
  type AutomationDef,
  type Snapshot,
} from '../../shared/metadata.ts'
import { isBlank, type RecordData } from '../../shared/records.ts'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { meter } from './billing.ts'
import { actorStore, currentActor, inTransaction, newId, nowIso, platformDb, setTxHooks, SYSTEM_ACTOR, tenantId, tx, type Actor } from './db.ts'
import { createRecord, pendingApprovalId, readVisible, todayIst, writeUpdate } from './data.ts'
import { AUTOMATION_MAX_DEPTH, latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { openStepDues, runTransition } from './workflow.ts'
import { sendTemplate } from './notifications.ts'
import { endpointOf, queueWebhook } from './webhooks.ts'

/** Runs whose actions ran, per automation per day, and per organisation per day (Bible §12.3 governors). */
export const AUTOMATION_DAILY_BUDGET = 500
export const TENANT_DAILY_BUDGET = 5000
/** A scheduled automation acts on at most this many records a day. */
export const SCHEDULE_BATCH = 500

type ChainLink = { automation: string; record_id: string }

export type AutomationEvent = {
  id: string
  kind: 'created' | 'updated' | 'deleted' | 'sla_breached' | 'schedule' | 'manual' | 'arrived' | 'left'
  tenant: string
  object: string
  record_id: string
  before: RecordData | null
  after: RecordData | null
  at: string
  /** Who caused it: a user id, or automation:<key> for changes made by an automation. */
  by: string
  chain: ChainLink[]
  /** Events meant for one automation only (deadline, schedule, button). */
  only?: string
  meta?: Record<string, unknown>
}

type Status = 'succeeded' | 'failed' | 'skipped' | 'halted' | 'deferred'
type StepOutcome = { type: AutomationAction['type']; label: string; status: 'done' | 'failed' | 'undone' | 'not_run'; detail?: string; error?: string }

export type RunRow = {
  run_id: string
  automation: string
  label: string
  snapshot_seq: number
  trigger: string
  object: string
  record_id: string | null
  event: string
  chain: string
  depth: number
  status: Status
  condition_result: number | null
  steps: string
  error: string | null
  started_by: string
  started_at: string
  duration_ms: number
  replay_of: string | null
  replayed_by_run: string | null
}

// ---------- The queue ----------

const queue: AutomationEvent[] = []
let draining = false
let txMark: number | null = null
/** The chain of the automation run whose actions are executing now; events they raise inherit it. */
let currentChain: ChainLink[] = []

// Events raised inside a transaction wait for it: dropped if it rolls back, worked off when it commits.
setTxHooks({
  begin: () => { txMark = queue.length },
  rollback: () => {
    if (txMark !== null) queue.length = Math.min(queue.length, txMark)
    txMark = null
  },
  commit: () => {
    txMark = null
    if (!draining) drain()
  },
})

/** Others that want every record change (connector write-back); called in the change's transaction. */
const recordListeners: ((e: AutomationEvent) => void)[] = []
export const onRecordEvent = (f: (e: AutomationEvent) => void) => void recordListeners.push(f)

/** Raise an event. Data writes call this after their own transaction; nothing here ever throws to the caller. */
export function emit(e: Omit<AutomationEvent, 'id' | 'tenant' | 'at' | 'by' | 'chain'> & { by?: string }): string {
  const id = newId('evt')
  if ((e.kind === 'created' || e.kind === 'updated') && recordListeners.length) {
    const full: AutomationEvent = { ...e, id, tenant: tenantId(), at: nowIso(), by: e.by ?? currentActor().id, chain: currentChain }
    for (const f of recordListeners) {
      try {
        f(full)
      } catch (err) {
        console.error('record listener failed', err)
      }
    }
  }
  try {
    if (!e.only && !automationsOf(latestSnapshot().snap, e.object).length) return id
    queue.push({ ...e, id, tenant: tenantId(), at: nowIso(), by: e.by ?? currentActor().id, chain: currentChain })
    if (!draining && !inTransaction()) drain()
  } catch (err) {
    console.error('automation emit failed', err)
  }
  return id
}

function drain() {
  draining = true
  try {
    while (queue.length) {
      const e = queue.shift()!
      try {
        actorStore.run({ ...SYSTEM_ACTOR, tenant_id: e.tenant }, () => handle(e))
      } catch (err) {
        console.error('automation event failed', err)
      }
    }
  } finally {
    draining = false
  }
}

function handle(e: AutomationEvent) {
  const { snap } = latestSnapshot()
  for (const a of automationsOf(snap, e.object)) if (matches(a, e, snap)) runAutomation(a, e, snap)
}

function matches(a: AutomationDef, e: AutomationEvent, snap: Snapshot): boolean {
  const key = componentKey(a)
  if (e.only) return e.only === key
  const t = a.trigger
  if (t.kind === 'record_created') return e.kind === 'created'
  if (t.kind === 'record_updated') return e.kind === 'updated'
  if (t.kind === 'record_deleted') return e.kind === 'deleted'
  if (t.kind === 'state_entered') {
    const sf = workflowOf(snap, a.object)?.state_field
    if (!sf || !e.after || (e.kind !== 'created' && e.kind !== 'updated')) return false
    const to = e.after[sf]
    return (e.kind === 'created' || (e.before?.[sf] ?? null) !== (to ?? null)) && typeof to === 'string' && t.states.includes(to)
  }
  return false
}

// ---------- One run ----------

const isDisabled = (key: string) =>
  !!(platformDb().prepare('SELECT disabled FROM auto_switch WHERE tenant_id = ? AND automation = ?').get(tenantId(), key) as { disabled: number } | undefined)?.disabled

const automationActor = (a: AutomationDef): Actor => ({ ...SYSTEM_ACTOR, id: `automation:${componentKey(a)}`, name: `Automation: ${a.label}`, tenant_id: tenantId() })

function ranToday(key: string | null): number {
  const since = `${todayIst()}T00:00:00+05:30`
  const from = new Date(since).toISOString()
  const sql = `SELECT COUNT(*) AS n FROM auto_run WHERE tenant_id = ? AND started_at >= ? AND status IN ('succeeded', 'failed')${key ? ' AND automation = ?' : ''}`
  return (platformDb().prepare(sql).get(...(key ? [tenantId(), from, key] : [tenantId(), from])) as { n: number }).n
}

function welRecord(e: AutomationEvent): Record<string, unknown> {
  return { ...(e.after ?? e.before ?? {}), id: e.record_id }
}

function conditionHolds(a: AutomationDef, e: AutomationEvent): boolean {
  if (!a.condition) return true
  const c = compileWel(a.condition)
  if (!c.ok) throw new PlatformError(422, c.error.code, `The condition is not valid: ${c.error.message}`)
  return evaluateWel(c, { record: welRecord(e), prior: e.before, today: todayIst() }) === true
}

function resolveValues(values: Record<string, ActionValue>, e: AutomationEvent): RecordData {
  const out: RecordData = {}
  for (const [field, v] of Object.entries(values)) {
    if ('value' in v) out[field] = v.value
    else {
      const c = compileWel(v.wel)
      if (!c.ok) throw new PlatformError(422, c.error.code, `The value for ${field} is not valid: ${c.error.message}`)
      out[field] = evaluateWel(c, { record: welRecord(e), prior: e.before, today: todayIst() }) as RecordData[string]
    }
  }
  return out
}

const describeValues = (snap: Snapshot, object: string, v: RecordData) =>
  Object.entries(v).map(([k, x]) => `${snap.fields[object]?.find((f) => f.api_name === k)?.label ?? k} = ${x === null ? 'blank' : String(x)}`).join(', ')

/** Do one action as the automation. Throws on failure. Returns what it did, for the run log. */
function execute(a: AutomationDef, step: AutomationAction, e: AutomationEvent, snap: Snapshot): string {
  switch (step.type) {
    case 'update_record': {
      if (pendingApprovalId(e.record_id)) throw new PlatformError(409, 'RECORD_LOCKED', 'The record is waiting for approval, so it cannot be changed now.')
      const values = resolveValues(step.values, e)
      const r = readVisible(a.object, e.record_id)
      writeUpdate(a.object, e.record_id, values, r.system_version)
      return `Set ${describeValues(snap, a.object, values)}`
    }
    case 'create_record': {
      const values = resolveValues(step.values, e)
      const r = createRecord(step.object, values)
      return `Created ${snap.objects[step.object]?.label ?? step.object} ${r.id}`
    }
    case 'run_transition': {
      const t = workflowOf(snap, a.object)?.transitions.find((x) => x.api_name === step.transition)
      runTransition(a.object, e.record_id, step.transition, { comment: `Automation: ${a.label}` })
      return `Ran "${t?.label ?? step.transition}"`
    }
    case 'add_note': {
      const r = readVisible(a.object, e.record_id)
      // {person} names who arrived or left, for location triggers.
      const text = step.text.replace(/\{([a-z0-9_]+)\}/g, (_m, f: string) =>
        f === 'person' && !(f in r.data) && typeof e.meta?.person === 'string' ? e.meta.person : isBlank(r.data[f]) ? '—' : String(r.data[f]))
      platformDb()
        .prepare('INSERT INTO rec_history (tenant_id, object, record_id, version, action, changes, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(tenantId(), a.object, e.record_id, r.system_version, 'note', JSON.stringify({ _note: { text, automation: a.label } }), currentActor().id, nowIso())
      return `Note: ${text}`
    }
    case 'webhook': {
      const data = e.kind === 'deleted' ? (e.before ?? {}) : (e.after ?? readVisible(a.object, e.record_id).data)
      const pick = (src: RecordData | null) => Object.fromEntries(step.fields.map((f) => [f, src?.[f] ?? null]))
      const event = { created: 'record.created', updated: 'record.updated', deleted: 'record.deleted', sla_breached: 'approval.sla_breached', schedule: 'schedule', manual: 'button', arrived: 'place.arrived', left: 'place.left' }[e.kind]
      const id = queueWebhook(step.endpoint, event, { automation: componentKey(a), object: a.object, record: { id: e.record_id, ...pick(data) }, ...(e.kind === 'updated' && e.before ? { previous: pick(e.before) } : {}) }, `automation:${componentKey(a)}`)
      return `Queued for "${endpointOf(step.endpoint)?.label ?? step.endpoint}" (${id})`
    }
    case 'notify': {
      const n = notificationsOf(snap, a.object).find((x) => x.api_name === step.notification)
      if (!n) throw new PlatformError(409, 'NOTIFICATION_GONE', `The notification "${step.notification}" is no longer published.`)
      // After a delete the record is in the recycle bin: the message is filled from what it was.
      const r = e.kind === 'deleted' ? { id: e.record_id, data: e.before ?? {}, created_by: '' } : readVisible(a.object, e.record_id)
      const out = sendTemplate(snap, n, r)
      const extra = [out.repeats ? `${out.repeats} already had it in the last 10 minutes` : '', out.limited ? `${out.limited} over their hourly limit` : '', out.queued ? `${out.queued} by e-mail, SMS, WhatsApp or push` : ''].filter(Boolean).join('; ')
      const cust = out.customer ? (out.customer.queued ? `; queued for the customer` : `; not sent to the customer: ${out.customer.skipped}`) : ''
      if (!out.recipients && out.customer) return `"${n.label}"${cust.replace(/^; q/, ' q').replace(/^; n/, ' n')}`
      return out.recipients ? `Sent "${n.label}" to ${out.sent} of ${out.recipients} ${out.recipients === 1 ? 'person' : 'people'}${extra ? ` (${extra})` : ''}${cust}` : `"${n.label}" reached nobody: no one signed in matches its recipients`
    }
  }
}

const message = (err: unknown) => (err instanceof Error ? err.message : String(err))

/** Run one automation for one event, store the run, and return its id. */
function runAutomation(a: AutomationDef, e: AutomationEvent, snap: Snapshot, replayOf: string | null = null): string {
  const key = componentKey(a)
  const started = Date.now()
  const runId = newId('run')
  const chain = [...e.chain, { automation: key, record_id: e.record_id }]
  const steps: StepOutcome[] = a.actions.map((s) => ({ type: s.type, label: AUTOMATION_ACTIONS[s.type], status: 'not_run' }))
  let status: Status = 'succeeded'
  let condition: boolean | null = null
  let error: string | null = null

  const save = () => {
    platformDb()
      .prepare(
        `INSERT INTO auto_run (run_id, tenant_id, automation, label, snapshot_seq, trigger, object, record_id, event, chain, depth, status, condition_result, steps, error, started_by, started_at, duration_ms, replay_of)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(runId, tenantId(), key, a.label, snap.seq, a.trigger.kind, a.object, e.record_id, JSON.stringify(e), JSON.stringify(chain), chain.length, status, condition === null ? null : condition ? 1 : 0, JSON.stringify(steps), error, e.by, new Date(started).toISOString(), Date.now() - started, replayOf)
    if (replayOf) platformDb().prepare('UPDATE auto_run SET replayed_by_run = ? WHERE tenant_id = ? AND run_id = ?').run(runId, tenantId(), replayOf)
    return runId
  }

  if (isDisabled(key) && !replayOf) {
    status = 'skipped'
    error = 'Switched off.'
    return save()
  }
  if (!a.recursive_allowed && e.chain.some((l) => l.automation === key && l.record_id === e.record_id)) {
    status = 'skipped'
    error = 'Already ran on this record in this chain of changes (re-entrancy guard).'
    return save()
  }
  if (chain.length > AUTOMATION_MAX_DEPTH) {
    status = 'halted'
    error = `Stopped: this chain of automations is ${chain.length} steps deep; the limit is ${AUTOMATION_MAX_DEPTH}. Look for automations that keep starting each other.`
    return save()
  }
  try {
    condition = conditionHolds(a, e)
  } catch (err) {
    status = 'failed'
    error = message(err)
    return save()
  }
  if (!condition) {
    status = 'skipped'
    return save()
  }
  if (ranToday(key) >= AUTOMATION_DAILY_BUDGET || ranToday(null) >= TENANT_DAILY_BUDGET) {
    status = 'deferred'
    error = `Today's budget is used up (${AUTOMATION_DAILY_BUDGET} runs per automation, ${TENANT_DAILY_BUDGET} per organisation). Replay it tomorrow from the run log.`
    return save()
  }

  const prevChain = currentChain
  currentChain = chain
  try {
    actorStore.run(automationActor(a), () => {
      if (a.on_error === 'stop') {
        try {
          tx(() => a.actions.forEach((s, i) => {
            try {
              steps[i].detail = execute(a, s, e, snap)
              steps[i].status = 'done'
            } catch (err) {
              steps[i].status = 'failed'
              steps[i].error = message(err)
              throw err
            }
          }))
        } catch (err) {
          // Fail-all: the transaction undid the steps that had run.
          for (const s of steps) if (s.status === 'done') s.status = 'undone'
          status = 'failed'
          error = message(err)
        }
      } else {
        a.actions.forEach((s, i) => {
          try {
            steps[i].detail = tx(() => execute(a, s, e, snap))
            steps[i].status = 'done'
          } catch (err) {
            steps[i].status = 'failed'
            steps[i].error = message(err)
            status = 'failed'
            error ??= message(err)
          }
        })
      }
    })
  } finally {
    currentChain = prevChain
  }
  try {
    meter(tenantId(), 'automation.run')
  } catch (err) {
    console.error('automation metering failed', err)
  }
  return save()
}

// ---------- Deadlines and the daily schedule ----------

const nowIstHhmm = (now: Date) => new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(11, 16)

/** Mark an event as handled; false when it already was (so each fires once). */
const markOnce = (key: string, mark: string) =>
  platformDb().prepare('INSERT OR IGNORE INTO auto_mark (tenant_id, automation, mark, at) VALUES (?, ?, ?, ?)').run(tenantId(), key, mark, nowIso()).changes > 0

/** Raise due schedule and deadline events for the current organisation. Called every half minute by the server. */
export function sweepAutomations(now = new Date()) {
  const { snap } = latestSnapshot()
  const d = platformDb()
  for (const a of Object.values(snap.automations ?? {}).flat()) {
    const key = componentKey(a)
    if (isDisabled(key)) continue
    if (a.trigger.kind === 'schedule' && nowIstHhmm(now) >= a.trigger.at && markOnce(key, `day:${todayIst()}`)) {
      const c = a.condition ? compileWel(a.condition) : null
      const rows = (d.prepare('SELECT id, data FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL ORDER BY id').all(tenantId(), a.object) as { id: string; data: string }[])
        .map((r) => ({ id: r.id, data: JSON.parse(r.data) as RecordData }))
        .filter((r) => !c || (c.ok && evaluateWel(c, { record: { ...r.data, id: r.id }, today: todayIst() }) === true))
        .slice(0, SCHEDULE_BATCH)
      for (const r of rows) emit({ kind: 'schedule', object: a.object, record_id: r.id, before: r.data, after: r.data, only: key, by: 'system' })
    }
    if (a.trigger.kind === 'approval_sla_breached') {
      const pending = d.prepare("SELECT approval_id, record_id, status, steps, step_index, mode, submitted_at, step_started_at FROM wf_approval WHERE tenant_id = ? AND object = ? AND status = 'pending'").all(tenantId(), a.object) as (Parameters<typeof openStepDues>[0] & { record_id: string })[]
      for (const p of pending) {
        // Each open step on its own deadline: one after another, or all at once for parallel sign-offs.
        for (const s of openStepDues(p)) {
          const due = Date.parse(s.due_at)
          if (now.getTime() <= due || !markOnce(key, `apr:${p.approval_id}:${s.index}`)) continue
          const r = d.prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), p.record_id) as { data: string } | undefined
          if (!r) continue
          const data = JSON.parse(r.data) as RecordData
          emit({ kind: 'sla_breached', object: a.object, record_id: p.record_id, before: data, after: data, only: key, by: 'system', meta: { approval_id: p.approval_id, step: s.label, due_at: s.due_at } })
        }
      }
    }
  }
}

// ---------- Buttons on a record ----------

/** The automation buttons the signed-in user may press on this record. */
export function recordButtons(object: string, id: string) {
  readVisible(object, id)
  const { snap } = latestSnapshot()
  const role = currentActor().role
  return automationsOf(snap, object)
    .filter((a) => a.trigger.kind === 'manual' && (!a.trigger.roles?.length || (a.trigger.roles as string[]).includes(role)))
    .map((a) => ({ automation: componentKey(a), api_name: a.api_name, label: a.trigger.kind === 'manual' ? a.trigger.button_label : a.label, description: a.description ?? null, off: isDisabled(componentKey(a)) }))
}

/** Press a button: runs at once, and returns the run. */
export function pressButton(object: string, id: string, apiName: string) {
  const r = readVisible(object, id)
  const { snap } = latestSnapshot()
  const a = automationsOf(snap, object).find((x) => x.api_name === apiName && x.trigger.kind === 'manual')
  if (!a || a.trigger.kind !== 'manual') throw new PlatformError(404, 'AUTOMATION_NOT_FOUND', 'There is no such button on this record.')
  if (a.trigger.roles?.length && !(a.trigger.roles as string[]).includes(currentActor().role)) throw new PlatformError(403, 'FORBIDDEN', `${a.trigger.button_label} is not available to you.`)
  const key = componentKey(a)
  if (isDisabled(key)) throw new PlatformError(409, 'AUTOMATION_OFF', `${a.trigger.button_label} is switched off.`, { remediation: 'Ask your org admin to switch it on.' })
  const eventId = emit({ kind: 'manual', object, record_id: id, before: r.data, after: r.data, only: key })
  return runByEvent(eventId)
}

function runByEvent(eventId: string) {
  const row = platformDb().prepare("SELECT * FROM auto_run WHERE tenant_id = ? AND json_extract(event, '$.id') = ? ORDER BY started_at LIMIT 1").get(tenantId(), eventId) as RunRow | undefined
  if (!row) throw new PlatformError(500, 'AUTOMATION_DID_NOT_RUN', 'The automation did not run.')
  return describeRun(row)
}

// ---------- Admin: list, switch, runs, replay ----------

function userNames(ids: string[]): Record<string, string> {
  const want = [...new Set(ids.filter((x) => x && !x.startsWith('automation:') && x !== 'system'))]
  const out: Record<string, string> = { system: 'System (schedule or deadline)' }
  if (want.length)
    for (const r of platformDb().prepare(`SELECT user_id, display_name FROM app_user WHERE user_id IN (${want.map(() => '?').join(',')})`).all(...want) as { user_id: string; display_name: string }[])
      out[r.user_id] = r.display_name
  return out
}

export function describeRun(r: RunRow, names: Record<string, string> = userNames([r.started_by])) {
  const event = JSON.parse(r.event) as AutomationEvent
  const { snap } = latestSnapshot()
  return {
    id: r.run_id,
    automation: r.automation,
    label: r.label,
    snapshot_seq: r.snapshot_seq,
    trigger: r.trigger,
    event_kind: event.kind,
    event_meta: event.meta ?? null,
    object: r.object,
    object_label: snap.objects[r.object]?.label ?? r.object,
    record_id: r.record_id,
    chain: JSON.parse(r.chain) as ChainLink[],
    depth: r.depth,
    status: r.status,
    condition_result: r.condition_result === null ? null : r.condition_result === 1,
    steps: JSON.parse(r.steps) as StepOutcome[],
    error: r.error,
    started_by: { id: r.started_by, name: r.started_by.startsWith('automation:') ? `Automation ${r.started_by.slice(11)}` : (names[r.started_by] ?? r.started_by) },
    started_at: r.started_at,
    duration_ms: r.duration_ms,
    replay_of: r.replay_of,
    replayed_by_run: r.replayed_by_run,
    replayable: ['failed', 'deferred', 'halted'].includes(r.status) && !r.replayed_by_run,
  }
}

/** Every published automation with its switch, today's runs and its budget. */
export function listAutomations() {
  const { snap } = latestSnapshot()
  const d = platformDb()
  const from = new Date(`${todayIst()}T00:00:00+05:30`).toISOString()
  const counts = d.prepare('SELECT automation, status, COUNT(*) AS n, MAX(started_at) AS last FROM auto_run WHERE tenant_id = ? AND started_at >= ? GROUP BY automation, status').all(tenantId(), from) as { automation: string; status: Status; n: number; last: string }[]
  const open = d.prepare("SELECT automation, COUNT(*) AS n FROM auto_run WHERE tenant_id = ? AND status IN ('failed', 'deferred', 'halted') AND replayed_by_run IS NULL GROUP BY automation").all(tenantId()) as { automation: string; n: number }[]
  const lastRun = d.prepare('SELECT automation, MAX(started_at) AS at FROM auto_run WHERE tenant_id = ? GROUP BY automation').all(tenantId()) as { automation: string; at: string }[]
  const switches = d.prepare('SELECT s.*, u.display_name FROM auto_switch s LEFT JOIN app_user u ON u.user_id = s.changed_by WHERE s.tenant_id = ?').all(tenantId()) as { automation: string; disabled: number; reason: string | null; changed_by: string; changed_at: string; display_name: string | null }[]
  const tenantUsed = ranToday(null)
  return {
    budget: { per_automation: AUTOMATION_DAILY_BUDGET, per_organisation: TENANT_DAILY_BUDGET, organisation_used_today: tenantUsed, max_depth: AUTOMATION_MAX_DEPTH },
    automations: Object.values(snap.automations ?? {}).flat().map((a) => {
      const key = componentKey(a)
      const today = Object.fromEntries(counts.filter((c) => c.automation === key).map((c) => [c.status, c.n])) as Partial<Record<Status, number>>
      const used = (today.succeeded ?? 0) + (today.failed ?? 0)
      const sw = switches.find((s) => s.automation === key)
      return {
        key,
        definition: a,
        object_label: snap.objects[a.object]?.label ?? a.object,
        on: !sw?.disabled,
        switched: sw ? { by: sw.display_name ?? sw.changed_by, at: sw.changed_at, reason: sw.reason } : null,
        today,
        budget_used: used,
        budget_ratio: used / AUTOMATION_DAILY_BUDGET,
        needs_attention: open.find((o) => o.automation === key)?.n ?? 0,
        last_run_at: lastRun.find((l) => l.automation === key)?.at ?? null,
      }
    }),
  }
}

export function switchAutomation(key: string, on: boolean, reason: string | null) {
  const { snap } = latestSnapshot()
  const a = Object.values(snap.automations ?? {}).flat().find((x) => componentKey(x) === key)
  if (!a) throw new PlatformError(404, 'AUTOMATION_NOT_FOUND', `No published automation ${key}.`)
  if (!on && !reason?.trim()) throw new PlatformError(422, 'REASON_REQUIRED', 'Say why you are switching it off.', { issues: [{ code: 'REASON_REQUIRED', message: 'Say why.', path: 'reason' }] })
  platformDb()
    .prepare('INSERT INTO auto_switch (tenant_id, automation, disabled, reason, changed_by, changed_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (tenant_id, automation) DO UPDATE SET disabled = excluded.disabled, reason = excluded.reason, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
    .run(tenantId(), key, on ? 0 : 1, reason?.trim() || null, currentActor().id, nowIso())
  recordAudit(on ? 'automation.switched_on' : 'automation.switched_off', { automation: key, label: a.label, reason: reason?.trim() || null })
  return listAutomations().automations.find((x) => x.key === key)
}

export function listRuns(q: { automation?: string; status?: string; record_id?: string; limit?: string }) {
  const args: (string | number)[] = [tenantId()]
  let sql = 'SELECT * FROM auto_run WHERE tenant_id = ?'
  if (q.automation) { sql += ' AND automation = ?'; args.push(q.automation) }
  if (q.record_id) { sql += ' AND record_id = ?'; args.push(q.record_id) }
  if (q.status === 'attention') sql += " AND status IN ('failed', 'deferred', 'halted') AND replayed_by_run IS NULL"
  else if (q.status === 'acted') sql += " AND status IN ('succeeded', 'failed')"
  else if (q.status) { sql += ' AND status = ?'; args.push(q.status) }
  sql += ' ORDER BY started_at DESC, run_id DESC LIMIT ?'
  args.push(Math.min(Math.max(Number(q.limit ?? 100) || 100, 1), 500))
  const rows = platformDb().prepare(sql).all(...args) as RunRow[]
  const names = userNames(rows.map((r) => r.started_by))
  return { runs: rows.map((r) => describeRun(r, names)) }
}

export function getRun(id: string) {
  const r = platformDb().prepare('SELECT * FROM auto_run WHERE tenant_id = ? AND run_id = ?').get(tenantId(), id) as RunRow | undefined
  if (!r) throw new PlatformError(404, 'RUN_NOT_FOUND', 'No such automation run.')
  return describeRun(r)
}

/**
 * Run a failed, over-budget or halted run again, with its original event, against the automation as it is
 * published now (after the fix). The chain starts afresh.
 */
export function replayRun(id: string) {
  const r = platformDb().prepare('SELECT * FROM auto_run WHERE tenant_id = ? AND run_id = ?').get(tenantId(), id) as RunRow | undefined
  if (!r) throw new PlatformError(404, 'RUN_NOT_FOUND', 'No such automation run.')
  if (!['failed', 'deferred', 'halted'].includes(r.status)) throw new PlatformError(409, 'NOT_REPLAYABLE', 'Only failed, over-budget or halted runs can be replayed.')
  if (r.replayed_by_run) throw new PlatformError(409, 'ALREADY_REPLAYED', 'This run was already replayed.', { remediation: `See run ${r.replayed_by_run}.` })
  const { snap } = latestSnapshot()
  const a = Object.values(snap.automations ?? {}).flat().find((x) => componentKey(x) === r.automation)
  if (!a) throw new PlatformError(409, 'AUTOMATION_GONE', 'This automation is no longer published.')
  if (isDisabled(r.automation)) throw new PlatformError(409, 'AUTOMATION_OFF', `${a.label} is switched off.`, { remediation: 'Switch it on first.' })
  const event = { ...(JSON.parse(r.event) as AutomationEvent), chain: [] }
  recordAudit('automation.replayed', { automation: r.automation, run: id })
  const runId = actorStore.run({ ...SYSTEM_ACTOR, tenant_id: tenantId() }, () => {
    const prev = draining
    draining = true // events the replay raises are worked off right after it
    try {
      return runAutomation(a, event, snap, id)
    } finally {
      draining = prev
      if (!draining) drain()
    }
  })
  return getRun(runId)
}
