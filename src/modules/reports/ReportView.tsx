import { BarChart3, Download, Table2 } from 'lucide-react'
import { useId, useState } from 'react'

/** What the server returns for a report run (server/platform/reports.ts). */
export type ReportResult = {
  key: string
  label: string
  object: string
  object_label: string
  chart: 'bar' | 'table' | 'number'
  measure_label: string
  group_label: string | null
  total: number | null
  count: number
  rows: { key: string; label: string; value: number | null; count: number; cells?: Record<string, number | null>; more?: (number | null)[] }[]
  range: { from: string | null; to: string | null; field: string; field_label: string }
  truncated: boolean
  currency: boolean
  /** A report split into columns (a cross-tab). */
  split?: { label: string; columns: { key: string; label: string }[]; totals: Record<string, number | null> }
  /** More measures shown as more columns. */
  more?: { label: string; currency: boolean; total: number | null }[]
}

/** Open the records behind a row (and column), or all of them (row null). */
export type Drill = (row: string | null, col: string | null) => void
const drillCls = 'text-left text-brand-700 underline decoration-brand-200 underline-offset-2 hover:decoration-brand-700'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 })
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const formatMeasure = (r: Pick<ReportResult, 'currency'>, v: number | null) => (v === null ? '—' : r.currency ? inr.format(v) : num.format(v))

const cell = (v: string | number | null) => {
  const s = v === null ? '' : String(v)
  // Quote every cell; a leading = + - @ would run as a formula in a spreadsheet, so it is prefixed.
  return `"${(/^[=+\-@]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`
}

/** The report as a CSV file (opens in Excel and Google Sheets): one row per group, or the one number. */
function downloadCsv(r: ReportResult) {
  const sp = r.split
  const more = r.more ?? []
  const head = sp ? [`${r.group_label} / ${sp.label}`, ...sp.columns.map((c) => c.label), 'All'] : r.group_label ? [r.group_label, r.measure_label, ...more.map((m) => m.label), 'Records'] : [r.measure_label, 'Records']
  const rows: (string | number | null)[][] = sp
    ? r.rows.map((x) => [x.label, ...sp.columns.map((c) => x.cells?.[c.key] ?? null), x.value])
    : r.group_label ? r.rows.map((x) => [x.label, x.value, ...more.map((_, i) => x.more?.[i] ?? null), x.count]) : [[r.total, r.count]]
  if (sp) rows.push(['All', ...sp.columns.map((c) => sp.totals[c.key] ?? null), r.total])
  else if (r.group_label) rows.push(['Total', r.total, ...more.map((m) => m.total), r.count])
  if (sp) rows.unshift([r.measure_label])
  const meta = [[`${r.label} (${r.object_label})`], [r.range.from ? `${r.range.field_label} from ${r.range.from} to ${r.range.to}` : 'All dates']]
  const text = [...meta, [], head, ...rows].map((line) => line.map((v) => cell(v as string | number | null)).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv;charset=utf-8' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${r.label.replace(/[^\w -]+/g, '').trim() || 'report'}${r.range.from ? ` ${r.range.from} to ${r.range.to}` : ''}.csv`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const CsvButton = ({ result }: { result: ReportResult }) => (
  <button type="button" onClick={() => downloadCsv(result)} aria-label={`Download ${result.label} as CSV`} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
    <Download className="size-3.5" aria-hidden /> CSV
  </button>
)

/** Time buckets have ordered keys (YYYY-MM or YYYY-MM-DD); they read best as columns left to right. */
const isTimeSeries = (r: ReportResult) => r.rows.length > 0 && r.rows.filter((x) => x.key !== '~').every((x) => /^\d{4}-\d{2}(-\d{2})?$/.test(x.key))

/**
 * One report: a single number, a bar chart (one series, one colour, value labels at the bar ends, a tooltip on
 * every bar) or a table. Every chart can be switched to its table, so nothing is read by colour or length alone.
 */
export function ReportView({ result, compact = false, onDrill }: { result: ReportResult; compact?: boolean; onDrill?: Drill }) {
  const uid = useId()
  const [asTable, setAsTable] = useState(result.chart === 'table')
  const more = result.more ?? []
  if (result.chart === 'number' || !result.rows.length) {
    return (
      <div>
        <p className="text-3xl font-semibold tabular-nums text-ink-900">{formatMeasure(result, result.total)}</p>
        <p className="mt-1 text-xs text-ink-500">{result.measure_label}{result.measure_label.startsWith('Number') ? '' : ` · ${result.count} ${result.object_label.toLowerCase()}`}</p>
        {result.group_label && !result.rows.length && <p className="mt-2 text-sm text-ink-500">Nothing to show for this range.</p>}
        <div className="mt-2 flex items-center gap-1"><CsvButton result={result} />{onDrill && result.count > 0 && <button type="button" onClick={() => onDrill(null, null)} className="rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">See the records</button>}</div>
      </div>
    )
  }
  if (result.split) return <SplitTable result={result} onDrill={onDrill} />
  const max = Math.max(0, ...result.rows.map((r) => r.value ?? 0))
  const time = isTimeSeries(result)
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs text-ink-500">{result.measure_label} by {result.group_label?.toLowerCase()} · total {formatMeasure(result, result.total)}</p>
        <span className="flex items-center gap-1">
        <CsvButton result={result} />
        {result.chart !== 'table' && (
          <button type="button" onClick={() => setAsTable((v) => !v)} aria-pressed={asTable} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50">
            {asTable ? <><BarChart3 className="size-3.5" aria-hidden /> Chart</> : <><Table2 className="size-3.5" aria-hidden /> Table</>}
          </button>
        )}
        </span>
      </div>
      {asTable ? (
        <table className="w-full text-sm" aria-labelledby={`${uid}-cap`}>
          <caption id={`${uid}-cap`} className="sr-only">{result.label}</caption>
          <thead>
            <tr className="border-b border-line text-left text-xs text-ink-500"><th className="py-1.5 font-medium">{result.group_label}</th><th className="py-1.5 text-right font-medium">{result.measure_label}</th>{more.map((m) => <th key={m.label} className="py-1.5 pl-2 text-right font-medium">{m.label}</th>)}{!result.measure_label.startsWith('Number') && <th className="py-1.5 text-right font-medium">Records</th>}</tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.key} className="border-b border-line/60 last:border-0">
                <td className="py-1.5">{onDrill && r.count > 0 ? <button type="button" className={drillCls} onClick={() => onDrill(r.key, null)} aria-label={`See the ${r.count} records for ${r.label}`}>{r.label}</button> : r.label}</td>
                <td className="py-1.5 text-right tabular-nums">{formatMeasure(result, r.value)}</td>
                {more.map((m, i) => <td key={m.label} className="py-1.5 pl-2 text-right tabular-nums">{formatMeasure(m, r.more?.[i] ?? null)}</td>)}
                {!result.measure_label.startsWith('Number') && <td className="py-1.5 text-right tabular-nums text-ink-500">{r.count}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      ) : time ? (
        <div role="list" aria-label={`${result.label}: ${result.measure_label} by ${result.group_label}`} className={`flex items-end gap-[2px] ${compact ? 'h-32' : 'h-44'}`}>
          {result.rows.map((r) => (
            <div key={r.key} role="listitem" className="group relative flex h-full min-w-0 flex-1 flex-col justify-end" aria-label={`${r.label}: ${formatMeasure(result, r.value)}`}>
              <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-ink-900 px-2 py-1 text-xs text-white group-hover:block">{r.label}: {formatMeasure(result, r.value)}</span>
              <div className="w-full rounded-t-[4px] bg-brand-600 group-hover:bg-brand-700" style={{ height: `${max ? Math.max(((r.value ?? 0) / max) * 100, r.value ? 2 : 0) : 0}%` }} />
            </div>
          ))}
        </div>
      ) : (
        <ul aria-label={`${result.label}: ${result.measure_label} by ${result.group_label}`} className="space-y-1.5">
          {result.rows.map((r) => (
            <li key={r.key} className="group relative grid grid-cols-[minmax(6rem,30%)_1fr] items-center gap-2 text-sm" title={`${r.label}: ${formatMeasure(result, r.value)}`}>
              {onDrill && r.count > 0 ? <button type="button" className={`truncate ${drillCls}`} onClick={() => onDrill(r.key, null)}>{r.label}</button> : <span className="truncate text-ink-700">{r.label}</span>}
              <span className="flex items-center gap-2">
                <span className="h-3 rounded-r-[4px] bg-brand-600 group-hover:bg-brand-700" style={{ width: `${max ? Math.max(((r.value ?? 0) / max) * 85, r.value ? 1 : 0) : 0}%` }} aria-hidden />
                <span className="shrink-0 text-xs font-medium tabular-nums text-ink-900">{formatMeasure(result, r.value)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      {time && !asTable && result.rows.length > 1 && (
        <div className="mt-1 flex justify-between text-[11px] text-ink-500" aria-hidden>
          <span>{result.rows[0].label}</span>
          <span>{result.rows[result.rows.length - 1].label}</span>
        </div>
      )}
      {result.truncated && <p className="mt-2 text-xs text-status-pending">Only the first 20,000 records were counted.</p>}
    </div>
  )
}

/** A report split into columns: rows are the grouping, columns the split, with totals both ways. */
function SplitTable({ result, onDrill }: { result: ReportResult; onDrill?: Drill }) {
  const uid = useId()
  const sp = result.split!
  return (
    <div>
      <div className="mb-2 flex items-center justify-between gap-2">
        <p className="text-xs text-ink-500">{result.measure_label} by {result.group_label?.toLowerCase()} and {sp.label.toLowerCase()} · total {formatMeasure(result, result.total)}</p>
        <CsvButton result={result} />
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm" aria-labelledby={`${uid}-cap`}>
          <caption id={`${uid}-cap`} className="sr-only">{result.label}: {result.measure_label}, rows by {result.group_label}, columns by {sp.label}</caption>
          <thead>
            <tr className="border-b border-line text-xs text-ink-500">
              <th scope="col" className="py-1.5 pr-3 text-left font-medium">{result.group_label} <span aria-hidden>╲</span> {sp.label}</th>
              {sp.columns.map((c) => <th key={c.key} scope="col" className="px-2 py-1.5 text-right font-medium">{c.label}</th>)}
              <th scope="col" className="py-1.5 pl-2 text-right font-semibold text-ink-700">All</th>
            </tr>
          </thead>
          <tbody>
            {result.rows.map((r) => (
              <tr key={r.key} className="border-b border-line/60">
                <th scope="row" className="py-1.5 pr-3 text-left font-normal">{onDrill && r.count > 0 ? <button type="button" className={drillCls} onClick={() => onDrill(r.key, null)}>{r.label}</button> : r.label}</th>
                {sp.columns.map((c) => {
                  const v = r.cells?.[c.key] ?? null
                  return (
                    <td key={c.key} className="px-2 py-1.5 text-right tabular-nums">
                      {onDrill && v !== null && v !== 0 ? <button type="button" className={drillCls} onClick={() => onDrill(r.key, c.key)} aria-label={`See the records for ${r.label}, ${c.label}`}>{formatMeasure(result, v)}</button> : formatMeasure(result, v)}
                    </td>
                  )
                })}
                <td className="py-1.5 pl-2 text-right font-medium tabular-nums">{formatMeasure(result, r.value)}</td>
              </tr>
            ))}
            <tr className="border-t border-line">
              <th scope="row" className="py-1.5 pr-3 text-left font-semibold">All</th>
              {sp.columns.map((c) => <td key={c.key} className="px-2 py-1.5 text-right font-medium tabular-nums">{formatMeasure(result, sp.totals[c.key] ?? null)}</td>)}
              <td className="py-1.5 pl-2 text-right font-semibold tabular-nums">{formatMeasure(result, result.total)}</td>
            </tr>
          </tbody>
        </table>
      </div>
      {result.truncated && <p className="mt-2 text-xs text-status-pending">Only the first 20,000 records were counted.</p>}
    </div>
  )
}
