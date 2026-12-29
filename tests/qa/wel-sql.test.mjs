// QA 14: the formulas that list views run in SQL must mean exactly what the evaluator means. Random formulas, random
// records (blanks, spaces, other letter cases, numbers, odd text), checked against evaluateWel itself.
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { conjuncts, welToSql } from '../../server/platform/welSql.ts'

let seed = 7
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0), seed / 2 ** 32)
const pick = (a) => a[Math.floor(rnd() * a.length)]

const FIELDS = new Map(
  [
    ['t1', 'text'], ['t2', 'long_text'], ['p1', 'picklist'], ['ph', 'phone'], ['l1', 'lookup'], ['d1', 'date'], ['n1', 'number'], ['c1', 'currency'], ['pc', 'percent'], ['b1', 'checkbox'], ['m1', 'multi_picklist'], ['g1', 'geo_point'],
  ].map(([api_name, datatype]) => [api_name, { api_name, datatype }]),
)
const fieldSet = new Set([...FIELDS.keys(), 'id', 'created_at', 'updated_at'])

const TEXTS = [undefined, null, '', ' ', '   ', 'Overdue', 'overdue', 'OVERDUE', 'Paid', 'paid', 'a b', 'A B', "O'Brien", 'é', 'É', '30', '5.0', 'true', 'x'.repeat(40), 'ABC-1', 'abc-1', '0']
const NUMBERS = [undefined, null, 0, -5, 30, 30.5, 31, 1e6, 0.1, 100]
const randomRecord = (i) => ({
  id: `R${i}`,
  t1: pick(TEXTS), t2: pick(TEXTS), p1: pick(TEXTS), ph: pick(TEXTS), l1: pick(TEXTS), d1: pick([undefined, null, '', '2026-12-26', '2026-01-01']),
  n1: pick(NUMBERS), c1: pick(NUMBERS), pc: pick(NUMBERS), b1: pick([undefined, null, true, false]), m1: pick([undefined, [], ['a'], ['a', 'b']]), g1: pick([undefined, { lat: 1, lng: 2 }]),
})
const records = Array.from({ length: 700 }, (_, i) => randomRecord(i))

const db = new DatabaseSync(':memory:')
db.exec('CREATE TABLE rec (id TEXT, data TEXT)')
const ins = db.prepare('INSERT INTO rec VALUES (?, ?)')
for (const r of records) {
  const { id, ...data } = r
  for (const k of Object.keys(data)) if (data[k] === undefined) delete data[k]
  ins.run(id, JSON.stringify(data))
}

const STR_FIELDS = ['t1', 't2', 'p1', 'ph', 'l1', 'd1']
const NUM_FIELDS = ['n1', 'c1', 'pc']
const lit = (v) => (typeof v === 'string' ? (v.includes("'") ? `"${v}"` : `'${v}'`) : String(v))
const leaf = () => {
  const r = rnd()
  if (r < 0.28) return `${pick(STR_FIELDS)} ${pick(['=', '!=', '<>', '=='])} ${lit(pick(['Overdue', 'overdue', 'PAID', 'a b', "O'Brien", 'é', 'É', '30', '5.0', 'true', 'ABC-1', '2026-12-26', 'nothing', '', ' ']))}`
  if (r < 0.5) return `${pick(NUM_FIELDS)} ${pick(['=', '!=', '<', '<=', '>', '>='])} ${pick([0, -5, 30, 30.5, 100, 0.1])}`
  if (r < 0.57) return `${pick([0, 30, 31])} ${pick(['<', '>', '=', '>='])} ${pick(NUM_FIELDS)}`
  if (r < 0.62) return `'${pick(['overdue', 'Paid'])}' = ${pick(STR_FIELDS)}`
  if (r < 0.74) return `ISBLANK(${pick([...STR_FIELDS, ...NUM_FIELDS, 'b1', 'm1', 'g1'])})`
  // things the translator must leave to the evaluator
  return pick(['LEN(t1) > 3', 'b1 = true', 'b1 = false', "t1 < 'm'", "t1 > 'a'", 'n1 + c1 > 50', 'n1 = t1', "p1 = 'x' OR LEN(t2) > 2", "CONTAINS(t1, 'ab')", 'd1 < TODAY()', 'n1 = "30"', 't1 = n1', 'm1 = 1', 'ISBLANK(m1)', 'n1 > t1', 'NOT(b1)', 'b1'])
}
const expr = (d) => {
  if (d <= 0 || rnd() < 0.3) return leaf()
  const r = rnd()
  if (r < 0.4) return `(${expr(d - 1)} AND ${expr(d - 1)})`
  if (r < 0.7) return `(${expr(d - 1)} OR ${expr(d - 1)})`
  if (r < 0.85) return `NOT(${expr(d - 1)})`
  return `(${expr(d - 1)}) && (${expr(d - 1)})`
}

const truth = (c) => records.filter((r) => evaluateWel(c, { record: r, today: '2026-12-26' }) === true).map((r) => r.id)
const ask = (parts) => db.prepare(`SELECT id FROM rec WHERE 1${parts.map((p) => ` AND (${p.sql})`).join('')}`).all(...parts.flatMap((p) => p.args)).map((r) => r.id)

test('a formula that is wholly translated returns exactly the records the evaluator accepts; a partly translated one never loses any', () => {
  const tally = { exact: 0, partial: 0, none: 0 }
  for (let i = 0; i < 6000; i++) {
    const src = expr(3)
    const c = compileWel(src, fieldSet)
    if (!c.ok) continue
    const parts = conjuncts(c.node).map((n) => welToSql(n, FIELDS))
    const sql = parts.filter(Boolean)
    const want = truth(c)
    if (sql.length === parts.length) {
      tally.exact++
      const got = ask(sql)
      assert.deepEqual(got.sort(), want.slice().sort(), `${src}\n  SQL: ${sql.map((p) => p.sql).join(' AND ')}`)
    } else if (sql.length) {
      tally.partial++
      const got = new Set(ask(sql))
      for (const id of want) assert.ok(got.has(id), `${src}: the database cut away ${id}, which the formula accepts\n  SQL: ${sql.map((p) => p.sql).join(' AND ')}`)
    } else tally.none++
  }
  console.log(`  ${tally.exact} formulas fully in SQL, ${tally.partial} in part, ${tally.none} left to the evaluator`)
  assert.ok(tally.exact > 800 && tally.partial > 300 && tally.none > 300, JSON.stringify(tally))
})

test('the shapes people actually put on views are translated, and unusual ones are left alone', () => {
  const t = (src) => {
    const c = compileWel(src, fieldSet)
    assert.ok(c.ok, src)
    return conjuncts(c.node).map((n) => welToSql(n, FIELDS))
  }
  for (const src of ["p1 = 'Overdue'", "p1 <> 'Completed'", "t1 = 'Promise to pay'", 'n1 > 30', "p1 = 'Submitted' AND n1 >= 100", 'ISBLANK(t1)', 'NOT ISBLANK(t1)', "(p1 = 'a' OR p1 = 'b') AND c1 > 5"]) assert.ok(t(src).every(Boolean), `${src} should be translated`)
  for (const src of ["t1 < 'm'", 'LEN(t1) > 2', 'n1 + c1 > 5', 'b1 = true', 'd1 < TODAY()', "t1 = ''"]) assert.ok(t(src).some((p) => !p), `${src} should be left to the evaluator`)
  // letter case and other languages
  assert.ok(t("p1 = 'ÉLAN'").some((p) => !p), 'a cased accented literal needs the evaluator')
  assert.ok(t("t1 = 'தமிழ்'").every(Boolean), 'a Tamil literal has no case: the database can do it')
})
