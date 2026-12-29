import { BarChart3, Layers, Loader2, Table2, Trash2 } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { papi } from '../../services/platform/api'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'

export type Combo = { id: string; label: string; reports: { key: string; label: string | null }[]; created_at: string }
type ComboResult = {
  id: string
  label: string
  currency: boolean
  group_label: string | null
  range: { from: string | null; to: string | null; field_label: string }
  truncated: boolean
  series: { key: string; label: string; object_label: string; measure_label: string; total: number | null }[]
  groups: { label: string; values: (number | null)[] }[]
}

/** Categorical slots in fixed order (validated for colour-vision deficiency, adjacent pairs); never cycled. */
const SERIES = ['#257de0', '#f47230', '#00b894', '#f2a600']
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })

/**
 * Several reports side by side: one row per group, one bar per report, on one scale. A legend names each colour,
 * every bar has a tooltip and its value at the end, and the table view shows the same numbers.
 */
export function CombinedCard({ combo, query, canEdit, onRemoved }: { combo: Combo; query: string; canEdit: boolean; onRemoved: () => void }) {
  const uid = useId()
  const [state, setState] = useState<{ query: string; result?: ComboResult; error?: unknown } | null>(null)
  const [asTable, setAsTable] = useState(false)
  const [removing, setRemoving] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ result: ComboResult }>(`/reports/combined/${combo.id}${query ? `?${query}` : ''}`, { signal: ctrl.signal }).then(
      (r) => setState({ query, result: r.result }),
      (e) => !ctrl.signal.aborted && setState({ query, error: e }),
    )
    return () => ctrl.abort()
  }, [combo.id, query])
  const current = state?.query === query ? state : null
  const r = current?.result
  const fmt = (v: number | null) => (v === null ? '—' : r?.currency ? inr.format(v) : num.format(v))
  const max = r ? Math.max(0, ...r.groups.flatMap((g) => g.values.map((v) => v ?? 0))) : 0
  const remove = async () => {
    setRemoving(true)
    try {
      await papi(`/reports/combined/${combo.id}`, { method: 'DELETE' })
      onRemoved()
    } finally {
      setRemoving(false)
    }
  }

  return (
    <Card className="flex flex-col p-4 lg:col-span-2" role="region" aria-label={combo.label}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="flex items-center gap-1.5 font-semibold"><Layers className="size-4 text-brand-600" aria-hidden /> {combo.label}</h2>
          <p className="text-xs text-ink-500">
            Combined chart{r?.group_label ? ` · by ${r.group_label.toLowerCase()}` : ''}
            {r?.range.from ? ` · ${r.range.field_label} from ${r.range.from} to ${r.range.to}` : r ? ' · all dates' : ''}
          </p>
        </div>
        <span className="flex items-center gap-1">
          {r && (
            <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
              {asTable ? <><BarChart3 className="size-3.5" aria-hidden /> Chart</> : <><Table2 className="size-3.5" aria-hidden /> Table</>}
            </button>
          )}
          {canEdit && <Button type="button" variant="ghost" className="!px-2 !py-1 text-xs" disabled={removing} onClick={() => void remove()} aria-label={`Remove the chart ${combo.label}`}><Trash2 className="size-3.5" aria-hidden /> Remove</Button>}
        </span>
      </div>
      {!current ? <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Working it out…</p>
        : current.error ? <PlatformErrorNotice error={current.error} />
        : !r!.groups.length ? <p className="text-sm text-ink-500">Nothing to show for this range.</p>
        : (
          <>
            <ul className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-700" aria-label="Legend">
              {r!.series.map((s, i) => (
                <li key={s.key} className="flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm" style={{ background: SERIES[i] }} aria-hidden />
                  {s.label} <span className="text-ink-500">({s.measure_label.toLowerCase()}, total {fmt(s.total)})</span>
                </li>
              ))}
            </ul>
            {asTable ? (
              <div className="overflow-x-auto">
                <table className="w-full text-sm" aria-labelledby={`${uid}-cap`}>
                  <caption id={`${uid}-cap`} className="sr-only">{combo.label}</caption>
                  <thead>
                    <tr className="border-b border-line text-left text-xs text-ink-500">
                      <th className="py-1.5 font-medium">{r!.group_label}</th>
                      {r!.series.map((s) => <th key={s.key} className="py-1.5 pl-2 text-right font-medium">{s.label}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {r!.groups.map((g) => (
                      <tr key={g.label} className="border-b border-line/60 last:border-0">
                        <td className="py-1.5">{g.label}</td>
                        {g.values.map((v, i) => <td key={i} className="py-1.5 pl-2 text-right tabular-nums">{fmt(v)}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <ul className="space-y-3" aria-label={`${combo.label} by ${r!.group_label}`}>
                {r!.groups.map((g) => (
                  <li key={g.label} className="grid grid-cols-[minmax(6rem,25%)_1fr] items-start gap-2 text-sm">
                    <span className="truncate pt-0.5 text-ink-700" title={g.label}>{g.label}</span>
                    {/* 2px gaps between bars of one group, so adjacent colours never touch. */}
                    <span className="flex flex-col gap-[2px]">
                      {g.values.map((v, i) => (
                        <span key={i} className="group flex items-center gap-2" title={`${r!.series[i].label}, ${g.label}: ${fmt(v)}`} aria-label={`${r!.series[i].label}: ${fmt(v)}`}>
                          <span className="h-2.5 rounded-r-[4px] group-hover:opacity-80" style={{ width: `${max ? Math.max(((v ?? 0) / max) * 85, v ? 1 : 0) : 0}%`, background: SERIES[i] }} aria-hidden />
                          <span className="shrink-0 text-[11px] tabular-nums text-ink-700">{fmt(v)}</span>
                        </span>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {r!.truncated && <p className="mt-2 text-xs text-status-pending">Showing the first 12 groups; some reports counted only their first 20,000 records.</p>}
          </>
        )}
    </Card>
  )
}

type Listed = { key: string; object_label: string; definition: { label: string; group_by?: unknown; split_by?: unknown } }

/** Admins pick two to four grouped reports; the server refuses mixes that cannot share one scale, and says why. */
export function CombineDialog({ reports, onClose, onCreated }: { reports: Listed[]; onClose: () => void; onCreated: () => void }) {
  const uid = useId()
  const [label, setLabel] = useState('')
  const [chosen, setChosen] = useState<string[]>([])
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const [tried, setTried] = useState(false)
  const eligible = reports.filter((r) => r.definition.group_by && !r.definition.split_by)
  const problem = !label.trim() ? 'Name the chart.' : chosen.length < 2 ? 'Choose at least two reports.' : null
  const save = async () => {
    setTried(true)
    if (problem) return
    setBusy(true)
    setError(null)
    try {
      await papi('/reports/combined', { body: { label: label.trim(), reports: chosen } })
      onCreated()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open onClose={onClose} title="Combine reports in one chart" description="Reports grouped the same way, side by side. Each person still sees only their own records." footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Add to the dashboard</Button></>}>
      <div className="space-y-4">
        {error ? <PlatformErrorNotice error={error} /> : null}
        <label className="block text-sm font-medium" htmlFor={`${uid}-l`}>Name</label>
        <input id={`${uid}-l`} autoFocus value={label} maxLength={80} onChange={(e) => setLabel(e.target.value)} className={inputCls} placeholder="Visits and collections by officer" />
        <fieldset>
          <legend className="text-sm font-medium">Reports (two to four)</legend>
          {tried && problem && <p role="alert" className="text-xs font-medium text-status-overdue">{problem}</p>}
          {eligible.length < 2 ? <p className="mt-1 text-sm text-ink-500">You need at least two grouped reports that are not split into columns.</p> : (
            <div className="mt-1.5 space-y-1.5">
              {eligible.map((r) => (
                <label key={r.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={chosen.includes(r.key)} disabled={!chosen.includes(r.key) && chosen.length >= 4} onChange={(e) => setChosen(e.target.checked ? [...chosen, r.key] : chosen.filter((k) => k !== r.key))} />
                  {r.definition.label} <span className="text-xs text-ink-500">{r.object_label}</span>
                </label>
              ))}
            </div>
          )}
          <p className="mt-2 text-xs text-ink-500">One chart has one scale: combine counts with counts, or money with money. Groups are matched by name, for example the same officer or month.</p>
        </fieldset>
      </div>
    </Dialog>
  )
}
