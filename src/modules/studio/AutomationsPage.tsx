import { fieldsOf } from '../../../shared/metadata.ts'
import { describeWel } from './conditions'
import { AlertTriangle, CheckCircle2, CircleSlash, Loader2, PauseCircle, PlayCircle, RotateCcw, XCircle, Zap } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, useSearchParams, useNavigate } from 'react-router'
import type { AutomationDef } from '../../../shared/metadata.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { triggerText } from './automationText'
import { Labelled } from './StudioShell'

type Status = 'succeeded' | 'failed' | 'skipped' | 'halted' | 'deferred'
type Summary = {
  key: string
  definition: AutomationDef
  object_label: string
  on: boolean
  switched: { by: string; at: string; reason: string | null } | null
  today: Partial<Record<Status, number>>
  budget_used: number
  budget_ratio: number
  needs_attention: number
  last_run_at: string | null
}
type Overview = { budget: { per_automation: number; per_organisation: number; organisation_used_today: number; max_depth: number }; automations: Summary[] }
type Run = {
  id: string
  automation: string
  label: string
  trigger: string
  event_kind: string
  event_meta: Record<string, unknown> | null
  object: string
  object_label: string
  record_id: string | null
  chain: { automation: string; record_id: string }[]
  depth: number
  status: Status
  condition_result: boolean | null
  steps: { label: string; status: 'done' | 'failed' | 'undone' | 'not_run'; detail?: string; error?: string }[]
  error: string | null
  started_by: { id: string; name: string }
  started_at: string
  duration_ms: number
  replay_of: string | null
  replayed_by_run: string | null
  replayable: boolean
}

const STATUS: Record<Status, { label: string; cls: string; icon: typeof CheckCircle2 }> = {
  succeeded: { label: 'Ran', cls: 'bg-green-50 text-green-800', icon: CheckCircle2 },
  failed: { label: 'Failed', cls: 'bg-red-50 text-status-overdue', icon: XCircle },
  skipped: { label: 'Skipped', cls: 'bg-canvas text-ink-500', icon: CircleSlash },
  halted: { label: 'Halted', cls: 'bg-red-50 text-status-overdue', icon: AlertTriangle },
  deferred: { label: 'Over budget', cls: 'bg-amber-50 text-amber-900', icon: PauseCircle },
}
const STEP: Record<string, string> = { done: 'Done', failed: 'Failed', undone: 'Undone', not_run: 'Not run' }

function StatusPill({ status }: { status: Status }) {
  const s = STATUS[status]
  return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${s.cls}`}><s.icon className="size-3.5" aria-hidden /> {s.label}</span>
}

/** Every automation, its kill switch, today's runs and budget (Bible §12.3–12.4). */
export function AutomationsPage() {
  const { snap } = useMetadata()
  const navigate = useNavigate()
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [switching, setSwitching] = useState<Summary | null>(null)
  const toast = useToast()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Overview>('/automations', { signal: ctrl.signal }).then((d) => { setData(d); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  const switchOn = async (a: Summary) => {
    try {
      await papi(`/automations/${encodeURIComponent(a.key)}/switch`, { method: 'POST', body: { on: true } })
      toast.show(`${a.definition.label} is on.`)
      setAttempt((x) => x + 1)
    } catch (e) {
      setError(e)
    }
  }

  return (
    <Page wide>
      <PageTitle
        title="Automation activity"
        subtitle="What ran today and what needs your attention."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="new-automation">New automation for</label>
            <select id="new-automation" value="" onChange={(e) => e.target.value && navigate(`/studio/objects/${e.target.value}?tab=automations`)} className="rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium">
              <option value="">New automation for…</option>
              {Object.values(snap?.objects ?? {}).sort((a, b) => a.label.localeCompare(b.label)).map((o) => <option key={o.api_name} value={o.api_name}>{o.label}</option>)}
            </select>
            <ButtonLink variant="secondary" to="/studio/automations/runs">Run log</ButtonLink>
          </div>
        }
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => setAttempt((x) => x + 1)} /></div> : null}
      {!data && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {data && (
        <>
          <p className="mb-4 text-sm text-ink-500">
            <span title={`Each automation may run ${data.budget.per_automation} times a day; past that, runs wait in the log to be replayed. Chains of automations stop after ${data.budget.max_depth} steps.`}>Today: {data.budget.organisation_used_today} of {data.budget.per_organisation.toLocaleString('en-IN')} runs used.</span>
          </p>
          {data.automations.length === 0 ? (
            <EmptyState icon={Zap} title="No automations yet">
              Create one in <Link to="/studio/logic" className="font-medium text-brand-700 hover:underline">Workflows & rules</Link>. It starts when you publish.
            </EmptyState>
          ) : (
            <ul className="grid gap-3 lg:grid-cols-2">
              {data.automations.map((a) => {
                const wf = snap?.workflows?.[a.definition.object]
                const warn = a.budget_ratio >= 0.8
                return (
                  <li key={a.key}>
                    <Card className={`flex h-full flex-col p-4 ${a.on ? '' : 'bg-canvas'}`}>
                      <div className="flex flex-wrap items-start gap-2">
                        <div className="min-w-0 flex-1">
                          <h2 className="flex flex-wrap items-center gap-2 font-semibold">
                            {a.definition.label}
                            {a.on ? <span className="rounded-full bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">On</span> : <span className="rounded-full bg-ink-900 px-2 py-0.5 text-xs font-medium text-white">Off</span>}
                          </h2>
                          <p className="text-xs text-ink-500">{a.object_label} · {triggerText(a.definition, wf)}</p>
                        </div>
                        {a.on ? (
                          <Button variant="secondary" className="!py-1.5" onClick={() => setSwitching(a)}><PauseCircle className="size-4" aria-hidden /> Switch off</Button>
                        ) : (
                          <Button className="!py-1.5" onClick={() => void switchOn(a)}><PlayCircle className="size-4" aria-hidden /> Switch on</Button>
                        )}
                      </div>
                      {!a.on && a.switched && <p className="mt-2 text-xs text-ink-700">Switched off by {a.switched.by}, {formatDateTime(a.switched.at)}{a.switched.reason ? `: “${a.switched.reason}”` : ''}. Nothing runs until it is on again.</p>}
                      {a.definition.condition && <p className="mt-2 truncate text-xs text-ink-700">Only if {describeWel(a.definition.condition, snap ? fieldsOf(snap, a.definition.object) : []) ?? 'its condition is met'}</p>}
                      <dl className="mt-3 grid grid-cols-3 gap-2 text-center text-xs">
                        <div className="rounded-lg bg-canvas p-2"><dt className="text-ink-500">Ran today</dt><dd className="text-base font-semibold tabular-nums">{a.today.succeeded ?? 0}</dd></div>
                        <div className="rounded-lg bg-canvas p-2"><dt className="text-ink-500">Skipped</dt><dd className="text-base font-semibold tabular-nums">{a.today.skipped ?? 0}</dd></div>
                        <div className={`rounded-lg p-2 ${a.needs_attention ? 'bg-red-50' : 'bg-canvas'}`}><dt className="text-ink-500">Needs attention</dt><dd className={`text-base font-semibold tabular-nums ${a.needs_attention ? 'text-status-overdue' : ''}`}>{a.needs_attention}</dd></div>
                      </dl>
                      <div className="mt-3">
                        <div className="mb-1 flex justify-between text-xs text-ink-500">
                          <span>Today’s budget</span>
                          <span className={`tabular-nums ${warn ? 'font-semibold text-amber-900' : 'text-ink-900'}`}>{a.budget_used} / {data.budget.per_automation}</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-brand-100" role="progressbar" aria-label={`${a.definition.label}: today’s budget`} aria-valuenow={Math.round(a.budget_ratio * 100)} aria-valuemin={0} aria-valuemax={100}>
                          <div className={`h-full rounded-full ${warn ? 'bg-amber-500' : 'bg-brand-600'}`} style={{ width: `${Math.min(100, Math.round(a.budget_ratio * 100))}%` }} />
                        </div>
                        {warn && <p className="mt-1 text-xs text-amber-900">Over 80% of today’s budget. Check the condition is not too broad.</p>}
                      </div>
                      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                        <Link className="font-medium text-brand-700 hover:underline" to={`/studio/automations/runs?automation=${encodeURIComponent(a.key)}`}>Runs</Link>
                        {a.needs_attention > 0 && <Link className="font-medium text-status-overdue hover:underline" to={`/studio/automations/runs?automation=${encodeURIComponent(a.key)}&status=attention`}>Review {a.needs_attention} to replay</Link>}
                        <Link className="font-medium text-brand-700 hover:underline" to={`/studio/objects/${a.definition.object}?tab=automations`}>Edit</Link>
                        <span className="ml-auto text-xs text-ink-500">{a.last_run_at ? `Last run ${formatDateTime(a.last_run_at)}` : 'Not run yet'}</span>
                      </p>
                    </Card>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}
      {switching && <SwitchOffDialog a={switching} onClose={() => setSwitching(null)} onDone={() => { setSwitching(null); setAttempt((x) => x + 1) }} />}
    </Page>
  )
}

function SwitchOffDialog({ a, onClose, onDone }: { a: Summary; onClose: () => void; onDone: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [reason, setReason] = useState('')
  const [tried, setTried] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const submit = async () => {
    setTried(true)
    if (!reason.trim()) return
    setBusy(true)
    try {
      await papi(`/automations/${encodeURIComponent(a.key)}/switch`, { method: 'POST', body: { on: false, reason: reason.trim() } })
      toast.show(`${a.definition.label} is off.`)
      onDone()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Switch off ${a.definition.label}?`}
      description="It stops at once, for everyone, without publishing. Its configuration stays as published. Switch it on again here."
      footer={<><Button variant="secondary" onClick={onClose}>Keep it on</Button><Button onClick={() => void submit()} disabled={busy}><PauseCircle className="size-4" aria-hidden /> Switch off</Button></>}
    >
      {error ? <div className="mb-3"><PlatformErrorNotice error={error} /></div> : null}
      <Labelled label="Why" htmlFor={`${uid}-r`} error={tried && !reason.trim() ? 'Say why; it goes in the audit log.' : undefined}>
        <input id={`${uid}-r`} autoFocus value={reason} maxLength={300} onChange={(ev) => setReason(ev.target.value)} className={inputCls} placeholder="It created duplicate follow-ups" />
      </Labelled>
    </Dialog>
  )
}

const FILTERS = [
  { id: '', label: 'All' },
  { id: 'attention', label: 'Needs attention' },
  { id: 'acted', label: 'Ran or failed' },
  { id: 'skipped', label: 'Skipped' },
]

/** Every execution with its trigger, condition, steps and chain; failed and over-budget runs can be replayed. */
export function AutomationRunsPage() {
  const { snap } = useMetadata()
  const [params, setParams] = useSearchParams()
  const automation = params.get('automation') ?? ''
  const status = params.get('status') ?? ''
  const [runs, setRuns] = useState<Run[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [replaying, setReplaying] = useState<string | null>(null)
  const toast = useToast()
  const uid = useId()
  useEffect(() => {
    const ctrl = new AbortController()
    const q = new URLSearchParams({ limit: '200', ...(automation ? { automation } : {}), ...(status ? { status } : {}) })
    papi<{ runs: Run[] }>(`/automations/runs?${q}`, { signal: ctrl.signal }).then((r) => { setRuns(r.runs); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [automation, status, attempt])
  const all = Object.values(snap?.automations ?? {}).flat()
  const set = (k: string, v: string) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n }, { replace: true })

  const replay = async (r: Run) => {
    setReplaying(r.id)
    try {
      const { run } = await papi<{ run: Run }>(`/automations/runs/${r.id}/replay`, { method: 'POST' })
      toast.show(run.status === 'succeeded' ? `${r.label}: replayed and ran.` : `${r.label}: replayed, ${STATUS[run.status].label.toLowerCase()}.`)
      setAttempt((x) => x + 1)
    } catch (e) {
      setError(e)
    } finally {
      setReplaying(null)
    }
  }

  return (
    <Page wide>
      <Link to="/studio/automations" className="mb-3 inline-flex text-sm font-medium text-brand-700 hover:underline">← Automations</Link>
      <PageTitle title="Automation run log" subtitle="Each run: what started it and what each step did." />
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Labelled label="Automation" htmlFor={`${uid}-a`}>
          <select id={`${uid}-a`} value={automation} onChange={(e) => set('automation', e.target.value)} className={`${inputCls} min-w-56`}>
            <option value="">All automations</option>
            {all.map((a) => <option key={`${a.object}.${a.api_name}`} value={`${a.object}.${a.api_name}`}>{a.label}</option>)}
          </select>
        </Labelled>
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {FILTERS.map((f) => (
            <button key={f.id} aria-pressed={status === f.id} onClick={() => set('status', f.id)} className={`rounded-full px-3 py-1.5 text-sm font-medium ${status === f.id ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-white text-ink-700 ring-1 ring-line hover:bg-canvas'}`}>{f.label}</button>
          ))}
        </div>
      </div>
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} onRetry={() => setAttempt((x) => x + 1)} /></div> : null}
      {!runs && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {runs && runs.length === 0 && <EmptyState icon={Zap} title={status === 'attention' ? 'Nothing needs attention' : 'No runs yet'}>{status === 'attention' ? 'No failed, halted or over-budget runs are waiting.' : 'Runs appear here as soon as an automation is started.'}</EmptyState>}
      {runs && runs.length > 0 && (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {runs.map((r) => (
              <li key={r.id} className="px-4 py-3">
                <details>
                  <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                    <StatusPill status={r.status} />
                    <span className="font-medium">{r.label}</span>
                    <span className="text-ink-500">on {r.record_id ? <Link className="text-brand-700 hover:underline" to={`/o/${r.object}/${r.record_id}`} onClick={(e) => e.stopPropagation()}>{r.object_label} {r.record_id}</Link> : r.object_label}</span>
                    <span className="ml-auto text-xs text-ink-500">{formatDateTime(r.started_at)} · {r.duration_ms} ms</span>
                  </summary>
                  <div className="mt-3 grid gap-3 text-xs text-ink-700 md:grid-cols-[max-content_1fr]">
                    <span className="text-ink-500">Started by</span>
                    <span>{r.started_by.name} · {EVENT[r.event_kind] ?? r.event_kind}{r.event_meta?.step ? ` (${String(r.event_meta.step)}, due ${formatDateTime(String(r.event_meta.due_at))})` : ''}{r.event_meta?.person ? ` (${String(r.event_meta.person)}${typeof r.event_meta.distance_m === 'number' ? `, ${r.event_meta.distance_m} m away` : ''}${typeof r.event_meta.stayed_min === 'number' && r.event_meta.stayed_min > 0 ? `, stayed ${r.event_meta.stayed_min} min` : ''})` : ''}</span>
                    <span className="text-ink-500">Condition</span>
                    <span>{r.condition_result === null ? 'Not checked' : r.condition_result ? 'Held' : 'Did not hold, so nothing ran'}</span>
                    {r.steps.length > 0 && r.condition_result && (
                      <>
                        <span className="text-ink-500">Steps</span>
                        <ol className="space-y-1">
                          {r.steps.map((s, i) => (
                            <li key={i}><span className="font-medium">{i + 1}. {s.label}</span> · {STEP[s.status]}{s.detail ? ` · ${s.detail}` : ''}{s.error ? <span className="text-status-overdue"> · {s.error}</span> : null}</li>
                          ))}
                        </ol>
                      </>
                    )}
                    {r.error && <><span className="text-ink-500">Why</span><span className={r.status === 'skipped' ? '' : 'text-status-overdue'}>{r.error}</span></>}
                    {r.depth > 1 && <><span className="text-ink-500">Chain</span><span>Step {r.depth} of a chain started by {r.chain[0]?.automation}</span></>}
                    {r.replay_of && <><span className="text-ink-500">Replay of</span><span className="font-mono">{r.replay_of}</span></>}
                    {r.replayed_by_run && <><span className="text-ink-500">Replayed as</span><span className="font-mono">{r.replayed_by_run}</span></>}
                  </div>
                  {r.replayable && (
                    <div className="mt-3">
                      <Button variant="secondary" className="!py-1.5" disabled={replaying !== null} onClick={() => void replay(r)}>
                        {replaying === r.id ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RotateCcw className="size-4" aria-hidden />} Replay with the original event
                      </Button>
                      <p className="mt-1 text-xs text-ink-500">Runs the automation as it is published now, so fix it first if it was wrong.</p>
                    </div>
                  )}
                </details>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  )
}

const EVENT: Record<string, string> = {
  created: 'creating the record',
  updated: 'changing the record',
  deleted: 'deleting the record',
  arrived: 'arriving at the record’s location',
  left: 'leaving the record’s location',
  sla_breached: 'a missed approval deadline',
  schedule: 'the daily schedule',
  manual: 'pressing the button',
}
