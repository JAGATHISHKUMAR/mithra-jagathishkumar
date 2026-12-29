/** Plan: what publishing a changeset would change, with errors that block it and warnings to acknowledge. */
import { ComponentDef, componentKey, namespaceOf, TYPE_ORDER, WIDENINGS, type AutomationDef, type ComponentType, type FieldDef, type ObjectDef, type PlatformIssue } from '../../../shared/metadata.ts'
import { isBlank } from '../../../shared/records.ts'
import { compileWel, evaluateWel } from '../../../shared/wel.ts'
import { nowIso, platformDb, tenantId } from '../db.ts'
import { canonical, loadComponents, ref, sha256 } from './core.ts'
import { changesetItems, getChangeset, objectRecords } from './changesets.ts'
import { AUTOMATION_MAX_DEPTH, validateGraph } from './checks.ts'

// ---------- Plan ----------

export type DiffEntry = {
  type: ComponentType
  key: string
  label: string
  op: 'create' | 'update' | 'delete' | 'unchanged'
  cascade?: boolean
  from_version: number | null
  changes?: { path: string; before: unknown; after: unknown }[]
}
export type PlanWarning = PlatformIssue & { id: string }
export type Backfill = { object: string; field: string; value: unknown; count: number }
export type Plan = {
  changeset_id: string
  status: 'valid' | 'valid_with_warnings' | 'invalid' | 'empty'
  diff: DiffEntry[]
  errors: PlatformIssue[]
  warnings: PlanWarning[]
  backfills: Backfill[]
  plan_hash: string
  computed_at: string
}

export type Op = { type: ComponentType; key: string; op: 'upsert' | 'delete'; def: ComponentDef | null; base: number | null; cascade?: boolean }

export const labelOf = (d: ComponentDef | null | undefined, key: string) => (d ? d.label : key)

export function topLevelChanges(before: ComponentDef, after: ComponentDef) {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)])
  const out: { path: string; before: unknown; after: unknown }[] = []
  for (const k of keys) {
    const b = (before as Record<string, unknown>)[k]
    const a = (after as Record<string, unknown>)[k]
    if (canonical(b ?? null) !== canonical(a ?? null)) out.push({ path: k, before: b ?? null, after: a ?? null })
  }
  return out
}

export function computePlan(changesetId: string): Plan {
  const cs = getChangeset(changesetId)
  const items = changesetItems(changesetId)
  const comps = loadComponents()
  const errors: PlatformIssue[] = []
  const warnings: PlanWarning[] = []
  const backfills: Backfill[] = []
  const warn = (w: PlatformIssue) => {
    const id = `W-${sha256(`${w.code}|${w.component}|${w.path ?? ''}`).slice(0, 8)}`
    if (!warnings.some((x) => x.id === id)) warnings.push({ ...w, id })
  }

  const ops: Op[] = items.map((i) => ({ type: i.component_type, key: i.key, op: i.op, def: i.definition ? ComponentDef.parse(JSON.parse(i.definition)) : null, base: i.base_version }))
  const staged = new Set(ops.map((o) => ref(o.type, o.key)))

  // Deleting an object deletes everything it contains (fields, forms, list views, rules).
  for (const o of [...ops])
    if (o.op === 'delete' && o.type === 'object')
      for (const c of comps.values())
        if (c.status === 'published' && c.parent === o.key && !staged.has(ref(c.component_type, c.key))) {
          ops.push({ type: c.component_type, key: c.key, op: 'delete', def: null, base: c.current_version, cascade: true })
          staged.add(ref(c.component_type, c.key))
        }

  // Concurrency, naming and tombstones.
  for (const o of ops) {
    const cur = comps.get(ref(o.type, o.key))
    const component = o.key
    if ((cur?.current_version ?? null) !== o.base && !o.cascade)
      errors.push({ code: 'STALE_BASE', component, message: `${labelOf(cur?.def, o.key)} was changed by someone else after you started (version ${o.base ?? 'new'} → ${cur?.current_version}).`, remediation: 'Remove this change and make it again on the latest version.' })
    if (o.op === 'upsert' && cur?.status === 'deleted' && cs.source !== 'rollback')
      errors.push({ code: 'API_NAME_RESERVED', component, message: `The name ${o.key} belonged to a deleted ${o.type}; names are never reused.`, remediation: 'Choose another name, or roll back the changeset that deleted it to restore it with its data.' })
    if (o.op === 'upsert' && o.def && !cur && namespaceOf(o.def.api_name) === 'mw' && (cs.source === 'studio' || cs.source === 'builder'))
      errors.push({ code: 'NAMESPACE_RESERVED', component, message: 'The mw__ namespace is for components shipped by MITHRA templates.', remediation: 'Use the c__ prefix for your own components.' })
  }

  // The final state: published ⊕ staged changes.
  const final = new Map<string, ComponentDef>()
  for (const c of comps.values()) if (c.status === 'published') final.set(ref(c.component_type, c.key), c.def)
  for (const o of ops) {
    if (o.op === 'delete') final.delete(ref(o.type, o.key))
    else if (o.def) final.set(ref(o.type, o.key), o.def)
  }
  validateGraph(final, errors, warn)

  // Data-aware checks (Bible §7.15, §8.11): what happens to records already stored.
  const recordsCache = new Map<string, Record<string, unknown>[]>()
  const recs = (object: string) => recordsCache.get(object) ?? recordsCache.set(object, objectRecords(object)).get(object)!
  for (const o of ops) {
    const cur = comps.get(ref(o.type, o.key))
    const before = cur?.status === 'published' ? cur.def : null
    if (o.op === 'delete' && o.type === 'object' && before) {
      const n = recs(o.key).length
      if (n) warn({ code: 'OBJECT_HAS_RECORDS', component: o.key, message: `${n} ${(before as ObjectDef).plural_label.toLowerCase()} will be hidden. Their data is kept and comes back if you roll this change back.` })
    }
    if (o.type !== 'field' || !before) continue
    const bf = before as FieldDef
    const values = recs(bf.object).map((r) => r[bf.api_name])
    const filled = values.filter((v) => !isBlank(v))
    if (o.op === 'delete') {
      if (filled.length) warn({ code: 'FIELD_HAS_DATA', component: o.key, message: `${filled.length} record${filled.length === 1 ? ' has' : 's have'} a value in ${bf.label}. It will be hidden, not erased; rolling back restores it.` })
      continue
    }
    const af = o.def as FieldDef
    if (af.datatype !== bf.datatype && filled.length && !(WIDENINGS[bf.datatype] ?? []).includes(af.datatype))
      errors.push({ code: 'DATATYPE_CHANGE_BLOCKED', component: o.key, path: 'datatype', message: `${bf.label} holds data in ${filled.length} records, and ${bf.datatype} → ${af.datatype} could lose it.`, remediation: 'Create a new field with the new type, copy the values across, then delete this one.' })
    if ((bf.datatype === 'picklist' || bf.datatype === 'multi_picklist') && af.picklist_values) {
      const kept = new Set(af.picklist_values.map((p) => p.value))
      const removed = (bf.picklist_values ?? []).map((p) => p.value).filter((v) => !kept.has(v))
      const inUse = removed.filter((v) => filled.some((x) => x === v || (Array.isArray(x) && x.includes(v))))
      if (inUse.length) warn({ code: 'PICKLIST_VALUE_IN_USE', component: o.key, message: `Records still use ${inUse.map((v) => `"${v}"`).join(', ')}. They keep the value, but it can no longer be chosen.` })
    }
    if (af.required && !bf.required && af.datatype !== 'checkbox') {
      const blanks = values.length - filled.length
      if (blanks) {
        if (af.default === undefined)
          errors.push({ code: 'REQUIRED_NEEDS_DEFAULT', component: o.key, path: 'required', message: `${blanks} existing records have no ${af.label}.`, remediation: 'Give the field a default value to fill them in, or keep it optional.' })
        else {
          backfills.push({ object: af.object, field: af.api_name, value: af.default, count: blanks })
          warn({ code: 'BACKFILL_DEFAULT', component: o.key, message: `${blanks} existing records will be set to the default "${String(af.default)}".` })
        }
      }
    }
    if (af.unique && !bf.unique) {
      const seen = new Set<string>()
      const dup = filled.find((v) => { const k = canonical(v); if (seen.has(k)) return true; seen.add(k); return false })
      if (dup !== undefined) errors.push({ code: 'UNIQUE_HAS_DUPLICATES', component: o.key, path: 'unique', message: `Existing records share the value "${String(dup)}".`, remediation: 'Fix the duplicate records first.' })
    }
  }
  for (const o of ops)
    if (o.type === 'workflow' && o.op === 'upsert' && o.def?.type === 'workflow') {
      const w = o.def
      const known = new Set(w.states.map((s) => s.value))
      const outside = recs(w.object).filter((r) => !isBlank(r[w.state_field]) && !known.has(String(r[w.state_field]))).length
      const blank = recs(w.object).filter((r) => isBlank(r[w.state_field])).length
      if (outside) warn({ code: 'RECORDS_OUTSIDE_WORKFLOW', component: o.key, message: `${outside} record${outside === 1 ? ' is' : 's are'} in a state ${w.label} does not list. No transition will be offered for them until an admin sets their state.` })
      if (blank) warn({ code: 'RECORDS_WITHOUT_STATE', component: o.key, message: `${blank} record${blank === 1 ? ' has' : 's have'} no state yet and will be treated as "${w.initial_state}".` })
    }
  for (const o of ops)
    if (o.type === 'workflow' && comps.get(ref(o.type, o.key))?.status === 'published') {
      const object = o.key.split('.')[0]
      const waiting = (platformDb().prepare("SELECT COUNT(*) AS n FROM wf_approval WHERE tenant_id = ? AND object = ? AND status = 'pending'").get(tenantId(), object) as { n: number }).n
      if (waiting)
        warn({ code: 'APPROVALS_IN_FLIGHT', component: o.key, message: o.op === 'delete'
          ? `${waiting} approval request${waiting === 1 ? ' is' : 's are'} waiting. They will be withdrawn and their records left in the state they are in.`
          : `${waiting} approval request${waiting === 1 ? ' is' : 's are'} waiting. They keep the approval steps they started with; new requests use the new ones.` })
    }
  // Automations (Bible §12.3): a dry run against the records stored now, and the chains one can start.
  const autos = [...final.values()].filter((x): x is AutomationDef => x.type === 'automation')
  const stagedAutos = new Set(ops.filter((o) => o.type === 'automation' && o.op === 'upsert').map((o) => o.key))
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  for (const a of autos) {
    const key = componentKey(a)
    if (!stagedAutos.has(key)) continue
    const rows = recs(a.object)
    const plural = ((final.get(ref('object', a.object)) as ObjectDef | undefined)?.plural_label ?? a.object).toLowerCase()
    if (rows.length) {
      const c = a.condition ? compileWel(a.condition) : null
      if (!c || c.ok) {
        const n = c ? rows.filter((r) => { try { return evaluateWel(c, { record: r, prior: r, today }) === true } catch { return false } }).length : rows.length
        warn({
          code: 'AUTOMATION_DRY_RUN',
          component: key,
          message: a.trigger.kind === 'schedule'
            ? `Dry run: at ${a.trigger.at} each day it would act on ${Math.min(n, 500)} of the ${rows.length} ${plural} as they are now.`
            : `Dry run on the ${rows.length} ${plural} stored now: the condition holds for ${n}. It acts only when its trigger happens.`,
        })
      }
    }
  }
  /** Which triggers a step of this automation can set off. */
  const sets = (a: AutomationDef) => a.actions.flatMap((x) =>
    x.type === 'create_record' ? [{ object: x.object, kinds: ['record_created'] }]
      : x.type === 'update_record' ? [{ object: a.object, kinds: ['record_updated'] }]
      : x.type === 'run_transition' ? [{ object: a.object, kinds: ['record_updated', 'state_entered'] }]
      : [])
  for (const a of autos)
    for (const s of sets(a))
      for (const b of autos)
        if (b.object === s.object && s.kinds.includes(b.trigger.kind) && (stagedAutos.has(componentKey(a)) || stagedAutos.has(componentKey(b))))
          warn({
            code: 'AUTOMATION_CHAIN',
            component: componentKey(a),
            path: componentKey(b),
            message: a === b
              ? (a.recursive_allowed ? `${a.label} changes the records it watches and may start itself again; chains stop after ${AUTOMATION_MAX_DEPTH} steps.` : `${a.label} changes the records it watches. It will not start itself again on the same record in one chain.`)
              : `${a.label} can start ${b.label}. A chain of automations stops after ${AUTOMATION_MAX_DEPTH} steps.`,
          })

  for (const o of ops)
    if (o.type === 'object' && o.op === 'upsert') {
      const before = comps.get(ref('object', o.key))
      if (before?.status === 'published' && (before.def as ObjectDef).key_prefix !== (o.def as ObjectDef).key_prefix && recs(o.key).length)
        errors.push({ code: 'KEY_PREFIX_LOCKED', component: o.key, path: 'key_prefix', message: 'Record IDs already use the current prefix, so it cannot change.', remediation: 'Keep the existing prefix.' })
    }

  // The diff.
  const diff: DiffEntry[] = ops.map((o) => {
    const cur = comps.get(ref(o.type, o.key))
    const published = cur?.status === 'published' ? cur.def : null
    if (o.op === 'delete') return { type: o.type, key: o.key, label: labelOf(published, o.key), op: 'delete', cascade: o.cascade, from_version: cur?.current_version ?? null }
    if (!published) return { type: o.type, key: o.key, label: labelOf(o.def, o.key), op: 'create', from_version: cur?.current_version ?? null }
    const changes = topLevelChanges(published, o.def!)
    return { type: o.type, key: o.key, label: labelOf(o.def, o.key), op: changes.length ? 'update' : 'unchanged', changes, from_version: cur?.current_version ?? null }
  })
  // Dependency order: parents first for creates/updates, children first for deletes.
  const rank = (d: DiffEntry) => (d.op === 'delete' ? 100 - TYPE_ORDER.indexOf(d.type) : TYPE_ORDER.indexOf(d.type))
  diff.sort((a, b) => rank(a) - rank(b) || a.key.localeCompare(b.key))

  const effective = diff.filter((d) => d.op !== 'unchanged')
  const status: Plan['status'] = errors.length ? 'invalid' : !effective.length ? 'empty' : warnings.length ? 'valid_with_warnings' : 'valid'
  const plan_hash = `sha256:${sha256(canonical({ diff, warnings: warnings.map((w) => w.id), backfills, items: items.map((i) => [i.key, i.op, i.definition]), base: ops.map((o) => [o.key, comps.get(ref(o.type, o.key))?.current_version ?? null]) }))}`
  return { changeset_id: changesetId, status, diff, errors, warnings, backfills, plan_hash, computed_at: nowIso() }
}
