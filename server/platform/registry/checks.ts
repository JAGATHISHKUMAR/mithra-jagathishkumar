/** The checks a plan runs on every component: references, formulas, workflows, automations, reports, forms. */
import { ComponentDef, componentKey, DATATYPES, fillCompatible, isCalculated, fieldAtPath, SCORABLE_DATATYPES, SYSTEM_FIELDS, TEAM_OBJECT, type AppDef, type AutomationDef, type FieldDef, type FormDef, type ListViewDef, type NotificationDef, type Channel, type ObjectDef, type ReportDef, type PlatformIssue, type ValidationRuleDef, type WorkflowDef } from '../../../shared/metadata.ts'
import { compileWel, rowCalls } from '../../../shared/wel.ts'
import { platformDb, tenantId } from '../db.ts'
import { LIMITS } from './core.ts'

/** Graph and referential validation of the whole final state (Bible §7.8 classes 2–5). */
export function validateGraph(final: Map<string, ComponentDef>, errors: PlatformIssue[], warn: (w: PlatformIssue) => void) {
  const objects = new Map<string, ObjectDef>()
  const fields = new Map<string, FieldDef[]>()
  for (const d of final.values()) {
    if (d.type === 'object') objects.set(d.api_name, d)
    if (d.type === 'field') (fields.get(d.object) ?? fields.set(d.object, []).get(d.object)!).push(d)
  }
  const fieldNames = (o: string) => new Set([...(fields.get(o) ?? []).map((f) => f.api_name), ...SYSTEM_FIELDS])
  const err = (component: string, code: string, message: string, remediation?: string, path?: string) => errors.push({ component, code, message, remediation, path })

  if (objects.size > LIMITS.objects) err('', 'LIMIT_OBJECTS', `A workspace can have at most ${LIMITS.objects} objects.`)
  const prefixes = new Map<string, string>()
  for (const o of objects.values()) {
    const other = prefixes.get(o.key_prefix)
    if (other) err(o.api_name, 'DUPLICATE_KEY_PREFIX', `${o.label} and ${objects.get(other)?.label} both use the record prefix ${o.key_prefix}.`, 'Give each object its own three-letter prefix.', 'key_prefix')
    prefixes.set(o.key_prefix, o.api_name)
    const fs = fields.get(o.api_name) ?? []
    const nf = fs.find((f) => f.api_name === o.name_field)
    if (!nf) err(o.api_name, 'NAME_FIELD_MISSING', `${o.label} names its records by ${o.name_field}, which is not one of its fields.`, 'Add that field or choose another name field.', 'name_field')
    else if (!['text', 'phone', 'email', 'picklist'].includes(nf.datatype)) err(o.api_name, 'NAME_FIELD_TYPE', `The name field of ${o.label} must be text.`, undefined, 'name_field')
    if (o.behaviors.location_aware && !fs.some((f) => f.datatype === 'geo_point'))
      err(o.api_name, 'LOCATION_FIELD_REQUIRED', `${o.label} is location-aware but has no location field.`, 'Add a "Location (map point)" field.', 'behaviors.location_aware')
    if (o.work) {
      const w = o.work
      const f = (name: string) => fs.find((x) => x.api_name === name)
      const a = f(w.assignee_field)
      if (!a || a.datatype !== 'lookup' || a.lookup_object !== TEAM_OBJECT)
        err(o.api_name, 'WORK_ASSIGNEE', `${o.label}: the assignee must be a lookup to ${TEAM_OBJECT}.`, 'Add a "Lookup" field to the field team and name it as the assignee.', 'work.assignee_field')
      const due = f(w.due_field)
      if (!due || !['date', 'datetime'].includes(due.datatype)) err(o.api_name, 'WORK_DUE', `${o.label}: the due field must be a date or date and time.`, undefined, 'work.due_field')
      if (w.due_time_field && f(w.due_time_field)?.datatype !== 'text') err(o.api_name, 'WORK_DUE_TIME', `${o.label}: the due time must be a text field (HH:mm).`, undefined, 'work.due_time_field')
      for (const path of w.location_fields) {
        const [first, second] = path.split('.')
        const head = f(first)
        const target = second && head?.datatype === 'lookup' && head.lookup_object ? (fields.get(head.lookup_object) ?? []).find((x) => x.api_name === second) : head
        if (!target || target.datatype !== 'geo_point')
          err(o.api_name, 'WORK_LOCATION', `${o.label}: ${path} is not a location field${second ? ' of the looked-up record' : ''}.`, 'Name a "Location (map point)" field, or a lookup and its record’s location.', 'work.location_fields')
      }
      for (const s of w.subject_fields ?? []) if (!f(s)) err(o.api_name, 'WORK_SUBJECT', `${o.label}: ${s} is not one of its fields.`, undefined, 'work.subject_fields')
      if (w.done_when) {
        const c = compileWel(w.done_when, fieldNames(o.api_name))
        if (!c.ok) err(o.api_name, 'WORK_DONE_WHEN', `${o.label}: "done when" is not valid: ${c.error.message}`, undefined, 'work.done_when')
      }
    }
    if (fs.length > LIMITS.fieldsPerObject) err(o.api_name, 'LIMIT_FIELDS', `${o.label} has more than ${LIMITS.fieldsPerObject} fields.`)
    if (fs.filter((f) => f.hot || f.datatype === 'lookup' || f.unique).length > LIMITS.hotPerObject)
      err(o.api_name, 'LIMIT_HOT_FIELDS', `${o.label} has more than ${LIMITS.hotPerObject} indexed fields.`, 'Turn "indexed" off for fields you do not filter or sort on.')
  }

  for (const d of final.values()) {
    const key = componentKey(d)
    if (d.type === 'field') {
      if (!objects.has(d.object)) err(key, 'PARENT_MISSING', `${d.label} belongs to ${d.object}, which does not exist.`)
      if (d.datatype === 'lookup') {
        if (!d.lookup_object) err(key, 'LOOKUP_TARGET_MISSING', `${d.label} is a lookup but does not say which object it links to.`, undefined, 'lookup_object')
        else if (!objects.has(d.lookup_object)) err(key, 'REFERENCED_COMPONENT', `${d.label} links to ${d.lookup_object}, which does not exist or is being deleted.`, 'Delete or change this lookup first.', 'lookup_object')
      } else if (d.lookup_object) err(key, 'LOOKUP_TARGET_UNEXPECTED', `Only lookup fields can link to another object.`, undefined, 'lookup_object')
      if (d.datatype === 'picklist' || d.datatype === 'multi_picklist') {
        const vals = d.picklist_values ?? []
        if (!vals.length) err(key, 'PICKLIST_EMPTY', `${d.label} needs at least one value to choose from.`, undefined, 'picklist_values')
        if (new Set(vals.map((v) => v.value)).size !== vals.length) err(key, 'PICKLIST_DUPLICATE', `${d.label} lists a value twice.`, undefined, 'picklist_values')
        if (d.default !== undefined && !vals.some((v) => v.value === d.default)) err(key, 'DEFAULT_NOT_IN_PICKLIST', `The default of ${d.label} is not one of its values.`, undefined, 'default')
      }
      if (d.datatype === 'geo_point' && d.unique) err(key, 'UNIQUE_NOT_SUPPORTED', 'Locations cannot be unique.', undefined, 'unique')
      if (d.datatype === 'formula') {
        if (!d.formula) err(key, 'FORMULA_MISSING', `${d.label} is calculated but has no formula.`, 'Write the formula, e.g. mw__amount * 0.18.', 'formula')
        else {
          // A formula sees the object's other fields, never another calculated field: no chains, no loops.
          const plain = new Set((fields.get(d.object) ?? []).filter((x) => !isCalculated(x)).map((x) => x.api_name))
          const calc = (fields.get(d.object) ?? []).filter((x) => isCalculated(x) && x.api_name !== d.api_name).map((x) => x.api_name)
          const c = compileWel(d.formula, new Set([...plain, ...calc]))
          if (!c.ok) err(key, c.error.code, `${c.error.message} (in the formula, at character ${c.error.position + 1})`, 'Fix the formula; see the WEL reference in the Studio.', 'formula')
          else if (c.refs.some((r) => calc.includes(r) || r === d.api_name)) err(key, 'FORMULA_USES_FORMULA', `The formula of ${d.label} uses another calculated field.`, 'Repeat that formula here instead.', 'formula')
        }
        if (!d.formula_type) err(key, 'FORMULA_TYPE_MISSING', `Say what ${d.label} produces: a number, text, yes/no or a date.`, undefined, 'formula_type')
        if (d.required) err(key, 'FORMULA_REQUIRED', `${d.label} is calculated, so it cannot be required.`, undefined, 'required')
        if (d.default !== undefined) err(key, 'FORMULA_DEFAULT', `${d.label} is calculated, so it has no default.`, undefined, 'default')
      } else if (d.formula || d.formula_type) err(key, 'FORMULA_NOT_CALCULATED', `Only calculated fields have a formula.`, undefined, 'formula')
      if (d.capture && d.datatype !== 'photo') err(key, 'CAPTURE_NOT_PHOTO', `Only photo fields have a capture policy.`, undefined, 'capture')
      if (d.capture?.min !== undefined && d.capture.max !== undefined && d.capture.min > d.capture.max) err(key, 'CAPTURE_RANGE', `${d.label} asks for at least ${d.capture.min} photos but allows at most ${d.capture.max}.`, undefined, 'capture')
      if ((d.datatype === 'photo' || d.datatype === 'signature' || isCalculated(d)) && d.unique) err(key, 'UNIQUE_NOT_SUPPORTED', `${DATATYPES[d.datatype].label} fields cannot be unique.`, undefined, 'unique')
      checkScoring(d, fields.get(d.object) ?? [], key, err)
      checkLineItems(d, key, err)
      checkFillFrom(d, fields.get(d.object) ?? [], fields, key, err)
      if (d.datatype === 'formula' && d.formula) {
        // Totals of line items name a real table and one of its number columns.
        for (const call of rowCalls(compileWel(d.formula))) {
          const t = (fields.get(d.object) ?? []).find((x) => x.api_name === call.field)
          if (!t || t.datatype !== 'line_items') { err(key, 'ROWS_NOT_TABLE', `${call.fn} needs a line-items field; ${call.field} is not one.`, undefined, 'formula'); continue }
          if (call.fn === 'SUM_OF') {
            const col = t.table?.columns.find((c) => c.key === call.column)
            if (!col) err(key, 'ROWS_UNKNOWN_COLUMN', `${t.label} has no column "${call.column}".`, `Use one of: ${(t.table?.columns ?? []).map((c) => c.key).join(', ')}.`, 'formula')
            else if (col.datatype !== 'number' && col.datatype !== 'currency') err(key, 'ROWS_COLUMN_NOT_NUMBER', `${col.label} of ${t.label} is not a number, so it cannot be added up.`, undefined, 'formula')
          }
        }
      }
      if ((d.datatype === 'photo' || d.datatype === 'signature') && d.default !== undefined) err(key, 'DEFAULT_NOT_SUPPORTED', `${d.label} cannot have a default.`, undefined, 'default')
    }
    if (d.type === 'form' || d.type === 'list_view' || d.type === 'validation_rule') {
      if (!objects.has(d.object)) {
        err(key, 'PARENT_MISSING', `${d.label} belongs to ${d.object}, which does not exist.`)
        continue
      }
      const names = fieldNames(d.object)
      const missing = (f: string, where: string) => err(key, 'REFERENCED_COMPONENT', `${d.label} uses the field ${f}, which does not exist or is being deleted.`, `Remove it from the ${where} first.`)
      if (d.type === 'form') checkForm(d, names, key, missing, err, warn)
      if (d.type === 'list_view') checkList(d, names, key, missing, err, fields.get(d.object) ?? [], [...final.values()].find((w): w is WorkflowDef => w.type === 'workflow' && w.object === d.object))
      if (d.type === 'validation_rule') checkRule(d, names, key, missing, err)
    }
    if (d.type === 'workflow') {
      if (!objects.has(d.object)) {
        err(key, 'PARENT_MISSING', `${d.label} belongs to ${d.object}, which does not exist.`)
        continue
      }
      checkWorkflow(d, fields.get(d.object) ?? [], fieldNames(d.object), key, err, (o) => fields.get(o) ?? [])
    }
    if (d.type === 'app') checkApp(d, objects, key, err)
    if (d.type === 'notification' || d.type === 'report') {
      if (!objects.has(d.object)) {
        err(key, 'PARENT_MISSING', `${d.label} belongs to ${d.object}, which does not exist.`)
        continue
      }
      if (d.type === 'notification') checkNotification(d, fields.get(d.object) ?? [], objects.get(d.object)!, key, err)
      else checkReport(d, fields.get(d.object) ?? [], fieldNames(d.object), key, err, (o) => fields.get(o) ?? [])
    }
  }
  const perObject = new Map<string, string>()
  for (const d of final.values())
    if (d.type === 'workflow') {
      const other = perObject.get(d.object)
      if (other) err(componentKey(d), 'ONE_WORKFLOW_PER_OBJECT', `${objects.get(d.object)?.label ?? d.object} already has the workflow ${other}.`, 'Change that workflow instead of adding a second one.')
      perObject.set(d.object, d.api_name)
    }
  const workflows = new Map<string, WorkflowDef>()
  for (const d of final.values()) if (d.type === 'workflow') workflows.set(d.object, d)
  const notifications = new Map<string, NotificationDef>()
  for (const d of final.values()) if (d.type === 'notification') notifications.set(componentKey(d), d)
  for (const d of final.values())
    if (d.type === 'automation') checkAutomation(d, { objects, fields, workflows, fieldNames, notifications }, err, warn)
}

export type GraphView = { objects: Map<string, ObjectDef>; fields: Map<string, FieldDef[]>; workflows: Map<string, WorkflowDef>; fieldNames: (o: string) => Set<string>; notifications: Map<string, NotificationDef> }

/** Checklist scoring and score fields (Bible §30.2). */
export function checkScoring(d: FieldDef, siblings: FieldDef[], key: string, err: ErrFn) {
  if (d.datatype === 'score') {
    if (!d.score) err(key, 'SCORE_OUTPUT_MISSING', `Say whether ${d.label} shows the score as a percentage or as pass / fail.`, undefined, 'score')
    if (!siblings.some((x) => x.scoring)) err(key, 'SCORE_NO_QUESTIONS', `${d.label} adds up scored questions, but no field of this object is scored yet.`, 'Turn on scoring for the checklist questions (yes/no, picklist or number fields).', 'score')
    if (d.required) err(key, 'FORMULA_REQUIRED', `${d.label} is calculated, so it cannot be required.`, undefined, 'required')
    if (d.default !== undefined) err(key, 'FORMULA_DEFAULT', `${d.label} is calculated, so it has no default.`, undefined, 'default')
    if (d.scoring) err(key, 'SCORING_TYPE', 'A score field cannot itself be scored.', undefined, 'scoring')
  } else if (d.score) err(key, 'SCORE_NOT_SCORE', 'Only score fields have a score setting.', undefined, 'score')
  const s = d.scoring
  if (!s || d.datatype === 'score') return
  if (!SCORABLE_DATATYPES.includes(d.datatype)) return err(key, 'SCORING_TYPE', `${DATATYPES[d.datatype].label} fields cannot be scored; use yes/no, a picklist or a number.`, undefined, 'scoring')
  if (d.datatype === 'picklist') {
    const values = new Set((d.picklist_values ?? []).map((p) => p.value))
    const bad = [...(s.pass ?? []), ...(s.na ?? [])].filter((v) => !values.has(v))
    if (bad.length) err(key, 'SCORING_UNKNOWN_VALUE', `${bad.map((v) => `"${v}"`).join(', ')} ${bad.length === 1 ? 'is' : 'are'} not values of ${d.label}.`, undefined, 'scoring')
    if (!s.pass?.length) err(key, 'SCORING_PASS_MISSING', `Say which answers of ${d.label} pass.`, undefined, 'scoring.pass')
    if ((s.pass ?? []).some((v) => s.na?.includes(v))) err(key, 'SCORING_PASS_AND_NA', `An answer of ${d.label} cannot both pass and be "not applicable".`, undefined, 'scoring.na')
  } else if (s.pass?.length || s.na?.length) err(key, 'SCORING_VALUES_UNEXPECTED', 'Only picklist questions list passing answers.', undefined, 'scoring.pass')
  if (d.datatype === 'number' || d.datatype === 'percent') {
    if (s.pass_min === undefined && s.pass_max === undefined) err(key, 'SCORING_BAND_MISSING', `Say the range in which an answer to ${d.label} passes.`, 'Give a lowest passing value, a highest, or both.', 'scoring.pass_min')
    if (s.pass_min !== undefined && s.pass_max !== undefined && s.pass_min > s.pass_max) err(key, 'SCORING_BAND_RANGE', `The passing range of ${d.label} starts above where it ends.`, undefined, 'scoring.pass_min')
  } else if (s.pass_min !== undefined || s.pass_max !== undefined) err(key, 'SCORING_BAND_UNEXPECTED', 'Only number questions have a passing range.', undefined, 'scoring.pass_min')
}

/** Line items (Kissflow-style child tables): real columns, sensible choices, row formulas over the row's own cells. */
export function checkLineItems(d: FieldDef, key: string, err: ErrFn) {
  if (d.datatype !== 'line_items') {
    if (d.table) err(key, 'TABLE_NOT_LINE_ITEMS', 'Only line-items fields have columns.', undefined, 'table')
    return
  }
  const t = d.table
  if (!t) return err(key, 'TABLE_COLUMNS_MISSING', `${d.label} needs at least one column.`, 'Add columns such as Item, Quantity and Rate.', 'table')
  const keys = t.columns.map((c) => c.key)
  if (new Set(keys).size !== keys.length) err(key, 'TABLE_COLUMN_DUPLICATE', `${d.label} has two columns with the same key.`, undefined, 'table.columns')
  t.columns.forEach((c, i) => {
    const p = `table.columns.${i}`
    if (c.datatype === 'picklist' && !c.options?.length) err(key, 'TABLE_OPTIONS_MISSING', `${c.label} needs its choices.`, undefined, `${p}.options`)
    if (c.datatype !== 'picklist' && c.options?.length) err(key, 'TABLE_OPTIONS_UNEXPECTED', `Only pick-one columns have choices; ${c.label} is not one.`, undefined, `${p}.options`)
    if (c.formula) {
      if (c.datatype !== 'number' && c.datatype !== 'currency') err(key, 'TABLE_FORMULA_TYPE', `${c.label} is worked out, so it must be a number or an amount.`, undefined, `${p}.formula`)
      if (c.required) err(key, 'FORMULA_REQUIRED', `${c.label} is worked out, so it cannot be required.`, undefined, `${p}.required`)
      const others = new Set(t.columns.filter((x) => !x.formula).map((x) => x.key))
      const cw = compileWel(c.formula, others)
      if (!cw.ok) err(key, cw.error.code, `${c.label}: ${cw.error.message}`, `Use the other columns of the row, e.g. ${[...others].slice(0, 2).join(' * ') || 'qty * rate'}.`, `${p}.formula`)
    }
  })
  if (t.columns.every((c) => c.formula)) err(key, 'TABLE_ALL_CALCULATED', `Every column of ${d.label} is worked out, so nothing can be typed.`, undefined, 'table.columns')
  if (d.unique) err(key, 'UNIQUE_NOT_SUPPORTED', 'Line items cannot be unique.', undefined, 'unique')
  if (d.default !== undefined) err(key, 'DEFAULT_NOT_SUPPORTED', `${d.label} cannot have a default.`, undefined, 'default')
  if (d.scoring) err(key, 'SCORING_TYPE', 'Line items cannot be scored.', undefined, 'scoring')
}

/** "Filled from the linked record": a lookup of this object, and a field of its record that fits this one. */
export function checkFillFrom(d: FieldDef, siblings: FieldDef[], fields: Map<string, FieldDef[]>, key: string, err: ErrFn) {
  const ff = d.fill_from
  if (!ff) return
  const lk = siblings.find((x) => x.api_name === ff.lookup)
  if (!lk || lk.datatype !== 'lookup' || !lk.lookup_object) return err(key, 'FILL_LOOKUP', `${d.label} is filled from ${ff.lookup}, which is not a lookup of this object.`, 'Choose one of its lookup fields.', 'fill_from.lookup')
  if (lk.api_name === d.api_name || lk.fill_from) return err(key, 'FILL_LOOKUP', `${d.label} cannot be filled through ${lk.label}.`, undefined, 'fill_from.lookup')
  const src = (fields.get(lk.lookup_object) ?? []).find((x) => x.api_name === ff.field)
  if (!src) return err(key, 'REFERENCED_COMPONENT', `${d.label} copies ${ff.field}, which the linked record does not have.`, undefined, 'fill_from.field')
  if (!fillCompatible(src, d)) err(key, 'FILL_TYPE', `${src.label} (${DATATYPES[src.datatype].label}) cannot be copied into ${d.label} (${DATATYPES[d.datatype].label}).`, src.datatype === 'picklist' && d.datatype === 'picklist' ? 'Give this field every value of the other picklist.' : 'Make both fields the same kind.', 'fill_from.field')
  if (d.default !== undefined) err(key, 'DEFAULT_NOT_SUPPORTED', `${d.label} is filled from the linked record, so it has no default.`, undefined, 'default')
}

export const placeholders = (text: string) => [...text.matchAll(/\{([a-z0-9_]+)\}/g)].map((m) => m[1])

/** A notification must reach someone and fill in only real fields (Bible §19.2). */
export function checkNotification(d: NotificationDef, fs: FieldDef[], o: ObjectDef, key: string, err: ErrFn) {
  const names = new Set([...fs.map((f) => f.api_name), 'id'])
  for (const [path, text] of [['title', d.title], ['body', d.body]] as const)
    for (const p of placeholders(text)) if (!names.has(p)) err(key, 'REFERENCED_COMPONENT', `The ${path} of ${d.label} uses {${p}}, which ${o.label} does not have.`, 'Use one of its fields, e.g. {' + (fs[0]?.api_name ?? 'c__name') + '}.', path)
  const r = d.recipients
  if (!r.roles?.length && !r.assignee && !r.creator && !r.contact) err(key, 'NOTIFY_NO_RECIPIENTS', `${d.label} is not sent to anyone.`, 'Choose a role, the assigned person, the person who created the record or the customer.', 'recipients')
  if (r.contact) {
    const to = fs.find((f) => f.api_name === r.contact!.field)
    const consent = fs.find((f) => f.api_name === r.contact!.consent_field)
    if (!to) err(key, 'REFERENCED_COMPONENT', `${d.label} goes to the customer at ${r.contact.field}, which ${o.label} does not have.`, undefined, 'recipients.contact.field')
    else if (to.datatype !== 'phone' && to.datatype !== 'email') err(key, 'CONTACT_FIELD_TYPE', `${to.label} is not a phone number or an e-mail address.`, 'Choose a phone or e-mail field.', 'recipients.contact.field')
    else {
      const fits: Channel[] = to.datatype === 'email' ? ['email'] : ['sms', 'whatsapp']
      if (!(d.channels ?? []).some((c) => fits.includes(c))) err(key, 'CONTACT_NO_CHANNEL', `Customers have no MITHRA inbox: ${d.label} must also go by ${to.datatype === 'email' ? 'e-mail' : 'SMS or WhatsApp'} to reach ${to.label}.`, undefined, 'channels')
    }
    if (!consent) err(key, 'REFERENCED_COMPONENT', `${d.label} checks consent in ${r.contact.consent_field}, which ${o.label} does not have.`, undefined, 'recipients.contact.consent_field')
    else if (consent.datatype !== 'checkbox') err(key, 'CONSENT_FIELD_TYPE', `${consent.label} is not a tick box, so it cannot record the customer's consent.`, 'Add a tick box such as "Agrees to messages".', 'recipients.contact.consent_field')
  }
  if (d.sms_template) {
    const allowed = new Set([...names, ...(r.contact ? ['stop_link'] : [])])
    for (const p of placeholders(d.sms_template.text)) if (!allowed.has(p)) err(key, 'REFERENCED_COMPONENT', `The registered SMS text of ${d.label} uses {${p}}, which ${o.label} does not have.`, undefined, 'sms_template.text')
    if (!(d.channels ?? []).includes('sms')) err(key, 'TEMPLATE_CHANNEL_OFF', `${d.label} has a registered SMS text but is not sent by SMS.`, 'Tick SMS, or remove the registered text.', 'sms_template')
    if (r.contact && !placeholders(d.sms_template.text).includes('stop_link')) err(key, 'SMS_TEMPLATE_STOP', `Customers must be able to stop messages: the registered SMS text of ${d.label} needs {stop_link}.`, 'Add {stop_link} to the text, and register the text with it.', 'sms_template.text')
  }
  if (d.whatsapp_template) {
    d.whatsapp_template.variables.forEach((v, i) => {
      for (const p of placeholders(v)) if (!names.has(p) && !(r.contact && p === 'stop_link')) err(key, 'REFERENCED_COMPONENT', `Value {{${i + 1}}} of the WhatsApp template of ${d.label} uses {${p}}, which ${o.label} does not have.`, undefined, `whatsapp_template.variables.${i}`)
    })
    if (!(d.channels ?? []).includes('whatsapp')) err(key, 'TEMPLATE_CHANNEL_OFF', `${d.label} has a WhatsApp template but is not sent by WhatsApp.`, 'Tick WhatsApp, or remove the template.', 'whatsapp_template')
  }
  if (r.assignee && !o.work && !fs.some((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT))
    err(key, 'NOTIFY_NO_ASSIGNEE', `${o.plural_label} are not assigned to anyone, so ${d.label} cannot go to "the assigned person".`, 'Add a lookup to the field team, or choose a role.', 'recipients.assignee')
}

/** A report must measure a number and group by something groupable (Bible §21.2). */
export function checkReport(d: ReportDef, fs: FieldDef[], names: Set<string>, key: string, err: ErrFn, fieldsOfObject: (o: string) => FieldDef[]) {
  checkReportSplit(d, fs, key, err)
  const f = (n: string) => fs.find((x) => x.api_name === n)
  const numeric = (x: FieldDef | undefined) => !!x && (['number', 'currency', 'percent'].includes(x.datatype) || (x.datatype === 'score' && x.score?.output !== 'result') || (x.datatype === 'formula' && (x.formula_type ?? 'number') === 'number'))
  checkReportAlso(d, fs, key, err, numeric)
  if (d.measure.agg === 'count') {
    if (d.measure.field) err(key, 'REPORT_MEASURE_FIELD', 'Counting records needs no field.', undefined, 'measure.field')
  } else if (!d.measure.field) err(key, 'REPORT_MEASURE_FIELD', `Say which number ${d.label} adds up.`, undefined, 'measure.field')
  else if (!f(d.measure.field)) err(key, 'REFERENCED_COMPONENT', `${d.label} measures ${d.measure.field}, which does not exist or is being deleted.`, undefined, 'measure.field')
  else if (!numeric(f(d.measure.field))) err(key, 'REPORT_MEASURE_TYPE', `${f(d.measure.field)!.label} is not a number, so it cannot be added up or averaged.`, 'Count records instead, or choose a number field.', 'measure.field')
  const isDate = (n: string) => n === 'created_at' || n === 'updated_at' || ['date', 'datetime'].includes(f(n)?.datatype ?? '') || (f(n)?.datatype === 'formula' && f(n)?.formula_type === 'date')
  if (d.group_by) {
    let g = d.group_by.field
    let gf = f(g)
    // A field of the linked record: "lookup.field", one step only.
    if (g.includes('.')) {
      const [via, target] = g.split('.')
      const vf = f(via)
      if (!vf || vf.datatype !== 'lookup' || !vf.lookup_object) {
        err(key, 'REPORT_GROUP_PATH', `${d.label} groups by ${g}, but ${via} is not a lookup of this object.`, 'Group by a field of a record this one links to.', 'group_by.field')
        return
      }
      gf = fieldsOfObject(vf.lookup_object).find((x) => x.api_name === target)
      if (!gf) {
        err(key, 'REFERENCED_COMPONENT', `${d.label} groups by ${target} of ${vf.label}, which does not exist or is being deleted.`, undefined, 'group_by.field')
        return
      }
      if (['date', 'datetime'].includes(gf.datatype) || d.group_by.bucket) err(key, 'REPORT_GROUP_TYPE', 'Dates of a linked record cannot be grouped by day, week or month.', 'Group by a choice, yes/no, lookup or text of the linked record.', 'group_by.field')
      g = target
      if (!['picklist', 'multi_picklist', 'checkbox', 'lookup', 'text', 'phone', 'email', 'score', 'formula'].includes(gf.datatype))
        err(key, 'REPORT_GROUP_TYPE', `${d.label} cannot group by ${gf.label} (${DATATYPES[gf.datatype].label.toLowerCase()}).`, 'Group by a picklist, yes/no, lookup or text field.', 'group_by.field')
      return checkReportRest(d, key, err, isDate, names, (n) => f(n)?.label ?? n)
    }
    if (!isDate(g) && !gf) err(key, 'REFERENCED_COMPONENT', `${d.label} groups by ${g}, which does not exist or is being deleted.`, undefined, 'group_by.field')
    else if (gf && !isDate(g) && !['picklist', 'multi_picklist', 'checkbox', 'lookup', 'text', 'phone', 'email', 'score', 'formula'].includes(gf.datatype))
      err(key, 'REPORT_GROUP_TYPE', `${d.label} cannot group by ${gf.label} (${DATATYPES[gf.datatype].label.toLowerCase()}).`, 'Group by a picklist, yes/no, lookup, text or date field.', 'group_by.field')
    if (d.group_by.bucket && !isDate(g)) err(key, 'REPORT_BUCKET', 'Only dates are grouped by day, week or month.', undefined, 'group_by.bucket')
  }
  checkReportRest(d, key, err, isDate, names, (n) => f(n)?.label ?? n)
}

export function checkReportRest(d: ReportDef, key: string, err: ErrFn, isDate: (n: string) => boolean, names: Set<string>, labelOf: (n: string) => string) {
  if (d.date_field && !isDate(d.date_field)) err(key, 'REPORT_DATE_FIELD', `The dashboard's date range can only apply to a date; ${labelOf(d.date_field)} is not one.`, undefined, 'date_field')
  if (d.chart === 'number' && d.group_by) err(key, 'REPORT_CHART', 'A single number cannot be grouped.', 'Show it as a bar chart or a table, or remove the grouping.', 'chart')
  if (d.chart !== 'number' && !d.group_by) err(key, 'REPORT_CHART', `${d.label} has no grouping, so it is one number.`, 'Show it as "One number", or group it.', 'chart')
  if (d.filter) checkWel(d.filter, names, key, 'filter', err)
}

/** A split report: a table, grouped, split by another choice, yes/no, lookup or text field of the object itself. */
export function checkReportSplit(d: ReportDef, fs: FieldDef[], key: string, err: ErrFn) {
  if (!d.split_by) return
  const sf = fs.find((x) => x.api_name === d.split_by!.field)
  if (!sf) return err(key, 'REFERENCED_COMPONENT', `${d.label} is split by ${d.split_by.field}, which does not exist or is being deleted.`, undefined, 'split_by.field')
  if (!['picklist', 'checkbox', 'lookup', 'text', 'score', 'formula'].includes(sf.datatype) || (sf.datatype === 'formula' && sf.formula_type === 'date'))
    err(key, 'REPORT_SPLIT_TYPE', `${d.label} cannot be split by ${sf.label} (${DATATYPES[sf.datatype].label.toLowerCase()}).`, 'Split by a picklist, yes/no, lookup or text field.', 'split_by.field')
  if (!d.group_by) err(key, 'REPORT_SPLIT_NO_GROUP', `${d.label} is split but not grouped.`, 'Choose the rows first (Group by), then the columns (Split by).', 'split_by.field')
  else if (d.group_by.field === d.split_by.field) err(key, 'REPORT_SPLIT_SAME', `${d.label} is grouped and split by the same field.`, 'Split by a different field.', 'split_by.field')
  if (d.chart !== 'table') err(key, 'REPORT_CHART', `A split report is a table: ${d.label} cannot be a ${d.chart === 'bar' ? 'bar chart' : 'single number'}.`, 'Show it as a table.', 'chart')
}

/** More measures: a grouped table, not split, each measure a real number field (or a count). */
export function checkReportAlso(d: ReportDef, fs: FieldDef[], key: string, err: ErrFn, numeric: (x: FieldDef | undefined) => boolean) {
  if (!d.also?.length) return
  if (d.split_by) err(key, 'REPORT_ALSO_SPLIT', `${d.label} is split into columns, so it shows one measure.`, 'Remove the split or the extra measures.', 'also')
  if (!d.group_by || d.chart !== 'table') err(key, 'REPORT_CHART', `${d.label} shows more than one measure, so it is a grouped table.`, 'Group it and show it as a table.', 'chart')
  d.also.forEach((m, i) => {
    const f = m.field ? fs.find((x) => x.api_name === m.field) : undefined
    if (m.agg === 'count') {
      if (m.field) err(key, 'REPORT_MEASURE_FIELD', 'Counting records needs no field.', undefined, `also.${i}.field`)
    } else if (!m.field) err(key, 'REPORT_MEASURE_FIELD', `Say which number measure ${i + 2} of ${d.label} uses.`, undefined, `also.${i}.field`)
    else if (!f) err(key, 'REFERENCED_COMPONENT', `${d.label} measures ${m.field}, which does not exist or is being deleted.`, undefined, `also.${i}.field`)
    else if (!numeric(f)) err(key, 'REPORT_MEASURE_TYPE', `${f.label} is not a number, so it cannot be added up or averaged.`, undefined, `also.${i}.field`)
  })
}

/** An automation must name real fields, states and actions, and never move a workflow state by itself (Bible §12.2). */
export function checkAutomation(d: AutomationDef, g: GraphView, err: ErrFn, warn: (w: PlatformIssue) => void) {
  const key = componentKey(d)
  const o = g.objects.get(d.object)
  if (!o) return err(key, 'PARENT_MISSING', `${d.label} belongs to ${d.object}, which does not exist.`)
  const names = g.fieldNames(d.object)
  const wf = g.workflows.get(d.object)
  const t = d.trigger
  if (t.kind === 'state_entered') {
    if (!wf) err(key, 'AUTOMATION_NEEDS_WORKFLOW', `${d.label} waits for a workflow state, but ${o.label} has no workflow.`, 'Choose another trigger.', 'trigger')
    else for (const st of t.states) if (!wf.states.some((x) => x.value === st)) err(key, 'UNKNOWN_STATE', `${d.label} waits for the state "${st}", which ${wf.label} does not have.`, undefined, 'trigger.states')
  }
  if (t.kind === 'approval_sla_breached' && !wf?.transitions.some((x) => x.approval?.steps.some((s) => s.sla_hours)))
    err(key, 'AUTOMATION_NO_SLA', `${d.label} reacts to a missed approval deadline, but no approval step of ${o.label} has a deadline.`, 'Give an approval step a deadline (sla_hours) first.', 'trigger')
  if (t.kind === 'place_arrived' || t.kind === 'place_left') {
    const fs = g.fields.get(d.object) ?? []
    const geo = fs.find((f) => f.api_name === t.field)
    if (!geo || geo.datatype !== 'geo_point') err(key, 'AUTOMATION_PLACE_FIELD', `${d.label} needs a location field of ${o.label} to measure from.`, 'Choose a field that is a map point.', 'trigger.field')
    if (t.person_field) {
      const pf = fs.find((f) => f.api_name === t.person_field)
      if (!pf || pf.datatype !== 'lookup' || pf.lookup_object !== TEAM_OBJECT) err(key, 'AUTOMATION_PLACE_PERSON', `${d.label} waits for the person named in ${t.person_field}, which is not a link to the field team.`, 'Choose a field that names a team member, or anyone.', 'trigger.person_field')
    }
    if (t.kind === 'place_left' && !t.dwell_min)
      warn({ code: 'AUTOMATION_PLACE_PASSING', component: key, message: `${d.label} has no minimum stay, so someone driving past a ${o.label.toLowerCase()} also counts as having left it.` })
  }
  if (t.kind === 'schedule' && !d.condition)
    warn({ code: 'AUTOMATION_SCHEDULE_ALL', component: key, message: `${d.label} has no condition, so every day at ${t.at} it acts on every ${o.label.toLowerCase()} (up to 500).` })
  if (d.condition) checkWel(d.condition, names, key, 'condition', err)
  if (d.recursive_allowed)
    warn({ code: 'AUTOMATION_RECURSIVE', component: key, message: `${d.label} may start itself again on the same record. Chains still stop after ${AUTOMATION_MAX_DEPTH} steps.` })

  const deleted = t.kind === 'record_deleted'
  d.actions.forEach((a, i) => {
    const p = `actions[${i}]`
    if (deleted && (a.type === 'update_record' || a.type === 'run_transition'))
      err(key, 'AUTOMATION_RECORD_DELETED', `${d.label} runs after a record is deleted, so it cannot change that record.`, 'Create a record or add a note instead.', p)
    if (a.type === 'update_record' || a.type === 'create_record') {
      const target = a.type === 'create_record' ? a.object : d.object
      const to = g.objects.get(target)
      if (!to) return err(key, 'REFERENCED_COMPONENT', `${d.label} creates ${target} records, but that object does not exist or is being deleted.`, undefined, `${p}.object`)
      const tf = g.fields.get(target) ?? []
      const entries = Object.entries(a.values)
      if (a.type === 'update_record' && !entries.length) err(key, 'AUTOMATION_NOTHING_TO_SET', `Step ${i + 1} of ${d.label} sets no field.`, undefined, `${p}.values`)
      const stateField = g.workflows.get(target)?.state_field
      for (const [field, v] of entries) {
        if ((SYSTEM_FIELDS as readonly string[]).includes(field)) err(key, 'AUTOMATION_SYSTEM_FIELD', `${field} is kept by MITHRA and cannot be set.`, undefined, `${p}.values.${field}`)
        else if (!tf.some((x) => x.api_name === field)) err(key, 'REFERENCED_COMPONENT', `Step ${i + 1} of ${d.label} sets ${field}, which ${to.label} does not have.`, undefined, `${p}.values.${field}`)
        const tfd = tf.find((x) => x.api_name === field)
        if (tfd && isCalculated(tfd)) err(key, 'AUTOMATION_CALCULATED_FIELD', `Step ${i + 1} of ${d.label} sets ${field}, which is calculated.`, 'Change its formula instead.', `${p}.values.${field}`)
        if (field === stateField) err(key, 'AUTOMATION_STATE_FIELD', `Step ${i + 1} of ${d.label} sets the workflow state directly.`, 'Use a "Run a workflow action" step instead, so the workflow rules still apply.', `${p}.values.${field}`)
        if ('wel' in v) checkWel(v.wel, names, key, `${p}.values.${field}`, err)
      }
      if (a.type === 'create_record')
        for (const rf of tf.filter((x) => x.required && x.default === undefined && x.api_name !== stateField && x.datatype !== 'checkbox'))
          if (!(rf.api_name in a.values)) err(key, 'AUTOMATION_REQUIRED_FIELD', `Step ${i + 1} of ${d.label} creates ${to.label.toLowerCase()} records without ${rf.label}, which is required.`, `Set ${rf.label} in the step.`, `${p}.values`)
    }
    if (a.type === 'run_transition' && !wf?.transitions.some((x) => x.api_name === a.transition))
      err(key, 'REFERENCED_COMPONENT', `Step ${i + 1} of ${d.label} runs the workflow action "${a.transition}", which ${o.label} does not have.`, undefined, `${p}.transition`)
    if (a.type === 'add_note')
      for (const m of a.text.matchAll(/\{([a-z0-9_]+)\}/g)) if (!names.has(m[1]) && !(m[1] === 'person' && (t.kind === 'place_arrived' || t.kind === 'place_left'))) err(key, 'REFERENCED_COMPONENT', `The note in step ${i + 1} uses {${m[1]}}, which ${o.label} does not have.`, undefined, `${p}.text`)
    if (a.type === 'webhook') {
      for (const f of a.fields) if (!names.has(f)) err(key, 'REFERENCED_COMPONENT', `Step ${i + 1} of ${d.label} sends ${f}, which ${o.label} does not have.`, undefined, `${p}.fields`)
      if (!platformDb().prepare('SELECT 1 FROM wh_endpoint WHERE tenant_id = ? AND endpoint_key = ? AND active = 1').get(tenantId(), a.endpoint))
        warn({ code: 'CONNECTION_MISSING', component: key, message: `Step ${i + 1} of ${d.label} sends to the connection "${a.endpoint}", which this organisation does not have or has switched off. The step will fail until it is added in Admin → Connections.` })
      const personal = (g.fields.get(d.object) ?? []).filter((x) => a.fields.includes(x.api_name) && x.pii_class !== 'none')
      if (personal.length) warn({ code: 'WEBHOOK_PERSONAL_DATA', component: key, message: `${d.label} sends personal data (${personal.map((x) => x.label).join(', ')}) to another system. Make sure your agreement with it covers that.` })
    }
    if (a.type === 'notify' && !g.notifications.has(`${d.object}.${a.notification}`))
      err(key, 'REFERENCED_COMPONENT', `Step ${i + 1} of ${d.label} sends the notification "${a.notification}", which ${o.label} does not have or which is being deleted.`, 'Create the notification first, or choose another.', `${p}.notification`)
  })
}

/** A workflow must be a well-formed state machine over a real picklist field (Bible §11.2). */
export function checkWorkflow(d: WorkflowDef, fs: FieldDef[], names: Set<string>, key: string, err: ErrFn, fieldsOfObject: (object: string) => FieldDef[]) {
  const sf = fs.find((f) => f.api_name === d.state_field)
  const states = new Map(d.states.map((s) => [s.value, s]))
  if (states.size !== d.states.length) err(key, 'STATE_DUPLICATE', `${d.label} lists a state twice.`, undefined, 'states')
  if (!sf) err(key, 'REFERENCED_COMPONENT', `${d.label} keeps its state in ${d.state_field}, which does not exist or is being deleted.`, 'Choose a picklist field of the object.', 'state_field')
  else if (sf.datatype !== 'picklist') err(key, 'STATE_FIELD_TYPE', `The state field ${sf.label} must be a picklist.`, undefined, 'state_field')
  else {
    const values = new Set((sf.picklist_values ?? []).map((p) => p.value))
    const notInPicklist = d.states.filter((s) => !values.has(s.value)).map((s) => s.value)
    if (notInPicklist.length) err(key, 'STATE_NOT_IN_PICKLIST', `${notInPicklist.map((s) => `"${s}"`).join(', ')} ${notInPicklist.length === 1 ? 'is' : 'are'} not values of ${sf.label}.`, 'Add them to the picklist first.', 'states')
  }
  const isState = (s: string, path: string) => {
    if (states.has(s)) return true
    err(key, 'UNKNOWN_STATE', `${d.label} refers to the state "${s}", which is not in its list of states.`, undefined, path)
    return false
  }
  isState(d.initial_state, 'initial_state')
  if (states.get(d.initial_state)?.category === 'closed') err(key, 'INITIAL_STATE_CLOSED', 'A record cannot start in a closed state.', undefined, 'initial_state')
  if (!d.states.some((s) => s.category === 'closed')) err(key, 'NO_CLOSED_STATE', `${d.label} needs at least one closed state, where records finish.`, undefined, 'states')

  const tnames = new Set<string>()
  const edges = new Map<string, Set<string>>()
  const edge = (a: string, b: string) => (edges.get(a) ?? edges.set(a, new Set()).get(a)!).add(b)
  d.transitions.forEach((t, i) => {
    const p = `transitions[${i}]`
    if (tnames.has(t.api_name)) err(key, 'TRANSITION_DUPLICATE', `Two transitions are called ${t.api_name}.`, undefined, `${p}.api_name`)
    tnames.add(t.api_name)
    t.from.forEach((f, j) => isState(f, `${p}.from[${j}]`))
    isState(t.to, `${p}.to`)
    if (t.from.includes(t.to) && !t.approval) err(key, 'TRANSITION_NO_CHANGE', `${t.label} goes from "${t.to}" to itself.`, undefined, `${p}.to`)
    if (t.from.some((f) => states.get(f)?.category === 'closed') && states.get(t.to)?.category === 'closed')
      err(key, 'TRANSITION_FROM_CLOSED', `${t.label} moves a record from one closed state to another.`, 'Reopen into an open state instead.', `${p}.from`)
    if (t.guard) checkWel(t.guard, names, key, `${p}.guard`, err)
    for (const f of t.required_fields ?? []) {
      if (!names.has(f)) err(key, 'REFERENCED_COMPONENT', `${t.label} needs the field ${f}, which does not exist or is being deleted.`, undefined, `${p}.required_fields`)
      else if (f === d.state_field) err(key, 'STATE_FIELD_REQUIRED', 'A transition cannot ask for the state field itself.', undefined, `${p}.required_fields`)
    }
    if (t.code_check && fieldAtPath(fieldsOfObject, d.object, t.code_check.phone)?.datatype !== 'phone')
      err(key, 'CODE_PHONE', `${t.label} sends the customer a code, but ${t.code_check.phone} does not lead to a mobile number field.`, 'Choose where the customer’s mobile number is, or switch the code off.', `${p}.code_check.phone`)
    if (t.approval) {
      const a = t.approval
      isState(a.pending_state, `${p}.approval.pending_state`)
      isState(a.reject_state, `${p}.approval.reject_state`)
      if (states.get(a.pending_state)?.category !== 'in_progress' && states.has(a.pending_state))
        err(key, 'PENDING_STATE_CATEGORY', `While waiting for approval a record must be in an "In progress" state; "${a.pending_state}" is not.`, undefined, `${p}.approval.pending_state`)
      if (a.pending_state === t.to || a.pending_state === a.reject_state) err(key, 'PENDING_STATE_REUSED', `The waiting state of ${t.label} must differ from where it ends.`, undefined, `${p}.approval.pending_state`)
      a.steps.forEach((s, j) => { if (s.when) checkWel(s.when, names, key, `${p}.approval.steps[${j}].when`, err) })
      if (a.steps.every((s) => s.when)) err(key, 'APPROVAL_MAY_BE_EMPTY', `Every step of ${t.label} has a condition, so a request could need no approver at all.`, 'Leave the first step without a condition.', `${p}.approval.steps`)
      for (const f of t.from) edge(f, a.pending_state)
      edge(a.pending_state, t.to)
      edge(a.pending_state, a.reject_state)
    } else for (const f of t.from) edge(f, t.to)
  })
  if (!states.has(d.initial_state)) return
  // Every state reachable from the start; from every open state, some closed state reachable.
  const reach = (start: string) => {
    const seen = new Set([start])
    const todo = [start]
    while (todo.length) for (const n of edges.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n) }
    return seen
  }
  const fromStart = reach(d.initial_state)
  const unreachable = d.states.filter((s) => !fromStart.has(s.value)).map((s) => s.value)
  if (unreachable.length) err(key, 'STATE_UNREACHABLE', `No transition leads to ${unreachable.map((s) => `"${s}"`).join(', ')}.`, 'Add a transition into it, or remove the state.', 'states')
  for (const s of d.states)
    if (s.category !== 'closed' && fromStart.has(s.value) && ![...reach(s.value)].some((n) => states.get(n)?.category === 'closed'))
      err(key, 'STATE_DEAD_END', `A record in "${s.value}" can never finish: no path leads to a closed state.`, 'Add a transition out of it.', 'transitions')
}

/** Bible §12.3: a chain of automation-caused changes deeper than this halts with an alert. */
export const AUTOMATION_MAX_DEPTH = 5

export type ErrFn = (component: string, code: string, message: string, remediation?: string, path?: string) => void

export function checkWel(src: string, names: Set<string>, key: string, path: string, err: ErrFn) {
  const c = compileWel(src, names)
  if (!c.ok) err(key, c.error.code, `${c.error.message} (in ${path}, at character ${c.error.position + 1})`, 'Fix the expression; see the WEL reference in the Studio.', path)
}

export function checkForm(d: FormDef, names: Set<string>, key: string, missing: (f: string, where: string) => void, err: ErrFn, warn: (w: PlatformIssue) => void) {
  const seen = new Set<string>()
  d.sections.forEach((s, si) => {
    if (s.visible_when) checkWel(s.visible_when, names, key, `sections[${si}].visible_when`, err)
    s.fields.forEach((p, pi) => {
      if (!names.has(p.field)) missing(p.field, 'form')
      if (seen.has(p.field)) err(key, 'DUPLICATE_PLACEMENT', `${p.field} appears twice on ${d.label}.`)
      seen.add(p.field)
      if (p.visible_when) checkWel(p.visible_when, names, key, `sections[${si}].fields[${pi}].visible_when`, err)
    })
  })
  if (!seen.size) warn({ code: 'FORM_EMPTY', component: key, message: `${d.label} has no fields.` })
}

export function checkList(d: ListViewDef, names: Set<string>, key: string, missing: (f: string, where: string) => void, err: ErrFn, fs: FieldDef[], wf?: WorkflowDef) {
  for (const c of d.columns) if (!names.has(c)) missing(c, 'list view columns')
  if (d.sort && !names.has(d.sort.field)) missing(d.sort.field, 'list view sort')
  if (d.filter) checkWel(d.filter, names, key, 'filter', err)
  const f = (n: string | undefined) => fs.find((x) => x.api_name === n)
  if (d.default_view === 'board') {
    // Without a board field, the workflow's state field (if there is one).
    const bf = f(d.board_field ?? wf?.state_field)
    if (!d.board_field && !wf) err(key, 'BOARD_FIELD_MISSING', `${d.label} is a board: choose the dropdown whose values are its columns.`, undefined, 'board_field')
    else if (!bf) missing(d.board_field!, 'board')
    else if (bf.datatype !== 'picklist') err(key, 'BOARD_FIELD_TYPE', `${bf.label} is not a dropdown (pick one), so it cannot make the board's columns.`, undefined, 'board_field')
    else if (bf.fill_from) err(key, 'BOARD_FIELD_TYPE', `${bf.label} is filled from the linked record, so cards cannot be moved between its columns.`, undefined, 'board_field')
  } else if (d.board_field) err(key, 'BOARD_FIELD_UNEXPECTED', 'Only board views have a board field.', undefined, 'board_field')
  if (d.default_view === 'calendar') {
    const df = f(d.date_field)
    if (!d.date_field) err(key, 'CALENDAR_FIELD_MISSING', `${d.label} is a calendar: choose the date that places each record on a day.`, undefined, 'date_field')
    else if (!df) missing(d.date_field, 'calendar')
    else if (!['date', 'datetime'].includes(df.datatype) && !(df.datatype === 'formula' && df.formula_type === 'date')) err(key, 'CALENDAR_FIELD_TYPE', `${df.label} is not a date.`, undefined, 'date_field')
  } else if (d.date_field) err(key, 'CALENDAR_FIELD_UNEXPECTED', 'Only calendar views have a date field.', undefined, 'date_field')
}

export function checkRule(d: ValidationRuleDef, names: Set<string>, key: string, missing: (f: string, where: string) => void, err: ErrFn) {
  checkWel(d.error_when, names, key, 'error_when', err)
  if (d.field && !names.has(d.field)) missing(d.field, 'rule')
}

export function checkApp(d: AppDef, objects: Map<string, ObjectDef>, key: string, err: ErrFn) {
  for (const o of d.objects) if (!objects.has(o)) err(key, 'REFERENCED_COMPONENT', `${d.label} includes ${o}, which does not exist or is being deleted.`, 'Remove it from the app first.')
}
