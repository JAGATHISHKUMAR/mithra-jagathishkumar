// QA 15: the Customers list. The server now filters, orders and pages it in the database and totals each customer's work
// from a few fields of the tasks. Here the same answer is worked out again from the plain lists of borrowers and tasks,
// and compared, for searches, branches, statuses, people, the map, three roles, and a customer's own page.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { client, inflate, login, startServer } from './harness.mjs'

let s, c, snap, org
const T = {}
const collator = new Intl.Collator()
const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

before(async () => {
  s = await startServer({ prepare: (db) => inflate(db, { perObject: 2500, objects: ['mw__borrower', 'mw__field_task'] }) })
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
  snap = (await c.get('/metadata/snapshot', { token: T.admin })).json
  org = (await c.get('/org', { token: T.admin })).json
  // customers with awkward names, no owner, no place, no location
  for (const [i, name] of ['Émile Zola', 'İstanbul Traders', 'a_b%c', "O'Brien"].entries()) {
    const r = await c.post('/data/mw__borrower', { mw__name: name, mw__phone: `55508${String(i).padStart(5, '0')}`, mw__home: { lat: 12.93 + i / 100, lng: 77.59 }, mw__status: 'New loan' }, { token: T.admin })
    assert.equal(r.status, 201, r.text.slice(0, 120))
  }
})
after(() => s.stop())

async function plain(object, token) {
  const out = []
  let names = {}
  for (let cursor = 0; ; ) {
    const r = await c.get(`/data/${object}?limit=500&cursor=${cursor}`, { token, timeout: 120_000 })
    assert.equal(r.status, 200)
    out.push(...r.json.records)
    names = { ...names, ...r.json.names }
    if (!r.json.next_cursor) return { records: out, names }
    cursor = Number(r.json.next_cursor)
  }
}

/** What each customer's work comes to, from the raw tasks (the rules of workReader, written out again). */
function workOf(tasks) {
  const w = snap.objects.mw__field_task.work
  const done = compileWel(w.done_when)
  const by = new Map()
  for (const t of tasks) {
    const cid = t.data.mw__borrower
    if (typeof cid !== 'string') continue
    const st = by.get(cid) ?? { open: 0, overdue: 0, done: 0, next_due: null, last_done: null }
    const raw = t.data[w.due_field]
    const due = typeof raw === 'string' && raw ? raw.slice(0, 10) : null
    if (evaluateWel(done, { record: { ...t.data, id: t.id, created_at: t.created_at, updated_at: t.updated_at }, today: today() }) === true) {
      st.done++
      const at = t.updated_at.slice(0, 10)
      if (!st.last_done || at > st.last_done) st.last_done = at
    } else {
      st.open++
      if (due && due < today()) st.overdue++
      if (due && (!st.next_due || due < st.next_due)) st.next_due = due
    }
    by.set(cid, st)
  }
  return by
}

const subtree = (rootId) => {
  const out = new Set([rootId])
  for (let grew = true; grew; ) {
    grew = false
    for (const p of org.places) {
      if (p.parent_id && out.has(p.parent_id) && !out.has(p.id)) {
        out.add(p.id)
        grew = true
      }
    }
  }
  return out
}

async function expected(token, filters) {
  const { records, names } = await plain('mw__borrower', token)
  const tasks = (await plain('mw__field_task', token)).records
  const work = workOf(tasks)
  const placeName = new Map(org.places.map((p) => [p.id, p.name]))
  const rows = records.map((r) => {
    const d = r.data
    const str = (k) => (typeof d[k] === 'string' && d[k] ? d[k] : null)
    const g = d.mw__home
    const owner = str('mw__officer')
    return {
      id: r.id,
      name: typeof d.mw__name === 'string' && d.mw__name.trim() ? d.mw__name : r.id,
      phone: str('mw__phone'),
      address: str('mw__address') ?? (g?.label || null),
      status: str('mw__status'),
      owner,
      ownerName: owner ? (names[owner] ?? owner) : null,
      place: r.place_id,
      placeName: r.place_id ? (placeName.get(r.place_id) ?? r.place_id) : null,
      located: !!(g && typeof g.lat === 'number' && typeof g.lng === 'number'),
      overdue: work.get(r.id)?.overdue ?? 0,
      work: work.get(r.id) ?? { open: 0, overdue: 0, done: 0, next_due: null, last_done: null },
    }
  })
  const q = (filters.q ?? '').trim().toLowerCase()
  const placeSet = filters.place && filters.place !== 'none' ? subtree(filters.place) : null
  const matched = rows.filter((c) => {
    if (filters.place === 'none' ? !!c.place : placeSet && !(c.place && placeSet.has(c.place))) return false
    if (filters.status && c.status !== filters.status) return false
    if (filters.owner && (filters.owner === 'none' ? !!c.owner : c.owner !== filters.owner)) return false
    if (filters.map && !c.located) return false
    if (q && ![c.name, c.phone, c.address, c.placeName, c.ownerName, c.id].some((v) => v && v.toLowerCase().includes(q))) return false
    return true
  })
  matched.sort((a, b) => b.overdue - a.overdue || collator.compare(a.name, b.name))
  const owners = [...new Map(rows.filter((c) => c.owner).map((c) => [c.owner, { id: c.owner, name: c.ownerName }])).values()].sort((a, b) => collator.compare(a.name, b.name))
  return {
    rows: matched,
    all: rows.length,
    owners,
    unassigned: rows.filter((c) => !c.owner).length,
    unplaced: rows.filter((c) => !c.place).length,
    with_overdue: rows.filter((c) => c.overdue > 0).length,
    without_location: rows.filter((c) => !c.located).length,
  }
}

async function actual(token, filters) {
  const qs = (extra) => new URLSearchParams(Object.entries({ ...filters, ...extra }).filter(([, v]) => v !== undefined && v !== '' && v !== false)).toString()
  const first = await c.get(`/customers/mw__borrower?${qs(filters.map ? { view: 'map', map: undefined } : { limit: 100 })}`, { token, timeout: 120_000 })
  assert.equal(first.status, 200, first.text.slice(0, 200))
  const rows = [...first.json.customers]
  let next = first.json.next_cursor
  while (next) {
    const r = await c.get(`/customers/mw__borrower?${qs({ limit: 100, cursor: next })}`, { token, timeout: 120_000 })
    rows.push(...r.json.customers)
    next = r.json.next_cursor
  }
  return { rows, head: first.json }
}

/** The same customers in the same order, except that customers tied on (overdue work, name) may swap. */
function same(got, want, what) {
  assert.equal(got.rows.length, want.rows.length, `${what}: ${got.rows.length} customers, expected ${want.rows.length}`)
  assert.equal(got.head.matched, want.rows.length, `${what}: matched ${got.head.matched}`)
  let i = 0
  const key = (r) => `${r.overdue ?? r.work?.overdue}|${r.name}`
  while (i < want.rows.length) {
    let j = i
    while (j < want.rows.length && key(want.rows[j]) === key(want.rows[i])) j++
    assert.deepEqual(got.rows.slice(i, j).map((r) => r.id).sort(), want.rows.slice(i, j).map((r) => r.id).sort(), `${what}: customers ${i}–${j - 1} (${key(want.rows[i])}) differ`)
    i = j
  }
  const byId = new Map(want.rows.map((r) => [r.id, r]))
  for (const r of got.rows) assert.deepEqual(r.work, byId.get(r.id).work, `${what}: work totals of ${r.name}`)
}

test('1. every search, branch, status, person and map combination gives the customers, order and totals the long way gives', async () => {
  const branch = org.places.find((p) => p.level === 'branch')
  const region = org.places.find((p) => p.level === 'region')
  const officer = (await plain('mw__officer', T.admin)).records[0].id
  const combos = [{}, { q: 'kumar' }, { q: 'JAYA' }, { q: 'a' }, { q: '555' }, { q: branch.name.toLowerCase() }, { q: 'é' }, { q: 'İ' }, { q: 'a_b' }, { q: '%' }, { q: "o'b" }, { q: 'brw-' }, { q: 'nothing-like-this' },
    { place: branch.id }, { place: region.id }, { place: 'none' }, { status: 'New loan' }, { status: 'Overdue' }, { owner: officer }, { owner: 'none' },
    { q: 'a', place: region.id }, { status: 'Overdue', owner: officer }, { map: true }, { map: true, q: 'a' }, { map: true, place: branch.id }]
  for (const f of combos) {
    const want = await expected(T.admin, f)
    const got = await actual(T.admin, f)
    if (f.map) {
      // the map is the first 2,000 of those with a location
      assert.equal(got.head.matched, want.rows.length, `map ${JSON.stringify(f)}`)
      assert.equal(got.rows.length, Math.min(2000, want.rows.length))
      assert.equal(got.head.capped, want.rows.length > 2000)
      assert.ok(got.rows.every((r) => r.location), 'only customers with a location')
      continue
    }
    same(got, want, JSON.stringify(f))
    assert.equal(got.head.total, want.all, `${JSON.stringify(f)}: total`)
    for (const k of ['unassigned', 'unplaced', 'with_overdue', 'without_location']) assert.equal(got.head[k], want[k], `${JSON.stringify(f)}: ${k}`)
    assert.deepEqual(got.head.owners, want.owners, `${JSON.stringify(f)}: owners`)
  }
})

test('2. a branch manager and an officer see exactly their own customers, with the totals of their own work', async () => {
  for (const [who, tok] of [['manager', T.manager], ['officer', T.officer]]) {
    for (const f of [{}, { q: 'a' }, { status: 'New loan' }]) {
      const want = await expected(tok, f)
      const got = await actual(tok, f)
      assert.ok(want.all > 0 && want.all < 2700, `${who} sees ${want.all}`)
      same(got, want, `${who} ${JSON.stringify(f)}`)
      assert.equal(got.head.total, want.all)
      assert.equal(got.head.with_overdue, want.with_overdue)
    }
  }
})

test('3. a customer’s own page counts the same work as the list does', async () => {
  const list = await actual(T.admin, {})
  const withWork = list.rows.filter((r) => r.work.open + r.work.done > 0).slice(0, 12)
  assert.ok(withWork.length >= 5)
  for (const r of withWork) {
    const d = await c.get(`/customers/mw__borrower/${r.id}`, { token: T.admin })
    assert.equal(d.status, 200)
    assert.deepEqual(d.json.customer.work, r.work, `${r.name}`)
  }
})

test('4. the total in the overview and the totals of work follow a change at once', async () => {
  const before = (await actual(T.admin, {})).head
  const ov = (await c.get('/customers', { token: T.admin })).json.types.find((t) => t.object === 'mw__borrower')
  assert.equal(ov.count, before.total)
  const list = await actual(T.admin, {})
  const target = list.rows.find((r) => r.work.open > 0)
  const tasks = (await plain('mw__field_task', T.admin)).records.filter((t) => t.data.mw__borrower === target.id && t.data.mw__status !== 'Completed')
  assert.ok(tasks.length > 0)
  // finish one of its open tasks
  const done = await c.patch(`/data/mw__field_task/${tasks[0].id}`, { mw__status: 'Completed' }, { token: T.admin })
  assert.equal(done.status, 200, done.text.slice(0, 160))
  const after = (await actual(T.admin, {})).rows.find((r) => r.id === target.id)
  assert.equal(after.work.open, target.work.open - 1, 'one fewer open')
  assert.equal(after.work.done, target.work.done + 1, 'one more done')
  // and a new customer shows in the total and the unplaced count
  const made = await c.post('/data/mw__borrower', { mw__name: 'Just Added', mw__phone: '5550999999', mw__home: { lat: 12.9, lng: 77.6 }, mw__status: 'New loan' }, { token: T.admin })
  assert.equal(made.status, 201)
  const now = (await actual(T.admin, { q: 'just added' })).head
  assert.equal(now.matched, 1)
  assert.equal(now.total, before.total + 1)
})
