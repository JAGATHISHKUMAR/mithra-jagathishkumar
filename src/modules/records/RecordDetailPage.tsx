import { ArrowLeft, History, Loader2, Pencil, Plus, RotateCcw, Trash2, Zap } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { fieldsOf, type FieldDef, type Snapshot } from '../../../shared/metadata.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi, type RecordList, type RecordWorkflow, type StoredRecord } from '../../services/platform/api'
import { FieldValue } from './format'
import { formatDateTime, valueText } from './formatText'
import { UnknownObject } from './ObjectListPage'
import { ObjectIcon } from './ObjectIcon'
import { Page, PageTitle, PlatformErrorNotice, WithSnapshot } from './PlatformNotice'
import { pickForm } from './forms'
import { RecordMap } from './RecordMap'
import { WorkflowPanel } from './WorkflowPanel'
import { CheckAreaButton } from '../location/CheckAreaButton'
import type { GeoValue } from '../../../shared/records.ts'

export function RecordDetailPage() {
  const { object = '', id = '' } = useParams()
  return <WithSnapshot>{(snap) => (snap.objects[object] ? <Detail key={`${object}/${id}`} snap={snap} object={object} id={id} /> : <UnknownObject object={object} />)}</WithSnapshot>
}

type Loaded = { record: StoredRecord; names: Record<string, string>; closed_links: string[]; can_edit: boolean; can_remove: boolean; settled: string | null }
type HistoryEntry = { version: number; action: string; changes: Record<string, [unknown, unknown]> | null; actor: string; actor_name?: string | null; at: string }

function Detail({ snap, object, id }: { snap: Snapshot; object: string; id: string }) {
  const o = snap.objects[object]
  const fields = fieldsOf(snap, object)
  const byName = new Map(fields.map((f) => [f.api_name, f]))
  const [state, setState] = useState<{ data: Loaded | null; error: unknown }>({ data: null, error: null })
  const [attempt, setAttempt] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState<unknown>(null)
  const [locked, setLocked] = useState(false)
  const onWorkflow = useCallback((w: RecordWorkflow) => setLocked(!!w.pending), [])
  const navigate = useNavigate()
  const toast = useToast()

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Loaded>(`/data/${object}/${id}`, { signal: ctrl.signal }).then(
      (data) => setState({ data, error: null }),
      (error) => !ctrl.signal.aborted && setState({ data: null, error }),
    )
    return () => ctrl.abort()
  }, [object, id, attempt, snap.seq])

  if (state.error) return <Page><PlatformErrorNotice error={state.error} onRetry={() => setAttempt((a) => a + 1)} /></Page>
  if (!state.data) return <Page><p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading record…</p></Page>

  const { record: r, names, closed_links: closed, settled } = state.data
  const name = String(r.data[o.name_field] ?? r.id)
  const form = pickForm(snap, object)
  const geo = fields.find((f) => f.datatype === 'geo_point')
  const placed = new Set(form.sections.flatMap((s) => s.fields.map((p) => p.field)))
  const unplaced = fields.filter((f) => !placed.has(f.api_name))

  const restore = async () => {
    try {
      await papi(`/data/${object}/${r.id}/restore`, { method: 'POST' })
      toast.show(`${name} restored.`)
      navigate(`/o/${object}/${r.id}`)
      setAttempt((a) => a + 1)
    } catch (e) {
      setActionError(e)
    }
  }

  const remove = async () => {
    setBusy(true)
    setActionError(null)
    try {
      await papi(`/data/${object}/${r.id}`, { method: 'DELETE' })
      setConfirm(false)
      toast.show(`${name} moved to the recycle bin.`, () => void restore())
      navigate(`/o/${object}`)
    } catch (e) {
      setActionError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page>
      <Link to={`/o/${object}`} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {o.plural_label}
      </Link>
      <PageTitle
        icon={<ObjectIcon icon={o.icon} color={o.color} size="lg" />}
        title={name}
        subtitle={<>{o.label} · updated {formatDateTime(r.updated_at)}</>}
        actions={
          r.deleted_at ? (
            <Button onClick={() => void restore()}><RotateCcw className="size-4" aria-hidden /> Restore</Button>
          ) : (
            locked ? null : (
              <>
                {state.data.can_remove && <Button variant="secondary" onClick={() => setConfirm(true)}><Trash2 className="size-4" aria-hidden /> Delete</Button>}
                {state.data.can_edit && <ButtonLink variant={snap.workflows?.[object] ? 'secondary' : 'primary'} to={`/o/${object}/${r.id}/edit`}><Pencil className="size-4" aria-hidden /> Edit</ButtonLink>}
              </>
            )
          )
        }
      />
      {locked && !r.deleted_at && <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">Waiting for approval, so it cannot be edited or deleted until the request is decided or withdrawn.</p>}
      {settled && !locked && !r.deleted_at && state.data.can_edit && <p role="status" className="mb-4 rounded-xl border border-line bg-canvas p-3 text-sm text-ink-700">This {o.label.toLowerCase()} is {settled}, so what was agreed on it stays as it is. Your org admin can correct a mistake.</p>}
      {r.deleted_at && <p role="status" className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">This record is in the recycle bin (deleted {formatDateTime(r.deleted_at)}). Restore it to edit it.</p>}
      {actionError ? <div className="mb-4"><PlatformErrorNotice error={actionError} /></div> : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_340px] lg:grid-rows-[auto_1fr]">
        {/* The next step comes first: on a phone it must not sit below every field. */}
        {snap.workflows?.[object] && <div className="lg:col-start-2"><WorkflowPanel snap={snap} object={object} record={r} onChanged={() => setAttempt((a) => a + 1)} onLoaded={onWorkflow} /></div>}
        <div className="space-y-5 lg:col-start-1 lg:row-span-2 lg:row-start-1">
          {form.sections.map((s) => {
            const fs = s.fields.map((p) => byName.get(p.field)).filter((f): f is FieldDef => !!f && f.datatype !== 'geo_point')
            if (!fs.length) return null
            return <FieldSection key={s.id} title={s.label} fields={fs} data={r.data} names={names} closed={closed} />
          })}
          {unplaced.filter((f) => f.datatype !== 'geo_point').length > 0 && <FieldSection title="Other fields" fields={unplaced.filter((f) => f.datatype !== 'geo_point')} data={r.data} names={names} closed={closed} />}
          <RelatedLists snap={snap} object={object} id={r.id} />
        </div>
        <div className={`space-y-5 lg:col-start-2 ${snap.workflows?.[object] ? 'lg:row-start-2' : 'lg:row-span-2 lg:row-start-1'}`}>
          {geo && (
            <Card className="p-4">
              <SectionHeader title={geo.label} subtitle={r.data[geo.api_name] ? valueText(geo, r.data[geo.api_name]) : 'No location yet'} />
              {r.data[geo.api_name] ? <RecordMap object={o} records={[r]} geoField={geo} summaryFields={[]} names={names} height="h-56" single /> : <p className="text-sm text-ink-500">Edit the record to pick the location on the map.</p>}
              {(() => { const g = r.data[geo.api_name] as GeoValue | null | undefined; return g && typeof g.lat === 'number' ? <div className="mt-3"><CheckAreaButton at={{ lat: g.lat, lng: g.lng }} name={String(r.data[o.name_field] ?? 'this record')} /></div> : null })()}
            </Card>
          )}
          {!r.deleted_at && <AutomationButtons object={object} id={r.id} onRan={() => setAttempt((a) => a + 1)} />}
          <HistoryCard object={object} id={r.id} version={r.system_version} refresh={attempt} fields={byName} />
        </div>
      </div>

      <Dialog
        open={confirm}
        onClose={() => setConfirm(false)}
        title={`Delete ${name}?`}
        description="It moves to the recycle bin. You can undo right after, or restore it later."
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirm(false)}>Keep it</Button>
            <Button onClick={() => void remove()} disabled={busy} className="!bg-status-overdue hover:!bg-red-700">
              {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Trash2 className="size-4" aria-hidden />} Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Records that link to it keep their link and show it once it is restored.</p>
      </Dialog>
    </Page>
  )
}

function FieldSection({ title, fields, data, names, closed }: { title: string; fields: FieldDef[]; data: Record<string, unknown>; names: Record<string, string>; closed: string[] }) {
  return (
    <Card className="p-5">
      <h2 className="mb-3 text-sm font-semibold">{title}</h2>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.api_name} className={f.datatype === 'long_text' || f.datatype === 'line_items' ? 'sm:col-span-2' : ''}>
            <dt className="text-xs font-medium text-ink-500">{f.label}</dt>
            <dd className="mt-0.5 text-sm"><FieldValue field={f} value={data[f.api_name]} names={names} closed={closed} full /></dd>
          </div>
        ))}
      </dl>
    </Card>
  )
}

/** Records of other objects that look this one up (e.g. a borrower's visits). */
function RelatedLists({ snap, object, id }: { snap: Snapshot; object: string; id: string }) {
  const links = Object.entries(snap.fields).flatMap(([obj, fs]) => fs.filter((f) => f.datatype === 'lookup' && f.lookup_object === object).map((f) => ({ obj, f })))
  if (!links.length) return null
  return (
    <>
      {links.map(({ obj, f }) => <Related key={`${obj}.${f.api_name}`} snap={snap} object={obj} field={f} id={id} />)}
    </>
  )
}

function Related({ snap, object, field, id }: { snap: Snapshot; object: string; field: FieldDef; id: string }) {
  const o = snap.objects[object]
  const [list, setList] = useState<RecordList | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<RecordList>(`/data/${object}?where=${encodeURIComponent(`${field.api_name}:${id}`)}&limit=10&sort=updated_at:desc`, { signal: ctrl.signal }).then(setList, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [object, field.api_name, id])
  if (!o) return null
  const cols = fieldsOf(snap, object).filter((f) => f.api_name !== field.api_name && f.datatype !== 'geo_point' && f.datatype !== 'long_text' && f.api_name !== o.name_field).slice(0, 2)
  const multiple = Object.values(snap.fields[object] ?? []).filter((f) => f.lookup_object === field.lookup_object).length > 1
  return (
    <Card className="p-5">
      <SectionHeader
        title={`${o.plural_label}${multiple ? ` (${field.label})` : ''}`}
        subtitle={list ? `${list.total} linked` : undefined}
        action={
          <ButtonLink variant="ghost" className="!px-2.5 !py-1.5" to={`/o/${object}/new?${new URLSearchParams({ [field.api_name]: id })}`}>
            <Plus className="size-4" aria-hidden /> New
          </ButtonLink>
        }
      />
      {error ? <PlatformErrorNotice error={error} /> : !list ? <p className="text-sm text-ink-500">Loading…</p> : list.records.length === 0 ? (
        <p className="text-sm text-ink-500">None yet.</p>
      ) : (
        <ul className="divide-y divide-line">
          {list.records.map((r) => (
            <li key={r.id}>
              <Link to={`/o/${object}/${r.id}`} className="flex items-center justify-between gap-3 py-2 text-sm hover:text-brand-700">
                <span className="truncate font-medium">{String(r.data[o.name_field] ?? r.id)}</span>
                <span className="flex shrink-0 items-center gap-3 text-ink-500">
                  {cols.map((c) => <span key={c.api_name}><FieldValue field={c} value={r.data[c.api_name]} names={list.names} closed={list.closed_links} /></span>)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {list && list.total > list.records.length && <p className="mt-2 text-xs text-ink-500">Showing the 10 most recent.</p>}
    </Card>
  )
}

const ACTIONS: Record<string, string> = { create: 'Created', update: 'Updated', delete: 'Deleted', restore: 'Restored', transition: 'Workflow', note: 'Note' }

type ButtonInfo = { api_name: string; label: string; description: string | null; off: boolean }
type RunResult = { status: 'succeeded' | 'failed' | 'skipped' | 'halted' | 'deferred'; error: string | null; condition_result: boolean | null; steps: { label: string; status: string; detail?: string; error?: string }[] }

/** Buttons that start an automation on this record (Bible §12.2 manual trigger). Hidden when there are none. */
function AutomationButtons({ object, id, onRan }: { object: string; id: string; onRan: () => void }) {
  const [buttons, setButtons] = useState<ButtonInfo[] | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [result, setResult] = useState<{ label: string; run: RunResult } | null>(null)
  const toast = useToast()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ buttons: ButtonInfo[] }>(`/data/${object}/${id}/buttons`, { signal: ctrl.signal }).then((r) => setButtons(r.buttons), () => !ctrl.signal.aborted && setButtons([]))
    return () => ctrl.abort()
  }, [object, id])
  if (!buttons?.length) return null
  const press = async (b: ButtonInfo) => {
    setBusy(b.api_name)
    setError(null)
    setResult(null)
    try {
      const { run } = await papi<{ run: RunResult }>(`/data/${object}/${id}/buttons/${b.api_name}`, { method: 'POST' })
      if (run.status === 'succeeded') toast.show(`${b.label}: done.`)
      else setResult({ label: b.label, run })
      onRan()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  const outcome = (run: RunResult) =>
    run.status === 'skipped' && run.condition_result === false ? 'nothing to do: the record does not meet its condition.'
      : run.status === 'failed' ? 'it could not finish, so nothing was changed.'
      : (run.error ?? run.status)
  return (
    <Card className="p-4">
      <SectionHeader title="Automations" subtitle="Steps your organisation has set up for this record." />
      {error ? <div className="mb-3"><PlatformErrorNotice error={error} /></div> : null}
      <div className="flex flex-wrap gap-2">
        {buttons.map((b) => (
          <Button key={b.api_name} variant="secondary" disabled={b.off || busy !== null} onClick={() => void press(b)} title={b.off ? 'Switched off by your org admin' : (b.description ?? undefined)}>
            {busy === b.api_name ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Zap className="size-4" aria-hidden />} {b.label}
          </Button>
        ))}
      </div>
      {buttons.some((b) => b.off) && <p className="mt-2 text-xs text-ink-500">Greyed-out buttons are switched off by your org admin.</p>}
      {result && (
        <div role="status" className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p className="font-medium">{result.label}: {outcome(result.run)}</p>
          {result.run.status === 'failed' && <p className="mt-1 text-xs">{result.run.steps.find((x) => x.status === 'failed')?.error ?? result.run.error}</p>}
        </div>
      )}
    </Card>
  )
}

/** How the customer confirmed a step, when it asks for their code. */
function codeNote(h: HistoryEntry): string | null {
  const n = h.changes?._workflow as unknown as { code_phone?: string; without_code?: boolean } | undefined
  return n?.code_phone ? `Confirmed by the customer with the code sent to ${n.code_phone}.` : n?.without_code ? 'Done without the customer’s code.' : null
}

function HistoryCard({ object, id, version, refresh, fields }: { object: string; id: string; version: number; refresh: number; fields: Map<string, FieldDef> }) {
  const [entries, setEntries] = useState<HistoryEntry[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ history: HistoryEntry[] }>(`/data/${object}/${id}/history`, { signal: ctrl.signal }).then((r) => setEntries(r.history), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [object, id, version, refresh])
  return (
    <Card className="p-4">
      <SectionHeader title="History" subtitle={<>Version {version} · <span className="break-all font-mono text-xs">{id}</span></>} />
      {error ? <PlatformErrorNotice error={error} /> : !entries ? <p className="text-sm text-ink-500">Loading…</p> : (
        <ol className="space-y-3">
          {entries.map((h, i) => (
            <li key={`${h.version}-${h.action}-${i}`} className="flex gap-2.5 text-sm">
              <History className="mt-0.5 size-4 shrink-0 text-ink-300" aria-hidden />
              <div className="min-w-0">
                <p>
                  <span className="font-medium">{h.action === 'transition' && h.changes?._workflow ? (h.changes._workflow as unknown as { label: string }).label : (ACTIONS[h.action] ?? h.action)}</span>{' '}
                  <span className="text-ink-500">· {formatDateTime(h.at)} · {h.actor_name ?? h.actor}</span>
                </p>
                {h.action === 'transition' && (h.changes?._workflow as unknown as { comment?: string } | undefined)?.comment && (
                  <p className="mt-0.5 text-xs text-ink-700">“{(h.changes!._workflow as unknown as { comment: string }).comment}”</p>
                )}
                {h.action === 'transition' && codeNote(h) && <p className="mt-0.5 text-xs text-ink-700">{codeNote(h)}</p>}
                {h.action === 'note' && (h.changes?._note as unknown as { text?: string } | undefined)?.text && (
                  <p className="mt-0.5 text-xs text-ink-700">{(h.changes!._note as unknown as { text: string }).text}</p>
                )}
                {(h.action === 'update' || h.action === 'transition') && h.changes && (
                  <ul className="mt-0.5 space-y-0.5 text-xs text-ink-700">
                    {Object.entries(h.changes).filter(([k]) => !k.startsWith('_')).map(([k, [from, to]]) => (
                      <li key={k} className="truncate">
                        {fields.get(k)?.label ?? k}: <span className="text-ink-500 line-through">{valueText(fields.get(k), from)}</span> → {valueText(fields.get(k), to)}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}
