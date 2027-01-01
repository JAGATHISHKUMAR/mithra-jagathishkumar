import { fieldsOf } from '../../../shared/metadata.ts'
import { describeWel } from './conditions'
import { ArrowDown, ArrowUp, Plus, Trash2, Zap } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { papi } from '../../services/platform/api'
import { Link } from 'react-router'
import {
  PLACE_RADIUS,
  TEAM_OBJECT,
  AUTOMATION_ACTIONS,
  AUTOMATION_TRIGGERS,
  toApiName,
  WORKFLOW_ROLES,
  type ActionValue,
  type AutomationAction,
  type AutomationDef,
  type AutomationTriggerKind,
  type FieldDef,
  type NotificationDef,
  type ObjectDef,
  type Snapshot,
  type WorkflowDef,
} from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { Labelled, Toggle } from './StudioShell'
import { fieldToken, toApiNames, toLabels } from './placeholders'
import { Row } from './ViewsRulesTabs'
import { welValid } from './welCheck'
import { WelInput } from './WelInput'
import { triggerText, useRoleLabels } from './automationText'


export function AutomationsTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const list = working<AutomationDef>(snap, draft.items, 'automation', object.api_name)
  const [editing, setEditing] = useState<AutomationDef | 'new' | null>(null)
  const wf = working<WorkflowDef>(snap, draft.items, 'workflow', object.api_name).find((w) => w.status !== 'deleting')?.def
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="max-w-2xl text-sm text-ink-500">
          When something happens to a {object.label.toLowerCase()} and a condition holds, run steps for you. Workflows handle states and approvals; automations react.{' '}
          <Link to="/studio/automations" className="font-medium text-brand-700 hover:underline">Runs and switches</Link>
        </p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New automation</Button>
      </div>
      {list.length === 0 ? <p className="p-4 text-sm text-ink-500">No automations.</p> : (
        <ul className="divide-y divide-line">
          {list.map((w) => (
            <Row
              key={w.key}
              w={w}
              detail={<>{triggerText(w.def, wf)}{w.def.condition ? <> · if {describeWel(w.def.condition, snap ? fieldsOf(snap, object.api_name) : []) ?? 'its condition is met'}</> : null} → {w.def.actions.map((a) => AUTOMATION_ACTIONS[a.type].toLowerCase()).join(', then ')}</>}
              onEdit={() => setEditing(w.def)}
              onDelete={() => void draft.stageDeletion('automation', w.key)}
            />
          ))}
        </ul>
      )}
      {editing && <AutomationDialog snap={snap} object={object} wf={wf} automation={editing === 'new' ? null : editing} taken={list.map((x) => x.def.api_name)} onClose={() => setEditing(null)} />}
    </Card>
  )
}

const blankAction = (type: AutomationAction['type'], object: string): AutomationAction =>
  type === 'update_record' ? { type, values: {} } : type === 'create_record' ? { type, object, values: {} } : type === 'run_transition' ? { type, transition: '' } : type === 'notify' ? { type, notification: '' } : type === 'webhook' ? { type, endpoint: '', fields: [] } : { type, text: '' }

/** Fields an automation may set: not the workflow state, not calculated, not evidence. */
const settable = (f: FieldDef, stateField?: string) => f.api_name !== stateField && !f.fill_from && !['formula', 'score', 'photo', 'signature', 'line_items'].includes(f.datatype)

function AutomationDialog({ snap, object, wf, automation, taken, onClose }: { snap: Snapshot | null; object: ObjectDef; wf?: WorkflowDef; automation: AutomationDef | null; taken: string[]; onClose: () => void }) {
  const ROLE = useRoleLabels()
  const uid = useId()
  const draft = useDraft()
  const fieldsOf = (o: string) => working<FieldDef>(snap, draft.items, 'field', o).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const objects = working<ObjectDef>(snap, draft.items, 'object').filter((w) => w.status !== 'deleting').map((w) => w.def)
  const fields = fieldsOf(object.api_name)
  const names = fields.map((f) => f.api_name)
  const geoFields = fields.filter((f) => f.datatype === 'geo_point')
  const personFields = fields.filter((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT)
  const notices = working<NotificationDef>(snap, draft.items, 'notification', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const hasSla = !!wf?.transitions.some((t) => t.approval?.steps.some((s) => s.sla_hours))
  const [connections, setConnections] = useState<{ key: string; label: string; active: boolean }[] | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ connections: { key: string; label: string; active: boolean }[] }>('/connections', { signal: ctrl.signal }).then((r) => setConnections(r.connections), () => !ctrl.signal.aborted && setConnections([]))
    return () => ctrl.abort()
  }, [])

  const [label, setLabel] = useState(automation?.label ?? '')
  const [description, setDescription] = useState(automation?.description ?? '')
  const [trigger, setTrigger] = useState<AutomationDef['trigger']>(automation?.trigger ?? { kind: 'record_updated' })
  const [condition, setCondition] = useState(automation?.condition ?? '')
  const [actions, setActions] = useState<AutomationAction[]>(() => (automation?.actions ?? [blankAction('update_record', object.api_name)]).map((a) => (a.type === 'add_note' ? { ...a, text: toLabels(a.text, fields) } : a)))
  const [onError, setOnError] = useState<'stop' | 'continue'>(automation?.on_error ?? 'stop')
  const [recursive, setRecursive] = useState(automation?.recursive_allowed ?? false)
  const [tried, setTried] = useState(false)
  const api = automation?.api_name ?? toApiName(label)

  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the automation.'
  else if (!automation && taken.includes(api)) errors.label = 'Another automation has this name.'
  if (trigger.kind === 'state_entered' && !trigger.states.length) errors.trigger = 'Choose at least one state.'
  if (trigger.kind === 'schedule' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(trigger.at)) errors.trigger = 'Use HH:mm, e.g. 08:00.'
  if (trigger.kind === 'manual' && !trigger.button_label.trim()) errors.trigger = 'Give the button a label.'
  if ((trigger.kind === 'place_arrived' || trigger.kind === 'place_left') && !geoFields.some((f) => f.api_name === trigger.field)) errors.trigger = 'Choose the location field.'
  if ((trigger.kind === 'place_arrived' || trigger.kind === 'place_left') && !(trigger.radius_m >= PLACE_RADIUS.min && trigger.radius_m <= PLACE_RADIUS.max)) errors.trigger = `How near counts: ${PLACE_RADIUS.min} to ${PLACE_RADIUS.max} m.`
  if (!welValid(condition, names)) errors.condition = 'Fix the condition.'
  actions.forEach((a, i) => {
    const k = `a${i}`
    if (a.type === 'update_record' && !Object.keys(a.values).length) errors[k] = 'Choose at least one field to set.'
    if ((a.type === 'update_record' || a.type === 'create_record') && Object.values(a.values).some((v) => 'wel' in v && (!v.wel.trim() || !welValid(v.wel, names)))) errors[k] = 'Fix the formula.'
    if (a.type === 'run_transition' && !a.transition) errors[k] = 'Choose the workflow action.'
    if (a.type === 'add_note' && !a.text.trim()) errors[k] = 'Write the note.'
    if (a.type === 'notify' && !notices.some((n) => n.api_name === a.notification)) errors[k] = 'Choose the notification to send.'
    if (a.type === 'webhook' && !a.endpoint) errors[k] = 'Choose the connection to send to.'
  })
  if (trigger.kind === 'record_deleted' && actions.some((a) => a.type === 'update_record' || a.type === 'run_transition')) errors.trigger = 'A deleted record cannot be changed: create a record or add a note instead.'

  const setAction = (i: number, a: AutomationAction) => setActions((xs) => xs.map((x, j) => (j === i ? a : x)))
  const move = (i: number, by: number) => setActions((xs) => { const c = [...xs]; [c[i], c[i + by]] = [c[i + by], c[i]]; return c })

  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const def: AutomationDef = {
      type: 'automation',
      object: object.api_name,
      api_name: api,
      label: label.trim(),
      description: description.trim() || undefined,
      trigger: trigger.kind === 'manual' ? { ...trigger, button_label: trigger.button_label.trim(), roles: trigger.roles?.length ? trigger.roles : undefined } : trigger,
      condition: condition.trim() || undefined,
      actions: actions.map((a) => (a.type === 'add_note' ? { ...a, text: toApiNames(a.text.trim(), fields) } : a)),
      on_error: onError,
      recursive_allowed: recursive,
    }
    if (await draft.stage(def)) onClose()
  }
  const e = (k: string) => (tried ? errors[k] : undefined)

  const pickTrigger = (kind: AutomationTriggerKind) =>
    setTrigger(
      kind === 'place_arrived' || kind === 'place_left' ? { kind, field: geoFields[0]?.api_name ?? '', radius_m: 150, dwell_min: kind === 'place_left' ? 5 : 2, person_field: personFields[0]?.api_name }
        : kind === 'state_entered' ? { kind, states: [] }
        : kind === 'schedule' ? { kind, at: '08:00' }
        : kind === 'manual' ? { kind, button_label: label.trim().slice(0, 40) || 'Run', roles: undefined }
        : { kind },
    )
  const noPrior = trigger.kind === 'record_created' || trigger.kind === 'schedule' || trigger.kind === 'manual' || trigger.kind === 'place_arrived' || trigger.kind === 'place_left'

  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title={automation ? `Edit ${automation.label}` : 'New automation'}
      description="Goes live when you publish. The review includes a dry run on your records."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save automation</Button></>}
    >
      <div className="space-y-5">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}>
            <input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Follow up rescheduled visits" />
          </Labelled>
          <Labelled label="Description (optional)" htmlFor={`${uid}-d`}>
            <input id={`${uid}-d`} value={description} maxLength={300} onChange={(ev) => setDescription(ev.target.value)} className={inputCls} />
          </Labelled>
        </div>

        <fieldset className="space-y-3 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">1. When</legend>
          <Labelled label="Trigger" htmlFor={`${uid}-t`} error={e('trigger')}>
            <select id={`${uid}-t`} value={trigger.kind} onChange={(ev) => pickTrigger(ev.target.value as AutomationTriggerKind)} className={inputCls}>
              {(Object.keys(AUTOMATION_TRIGGERS) as AutomationTriggerKind[]).map((k) => (
                <option key={k} value={k} disabled={(k === 'state_entered' && !wf) || (k === 'approval_sla_breached' && !hasSla) || ((k === 'place_arrived' || k === 'place_left') && !geoFields.length)}>
                  {AUTOMATION_TRIGGERS[k]}{k === 'state_entered' && !wf ? ' (needs a workflow)' : ''}{k === 'approval_sla_breached' && !hasSla ? ' (needs an approval deadline)' : ''}{(k === 'place_arrived' || k === 'place_left') && !geoFields.length ? ' (needs a location field)' : ''}
                </option>
              ))}
            </select>
          </Labelled>
          {trigger.kind === 'state_entered' && wf && (
            <div role="group" aria-label="States" className="flex flex-wrap gap-x-4 gap-y-2">
              {wf.states.map((s) => (
                <label key={s.value} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" checked={trigger.states.includes(s.value)} onChange={(ev) => setTrigger({ kind: 'state_entered', states: ev.target.checked ? [...trigger.states, s.value] : trigger.states.filter((x) => x !== s.value) })} />
                  {s.label}
                </label>
              ))}
            </div>
          )}
          {trigger.kind === 'schedule' && (
            <Labelled label="Time (India)" htmlFor={`${uid}-at`} hint="Once a day, for every record that meets the condition (at most 500).">
              <input id={`${uid}-at`} type="time" value={trigger.at} onChange={(ev) => setTrigger({ kind: 'schedule', at: ev.target.value })} className={`${inputCls} max-w-40`} />
            </Labelled>
          )}
          {trigger.kind === 'manual' && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Labelled label="Button label" htmlFor={`${uid}-b`}>
                <input id={`${uid}-b`} value={trigger.button_label} maxLength={40} onChange={(ev) => setTrigger({ ...trigger, button_label: ev.target.value })} className={inputCls} />
              </Labelled>
              <div role="group" aria-label="Who sees the button">
                <p className="mb-1 text-sm font-medium">Who sees it</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {WORKFLOW_ROLES.map((r) => (
                    <label key={r} className="flex items-center gap-1.5 text-sm">
                      <input type="checkbox" checked={!!trigger.roles?.includes(r)} onChange={(ev) => setTrigger({ ...trigger, roles: ev.target.checked ? [...(trigger.roles ?? []), r] : (trigger.roles ?? []).filter((x) => x !== r) })} />
                      {ROLE[r]}
                    </label>
                  ))}
                </div>
                <p className="mt-1 text-xs text-ink-500">None ticked: everyone who can see the record.</p>
              </div>
            </div>
          )}
          {(trigger.kind === 'place_arrived' || trigger.kind === 'place_left') && (
            <div className="space-y-3">
              <div className="grid gap-4 sm:grid-cols-2">
                <Labelled label="Measured from" htmlFor={`${uid}-gf`}>
                  <select id={`${uid}-gf`} value={trigger.field} onChange={(ev) => setTrigger({ ...trigger, field: ev.target.value })} className={inputCls}>
                    {geoFields.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                  </select>
                </Labelled>
                <Labelled label="Whose arrival counts" htmlFor={`${uid}-gp`}>
                  <select id={`${uid}-gp`} value={trigger.person_field ?? ''} onChange={(ev) => setTrigger({ ...trigger, person_field: ev.target.value || undefined })} className={inputCls}>
                    {personFields.map((f) => <option key={f.api_name} value={f.api_name}>Only the person in {f.label}</option>)}
                    <option value="">Anyone in the field team</option>
                  </select>
                </Labelled>
                <Labelled label="How near counts (metres)" htmlFor={`${uid}-gr`} hint={`${PLACE_RADIUS.min} to ${PLACE_RADIUS.max}. Phones are often 20–50 m out; 100–200 m suits most addresses.`}>
                  <input id={`${uid}-gr`} type="number" inputMode="numeric" min={PLACE_RADIUS.min} max={PLACE_RADIUS.max} step={10} value={trigger.radius_m} onChange={(ev) => setTrigger({ ...trigger, radius_m: Math.round(Number(ev.target.value)) })} className={`${inputCls} max-w-40`} />
                </Labelled>
                <Labelled label="Minimum stay (minutes)" htmlFor={`${uid}-gd`} hint={trigger.kind === 'place_left' ? 'Only visits at least this long count, so driving past does not.' : '0 starts it as soon as they are near.'}>
                  <input id={`${uid}-gd`} type="number" inputMode="numeric" min={0} max={120} value={trigger.dwell_min} onChange={(ev) => setTrigger({ ...trigger, dwell_min: Math.max(0, Math.min(120, Math.round(Number(ev.target.value) || 0))) })} className={`${inputCls} max-w-40`} />
                </Labelled>
              </div>
              <p className="text-xs text-ink-500">Uses the positions the phone app sends while someone’s work day is tracked (Start day to End day), never demo positions. A note can name them with <code>{'{person}'}</code>.</p>
            </div>
          )}
          {trigger.kind === 'approval_sla_breached' && <p className="text-sm text-ink-500">Once per approval step, when a request waits longer than the step’s deadline.</p>}
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">2. Only if (optional)</legend>
          <Labelled label="Condition" htmlFor={`${uid}-c`} error={e('condition')} hint={noPrior ? 'Leave empty to always run.' : <>Leave empty to always run. <code>ISCHANGED(field)</code> and <code>PRIORVALUE(field)</code> read the change that started it.</>}>
            <WelInput id={`${uid}-c`} value={condition} onChange={setCondition} fields={names} fieldDefs={fields} placeholder={trigger.kind === 'record_updated' ? "ISCHANGED(mw__status) AND mw__status = 'Rescheduled'" : "mw__status = 'Pending' AND mw__due_date < TODAY()"} />
          </Labelled>
        </fieldset>

        <fieldset className="space-y-3 rounded-xl border border-line p-4">
          <legend className="px-1 text-sm font-semibold">3. Then, in order</legend>
          <ol className="space-y-3">
            {actions.map((a, i) => (
              <li key={i} className="rounded-lg border border-line bg-canvas/50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-semibold">Step {i + 1}</span>
                  <label className="sr-only" htmlFor={`${uid}-a${i}`}>Step {i + 1} does</label>
                  <select id={`${uid}-a${i}`} value={a.type} onChange={(ev) => setAction(i, blankAction(ev.target.value as AutomationAction['type'], object.api_name))} className={`${inputCls} !w-auto`}>
                    {(Object.keys(AUTOMATION_ACTIONS) as AutomationAction['type'][]).map((k) => <option key={k} value={k} disabled={k === 'run_transition' && !wf}>{AUTOMATION_ACTIONS[k]}{k === 'run_transition' && !wf ? ' (needs a workflow)' : ''}</option>)}
                  </select>
                  <span className="ml-auto flex">
                    <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="rounded p-1.5 text-ink-500 hover:bg-white disabled:opacity-30" aria-label={`Move step ${i + 1} up`}><ArrowUp className="size-4" aria-hidden /></button>
                    <button type="button" disabled={i === actions.length - 1} onClick={() => move(i, 1)} className="rounded p-1.5 text-ink-500 hover:bg-white disabled:opacity-30" aria-label={`Move step ${i + 1} down`}><ArrowDown className="size-4" aria-hidden /></button>
                    <button type="button" disabled={actions.length === 1} onClick={() => setActions((xs) => xs.filter((_, j) => j !== i))} className="rounded p-1.5 text-ink-500 hover:bg-red-50 hover:text-status-overdue disabled:opacity-30" aria-label={`Remove step ${i + 1}`}><Trash2 className="size-4" aria-hidden /></button>
                  </span>
                </div>
                <div className="mt-3">
                  {a.type === 'update_record' && <ValuesEditor idPrefix={`${uid}-v${i}`} target={fields.filter((f) => settable(f, wf?.state_field))} source={names} values={a.values} onChange={(values) => setAction(i, { ...a, values })} />}
                  {a.type === 'create_record' && (
                    <div className="space-y-3">
                      <Labelled label="Object" htmlFor={`${uid}-o${i}`}>
                        <select id={`${uid}-o${i}`} value={a.object} onChange={(ev) => setAction(i, { type: 'create_record', object: ev.target.value, values: {} })} className={`${inputCls} max-w-xs`}>
                          {objects.map((o) => <option key={o.api_name} value={o.api_name}>{o.label}</option>)}
                        </select>
                      </Labelled>
                      <ValuesEditor idPrefix={`${uid}-v${i}`} target={fieldsOf(a.object).filter((f) => settable(f, working<WorkflowDef>(snap, draft.items, 'workflow', a.object)[0]?.def.state_field))} source={names} values={a.values} onChange={(values) => setAction(i, { ...a, values })} create />
                    </div>
                  )}
                  {a.type === 'run_transition' && wf && (
                    <Labelled label="Workflow action" htmlFor={`${uid}-r${i}`} hint="Runs only if the record is in a state the action starts from; its rules still apply.">
                      <select id={`${uid}-r${i}`} value={a.transition} onChange={(ev) => setAction(i, { ...a, transition: ev.target.value })} className={`${inputCls} max-w-xs`}>
                        <option value="">Choose…</option>
                        {wf.transitions.map((t) => <option key={t.api_name} value={t.api_name}>{t.label}</option>)}
                      </select>
                    </Labelled>
                  )}
                  {a.type === 'notify' && (
                    notices.length ? (
                      <Labelled label="Notification" htmlFor={`${uid}-nt${i}`} hint="Goes to the MITHRA inbox of the people the notification names.">
                        <select id={`${uid}-nt${i}`} value={a.notification} onChange={(ev) => setAction(i, { ...a, notification: ev.target.value })} className={`${inputCls} max-w-xs`}>
                          <option value="">Choose…</option>
                          {notices.map((n) => <option key={n.api_name} value={n.api_name}>{n.label}</option>)}
                        </select>
                      </Labelled>
                    ) : (
                      <p className="text-sm text-ink-700">This object has no notifications yet. <Link to={`/studio/objects/${object.api_name}?tab=notifications`} className="font-medium text-brand-700 hover:underline">Write one in Notifications</Link>, then choose it here.</p>
                    )
                  )}
                  {a.type === 'webhook' && (
                    <div className="space-y-3">
                      {connections && !connections.length ? (
                        <p className="text-sm text-ink-700">This organisation has no connections yet. <Link to="/studio/connections" className="font-medium text-brand-700 hover:underline">Add one in Connections</Link> (its address and secret are kept there, not in the configuration), then choose it here.</p>
                      ) : (
                        <Labelled label="Connection" htmlFor={`${uid}-wh${i}`} hint="A signed JSON message with the record's id and the fields below, sent from a queue and retried for about 2.5 hours if the other system does not answer.">
                          <select id={`${uid}-wh${i}`} value={a.endpoint} onChange={(ev) => setAction(i, { ...a, endpoint: ev.target.value })} className={`${inputCls} max-w-xs`}>
                            <option value="">Choose…</option>
                            {(connections ?? []).map((c) => <option key={c.key} value={c.key}>{c.label}{c.active ? '' : ' (switched off)'}</option>)}
                            {a.endpoint && connections && !connections.some((c) => c.key === a.endpoint) && <option value={a.endpoint}>{a.endpoint} (not in this organisation)</option>}
                          </select>
                        </Labelled>
                      )}
                      <fieldset>
                        <legend className="text-sm font-medium">Fields to send <span className="font-normal text-ink-500">(the record's id is always sent)</span></legend>
                        <div className="mt-1 grid gap-1 sm:grid-cols-2">
                          {fields.filter((f) => !['photo', 'signature'].includes(f.datatype)).map((f) => (
                            <label key={f.api_name} className="flex items-center gap-2 text-sm">
                              <input type="checkbox" checked={a.fields.includes(f.api_name)} onChange={(ev) => setAction(i, { ...a, fields: ev.target.checked ? [...a.fields, f.api_name] : a.fields.filter((x) => x !== f.api_name) })} />
                              {f.label}{f.pii_class !== 'none' && <span className="text-xs text-amber-800">personal</span>}
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    </div>
                  )}
                  {a.type === 'add_note' && (
                    <Labelled label="Note" htmlFor={`${uid}-n${i}`} hint={<>Shown in the record’s history. Put a field name in braces to fill it in, e.g. {fields[0] ? fieldToken(fields[0]) : '{Name}'}.</>}>
                      <input id={`${uid}-n${i}`} value={a.text} maxLength={500} onChange={(ev) => setAction(i, { ...a, text: ev.target.value })} className={inputCls} />
                    </Labelled>
                  )}
                  {e(`a${i}`) && <p className="mt-1 text-xs font-medium text-status-overdue">{e(`a${i}`)}</p>}
                </div>
              </li>
            ))}
          </ol>
          <Button variant="secondary" className="!py-1.5" disabled={actions.length >= 10} onClick={() => setActions((xs) => [...xs, blankAction('add_note', object.api_name)])}><Plus className="size-4" aria-hidden /> Add a step</Button>
        </fieldset>

        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="If a step fails" htmlFor={`${uid}-err`}>
            <select id={`${uid}-err`} value={onError} onChange={(ev) => setOnError(ev.target.value as 'stop' | 'continue')} className={inputCls}>
              <option value="stop">Undo every step of the run</option>
              <option value="continue">Keep going with the next steps</option>
            </select>
          </Labelled>
          <Toggle id={`${uid}-rec`} checked={recursive} onChange={setRecursive} label="May start itself again on the same record" hint="Off is safer. Either way a chain of automations stops after 5 steps." />
        </div>
        <p className="flex items-start gap-1.5 text-xs text-ink-500"><Zap className="mt-px size-3.5 shrink-0" aria-hidden /> Automations run as the system, under their own name in history. They never move a workflow state except through a workflow action.</p>
      </div>
    </Dialog>
  )
}

/** Field = fixed value or formula rows for update and create steps. */
function ValuesEditor({ idPrefix, target, source, values, onChange, create = false }: { idPrefix: string; target: FieldDef[]; source: string[]; values: Record<string, ActionValue>; onChange: (v: Record<string, ActionValue>) => void; create?: boolean }) {
  const entries = Object.entries(values)
  const unused = target.filter((f) => !(f.api_name in values))
  const required = create ? target.filter((f) => f.required && f.default === undefined && f.datatype !== 'checkbox' && !(f.api_name in values)) : []
  const set = (field: string, v: ActionValue) => onChange({ ...values, [field]: v })
  const rename = (from: string, to: string) => onChange(Object.fromEntries(Object.entries(values).map(([k, v]) => (k === from ? [to, { value: null }] : [k, v]))))
  return (
    <div className="space-y-2">
      {entries.map(([field, v], j) => {
        const f = target.find((x) => x.api_name === field)
        const isFormula = 'wel' in v
        return (
          <div key={field} className="grid items-start gap-2 sm:grid-cols-[minmax(0,12rem)_8.5rem_minmax(0,1fr)_auto]">
            <label className="sr-only" htmlFor={`${idPrefix}-f${j}`}>Field</label>
            <select id={`${idPrefix}-f${j}`} value={field} onChange={(ev) => rename(field, ev.target.value)} className={inputCls}>
              {f ? <option value={field}>{f.label}</option> : <option value={field}>{field} (missing)</option>}
              {unused.map((u) => <option key={u.api_name} value={u.api_name}>{u.label}</option>)}
            </select>
            <label className="sr-only" htmlFor={`${idPrefix}-m${j}`}>Set to</label>
            <select id={`${idPrefix}-m${j}`} value={isFormula ? 'wel' : 'value'} onChange={(ev) => set(field, ev.target.value === 'wel' ? { wel: '' } : { value: null })} className={inputCls}>
              <option value="value">a value</option>
              <option value="wel">a formula</option>
            </select>
            {isFormula ? (
              <WelInput id={`${idPrefix}-x${j}`} value={v.wel} onChange={(wel) => set(field, { wel })} fields={source} rows={1} placeholder={f?.datatype === 'lookup' ? 'mw__officer' : f?.datatype === 'date' ? 'TODAY()' : ''} />
            ) : (
              <LiteralInput id={`${idPrefix}-x${j}`} field={f} value={v.value} onChange={(value) => set(field, { value })} />
            )}
            <button type="button" onClick={() => onChange(Object.fromEntries(entries.filter(([k]) => k !== field)))} className="rounded p-2 text-ink-500 hover:bg-red-50 hover:text-status-overdue" aria-label={`Stop setting ${f?.label ?? field}`}><Trash2 className="size-4" aria-hidden /></button>
          </div>
        )
      })}
      {unused.length > 0 && (
        <Button variant="ghost" className="!px-2 !py-1" onClick={() => set((required[0] ?? unused[0]).api_name, { value: null })}><Plus className="size-4" aria-hidden /> Set a field</Button>
      )}
      {required.length > 0 && <p className="text-xs text-amber-800">Still required for a new record: {required.map((f) => f.label).join(', ')}.</p>}
      {!entries.length && !create && <p className="text-xs text-ink-500">Choose the fields this step sets. A formula reads the record that started the automation, e.g. <code>TODAY()</code> or <code>mw__amount * 2</code>.</p>}
    </div>
  )
}

function LiteralInput({ id, field, value, onChange }: { id: string; field?: FieldDef; value: string | number | boolean | null; onChange: (v: string | number | boolean | null) => void }) {
  const label = <label className="sr-only" htmlFor={id}>Value</label>
  if (field?.datatype === 'picklist')
    return <>{label}<select id={id} value={value === null ? '' : String(value)} onChange={(ev) => onChange(ev.target.value || null)} className={inputCls}><option value="">Blank</option>{(field.picklist_values ?? []).map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select></>
  if (field?.datatype === 'checkbox')
    return <>{label}<select id={id} value={value === true ? 'true' : 'false'} onChange={(ev) => onChange(ev.target.value === 'true')} className={inputCls}><option value="true">Yes</option><option value="false">No</option></select></>
  if (field && ['number', 'currency', 'percent'].includes(field.datatype))
    return <>{label}<input id={id} type="number" value={value === null ? '' : String(value)} onChange={(ev) => onChange(ev.target.value === '' ? null : Number(ev.target.value))} className={inputCls} /></>
  if (field?.datatype === 'date')
    return <>{label}<input id={id} type="date" value={value === null ? '' : String(value)} onChange={(ev) => onChange(ev.target.value || null)} className={inputCls} /></>
  return <>{label}<input id={id} value={value === null ? '' : String(value)} placeholder={field?.datatype === 'lookup' ? 'Record ID, or use a formula' : 'Blank'} onChange={(ev) => onChange(ev.target.value || null)} className={inputCls} /></>
}
