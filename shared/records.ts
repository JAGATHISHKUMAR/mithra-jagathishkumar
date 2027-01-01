/**
 * Record coercion and validation from metadata (Bible Ch.8, §13.2). The server runs this as the authority; the
 * browser runs the same code for instant feedback, so a form never accepts what the server would refuse.
 * Lookup existence and uniqueness need the database and are checked on the server only.
 */
import { fieldsOf, isCalculated, type FieldDef, type FormDef, type LineColumn, type Snapshot } from './metadata.ts'
import { compileWel, evaluateWel, type CompiledWel, type WelContext } from './wel.ts'

export type RecordData = Record<string, unknown>
export type GeoValue = { lat: number; lng: number; label?: string }
export type RecordIssue = { field?: string; code: string; message: string }

const DATE = /^\d{4}-\d{2}-\d{2}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/
const PHONE = /^(?:\+91)?[0-9]{10,11}$/
/** Id of an uploaded file (rec_file). */
export const FILE_ID = /^FIL-[0-9A-Z]{10,30}$/

export const isBlank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0)

function validDate(s: string): boolean {
  if (!DATE.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}

/** Coerce one raw value to the stored shape, or return an issue. `null` clears the field. */
export function coerceValue(f: FieldDef, raw: unknown): { value: unknown } | { issue: RecordIssue } {
  const bad = (message: string, code = 'INVALID_VALUE') => ({ issue: { field: f.api_name, code, message } })
  if (isBlank(raw)) return { value: f.datatype === 'checkbox' ? false : null }
  const c = f.constraints ?? {}
  switch (f.datatype) {
    case 'text':
    case 'long_text': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return bad(`${f.label} must be text.`)
      const s = String(raw).trim()
      const max = c.max_length ?? (f.datatype === 'text' ? 255 : 10_000)
      if (s.length > max) return bad(`${f.label} can be at most ${max} characters.`, 'TOO_LONG')
      return { value: s }
    }
    case 'number':
    case 'currency':
    case 'percent': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/[,₹\s]/g, '')) : NaN
      if (!Number.isFinite(n)) return bad(`${f.label} must be a number.`)
      // Unless the field says otherwise: money is not negative, and not above ₹100 crore (a slipped finger).
      const min = c.min ?? (f.datatype === 'percent' || f.datatype === 'currency' ? 0 : undefined)
      const max = c.max ?? (f.datatype === 'percent' ? 100 : f.datatype === 'currency' ? 1_000_000_000 : undefined)
      if (min !== undefined && n < min) return bad(`${f.label} must be at least ${min}.`, 'OUT_OF_RANGE')
      if (max !== undefined && n > max) return bad(`${f.label} must be at most ${max}.`, 'OUT_OF_RANGE')
      return { value: f.datatype === 'currency' ? Math.round(n * 100) / 100 : n }
    }
    case 'checkbox':
      if (typeof raw === 'boolean') return { value: raw }
      if (raw === 'true' || raw === 'false') return { value: raw === 'true' }
      return bad(`${f.label} must be yes or no.`)
    case 'date':
      if (typeof raw !== 'string' || !validDate(raw)) return bad(`${f.label} must be a date (YYYY-MM-DD).`)
      if (raw < '1920-01-01' || raw > '2100-12-31') return bad(`Check the year of ${f.label.toLowerCase()}.`, 'OUT_OF_RANGE')
      return { value: raw }
    case 'datetime': {
      const d = typeof raw === 'string' ? new Date(raw) : null
      if (!d || Number.isNaN(d.getTime())) return bad(`${f.label} must be a date and time.`)
      return { value: d.toISOString() }
    }
    case 'picklist': {
      const allowed = (f.picklist_values ?? []).map((p) => p.value)
      if (typeof raw !== 'string' || !allowed.includes(raw)) return bad(`${f.label} must be one of: ${allowed.join(', ')}.`, 'NOT_IN_PICKLIST')
      return { value: raw }
    }
    case 'multi_picklist': {
      const allowed = new Set((f.picklist_values ?? []).map((p) => p.value))
      const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(';') : null
      if (!arr || !arr.every((v) => typeof v === 'string' && allowed.has(v))) return bad(`${f.label} has a value that is not in its list.`, 'NOT_IN_PICKLIST')
      return { value: [...new Set(arr as string[])] }
    }
    case 'lookup':
      if (typeof raw !== 'string' || !/^[A-Z]{3}-[0-9A-Z]{10,30}$/.test(raw)) return bad(`${f.label} must link to a record.`)
      return { value: raw }
    case 'geo_point': {
      const g = raw as Partial<GeoValue>
      if (typeof g !== 'object' || typeof g.lat !== 'number' || typeof g.lng !== 'number' || Math.abs(g.lat) > 90 || Math.abs(g.lng) > 180)
        return bad(`${f.label} must be a point on the map.`)
      const out: GeoValue = { lat: Math.round(g.lat * 1e6) / 1e6, lng: Math.round(g.lng * 1e6) / 1e6 }
      if (typeof g.label === 'string' && g.label.trim()) out.label = g.label.trim().slice(0, 200)
      return { value: out }
    }
    case 'phone': {
      const s = String(raw).replace(/[\s()-]/g, '')
      if (!PHONE.test(s)) return bad(`${f.label} must be a 10-digit number, optionally starting with +91.`)
      return { value: s.startsWith('+91') ? s : s.length === 10 ? `+91${s}` : s }
    }
    case 'email': {
      const s = String(raw).trim().toLowerCase()
      if (!EMAIL.test(s)) return bad(`${f.label} must be an email address.`)
      return { value: s }
    }
    case 'url': {
      const s = String(raw).trim()
      if (!/^https?:\/\/[^\s]+\.[^\s]+$/.test(s)) return bad(`${f.label} must start with https://.`)
      return { value: s }
    }
    case 'photo': {
      const arr = Array.isArray(raw) ? raw : [raw]
      if (!arr.every((v) => typeof v === 'string' && FILE_ID.test(v))) return bad(`${f.label} must be photos taken in MITHRA.`)
      const ids = [...new Set(arr as string[])]
      const max = f.capture?.max ?? 10
      const min = f.capture?.min ?? 0
      if (ids.length > max) return bad(`${f.label} takes at most ${max} photo${max === 1 ? '' : 's'}.`, 'TOO_MANY_PHOTOS')
      if (ids.length < min) return bad(`${f.label} needs at least ${min} photo${min === 1 ? '' : 's'}.`, 'TOO_FEW_PHOTOS')
      return { value: ids }
    }
    case 'signature':
      if (typeof raw !== 'string' || !FILE_ID.test(raw)) return bad(`${f.label} must be signed on the screen.`)
      return { value: raw }
    case 'formula':
    case 'score':
      return bad(`${f.label} is calculated, so it cannot be typed in.`, 'CALCULATED_FIELD')
    case 'line_items':
      return coerceRows(f, raw)
  }
}

const rowFormulas = new Map<string, CompiledWel>()
const rowFormula = (src: string) => rowFormulas.get(src) ?? rowFormulas.set(src, compileWel(src)).get(src)!

/** One cell of a line-items row, or the reason it does not fit its column. */
function coerceCell(c: LineColumn, raw: unknown): { value: unknown } | { message: string } {
  if (isBlank(raw)) return { value: c.datatype === 'checkbox' ? false : null }
  switch (c.datatype) {
    case 'text': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return { message: `${c.label} must be text.` }
      const s = String(raw).trim()
      return s.length > 255 ? { message: `${c.label} can be at most 255 characters.` } : { value: s }
    }
    case 'number':
    case 'currency': {
      const n = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.replace(/[,₹\s]/g, '')) : NaN
      if (!Number.isFinite(n)) return { message: `${c.label} must be a number.` }
      return { value: c.datatype === 'currency' ? Math.round(n * 100) / 100 : n }
    }
    case 'checkbox':
      return typeof raw === 'boolean' ? { value: raw } : raw === 'true' || raw === 'false' ? { value: raw === 'true' } : { message: `${c.label} must be yes or no.` }
    case 'picklist':
      return typeof raw === 'string' && (c.options ?? []).includes(raw) ? { value: raw } : { message: `${c.label} must be one of: ${(c.options ?? []).join(', ')}.` }
    case 'date':
      return typeof raw === 'string' && validDate(raw) ? { value: raw } : { message: `${c.label} must be a date (YYYY-MM-DD).` }
  }
}

/**
 * Line items: a list of rows, each with the table's columns. Empty rows are dropped; calculated columns are worked
 * out from the other cells of their row, so a typed value never overrides them.
 */
function coerceRows(f: FieldDef, raw: unknown): { value: unknown } | { issue: RecordIssue } {
  const bad = (message: string, code = 'INVALID_VALUE') => ({ issue: { field: f.api_name, code, message } })
  const t = f.table
  if (!t) return bad(`${f.label} has no columns yet.`)
  let list = raw
  if (typeof raw === 'string') {
    try { list = JSON.parse(raw) } catch { return bad(`${f.label} must be a list of rows.`) }
  }
  if (!Array.isArray(list)) return bad(`${f.label} must be a list of rows.`)
  const rows: Record<string, unknown>[] = []
  for (const [i, r] of list.entries()) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return bad(`Row ${i + 1} of ${f.label} is not a row.`)
    const cells = r as Record<string, unknown>
    const unknown = Object.keys(cells).find((k) => !t.columns.some((c) => c.key === k))
    if (unknown) return bad(`Row ${i + 1} of ${f.label}: there is no column "${unknown}".`)
    const typed = t.columns.filter((c) => !c.formula)
    if (typed.every((c) => isBlank(cells[c.key]) || (c.datatype === 'checkbox' && cells[c.key] === false))) continue
    const row: Record<string, unknown> = {}
    for (const c of typed) {
      const v = coerceCell(c, cells[c.key])
      if ('message' in v) return bad(`Row ${i + 1} of ${f.label}: ${v.message}`)
      if (c.required && isBlank(v.value)) return bad(`Row ${i + 1} of ${f.label}: ${c.label} is required.`, 'REQUIRED')
      row[c.key] = v.value
    }
    for (const c of t.columns.filter((x) => x.formula)) {
      const cw = rowFormula(c.formula!)
      const v = cw.ok ? evaluateWel(cw, { record: row }) : null
      row[c.key] = typeof v === 'number' && Number.isFinite(v) ? (c.datatype === 'currency' ? Math.round(v * 100) / 100 : Math.round(v * 1e6) / 1e6) : null
    }
    rows.push(row)
  }
  if (rows.length > t.max_rows) return bad(`${f.label} can have at most ${t.max_rows} rows.`, 'TOO_MANY_ROWS')
  return { value: rows.length ? rows : null }
}

/**
 * The columns worth a total: quantities and worked-out amounts. A typed amount column (a rate or unit price) is
 * left out when the table works out its own amount, because adding up unit prices means nothing.
 */
export function totalColumns(cols: LineColumn[]): LineColumn[] {
  const workedOut = cols.some((c) => c.formula)
  return cols.filter((c) => c.datatype === 'number' || (c.datatype === 'currency' && (!workedOut || !!c.formula)))
}

/** Work out the calculated columns of rows being typed (the form shows them as the person types). */
export function liveRows(f: FieldDef, rows: Record<string, unknown>[]): Record<string, unknown>[] {
  const calc = (f.table?.columns ?? []).filter((c) => c.formula)
  if (!calc.length) return rows
  return rows.map((r) => {
    const out = { ...r }
    for (const c of calc) {
      const cw = rowFormula(c.formula!)
      const typed: Record<string, unknown> = {}
      for (const col of f.table!.columns) if (!col.formula) { const v = coerceCell(col, r[col.key]); typed[col.key] = 'value' in v ? v.value : null }
      const v = cw.ok ? evaluateWel(cw, { record: typed }) : null
      out[c.key] = typeof v === 'number' && Number.isFinite(v) ? (c.datatype === 'currency' ? Math.round(v * 100) / 100 : Math.round(v * 1e6) / 1e6) : null
    }
    return out
  })
}

/** Shape a formula's result as its field stores it; anything that does not fit is blank. */
export function formulaValue(f: FieldDef, v: unknown): unknown {
  switch (f.formula_type ?? 'number') {
    case 'number': return typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null
    case 'checkbox': return v === true
    case 'date': return typeof v === 'string' && validDate(v.slice(0, 10)) ? v.slice(0, 10) : null
    case 'text': return v === null || v === undefined ? null : (typeof v === 'object' ? JSON.stringify(v) : String(v)).slice(0, 255)
  }
}

/** How one scored checklist answer counts: pass, fail, or not at all (unanswered or "not applicable"). */
export function scoreAnswer(f: FieldDef, v: unknown): 'pass' | 'fail' | null {
  const s = f.scoring
  if (!s) return null
  if (f.datatype === 'checkbox') return v === true ? 'pass' : 'fail'
  if (isBlank(v)) return null
  if (f.datatype === 'picklist') {
    if (s.na?.includes(String(v))) return null
    return s.pass?.includes(String(v)) ? 'pass' : 'fail'
  }
  const n = Number(v)
  if (!Number.isFinite(n)) return null
  return (s.pass_min === undefined || n >= s.pass_min) && (s.pass_max === undefined || n <= s.pass_max) ? 'pass' : 'fail'
}

export type ScoreSummary = {
  /** Earned weight as a share of the weight of the questions answered, 0–100 (one decimal); null when none is answered. */
  percent: number | null
  earned: number
  possible: number
  /** Labels of critical questions that failed: any one fails the inspection. */
  critical_failed: string[]
  answered: number
}

/** Add up the scored questions of a record (Bible §30.2). */
export function scoreRecord(fields: FieldDef[], data: RecordData): ScoreSummary {
  let earned = 0
  let possible = 0
  let answered = 0
  const critical_failed: string[] = []
  for (const f of fields) {
    if (!f.scoring) continue
    const r = scoreAnswer(f, data[f.api_name])
    if (r === null) continue
    answered++
    possible += f.scoring.weight
    if (r === 'pass') earned += f.scoring.weight
    else if (f.scoring.critical) critical_failed.push(f.label)
  }
  return { percent: possible ? Math.round((earned / possible) * 1000) / 10 : null, earned, possible, critical_failed, answered }
}

/** What a score field stores: the percentage, or "pass" / "fail" (fail on any critical fail, or below the pass mark). */
export function scoreValue(f: FieldDef, s: ScoreSummary): number | string | null {
  if (s.percent === null) return null
  if (f.score?.output !== 'result') return s.percent
  return s.critical_failed.length || s.percent < (f.score?.pass_mark ?? 0) ? 'fail' : 'pass'
}

/**
 * Work out every calculated field of a record, in field order. A formula sees the other fields, never another
 * calculated one; score fields add up the scored questions afterwards.
 */
export function applyFormulas(fields: FieldDef[], data: RecordData, prior: RecordData | null, today?: string): RecordData {
  const formulas = fields.filter((f) => f.datatype === 'formula' && f.formula)
  const scores = fields.filter((f) => f.datatype === 'score')
  if (!formulas.length && !scores.length) return data
  const names = new Set(fields.filter((f) => !isCalculated(f)).map((f) => f.api_name))
  const out = { ...data }
  // Rows still being typed carry no worked-out amounts yet: work them out first, so SUM_OF in the form matches the server.
  let seen = data
  for (const f of fields) if (f.datatype === 'line_items' && Array.isArray(data[f.api_name])) seen = { ...seen, [f.api_name]: liveRows(f, data[f.api_name] as Record<string, unknown>[]) }
  for (const f of formulas) {
    const c = compileWel(f.formula!, names)
    out[f.api_name] = c.ok ? formulaValue(f, evaluateWel(c, { record: seen, prior, today })) : null
  }
  if (scores.length) {
    const s = scoreRecord(fields, out)
    for (const f of scores) out[f.api_name] = scoreValue(f, s)
  }
  return out
}

/** Fields placed on a form and visible for this record (conditional visibility via WEL). */
export function visibleFormFields(form: FormDef | undefined, data: RecordData, prior: RecordData | null, today?: string): Map<string, { required: boolean }> {
  const out = new Map<string, { required: boolean }>()
  if (!form) return out
  const ctx: WelContext = { record: data, prior, today }
  for (const s of form.sections) {
    if (s.visible_when) {
      const c = compileWel(s.visible_when)
      if (c.ok && evaluateWel(c, ctx) !== true) continue
    }
    for (const p of s.fields) {
      if (p.visible_when) {
        const c = compileWel(p.visible_when)
        if (c.ok && evaluateWel(c, ctx) !== true) continue
      }
      out.set(p.field, { required: !!p.required })
    }
  }
  return out
}

export type ValidateOptions = {
  /** The record before the change (updates); null for creates. */
  prior: RecordData | null
  /** The form the person used: its extra requiredness applies to visible fields only. */
  form?: FormDef
  today?: string
  /** Partial update: only `input` keys change; others keep `prior` values. */
  partial?: boolean
  /**
   * The server has copied "filled from the linked record" fields already. In the browser they are not known until
   * saved, so their requiredness is left to the server.
   */
  filled?: boolean
}

/**
 * Coerce `input` into a complete record and validate it: datatypes, requiredness, picklists, validation rules.
 * Unknown keys are errors (the generated API is strict). Values of deleted fields stay in the stored record untouched.
 */
export function validateRecord(snap: Snapshot, object: string, input: RecordData, opts: ValidateOptions): { data: RecordData; issues: RecordIssue[] } {
  const fields = fieldsOf(snap, object)
  const byName = new Map(fields.map((f) => [f.api_name, f]))
  const issues: RecordIssue[] = []
  const data: RecordData = { ...(opts.prior ?? {}) }

  for (const [k, raw] of Object.entries(input)) {
    const f = byName.get(k)
    if (!f) {
      issues.push({ field: k, code: 'UNKNOWN_FIELD', message: `There is no field "${k}" on this object.` })
      continue
    }
    const r = coerceValue(f, raw)
    if ('issue' in r) issues.push(r.issue)
    else data[k] = r.value
  }

  // Defaults on create.
  if (!opts.prior)
    for (const f of fields)
      if (f.default !== undefined && isBlank(data[f.api_name])) {
        const r = coerceValue(f, f.default)
        if ('value' in r) data[f.api_name] = r.value
      }

  // Calculated fields are worked out here, so every writer (forms, API, automations, imports) gets the same value.
  Object.assign(data, applyFormulas(fields, data, opts.prior, opts.today))

  const onForm = visibleFormFields(opts.form, data, opts.prior, opts.today)
  for (const f of fields) {
    // Schema-required fields are always required; form-required only when shown on the form.
    const required = f.required || onForm.get(f.api_name)?.required
    if (!required || f.datatype === 'checkbox' || isCalculated(f) || (f.fill_from && !opts.filled)) continue
    if (opts.form && !f.required && !onForm.has(f.api_name)) continue
    if (isBlank(data[f.api_name]) && !issues.some((i) => i.field === f.api_name)) issues.push({ field: f.api_name, code: 'REQUIRED', message: `${f.label} is required.` })
  }

  if (!issues.length) {
    const fieldSet = new Set(fields.map((f) => f.api_name))
    for (const rule of snap.validation_rules[object] ?? []) {
      if (!rule.active) continue
      const c = compileWel(rule.error_when, fieldSet)
      if (!c.ok) continue
      if (evaluateWel(c, { record: data, prior: opts.prior, today: opts.today }) === true) issues.push({ field: rule.field, code: 'VALIDATION_RULE', message: rule.message })
    }
  }
  return { data, issues }
}

/** The display name of a record: its object's name field, else the id. */
export function recordName(snap: Snapshot, object: string, r: { id: string; data: RecordData }): string {
  const nf = snap.objects[object]?.name_field
  const v = nf ? r.data[nf] : null
  return typeof v === 'string' && v.trim() ? v : r.id
}
