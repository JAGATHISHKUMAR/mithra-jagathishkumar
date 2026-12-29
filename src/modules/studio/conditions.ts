import type { FieldDef } from '../../../shared/metadata.ts'

/**
 * Conditions as rows ("Outcome is Promise to pay", "PTP date is not empty"), for admins who do not write formulas.
 * Rows turn into WEL, and simple WEL turns back into rows, so both views edit the same expression. Anything the
 * rows cannot express stays a formula.
 */
export type Op = 'eq' | 'ne' | 'gt' | 'lt' | 'ge' | 'le' | 'blank' | 'not_blank' | 'changed' | 'contains' | 'is_true' | 'is_false'
export type Row = { field: string; op: Op; value: string }
export type Rows = { join: 'AND' | 'OR'; rows: Row[] }

const NUMERIC = new Set(['number', 'currency', 'percent'])
const DATES = new Set(['date', 'datetime'])
/** "Today" as a value of a date condition. */
export const TODAY = 'TODAY()'

/** Conditions see a score as what it holds: a percentage, or a pass / fail choice. */
export const asConditionField = (f: FieldDef): FieldDef =>
  f.datatype !== 'score' ? f : f.score?.output === 'result' ? { ...f, datatype: 'picklist', picklist_values: [{ value: 'pass', label: 'Pass' }, { value: 'fail', label: 'Fail' }] } : { ...f, datatype: 'percent' }

/** The type a condition compares: a calculated field compares as what it produces. */
const effType = (f: FieldDef | undefined) => (f?.datatype === 'formula' ? (f.formula_type ?? 'number') : f?.datatype)

export function opsFor(f: FieldDef | undefined): { op: Op; label: string }[] {
  const dt = effType(f)
  const common: { op: Op; label: string }[] = [{ op: 'blank', label: 'is empty' }, { op: 'not_blank', label: 'is not empty' }, { op: 'changed', label: 'was changed' }]
  if (dt === 'checkbox') return [{ op: 'is_true', label: 'is ticked' }, { op: 'is_false', label: 'is not ticked' }, { op: 'changed', label: 'was changed' }]
  if (dt && NUMERIC.has(dt)) return [{ op: 'eq', label: 'is' }, { op: 'ne', label: 'is not' }, { op: 'gt', label: 'is more than' }, { op: 'ge', label: 'is at least' }, { op: 'lt', label: 'is less than' }, { op: 'le', label: 'is at most' }, ...common]
  if (dt && DATES.has(dt)) return [{ op: 'eq', label: 'is on' }, { op: 'lt', label: 'is before' }, { op: 'gt', label: 'is after' }, { op: 'le', label: 'is on or before' }, { op: 'ge', label: 'is on or after' }, ...common]
  if (dt === 'picklist') return [{ op: 'eq', label: 'is' }, { op: 'ne', label: 'is not' }, ...common]
  if (dt === 'geo_point' || dt === 'lookup' || dt === 'photo' || dt === 'signature') return common
  return [{ op: 'eq', label: 'is' }, { op: 'ne', label: 'is not' }, { op: 'contains', label: 'contains' }, ...common]
}

export const needsValue = (op: Op) => !['blank', 'not_blank', 'changed', 'is_true', 'is_false'].includes(op)

const SYM: Partial<Record<Op, string>> = { eq: '=', ne: '<>', gt: '>', lt: '<', ge: '>=', le: '<=' }
const quote = (s: string) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

function literal(v: string, f: FieldDef | undefined): string {
  const dt = effType(f)
  if (dt && NUMERIC.has(dt) && v.trim() !== '' && Number.isFinite(Number(v))) return String(Number(v))
  if (dt && DATES.has(dt) && v === TODAY) return TODAY
  return quote(v)
}

/** A row is complete when it has a field and, where its operator needs one, a value. */
export const rowComplete = (r: Row) => !!r.field && (!needsValue(r.op) || r.value.trim() !== '')

export function rowToWel(r: Row, f: FieldDef | undefined): string {
  switch (r.op) {
    case 'blank': return `ISBLANK(${r.field})`
    case 'not_blank': return `NOT(ISBLANK(${r.field}))`
    case 'changed': return `ISCHANGED(${r.field})`
    case 'is_true': return `${r.field} = TRUE`
    case 'is_false': return `${r.field} = FALSE`
    case 'contains': return `CONTAINS(${r.field}, ${quote(r.value)})`
    default: return `${r.field} ${SYM[r.op]} ${literal(r.value, f)}`
  }
}

export function rowsToWel(c: Rows, fields: FieldDef[]): string {
  const by = new Map(fields.map((f) => [f.api_name, f]))
  return c.rows.filter(rowComplete).map((r) => rowToWel(r, by.get(r.field))).join(` ${c.join} `)
}

/** Split at top-level AND / OR (outside brackets and quotes). Mixed joins are not rows. */
function splitTop(src: string): { parts: string[]; join: 'AND' | 'OR' } | null {
  const parts: string[] = []
  const joins = new Set<string>()
  let depth = 0
  let q: string | null = null
  let start = 0
  for (let i = 0; i < src.length; i++) {
    const c = src[i]
    if (q) {
      if (c === '\\') i++
      else if (c === q) q = null
      continue
    }
    if (c === "'" || c === '"') q = c
    else if (c === '(') depth++
    else if (c === ')') depth--
    else if (depth === 0) {
      const m = /^\s+(AND|OR)\s+|^\s*(&&|\|\|)\s*/i.exec(src.slice(i))
      if (m && (m[1] || m[2])) {
        parts.push(src.slice(start, i))
        const j = (m[1] ?? m[2]).toUpperCase()
        joins.add(j === '&&' ? 'AND' : j === '||' ? 'OR' : j)
        i += m[0].length - 1
        start = i + 1
      }
    }
  }
  parts.push(src.slice(start))
  if (joins.size > 1) return null
  return { parts: parts.map((p) => p.trim()), join: (joins.values().next().value as 'AND' | 'OR' | undefined) ?? 'AND' }
}

const ID = '((?:mw|c)__[a-z][a-z0-9_]*)'
const unquote = (s: string): string | null => {
  const m = /^(['"])((?:\\.|(?!\1).)*)\1$/.exec(s.trim())
  return m ? m[2].replace(/\\(.)/g, '$1') : null
}

function parseClause(s: string): Row | null {
  let m: RegExpExecArray | null
  if ((m = new RegExp(`^NOT\\s*\\(\\s*ISBLANK\\s*\\(\\s*${ID}\\s*\\)\\s*\\)$`, 'i').exec(s))) return { field: m[1], op: 'not_blank', value: '' }
  if ((m = new RegExp(`^ISBLANK\\s*\\(\\s*${ID}\\s*\\)$`, 'i').exec(s))) return { field: m[1], op: 'blank', value: '' }
  if ((m = new RegExp(`^ISCHANGED\\s*\\(\\s*${ID}\\s*\\)$`, 'i').exec(s))) return { field: m[1], op: 'changed', value: '' }
  if ((m = new RegExp(`^CONTAINS\\s*\\(\\s*${ID}\\s*,\\s*(.+)\\)$`, 'i').exec(s))) {
    const v = unquote(m[2])
    return v === null ? null : { field: m[1], op: 'contains', value: v }
  }
  if ((m = new RegExp(`^${ID}\\s*(==|=|!=|<>|>=|<=|>|<)\\s*(.+)$`).exec(s))) {
    const sym = m[2] === '==' ? '=' : m[2] === '!=' ? '<>' : m[2]
    const op = (Object.entries(SYM).find(([, v]) => v === sym)?.[0] ?? 'eq') as Op
    const rhs = m[3].trim()
    if (/^TRUE$/i.test(rhs) && (op === 'eq' || op === 'ne')) return { field: m[1], op: op === 'eq' ? 'is_true' : 'is_false', value: '' }
    if (/^FALSE$/i.test(rhs) && (op === 'eq' || op === 'ne')) return { field: m[1], op: op === 'eq' ? 'is_false' : 'is_true', value: '' }
    if (/^TODAY\(\s*\)$/i.test(rhs)) return { field: m[1], op, value: TODAY }
    if (/^-?\d+(\.\d+)?$/.test(rhs)) return { field: m[1], op, value: rhs }
    const v = unquote(rhs)
    return v === null ? null : { field: m[1], op, value: v }
  }
  return null
}

/** Rows for this expression, or null when it needs the formula view. */
export function parseWel(src: string): Rows | null {
  if (!src.trim()) return { join: 'AND', rows: [] }
  const split = splitTop(src.trim())
  if (!split) return null
  const rows: Row[] = []
  for (const p of split.parts) {
    const r = parseClause(p)
    if (!r) return null
    rows.push(r)
  }
  return { join: split.join, rows }
}

/** Plain-language reading of a condition: "Outcome is Promise to pay and PTP date is not empty". */
export function describeWel(src: string | undefined, fields: FieldDef[]): string | null {
  if (!src?.trim()) return null
  const by = new Map(fields.map((f) => [f.api_name, asConditionField(f)]))
  const c = parseWel(src)
  if (!c || !c.rows.length) return describeOther(src, by)
  const one = (r: Row) => {
    const f = by.get(r.field)
    const op = opsFor(f).find((o) => o.op === r.op)?.label ?? r.op
    if (!needsValue(r.op)) return `${f?.label ?? r.field} ${op}`
    const v = r.value === TODAY ? 'today' : f?.picklist_values?.find((p) => p.value === r.value)?.label ?? r.value
    return `${f?.label ?? r.field} ${op} ${f && (NUMERIC.has(f.datatype) || r.value === TODAY) ? v : `“${v}”`}`
  }
  return c.rows.map(one).join(c.join === 'AND' ? ' and ' : ' or ')
}

// Words for "NOT (Parts cost > 10000)": the opposite comparison, said as a negation so a blank value reads right.
const NOT_WORDS: Partial<Record<Op, string>> = { eq: 'is not', ne: 'is', gt: 'is not more than', lt: 'is not less than', ge: 'is less than', le: 'is more than', blank: 'is not empty', not_blank: 'is empty', contains: 'does not contain', is_true: 'is not ticked', is_false: 'is ticked' }

/**
 * Plain words for a few common formulas the condition rows do not edit: a tick box on its own ("mw__signed_off"),
 * and NOT(…) around one simple condition. Only the wording: the formula itself is not changed.
 */
function describeOther(src: string, by: Map<string, FieldDef>): string | null {
  let s = src.trim()
  while (/^\((.*)\)$/s.test(s) && parseWel(s.slice(1, -1)) !== null) s = s.slice(1, -1).trim()
  const label = (api: string) => by.get(api)?.label ?? null
  let m = new RegExp(`^${ID}$`).exec(s)
  if (m && label(m[1])) return `${label(m[1])} is ticked`
  m = new RegExp(`^NOT\\s*\\(\\s*${ID}\\s*\\)$`, 'i').exec(s)
  if (m && label(m[1])) return `${label(m[1])} is not ticked`
  m = /^NOT\s*\((.*)\)$/is.exec(s)
  if (m) {
    const inner = parseWel(m[1].trim())
    if (inner && inner.rows.length === 1) {
      const r = inner.rows[0]
      const f = by.get(r.field)
      if (!f) return null
      const words = NOT_WORDS[r.op]
      if (!words) return null
      if (!needsValue(r.op)) return `${f.label} ${words}`
      const v = r.value === TODAY ? 'today' : f.picklist_values?.find((p) => p.value === r.value)?.label ?? r.value
      return `${f.label} ${words} ${NUMERIC.has(f.datatype) || r.value === TODAY ? v : `“${v}”`}`
    }
  }
  return null
}
