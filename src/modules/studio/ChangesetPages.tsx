import { AlertTriangle, ArrowLeft, Download, CheckCircle2, GitPullRequestArrow, Loader2, Minus, Pencil, Plus, RotateCcw, Trash2, Undo2, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { COMPONENT_TYPES, type ComponentType, type Snapshot } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader, SummaryLine } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError, type Changeset, type ChangesetView, type DiffEntry, type Plan } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { useDraft } from './draft'
import { PublishingRulesCard, ReviewPanel } from './GovernanceParts'
import { SandboxCard } from './Sandbox'
import { publishBlock, type ReviewView } from './governance'

const SOURCE: Record<Changeset['source'], string> = { studio: 'Studio', api: 'API', package: 'Template', rollback: 'Rollback', builder: 'AI Builder', sandbox: 'Sandbox' }
const STATUS: Record<Changeset['status'], { label: string; cls: string }> = {
  open: { label: 'Draft', cls: 'bg-canvas text-ink-700 ring-line' },
  planned: { label: 'Draft · checked', cls: 'bg-brand-50 text-brand-700 ring-brand-100' },
  applied: { label: 'Published', cls: 'bg-green-50 text-green-800 ring-green-200' },
  discarded: { label: 'Discarded', cls: 'bg-canvas text-ink-500 ring-line' },
}

function StatusPill({ status, rolledBack }: { status: Changeset['status']; rolledBack?: boolean }) {
  const s = rolledBack ? { label: 'Rolled back', cls: 'bg-amber-50 text-amber-800 ring-amber-200' } : STATUS[status]
  return <span className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.cls}`}>{s.label}</span>
}

type Row = Changeset & { item_count: number }

/** The whole published setup as one JSON file, for the organisation's own change records and auditors (Bible §37.5). */
function downloadConfiguration(snap: Snapshot) {
  const body = JSON.stringify({ exported_at: new Date().toISOString(), snapshot_seq: snap.seq, snapshot_hash: snap.hash, published_at: snap.published_at, configuration: snap }, null, 2)
  const url = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `mithra-configuration-v${snap.seq}.json`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function ChangesetsPage() {
  const { snap } = useMetadata()
  const [rows, setRows] = useState<Row[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ changesets: Row[] }>('/metadata/changesets', { signal: ctrl.signal }).then((r) => { setRows(r.changesets); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  return (
    <Page wide>
      <PageTitle
        title="Publish history"
        subtitle="Each publish is one version you can roll back."
        actions={snap && <Button variant="secondary" onClick={() => downloadConfiguration(snap)}><Download className="size-4" aria-hidden /> Download configuration</Button>}
      />
      <PublishingRulesCard />
      <SandboxCard />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!rows && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {rows && rows.length === 0 && <Card><EmptyState icon={GitPullRequestArrow} title="Nothing published yet">Choose your industry or change a form to start a draft.</EmptyState></Card>}
      {rows && rows.length > 0 && <SummaryLine parts={[`${rows.filter((c) => c.status === 'applied').length} published`, rows.some((c) => c.status === 'open' || c.status === 'planned') && `${rows.filter((c) => c.status === 'open' || c.status === 'planned').length} unpublished ${rows.filter((c) => c.status === 'open' || c.status === 'planned').length === 1 ? 'draft' : 'drafts'}`]} />}
      {rows && rows.length > 0 && (
        <Card className="overflow-hidden">
          <ul className="divide-y divide-line">
            {rows.map((c) => (
              <li key={c.changeset_id}>
                <Link to={`/studio/changesets/${c.changeset_id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-canvas/70">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{c.title}</span>
                    <span className="block text-xs text-ink-500">
                      {SOURCE[c.source]} · {c.item_count} {c.item_count === 1 ? 'change' : 'changes'} · {c.applied_at ? `published ${formatDateTime(c.applied_at)}` : `started ${formatDateTime(c.created_at)}`}
                      {c.snapshot_seq ? ` · version ${c.snapshot_seq}` : ''}
                    </span>
                  </span>
                  <StatusPill status={c.status} rolledBack={!!c.rolled_back_by} />
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </Page>
  )
}

const OP: Record<DiffEntry['op'], { icon: typeof Plus; cls: string; label: string }> = {
  create: { icon: Plus, cls: 'text-green-700 bg-green-50', label: 'Add' },
  update: { icon: Pencil, cls: 'text-amber-700 bg-amber-50', label: 'Change' },
  delete: { icon: Minus, cls: 'text-red-700 bg-red-50', label: 'Delete' },
  unchanged: { icon: Minus, cls: 'text-ink-500 bg-canvas', label: 'No change' },
}

const short = (v: unknown) => {
  if (v === undefined || v === null) return '—'
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return s.length > 80 ? `${s.slice(0, 77)}…` : s
}

export function ChangesetDetailPage() {
  const { id = '' } = useParams()
  const { refresh, snap } = useMetadata()
  const objName = (o: string) => snap?.objects[o]?.plural_label ?? o
  const fieldName = (o: string, f: string) => snap?.fields[o]?.find((x) => x.api_name === f)?.label ?? f
  const draft = useDraft()
  const navigate = useNavigate()
  const toast = useToast()
  const [view, setView] = useState<ChangesetView | null>(null)
  const [plan, setPlan] = useState<Plan | null>(null)
  const [acks, setAcks] = useState<Set<string>>(new Set())
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [confirmRollback, setConfirmRollback] = useState(false)
  const [review, setReview] = useState<ReviewView | null>(null)

  const load = useCallback(async () => {
    setError(null)
    try {
      const v = await papi<ChangesetView>(`/metadata/changesets/${id}`)
      setView(v)
      if (v.changeset.status === 'open' || v.changeset.status === 'planned') {
        const p = await papi<Plan>(`/metadata/changesets/${id}/plan`, { method: 'POST' })
        setPlan(p)
        setAcks((prev) => new Set([...prev].filter((w) => p.warnings.some((x) => x.id === w))))
        setReview(await papi<ReviewView>(`/metadata/changesets/${id}/review`))
      } else {
        setPlan(v.changeset.plan)
        setReview(null)
      }
    } catch (e) {
      setError(e)
    }
  }, [id])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loading data for the page
    void load()
  }, [load, draft.items.length])

  if (error && !view) return <Page><PlatformErrorNotice error={error} onRetry={() => void load()} /></Page>
  if (!view) return <Page><p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p></Page>

  const cs = view.changeset
  const editable = cs.status === 'open' || cs.status === 'planned'
  const isWorking = draft.changesetId === cs.changeset_id
  const allAcked = !!plan && plan.warnings.every((w) => acks.has(w.id))
  const blocked = editable ? publishBlock(review, cs.source === 'rollback') : null
  const canPublish = editable && !!plan && (plan.status === 'valid' || plan.status === 'valid_with_warnings') && allAcked && !blocked

  const publish = async () => {
    if (!plan) return
    setBusy('apply')
    setError(null)
    try {
      const r = await papi<ChangesetView & { snapshot_seq: number }>(`/metadata/changesets/${id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: [...acks] } })
      if (isWorking) draft.forget()
      await refresh()
      toast.show(`Published. Configuration is now version ${r.snapshot_seq}.`)
      setView(r)
      setPlan(r.changeset.plan)
    } catch (e) {
      setError(e)
      if (e instanceof PlatformApiError && ['PLAN_DRIFT', 'REVIEW_REQUIRED', 'REVIEW_STALE', 'CHANGE_FREEZE'].includes(e.code)) await load()
    } finally {
      setBusy(null)
    }
  }

  const rollback = async () => {
    setBusy('rollback')
    setError(null)
    setConfirmRollback(false)
    try {
      const r = await papi<{ changeset_id: string }>(`/metadata/changesets/${id}/rollback`, { method: 'POST' })
      navigate(`/studio/changesets/${r.changeset_id}`)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const discard = async () => {
    setBusy('discard')
    try {
      if (isWorking) await draft.discard()
      else await papi(`/metadata/changesets/${id}`, { method: 'DELETE' })
      toast.show('Draft discarded.')
      navigate('/studio/changesets')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  const unstage = async (itemId: string) => {
    setError(null)
    try {
      if (isWorking) await draft.unstage(itemId)
      else await papi(`/metadata/changesets/${id}/items/${itemId}`, { method: 'DELETE' })
      await load()
    } catch (e) {
      setError(e)
    }
  }

  const diff = (plan?.diff ?? []).filter((d) => d.op !== 'unchanged')
  const itemByKey = new Map(view.items.map((i) => [`${i.component_type}:${i.key}`, i]))

  return (
    <Page wide>
      <Link to="/studio/changesets" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> Publish history
      </Link>
      <PageTitle
        title={cs.title}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StatusPill status={cs.status} rolledBack={!!cs.rolled_back_by} /> {SOURCE[cs.source]} · started {formatDateTime(cs.created_at)}
            {cs.applied_at && <> · published {formatDateTime(cs.applied_at)} as version {cs.snapshot_seq}</>}
          </span>
        }
        actions={
          editable ? (
            <>
              <Button variant="secondary" onClick={() => void discard()} disabled={!!busy}><Trash2 className="size-4" aria-hidden /> Discard</Button>
              <Button onClick={() => void publish()} disabled={!canPublish || !!busy} title={blocked ?? undefined}>
                {busy === 'apply' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} Publish
              </Button>
            </>
          ) : cs.status === 'applied' && !cs.rolled_back_by ? (
            <Button variant="secondary" onClick={() => setConfirmRollback(true)} disabled={!!busy}>
              {busy === 'rollback' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />} Roll back…
            </Button>
          ) : null
        }
      />
      {cs.rollback_of && <p className="mb-3 text-sm text-ink-700">This undoes <Link className="font-medium text-brand-700 hover:underline" to={`/studio/changesets/${cs.rollback_of}`}>an earlier publish</Link>. Publishing restores the earlier versions; data stays.</p>}
      {cs.rolled_back_by && <p className="mb-3 text-sm text-ink-700">Rolled back by <Link className="font-medium text-brand-700 hover:underline" to={`/studio/changesets/${cs.rolled_back_by}`}>this rollback</Link>.</p>}
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}

      {editable && plan && (
        <div className="mb-4">
          {plan.status === 'invalid' && <p role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-sm font-medium text-red-900"><XCircle className="size-4" aria-hidden /> {plan.errors.length} {plan.errors.length === 1 ? 'problem blocks' : 'problems block'} publishing. Fix them below.</p>}
          {plan.status === 'empty' && <p role="status" className="rounded-xl border border-line bg-canvas p-3 text-sm">Nothing to publish: these changes match what is already live.</p>}
          {plan.status === 'valid_with_warnings' && !allAcked && <p role="status" className="flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="size-4" aria-hidden /> Read and tick each warning to publish.</p>}
          {blocked && plan.status !== 'invalid' && plan.status !== 'empty' && <p role="status" className="mb-2 flex items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900"><AlertTriangle className="size-4" aria-hidden /> {blocked}</p>}
          {plan.status === 'valid' && !blocked && <p role="status" className="flex items-center gap-2 rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-900"><CheckCircle2 className="size-4" aria-hidden /> Ready to publish. Field users get it within about 15 seconds.</p>}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
        <Card className="p-5">
          <SectionHeader title={editable ? 'What will change' : 'What changed'} subtitle={plan ? `${diff.length} ${diff.length === 1 ? 'item' : 'items'}` : undefined} action={editable ? <Button variant="ghost" className="!px-2.5 !py-1.5" onClick={() => void load()}><RotateCcw className="size-4" aria-hidden /> Check again</Button> : undefined} />
          {!plan ? <p className="text-sm text-ink-500">No plan was recorded.</p> : diff.length === 0 ? <p className="text-sm text-ink-500">No changes.</p> : (
            <ul className="divide-y divide-line">
              {diff.map((d) => {
                const o = OP[d.op]
                const item = itemByKey.get(`${d.type}:${d.key}`)
                return (
                  <li key={`${d.type}:${d.key}`} className="py-2.5">
                    <div className="flex items-start gap-3">
                      <span className={`mt-0.5 grid size-6 shrink-0 place-items-center rounded-md ${o.cls}`} title={o.label}><o.icon className="size-3.5" aria-label={o.label} /></span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm"><span className="font-medium">{d.label}</span> <span className="text-ink-500">· {COMPONENT_TYPES[d.type as ComponentType]?.label ?? d.type}{d.cascade ? ' · removed with its object' : ''}</span></p>
                        {d.changes && d.changes.length > 0 && <p className="text-xs text-ink-500">{d.changes.length} {d.changes.length === 1 ? 'setting' : 'settings'} changed</p>}
                        <details className="mt-0.5 text-xs">
                          <summary className="cursor-pointer text-ink-500 hover:text-ink-900">Details</summary>
                          <p className="mt-1 truncate font-mono text-[11px] text-ink-500">{d.key}{d.from_version ? ` · from version ${d.from_version}` : ''}</p>
                          {d.changes && d.changes.length > 0 && (
                            <ul className="mt-1 space-y-0.5 text-ink-700">
                              {d.changes.slice(0, 8).map((c) => (
                                <li key={c.path} className="truncate"><span className="font-mono text-ink-500">{c.path}</span>: <span className="text-red-700 line-through">{short(c.before)}</span> → <span className="text-green-800">{short(c.after)}</span></li>
                              ))}
                              {d.changes.length > 8 && <li className="text-ink-500">and {d.changes.length - 8} more</li>}
                            </ul>
                          )}
                        </details>
                      </div>
                      {editable && item && (
                        <button onClick={() => void unstage(item.item_id)} className="shrink-0 rounded-lg px-2 py-1 text-xs font-medium text-ink-500 hover:bg-canvas hover:text-ink-900" aria-label={`Remove the change to ${d.label} from this draft`}>Remove</button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </Card>

        <div className="space-y-5">
          {editable && review && <ReviewPanel id={id} view={review} onChange={setReview} rollback={cs.source === 'rollback'} />}
          {plan && plan.errors.length > 0 && (
            <Card className="border-red-200 p-5">
              <SectionHeader title="Must fix" subtitle="Publishing is blocked until these are resolved." />
              <ul className="space-y-3">
                {plan.errors.map((e, i) => (
                  <li key={i} className="text-sm">
                    <p className="flex items-start gap-2 font-medium text-red-900"><XCircle className="mt-0.5 size-4 shrink-0" aria-hidden /> {e.message}</p>
                    {e.remediation && <p className="ml-6 text-xs text-ink-700">{e.remediation}</p>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {plan && plan.warnings.length > 0 && (
            <Card className="border-amber-200 p-5">
              <SectionHeader title="Warnings" subtitle={editable ? 'Tick each one to confirm you accept it.' : 'Accepted when this was published.'} />
              <ul className="space-y-3">
                {plan.warnings.map((w) => (
                  <li key={w.id}>
                    <label className="flex items-start gap-2.5 text-sm">
                      <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" disabled={!editable} checked={!editable || acks.has(w.id)} onChange={(e) => setAcks((s) => { const n = new Set(s); if (e.target.checked) n.add(w.id); else n.delete(w.id); return n })} />
                      <span>
                        <span className="block text-amber-900">{w.message}</span>
                        {w.remediation && <span className="block text-xs text-ink-700">{w.remediation}</span>}
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {plan && plan.backfills.length > 0 && (
            <Card className="p-5">
              <SectionHeader title="Existing records" />
              <ul className="space-y-1 text-sm">
                {plan.backfills.map((b) => <li key={`${b.object}.${b.field}`}>{b.count} {objName(b.object)} get {fieldName(b.object, b.field)} = <span className="font-medium">{short(b.value)}</span></li>)}
              </ul>
            </Card>
          )}
          {plan && <p className="text-[11px] text-ink-500">Checked {formatDateTime(plan.computed_at)}</p>}
        </div>
      </div>

      <Dialog
        open={confirmRollback}
        onClose={() => setConfirmRollback(false)}
        title="Roll back this publish?"
        description="This creates a draft that restores what was there before. You review it before anything changes."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmRollback(false)}>Cancel</Button>
            <Button onClick={() => void rollback()}><Undo2 className="size-4" aria-hidden /> Create rollback</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Records are never deleted by a rollback. Fields it removes keep their values stored and come back if you roll forward again.</p>
      </Dialog>
    </Page>
  )
}
