import { Languages, Loader2, Replace, Save } from 'lucide-react'
import { useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { type ComponentDef, type FieldDef, type ObjectDef, type WorkflowDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useMetadata } from '../../services/platform/metadataContext'
import { Page, PageTitle } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { papi } from '../../services/platform/api'
import { setRoleLabels, useRoleLabels } from '../../services/platform/roleLabels'
import { renameWord } from './naming'
import { syncStateField } from './workflowSteps'

const cellCls = 'w-full rounded-lg border border-line bg-surface px-2 py-1.5 text-sm'


/** Every label a person reads in one definition, renamed. API names and stored values never change. */
function renameDef(d: ComponentDef, f: (s: string) => string): ComponentDef {
  switch (d.type) {
    case 'object': return { ...d, label: f(d.label), plural_label: f(d.plural_label), ...(d.work ? { work: { ...d.work, noun: f(d.work.noun) } } : {}) }
    case 'field': return { ...d, label: f(d.label), ...(d.help_text ? { help_text: f(d.help_text) } : {}), ...(d.picklist_values ? { picklist_values: d.picklist_values.map((p) => ({ ...p, label: f(p.label) })) } : {}) }
    case 'workflow': return { ...d, label: f(d.label), states: d.states.map((s) => ({ ...s, label: f(s.label) })), transitions: d.transitions.map((t) => ({ ...t, label: f(t.label), ...(t.approval ? { approval: { ...t.approval, steps: t.approval.steps.map((s) => ({ ...s, label: f(s.label) })) } } : {}) })) }
    case 'form': case 'list_view': case 'validation_rule': case 'automation': case 'app': case 'report': return { ...d, label: f(d.label) } as ComponentDef
    case 'notification': return { ...d, label: f(d.label), title: f(d.title), body: f(d.body) }
  }
}

/**
 * Names & terms: call things what your organisation calls them. Rename record types, questions, choices, stages
 * and buttons, one by one or with a word swap across everything. Only labels change; API names and stored values
 * stay, so records, rules and integrations keep working.
 */
export function TermsPage() {
  const uid = useId()
  const { snap } = useMetadata()
  const draft = useDraft()
  const [params, setParams] = useSearchParams()
  const objects = working<ObjectDef>(snap, draft.items, 'object').filter((o) => o.status !== 'deleting').map((o) => o.def).sort((a, b) => a.label.localeCompare(b.label))
  const everything = (['object', 'field', 'workflow', 'form', 'list_view', 'validation_rule', 'automation', 'app'] as const).flatMap((t) => working<ComponentDef>(snap, draft.items, t).filter((x) => x.status !== 'deleting').map((x) => x.def))

  const [find, setFind] = useState('')
  const [repl, setRepl] = useState('')
  const swapped = find.trim() && repl.trim() ? everything.map((d) => ({ before: d, after: renameDef(d, (s) => renameWord(s, find, repl)) })).filter((x) => JSON.stringify(x.before) !== JSON.stringify(x.after)) : []
  const [done, setDone] = useState<string | null>(null)

  if (!objects.length)
    return (
      <Page>
        <PageTitle title="Names & terms" />
        <Card><EmptyState icon={Languages} title="Nothing to rename yet">Choose your industry or create a form first.</EmptyState></Card>
      </Page>
    )
  const o = objects.find((x) => x.api_name === params.get('object')) ?? objects[0]

  const swap = async () => {
    const n = swapped.length
    if (n && (await draft.stage(swapped.map((x) => x.after)))) {
      setDone(`Renamed ${n} item${n === 1 ? '' : 's'} in your draft: “${find.trim()}” is now “${repl.trim()}”. Publish to make it live.`)
      setFind('')
      setRepl('')
    }
  }

  return (
    <Page wide>
      <PageTitle title="Names & terms" subtitle="Call things what your teams call them. Only names change; everything keeps working." />
      <Card className="mb-4 p-5">
        <SectionHeader title="Swap a word everywhere" subtitle="For example Borrower → Customer, or Visit → Call." />
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-medium" htmlFor={`${uid}-f`}>Word<input id={`${uid}-f`} value={find} onChange={(e) => { setFind(e.target.value); setDone(null) }} className={`${inputCls} w-48`} /></label>
          <label className="text-sm font-medium" htmlFor={`${uid}-r`}>Becomes<input id={`${uid}-r`} value={repl} onChange={(e) => { setRepl(e.target.value); setDone(null) }} className={`${inputCls} w-48`} /></label>
          <Button onClick={() => void swap()} disabled={!swapped.length || draft.busy}>{draft.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Replace className="size-4" aria-hidden />} {swapped.length ? `Rename in ${swapped.length} place${swapped.length === 1 ? '' : 's'}` : 'Rename'}</Button>
        </div>
        <p aria-live="polite" className="mt-2 text-xs text-ink-500">
          {done ?? (find.trim() && repl.trim() ? (swapped.length ? `Changes: ${swapped.slice(0, 6).map((x) => x.after.label).join(', ')}${swapped.length > 6 ? '…' : ''}` : `“${find.trim()}” is not used as a word anywhere.`) : 'Whole words only; a capital stays a capital.')}
        </p>
      </Card>

      <RolesCard />

      <nav aria-label="Kinds of record" className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
        {objects.map((x) => (
          <button key={x.api_name} type="button" aria-current={x.api_name === o.api_name ? 'page' : undefined} onClick={() => setParams({ object: x.api_name }, { replace: true })} className={`shrink-0 rounded-xl px-3 py-1.5 text-sm font-medium ${x.api_name === o.api_name ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-700 ring-1 ring-line hover:bg-canvas'}`}>
            {x.plural_label}
          </button>
        ))}
      </nav>
      <ObjectTerms key={`${o.api_name}:${draft.items.length}:${draft.changesetId}`} object={o} />
    </Page>
  )
}

function ObjectTerms({ object }: { object: ObjectDef }) {
  const uid = useId()
  const { snap } = useMetadata()
  const draft = useDraft()
  const fields0 = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((x) => x.status !== 'deleting').map((x) => x.def)
  const wf0 = working<WorkflowDef>(snap, draft.items, 'workflow', object.api_name).find((x) => x.status !== 'deleting')?.def
  const [o, setO] = useState(object)
  const [fields, setFields] = useState(fields0)
  const [wf, setWf] = useState(wf0)
  const setField = (i: number, f: FieldDef) => setFields(fields.map((x, j) => (j === i ? f : x)))

  const changed: ComponentDef[] = []
  if (JSON.stringify(o) !== JSON.stringify(object)) changed.push(o)
  let outFields = fields
  if (wf && JSON.stringify(wf) !== JSON.stringify(wf0)) {
    changed.push(wf)
    // The state picklist shows the same names as the stages.
    outFields = fields.map((f) => (f.api_name === wf.state_field ? (syncStateField(f, wf) ?? f) : f))
  }
  outFields.forEach((f, i) => { if (JSON.stringify(f) !== JSON.stringify(fields0[i])) changed.push(f) })
  const blank = [o.label, o.plural_label, o.work?.noun ?? 'x', ...fields.map((f) => f.label), ...fields.flatMap((f) => f.picklist_values?.map((p) => p.label) ?? []), ...(wf ? [wf.label, ...wf.states.map((s) => s.label), ...wf.transitions.map((t) => t.label)] : [])].some((s) => !s.trim())

  const picklists = fields.map((f, i) => ({ f, i })).filter(({ f }) => f.picklist_values?.length && f.api_name !== wf?.state_field)

  return (
    <div className="space-y-4">
      <Card className="p-5">
        <SectionHeader title="What it is called" />
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm font-medium" htmlFor={`${uid}-l`}>One<input id={`${uid}-l`} value={o.label} onChange={(e) => setO({ ...o, label: e.target.value })} className={inputCls} /></label>
          <label className="text-sm font-medium" htmlFor={`${uid}-p`}>Many<input id={`${uid}-p`} value={o.plural_label} onChange={(e) => setO({ ...o, plural_label: e.target.value })} className={inputCls} /></label>
          {o.work && <label className="text-sm font-medium" htmlFor={`${uid}-w`}>In the field app (Today, My work)<input id={`${uid}-w`} value={o.work.noun} onChange={(e) => setO({ ...o, work: { ...o.work!, noun: e.target.value } })} className={inputCls} /></label>}
        </div>
      </Card>

      <Card className="p-5">
        <SectionHeader title="Questions" subtitle={`${fields.length} fields`} />
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {fields.map((f, i) => (
            <label key={f.api_name} className="text-xs text-ink-500">
              <span className="font-mono">{f.api_name}</span>
              <input aria-label={`Name of ${f.api_name}`} value={f.label} onChange={(e) => setField(i, { ...f, label: e.target.value })} className={cellCls} />
            </label>
          ))}
        </div>
      </Card>

      {picklists.length > 0 && (
        <Card className="p-5">
          <SectionHeader title="Choices" subtitle="The names people pick from. Answers already given keep their value." />
          <div className="space-y-4">
            {picklists.map(({ f, i }) => (
              <fieldset key={f.api_name}>
                <legend className="mb-1.5 text-sm font-medium">{f.label}</legend>
                <div className="grid gap-2 sm:grid-cols-3 lg:grid-cols-4">
                  {f.picklist_values!.map((p, k) => (
                    <input key={p.value} aria-label={`${f.label}: name of “${p.value}”`} value={p.label} onChange={(e) => setField(i, { ...f, picklist_values: f.picklist_values!.map((x, m) => (m === k ? { ...x, label: e.target.value } : x)) })} className={cellCls} />
                  ))}
                </div>
              </fieldset>
            ))}
          </div>
        </Card>
      )}

      {wf && (
        <Card className="p-5">
          <SectionHeader title="Stages and buttons" subtitle={wf.label} />
          <div className="grid gap-4 md:grid-cols-2">
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Stages</legend>
              <div className="space-y-1.5">
                {wf.states.map((s, k) => (
                  <input key={s.value} aria-label={`Name of stage “${s.value}”`} value={s.label} onChange={(e) => setWf({ ...wf, states: wf.states.map((x, m) => (m === k ? { ...x, label: e.target.value } : x)) })} className={cellCls} />
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Buttons</legend>
              <div className="space-y-1.5">
                {wf.transitions.map((t, k) => (
                  <input key={t.api_name} aria-label={`Text of button ${t.api_name}`} value={t.label} onChange={(e) => setWf({ ...wf, transitions: wf.transitions.map((x, m) => (m === k ? { ...x, label: e.target.value } : x)) })} className={cellCls} />
                ))}
              </div>
            </fieldset>
          </div>
        </Card>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => void draft.stage(changed)} disabled={!changed.length || blank || draft.busy}>{draft.busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Add {changed.length ? `${changed.length} new name${changed.length === 1 ? '' : 's'}` : 'new names'} to draft</Button>
        <Button variant="secondary" onClick={() => { setO(object); setFields(fields0); setWf(wf0) }} disabled={!changed.length}>Reset</Button>
        {blank && <span role="alert" className="text-sm text-status-overdue">Every name needs some text.</span>}
      </div>
    </div>
  )
}

const ROLES = ['field_officer', 'branch_manager', 'head_office', 'hr', 'org_admin'] as const
const ROLE_JOB: Record<(typeof ROLES)[number], string> = { field_officer: 'Does the field work', branch_manager: 'Manages a team', head_office: 'Runs every branch', hr: 'Looks after people and pay', org_admin: 'Sets up the organisation' }

/** The organisation's names for the roles. Saved at once (not a changeset): roles belong to people, not to configuration. */
function RolesCard() {
  const uid = useId()
  const current = useRoleLabels()
  const [names, setNames] = useState<Record<string, string> | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const shown = names ?? current
  const changed = !!names && ROLES.some((r) => names[r] !== current[r])
  const blank = ROLES.some((r) => !shown[r]?.trim())
  const save = async () => {
    setBusy(true)
    setMsg(null)
    try {
      const r = await papi<{ roles: Record<string, string> }>('/terms', { method: 'PUT', body: { roles: Object.fromEntries(ROLES.map((x) => [x, shown[x].trim()])) } })
      setRoleLabels(r.roles)
      setNames(null)
      setMsg({ ok: true, text: 'Saved. Everyone sees the new names now.' })
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'The names were not saved.' })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="mb-4 p-5">
      <SectionHeader title="Roles" subtitle="What your organisation calls its people. Permissions stay the same; the names change on every screen at once, without publishing." />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {ROLES.map((r) => (
          <label key={r} className="text-sm font-medium" htmlFor={`${uid}-${r}`}>
            {ROLE_JOB[r]}
            <input id={`${uid}-${r}`} value={shown[r]} maxLength={40} onChange={(e) => { setNames({ ...shown, [r]: e.target.value }); setMsg(null) }} className={inputCls} />
          </label>
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button onClick={() => void save()} disabled={!changed || blank || busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />} Save role names</Button>
        {blank && <span role="alert" className="text-sm text-status-overdue">Every role needs a name.</span>}
        {msg && <span role={msg.ok ? 'status' : 'alert'} className={`text-sm ${msg.ok ? 'text-green-800' : 'text-status-overdue'}`}>{msg.text}</span>}
      </div>
    </Card>
  )
}
