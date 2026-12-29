import { BarChart3, Layers, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import type { ReportDef } from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useAuth } from '../../services/auth/authContext'
import { papi } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { ReportView, type ReportResult } from './ReportView'
import { CombinedCard, CombineDialog, type Combo } from './CombinedChart'

type Listed = { key: string; object: string; object_label: string; definition: ReportDef }

const RANGES = [
  { id: '7', label: 'Last 7 days', days: 7 },
  { id: '30', label: 'Last 30 days', days: 30 },
  { id: '90', label: 'Last 90 days', days: 90 },
  { id: 'all', label: 'All time', days: 0 },
] as const

/** A calendar day in India time, as the server counts days. */
const istDay = (d: Date) => new Date(d.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10)

function rangeOf(id: string): { from?: string; to?: string } {
  const r = RANGES.find((x) => x.id === id) ?? RANGES[1]
  if (!r.days) return {}
  const now = new Date()
  return { from: istDay(new Date(now.getTime() - (r.days - 1) * 86_400_000)), to: istDay(now) }
}

/** Reports dashboard (Bible Ch.21): every report the organisation put on the dashboard, over one date range. */
export function ReportsPage() {
  const auth = useAuth()
  const [params, setParams] = useSearchParams()
  const rangeId = RANGES.some((r) => r.id === params.get('range')) ? params.get('range')! : '30'
  const [list, setList] = useState<Listed[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [all, setAll] = useState<Listed[]>([])
  const [combos, setCombos] = useState<Combo[]>([])
  const [combining, setCombining] = useState(false)
  const [combosVersion, setCombosVersion] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ reports: Listed[] }>('/reports', { signal: ctrl.signal }).then(
      (r) => {
        setAll(r.reports)
        setList(r.reports.filter((x) => x.definition.on_dashboard !== false))
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [])
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ combos: Combo[] }>('/reports/combined', { signal: ctrl.signal }).then((r) => setCombos(r.combos), () => undefined)
    return () => ctrl.abort()
  }, [combosVersion])
  const range = rangeOf(rangeId)
  const query = new URLSearchParams(Object.entries(range).filter((e): e is [string, string] => !!e[1])).toString()

  return (
    <Page wide>
      <PageTitle
        title="Reports"
        subtitle="Live figures from your records. Each one counts only the records you are allowed to see."
        actions={
          <span className="flex flex-wrap items-center gap-2">
          {auth.canConfigure && all.length >= 2 && <Button type="button" variant="secondary" onClick={() => setCombining(true)}><Layers className="size-4" aria-hidden /> Combine reports</Button>}
          <label className="flex items-center gap-2 text-sm text-ink-700">
            Dates
            <select value={rangeId} onChange={(e) => setParams(e.target.value === '30' ? {} : { range: e.target.value }, { replace: true })} className="rounded-lg border border-line bg-surface px-2 py-1.5 text-sm">
              {RANGES.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </label>
          </span>
        }
      />
      {combining && <CombineDialog reports={all} onClose={() => setCombining(false)} onCreated={() => { setCombining(false); setCombosVersion((v) => v + 1) }} />}
      {error ? <PlatformErrorNotice error={error} /> : !list ? (
        <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading reports…</p>
      ) : list.length === 0 ? (
        <Card>
          <EmptyState icon={BarChart3} title="No reports yet">
            {auth.canConfigure
              ? <>Add one in Admin: open an object, then its <strong>Reports</strong> tab. <Link to="/studio/objects" className="font-medium text-brand-700 hover:underline">Open objects</Link></>
              : 'Your administrator has not added any reports to the dashboard yet.'}
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-2">
          {combos.map((c) => <CombinedCard key={c.id} combo={c} query={query} canEdit={auth.canConfigure} onRemoved={() => setCombosVersion((v) => v + 1)} />)}
          {list.map((r) => <ReportCard key={r.key} report={r} rangeId={rangeId} />)}
        </div>
      )}
    </Page>
  )
}

function ReportCard({ report, rangeId }: { report: Listed; rangeId: string }) {
  const [state, setState] = useState<{ rangeId: string; result?: ReportResult; error?: unknown } | null>(null)
  const [drill, setDrill] = useState<{ row: string | null; col: string | null } | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    const { from, to } = rangeOf(rangeId)
    const q = new URLSearchParams()
    if (from) q.set('from', from)
    if (to) q.set('to', to)
    papi<{ result: ReportResult }>(`/reports/${report.object}/${report.definition.api_name}${q.size ? `?${q}` : ''}`, { signal: ctrl.signal }).then(
      (r) => setState({ rangeId, result: r.result }),
      (e) => !ctrl.signal.aborted && setState({ rangeId, error: e }),
    )
    return () => ctrl.abort()
  }, [report, rangeId])
  const current = state?.rangeId === rangeId ? state : null
  return (
    <Card className="flex flex-col p-4" role="region" aria-label={report.definition.label}>
      <div className="mb-3">
        <h2 className="font-semibold">{report.definition.label}</h2>
        <p className="text-xs text-ink-500">
          {report.object_label}
          {current?.result && current.result.range.from ? ` · ${current.result.range.field_label} from ${current.result.range.from} to ${current.result.range.to}` : current?.result ? ' · all dates' : ''}
        </p>
        {report.definition.description && <p className="mt-1 text-sm text-ink-500">{report.definition.description}</p>}
      </div>
      {!current ? <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Working it out…</p>
        : current.error ? <PlatformErrorNotice error={current.error} />
        : <ReportView result={current.result!} compact onDrill={(row, col) => setDrill({ row, col })} />}
      {drill && <DrillDialog report={report} rangeId={rangeId} row={drill.row} col={drill.col} onClose={() => setDrill(null)} />}
    </Card>
  )
}

type Drilled = { report: string; object: string; title: string; total: number; records: { id: string; name: string; updated_at: string }[] }

/** The records behind a row or cell of a report, as this person may see them, each a link to the record. */
function DrillDialog({ report, rangeId, row, col, onClose }: { report: Listed; rangeId: string; row: string | null; col: string | null; onClose: () => void }) {
  const [state, setState] = useState<{ data?: Drilled; error?: unknown } | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    const { from, to } = rangeOf(rangeId)
    const q = new URLSearchParams()
    if (from) q.set('from', from)
    if (to) q.set('to', to)
    if (row !== null) q.set('row', row)
    if (col !== null) q.set('col', col)
    papi<Drilled>(`/reports/${report.object}/${report.definition.api_name}/records?${q}`, { signal: ctrl.signal }).then(
      (data) => setState({ data }),
      (error) => !ctrl.signal.aborted && setState({ error }),
    )
    return () => ctrl.abort()
  }, [report, rangeId, row, col])
  const d = state?.data
  return (
    <Dialog open onClose={onClose} title={d ? `${d.title}: ${d.total} ${d.total === 1 ? 'record' : 'records'}` : 'Records'} description={report.definition.label} footer={<Button type="button" variant="secondary" onClick={onClose}>Close</Button>}>
      {!state ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>
        : state.error ? <PlatformErrorNotice error={state.error} />
        : (
          <>
            <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
              {d!.records.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                  <Link to={`/o/${d!.object}/${r.id}`} className="min-w-0 truncate font-medium text-brand-700 hover:underline">{r.name}</Link>
                  <span className="shrink-0 text-xs text-ink-500">{r.id}</span>
                </li>
              ))}
            </ul>
            {d!.total > d!.records.length && <p className="mt-2 text-xs text-ink-500">The first {d!.records.length} of {d!.total} are listed. Open the list of {report.object_label.toLowerCase()} to search the rest.</p>}
          </>
        )}
    </Dialog>
  )
}
