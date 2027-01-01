// QA 12: big lists. An organisation with tens of thousands of records of one type must still open a list quickly,
// page it correctly, and give each person only their own rows; asking for page one must not read the whole type.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { client, inflate, login, percentile, rssMb, startServer } from './harness.mjs'

let s, c, made
const T = {}
let ref

/**
 * What reading and parsing every borrower (what each list call used to do) costs on this machine right now, in ms.
 * The time limits below were set on a machine where that took 230 ms; they scale with it, measured again just before each
 * call, so a laptop on battery or a busy machine does not fail a test, while a list that goes back to reading every record
 * still does (it costs at least this much).
 */
function oldWayMs() {
  const st = ref.prepare("SELECT data FROM rec WHERE tenant_id = 'tnt_demo_mfi' AND object = 'mw__borrower' AND deleted_at IS NULL")
  let best = Infinity
  for (let i = 0; i < 2; i++) {
    const t = performance.now()
    for (const r of st.all()) JSON.parse(r.data)
    best = Math.min(best, performance.now() - t)
  }
  return best
}
const slowdown = () => Math.max(1, oldWayMs() / 230)

before(async () => {
  s = await startServer({ prepare: (db) => (made = inflate(db, { perObject: 30_000, objects: ['mw__borrower', 'mw__field_task'] })) })
  ref = new DatabaseSync(s.db)
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
})
after(() => {
  ref?.close()
  return s.stop()
})

const page = (path, token = T.admin) => c.get(path, { token, timeout: 120_000 })

test('1. the fixture really is big', () => {
  assert.ok(made.mw__borrower > 25_000 && made.mw__field_task > 25_000, JSON.stringify(made))
})

test('2. the first page, a deep page and a filtered page are quick', async () => {
  const slow = []
  for (const [what, path, limit] of [
    ['first page', '/data/mw__borrower?limit=50', 200],
    ['page of 500', '/data/mw__borrower?limit=500', 300],
    ['a deep page', '/data/mw__borrower?limit=50&cursor=25000', 200],
    ['filtered by a field', '/data/mw__borrower?where=mw__locality:Jayanagar&limit=50', 200],
    ['tasks, first page', '/data/mw__field_task?limit=50', 200],
  ]) {
    const times = []
    for (let i = 0; i < 3; i++) {
      const r = await page(path)
      assert.equal(r.status, 200, `${what}: ${r.status} ${r.text.slice(0, 100)}`)
      times.push(r.ms)
    }
    const most = limit * slowdown()
    if (Math.min(...times) > most) slow.push(`${what} took ${Math.round(Math.min(...times))} ms (limit ${Math.round(most)})`)
  }
  assert.deepEqual(slow, [])
})

test('3. paging walks every record once, newest change first, and the total is right', async () => {
  for (const q of ['', '&where=mw__locality:Jayanagar']) {
    const first = await page(`/data/mw__borrower?limit=500${q}`)
    const total = first.json.total
    assert.ok(total > 1000, `${q}: total ${total}`)
    const seen = new Set()
    let cursor = null
    let last = '9999'
    let n = 0
    do {
      const r = cursor ? await page(`/data/mw__borrower?limit=500&cursor=${cursor}${q}`) : first
      for (const rec of r.json.records) {
        assert.ok(!seen.has(rec.id), `${rec.id} appeared twice`)
        seen.add(rec.id)
        assert.ok(rec.updated_at <= last, 'newest change first')
        last = rec.updated_at
      }
      cursor = r.json.next_cursor
      n++
    } while (cursor && n < 200)
    assert.equal(seen.size, total, `${q}: walked ${seen.size} of ${total}`)
  }
})

test('4. a plain list and a searched list agree on who is in it', async () => {
  // ?q= and ?sort= take the other road (they read everything); the answers must still match the plain one.
  const plain = (await page('/data/mw__borrower?where=mw__locality:Jayanagar&limit=1')).json.total
  const sorted = (await page('/data/mw__borrower?where=mw__locality:Jayanagar&sort=mw__name:asc&limit=1')).json.total
  assert.equal(sorted, plain)
  for (const [who, tok] of [['a branch manager', T.manager], ['an officer', T.officer]]) {
    const a = (await page('/data/mw__field_task?limit=1', tok)).json.total
    const b = (await page('/data/mw__field_task?limit=1&sort=updated_at:desc', tok)).json.total
    assert.equal(a, b, `${who}: plain ${a} vs sorted ${b}`)
    const all = (await page('/data/mw__field_task?limit=1', T.admin)).json.total
    assert.ok(a < all, `${who} sees ${a} of ${all}`)
    const counts = (await c.get('/records/counts', { token: tok })).json.records_by_object
    assert.equal(counts.mw__field_task, a, `${who}: counts say ${counts.mw__field_task}, the list says ${a}`)
  }
})

test('5. odd paging values give a sensible page, never an error', async () => {
  for (const q of ['limit=0', 'limit=-5', 'limit=abc', 'limit=1000000', 'limit=2.5', 'limit=1e3', 'cursor=-5', 'cursor=abc', 'cursor=99999999', 'cursor=99999999999999999999', 'cursor=1.5', 'cursor=1e21', 'limit=50&cursor=', 'limit=%00']) {
    const r = await page(`/data/mw__borrower?${q}`)
    assert.equal(r.status, 200, `${q} → ${r.status} ${r.text.slice(0, 100)}`)
    assert.ok(r.json.records.length <= 500)
    assert.ok(r.json.total > 1000)
  }
  const beyond = await page('/data/mw__borrower?cursor=99999999')
  assert.equal(beyond.json.records.length, 0)
  assert.equal(beyond.json.next_cursor, null)
})

test('6. hundreds of list calls do not make the server grow without end', { timeout: 300_000 }, async () => {
  const before = rssMb(s.pid)
  const times = []
  for (let i = 0; i < 300; i++) {
    const r = await page(`/data/mw__borrower?limit=50&cursor=${(i * 997) % 25_000}`, [T.admin, T.manager, T.officer][i % 3])
    assert.equal(r.status, 200)
    times.push(r.ms)
  }
  const grown = (rssMb(s.pid) ?? 0) - (before ?? 0)
  assert.ok(grown < 250, `memory grew by ${grown} MB over 300 page loads`)
  const most = 400 * slowdown()
  assert.ok(percentile(times, 95) < most, `p95 ${Math.round(percentile(times, 95))} ms (limit ${Math.round(most)})`)
})

test('7. the calls the screens really make (views, sorts, searches, customers, work, heat, leaderboard) stay quick', { timeout: 300_000 }, async () => {
  const before = rssMb(s.pid)
  // [what, path, the most it may take once the type has been looked at (the old way took 220 to 750 ms, every time)]
  const calls = [
    ['borrowers, view with a text sort', '/data/mw__borrower?limit=50&view=mw__all', 130],
    // The order is remembered, so this is only loading its 100 records by id: it must go straight to them (46 ms when SQLite scanned the type).
    ['a later page of a list already opened', '/data/mw__borrower?limit=100&cursor=100&view=mw__all', 25],
    ['borrowers, view with a formula and a sort', '/data/mw__borrower?limit=50&view=mw__overdue', 130],
    ['tasks, open view', '/data/mw__field_task?limit=50&view=mw__open', 130],
    ['tasks, all by due date', '/data/mw__field_task?limit=50&view=mw__all', 130],
    ['search with a view', '/data/mw__borrower?limit=50&view=mw__all&q=Kumar', 130],
    ['search alone', '/data/mw__borrower?limit=50&q=jaya', 130],
    ['numeric sort', '/data/mw__borrower?limit=50&sort=mw__loan_amount:desc', 130],
    ['formula filter', '/data/mw__borrower?limit=50&filter=' + encodeURIComponent('mw__dpd > 30'), 130],
    ['near', '/data/mw__borrower?limit=50&near=12.9716,77.5946&radius_m=3000', 160],
    ['customers, first page', '/customers/mw__borrower?limit=100', 150],
    ['customers, search', '/customers/mw__borrower?q=Bhat&limit=100', 150],
    ['customers, map', '/customers/mw__borrower?view=map', 400],
    ['customers, overview', '/customers', 50],
    // The whole answer is sent, about 17,800 open tasks (13 MB): 470 ms, half of it reading them, the rest writing them out.
    ['team work', '/work?scope=team', 650],
    ['heatmap', '/location/heat?object=mw__borrower', 60],
    ['meeting clients', '/meetings/clients?q=Kum', 200],
    ['leaderboard', '/people/leaderboard', 100],
  ]
  const slow = []
  for (const [what, path, limit] of calls) {
    const sc = slowdown()
    const times = []
    for (let i = 0; i < 6; i++) {
      const r = await page(path)
      assert.equal(r.status, 200, `${what}: ${r.status} ${r.text.slice(0, 120)}`)
      times.push(r.ms)
    }
    const best = Math.min(...times.slice(1))
    if (best > limit * sc) slow.push(`${what}: ${Math.round(best)} ms (most ${Math.round(limit * sc)})`)
  }
  // Both are reported, so a slow call never hides what the memory did.
  const grown = (rssMb(s.pid) ?? 0) - (before ?? 0)
  console.log(`memory grew by ${grown} MB over ${calls.length * 6} calls`)
  if (!(grown < 200)) slow.push(`memory grew by ${grown} MB over ${calls.length * 6} calls (reading every record each time added about 500 MB)`)
  assert.deepEqual(slow, [])
})

test('8. the team incentive statements are worked out in one pass, not one per person', async () => {
  const r = await page('/people/incentives?scope=team')
  assert.equal(r.status, 200, r.text.slice(0, 120))
  const most = 1200 * slowdown()
  assert.ok(r.ms < most, `${Math.round(r.ms)} ms (limit ${Math.round(most)})`)
  assert.ok(r.json.statements.length > 5)
})
