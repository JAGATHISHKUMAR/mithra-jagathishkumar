/**
 * Reports and the dashboard (Product Bible Ch.21). A report is metadata (a report component): one object, a WEL
 * filter, an optional grouping and one measure. It runs as the person viewing it, through the same row access
 * as the data API, so the same dashboard shows each person the numbers they are allowed to see (§21.2).
 * Operational speed only: it reads the live records (at most REPORT_MAX_ROWS per object); there is no
 * analytics store.
 */
import { componentKey, fieldOf, fieldsOf, ReportDef, type FieldDef, type Snapshot } from '../../shared/metadata.ts'
import { isRealDay } from '../../shared/dates.ts'
import { isBlank, type RecordData } from '../../shared/records.ts'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { recordNames, todayIst, visibleRows, type StoredRecord } from './data.ts'
import { latestSnapshot, PlatformError } from './registry.ts'
import { nowIso, platformDb, tenantId } from './db.ts'
import { deliver, usersWithRole } from './notifications.ts'

export const REPORT_MAX_ROWS = 20_000
/** Groups shown before the rest is folded into "Everything else". */
const MAX_GROUPS = 12
const NUMERIC = ['number', 'currency', 'percent', 'score', 'formula']

/** cells: the measure for each column of a split report (by column key). */
export type ReportRow = { key: string; label: string; value: number | null; count: number; cells?: Record<string, number | null>; more?: (number | null)[] }
export type ReportResult = {
  key: string
  label: string
  object: string
  object_label: string
  chart: ReportDef['chart']
  measure_label: string
  group_label: string | null
  /** The measure over every matching record. */
  total: number | null
  count: number
  rows: ReportRow[]
  /** The date range applied, and to which date. */
  range: { from: string | null; to: string | null; field: string; field_label: string }
  truncated: boolean
  /** Money, so the app shows ₹. */
  currency: boolean
  /** A split report: its columns, and the measure for each column over all rows. */
  split?: { label: string; columns: { key: string; label: string }[]; totals: Record<string, number | null> }
  /** More measures (a table): their labels, whether each is money, and each over all records; rows carry `more`. */
  more?: { label: string; currency: boolean; total: number | null }[]
}
/** What a run collects so the records behind a row or cell can be listed (drill-down). */
type Capture = { rows?: Map<string, StoredRecord[]>; all?: StoredRecord[]; col?: (r: StoredRecord) => string }
export const DRILL_LIMIT = 200
/** Columns of a split report shown before the rest is folded into "Everything else". */
const MAX_COLUMNS = 8

/** A record's day in India time, from a date, date-time or system timestamp. */
function istDay(v: unknown): string | null {
  if (typeof v !== 'string' || !v) return null
  if (isRealDay(v)) return v
  const t = Date.parse(v)
  return Number.isNaN(t) ? null : new Date(t + 5.5 * 3_600_000).toISOString().slice(0, 10)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayLabel = (d: string) => `${Number(d.slice(8, 10))} ${MONTHS[Number(d.slice(5, 7)) - 1]}`

function bucketOf(day: string, bucket: 'day' | 'week' | 'month'): { key: string; label: string } {
  if (bucket === 'month') return { key: day.slice(0, 7), label: `${MONTHS[Number(day.slice(5, 7)) - 1]} ${day.slice(0, 4)}` }
  if (bucket === 'week') {
    const t = Date.parse(`${day}T00:00:00Z`)
    const monday = new Date(t - ((new Date(t).getUTCDay() + 6) % 7) * 86_400_000).toISOString().slice(0, 10)
    return { key: monday, label: `Week of ${dayLabel(monday)}` }
  }
  return { key: day, label: dayLabel(day) }
}

/** Every bucket between two keys, so a chart over time has no silent gaps (at most 400). */
function fillBuckets(keys: string[], bucket: 'day' | 'week' | 'month'): { key: string; label: string }[] {
  if (!keys.length) return []
  const sorted = [...keys].sort()
  const first = bucket === 'month' ? `${sorted[0]}-01` : sorted[0]
  const last = bucket === 'month' ? `${sorted[sorted.length - 1]}-01` : sorted[sorted.length - 1]
  const out: { key: string; label: string }[] = []
  let t = Date.parse(`${first}T00:00:00Z`)
  const end = Date.parse(`${last}T00:00:00Z`)
  while (t <= end && out.length < 400) {
    const day = new Date(t).toISOString().slice(0, 10)
    out.push(bucketOf(day, bucket))
    if (bucket === 'month') {
      const d = new Date(t)
      t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1)
    } else t += (bucket === 'week' ? 7 : 1) * 86_400_000
  }
  return out
}

function aggregate(agg: ReportDef['measure']['agg'], values: number[], count: number): number | null {
  if (agg === 'count') return count
  if (!values.length) return null
  if (agg === 'sum') return Math.round(values.reduce((s, v) => s + v, 0) * 100) / 100
  if (agg === 'avg') return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 100) / 100
  return agg === 'min' ? Math.min(...values) : Math.max(...values)
}

const systemDate = (k: string) => k === 'created_at' || k === 'updated_at'
const valueOf = (r: StoredRecord, k: string): unknown => (systemDate(k) ? r[k as 'created_at' | 'updated_at'] : r.data[k])

/** Run a report definition as the current person. `range` days are inclusive, India time. */
export function runReportDef(snap: Snapshot, def: ReportDef, range: { from?: string; to?: string }, capture?: Capture): ReportResult {
  const o = snap.objects[def.object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', `There is no object "${def.object}".`)
  const fields = fieldsOf(snap, def.object)
  const byName = new Map(fields.map((f) => [f.api_name, f]))
  const from = range.from && isRealDay(range.from) ? range.from : null
  const to = range.to && isRealDay(range.to) ? range.to : null
  if (from && to && from > to) throw new PlatformError(422, 'BAD_RANGE', 'The start of the range is after its end.')
  const dateField = def.date_field ?? 'created_at'

  // One more than the most that is used, to know whether it was cut (the rest is never read).
  let rows = visibleRows(def.object, REPORT_MAX_ROWS + 1)
  const truncated = rows.length > REPORT_MAX_ROWS
  if (truncated) rows = rows.slice(0, REPORT_MAX_ROWS)
  if (def.filter) {
    const c = compileWel(def.filter, new Set([...fields.map((f) => f.api_name), 'id', 'created_at', 'updated_at']))
    if (!c.ok) throw new PlatformError(422, c.error.code, `The report's filter is not valid: ${c.error.message}`)
    const today = todayIst()
    rows = rows.filter((r) => evaluateWel(c, { record: { ...r.data, id: r.id, created_at: r.created_at, updated_at: r.updated_at } as RecordData, today }) === true)
  }
  if (from || to)
    rows = rows.filter((r) => {
      const day = istDay(valueOf(r, dateField))
      return !!day && (!from || day >= from) && (!to || day <= to)
    })

  const mf = def.measure.field ? byName.get(def.measure.field) : undefined
  const num = (r: StoredRecord): number | null => {
    if (!def.measure.field) return null
    const v = r.data[def.measure.field]
    return typeof v === 'number' && Number.isFinite(v) ? v : null
  }
  const nums = (rs: StoredRecord[]) => rs.map(num).filter((v): v is number => v !== null)

  let out: ReportRow[] = []
  /** The records behind each row, for the columns of a split report. */
  const rowRecords = new Map<string, StoredRecord[]>()
  const g = def.group_by
  if (g) {
    // "lookup.field": group by a field of the linked record, read through the viewer's own row access.
    const path = g.field.includes('.') ? (g.field.split('.') as [string, string]) : null
    const viaTarget = path ? byName.get(path[0])?.lookup_object : undefined
    const gf = path ? (viaTarget ? fieldOf(snap, viaTarget, path[1]) : undefined) : byName.get(g.field)
    const linked = new Map(viaTarget ? visibleRows(viaTarget).map((x) => [x.id, x.data]) : [])
    const pick = (r: StoredRecord): unknown => {
      if (!path) return valueOf(r, g.field)
      const id = r.data[path[0]]
      return typeof id === 'string' ? linked.get(id)?.[path[1]] : undefined
    }
    const isDate = !path && (systemDate(g.field) || gf?.datatype === 'date' || gf?.datatype === 'datetime')
    const groups = new Map<string, { label: string; rows: StoredRecord[] }>()
    const add = (key: string, label: string, r: StoredRecord) => (groups.get(key) ?? groups.set(key, { label, rows: [] }).get(key)!).rows.push(r)
    const lookupIds = gf?.datatype === 'lookup' ? rows.map(pick).filter((v): v is string => typeof v === 'string') : []
    const names = lookupIds.length ? recordNames(lookupIds) : {}
    for (const r of rows) {
      const raw = pick(r)
      // An unticked box is stored as nothing: it means No.
      const v = gf?.datatype === 'checkbox' && isBlank(raw) ? false : raw
      if (isDate) {
        const day = istDay(v)
        if (!day) add('~', 'No date', r)
        else { const b = bucketOf(day, g.bucket ?? 'month'); add(b.key, b.label, r) }
        continue
      }
      if (isBlank(v)) { add('~', 'Blank', r); continue }
      for (const one of Array.isArray(v) ? v : [v]) add(String(one), labelFor(gf, one, names), r)
    }
    if (isDate) {
      const filled = fillBuckets([...groups.keys()].filter((k) => k !== '~'), g.bucket ?? 'month')
      out = filled.map((b) => {
        const rs = groups.get(b.key)?.rows ?? []
        rowRecords.set(b.key, rs)
        return { key: b.key, label: b.label, value: aggregate(def.measure.agg, nums(rs), rs.length), count: rs.length }
      })
      const none = groups.get('~')
      if (none) rowRecords.set('~', none.rows)
      if (none) out.push({ key: '~', label: none.label, value: aggregate(def.measure.agg, nums(none.rows), none.rows.length), count: none.rows.length })
    } else {
      const all = [...groups.entries()].map(([key, x]) => ({ key, label: x.label, rows: x.rows, value: aggregate(def.measure.agg, nums(x.rows), x.rows.length) }))
      // Picklists keep their own order; everything else is largest first.
      if (gf?.datatype === 'picklist' || gf?.datatype === 'multi_picklist') {
        const order = new Map((gf.picklist_values ?? []).map((p, i) => [p.value, i]))
        all.sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999))
      } else all.sort((a, b) => (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.label.localeCompare(b.label))
      const shown = all.slice(0, MAX_GROUPS)
      const rest = all.slice(MAX_GROUPS)
      out = shown.map((x) => ({ key: x.key, label: x.label, value: x.value, count: x.rows.length }))
      for (const x of shown) rowRecords.set(x.key, x.rows)
      if (rest.length) {
        const rs = [...new Set(rest.flatMap((x) => x.rows))]
        rowRecords.set('…', rs)
        out.push({ key: '…', label: `Everything else (${rest.length})`, value: aggregate(def.measure.agg, nums(rs), rs.length), count: rs.length })
      }
    }
  }
  if (capture) {
    capture.rows = rowRecords
    capture.all = rows
  }
  let split: ReportResult['split']
  if (g && def.split_by) {
    const sf = byName.get(def.split_by.field)
    const ids = sf?.datatype === 'lookup' ? rows.map((r) => r.data[def.split_by!.field]).filter((v): v is string => typeof v === 'string') : []
    const names = ids.length ? recordNames(ids) : {}
    const colOf = (r: StoredRecord): { key: string; label: string } => {
      const raw = r.data[def.split_by!.field]
      const v = sf?.datatype === 'checkbox' && isBlank(raw) ? false : raw
      return isBlank(v) ? { key: '~', label: 'Blank' } : { key: String(v), label: labelFor(sf, v, names) }
    }
    const tally = new Map<string, { label: string; n: number }>()
    for (const r of rows) {
      const c = colOf(r)
      const t = tally.get(c.key) ?? tally.set(c.key, { label: c.label, n: 0 }).get(c.key)!
      t.n++
    }
    let cols = [...tally.entries()].map(([key, t]) => ({ key, label: t.label, n: t.n }))
    if (sf?.datatype === 'picklist') {
      const order = new Map((sf.picklist_values ?? []).map((p, i) => [p.value, i]))
      cols.sort((a, b) => (order.get(a.key) ?? 999) - (order.get(b.key) ?? 999))
    } else cols.sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    const kept = new Set(cols.slice(0, MAX_COLUMNS).map((c) => c.key))
    const folded = cols.length > MAX_COLUMNS
    cols = cols.slice(0, MAX_COLUMNS)
    const colKey = (r: StoredRecord) => (kept.has(colOf(r).key) ? colOf(r).key : '…')
    const columns = [...cols.map(({ key, label }) => ({ key, label })), ...(folded ? [{ key: '…', label: `Everything else (${tally.size - MAX_COLUMNS})` }] : [])]
    const cellsOf = (rs: StoredRecord[]) => Object.fromEntries(columns.map((c) => {
      const inCol = rs.filter((r) => colKey(r) === c.key)
      return [c.key, aggregate(def.measure.agg, nums(inCol), inCol.length)]
    }))
    out = out.map((x) => ({ ...x, cells: cellsOf(rowRecords.get(x.key) ?? []) }))
    if (capture) capture.col = colKey
    split = { label: sf?.label ?? def.split_by.field, columns, totals: cellsOf(rows) }
  }
  // More measures: each worked out per row from the same records.
  const labelOfMeasure = (m: ReportDef['measure']) => (m.agg === 'count' ? `Number of ${o.plural_label.toLowerCase()}` : `${{ sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' }[m.agg]} ${(m.field && byName.get(m.field)?.label) ?? m.field}`)
  const valuesOf = (m: ReportDef['measure'], rs: StoredRecord[]) => (m.field ? rs.map((r) => r.data[m.field!]).filter((v): v is number => typeof v === 'number' && Number.isFinite(v)) : [])
  let more: ReportResult['more']
  if (g && def.also?.length && !def.split_by) {
    out = out.map((x) => {
      const rs = rowRecords.get(x.key) ?? []
      return { ...x, more: def.also!.map((m) => aggregate(m.agg, valuesOf(m, rs), rs.length)) }
    })
    more = def.also.map((m) => ({ label: labelOfMeasure(m), currency: !!m.field && byName.get(m.field)?.datatype === 'currency', total: aggregate(m.agg, valuesOf(m, rows), rows.length) }))
  }
  const measureLabel = def.measure.agg === 'count' ? `Number of ${o.plural_label.toLowerCase()}` : `${{ sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' }[def.measure.agg]} ${mf?.label ?? def.measure.field}`
  const fieldLabel = (k: string) => {
    if (k === 'created_at') return 'Created'
    if (k === 'updated_at') return 'Last changed'
    if (k.includes('.')) {
      const [via, target] = k.split('.')
      const vf = byName.get(via)
      return `${vf?.label ?? via} → ${(vf?.lookup_object && fieldOf(snap, vf.lookup_object, target)?.label) || target}`
    }
    return byName.get(k)?.label ?? k
  }
  return {
    key: componentKey(def),
    label: def.label,
    object: def.object,
    object_label: o.plural_label,
    chart: def.chart,
    measure_label: measureLabel,
    group_label: g ? fieldLabel(g.field) : null,
    total: aggregate(def.measure.agg, nums(rows), rows.length),
    count: rows.length,
    rows: out,
    range: { from, to, field: dateField, field_label: fieldLabel(dateField) },
    truncated,
    currency: mf?.datatype === 'currency',
    ...(split ? { split } : {}),
    ...(more ? { more } : {}),
  }
}

/** The records behind one row (and column) of a published report, as the viewer may see them: for a drill-down. */
export function reportRecords(object: string, apiName: string, range: { from?: string; to?: string }, row: string | null, col: string | null) {
  const { snap } = latestSnapshot()
  const def = (snap.reports?.[object] ?? []).find((r) => r.api_name === apiName)
  if (!def) throw new PlatformError(404, 'REPORT_NOT_FOUND', `${object} has no report "${apiName}".`)
  const cap: Capture = {}
  const result = runReportDef(snap, def, range, cap)
  let rs = row === null ? (cap.all ?? []) : cap.rows?.get(row)
  if (!rs) throw new PlatformError(404, 'ROW_NOT_FOUND', 'That row is not in the report for these dates any more. Refresh the report.')
  if (col !== null) {
    if (!cap.col) throw new PlatformError(400, 'NOT_SPLIT', 'This report has no columns.')
    rs = rs.filter((r) => cap.col!(r) === col)
  }
  const nameField = snap.objects[object]?.name_field
  const rowLabel = row === null ? null : (result.rows.find((x) => x.key === row)?.label ?? row)
  const colLabel = col === null ? null : (result.split?.columns.find((c) => c.key === col)?.label ?? col)
  return {
    report: result.label,
    object,
    title: [rowLabel, colLabel].filter(Boolean).join(' · ') || 'All records',
    total: rs.length,
    records: rs.slice(0, DRILL_LIMIT).map((r) => ({ id: r.id, name: nameField && r.data[nameField] != null ? String(r.data[nameField]) : r.id, updated_at: r.updated_at })),
  }
}

function labelFor(f: FieldDef | undefined, v: unknown, names: Record<string, string>): string {
  if (!f) return String(v)
  switch (f.datatype) {
    case 'picklist':
    case 'multi_picklist': return f.picklist_values?.find((p) => p.value === v)?.label ?? String(v)
    case 'checkbox': return v ? 'Yes' : 'No'
    case 'lookup': return names[String(v)] ?? String(v)
    case 'score': return v === 'fail' ? 'Fail' : v === 'pass' ? 'Pass' : `${String(v)}%`
    case 'formula': return f.formula_type === 'checkbox' ? (v ? 'Yes' : 'No') : String(v)
    default: return String(v)
  }
}

/** Published reports, for the dashboard. */
export function listReports() {
  const { snap } = latestSnapshot()
  return {
    reports: Object.values(snap.reports ?? {}).flat().map((r) => ({ key: componentKey(r), object: r.object, object_label: snap.objects[r.object]?.plural_label ?? r.object, definition: r })),
  }
}

export function runReport(object: string, apiName: string, range: { from?: string; to?: string }) {
  const { snap } = latestSnapshot()
  const def = (snap.reports?.[object] ?? []).find((r) => r.api_name === apiName)
  if (!def) throw new PlatformError(404, 'REPORT_NOT_FOUND', `${object} has no report "${apiName}".`)
  return runReportDef(snap, def, range)
}

/** Run a report that is not published yet (the Studio's preview). Only checks that the object exists. */
export function previewReport(raw: unknown, range: { from?: string; to?: string }) {
  const parsed = ReportDef.safeParse(raw)
  if (!parsed.success) throw new PlatformError(422, 'SCHEMA_INVALID', 'The report is not valid yet.', { issues: parsed.error.issues.map((i) => ({ code: 'SCHEMA_INVALID', path: i.path.join('.'), message: i.message })) })
  const { snap } = latestSnapshot()
  return runReportDef(snap, parsed.data, range)
}

export { NUMERIC as REPORT_NUMERIC_TYPES }

// ---------- Scheduled reports ----------

const fmt = (r: ReportResult, v: number | null) => (v === null ? '—' : r.currency ? `₹${v.toLocaleString('en-IN')}` : v.toLocaleString('en-IN'))

/** The text of a scheduled report: the total, then the largest groups. */
export function reportSummary(r: ReportResult): string {
  const head = `${r.measure_label}: ${fmt(r, r.total)}${r.range.from ? ` (${r.range.from} to ${r.range.to})` : ''}.`
  if (!r.rows.length) return head
  const lines = r.rows.slice(0, 8).map((x) => `${x.label}: ${fmt(r, x.value)}`)
  return `${head}\nBy ${(r.group_label ?? '').toLowerCase()}:\n${lines.join('\n')}${r.rows.length > 8 ? `\n…and ${r.rows.length - 8} more` : ''}`
}

/**
 * Send every scheduled report that is due (run by the server every half minute, per organisation). A report is
 * due once a day (or each Monday) from its hour, India time, so a server that was down at that hour still sends it
 * the same day. It runs over all records (as the system), so it goes only to admins and managers.
 */
export function sweepReportSchedules(now = Date.now()) {
  const { snap } = latestSnapshot()
  const ist = new Date(now + 5.5 * 3_600_000)
  const today = ist.toISOString().slice(0, 10)
  const hour = ist.getUTCHours()
  const d = platformDb()
  let sent = 0
  for (const def of Object.values(snap.reports ?? {}).flat()) {
    const s = def.schedule
    if (!s || hour < s.hour || (s.every === 'week' && ist.getUTCDay() !== 1)) continue
    const key = componentKey(def)
    if (d.prepare('SELECT 1 FROM rpt_sent WHERE tenant_id = ? AND report_key = ? AND slot = ?').get(tenantId(), key, today)) continue
    const from = new Date(Date.parse(`${today}T00:00:00Z`) - (s.range_days - 1) * 86_400_000).toISOString().slice(0, 10)
    let result: ReportResult
    try {
      result = runReportDef(snap, def, { from, to: today })
    } catch (e) {
      console.error('scheduled report failed', key, e instanceof Error ? e.message : e)
      continue
    }
    const people = usersWithRole(s.roles, '')
    const out = deliver(people, { title: `Report: ${def.label}`, body: reportSummary(result), urgency: 'normal', source: `report:${key}`, link: '/reports', channels: ['email', 'push'] })
    d.prepare('INSERT INTO rpt_sent (tenant_id, report_key, slot, sent_at, recipients) VALUES (?, ?, ?, ?, ?)').run(tenantId(), key, today, nowIso(), out.sent)
    sent++
  }
  return sent
}
