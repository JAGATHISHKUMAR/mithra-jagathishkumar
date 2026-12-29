/**
 * Combined charts on the Reports dashboard: two to four published reports, grouped the same way, shown as one
 * chart with a bar per report in each group (for example visits and collections by officer).
 *
 * - Each report still runs as the person viewing it, through the same row access, so a combined chart never shows
 *   more than its reports would one by one.
 * - One axis only: the reports must all be counts/numbers or all money, never a mix; split reports (already a
 *   table of columns) cannot be combined. A mismatch is explained, not drawn.
 * - Groups are matched by their label (an officer's name, a month); at most 12 groups, in the first report's order.
 */
import { z } from 'zod/v4'
import { componentKey } from '../../shared/metadata.ts'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { latestSnapshot, PlatformError } from './registry.ts'
import { runReport, type ReportResult } from './reports.ts'

export const COMBO_MAX_GROUPS = 12
export const ComboBody = z.object({
  label: z.string().trim().min(1, 'Name the chart.').max(80),
  reports: z.array(z.string().regex(/^[a-z0-9_]+\.[a-z0-9_]+$/)).min(2, 'Choose at least two reports.').max(4, 'At most four reports fit one chart.'),
})

type ComboRow = { combo_id: string; label: string; reports: string; created_by: string; created_at: string }

const published = () => {
  const { snap } = latestSnapshot()
  return new Map(Object.values(snap.reports ?? {}).flat().map((r) => [componentKey(r), r]))
}

function view(r: ComboRow) {
  const pub = published()
  const keys = JSON.parse(r.reports) as string[]
  return { id: r.combo_id, label: r.label, reports: keys.map((k) => ({ key: k, label: pub.get(k)?.label ?? null })), created_at: r.created_at }
}

export function listCombos() {
  const rows = platformDb().prepare('SELECT * FROM report_combo WHERE tenant_id = ? ORDER BY created_at').all(tenantId()) as ComboRow[]
  return { combos: rows.map(view) }
}

/** Why these reports cannot share one chart, or null. Checked on the definitions, before anything runs. */
function mismatch(keys: string[]): string | null {
  const pub = published()
  const { snap } = latestSnapshot()
  const defs = keys.map((k) => pub.get(k))
  const missing = keys.find((_, i) => !defs[i])
  if (missing) return `There is no published report ${missing}.`
  if (new Set(keys).size !== keys.length) return 'A report is chosen twice.'
  const ds = defs.map((d) => d!)
  const flat = ds.find((d) => !d.group_by)
  if (flat) return `${flat.label} is one number, not grouped, so it has nothing to put side by side.`
  const split = ds.find((d) => d.split_by)
  if (split) return `${split.label} is split into columns, so it is already a table and cannot share a chart.`
  const money = ds.map((d) => !!d.measure.field && d.measure.agg !== 'count' && snap.fields[d.object]?.find((f) => f.api_name === d.measure.field)?.datatype === 'currency')
  if (money.some((m) => m !== money[0])) return 'Some of these measure money and some do not; one chart has one scale. Make two charts instead.'
  return null
}

export function createCombo(body: z.infer<typeof ComboBody>) {
  const why = mismatch(body.reports)
  if (why) throw new PlatformError(422, 'COMBO_MISMATCH', why)
  const id = newId('cmb')
  platformDb().prepare('INSERT INTO report_combo (combo_id, tenant_id, label, reports, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, tenantId(), body.label, JSON.stringify(body.reports), currentActor().id, nowIso())
  return view(platformDb().prepare('SELECT * FROM report_combo WHERE tenant_id = ? AND combo_id = ?').get(tenantId(), id) as ComboRow)
}

export function deleteCombo(id: string) {
  if (!platformDb().prepare('DELETE FROM report_combo WHERE tenant_id = ? AND combo_id = ?').run(tenantId(), id).changes) throw new PlatformError(404, 'COMBO_NOT_FOUND', 'There is no such chart.')
  return listCombos()
}

/** Run every report of the chart as the viewer and line their groups up. */
export function runCombo(id: string, range: { from?: string; to?: string }) {
  const r = platformDb().prepare('SELECT * FROM report_combo WHERE tenant_id = ? AND combo_id = ?').get(tenantId(), id) as ComboRow | undefined
  if (!r) throw new PlatformError(404, 'COMBO_NOT_FOUND', 'There is no such chart.')
  const keys = JSON.parse(r.reports) as string[]
  const why = mismatch(keys)
  if (why) throw new PlatformError(409, 'COMBO_MISMATCH', `${r.label} can no longer be drawn: ${why}`, { remediation: 'Remove this chart and make it again from the reports as they are now.' })
  const results: ReportResult[] = keys.map((k) => {
    const [object, name] = k.split('.')
    return runReport(object, name, range)
  })
  const order: string[] = []
  for (const res of results) for (const row of res.rows) if (!order.includes(row.label) && row.key !== '~') order.push(row.label)
  const groups = order.slice(0, COMBO_MAX_GROUPS)
  const rest = order.length > groups.length
  return {
    id: r.combo_id,
    label: r.label,
    currency: results[0].currency,
    group_label: results[0].group_label,
    range: results[0].range,
    truncated: rest || results.some((x) => x.truncated),
    series: results.map((x) => ({ key: x.key, label: x.label, object_label: x.object_label, measure_label: x.measure_label, total: x.total })),
    groups: groups.map((label) => ({ label, values: results.map((x) => x.rows.find((row) => row.label === label)?.value ?? null) })),
  }
}
