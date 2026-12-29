import { ArrowDown, ArrowRight, ArrowUp, ListOrdered, Loader2, Plus, Save, SlidersHorizontal, Trash2, Undo2, X } from 'lucide-react'
import { useId, useState } from 'react'
import { phonePaths, STATE_CATEGORIES, WORKFLOW_ROLES, type FieldDef, type ObjectDef, type Snapshot, type WorkflowDef, type WorkflowRole, type WorkflowTransition } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { inputCls } from '../sourcing/formStyles'
import { useRoleLabels } from './automationText'
import { describeWel } from './conditions'
import { useDraft, working, type WorkingStatus } from './draft'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'
import { WelInput } from './WelInput'
import { useIndustry } from './useIndustry'
import { activityProblems, activityToWorkflow, recipesFor, slug, stepsShowAll, syncStateField, workflowToActivity, type Activity, type ActivityStep } from './workflowSteps'

const CAT_CLS: Record<string, string> = { open: 'bg-slate-100 text-ink-700', in_progress: 'bg-blue-50 text-blue-800', closed: 'bg-green-50 text-green-700' }
const smallCls = 'rounded-lg border border-line bg-surface px-2 py-1.5 text-sm'
const NEW_STATE_FIELD = 'c__stage'

/**
 * Workflow builder (Bible Ch.11). Admins describe the activity as steps (who moves it on, what they fill in, who
 * approves) and the states and actions are built from that; the detailed view edits every action, guard and
 * approval chain. Saving stages the workflow and keeps the state picklist in step; nothing changes in the field
 * until the changeset is published.
 */
export function WorkflowTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const w = working<WorkflowDef>(snap, draft.items, 'workflow', object.api_name).find((x) => x.status !== 'deleting')
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((x) => x.status !== 'deleting').map((x) => x.def)
  const wf = w?.def
  const roundTrips = !!wf && stepsShowAll(wf)
  const [view, setView] = useState<'steps' | 'detail'>(wf && !roundTrips ? 'detail' : 'steps')
  const key = `${w?.key ?? 'none'}:${w?.itemId ?? 'pub'}`

  return (
    <div className="space-y-4">
      {wf && (
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Workflow view">
          <button type="button" aria-pressed={view === 'steps'} onClick={() => setView('steps')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium ${view === 'steps' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-700 ring-1 ring-line hover:bg-canvas'}`}>
            <ListOrdered className="size-4" aria-hidden /> Steps of the work
          </button>
          <button type="button" aria-pressed={view === 'detail'} onClick={() => setView('detail')} className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium ${view === 'detail' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-700 ring-1 ring-line hover:bg-canvas'}`}>
            <SlidersHorizontal className="size-4" aria-hidden /> Every action in detail
          </button>
          <WorkingBadge status={w.status} />
        </div>
      )}
      {!wf || view === 'steps' ? (
        <StepsBuilder key={key} object={object} fields={fields} wf={wf} status={w?.status} itemId={w?.itemId} lossy={!!wf && !roundTrips} />
      ) : (
        <DetailEditor key={key} object={object} fields={fields} phones={phonePaths((o) => working<FieldDef>(snap, draft.items, 'field', o).filter((x) => x.status !== 'deleting').map((x) => x.def), object.api_name)} wf={wf} itemId={w.itemId} />
      )}
    </div>
  )
}

/** Stage the workflow with its state field kept in step (a new Stage field when the object has none). */
async function saveWorkflow(stage: ReturnType<typeof useDraft>['stage'], wf: WorkflowDef, fields: FieldDef[], object: ObjectDef): Promise<boolean> {
  const sf = fields.find((f) => f.api_name === wf.state_field)
  const field: FieldDef | null = sf
    ? syncStateField(sf, wf)
    : { type: 'field', object: object.api_name, api_name: wf.state_field, label: 'Stage', datatype: 'picklist', required: false, unique: false, constraints: {}, pii_class: 'none', hot: true, picklist_values: wf.states.map((s) => ({ value: s.value, label: s.label })) }
  return stage(field ? [field, wf] : [wf])
}

function RoleChecks({ value, onChange, legend, noneText }: { value: WorkflowRole[]; onChange: (v: WorkflowRole[]) => void; legend: string; noneText?: string }) {
  const ROLE_LABEL = useRoleLabels()
  return (
    <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <legend className="sr-only">{legend}</legend>
      {WORKFLOW_ROLES.map((r) => (
        <label key={r} className="inline-flex items-center gap-1.5">
          <input type="checkbox" checked={value.includes(r)} onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))} className="size-4 accent-brand-600" />
          {ROLE_LABEL[r]}
        </label>
      ))}
      {noneText && !value.length && <span className="text-xs text-ink-500">{noneText}</span>}
    </fieldset>
  )
}

function FieldChecks({ fields, value, onChange, legend }: { fields: FieldDef[]; value: string[]; onChange: (v: string[]) => void; legend: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-ink-700">{value.length ? `Asks for ${value.map((v) => fields.find((f) => f.api_name === v)?.label ?? v).join(', ')}` : 'Asks for nothing extra'} <span className="text-brand-700">· change</span></summary>
      <fieldset className="mt-1.5 grid gap-1 sm:grid-cols-2">
        <legend className="sr-only">{legend}</legend>
        {fields.map((f) => (
          <label key={f.api_name} className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={value.includes(f.api_name)} onChange={(e) => onChange(e.target.checked ? [...value, f.api_name] : value.filter((x) => x !== f.api_name))} className="size-4 accent-brand-600" />
            {f.label}
          </label>
        ))}
      </fieldset>
    </details>
  )
}

// ---------- Steps of the work ----------

function StepsBuilder({ object, fields, wf, status, itemId, lossy }: { object: ObjectDef; fields: FieldDef[]; wf?: WorkflowDef; status?: WorkingStatus; itemId?: string; lossy: boolean }) {
  const uid = useId()
  const draft = useDraft()
  const picklists = fields.filter((f) => f.datatype === 'picklist')
  const [activity, setActivity] = useState<Activity | null>(wf ? workflowToActivity(wf) : null)
  const [stateField, setStateField] = useState(wf?.state_field ?? NEW_STATE_FIELD)
  const [label, setLabel] = useState(wf?.label ?? `${object.label} stages`)
  const [tried, setTried] = useState(false)
  const recipes = recipesFor(useIndustry())
  const askable = fields.filter((f) => f.api_name !== stateField && f.datatype !== 'checkbox')

  if (!activity)
    return (
      <Card className="p-5">
        <SectionHeader title="How does this work go?" subtitle={`Pick the closest activity for ${object.plural_label.toLowerCase()}; then rename, add or remove steps to match how your teams work.`} />
        {[...(recipes.industry ? [{ title: `For ${recipes.industry.label.toLowerCase()}`, list: recipes.industry.recipes }] : []), { title: recipes.industry ? 'General' : '', list: recipes.general }].map((g) => (
          <div key={g.title || 'all'} className="mt-3 first:mt-0">
            {g.title && <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-ink-500">{g.title}</h3>}
            <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {g.list.map((r) => (
                <li key={r.id}>
                  <button type="button" onClick={() => setActivity(structuredClone(r.activity))} className="w-full rounded-xl border border-line bg-surface p-3 text-left hover:border-brand-600 hover:bg-brand-50/40">
                    <span className="block font-medium">{r.label}</span>
                    <span className="block text-xs text-ink-500">{r.hint}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </Card>
    )

  const problems = activityProblems(activity)
  const editStep = (i: number, p: Partial<ActivityStep>) => setActivity({ ...activity, steps: activity.steps.map((s, j) => (j === i ? { ...s, ...p } : s)) })
  const move = (i: number, d: -1 | 1) => {
    const s = [...activity.steps]
    ;[s[i], s[i + d]] = [s[i + d], s[i]]
    setActivity({ ...activity, steps: s })
  }
  const built = problems.length ? null : activityToWorkflow(activity, { object: object.api_name, api_name: wf?.api_name ?? `c__${slug(object.label)}_flow`.slice(0, 43), label: label.trim() || `${object.label} stages`, description: wf?.description, state_field: stateField })

  const save = async () => {
    setTried(true)
    if (!built) return
    await saveWorkflow(draft.stage, built, fields, object)
  }

  return (
    <div className="space-y-4">
      {lossy && (
        <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          This workflow has branches that steps cannot show. Saving from here rebuilds its actions as the steps below; use <span className="font-medium">Every action in detail</span> to keep them.
        </p>
      )}
      <Card className="p-5">
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Labelled label="Workflow name" htmlFor={`${uid}-n`}>
            <input id={`${uid}-n`} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} />
          </Labelled>
          <Labelled label="Stage question" htmlFor={`${uid}-f`} hint={wf ? 'The question on the form that shows each record’s stage.' : stateField === NEW_STATE_FIELD ? 'A new Stage question (a dropdown) is added for you.' : 'Missing stages are added to its choices.'}>
            <select id={`${uid}-f`} value={stateField} onChange={(e) => setStateField(e.target.value)} disabled={!!wf} className={inputCls}>
              {!picklists.some((f) => f.api_name === NEW_STATE_FIELD) && <option value={NEW_STATE_FIELD}>New field: Stage</option>}
              {picklists.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
            </select>
          </Labelled>
        </div>

        <h3 className="mb-2 text-sm font-semibold">Steps, in order</h3>
        <ol className="space-y-2">
          {activity.steps.map((s, i) => (
            <li key={i} className="rounded-xl border border-line p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${i === 0 ? CAT_CLS.open : i === activity.steps.length - 1 ? CAT_CLS.closed : CAT_CLS.in_progress}`}>{i + 1}</span>
                <input aria-label={`Step ${i + 1} name`} value={s.label} onChange={(e) => editStep(i, { label: e.target.value })} className={`${smallCls} min-w-40 flex-1 font-medium`} />
                <span className="text-xs text-ink-500">{i === 0 ? 'Work starts here' : i === activity.steps.length - 1 ? 'Work is finished' : 'In progress'}</span>
                <span className="ml-auto flex gap-0.5">
                  <button type="button" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move step ${i + 1} up`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30"><ArrowUp className="size-4" aria-hidden /></button>
                  <button type="button" disabled={i === activity.steps.length - 1} onClick={() => move(i, 1)} aria-label={`Move step ${i + 1} down`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30"><ArrowDown className="size-4" aria-hidden /></button>
                  <button type="button" disabled={activity.steps.length <= 2} onClick={() => setActivity({ ...activity, steps: activity.steps.filter((_, j) => j !== i) })} aria-label={`Remove step ${i + 1}`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-status-overdue disabled:opacity-30"><Trash2 className="size-4" aria-hidden /></button>
                </span>
              </div>
              {i > 0 && (
                <div className="mt-2 space-y-2 border-t border-line pt-2 pl-8 text-sm">
                  <label className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-500">Button</span>
                    <input aria-label={`Button that moves the work to ${s.label || `step ${i + 1}`}`} value={s.action} onChange={(e) => editStep(i, { action: e.target.value })} placeholder={`Move to ${s.label}`} className={`${smallCls} w-56`} />
                  </label>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-ink-500">Who presses it</span>
                    <RoleChecks legend={`Who moves the work to ${s.label}`} value={s.by} onChange={(by) => editStep(i, { by })} noneText="Anyone who can edit the record" />
                  </div>
                  <FieldChecks legend={`Fields asked for at ${s.label}`} fields={askable} value={s.asks} onChange={(asks) => editStep(i, { asks })} />
                  {s.base?.code_check && <p className="text-ink-500">The customer confirms this step with a code sent to their mobile. Change it in “Every action in detail”.</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5">
                      <input type="checkbox" checked={!!s.approval} onChange={(e) => editStep(i, { approval: e.target.checked ? { roles: ['branch_manager'], sla_hours: 24 } : null })} className="size-4 accent-brand-600" />
                      Needs approval
                    </label>
                    {s.approval && (
                      <>
                        <span className="text-ink-500">by</span>
                        <RoleChecks legend={`Who approves ${s.label}`} value={s.approval.roles} onChange={(roles) => editStep(i, { approval: { ...s.approval!, roles } })} />
                        <label className="inline-flex items-center gap-1.5">
                          <span className="text-ink-500">within</span>
                          <input type="number" min={1} max={720} aria-label="Approval deadline in hours" value={s.approval.sla_hours ?? ''} onChange={(e) => editStep(i, { approval: { ...s.approval!, sla_hours: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined } })} className={`${smallCls} w-20`} />
                          <span className="text-ink-500">hours</span>
                        </label>
                      </>
                    )}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ol>
        <Button variant="secondary" className="mt-2" onClick={() => {
          const s = [...activity.steps]
          s.splice(s.length - 1, 0, { label: '', action: '', by: [], asks: [], approval: null })
          setActivity({ ...activity, steps: s })
        }}>
          <Plus className="size-4" aria-hidden /> Add a step before the last
        </Button>

        <h3 className="mt-5 mb-1 text-sm font-semibold">Other ways it can end</h3>
        <p className="mb-2 text-xs text-ink-500">For example Cancelled or Not reachable. Offered at every step before the work is finished.</p>
        <ul className="space-y-2">
          {activity.endings.map((e, i) => {
            const set = (p: Partial<typeof e>) => setActivity({ ...activity, endings: activity.endings.map((x, j) => (j === i ? { ...x, ...p } : x)) })
            return (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-3 text-sm">
                <input aria-label={`Ending ${i + 1} name`} value={e.label} onChange={(ev) => set({ label: ev.target.value })} className={`${smallCls} w-40 font-medium`} />
                <span className="text-ink-500">button</span>
                <input aria-label={`Ending ${i + 1} button`} value={e.action} onChange={(ev) => set({ action: ev.target.value })} className={`${smallCls} w-40`} />
                <RoleChecks legend={`Who can end it as ${e.label}`} value={e.by} onChange={(by) => set({ by })} />
                <label className="inline-flex items-center gap-1.5"><input type="checkbox" checked={e.comment} onChange={(ev) => set({ comment: ev.target.checked })} className="size-4 accent-brand-600" /> Reason required</label>
                <button type="button" onClick={() => setActivity({ ...activity, endings: activity.endings.filter((_, j) => j !== i) })} aria-label={`Remove ending ${e.label || i + 1}`} className="ml-auto rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-status-overdue"><X className="size-4" aria-hidden /></button>
              </li>
            )
          })}
        </ul>
        <Button variant="secondary" className="mt-2" onClick={() => setActivity({ ...activity, endings: [...activity.endings, { label: 'Cancelled', action: 'Cancel', by: [], comment: true }] })}>
          <Plus className="size-4" aria-hidden /> Add an ending
        </Button>
      </Card>

      {built && <FlowPreview wf={built} />}

      {tried && problems.length > 0 && (
        <ul role="alert" className="list-disc rounded-xl bg-red-50 py-3 pr-4 pl-8 text-sm text-status-overdue">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void save()} disabled={draft.busy}>{draft.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} {wf ? 'Save changes' : 'Save workflow'}</Button>
        {!wf && <Button variant="secondary" onClick={() => setActivity(null)}>Choose another activity</Button>}
        {itemId && status !== 'published' && <Button variant="secondary" onClick={() => void draft.unstage(itemId)}><Undo2 className="size-4" aria-hidden /> Undo draft changes</Button>}
      </div>
    </div>
  )
}

function FlowPreview({ wf }: { wf: WorkflowDef }) {
  const ROLE_LABEL = useRoleLabels()
  const label = (s: string) => wf.states.find((x) => x.value === s)?.label ?? s
  return (
    <Card className="p-5">
      <SectionHeader title="What field teams will see" subtitle={`${wf.states.length} stages · ${wf.transitions.length} buttons`} />
      <ul className="space-y-1.5 text-sm">
        {wf.transitions.map((t) => (
          <li key={t.api_name} className="flex flex-wrap items-center gap-1.5">
            <span className="rounded-lg bg-brand-50 px-2 py-0.5 font-medium text-brand-700">{t.label}</span>
            <span className="text-ink-500">{t.from.map(label).join(' / ')}</span>
            <ArrowRight className="size-3.5 text-ink-500" aria-hidden />
            {t.approval && <><span className="text-ink-500">approval by {t.approval.steps[0].roles.map((r) => ROLE_LABEL[r]).join(' or ')}</span><ArrowRight className="size-3.5 text-ink-500" aria-hidden /></>}
            <span className="font-medium">{label(t.to)}</span>
            {t.roles?.length ? <span className="text-xs text-ink-500">· {t.roles.map((r) => ROLE_LABEL[r]).join(', ')}</span> : null}
          </li>
        ))}
      </ul>
    </Card>
  )
}

// ---------- Every action in detail ----------

function DetailEditor({ object, fields, phones, wf: initial, itemId }: { object: ObjectDef; fields: FieldDef[]; phones: { path: string; label: string }[]; wf: WorkflowDef; itemId?: string }) {
  const uid = useId()
  const draft = useDraft()
  const [wf, setWf] = useState<WorkflowDef>(initial)
  const [newState, setNewState] = useState('')
  const dirty = JSON.stringify(wf) !== JSON.stringify(initial)
  const names = fields.map((f) => f.api_name)
  const askable = fields.filter((f) => f.api_name !== wf.state_field && f.datatype !== 'checkbox')
  const usedStates = new Set([wf.initial_state, ...wf.transitions.flatMap((t) => [...t.from, t.to, ...(t.approval ? [t.approval.pending_state, t.approval.reject_state] : [])])])
  const editT = (i: number, p: Partial<WorkflowTransition>) => setWf({ ...wf, transitions: wf.transitions.map((t, j) => (j === i ? { ...t, ...p } : t)) })
  const label = (s: string) => wf.states.find((x) => x.value === s)?.label ?? s

  const addState = () => {
    const l = newState.trim()
    if (!l || wf.states.some((s) => s.value.toLowerCase() === l.toLowerCase() || s.label.toLowerCase() === l.toLowerCase())) return
    setWf({ ...wf, states: [...wf.states, { value: l, label: l, category: 'in_progress' }] })
    setNewState('')
  }
  const addAction = () => {
    const open = wf.states.filter((s) => s.category !== 'closed')
    const taken = new Set(wf.transitions.map((t) => t.api_name))
    let n = 'new_action'
    for (let k = 2; taken.has(n); k++) n = `new_action_${k}`
    setWf({ ...wf, transitions: [...wf.transitions, { api_name: n, label: 'New action', from: [open[0]?.value ?? wf.initial_state], to: wf.states.find((s) => s.category === 'closed')?.value ?? wf.states[1].value }] })
  }

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <div className="mb-4 grid gap-3 sm:grid-cols-2">
          <Labelled label="Workflow name" htmlFor={`${uid}-n`}>
            <input id={`${uid}-n`} value={wf.label} onChange={(e) => setWf({ ...wf, label: e.target.value })} className={inputCls} />
          </Labelled>
          <Labelled label="New records start as" htmlFor={`${uid}-i`}>
            <select id={`${uid}-i`} value={wf.initial_state} onChange={(e) => setWf({ ...wf, initial_state: e.target.value })} className={inputCls}>
              {wf.states.filter((s) => s.category !== 'closed').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </Labelled>
        </div>
        <h3 className="mb-2 text-sm font-semibold">Stages</h3>
        <ul className="space-y-1.5">
          {wf.states.map((s, i) => (
            <li key={s.value} className="flex flex-wrap items-center gap-2 text-sm">
              <input aria-label={`Name of stage ${s.value}`} title={s.label !== s.value ? `Reports and other systems see this stage as “${s.value}”` : undefined} value={s.label} onChange={(e) => setWf({ ...wf, states: wf.states.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} className={`${smallCls} w-52`} />
              <select aria-label={`Kind of stage ${s.label}`} value={s.category} onChange={(e) => setWf({ ...wf, states: wf.states.map((x, j) => (j === i ? { ...x, category: e.target.value as typeof s.category } : x)) })} className={`${smallCls} ${CAT_CLS[s.category]}`}>
                {Object.entries(STATE_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button type="button" disabled={usedStates.has(s.value)} title={usedStates.has(s.value) ? 'Used by an action: change those first.' : undefined} onClick={() => setWf({ ...wf, states: wf.states.filter((_, j) => j !== i) })} aria-label={`Remove stage ${s.label}`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-status-overdue disabled:opacity-30"><Trash2 className="size-4" aria-hidden /></button>
            </li>
          ))}
        </ul>
        <div className="mt-2 flex gap-2">
          <input aria-label="New stage name" value={newState} onChange={(e) => setNewState(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') addState() }} placeholder="New stage, e.g. On hold" className={`${smallCls} w-52`} />
          <Button variant="secondary" onClick={addState} disabled={!newState.trim()}><Plus className="size-4" aria-hidden /> Add stage</Button>
        </div>
      </Card>

      <Card className="p-5">
        <SectionHeader title="Actions" subtitle="The buttons that move a record between stages." action={<Button variant="secondary" onClick={addAction}><Plus className="size-4" aria-hidden /> Add action</Button>} />
        <ul className="space-y-2">
          {wf.transitions.map((t, i) => (
            <li key={i}>
              <details className="rounded-xl border border-line">
                <summary className="flex cursor-pointer flex-wrap items-center gap-1.5 px-3 py-2.5 text-sm">
                  <span className="font-semibold">{t.label}</span>
                  <span className="text-ink-500">{t.from.map(label).join(' / ')}</span>
                  <ArrowRight className="size-3.5 text-ink-500" aria-hidden />
                  <span>{label(t.to)}</span>
                  {t.approval && <span className="rounded-full bg-amber-50 px-2 text-xs text-amber-900">approval</span>}
                  {t.guard && <span className="text-xs text-ink-500">· only when {describeWel(t.guard, fields) ?? 'a formula holds'}</span>}
                </summary>
                <ActionEditor uid={`${uid}-t${i}`} t={t} wf={wf} fields={fields} askable={askable} phones={phones} names={names} onChange={(p) => editT(i, p)} onRemove={() => setWf({ ...wf, transitions: wf.transitions.filter((_, j) => j !== i) })} />
              </details>
            </li>
          ))}
        </ul>
      </Card>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void saveWorkflow(draft.stage, wf, fields, object)} disabled={!dirty || draft.busy}>{draft.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save changes</Button>
        <Button variant="secondary" onClick={() => setWf(initial)} disabled={!dirty}>Reset</Button>
        {itemId && <Button variant="secondary" onClick={() => void draft.unstage(itemId)}><Undo2 className="size-4" aria-hidden /> Undo draft changes</Button>}
      </div>
    </div>
  )
}

function ActionEditor({ uid, t, wf, fields, askable, phones, names, onChange, onRemove }: { uid: string; t: WorkflowTransition; wf: WorkflowDef; fields: FieldDef[]; askable: FieldDef[]; phones: { path: string; label: string }[]; names: string[]; onChange: (p: Partial<WorkflowTransition>) => void; onRemove: () => void }) {
  const a = t.approval
  const setStep = (j: number, p: Partial<NonNullable<typeof a>['steps'][number]>) => a && onChange({ approval: { ...a, steps: a.steps.map((s, k) => (k === j ? { ...s, ...p } : s)) } })
  return (
    <div className="space-y-3 border-t border-line p-3 text-sm">
      <div className="grid gap-3 sm:grid-cols-2">
        <Labelled label="Button text" htmlFor={`${uid}-l`}>
          <input id={`${uid}-l`} value={t.label} onChange={(e) => onChange({ label: e.target.value })} className={inputCls} />
        </Labelled>
        <Labelled label="Moves the record to" htmlFor={`${uid}-to`}>
          <select id={`${uid}-to`} value={t.to} onChange={(e) => onChange({ to: e.target.value })} className={inputCls}>
            {wf.states.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </Labelled>
      </div>
      <fieldset>
        <legend className="mb-1 font-medium">Offered at</legend>
        <div className="flex flex-wrap gap-x-3 gap-y-1">
          {wf.states.map((s) => (
            <label key={s.value} className="inline-flex items-center gap-1.5">
              <input type="checkbox" checked={t.from.includes(s.value)} onChange={(e) => { const from = e.target.checked ? [...t.from, s.value] : t.from.filter((x) => x !== s.value); if (from.length) onChange({ from }) }} className="size-4 accent-brand-600" />
              {s.label}
            </label>
          ))}
        </div>
      </fieldset>
      <div>
        <p className="mb-1 font-medium">Who can press it</p>
        <RoleChecks legend={`Who can press ${t.label}`} value={t.roles ?? []} onChange={(roles) => onChange({ roles: roles.length ? roles : undefined })} noneText="Anyone who can edit the record" />
      </div>
      <FieldChecks legend={`Fields asked for by ${t.label}`} fields={askable} value={t.required_fields ?? []} onChange={(v) => onChange({ required_fields: v.length ? v : undefined })} />
      <Toggle id={`${uid}-c`} checked={!!t.comment_required} onChange={(v) => onChange({ comment_required: v || undefined })} label="Ask for a comment" />
      <Toggle
        id={`${uid}-k`}
        checked={!!t.code_check}
        disabled={!t.code_check && !phones.length}
        onChange={(v) => onChange({ code_check: v ? { phone: phones[0].path, waive_roles: ['branch_manager', 'org_admin'] } : undefined })}
        label="Confirm with a code sent to the customer’s mobile"
        hint={phones.length || t.code_check ? 'The customer gets a 6-digit SMS and reads it out. It needs SMS on your MITHRA server.' : 'There is no mobile number here to send it to: add a mobile field, or a link to a customer.'}
      />
      {t.code_check && (
        <div className="space-y-2 rounded-xl bg-canvas/60 p-3">
          <Labelled label="Send it to" htmlFor={`${uid}-kp`}>
            <select id={`${uid}-kp`} value={t.code_check.phone} onChange={(e) => onChange({ code_check: { ...t.code_check!, phone: e.target.value } })} className={inputCls}>
              {!phones.some((x) => x.path === t.code_check!.phone) && <option value={t.code_check.phone}>{t.code_check.phone} (not found)</option>}
              {phones.map((x) => <option key={x.path} value={x.path}>{x.label}</option>)}
            </select>
          </Labelled>
          <div>
            <p className="mb-1 font-medium">Who can go on without the code, with a reason</p>
            <RoleChecks legend={`Who can go on without the code for ${t.label}`} value={t.code_check.waive_roles ?? []} onChange={(r) => onChange({ code_check: { ...t.code_check!, waive_roles: r.length ? r : undefined } })} noneText="Nobody: the work waits until the customer gives the code" />
          </div>
        </div>
      )}
      <div>
        <p className="mb-1 font-medium">Only offered when</p>
        <WelInput id={`${uid}-g`} value={t.guard ?? ''} onChange={(v) => onChange({ guard: v.trim() ? v : undefined })} fields={names} fieldDefs={fields} rows={1} />
        {t.guard && (
          <input aria-label="Message when it is not offered" value={t.guard_message ?? ''} onChange={(e) => onChange({ guard_message: e.target.value || undefined })} placeholder="Message when it is not offered (optional)" className={`${inputCls} mt-1.5`} />
        )}
      </div>
      <Toggle id={`${uid}-a`} checked={!!a} onChange={(v) => {
        const inProg = wf.states.find((s) => s.category === 'in_progress' && s.value !== t.to)
        onChange({ approval: v ? { pending_state: inProg?.value ?? t.from[0], reject_state: t.from[0], steps: [{ label: 'Approval', roles: ['branch_manager'] }] } : undefined })
      }} label="Needs approval" hint="The record waits in a stage while approvers decide; nobody approves their own request." />
      {a && (
        <div className="space-y-2 rounded-xl bg-canvas/60 p-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Labelled label="Waits in" htmlFor={`${uid}-p`}>
              <select id={`${uid}-p`} value={a.pending_state} onChange={(e) => onChange({ approval: { ...a, pending_state: e.target.value } })} className={inputCls}>
                {wf.states.filter((s) => s.category === 'in_progress').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Labelled>
            <Labelled label="If rejected, goes to" htmlFor={`${uid}-r`}>
              <select id={`${uid}-r`} value={a.reject_state} onChange={(e) => onChange({ approval: { ...a, reject_state: e.target.value } })} className={inputCls}>
                {wf.states.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
              </select>
            </Labelled>
          </div>
          {a.steps.length > 1 && (
            <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <legend className="mb-1 text-xs font-semibold text-ink-500">The steps run</legend>
              <label className="inline-flex items-center gap-1.5"><input type="radio" name={`${uid}-mode`} checked={(a.mode ?? 'sequence') === 'sequence'} onChange={() => onChange({ approval: { ...a, mode: undefined } })} className="accent-brand-600" /> One after another</label>
              <label className="inline-flex items-center gap-1.5"><input type="radio" name={`${uid}-mode`} checked={a.mode === 'together'} onChange={() => onChange({ approval: { ...a, mode: 'together' } })} className="accent-brand-600" /> All at once (everyone must approve; one rejection rejects)</label>
            </fieldset>
          )}
          <ol className="space-y-2">
            {a.steps.map((s, j) => (
              <li key={j} className="space-y-1.5 rounded-lg border border-line bg-surface p-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-ink-500">Step {j + 1}</span>
                  <input aria-label={`Approval step ${j + 1} name`} value={s.label} onChange={(e) => setStep(j, { label: e.target.value })} className={`${smallCls} w-44`} />
                  <RoleChecks legend={`Who approves step ${j + 1}`} value={s.roles} onChange={(roles) => roles.length && setStep(j, { roles })} />
                  <label className="inline-flex items-center gap-1.5"><span className="text-ink-500">within</span>
                    <input type="number" min={1} max={720} aria-label={`Step ${j + 1} deadline in hours`} value={s.sla_hours ?? ''} onChange={(e) => setStep(j, { sla_hours: e.target.value ? Math.max(1, Math.round(Number(e.target.value))) : undefined })} className={`${smallCls} w-20`} /> h
                  </label>
                  {a.steps.length > 1 && <button type="button" onClick={() => onChange({ approval: { ...a, steps: a.steps.filter((_, k) => k !== j) } })} aria-label={`Remove approval step ${j + 1}`} className="ml-auto rounded-lg p-1.5 text-ink-500 hover:text-status-overdue"><X className="size-4" aria-hidden /></button>}
                </div>
                {j > 0 && (
                  <div>
                    <p className="text-xs text-ink-500">Only needed when (leave empty: always)</p>
                    <WelInput id={`${uid}-w${j}`} value={s.when ?? ''} onChange={(v) => setStep(j, { when: v.trim() ? v : undefined })} fields={names} fieldDefs={fields} rows={1} />
                  </div>
                )}
              </li>
            ))}
          </ol>
          {a.steps.length < 5 && <Button variant="secondary" onClick={() => onChange({ approval: { ...a, steps: [...a.steps, { label: `Approval ${a.steps.length + 1}`, roles: ['org_admin'] }] } })}><Plus className="size-4" aria-hidden /> Add approval step</Button>}
        </div>
      )}
      <Button variant="secondary" onClick={onRemove} disabled={wf.transitions.length <= 1}><Trash2 className="size-4" aria-hidden /> Remove this action</Button>
    </div>
  )
}
