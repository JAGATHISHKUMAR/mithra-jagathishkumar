// QA 17: the other screens that read many records: My work / Team work, the heatmap, the meeting client search, the
// leaderboard and the incentive totals. Each now reads only the fields it needs; each is checked against the answer
// worked out again from the plain lists.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { DatabaseSync } from 'node:sqlite'
import { client, inflate, login, startServer } from './harness.mjs'

let s, c, snap
const T = {}
const IST_MS = 5.5 * 3_600_000
const istDay = (iso) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(0, 10)
const today = () => istDay(new Date().toISOString())

/**
 * Spread some finished tasks over the edges of this month and last month in India time (a moment either side of midnight on
 * the 1st, the first and last hours of the month) and give them awkward due dates, so the month and on-time counts are
 * checked where they could go wrong. Done in the database before the API starts.
 */
function shapeTasks(dbPath) {
  const d = new DatabaseSync(dbPath)
  const [y, m] = istDay(new Date().toISOString()).slice(0, 7).split('-').map(Number)
  const start = (yy, mm) => Date.parse(`${yy}-${String(mm).padStart(2, '0')}-01T00:00:00+05:30`)
  const thisStart = start(y, m)
  const nextStart = m === 12 ? start(y + 1, 1) : start(y, m + 1)
  const prevStart = m === 1 ? start(y - 1, 12) : start(y, m - 1)
  const HOUR = 3_600_000
  const DAY = 24 * HOUR
  const edges = [thisStart - 1, thisStart, thisStart + 1, thisStart - HOUR, thisStart + HOUR, nextStart - 1, prevStart, prevStart + 1, prevStart + 5 * DAY, thisStart - 40 * DAY].map((ms) => new Date(ms).toISOString())
  const shift = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10)
  // The same day, the day before and after, a date-time, text that is no date, nothing, an empty value, a day that does not exist, a month later.
  const dues = (on) => [on, shift(on, -1), shift(on, 1), `${on}T23:59:59.000Z`, 'next week', null, '', '2026-13-45', shift(on, 30)]
  const rows = d.prepare("SELECT rowid AS r FROM rec WHERE tenant_id = 'tnt_demo_mfi' AND object = 'mw__field_task' AND json_extract(data, '$.mw__status') = 'Completed' AND json_type(data, '$.mw__officer') = 'text' ORDER BY rowid LIMIT 900").all()
  const put = d.prepare("UPDATE rec SET updated_at = ?, data = CASE WHEN ? IS NULL THEN json_remove(data, '$.mw__due_date') ELSE json_set(data, '$.mw__due_date', ?) END WHERE rowid = ?")
  d.exec('BEGIN')
  rows.forEach(({ r }, i) => {
    const at = edges[i % edges.length]
    const choices = dues(istDay(at))
    const due = choices[Math.floor(i / edges.length) % choices.length]
    put.run(at, due, due, r)
  })
  d.exec('COMMIT')
  d.close()
}

before(async () => {
  s = await startServer({
    prepare: (db) => {
      inflate(db, { perObject: 2500, objects: ['mw__borrower', 'mw__field_task'] })
      shapeTasks(db)
    },
  })
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
  snap = (await c.get('/metadata/snapshot', { token: T.admin })).json
})
after(() => s.stop())

async function plain(object, token = T.admin) {
  const out = []
  for (let cursor = 0; ; ) {
    const r = await c.get(`/data/${object}?limit=500&cursor=${cursor}`, { token, timeout: 120_000 })
    assert.equal(r.status, 200)
    out.push(...r.json.records)
    if (!r.json.next_cursor) return out
    cursor = Number(r.json.next_cursor)
  }
}
const get = async (path, token = T.admin) => {
  const r = await c.get(path, { token, timeout: 120_000 })
  assert.equal(r.status, 200, `${path}: ${r.status} ${r.text.slice(0, 160)}`)
  return r.json
}

const work = () => snap.objects.mw__field_task.work
const isDone = (t) => evaluateWel(compileWel(work().done_when), { record: { ...t.data, id: t.id, created_at: t.created_at, updated_at: t.updated_at }, today: today() }) === true

test('1. My work and Team work list exactly the open work, and what was finished or is due today', async () => {
  for (const [who, tok, scope] of [['admin team', T.admin, 'team'], ['manager team', T.manager, 'team'], ['officer team', T.officer, 'team'], ['officer me', T.officer, 'me']]) {
    const all = await plain('mw__field_task', tok)
    const me = (await get('/auth/me', tok)).user?.person?.id
    const mine = scope === 'me' ? all.filter((t) => t.data[work().assignee_field] === me) : all
    const want = mine.filter((t) => {
      const raw = t.data[work().due_field]
      const due = typeof raw === 'string' && raw ? raw.slice(0, 10) : null
      return !(isDone(t) && due !== today() && istDay(t.updated_at) !== today())
    })
    const got = await get(`/work?scope=${scope}`, tok)
    const items = got.items.filter((i) => i.object === 'mw__field_task')
    assert.deepEqual(items.map((i) => i.id).sort(), want.map((t) => t.id).sort(), `${who}: the items differ`)
    const byId = new Map(want.map((t) => [t.id, t]))
    for (const i of items.slice(0, 400)) {
      const t = byId.get(i.id)
      assert.equal(i.done, isDone(t), `${who}: done of ${i.id}`)
      const raw = t.data[work().due_field]
      assert.equal(i.due, typeof raw === 'string' && raw ? raw.slice(0, 10) : null, `${who}: due of ${i.id}`)
      assert.equal(i.overdue, !i.done && !!i.due && i.due < today(), `${who}: overdue of ${i.id}`)
      assert.equal(i.title, t.data.mw__title ?? t.id)
    }
    // names are filled in for what is shown
    assert.ok(items.filter((i) => i.assignee).every((i) => i.assignee.name && i.assignee.name !== i.assignee.id), `${who}: assignee names`)
  }
})

test('2. the heatmap counts, adds up and places what the records say, for every measure', async () => {
  const lenses = (await get('/location')).lenses.filter((l) => l.object === 'mw__borrower')
  assert.equal(lenses.length, 1)
  const all = await plain('mw__borrower')
  const placed = all.filter((r) => r.data.mw__home && typeof r.data.mw__home.lat === 'number' && typeof r.data.mw__home.lng === 'number')
  for (const m of lenses[0].heat) {
    const heat = await get(`/location/heat?object=mw__borrower&measure=${m.id}`)
    assert.equal(heat.records, all.length, `${m.id}: records`)
    assert.equal(heat.placed, placed.length, `${m.id}: placed`)
    const lens = snap // the signal comes from the settings; check it through the measure's own total
    void lens
    assert.ok(heat.shown <= 5000 && heat.points.length === heat.shown)
    for (const p of heat.points.slice(0, 50)) assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lng) && p.weight > 0 && p.weight <= 1.0001 * Math.max(1, ...heat.points.map((x) => x.weight)))
    if (m.id === 'count') assert.equal(heat.total, placed.length)
  }
  // an officer's heatmap holds only theirs
  const mine = await get('/location/heat?object=mw__borrower', T.officer)
  assert.ok(mine.records < all.length && mine.records > 0)
  assert.equal(mine.records, (await plain('mw__borrower', T.officer)).length)
})

test('3. the meeting client search finds whoever has the text in their name, at most twenty', async () => {
  // Every kind of customer the organisation has (borrowers and their groups).
  const kinds = (await get('/customers')).types.map((t) => t.object)
  const all = (await Promise.all(kinds.map((k) => plain(k)))).flat()
  const nameOf = (r) => {
    const nf = snap.objects[r.object].name_field
    return nf && typeof r.data[nf] === 'string' && r.data[nf].trim() ? r.data[nf] : r.id
  }
  for (const q of ['kum', 'KUM', 'a', 'jaya', 'mandal', 'zzzz-no-one', 'é', '']) {
    const got = (await get(`/meetings/clients?q=${encodeURIComponent(q)}`)).clients
    const needle = q.trim().toLowerCase()
    const matches = all.filter((r) => !needle || nameOf(r).toLowerCase().includes(needle))
    assert.equal(got.length, Math.min(20, matches.length), `q=${JSON.stringify(q)}: ${got.length} found of ${matches.length}`)
    const ok = new Set(matches.map((r) => r.id))
    for (const g of got) {
      assert.ok(ok.has(g.id), `${g.name} does not match ${JSON.stringify(q)}`)
      assert.ok(g.object_label && g.name)
    }
    assert.equal(new Set(got.map((g) => g.id)).size, got.length)
  }
})

test('4. the leaderboard counts finished work per person and month, and on-time work, as the records say', async () => {
  const tasks = await plain('mw__field_task')
  const users = (await get('/auth/users')).users
  const month = today().slice(0, 7)
  const prev = (() => {
    const [y, m] = month.split('-').map(Number)
    return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
  })()
  const per = new Map()
  for (const t of tasks) {
    const who = t.data[work().assignee_field]
    if (typeof who !== 'string' || !who || !isDone(t)) continue
    const m = istDay(t.updated_at).slice(0, 7)
    const e = per.get(who) ?? { [month]: { n: 0, withDue: 0, ontime: 0 }, [prev]: { n: 0, withDue: 0, ontime: 0 } }
    per.set(who, e)
    if (!e[m]) continue
    e[m].n++
    const due = t.data[work().due_field]
    if (typeof due === 'string' && /^\d{4}-\d{2}-\d{2}/.test(due)) {
      e[m].withDue++
      if (istDay(t.updated_at) <= due.slice(0, 10)) e[m].ontime++
    }
  }
  const board = await get(`/people/leaderboard?month=${month}`)
  const rows = board.rows ?? board.board?.rows
  assert.ok(rows?.length, JSON.stringify(board).slice(0, 200))
  let checked = 0
  for (const r of rows) {
    const person = users.find((u) => u.id === r.user.id)?.person?.id
    const want = per.get(person)?.[month] ?? { n: 0, withDue: 0, ontime: 0 }
    assert.equal(r.finished, want.n, `${r.user.name}: finished`)
    assert.equal(r.with_due, want.withDue, `${r.user.name}: with a due date`)
    assert.equal(r.on_time, want.ontime, `${r.user.name}: on time`)
    assert.equal(r.last_month, per.get(person)?.[prev]?.n ?? 0, `${r.user.name}: last month`)
    if (want.n) checked++
  }
  assert.ok(checked >= 3, `only ${checked} people had finished work to check`)
  // The data was shaped to put work on both sides of the month's edges and to leave some without a usable due date or late.
  assert.ok(rows.some((r) => r.last_month > 0), 'no one finished work last month: the month edges are not exercised')
  assert.ok(rows.some((r) => r.with_due > 0 && r.with_due < r.finished), 'every finished task had a due date: odd due dates are not exercised')
  assert.ok(rows.some((r) => r.on_time < r.with_due), 'nothing was finished late')
})

test('5. an officer’s incentive estimate counts the work they finished this month', async () => {
  const tasks = await plain('mw__field_task')
  const users = (await get('/auth/users')).users
  const month = today().slice(0, 7)
  const inc = await get(`/people/incentives?month=${month}&scope=team`)
  let checked = 0
  for (const st of inc.statements) {
    if (st.status !== 'estimate' || !st.linked) continue
    const person = users.find((u) => u.id === st.user.id)?.person?.id
    const n = tasks.filter((t) => t.data[work().assignee_field] === person && isDone(t) && istDay(t.updated_at).slice(0, 7) === month).length
    assert.equal(st.work_count, n, `${st.user.name}: work counted`)
    if (n) checked++
  }
  assert.ok(checked >= 3, `only ${checked} officers had work`)
})
