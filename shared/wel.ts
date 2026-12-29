/**
 * WEL: Workmate Expression Language (Product Bible Ch.8 §8.7).
 * One small, non-Turing-complete language for validation rules, conditional form visibility and list filters.
 * Shared by the server and the browser, so a rule means the same thing online, offline and at sync.
 * No loops, no I/O, bounded size: an expression can only read the record it is given.
 */
import { isRealDay } from './calendar.ts'

export type WelValue = string | number | boolean | null | { lat: number; lng: number } | string[]

type Node =
  | { k: 'lit'; v: WelValue; at: number }
  | { k: 'ref'; name: string; at: number }
  | { k: 'call'; name: string; args: Node[]; at: number }
  | { k: 'un'; op: '-' | 'NOT'; e: Node; at: number }
  | { k: 'bin'; op: string; l: Node; r: Node; at: number }

export type WelError = { code: 'WEL_SYNTAX' | 'WEL_UNKNOWN_FIELD' | 'WEL_UNKNOWN_FUNCTION' | 'WEL_ARITY' | 'WEL_TOO_COMPLEX'; message: string; position: number }

export type WelContext = {
  /** The record as it will be saved. */
  record: Record<string, unknown>
  /** The record before this change (for ISCHANGED / PRIORVALUE); omit for new records. */
  prior?: Record<string, unknown> | null
  /** Today as YYYY-MM-DD in the tenant's time zone; defaults to UTC today. */
  today?: string
}

const MAX_LENGTH = 1000
const MAX_NODES = 150

// ---------- Tokenizer ----------

type Tok = { t: 'num' | 'str' | 'id' | 'op' | 'eof'; v: string; at: number }

const OPS = ['&&', '||', '==', '!=', '<>', '<=', '>=', '=', '<', '>', '+', '-', '*', '/', '(', ')', ',', '!']

function tokenize(src: string): Tok[] | WelError {
  const out: Tok[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (/\s/.test(c)) { i++; continue }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] ?? ''))) {
      const m = /^\d*\.?\d+/.exec(src.slice(i))!
      out.push({ t: 'num', v: m[0], at: i })
      i += m[0].length
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      let s = ''
      while (j < src.length && src[j] !== c) {
        if (src[j] === '\\' && j + 1 < src.length) { s += src[j + 1]; j += 2; continue }
        s += src[j++]
      }
      if (j >= src.length) return { code: 'WEL_SYNTAX', message: 'A text value is missing its closing quote.', position: i }
      out.push({ t: 'str', v: s, at: i })
      i = j + 1
      continue
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i))!
      out.push({ t: 'id', v: m[0], at: i })
      i += m[0].length
      continue
    }
    const op = OPS.find((o) => src.startsWith(o, i))
    if (!op) return { code: 'WEL_SYNTAX', message: `Unexpected character "${c}".`, position: i }
    out.push({ t: 'op', v: op, at: i })
    i += op.length
  }
  out.push({ t: 'eof', v: '', at: src.length })
  return out
}

// ---------- Parser (precedence climbing) ----------

class ParseFail extends Error {
  e: WelError
  constructor(e: WelError) {
    super(e.message)
    this.e = e
  }
}

function parseTokens(toks: Tok[]): Node {
  let p = 0
  const peek = () => toks[p]
  const isOp = (...v: string[]) => peek().t === 'op' && v.includes(peek().v)
  const isWord = (...v: string[]) => peek().t === 'id' && v.includes(peek().v.toUpperCase())
  const fail = (message: string, at = peek().at): never => { throw new ParseFail({ code: 'WEL_SYNTAX', message, position: at }) }

  const orExpr = (): Node => {
    let l = andExpr()
    while (isOp('||') || isWord('OR')) {
      const at = toks[p++].at
      l = { k: 'bin', op: 'OR', l, r: andExpr(), at }
    }
    return l
  }
  const andExpr = (): Node => {
    let l = notExpr()
    while (isOp('&&') || isWord('AND')) {
      const at = toks[p++].at
      l = { k: 'bin', op: 'AND', l, r: notExpr(), at }
    }
    return l
  }
  const notExpr = (): Node => {
    // NOT( is the function form; bare NOT / ! is the operator.
    if (isOp('!') || (isWord('NOT') && !(toks[p + 1]?.t === 'op' && toks[p + 1].v === '('))) {
      const at = toks[p++].at
      return { k: 'un', op: 'NOT', e: notExpr(), at }
    }
    return cmpExpr()
  }
  const cmpExpr = (): Node => {
    const l = addExpr()
    if (isOp('=', '==', '!=', '<>', '<', '<=', '>', '>=')) {
      const t = toks[p++]
      const op = t.v === '==' ? '=' : t.v === '<>' ? '!=' : t.v
      return { k: 'bin', op, l, r: addExpr(), at: t.at }
    }
    return l
  }
  const addExpr = (): Node => {
    let l = mulExpr()
    while (isOp('+', '-')) {
      const t = toks[p++]
      l = { k: 'bin', op: t.v, l, r: mulExpr(), at: t.at }
    }
    return l
  }
  const mulExpr = (): Node => {
    let l = unary()
    while (isOp('*', '/')) {
      const t = toks[p++]
      l = { k: 'bin', op: t.v, l, r: unary(), at: t.at }
    }
    return l
  }
  const unary = (): Node => {
    if (isOp('-')) {
      const at = toks[p++].at
      return { k: 'un', op: '-', e: unary(), at }
    }
    return primary()
  }
  const primary = (): Node => {
    const t = peek()
    if (t.t === 'num') { p++; return { k: 'lit', v: Number(t.v), at: t.at } }
    if (t.t === 'str') { p++; return { k: 'lit', v: t.v, at: t.at } }
    if (t.t === 'op' && t.v === '(') {
      p++
      const e = orExpr()
      if (!isOp(')')) fail('A closing bracket ")" is missing.')
      p++
      return e
    }
    if (t.t === 'id') {
      p++
      const upper = t.v.toUpperCase()
      if (isOp('(')) {
        p++
        const args: Node[] = []
        if (!isOp(')')) {
          for (;;) {
            args.push(orExpr())
            if (isOp(',')) { p++; continue }
            break
          }
        }
        if (!isOp(')')) fail(`The call to ${upper} is missing its closing bracket.`)
        p++
        return { k: 'call', name: upper, args, at: t.at }
      }
      if (upper === 'TRUE') return { k: 'lit', v: true, at: t.at }
      if (upper === 'FALSE') return { k: 'lit', v: false, at: t.at }
      if (upper === 'NULL' || upper === 'BLANK') return { k: 'lit', v: null, at: t.at }
      return { k: 'ref', name: t.v, at: t.at }
    }
    if (t.t === 'eof') return fail('The expression ends too early.')
    return fail(`Unexpected "${t.v}".`)
  }

  const node = orExpr()
  if (peek().t !== 'eof') fail(`Unexpected "${peek().v}" after a complete expression.`)
  return node
}

// ---------- Functions ----------

type Fn = { min: number; max: number; fieldArg?: boolean; run: (args: WelValue[], ctx: WelContext, raw: Node[]) => WelValue }

// The same meaning as the record layer's isBlank: a field holding only spaces is empty (it is saved as empty), so ISBLANK agrees with "required".
const blank = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0)
const num = (v: WelValue): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : null)
const str = (v: WelValue): string => (v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))
const isGeo = (v: unknown): v is { lat: number; lng: number } => !!v && typeof v === 'object' && !Array.isArray(v) && typeof (v as { lat?: unknown }).lat === 'number' && typeof (v as { lng?: unknown }).lng === 'number'
const dayNumber = (v: WelValue): number | null => {
  // A real day only: 2026-02-31 is not moved to 3 March, it is blank.
  if (typeof v !== 'string' || !isRealDay(v.slice(0, 10))) return null
  const t = Date.UTC(Number(v.slice(0, 4)), Number(v.slice(5, 7)) - 1, Number(v.slice(8, 10)))
  return Number.isFinite(t) ? Math.round(t / 86_400_000) : null
}

/**
 * Round half away from zero to `digits` decimal places, as money is rounded: ROUND(1.005, 2) is 1.01 (computed in
 * binary, 1.005 × 100 is 100.49999999999999). Blank for digits beyond ±15, which would only overflow into NaN.
 */
function roundTo(n: number, digits: number): number | null {
  if (!Number.isFinite(n) || digits < -15 || digits > 15) return null
  if (Math.abs(n) >= 1e15) return n
  const a = Math.abs(n)
  const text = String(a)
  const r = text.includes('e') ? Math.round(a * 10 ** digits) / 10 ** digits : Number(`${Math.round(Number(`${text}e${digits}`))}e${-digits}`)
  return Number.isFinite(r) ? Math.sign(n) * r : null
}

/** Great-circle distance in metres. */
export function distanceMetres(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(b.lat - a.lat)
  const dLng = toRad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const FUNCTIONS: Record<string, Fn> = {
  ISBLANK: { min: 1, max: 1, run: ([v]) => blank(v) },
  NOT: { min: 1, max: 1, run: ([v]) => v !== true },
  AND: { min: 1, max: 20, run: (a) => a.every((v) => v === true) },
  OR: { min: 1, max: 20, run: (a) => a.some((v) => v === true) },
  IF: { min: 3, max: 3, run: ([c, a, b]) => (c === true ? a : b) },
  LEN: { min: 1, max: 1, run: ([v]) => str(v).length },
  LOWER: { min: 1, max: 1, run: ([v]) => str(v).toLowerCase() },
  UPPER: { min: 1, max: 1, run: ([v]) => str(v).toUpperCase() },
  CONTAINS: { min: 2, max: 2, run: ([s, t]) => str(s).toLowerCase().includes(str(t).toLowerCase()) },
  BEGINS: { min: 2, max: 2, run: ([s, t]) => str(s).toLowerCase().startsWith(str(t).toLowerCase()) },
  INCLUDES: { min: 2, max: 2, run: ([list, v]) => Array.isArray(list) && list.includes(str(v)) },
  ABS: { min: 1, max: 1, run: ([v]) => { const n = num(v); return n === null ? null : Math.abs(n) } },
  ROUND: { min: 1, max: 2, run: ([v, d]) => { const n = num(v); return n === null ? null : roundTo(n, Math.trunc(num(d ?? 0) ?? 0)) } },
  MIN: { min: 1, max: 20, run: (a) => { const ns = a.map(num).filter((n): n is number => n !== null); return ns.length ? Math.min(...ns) : null } },
  MAX: { min: 1, max: 20, run: (a) => { const ns = a.map(num).filter((n): n is number => n !== null); return ns.length ? Math.max(...ns) : null } },
  TODAY: { min: 0, max: 0, run: (_a, ctx) => ctx.today ?? new Date().toISOString().slice(0, 10) },
  DAYS_BETWEEN: { min: 2, max: 2, run: ([a, b]) => { const x = dayNumber(a); const y = dayNumber(b); return x === null || y === null ? null : y - x } },
  ISCHANGED: { min: 1, max: 1, fieldArg: true, run: (_a, ctx, raw) => {
    if (!ctx.prior) return false
    const f = (raw[0] as { name: string }).name
    return JSON.stringify(ctx.prior[f] ?? null) !== JSON.stringify(ctx.record[f] ?? null)
  } },
  PRIORVALUE: { min: 1, max: 1, fieldArg: true, run: (_a, ctx, raw) => toWel(ctx.prior?.[(raw[0] as { name: string }).name]) },
  LATLNG: { min: 2, max: 2, run: ([a, b]) => { const lat = num(a); const lng = num(b); return lat === null || lng === null ? null : { lat, lng } } },
  DISTANCE: { min: 2, max: 2, run: ([a, b]) => (isGeo(a) && isGeo(b) ? Math.round(distanceMetres(a, b)) : null) },
  /** Line items: the total of one column over every row, e.g. SUM_OF(c__lines, "amount"). */
  SUM_OF: { min: 2, max: 2, fieldArg: true, run: (_a, ctx, raw) => {
    const rows = ctx.record[(raw[0] as { name: string }).name]
    const col = raw[1]?.k === 'lit' ? String(raw[1].v) : ''
    if (!Array.isArray(rows) || !col) return 0
    let s = 0
    for (const r of rows) {
      const n = r && typeof r === 'object' ? Number((r as Record<string, unknown>)[col]) : NaN
      if (Number.isFinite(n)) s += n
    }
    return Math.round(s * 1e6) / 1e6
  } },
  /** Line items: how many rows. */
  COUNT_OF: { min: 1, max: 1, fieldArg: true, run: (_a, ctx, raw) => {
    const rows = ctx.record[(raw[0] as { name: string }).name]
    return Array.isArray(rows) ? rows.length : 0
  } },
}

/** The line-item totals an expression asks for: field and column of each SUM_OF / COUNT_OF. */
export function rowCalls(c: CompiledWel): { fn: string; field: string; column: string | null }[] {
  if (!c.ok) return []
  const out: { fn: string; field: string; column: string | null }[] = []
  const walk = (n: Node) => {
    if (n.k === 'call') {
      if ((n.name === 'SUM_OF' || n.name === 'COUNT_OF') && n.args[0]?.k === 'ref') out.push({ fn: n.name, field: n.args[0].name, column: n.args[1]?.k === 'lit' ? String(n.args[1].v) : null })
      n.args.forEach(walk)
    } else if (n.k === 'un') walk(n.e)
    else if (n.k === 'bin') { walk(n.l); walk(n.r) }
  }
  walk(c.node)
  return out
}

export const WEL_FUNCTIONS = Object.keys(FUNCTIONS)

function toWel(v: unknown): WelValue {
  if (v === undefined || v === '') return null
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') return v
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? JSON.stringify(x) : String(x)))
  if (isGeo(v)) return { lat: v.lat, lng: v.lng }
  return JSON.stringify(v)
}

// ---------- Compile, check, evaluate ----------

export type CompiledWel = { ok: true; node: Node; refs: string[] } | { ok: false; error: WelError }

function countNodes(n: Node): number {
  switch (n.k) {
    case 'lit': case 'ref': return 1
    case 'un': return 1 + countNodes(n.e)
    case 'bin': return 1 + countNodes(n.l) + countNodes(n.r)
    case 'call': return 1 + n.args.reduce((s, a) => s + countNodes(a), 0)
  }
}

function collect(n: Node, refs: Set<string>, errors: WelError[], fields?: ReadonlySet<string>) {
  switch (n.k) {
    case 'lit': return
    case 'ref':
      refs.add(n.name)
      if (fields && !fields.has(n.name)) errors.push({ code: 'WEL_UNKNOWN_FIELD', message: `There is no field "${n.name}" on this object.`, position: n.at })
      return
    case 'un': return collect(n.e, refs, errors, fields)
    case 'bin': collect(n.l, refs, errors, fields); return collect(n.r, refs, errors, fields)
    case 'call': {
      const fn = FUNCTIONS[n.name]
      if (!fn) errors.push({ code: 'WEL_UNKNOWN_FUNCTION', message: `${n.name} is not a WEL function.`, position: n.at })
      else if (n.args.length < fn.min || n.args.length > fn.max)
        errors.push({ code: 'WEL_ARITY', message: `${n.name} takes ${fn.min === fn.max ? fn.min : `${fn.min} to ${fn.max}`} value${fn.max === 1 ? '' : 's'}, not ${n.args.length}.`, position: n.at })
      else if (fn.fieldArg && n.args[0]?.k !== 'ref')
        errors.push({ code: 'WEL_SYNTAX', message: `${n.name} needs a field name, for example ${n.name}(amount).`, position: n.at })
      else if (n.name === 'SUM_OF' && !(n.args[1]?.k === 'lit' && typeof n.args[1].v === 'string'))
        errors.push({ code: 'WEL_SYNTAX', message: 'SUM_OF needs the column in quotes, for example SUM_OF(c__lines, "amount").', position: n.at })
      n.args.forEach((a) => collect(a, refs, errors, fields))
    }
  }
}

/**
 * Parse and check an expression. With `fields`, unknown field names are errors.
 * The result is safe to evaluate many times.
 */
export function compileWel(src: string, fields?: ReadonlySet<string>): CompiledWel {
  if (src.length > MAX_LENGTH) return { ok: false, error: { code: 'WEL_TOO_COMPLEX', message: `Expressions are limited to ${MAX_LENGTH} characters.`, position: MAX_LENGTH } }
  const toks = tokenize(src)
  if (!Array.isArray(toks)) return { ok: false, error: toks }
  let node: Node
  try {
    node = parseTokens(toks)
  } catch (e) {
    if (e instanceof ParseFail) return { ok: false, error: e.e }
    // Very deep nesting overflows the parser; report it as too complex rather than crashing.
    return { ok: false, error: { code: 'WEL_TOO_COMPLEX', message: 'The expression is nested too deeply.', position: 0 } }
  }
  if (countNodes(node) > MAX_NODES) return { ok: false, error: { code: 'WEL_TOO_COMPLEX', message: `Expressions are limited to ${MAX_NODES} parts; split this rule into smaller ones.`, position: 0 } }
  const refs = new Set<string>()
  const errors: WelError[] = []
  collect(node, refs, errors, fields)
  if (errors.length) return { ok: false, error: errors[0] }
  return { ok: true, node, refs: [...refs] }
}

function compare(op: string, a: WelValue, b: WelValue): boolean {
  if (op === '=' || op === '!=') {
    const eq = blank(a) && blank(b) ? true : blank(a) || blank(b) ? false : (() => {
      const x = num(a)
      const y = num(b)
      if (typeof a === 'number' || typeof b === 'number') return x !== null && x === y
      if (typeof a === 'boolean' || typeof b === 'boolean') return a === b
      return str(a).toLowerCase() === str(b).toLowerCase()
    })()
    return op === '=' ? eq : !eq
  }
  if (blank(a) || blank(b)) return false
  const x = num(a)
  const y = num(b)
  const c = x !== null && y !== null && (typeof a === 'number' || typeof b === 'number') ? x - y : str(a).localeCompare(str(b))
  return op === '<' ? c < 0 : op === '<=' ? c <= 0 : op === '>' ? c > 0 : c >= 0
}

function evalNode(n: Node, ctx: WelContext): WelValue {
  switch (n.k) {
    case 'lit': return n.v
    case 'ref': return toWel(ctx.record[n.name])
    case 'un': {
      const v = evalNode(n.e, ctx)
      if (n.op === 'NOT') return v !== true
      const x = num(v)
      return x === null ? null : -x
    }
    case 'bin': {
      if (n.op === 'AND') return evalNode(n.l, ctx) === true && evalNode(n.r, ctx) === true
      if (n.op === 'OR') return evalNode(n.l, ctx) === true || evalNode(n.r, ctx) === true
      const a = evalNode(n.l, ctx)
      const b = evalNode(n.r, ctx)
      if (['=', '!=', '<', '<=', '>', '>='].includes(n.op)) return compare(n.op, a, b)
      if (n.op === '+' && (typeof a === 'string' || typeof b === 'string') && num(a) === null) return str(a) + str(b)
      const x = num(a)
      const y = num(b)
      if (x === null || y === null) return null
      // A result too large to be a number is blank, like a division by zero: Infinity would be saved as nothing at all.
      const r = n.op === '+' ? x + y : n.op === '-' ? x - y : n.op === '*' ? x * y : y === 0 ? null : x / y
      return r !== null && Number.isFinite(r) ? r : null
    }
    case 'call': {
      const fn = FUNCTIONS[n.name]
      // IF evaluates only the branch it needs.
      if (n.name === 'IF') return evalNode(n.args[0], ctx) === true ? evalNode(n.args[1], ctx) : evalNode(n.args[2], ctx)
      return fn.run(fn.fieldArg ? [] : n.args.map((a) => evalNode(a, ctx)), ctx, n.args)
    }
  }
}

/** Evaluate a compiled expression. Never throws for any record. */
export function evaluateWel(c: Extract<CompiledWel, { ok: true }>, ctx: WelContext): WelValue {
  try {
    return evalNode(c.node, ctx)
  } catch {
    return null
  }
}

/** Convenience: true only when the expression compiles and evaluates to TRUE. */
export function welIsTrue(src: string, ctx: WelContext): boolean {
  const c = compileWel(src)
  return c.ok && evaluateWel(c, ctx) === true
}
