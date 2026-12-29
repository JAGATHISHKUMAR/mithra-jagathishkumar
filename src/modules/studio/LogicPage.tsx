import { Eye, GitBranch, Loader2, Pencil, Plus, ShieldCheck, Workflow, Zap } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { AutomationDef, FieldDef, FormDef, ObjectDef, ValidationRuleDef, WorkflowDef } from '../../../shared/metadata.ts'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle } from '../records/PlatformNotice'
import { triggerText, useRoleLabels } from './automationText'
import { SuggestionsPanel } from './SuggestionsPanel'
import { describeWel } from './conditions'
import { useDraft, working } from './draft'
import { WorkingBadge } from './StudioShell'

type Switches = Record<string, boolean>

/**
 * The organisation's logic in one place, in plain words: the steps work goes through, what happens automatically,
 * what is checked before saving, and which questions appear only sometimes. Everything a module brings is here to
 * change, switch off or extend, the same as logic the admin builds.
 */
export function LogicPage() {
  const { snap } = useMetadata()
  const draft = useDraft()
  useRoleLabels()
  const [params, setParams] = useSearchParams()
  const objects = working<ObjectDef>(snap, draft.items, 'object').filter((o) => o.status !== 'deleting').map((o) => o.def).sort((a, b) => a.label.localeCompare(b.label))
  const all = {
    wf: working<WorkflowDef>(snap, draft.items, 'workflow').filter((x) => x.status !== 'deleting'),
    autos: working<AutomationDef>(snap, draft.items, 'automation').filter((x) => x.status !== 'deleting'),
    rules: working<ValidationRuleDef>(snap, draft.items, 'validation_rule').filter((x) => x.status !== 'deleting'),
    forms: working<FormDef>(snap, draft.items, 'form').filter((x) => x.status !== 'deleting'),
  }
  const count = (o: string) => all.wf.filter((x) => x.def.object === o).length + all.autos.filter((x) => x.def.object === o).length + all.rules.filter((x) => x.def.object === o).length
  const sel = objects.find((o) => o.api_name === params.get('object')) ?? [...objects].sort((a, b) => count(b.api_name) - count(a.api_name))[0]

  const [switches, setSwitches] = useState<Switches>({})
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    // When the switches cannot load they stay unknown; the rest of the page still works.
    papi<{ automations: { key: string; on: boolean }[] }>('/automations', { signal: ctrl.signal }).then((r) => setSwitches(Object.fromEntries(r.automations.map((a) => [a.key, a.on]))), () => undefined)
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  const flip = async (key: string, on: boolean) => {
    setBusyKey(key)
    setError(null)
    try {
      await papi(`/automations/${encodeURIComponent(key)}/switch`, { method: 'POST', body: { on, reason: on ? undefined : 'Switched off in Workflows & rules' } })
      setAttempt((x) => x + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The switch did not change.')
    } finally {
      setBusyKey(null)
    }
  }

  if (!objects.length)
    return (
      <Page wide>
        <PageTitle title="Workflows & rules" />
        <Card><EmptyState icon={Workflow} title="No rules yet">Choose your industry in <Link to="/studio/templates" className="font-medium text-brand-700 hover:underline">Industry</Link>: its workflows, automations and checks arrive with it.</EmptyState></Card>
      </Page>
    )

  const o = sel
  const fields = working<FieldDef>(snap, draft.items, 'field', o.api_name).filter((x) => x.status !== 'deleting').map((x) => x.def)
  const label = (f: string) => fields.find((x) => x.api_name === f)?.label ?? f
  const say = (src?: string) => describeWel(src, fields) ?? (src ? <Formula src={src} /> : null)
  const wf = all.wf.find((x) => x.def.object === o.api_name)
  const autos = all.autos.filter((x) => x.def.object === o.api_name)
  const rules = all.rules.filter((x) => x.def.object === o.api_name)
  const visibility = all.forms.filter((x) => x.def.object === o.api_name).flatMap((f) => f.def.sections.flatMap((s) => s.fields.filter((p) => p.visible_when).map((p) => ({ form: f.def.label, field: p.field, when: p.visible_when! }))))
  const edit = (tab: string) => `/studio/objects/${o.api_name}?tab=${tab}`
  const stLabel = (s: string) => wf?.def.states.find((x) => x.value === s)?.label ?? s

  const toggleRule = (r: ValidationRuleDef) => void draft.stage({ ...r, active: !r.active })

  return (
    <Page wide>
      <PageTitle title="Workflows & rules" subtitle="How work moves and what happens by itself, for each kind of record." />
      <nav aria-label="Kinds of record" className="mb-4 flex gap-1.5 overflow-x-auto pb-1">
        {objects.map((x) => (
          <button key={x.api_name} type="button" aria-current={x.api_name === o.api_name ? 'page' : undefined} onClick={() => setParams({ object: x.api_name }, { replace: true })} className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-sm font-medium ${x.api_name === o.api_name ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-700 ring-1 ring-line hover:bg-canvas'}`}>
            {x.plural_label}
            <span className={`rounded-full px-1.5 text-xs ${x.api_name === o.api_name ? 'bg-white/20' : 'bg-canvas text-ink-500'}`}>{count(x.api_name)}</span>
          </button>
        ))}
      </nav>
      <SuggestionsPanel objectLabel={(api) => objects.find((x) => x.api_name === api)?.label ?? api} />
      {error && <p role="alert" className="mb-3 rounded-xl bg-red-50 px-4 py-2.5 text-sm text-status-overdue">{error}</p>}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="p-5">
          <SectionHeader title="Steps of the work" subtitle={wf ? wf.def.label : 'No steps yet'} action={<Link to={edit('workflow')} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{wf ? <><Pencil className="size-3.5" aria-hidden /> Change steps</> : <><Plus className="size-3.5" aria-hidden /> Set up steps</>}</Link>} />
          {wf ? (
            <>
              <ol className="flex flex-wrap items-center gap-1.5 text-sm" aria-label="Stages">
                {wf.def.states.map((s) => (
                  <li key={s.value} className={`rounded-full px-2.5 py-0.5 ${s.category === 'closed' ? 'bg-green-50 text-green-800' : s.category === 'open' ? 'bg-brand-50 text-brand-700' : 'bg-amber-50 text-amber-900'}`}>{s.label}</li>
                ))}
              </ol>
              <ul className="mt-3 space-y-1 text-sm text-ink-700">
                {wf.def.transitions.map((t) => (
                  <li key={t.api_name}>
                    <span className="font-medium text-ink-900">{t.label}</span>: {t.from.map(stLabel).join(' / ')} → {stLabel(t.to)}
                    {t.approval ? `, approved by ${t.approval.steps.length} step${t.approval.steps.length > 1 ? 's' : ''}` : ''}
                    {t.required_fields?.length ? `, asks for ${t.required_fields.map(label).join(', ')}` : ''}
                    {t.code_check ? ', confirmed with a code sent to the customer’s mobile' : ''}
                    {t.guard ? <>, only when {say(t.guard)}</> : null}
                  </li>
                ))}
              </ul>
              <div className="mt-2"><WorkingBadge status={wf.status} /></div>
            </>
          ) : (
            <p className="text-sm text-ink-500">{o.plural_label} have no stages. Describe the steps of the work and MITHRA builds the buttons and approvals.</p>
          )}
        </Card>

        <Card className="p-5">
          <SectionHeader title="Happens automatically" subtitle={`${autos.length} automation${autos.length === 1 ? '' : 's'}`} action={<Link to={edit('automations')} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Plus className="size-3.5" aria-hidden /> Add</Link>} />
          {autos.length ? (
            <ul className="divide-y divide-line">
              {autos.map((a) => {
                const on = switches[a.key]
                return (
                  <li key={a.key} className="flex items-start gap-3 py-2.5 text-sm">
                    <Zap className="mt-0.5 size-4 shrink-0 text-amber-600" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2 font-medium">{a.def.label} <WorkingBadge status={a.status} /></span>
                      <span className="block text-ink-700">{triggerText(a.def, wf?.def)}{a.def.condition ? <>, if {say(a.def.condition)}</> : ''}.</span>
                      <span className="block text-xs text-ink-500">Then: {a.def.actions.map((x) => (x.type === 'add_note' ? 'add a note' : x.type === 'update_record' ? `set ${Object.keys(x.values).map(label).join(', ')}` : x.type === 'create_record' ? `create a ${objects.find((y) => y.api_name === x.object)?.label.toLowerCase() ?? x.object}` : x.type === 'notify' ? `send “${(snap?.notifications?.[a.def.object] ?? []).find((n) => n.api_name === x.notification)?.label ?? x.notification}”` : x.type === 'webhook' ? `send to ${x.endpoint}` : `press “${wf?.def.transitions.find((t) => t.api_name === x.transition)?.label ?? x.transition}”`)).join(', then ')}</span>
                    </span>
                    {a.status === 'new' ? (
                      <span className="text-xs text-ink-500">Publish to run</span>
                    ) : on === undefined ? null : (
                      <label className="inline-flex shrink-0 items-center gap-1.5 text-xs">
                        {busyKey === a.key ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                        <input type="checkbox" role="switch" checked={on} disabled={busyKey === a.key} onChange={(e) => void flip(a.key, e.target.checked)} className="size-4 accent-brand-600" aria-label={`${a.def.label}: ${on ? 'on' : 'off'}`} />
                        {on ? 'On' : 'Off'}
                      </label>
                    )}
                  </li>
                )
              })}
            </ul>
          ) : (
            <p className="text-sm text-ink-500">Nothing happens by itself yet. Add an automation: when a record is created, changed, reaches a stage or on a schedule.</p>
          )}
        </Card>

        <Card className="p-5">
          <SectionHeader title="Checked before saving" subtitle={`${rules.length} rule${rules.length === 1 ? '' : 's'}`} action={<Link to={edit('rules')} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Plus className="size-3.5" aria-hidden /> Add</Link>} />
          {rules.length ? (
            <ul className="divide-y divide-line">
              {rules.map((r) => (
                <li key={r.key} className="flex items-start gap-3 py-2.5 text-sm">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2 font-medium">{r.def.label} <WorkingBadge status={r.status} /></span>
                    <span className="block text-ink-700">Stops saving when {say(r.def.error_when)}.</span>
                    <span className="block text-xs text-ink-500">Says: “{r.def.message}”</span>
                  </span>
                  <label className="inline-flex shrink-0 items-center gap-1.5 text-xs">
                    <input type="checkbox" role="switch" checked={r.def.active} disabled={draft.busy} onChange={() => toggleRule(r.def)} className="size-4 accent-brand-600" aria-label={`${r.def.label}: ${r.def.active ? 'on' : 'off'}`} />
                    {r.def.active ? 'On' : 'Off'}
                  </label>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-500">No checks. Add a rule to stop a record being saved with wrong or missing answers.</p>
          )}
        </Card>

        <Card className="p-5">
          <SectionHeader title="Questions asked only sometimes" subtitle={`${visibility.length} conditional question${visibility.length === 1 ? '' : 's'}`} action={<Link to={edit('form')} className="inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><Pencil className="size-3.5" aria-hidden /> Edit form</Link>} />
          {visibility.length ? (
            <ul className="divide-y divide-line">
              {visibility.map((v) => (
                <li key={`${v.form}.${v.field}`} className="flex items-start gap-3 py-2.5 text-sm">
                  <Eye className="mt-0.5 size-4 shrink-0 text-violet-700" aria-hidden />
                  <span><span className="font-medium">{label(v.field)}</span> appears when {say(v.when)}.</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-ink-500">Every question is always shown. In the form, give a question a condition to ask it only when it applies.</p>
          )}
        </Card>
      </div>
      <p className="mt-4 flex items-center gap-2 text-xs text-ink-500">
        <ObjectIcon icon={o.icon} color={o.color} size="sm" />
        <GitBranch className="size-3.5" aria-hidden /> Changes wait in your draft until you publish them. Switching an automation on or off takes effect at once.
      </p>
    </Page>
  )
}

/** A condition too complex to say in words: named plainly, with the formula one click away. */
function Formula({ src }: { src: string }) {
  return (
    <details className="inline">
      <summary className="inline cursor-pointer text-brand-700 hover:underline">a custom formula holds</summary>
      <code className="mt-1 block break-words rounded bg-canvas px-2 py-1 text-xs">{src}</code>
    </details>
  )
}
