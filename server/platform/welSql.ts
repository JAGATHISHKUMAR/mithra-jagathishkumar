/**
 * The simple formulas that people put on list views ("Status is Overdue", "Days late over 30", "Outcome is not blank"),
 * as SQL with exactly the meaning shared/wel.ts gives them, so the database can filter, order and page them without every
 * record being read. Anything else (arithmetic, functions, text order, a mix of types) is not translated: it returns null
 * and the formula is evaluated record by record as before.
 *
 * Supported, each answering strictly true or false (never "unknown"), as WEL's own comparisons do:
 *   field = 'text'      field != 'text'      text-like fields; any letter case; a blank field is never equal
 *   field > 30   >=  <  <=  =  !=            number fields with a number; a blank field is never greater or less
 *   ISBLANK(field)                           text-like and number fields
 *   a AND b    a OR b    NOT a               of those
 * tests/qa/wel-sql.test.mjs checks every one of these against the evaluator on thousands of random records.
 */
import type { FieldDef } from '../../shared/metadata.ts'
import type { compileWel } from '../../shared/wel.ts'

type Compiled = Extract<ReturnType<typeof compileWel>, { ok: true }>
export type WelNode = Compiled['node']
export type SqlPart = { sql: string; args: (string | number)[] }

const TEXTY = new Set(['text', 'long_text', 'phone', 'email', 'picklist', 'lookup', 'date', 'datetime'])
const NUMERIC = new Set(['number', 'currency', 'percent'])
const SAFE_FIELD = /^[A-Za-z][A-Za-z0-9_]{0,62}$/

/** Whether SQLite's lower() (ASCII only) folds this lower-cased text as JavaScript does (see data.ts). */
export const lowersTheSame = (s: string) => !s.includes('\u0307') && [...s].every((ch) => ch.charCodeAt(0) < 128 || ch.toLowerCase() === ch.toUpperCase())

const value = (name: string) => `json_extract(data, '$.${name}')`
const FLIP: Record<string, string> = { '<': '>', '<=': '>=', '>': '<', '>=': '<=', '=': '=', '!=': '!=' }

function comparison(op: string, l: WelNode, r: WelNode, fields: Map<string, FieldDef>): SqlPart | null {
  // The field on the left, the literal on the right (turn "30 < days" round).
  if (l.k === 'lit' && r.k === 'ref') return comparison(FLIP[op] ?? op, r, l, fields)
  if (l.k !== 'ref' || r.k !== 'lit') return null
  const f = fields.get(l.name)
  if (!f || !SAFE_FIELD.test(l.name)) return null
  const x = value(l.name)
  if (NUMERIC.has(f.datatype)) {
    if (typeof r.v !== 'number' || !Number.isFinite(r.v)) return null
    if (op === '!=') return { sql: `NOT COALESCE(${x} = ?, 0)`, args: [r.v] }
    if (!['=', '<', '<=', '>', '>='].includes(op)) return null
    return { sql: `COALESCE(${x} ${op} ?, 0)`, args: [r.v] }
  }
  if (TEXTY.has(f.datatype) && (op === '=' || op === '!=')) {
    // A blank on the other side has its own rule (blank equals blank): leave that to the evaluator.
    if (typeof r.v !== 'string' || r.v.trim() === '') return null
    const lit = r.v.toLowerCase()
    if (!lowersTheSame(lit)) return null
    const eq = `COALESCE(lower(CAST(${x} AS TEXT)) = ?, 0)`
    return { sql: op === '=' ? eq : `NOT ${eq}`, args: [lit] }
  }
  return null
}

/** The formula (or part of one) as SQL, or null when it must be evaluated record by record. */
export function welToSql(n: WelNode, fields: Map<string, FieldDef>): SqlPart | null {
  switch (n.k) {
    case 'bin': {
      if (n.op === 'AND' || n.op === 'OR') {
        const a = welToSql(n.l, fields)
        const b = welToSql(n.r, fields)
        return a && b ? { sql: `(${a.sql} ${n.op} ${b.sql})`, args: [...a.args, ...b.args] } : null
      }
      return ['=', '!=', '<', '<=', '>', '>='].includes(n.op) ? comparison(n.op, n.l, n.r, fields) : null
    }
    case 'un': {
      if (n.op !== 'NOT') return null
      const a = welToSql(n.e, fields)
      return a ? { sql: `NOT (${a.sql})`, args: a.args } : null
    }
    case 'call': {
      if (n.name !== 'ISBLANK' || n.args[0]?.k !== 'ref') return null
      const f = fields.get(n.args[0].name)
      if (!f || !SAFE_FIELD.test(n.args[0].name) || !(TEXTY.has(f.datatype) || NUMERIC.has(f.datatype))) return null
      const x = value(n.args[0].name)
      return { sql: `(${x} IS NULL OR trim(CAST(${x} AS TEXT)) = '')`, args: [] }
    }
    default:
      return null
  }
}

/** The parts of a formula that must all hold (A AND B AND C), so each can be tried on its own. */
export function conjuncts(n: WelNode): WelNode[] {
  return n.k === 'bin' && n.op === 'AND' ? [...conjuncts(n.l), ...conjuncts(n.r)] : [n]
}
