import type { FieldDef, ListViewDef, Snapshot } from '../../../shared/metadata.ts'

const DATE_TYPES = new Set(['date', 'datetime'])
const pad = (n: number) => String(n).padStart(2, '0')

/** The field a board groups by: the view's choice, else the workflow's status, else the first picklist. Same order as the server's check. */
export function boardFieldOf(snap: Snapshot, object: string, fields: FieldDef[], view?: ListViewDef): FieldDef | null {
  const name = view?.board_field ?? snap.workflows?.[object]?.state_field
  const f = name ? fields.find((x) => x.api_name === name) : fields.find((x) => x.datatype === 'picklist' && !x.fill_from)
  return f && f.datatype === 'picklist' && !f.fill_from ? f : null
}

/** The date a calendar places records by: the view's choice, else the first date or date-and-time field. */
export function dateFieldOf(fields: FieldDef[], view?: ListViewDef): FieldDef | null {
  const ok = (f: FieldDef) => DATE_TYPES.has(f.datatype) || (f.datatype === 'formula' && f.formula_type === 'date')
  const f = view?.date_field ? fields.find((x) => x.api_name === view.date_field) : fields.find(ok)
  return f && ok(f) ? f : null
}

export const monthOf = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
export const validMonth = (m: string | null) => (m && /^\d{4}-(0[1-9]|1[0-2])$/.test(m) ? m : monthOf())

/** The WEL filter the server applies for one month, a day wider each side because date-and-time values are stored in UTC. */
export function monthFilter(field: FieldDef, month: string | null): string {
  const [y, m] = validMonth(month).split('-').map(Number)
  const from = new Date(y, m - 1, 0)
  const to = new Date(y, m, 1)
  return `DAYS_BETWEEN("${localDay(from)}", ${field.api_name}) >= 0 AND DAYS_BETWEEN(${field.api_name}, "${localDay(to)}") >= 0`
}

/** The local day (YYYY-MM-DD) of a date, a date value, or a date-and-time value. */
export function localDay(v: unknown): string | null {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v
  const d = v instanceof Date ? v : typeof v === 'string' ? new Date(v) : null
  return d && !Number.isNaN(d.getTime()) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : null
}
