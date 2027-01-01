import { ClipboardList, FilePlus2, Loader2, Plus, X } from 'lucide-react'
import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { TEAM_OBJECT, toApiName, type AppDef, type FieldDef, type FormDef, type ListViewDef, type ObjectDef, type WorkflowDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { COLORS } from './colors'
import { useDraft, working } from './draft'
import { prefixFor } from './naming'
import { Labelled, Toggle, WorkingBadge } from './StudioShell'
import { useIndustry } from './useIndustry'
import { activityToWorkflow, findRecipe, recipesFor, slug } from './workflowSteps'

/** Every form of the organisation, by object, and a wizard that builds a custom form from questions. */
export function FormsPage() {
  const { snap } = useMetadata()
  const { items } = useDraft()
  const appNames = working<AppDef>(snap, items, 'app').map((a) => a.def.api_name)
  const [open, setOpen] = useState(false)
  useIndustry() // asked now, so the steps are ready when the dialog opens
  const objects = working<ObjectDef>(snap, items, 'object').filter((o) => o.status !== 'deleting').sort((a, b) => a.def.label.localeCompare(b.def.label))
  const forms = working<FormDef>(snap, items, 'form').filter((f) => f.status !== 'deleting')
  const fieldCount = (o: string) => working<FieldDef>(snap, items, 'field', o).filter((w) => w.status !== 'deleting').length

  return (
    <Page wide>
      <PageTitle
        title="Forms"
        subtitle="What field teams fill in. Answers show on phones, on the map and in reports."
        actions={<Button onClick={() => setOpen(true)}><FilePlus2 className="size-4" aria-hidden /> Create a custom form</Button>}
      />
      {objects.length === 0 ? (
        <Card><EmptyState icon={ClipboardList} title="No forms yet">Choose your industry in <Link to="/studio/templates" className="font-medium text-brand-700 hover:underline">Industry</Link>, or create a custom form.</EmptyState></Card>
      ) : (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {objects.map(({ def: o, status }) => {
              const own = forms.filter((f) => f.def.object === o.api_name)
              return (
                <li key={o.api_name} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <ObjectIcon icon={o.icon} color={o.color} />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 font-medium">{o.label} <WorkingBadge status={status} />{o.api_name.startsWith('c__') && <span className="rounded-full bg-violet-50 px-2 text-[11px] font-medium text-violet-700">Custom</span>}</span>
                    <span className="block text-xs text-ink-500">
                      {own.length ? own.map((f) => `${f.def.label} (${f.def.sections.reduce((n, s) => n + s.fields.length, 0)} questions)`).join(' · ') : 'Generated from its fields'} · {fieldCount(o.api_name)} fields
                    </span>
                  </span>
                  <Link to={`/studio/forms/${o.api_name}`} className="rounded-lg px-3 py-1.5 text-sm font-medium text-brand-700 ring-1 ring-line hover:bg-canvas">Edit form</Link>
                  <Link to={`/studio/objects/${o.api_name}?tab=fields`} className="rounded-lg px-3 py-1.5 text-sm font-medium text-ink-700 ring-1 ring-line hover:bg-canvas">Questions</Link>
                </li>
              )
            })}
          </ul>
        </Card>
      )}
      {open && <CustomFormDialog onClose={() => setOpen(false)} taken={objects.map((o) => o.def)} hasTeam={objects.some((o) => o.def.api_name === TEAM_OBJECT)} appNames={appNames} />}
    </Page>
  )
}

const KINDS = {
  text: 'Short answer',
  long_text: 'Long answer',
  number: 'Number',
  currency: 'Amount (₹)',
  percent: 'Percent',
  checkbox: 'Yes / no',
  date: 'Date',
  datetime: 'Date and time',
  picklist: 'Dropdown (pick one)',
  multi_picklist: 'Pick several (tick boxes)',
  phone: 'Phone',
  email: 'Email',
  geo_point: 'Location on the map',
  photo: 'Photos',
  signature: 'Signature',
} as const
type Kind = keyof typeof KINDS
type Question = { label: string; kind: Kind; required: boolean; options: string }
const isDropdown = (k: Kind) => k === 'picklist' || k === 'multi_picklist'

function CustomFormDialog({ onClose, taken, hasTeam, appNames }: { onClose: () => void; taken: ObjectDef[]; hasTeam: boolean; appNames: string[] }) {
  const uid = useId()
  const navigate = useNavigate()
  const { stage, busy } = useDraft()
  const recipes = recipesFor(useIndustry())
  const examples = recipes.examples
  const [label, setLabel] = useState('')
  const [titleLabel, setTitleLabel] = useState('Title')
  const [questions, setQuestions] = useState<Question[]>([{ label: '', kind: 'text', required: false, options: '' }])
  const [workOn, setWork] = useState(hasTeam)
  const work = workOn && hasTeam
  const [recipe, setRecipe] = useState('')
  const [tried, setTried] = useState(false)

  const api = toApiName(label)
  const problems: string[] = []
  if (!label.trim()) problems.push('Name the form.')
  else if (taken.some((o) => o.api_name === api || o.label.trim().toLowerCase() === label.trim().toLowerCase())) problems.push('Another form or object already has this name.')
  if (!titleLabel.trim()) problems.push('Name the title question.')
  const qs = questions.filter((q) => q.label.trim())
  const reserved = new Set(['c__name', 'c__assigned_to', 'c__due_date', 'c__location', 'c__stage'])
  const qApi = (q: Question) => toApiName(q.label)
  const apis = qs.map(qApi)
  if (apis.some((a) => reserved.has(a))) problems.push('A question uses a name kept for the form itself (Title, Assigned to, Due date, Location, Stage): rename it.')
  const asked = [titleLabel, ...qs.map((q) => q.label)].map((x) => x.trim().toLowerCase())
  if (new Set(apis).size !== apis.length || new Set(asked).size !== asked.length) problems.push('Two questions have the same name.')
  if (qs.some((q) => isDropdown(q.kind) && !q.options.split(',').some((x) => x.trim()))) problems.push('Give every dropdown its options, separated by commas.')

  const create = async () => {
    setTried(true)
    if (problems.length) return
    const L = label.trim()
    const plural = L.endsWith('s') ? L : `${L}s`
    const f = (p: Omit<FieldDef, 'type' | 'object' | 'unique' | 'constraints' | 'pii_class' | 'hot' | 'required'> & Partial<FieldDef>): FieldDef => ({ type: 'field', object: api, unique: false, constraints: {}, pii_class: 'none', hot: false, required: false, ...p })
    const fields: FieldDef[] = [f({ api_name: 'c__name', label: titleLabel.trim(), datatype: 'text', required: true, hot: true })]
    if (work) {
      fields.push(f({ api_name: 'c__assigned_to', label: 'Assigned to', datatype: 'lookup', lookup_object: TEAM_OBJECT, required: true }))
      fields.push(f({ api_name: 'c__due_date', label: 'Due date', datatype: 'date', required: true, hot: true }))
    }
    const geo = work || qs.some((q) => q.kind === 'geo_point')
    if (work) fields.push(f({ api_name: 'c__location', label: 'Location', datatype: 'geo_point', help_text: 'Pick the point on the Mappls map.' }))
    for (const q of qs)
      fields.push(f({
        api_name: qApi(q), label: q.label.trim(), datatype: q.kind, required: q.kind === 'checkbox' ? false : q.required,
        ...(q.kind === 'photo' ? { capture: { max: 5 } } : {}),
        ...(isDropdown(q.kind) ? { picklist_values: [...new Set(q.options.split(',').map((x) => x.trim()).filter(Boolean))].map((v) => ({ value: v, label: v })) } : {}),
      }))
    const object: ObjectDef = {
      type: 'object', api_name: api, label: L, plural_label: plural, key_prefix: prefixFor(L, taken.map((o) => o.key_prefix)), name_field: 'c__name',
      icon: 'clipboard-check', color: COLORS[taken.length % COLORS.length], behaviors: { location_aware: geo, trackable_history: true },
      ...(work ? { work: { noun: L, assignee_field: 'c__assigned_to', due_field: 'c__due_date', location_fields: ['c__location'] } } : {}),
    }
    const r = findRecipe(recipe)
    const wf: WorkflowDef | null = r ? activityToWorkflow(r.activity, { object: api, api_name: `c__${slug(L)}_flow`.slice(0, 43), label: `${L} stages`, state_field: 'c__stage' }) : null
    if (wf) fields.push(f({ api_name: 'c__stage', label: 'Stage', datatype: 'picklist', hot: true, picklist_values: wf.states.map((s) => ({ value: s.value, label: s.label })) }))
    const form: FormDef = { type: 'form', object: api, api_name: 'c__main_form', label: `${L} form`, sections: [{ id: 'main', label: 'Details', columns: 2, fields: fields.filter((x) => x.api_name !== 'c__stage').map((x) => ({ field: x.api_name })) }] }
    const view: ListViewDef = { type: 'list_view', object: api, api_name: 'c__all', label: `All ${plural.toLowerCase()}`, columns: ['c__name', ...fields.filter((x) => x.api_name !== 'c__name' && !['geo_point', 'long_text', 'photo', 'signature'].includes(x.datatype)).slice(0, 4).map((x) => x.api_name)], sort: { field: 'c__name', dir: 'asc' }, default_view: 'table' }
    // Its own tile in the field app, so teams can open it from the home screen.
    const base = `c__${slug(L)}`.slice(0, 36)
    let appApi = `${base}_app`
    for (let i = 2; appNames.includes(appApi); i++) appApi = `${base}_app${i}`
    const app: AppDef = { type: 'app', api_name: appApi, label: plural, description: `Custom form: ${L}`, objects: [api], icon: 'clipboard-check', color: object.color }
    if (await stage([object, ...fields, ...(wf ? [wf] : []), form, view, app])) {
      onClose()
      navigate(`/studio/forms/${api}`)
    }
  }

  const editQ = (i: number, p: Partial<Question>) => setQuestions(questions.map((q, j) => (j === i ? { ...q, ...p } : q)))
  return (
    <Dialog
      open
      wide
      onClose={onClose}
      title="Create a custom form"
      description="Ask what you need; MITHRA builds the form, its list and its tile in the field app. Nothing goes live until you publish."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={() => void create()} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Save form</Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Form name" htmlFor={`${uid}-n`} hint="What one filled-in form is called, e.g. Shop audit, Site survey.">
            <input id={`${uid}-n`} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} autoFocus />
          </Labelled>
          <Labelled label="Title question" htmlFor={`${uid}-t`} hint="Names each entry in lists and on the map.">
            <input id={`${uid}-t`} value={titleLabel} onChange={(e) => setTitleLabel(e.target.value)} className={inputCls} />
          </Labelled>
        </div>
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">Questions</legend>
          <ol className="space-y-2">
            {questions.map((q, i) => (
              <li key={i} className="flex flex-wrap items-center gap-2 rounded-xl border border-line p-2.5">
                <span className="w-5 text-xs font-semibold text-ink-500">{i + 1}</span>
                <input aria-label={`Question ${i + 1}`} value={q.label} onChange={(e) => editQ(i, { label: e.target.value })} placeholder={`e.g. ${examples[i % examples.length]}`} className="min-w-44 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />
                <select aria-label={`Question ${i + 1} answer type`} value={q.kind} onChange={(e) => editQ(i, { kind: e.target.value as Kind })} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm">
                  {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                {q.kind !== 'checkbox' && <label className="inline-flex items-center gap-1.5 text-sm"><input type="checkbox" checked={q.required} onChange={(e) => editQ(i, { required: e.target.checked })} className="size-4 accent-brand-600" /> Required</label>}
                <button type="button" onClick={() => setQuestions(questions.filter((_, j) => j !== i))} disabled={questions.length === 1} aria-label={`Remove question ${i + 1}`} className="rounded-lg p-1.5 text-ink-500 hover:bg-canvas hover:text-status-overdue disabled:opacity-30"><X className="size-4" aria-hidden /></button>
                {isDropdown(q.kind) && <input aria-label={`Question ${i + 1} options`} value={q.options} onChange={(e) => editQ(i, { options: e.target.value })} placeholder="Options, separated by commas: Good, Low, Empty" className="ml-7 w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm" />}
              </li>
            ))}
          </ol>
          <Button variant="secondary" className="mt-2" onClick={() => setQuestions([...questions, { label: '', kind: 'text', required: false, options: '' }])}><Plus className="size-4" aria-hidden /> Add question</Button>
        </fieldset>
        <Toggle id={`${uid}-w`} checked={work} onChange={setWork} label="Field teams are sent to do it" hint={hasTeam ? 'Adds Assigned to, Due date and Location, so it appears in Today, My work, the map and the Team view.' : 'Needs your field team list, which comes with your industry.'} />
        <Labelled label="Steps it goes through" htmlFor={`${uid}-r`} hint="You can change the steps later under Workflows & rules.">
          <select id={`${uid}-r`} value={recipe} onChange={(e) => setRecipe(e.target.value)} className={inputCls}>
            <option value="">No steps: just a form</option>
            {recipes.industry && <optgroup label={`For ${recipes.industry.label.toLowerCase()}`}>{recipes.industry.recipes.map((r) => <option key={r.id} value={r.id}>{r.label}: {r.hint}</option>)}</optgroup>}
            <optgroup label={recipes.industry ? 'General' : 'Ready-made steps'}>{recipes.general.map((r) => <option key={r.id} value={r.id}>{r.label}: {r.hint}</option>)}</optgroup>
          </select>
        </Labelled>
        {tried && problems.length > 0 && (
          <ul role="alert" className="list-disc rounded-xl bg-red-50 py-3 pr-4 pl-8 text-sm text-status-overdue">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
        )}
      </div>
    </Dialog>
  )
}
