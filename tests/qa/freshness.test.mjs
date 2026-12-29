// QA 16: remembered answers must never be stale. Sorted lists, list pages, customer totals and the heatmap are kept
// until a record of the type changes; whichever way one changes, the very next read must already show it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, startServer } from './harness.mjs'

let s, c, org
const T = {}

before(async () => {
  s = await startServer()
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  org = (await c.get('/org', { token: T.admin })).json
})
after(() => s.stop())

const get = async (path, token = T.admin) => {
  const r = await c.get(path, { token })
  assert.equal(r.status, 200, `${path}: ${r.status} ${r.text.slice(0, 160)}`)
  return r.json
}
const topLoans = async () => (await get('/data/mw__borrower?limit=5&sort=mw__loan_amount:desc')).records.map((r) => `${r.id}:${r.data.mw__loan_amount}`)
const newBorrower = async (extra = {}) => {
  const r = await c.post('/data/mw__borrower', { mw__name: `Fresh ${Math.random().toString(36).slice(2, 7)}`, mw__phone: `5550${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`, mw__home: { lat: 12.95, lng: 77.6 }, mw__status: 'New loan', ...extra }, { token: T.admin })
  assert.equal(r.status, 201, r.text.slice(0, 160))
  return r.json.record
}

test('1. an edit shows in a sorted list, a page, a search and the totals at once', async () => {
  const before = await topLoans()
  const warm = await topLoans() // the second look is the remembered one
  assert.deepEqual(warm, before)
  const rec = await newBorrower({ mw__loan_amount: 99_999_999 })
  const after = await topLoans()
  assert.ok(after[0].startsWith(rec.id), `a new biggest loan comes first: ${after[0]}`)
  const bumped = await c.patch(`/data/mw__borrower/${rec.id}`, { mw__loan_amount: 1 }, { token: T.admin })
  assert.equal(bumped.status, 200)
  assert.ok(!(await topLoans())[0].startsWith(rec.id), 'and drops out of first place the moment it is edited')
  // search and page see the name change
  const named = await c.patch(`/data/mw__borrower/${rec.id}`, { mw__name: 'Zzyzx Renamed Person' }, { token: T.admin })
  assert.equal(named.status, 200)
  assert.equal((await get('/data/mw__borrower?q=zzyzx&limit=10')).total, 1)
  assert.equal((await get('/data/mw__borrower?q=zzyzx&limit=10&view=mw__all')).records[0].id, rec.id)
  assert.equal((await get('/data/mw__borrower?limit=1&sort=mw__name:desc')).records[0].id, rec.id, 'last by name')
})

test('2. delete and restore change the list, the bin and the count straight away', async () => {
  const rec = await newBorrower({ mw__name: 'Binned Person' })
  const warm = (await get('/data/mw__borrower?q=binned+person&limit=5')).total
  assert.equal(warm, 1)
  assert.equal((await c.del(`/data/mw__borrower/${rec.id}`, { token: T.admin })).status, 204)
  assert.equal((await get('/data/mw__borrower?q=binned+person&limit=5')).total, 0)
  assert.equal((await get('/data/mw__borrower?q=binned+person&limit=5&deleted=true')).total, 1)
  assert.equal((await c.post(`/data/mw__borrower/${rec.id}/restore`, {}, { token: T.admin })).status, 200)
  assert.equal((await get('/data/mw__borrower?q=binned+person&limit=5')).total, 1)
  assert.equal((await get('/data/mw__borrower?q=binned+person&limit=5&deleted=true')).total, 0)
})

test('3. moving a customer to another branch changes the branch lists and the customer totals at once', async () => {
  const branches = org.places.filter((p) => p.level === 'branch')
  assert.ok(branches.length >= 2)
  const [a, b] = branches
  const rec = await newBorrower({ mw__name: 'Mover Person' })
  const mv1 = await c.put(`/customers/mw__borrower/${rec.id}/place`, { place: a.id }, { token: T.admin })
  assert.equal(mv1.status, 200, mv1.text.slice(0, 160))
  const inA = async () => (await get(`/customers/mw__borrower?place=${a.id}&q=mover+person`)).matched
  const inB = async () => (await get(`/customers/mw__borrower?place=${b.id}&q=mover+person`)).matched
  assert.equal(await inA(), 1)
  assert.equal(await inB(), 0)
  assert.equal((await c.put(`/customers/mw__borrower/${rec.id}/place`, { place: b.id }, { token: T.admin })).status, 200)
  assert.equal(await inA(), 0, 'gone from the first branch')
  assert.equal(await inB(), 1, 'in the second')
  const unplaced0 = (await get('/customers/mw__borrower')).unplaced
  assert.equal((await c.put(`/customers/mw__borrower/${rec.id}/place`, { place: null }, { token: T.admin })).status, 200)
  assert.equal((await get('/customers/mw__borrower')).unplaced, unplaced0 + 1)
})

test('4. a bulk upload shows in lists and totals at once', async () => {
  const total0 = (await get('/data/mw__borrower?limit=1')).total
  const overview0 = (await get('/customers')).types.find((t) => t.object === 'mw__borrower').count
  const cols = (await get('/org/uploads/records:mw__borrower')).columns.map((x) => x.name)
  assert.ok(cols.length > 3, cols.join(','))
  const row = (i) => Object.fromEntries(cols.map((n) => [n, /name/i.test(n) ? `Uploaded Person ${i}` : /phone|mobile/i.test(n) ? `5551${String(100000 + i)}` : /location|home|lat/i.test(n) ? '12.95,77.6' : /status/i.test(n) ? 'New loan' : /place/i.test(n) ? org.places.find((p) => p.level === 'branch').code : '']))
  const up = await c.post('/org/uploads/records:mw__borrower', { rows: [row(1), row(2), row(3)] }, { token: T.admin })
  assert.equal(up.status, 200, up.text.slice(0, 200))
  assert.equal(up.json.added, 3, `upload said ${JSON.stringify(up.json.results?.[0])}`)
  assert.equal((await get('/data/mw__borrower?limit=1')).total, total0 + 3)
  assert.equal((await get('/customers')).types.find((t) => t.object === 'mw__borrower').count, overview0 + 3)
  assert.equal((await get('/customers/mw__borrower?q=uploaded+person')).matched, 3)
})

test('5. a workflow step changes the view that filters on it at once', async () => {
  const mine = (await get('/data/mw__borrower?limit=1')).records[0]
  const me = (await get('/data/mw__officer?limit=1')).records[0]
  const d = await get('/metadata/describe/mw__waiver_request')
  const kind = d.fields.find((f) => f.api_name === 'mw__kind').picklist_values[0].value
  const made = await c.post('/data/mw__waiver_request', { mw__title: 'Fresh waiver', mw__borrower: mine.id, mw__officer: me.id, mw__amount: 100, mw__kind: kind, mw__status: 'Draft', mw__reason: 'Customer lost her job' }, { token: T.admin })
  assert.equal(made.status, 201, made.text.slice(0, 160))
  const waiting = async () => (await get('/data/mw__waiver_request?view=mw__waiting&limit=500')).records.some((r) => r.id === made.json.record.id)
  assert.equal(await waiting(), false)
  const wf = await get(`/data/mw__waiver_request/${made.json.record.id}/workflow`)
  const go = (wf.transitions ?? wf.available).find((t) => (t.to ?? '') === 'Submitted') ?? (wf.transitions ?? wf.available)[0]
  const t = await c.post(`/data/mw__waiver_request/${made.json.record.id}/transitions/${go.name ?? go.api_name}`, {}, { token: T.admin })
  assert.equal(t.status, 200, t.text.slice(0, 160))
  assert.equal(await waiting(), true, 'in "waiting for approval" the moment it was submitted')
})

test('6. the heatmap and the customers totals follow a new record with a location', async () => {
  const heat = async () => (await get('/location/heat?object=mw__borrower')).placed
  const before = await heat()
  assert.equal(await heat(), before)
  await newBorrower({ mw__name: 'Heat Person' })
  assert.equal(await heat(), before + 1)
  await newBorrower({ mw__name: 'Heat Person Two', mw__home: { lat: 12.96, lng: 77.61 } })
  assert.equal(await heat(), before + 2)
})

test('7. renaming a person that a list only points to shows in the list at once', async () => {
  const tasks = await get('/data/mw__field_task?limit=5&view=mw__all')
  const task = tasks.records.find((r) => r.data.mw__officer)
  const officer = task.data.mw__officer
  const first = tasks.names[officer]
  assert.ok(first)
  const ren = await c.patch(`/data/mw__officer/${officer}`, { mw__name: 'Renamed Officer Name' }, { token: T.admin })
  assert.equal(ren.status, 200, ren.text.slice(0, 160))
  const again = await get('/data/mw__field_task?limit=5&view=mw__all')
  assert.equal(again.names[officer], 'Renamed Officer Name', 'the list still showed the old name')
  assert.equal((await get('/work?scope=team')).items.find((i) => i.assignee?.id === officer)?.assignee.name, 'Renamed Officer Name')
  assert.ok((await get('/customers/mw__borrower')).owners.some((o) => o.id === officer && o.name === 'Renamed Officer Name'), 'the filter of people who look after customers still showed the old name')
})

test('8. what one person may see is never shown to another from a remembered answer', async () => {
  const adminTotal = (await get('/data/mw__borrower?limit=1&sort=mw__name:asc&view=mw__all')).total
  const mgrTotal = (await get('/data/mw__borrower?limit=1&sort=mw__name:asc&view=mw__all', T.manager)).total
  assert.ok(mgrTotal < adminTotal, `${mgrTotal} vs ${adminTotal}`)
  // and in the other order, and again
  assert.equal((await get('/data/mw__borrower?limit=1&sort=mw__name:asc&view=mw__all')).total, adminTotal)
  assert.equal((await get('/data/mw__borrower?limit=1&sort=mw__name:asc&view=mw__all', T.manager)).total, mgrTotal)
  assert.equal((await get('/customers/mw__borrower?limit=1')).total, adminTotal)
  assert.equal((await get('/customers/mw__borrower?limit=1', T.manager)).total, mgrTotal)
  const heatA = (await get('/location/heat?object=mw__borrower')).records
  const heatM = (await get('/location/heat?object=mw__borrower', T.manager)).records
  assert.ok(heatM < heatA)
})
