// QA 9: the formula language that people type into the no-code builder. A bad formula must give a positioned,
// coded message; it must never throw anything else, never hang, never return a number that is not a number.
import assert from 'node:assert/strict'
import test from 'node:test'
import { compileWel, evaluateWel } from '../../shared/wel.ts'

// A small seeded random generator, so a failure can be reproduced.
let seed = 20261226
const rnd = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0
  return seed / 2 ** 32
}
const pick = (a) => a[Math.floor(rnd() * a.length)]

const CODES = new Set(['WEL_SYNTAX', 'WEL_UNKNOWN_FIELD', 'WEL_UNKNOWN_FUNCTION', 'WEL_ARITY', 'WEL_TOO_COMPLEX'])
const TOKENS = ['status', 'amount', 'dpd', 'due', 'name', "'open'", "'x'", "''", '0', '1', '-1', '3.14', '1e308', '1e-320', '99999999999999999999', '(', ')', ',', '+', '-', '*', '/', '%', '=', '!=', '<', '>', '<=', '>=', '&&', '||', '!', 'AND', 'OR', 'NOT', 'IF', 'TODAY()', 'LEN(', 'ABS(', 'ROUND(', 'MIN(', 'MAX(', 'ISBLANK(', 'CONTAINS(', 'DAYS_BETWEEN(', 'DISTANCE(', 'LATLNG(', 'SUM_OF(', 'COUNT_OF(', 'ISCHANGED(', 'PRIORVALUE(', 'null', 'true', 'false', '"', "'", '\\', '.', ' ', '\n', '\u0000', '😀', 'é', '$', '#', '@', '`', '{', '}', '[', ']', ';', ':', '?']
const RECORDS = [
  {},
  { status: 'open', amount: 10, dpd: 3, due: '2026-12-26', name: 'A' },
  { status: null, amount: null, dpd: '7', due: 'not a date', name: 123 },
  { status: ['a', 'b'], amount: 1e308, dpd: -5, due: '2026-02-31', name: '' },
  // (stored records come from JSON, so they never hold NaN or Infinity)
  { status: {}, amount: 1.7976931348623157e308, dpd: 0, due: 0, name: 'x'.repeat(5000) },
  { home: { lat: 12.9, lng: 77.5 }, there: { lat: 'x', lng: null }, amount: '1e999' },
]

test('random token soup: always a clean answer, never an exception', () => {
  let ok = 0
  let refused = 0
  for (let i = 0; i < 20_000; i++) {
    const n = 1 + Math.floor(rnd() * 14)
    const src = Array.from({ length: n }, () => pick(TOKENS)).join(rnd() < 0.5 ? ' ' : '')
    let c
    assert.doesNotThrow(() => (c = compileWel(src)), `compiling ${JSON.stringify(src)}`)
    if (!c.ok) {
      refused++
      assert.ok(CODES.has(c.error.code), `${JSON.stringify(src)} → ${c.error.code}`)
      assert.ok(Number.isInteger(c.error.position) && c.error.position >= 0 && c.error.position <= src.length + 1, `${JSON.stringify(src)} position ${c.error.position}`)
      assert.ok(typeof c.error.message === 'string' && c.error.message.length > 0)
      continue
    }
    ok++
    for (const record of RECORDS) {
      let v
      assert.doesNotThrow(() => (v = evaluateWel(c, { record, prior: record, today: '2026-12-26' })), `evaluating ${JSON.stringify(src)} on ${JSON.stringify(record).slice(0, 80)}`)
      assert.ok(v === null || ['boolean', 'string', 'number', 'object'].includes(typeof v), `${JSON.stringify(src)} gave ${typeof v}`)
      if (typeof v === 'number') assert.ok(Number.isFinite(v), `${JSON.stringify(src)} on ${JSON.stringify(record).slice(0, 60)} gave ${v}`)
    }
  }
  assert.ok(ok > 200, `only ${ok} of 20000 compiled; ${refused} refused: the generator is too wild to test evaluation`)
})

test('well-formed expressions: evaluation is repeatable and numbers stay numbers', () => {
  const field = () => pick(['amount', 'dpd', 'status', 'name', 'due'])
  const lit = () => pick(['0', '1', '7', '-3', '2.5', "'open'", "'x'", '1e308', '0.1'])
  const gen = (d) => {
    if (d <= 0 || rnd() < 0.25) return rnd() < 0.5 ? field() : lit()
    const a = () => gen(d - 1)
    switch (Math.floor(rnd() * 9)) {
      case 0: return `(${a()} ${pick(['+', '-', '*', '/'])} ${a()})`
      case 1: return `(${a()} ${pick(['=', '!=', '<', '>', '<=', '>='])} ${a()})`
      case 2: return `(${a()} ${pick(['&&', '||', 'AND', 'OR'])} ${a()})`
      case 3: return `IF(${a()}, ${a()}, ${a()})`
      case 4: return `${pick(['ABS', 'LEN', 'LOWER', 'UPPER', 'ISBLANK', 'NOT'])}(${a()})`
      case 5: return `${pick(['MIN', 'MAX'])}(${a()}, ${a()}, ${a()})`
      case 6: return `ROUND(${a()}, ${pick(['0', '2', '-1', '20', "'x'"])})`
      case 7: return `DAYS_BETWEEN(${a()}, ${a()})`
      default: return `CONTAINS(${a()}, ${a()})`
    }
  }
  let compiled = 0
  for (let i = 0; i < 5000; i++) {
    const src = gen(4)
    const c = compileWel(src)
    if (!c.ok) {
      assert.ok(CODES.has(c.error.code), src)
      continue
    }
    compiled++
    for (const record of RECORDS) {
      const ctx = { record, prior: record, today: '2026-12-26' }
      const a = evaluateWel(c, ctx)
      const b = evaluateWel(c, ctx)
      assert.deepEqual(a, b, `${src} is not repeatable`)
      if (typeof a === 'number') assert.ok(Number.isFinite(a), `${src} on ${JSON.stringify(record).slice(0, 60)} → ${a}`)
    }
  }
  assert.ok(compiled > 2500, `${compiled} compiled`)
})

test('the size and nesting limits hold, and are checked before anything is built', () => {
  const t = (src) => {
    const t0 = performance.now()
    const c = compileWel(src)
    assert.ok(performance.now() - t0 < 200, `${src.slice(0, 30)}… took ${Math.round(performance.now() - t0)} ms`)
    return c
  }
  for (const src of ['('.repeat(100_000), '('.repeat(5000) + '1' + ')'.repeat(5000), '!'.repeat(100_000) + 'x', '-'.repeat(50_000) + '1', 'NOT('.repeat(3000) + '1' + ')'.repeat(3000), 'x'.repeat(1_000_000), "'" + 'a'.repeat(999_999) + "'", Array(500).fill('1').join('+'), 'IF('.repeat(400) + '1,1,1' + ')'.repeat(400)]) {
    const c = t(src)
    assert.equal(c.ok, false, `${src.slice(0, 30)}… compiled`)
    assert.ok(CODES.has(c.error.code))
  }
  // just inside the limits still works
  assert.equal(t(Array(70).fill('1').join('+')).ok, true)
  assert.equal(t("status = 'open' AND amount > 5").ok, true)
})

test('odd values: blanks, wrong types, impossible dates, huge numbers', () => {
  const ev = (src, record = {}) => {
    const c = compileWel(src)
    assert.ok(c.ok, `${src}: ${c.ok ? '' : c.error.message}`)
    return evaluateWel(c, { record, today: '2026-12-26' })
  }
  assert.equal(ev('amount / 0', { amount: 10 }), null)
  assert.equal(ev('0 / 0'), null)
  assert.equal(ev('amount * amount', { amount: 1e200 }), null, 'an overflow is blank, not Infinity')
  assert.equal(ev("DAYS_BETWEEN('2026-02-31', '2026-03-03')"), null, 'an impossible date is not silently moved to 3 March')
  assert.equal(ev("DAYS_BETWEEN('x', 'y')"), null)
  assert.equal(ev('DAYS_BETWEEN(due, TODAY())', { due: '2026-12-20' }), 6)
  assert.equal(ev('ABS(status)', { status: 'x' }), null)
  assert.equal(ev('LEN(amount)', { amount: 12345 }) === 5 || ev('LEN(amount)', { amount: 12345 }) === null, true)
  assert.equal(ev('ISBLANK(x)', { x: '   ' }), true)
  assert.equal(ev('x = 1', { x: '1' }) === true || ev('x = 1', { x: '1' }) === false, true)
  assert.equal(ev('MIN(1, null)') === 1 || ev('MIN(1, null)') === null, true)
  assert.ok(Number.isFinite(ev('ROUND(2.675, 2)') ?? 0))
  assert.equal(ev('DISTANCE(a, b)', { a: null, b: { lat: 1, lng: 1 } }), null)
  assert.equal(ev('DISTANCE(a, b)', { a: { lat: 'x', lng: 1 }, b: { lat: 1, lng: 1 } }), null)
  assert.equal(ev("name = 'ünï'", { name: 'ünï' }), true)
})

test('10,000 evaluations of a big formula take well under a second or two', () => {
  const src = Array.from({ length: 14 }, (_, i) => `(amount > ${i} AND status = 'open')`).join(' OR ')
  const c = compileWel(src)
  assert.ok(c.ok, c.ok ? '' : c.error.message)
  const t = performance.now()
  for (let i = 0; i < 10_000; i++) evaluateWel(c, { record: { amount: i % 50, status: 'open' }, today: '2026-12-26' })
  assert.ok(performance.now() - t < 2500, `${Math.round(performance.now() - t)} ms`)
})
