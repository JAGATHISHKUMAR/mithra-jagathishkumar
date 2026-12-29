// Customers: the client types an industry has, each customer's branch, account manager and work, the 360 view,
// coverage (a hub manager sees their hub's customers only) and moving a customer to another branch. In-memory SQLite.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const reg = await import('../server/platform/registry.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { insertUser, sessionFor } = await import('../server/platform/auth.ts')

const day = (offset) => new Date(Date.now() + 5.5 * 3_600_000 + offset * 86_400_000).toISOString().slice(0, 10)

test('Customers: list, coverage, work, 360 view and moving branch', async () => {
  const t = TEMPLATES.find((x) => x.id === 'last-mile-delivery')
  const cs = reg.openChangeset('Install', 'api')
  for (const c of t.components) reg.stageComponent(cs, c)
  const plan = reg.computePlan(cs)
  reg.applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  const admin = sessionFor(insertUser({ tenant: 'tnt_demo', username: 'custadmin', name: 'Admin', role: 'org_admin', password: 'long enough pass' })).token

  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json({ limit: '5mb' }))
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token = admin) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })
    const text = await r.text()
    let json
    try { json = JSON.parse(text) } catch { json = text }
    return { status: r.status, body: json }
  }
  const login = (username, password) => fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }).then((r) => r.json()).then((j) => j.token)

  try {
    // ---- The industry's client types, found from its setup.
    const types = (await call('GET', '/customers')).body
    assert.deepEqual(types.types.map((x) => x.object), ['mw__customer'])
    assert.equal(types.types[0].has_owner, true)
    assert.deepEqual(types.types[0].work.map((w) => [w.object, w.field]), [['mw__delivery', 'mw__account']])
    assert.ok(types.types[0].statuses.some((s) => s.value === 'Active'))
    assert.equal((await call('GET', '/customers/mw__hub')).status, 404, 'a hub is not a customer type')

    // ---- Region → City → Hub, two hubs; a hub manager at each.
    await call('POST', '/org/preset')
    const placesUp = await call('POST', '/org/uploads/places', {
      rows: [
        { Level: 'Region', Name: 'South', Code: 'RG-S' },
        { Level: 'City', Name: 'Bengaluru', Code: 'CT-B', 'Parent code': 'RG-S' },
        { Level: 'Hub', Name: 'Jayanagar hub', Code: 'HB-J', 'Parent code': 'CT-B' },
        { Level: 'Hub', Name: 'Hebbal hub', Code: 'HB-H', 'Parent code': 'CT-B' },
      ],
    })
    assert.equal(placesUp.body.added, 4, JSON.stringify(placesUp.body))
    const org = (await call('GET', '/org')).body
    const place = (code) => org.places.find((p) => p.code === code).id
    const users = (await call('POST', '/org/uploads/users', {
      rows: [
        { Name: 'Jaya Hub', 'Employee code': 'H1', Mobile: '9100000001', Role: 'Hub Manager', 'Place code': 'HB-J' },
        { Name: 'Hari Hub', 'Employee code': 'H2', Mobile: '9100000002', Role: 'Hub Manager', 'Place code': 'HB-H' },
        { Name: 'Ravi Rider', 'Employee code': 'R1', Mobile: '9100000003', Role: 'Field officer', 'Place code': 'HB-J', 'Reports to': 'H1' },
      ],
    })).body
    assert.equal(users.added, 3, JSON.stringify(users))
    const tok = {}
    for (const r of users.results) tok[r.sign_in.name] = await login(r.sign_in.username, r.sign_in.password)
    const rider = (await call('GET', '/data/mw__officer')).body.records.find((r) => r.data.mw__name === 'Ravi Rider')
    assert.ok(rider, 'the rider has a team record')

    // ---- Customers at each hub; deliveries for the Jayanagar one.
    const cust = async (name, code, extra = {}) => { const r = await call('POST', `/data/mw__customer?place=${code}`, { mw__name: name, mw__phone: '9800000000', mw__address: `${name} street`, mw__location: { lat: 12.92, lng: 77.58 }, ...extra }); assert.equal(r.status, 201, JSON.stringify(r.body)); return r.body.id ?? r.body.record?.id }
    const kiran = await cust('Kiran Stores', 'HB-J', { mw__owner: rider.id })
    const hebbal = await cust('Hebbal Traders', 'HB-H')
    assert.ok(kiran && hebbal)
    const hub = (await call('POST', '/data/mw__hub', { mw__name: 'Jayanagar', mw__location: { lat: 12.92, lng: 77.58 } })).body.record.id
    const dlv = async (awb, date, account) => {
      const r = await call('POST', '/data/mw__delivery', { mw__awb: awb, mw__hub: hub, mw__customer: 'Receiver', mw__phone: '9800000001', mw__address: 'Somewhere', mw__drop: { lat: 12.92, lng: 77.58 }, mw__delivery_date: date, mw__assignee: rider.id, mw__account: account })
      assert.equal(r.status, 201, JSON.stringify(r.body))
    }
    await dlv('AWB1', day(-2), kiran)
    await dlv('AWB2', day(3), kiran)

    // ---- The admin sees both, with branch, account manager and work.
    const all = (await call('GET', '/customers/mw__customer')).body
    assert.equal(all.total, 2)
    const k = all.customers.find((c) => c.id === kiran)
    assert.equal(all.customers[0].id, kiran, 'customers with overdue work come first')
    assert.deepEqual([k.work.open, k.work.overdue, k.work.next_due], [2, 1, day(-2)])
    assert.equal(k.place.name, 'Jayanagar hub')
    assert.equal(k.owner.name, 'Ravi Rider')
    assert.equal(k.status.value, 'Prospect')
    assert.deepEqual([all.with_overdue, all.unassigned, all.unplaced], [1, 1, 0])
    assert.equal((await call('GET', `/customers/mw__customer?place=${place('CT-B')}`)).body.customers.length, 2, 'a city includes its hubs')
    assert.equal((await call('GET', `/customers/mw__customer?place=${place('HB-H')}`)).body.customers[0].id, hebbal)
    assert.equal((await call('GET', '/customers/mw__customer?q=kiran')).body.customers.length, 1)
    assert.equal((await call('GET', '/customers/mw__customer?owner=none')).body.customers[0].id, hebbal)

    // ---- Each hub manager sees their own hub's customers only.
    const jaya = (await call('GET', '/customers/mw__customer', null, tok['Jaya Hub'])).body
    assert.deepEqual(jaya.customers.map((c) => c.id), [kiran])
    assert.deepEqual((await call('GET', '/customers', null, tok['Jaya Hub'])).body.places.map((p) => p.name), ['Jayanagar hub'], 'only the places they cover are offered')
    assert.equal((await call('GET', `/customers/mw__customer/${hebbal}`, null, tok['Jaya Hub'])).status, 404)

    // ---- The 360 view: work first, overdue first.
    const detail = (await call('GET', `/customers/mw__customer/${kiran}`, null, tok['Jaya Hub'])).body
    assert.equal(detail.customer.name, 'Kiran Stores')
    assert.equal(detail.related[0].object, 'mw__delivery')
    assert.equal(detail.related[0].is_work, true)
    assert.equal(detail.related[0].total, 2)
    assert.equal(detail.related[0].records[0].overdue, true)
    assert.equal(detail.related[0].records[0].assignee, 'Ravi Rider')
    assert.equal(detail.can_move, true)

    // ---- Moving a customer: only within what the person covers.
    assert.equal((await call('PUT', `/customers/mw__customer/${kiran}/place`, { place: 'HB-H' }, tok['Jaya Hub'])).status, 403, 'not to a hub they do not cover')
    assert.equal((await call('PUT', `/customers/mw__customer/${kiran}/place`, { place: 'NOPE' })).status, 422)
    const moved = await call('PUT', `/customers/mw__customer/${kiran}/place`, { place: 'HB-H' })
    assert.equal(moved.status, 200, JSON.stringify(moved.body))
    assert.equal(moved.body.place.name, 'Hebbal hub')
    assert.deepEqual((await call('GET', '/customers/mw__customer', null, tok['Hari Hub'])).body.customers.map((c) => c.name).sort(), ['Hebbal Traders', 'Kiran Stores'], 'the new hub sees it')
    assert.equal((await call('GET', '/customers/mw__customer', null, tok['Jaya Hub'])).body.total, 0, 'the old hub no longer does')
    const audit = (await call('GET', '/metadata/audit?action=record.moved')).body
    assert.ok(JSON.stringify(audit).includes('record.moved'), 'the move is in the audit log')

    // ---- A field officer sees the customers they look after.
    const mine = (await call('GET', '/customers/mw__customer', null, tok['Ravi Rider'])).body
    assert.deepEqual(mine.customers.map((c) => c.id), [kiran])
    assert.equal((await call('PUT', `/customers/mw__customer/${kiran}/place`, { place: 'HB-J' }, tok['Ravi Rider'])).status, 403)
  } finally {
    server.close()
  }
})
