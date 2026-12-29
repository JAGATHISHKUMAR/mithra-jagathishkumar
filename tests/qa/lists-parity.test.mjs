// QA 13: lists must mean exactly what they always meant. The server answers searches, sorts, view filters, formula
// filters and distance from the database or from a few fields of each record. Here the same answers are worked out
// independently, in the test, from the plain list of everything, and compared, for many combinations and three roles.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { isBlank } from '../../shared/records.ts'
import { compileWel, distanceMetres, evaluateWel } from '../../shared/wel.ts'
import { client, inflate, login, startServer } from './harness.mjs'

let s, c, snap
const T = {}
const OBJECTS = ['mw__borrower', 'mw__field_task', 'mw__collection_visit']

before(async () => {
  s = await startServer({ prepare: (db) => inflate(db, { perObject: 3000, objects: OBJECTS }) })
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
  snap = (await c.get('/metadata/snapshot', { token: T.admin })).json
  // Records with blanks and awkward text, so the ordering and the search have something to get wrong.
  const odd = ['Émile Zola', 'ÉLAN Finance', 'ünï Kumar', "O'Brien", 'a_b%c d', 'back\\slash', 'quote"d', 'ÅNGSTRÖM', 'İstanbul', 'ß Straße', 'தமிழ் பெயர்', 'नाम हिन्दी', '  spaced  name', 'Zed', 'zed', 'ZED', 'alpha', 'Alpha', 'ALPHA']
  for (const [i, name] of odd.entries()) {
    const r = await c.post('/data/mw__borrower', { mw__name: name, mw__phone: `55509${String(i).padStart(5, '0')}`, mw__home: { lat: 12.93 + i / 1000, lng: 77.59 }, mw__status: 'New loan' }, { token: T.admin })
    assert.equal(r.status, 201, `${name}: ${r.text.slice(0, 160)}`)
  }
})
after(() => s.stop())

const fieldsOf = (o) => snap.fields[o] ?? []
const viewOf = (o, name) => (snap.list_views[o] ?? []).find((v) => v.api_name === name)
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

/** Everything one person may see, plain, newest change first (the baseline everything else is derived from). */
async function everything(object, token, extra = '') {
  const out = []
  for (let cursor = 0; ; ) {
    const r = await c.get(`/data/${object}?limit=500&cursor=${cursor}${extra}`, { token, timeout: 120_000 })
    assert.equal(r.status, 200, r.text.slice(0, 160))
    out.push(...r.json.records)
    if (!r.json.next_cursor) return out
    cursor = Number(r.json.next_cursor)
  }
}

/** The old in-memory meaning of a list query, written out again. */
function expected(records, object, { q, sort, view, filter, near, radius }) {
  const fields = fieldsOf(object)
  const fieldSet = new Set([...fields.map((f) => f.api_name), 'id', 'created_at', 'updated_at'])
  let rows = records
  for (const src of [viewOf(object, view)?.filter, filter].filter(Boolean)) {
    const w = compileWel(src, fieldSet)
    assert.ok(w.ok, src)
    rows = rows.filter((r) => evaluateWel(w, { record: { ...r.data, id: r.id, created_at: r.created_at, updated_at: r.updated_at }, today: today() }) === true)
  }
  if (q?.trim()) {
    const needle = q.trim().toLowerCase()
    const searchable = fields.filter((f) => ['text', 'long_text', 'phone', 'email', 'picklist'].includes(f.datatype)).map((f) => f.api_name)
    rows = rows.filter((r) => r.id.toLowerCase().includes(needle) || searchable.some((k) => String(r.data[k] ?? '').toLowerCase().includes(needle)))
  }
  let keyOf = () => 0
  if (near) {
    const geo = fields.find((f) => f.datatype === 'geo_point')
    const d = new Map()
    rows = rows.filter((r) => {
      const g = r.data[geo.api_name]
      if (!g) return false
      const m = distanceMetres({ lat: near[0], lng: near[1] }, g)
      d.set(r.id, Math.round(m))
      return m <= (radius ?? 5000)
    })
    rows = [...rows].sort((a, b) => d.get(a.id) - d.get(b.id))
    keyOf = (r) => d.get(r.id)
    return { rows, keyOf, d }
  }
  const spec = sort ?? (viewOf(object, view)?.sort ? `${viewOf(object, view).sort.field}:${viewOf(object, view).sort.dir}` : undefined)
  if (spec) {
    const [field, dir] = spec.split(':')
    const f = fields.find((x) => x.api_name === field)
    const val = (r) => (f ? r.data[field] : r[field])
    const mul = dir === 'desc' ? -1 : 1
    const cmp = (a, b) => {
      if (isBlank(a) && isBlank(b)) return 0
      if (isBlank(a)) return 1
      if (isBlank(b)) return -1
      if (f && ['number', 'currency', 'percent'].includes(f.datatype)) return Number(a) - Number(b)
      return String(a).localeCompare(String(b))
    }
    rows = [...rows].sort((a, b) => mul * cmp(val(a), val(b)))
    keyOf = (r) => (isBlank(val(r)) ? '\u0000blank' : JSON.stringify(val(r)))
  }
  return { rows, keyOf }
}

/** Walk every page of the real answer. */
async function actual(object, token, params) {
  const out = []
  let total = null
  for (let cursor = 0; ; ) {
    const r = await c.get(`/data/${object}?limit=500&cursor=${cursor}&${params}`, { token, timeout: 120_000 })
    assert.equal(r.status, 200, `${params}: ${r.status} ${r.text.slice(0, 160)}`)
    total ??= r.json.total
    out.push(...r.json.records)
    if (!r.json.next_cursor) return { rows: out, total }
    cursor = Number(r.json.next_cursor)
  }
}

/** Same rows, same order, except that records tied on the sort value may come in either order. */
function assertSame(got, want, keyOf, what) {
  assert.equal(got.rows.length, want.rows.length, `${what}: ${got.rows.length} rows, expected ${want.rows.length}`)
  assert.equal(got.total, want.rows.length, `${what}: total ${got.total}, expected ${want.rows.length}`)
  let i = 0
  while (i < want.rows.length) {
    let j = i
    while (j < want.rows.length && keyOf(want.rows[j]) === keyOf(want.rows[i])) j++
    const a = got.rows.slice(i, j).map((r) => r.id).sort()
    const b = want.rows.slice(i, j).map((r) => r.id).sort()
    assert.deepEqual(a, b, `${what}: records ${i}–${j - 1} (ties on ${keyOf(want.rows[i])}) differ`)
    i = j
  }
}

const toQuery = (o) =>
  Object.entries(o)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
    .join('&')

test('1. search finds exactly what the in-memory search found, for awkward text too', async () => {
  const base = await everything('mw__borrower', T.admin)
  for (const q of ['kumar', 'KUMAR', 'Jaya', 'a', 'ka', '9', '555', 'é', 'É', 'ÉLAN', 'ü', 'o\'', "'", '"', '\\', '%', '_', 'a_b', 'a%', 'ß', 'İ', 'ı', 'ZED', 'zed', ' zed ', 'தமிழ்', 'नाम', 'BRW-', 'nothing-matches-this', '  ', '']) {
    const got = await actual('mw__borrower', T.admin, toQuery({ q }))
    const want = expected(base, 'mw__borrower', { q })
    assertSame(got, want, want.keyOf, `q=${JSON.stringify(q)}`)
  }
})

test('2. sorting by every kind of field gives the order the in-memory sort gave, both ways, blanks where they were', async () => {
  const cases = [
    ['mw__borrower', ['mw__name', 'mw__loan_amount', 'mw__dpd', 'mw__outstanding', 'mw__status', 'mw__locality', 'mw__phone', 'mw__disbursed_on', 'mw__kyc_verified', 'mw__officer', 'mw__home', 'updated_at', 'created_at', 'id']],
    ['mw__field_task', ['mw__due_date', 'mw__title', 'mw__status', 'mw__type', 'updated_at']],
    ['mw__collection_visit', ['mw__visit_date', 'mw__outcome', 'mw__ptp_date', 'mw__title', 'mw__amount_collected']],
  ]
  for (const [object, fields] of cases) {
    const base = await everything(object, T.admin)
    const known = new Set(['updated_at', 'created_at', 'id', ...fieldsOf(object).map((f) => f.api_name)])
    for (const f of fields.filter((x) => known.has(x))) {
      for (const dir of ['asc', 'desc']) {
        const sort = `${f}:${dir}`
        const got = await actual(object, T.admin, toQuery({ sort }))
        const want = expected(base, object, { sort })
        assertSame(got, want, want.keyOf, `${object} sort=${sort}`)
      }
    }
    // no direction means ascending
    const got = await actual(object, T.admin, toQuery({ sort: fields[0] }))
    assertSame(got, expected(base, object, { sort: fields[0] }), expected(base, object, { sort: fields[0] }).keyOf, `${object} sort=${fields[0]}`)
  }
})

test('3. views: their formula, their sort, with and without a search on top', async () => {
  for (const object of OBJECTS) {
    const base = await everything(object, T.admin)
    for (const v of snap.list_views[object] ?? []) {
      for (const q of [undefined, 'a', 'kumar']) {
        const got = await actual(object, T.admin, toQuery({ view: v.api_name, q }))
        const want = expected(base, object, { view: v.api_name, q })
        assertSame(got, want, want.keyOf, `${object} view=${v.api_name} q=${q}`)
      }
      // a sort in the request beats the view's
      const got = await actual(object, T.admin, toQuery({ view: v.api_name, sort: 'updated_at:asc' }))
      const want = expected(base, object, { view: v.api_name, sort: 'updated_at:asc' })
      assertSame(got, want, want.keyOf, `${object} view=${v.api_name} sort=updated_at:asc`)
    }
  }
})

test('4. formula filters, alone and with a sort and a search', async () => {
  const base = await everything('mw__borrower', T.admin)
  for (const filter of ['mw__dpd > 30', "mw__status = 'Overdue'", "mw__status = 'overdue' AND mw__loan_amount > 20000", 'ISBLANK(mw__address)', 'NOT(ISBLANK(mw__locality))', "mw__locality = 'Jayanagar' OR mw__dpd > 60", 'mw__outstanding / mw__loan_amount > 0.5', 'LEN(mw__name) > 12', "CONTAINS(mw__name, 'kum')", 'mw__kyc_verified = true', 'mw__loan_amount <> 50000']) {
    for (const extra of [{}, { sort: 'mw__loan_amount:desc' }, { sort: 'mw__name:asc' }, { q: 'a' }, { sort: 'mw__dpd:asc', q: 'ka' }]) {
      const got = await actual('mw__borrower', T.admin, toQuery({ filter, ...extra }))
      const want = expected(base, 'mw__borrower', { filter, ...extra })
      assertSame(got, want, want.keyOf, `filter=${filter} ${JSON.stringify(extra)}`)
    }
  }
  const bad = await c.get(`/data/mw__borrower?filter=${encodeURIComponent('nope >')}`, { token: T.admin })
  assert.equal(bad.status, 400, 'a broken formula is still a 400')
  const unknown = await c.get(`/data/mw__borrower?filter=${encodeURIComponent('mw__nothing > 1')}`, { token: T.admin })
  assert.equal(unknown.status, 400)
})

test('5. distance: inside the radius, nearest first, with the distance', async () => {
  const base = await everything('mw__borrower', T.admin)
  for (const [lat, lng, radius] of [[12.9716, 77.5946, 3000], [12.93, 77.59, 800], [12.9, 77.6, 20000], [0, 0, 5000]]) {
    const params = toQuery({ near: `${lat},${lng}`, radius_m: radius })
    const got = await actual('mw__borrower', T.admin, params)
    const want = expected(base, 'mw__borrower', { near: [lat, lng], radius })
    assertSame(got, want, want.keyOf, `near ${lat},${lng} r=${radius}`)
    for (const r of got.rows.slice(0, 20)) assert.equal(r.distance_m, want.d.get(r.id), 'the distance is reported')
    // a sort is ignored when asking for the nearest
    const sorted = await actual('mw__borrower', T.admin, `${params}&sort=mw__name:asc`)
    assert.deepEqual(sorted.rows.map((r) => r.id).slice(0, 50), got.rows.map((r) => r.id).slice(0, 50), 'nearest first even with a sort asked for')
  }
  for (const bad of ['near=abc', 'near=1', 'near=1,2&radius_m=abc', 'near=,']) assert.equal((await c.get(`/data/mw__borrower?${bad}`, { token: T.admin })).status, 400, bad)
  assert.equal((await c.get('/data/mw__field_task?near=12.9,77.5', { token: T.admin })).status, 400, 'a type with no location')
})

test('6. the recycle bin lists and orders its own records', async () => {
  const list = (await c.get('/data/mw__borrower?limit=10&sort=updated_at:desc', { token: T.admin })).json.records
  for (const r of list.slice(0, 4)) assert.equal((await c.del(`/data/mw__borrower/${r.id}`, { token: T.admin })).status, 204)
  const binned = await everything('mw__borrower', T.admin, '&deleted=true')
  assert.equal(binned.length, 4)
  for (const q of ['a', '', 'kumar']) {
    const got = await actual('mw__borrower', T.admin, toQuery({ deleted: 'true', q, sort: 'mw__name:asc' }))
    const want = expected(binned, 'mw__borrower', { q, sort: 'mw__name:asc' })
    assertSame(got, want, want.keyOf, `deleted q=${q}`)
  }
  for (const r of list.slice(0, 4)) assert.equal((await c.post(`/data/mw__borrower/${r.id}/restore`, {}, { token: T.admin })).status, 200)
  assert.equal((await everything('mw__borrower', T.admin, '&deleted=true')).length, 0)
})

test('7. a branch manager and an officer get the right subset of every kind of query', async () => {
  for (const [who, tok] of [['manager', T.manager], ['officer', T.officer]]) {
    for (const object of ['mw__borrower', 'mw__field_task']) {
      const base = await everything(object, tok)
      assert.ok(base.length > 0, `${who} sees some ${object}`)
      for (const params of [{ q: 'a' }, { sort: `${object === 'mw__borrower' ? 'mw__name' : 'mw__due_date'}:desc` }, { view: (snap.list_views[object] ?? [])[0]?.api_name }, { view: (snap.list_views[object] ?? []).at(-1)?.api_name, q: 'a' }]) {
        const got = await actual(object, tok, toQuery(params))
        const want = expected(base, object, params)
        assertSame(got, want, want.keyOf, `${who} ${object} ${JSON.stringify(params)}`)
      }
    }
  }
})

test('8. paging a searched or sorted list walks every record once', async () => {
  for (const params of ['q=a&sort=mw__name:asc', 'sort=mw__loan_amount:desc', 'view=mw__overdue', 'q=kumar']) {
    const seen = new Set()
    let cursor = 0
    let total = null
    for (let guard = 0; guard < 400; guard++) {
      const r = await c.get(`/data/mw__borrower?limit=97&cursor=${cursor}&${params}`, { token: T.admin })
      total ??= r.json.total
      for (const rec of r.json.records) {
        assert.ok(!seen.has(rec.id), `${params}: ${rec.id} twice`)
        seen.add(rec.id)
      }
      if (!r.json.next_cursor) break
      cursor = Number(r.json.next_cursor)
    }
    assert.equal(seen.size, total, `${params}: walked ${seen.size} of ${total}`)
  }
})
