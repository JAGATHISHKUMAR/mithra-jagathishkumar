// People on the move: work day tracking, distance, claims, incentives and who may see what. In-memory SQLite.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const P = await import('../shared/people.ts')
const reg = await import('../server/platform/registry.ts')
const data = await import('../server/platform/data.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { platformDb, actorStore } = await import('../server/platform/db.ts')
const { insertUser, sessionFor } = await import('../server/platform/auth.ts')

const names = { objects: { mw__field_task: 'Task' }, fields: { 'mw__field_task.mw__amount': 'Amount' } }

test('Distance counts real travel only: no jitter, no jumps, no inaccurate fixes', () => {
  // About 111 m per 0.001° of latitude.
  assert.ok(Math.abs(P.haversineM({ lat: 12.97, lng: 77.59 }, { lat: 12.971, lng: 77.59 }) - 111.2) < 0.5)
  const a = { t: 0, lat: 12.97, lng: 77.59, accuracy: 10 }
  assert.deepEqual(P.stepFrom(a, { t: 30_000, lat: 12.97005, lng: 77.59, accuracy: 10 }), { counts: false, metres: 0 }, 'a 5 m wander is jitter')
  assert.equal(P.stepFrom(a, { t: 30_000, lat: 12.972, lng: 77.59, accuracy: 200 }).counts, false, 'too inaccurate')
  assert.equal(P.stepFrom(a, { t: 1_000, lat: 12.98, lng: 77.59, accuracy: 10 }).counts, false, '1.1 km in a second is a jump')
  assert.equal(P.stepFrom(a, { t: 30_000, lat: 12.972, lng: 77.59, accuracy: 10 }).counts, true)
  // A ride north 10 × 222 m, with a jitter and a jump mixed in, out of order.
  const ride = Array.from({ length: 11 }, (_, k) => ({ t: k * 60_000, lat: 12.97 + k * 0.002, lng: 77.59, accuracy: 8 }))
  const noisy = [...ride, { t: 30_000, lat: 12.97001, lng: 77.59001, accuracy: 8 }, { t: 90_000, lat: 13.5, lng: 77.59, accuracy: 8 }].reverse()
  const { kept, metres } = P.cleanTrack(noisy)
  assert.equal(kept.length, 11)
  assert.ok(Math.abs(metres - 2224) < 10, String(metres))
})

test('Polyline6 round-trips, and snap batches share their boundary points', () => {
  const pts = [{ lat: 12.971599, lng: 77.594566 }, { lat: 12.9721, lng: 77.5951 }, { lat: -1.5, lng: 100.25 }]
  const back = P.decodePolyline6(P.encodePolyline6(pts))
  back.forEach((p, k) => { assert.ok(Math.abs(p.lat - pts[k].lat) < 1e-6 && Math.abs(p.lng - pts[k].lng) < 1e-6) })
  assert.deepEqual(P.snapBatches([1, 2, 3, 4, 5, 6, 7], 3), [[1, 2, 3], [3, 4, 5], [5, 6, 7]])
  assert.deepEqual(P.snapBatches([1], 3), [])
  assert.equal(P.snapBatches(Array.from({ length: 250 }, (_, k) => k)).flat().length, 252)
})

test('Pay policy: travel by the km, limits and receipts', () => {
  const p = P.DEFAULT_POLICY
  assert.equal(P.travelAmount(12.4, 'two_wheeler', p), 43.4)
  assert.equal(P.travelAmount(12.4, 'public_transport', p), null, 'paid on tickets')
  assert.deepEqual(P.claimProblems({ kind: 'food', amount: 150, receipt: null }, p), [])
  assert.match(P.claimProblems({ kind: 'food', amount: 450, receipt: 'FIL-X' }, p)[0], /at most ₹300/)
  assert.match(P.claimProblems({ kind: 'other', amount: 250, receipt: null }, p)[0], /receipt/)
  assert.deepEqual(P.claimProblems({ kind: 'travel', amount: 250, receipt: null, km: 70 }, p), [], 'tracked travel needs no receipt')
  assert.ok(P.PayPolicy.safeParse(p).success)
})

test('Incentives: per item, share of a number, and target bonuses, in words', () => {
  const done = [1, 2, 3].map((k) => ({ object: 'mw__field_task', id: `t${k}`, title: `T${k}`, values: { mw__amount: k * 1000 }, done_on: '2026-12-10' }))
  const rules = [
    { kind: 'per_item', object: 'mw__field_task', amount: 50 },
    { kind: 'share_of_field', object: 'mw__field_task', field: 'mw__amount', percent: 1 },
    { kind: 'target', object: null, count: 3, bonus: 500 },
    { kind: 'target', object: 'mw__field_task', count: 10, bonus: 2000 },
  ]
  const r = P.computeIncentive(rules, done, names)
  assert.deepEqual(r.lines.map((l) => l.amount), [150, 60, 500, 0])
  assert.equal(r.total, 710)
  assert.equal(r.lines[0].label, '₹50 for each finished Task')
  assert.equal(r.lines[1].label, '1% of Amount on each finished Task')
  assert.deepEqual(r.lines[3].progress, { done: 3, of: 10 })
})

test('Work day over HTTP: start, positions, live view, end, claims approved and paid, incentives', async () => {
  // An organisation with the BFSI module and its sample team.
  const t = TEMPLATES.find((x) => x.id === 'bfsi-field-collection')
  const id = reg.openChangeset('Install', 'api')
  for (const c of t.components) reg.stageComponent(id, c)
  const plan = reg.computePlan(id)
  reg.applyChangeset(id, plan.plan_hash, plan.warnings.map((w) => w.id))
  const ids = new Map()
  for (const g of t.sample)
    for (const { $id, ...rest } of g.records) ids.set($id, data.createRecord(g.object, Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v && typeof v === 'object' && '$ref' in v ? ids.get(v.$ref) : v]))).id)
  const officer = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
  const mk = (username, role, person = null) => sessionFor(insertUser({ tenant: 'tnt_demo', username, name: username.toUpperCase(), role, password: 'long enough pass', person })).token
  const fo = mk('fo1', 'field_officer', officer.id)
  const bm = mk('bm1', 'branch_manager')
  const hr = mk('hr1', 'hr')
  const ho = mk('ho1', 'head_office')

  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/api/v1/people`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms))
  try {
    assert.equal((await call('GET', '/me/today', null, fo)).body.day, null)
    // The policy asks for a location to start.
    assert.equal((await call('POST', '/day/start', { source: 'browser' }, fo)).body.code, 'LOCATION_REQUIRED')
    const start = await call('POST', '/day/start', { source: 'phone', position: { lat: 12.97, lng: 77.59, accuracy: 9 } }, fo)
    assert.equal(start.status, 201)
    const day = start.body.day
    assert.equal(day.on_duty, true)
    assert.equal((await call('POST', '/day/start', { source: 'phone', position: { lat: 12.97, lng: 77.59, accuracy: 9 } }, fo)).body.day.id, day.id, 'starting again is the same day')

    // The phone sends a ride north in two batches (a late one first): about 2.2 km.
    const t0 = Date.parse(day.started_at)
    // Fixes are taken from 5 minutes before the start (the phone's first fix) up to now, never from the future.
    const inside = Array.from({ length: 10 }, (_, k) => ({ t: t0 - 280_000 + k * 20_000, lat: 12.97 - (10 - k) * 0.002, lng: 77.59, accuracy: 8, speed: 4 }))
    let r = await call('POST', '/day/points', { day_id: day.id, points: inside.slice(0, 5), battery: 0.8 }, fo)
    assert.equal(r.body.accepted, 5)
    r = await call('POST', '/day/points', { day_id: day.id, points: [...inside.slice(5), inside[2]] }, fo)
    assert.equal(r.body.accepted, 5, 'a fix sent twice is taken once')
    // A ~222 m step every 20 s is about 40 km/h: allowed. The live distance is close to 2.2 km.
    assert.ok(Math.abs(r.body.day.gps_km - 2.2) < 0.1, String(r.body.day.gps_km))
    // Someone else cannot add positions to this day.
    assert.equal((await call('POST', '/day/points', { day_id: day.id, points: inside.slice(0, 1) }, bm)).status, 404)

    // Managers see who is on duty and where; a field officer cannot.
    assert.equal((await call('GET', '/live', null, fo)).status, 403)
    const live = (await call('GET', '/live', null, ho)).body
    const me = live.people.find((p) => p.user.name === 'FO1')
    assert.equal(me.status, 'on_duty')
    assert.equal(me.day.last.battery, 0.8)
    assert.ok(live.people.some((p) => p.user.name === 'HR1' && p.status === 'not_started'))

    // End the day: the road distance cannot be worked out here (no Mappls key), so the GPS distance is used and said.
    const end = await call('POST', '/day/end', { vehicle: 'two_wheeler', position: { lat: 12.99, lng: 77.59, accuracy: 7 } }, fo)
    assert.equal(end.body.day.on_duty, false)
    assert.equal((await call('POST', '/day/points', { day_id: day.id, points: inside.slice(0, 1) }, fo)).body.code, 'DAY_ENDED', 'no positions after the day ends')
    let claims
    for (let k = 0; k < 20 && !(claims ?? []).length; k++) {
      await wait(25)
      claims = (await call('GET', '/claims', null, fo)).body.claims
    }
    const travel = claims.find((c) => c.kind === 'travel')
    assert.equal(travel.status, 'draft')
    assert.equal(travel.distance_basis, 'gps')
    assert.ok(travel.flags.includes('gps_distance'))
    assert.equal(travel.amount, Math.round(travel.km * 3.5 * 100) / 100)
    assert.ok(!claims.some((c) => c.kind === 'daily_allowance'), 'less than 6 hours on duty')
    const dayView = (await call('GET', `/days/${day.id}`, null, bm)).body
    assert.equal(dayView.day.road_status, 'unavailable')
    assert.ok(dayView.trail.length >= 10)
    assert.equal((await call('GET', `/days/${day.id}`, null, hr)).status, 200)

    // A food claim over the limit cannot be sent; within it, it can.
    const food = (await call('POST', '/claims', { date: day.date, kind: 'food', amount: 450, note: 'Lunch with group' }, fo)).body.claim
    assert.match(food.problems[0], /at most/)
    assert.equal((await call('POST', '/claims/submit', { ids: [food.id] }, fo)).body.code, 'CLAIM_INCOMPLETE')
    assert.equal((await call('PATCH', `/claims/${food.id}`, { amount: 150 }, fo)).body.claim.problems.length, 0)
    assert.equal((await call('POST', '/claims', { date: '2999-01-01', kind: 'food', amount: 10 }, fo)).status, 422)
    assert.equal((await call('POST', '/claims/submit', { ids: [travel.id, food.id] }, fo)).body.submitted, 2)
    assert.equal((await call('PATCH', `/claims/${food.id}`, { amount: 100 }, fo)).body.code, 'CLAIM_LOCKED')
    // The day cannot be reopened once its travel claim is sent.
    assert.equal((await call('POST', '/day/resume', null, fo)).body.code, 'CLAIM_SENT')

    // The manager sees sent claims (not drafts), approves one and rejects one with a reason.
    const team = (await call('GET', '/claims?scope=team&status=submitted', null, bm)).body.claims
    assert.equal(team.length, 2)
    assert.equal((await call('GET', '/claims?scope=team', null, fo)).status, 403)
    assert.equal((await call('POST', '/claims/decide', { ids: [food.id], decision: 'reject' }, bm)).status, 422, 'a rejection needs a reason')
    assert.equal((await call('POST', '/claims/decide', { ids: [food.id], decision: 'reject', note: 'Not a working lunch' }, bm)).body.decided, 1)
    // By default the manager's approval sends it to finance, who approve it too before it is paid.
    const sent = (await call('POST', '/claims/decide', { ids: [travel.id], decision: 'approve' }, bm)).body
    assert.equal(sent.decided, 1)
    assert.equal(sent.sent_to_finance, 1)
    assert.equal((await call('POST', '/claims/pay', { ids: [travel.id], payment_ref: 'NEFT-0' }, hr)).body.code, 'CLAIM_NOT_APPROVED', 'finance approves before paying')
    assert.equal((await call('POST', '/claims/decide', { ids: [travel.id], decision: 'approve' }, bm)).status, 403, 'the manager does not approve twice')
    const atFinance = (await call('GET', '/claims?scope=team&status=manager_approved', null, hr)).body.claims
    assert.deepEqual(atFinance.map((c) => [c.id, c.waiting_for, c.can_decide]), [[travel.id, 'finance', true]])
    assert.equal((await call('POST', '/claims/decide', { ids: [travel.id], decision: 'approve' }, hr)).body.sent_to_finance, 0)
    // HR pays; a manager cannot.
    assert.equal((await call('POST', '/claims/pay', { ids: [travel.id], payment_ref: 'NEFT-1' }, bm)).status, 403)
    assert.equal((await call('POST', '/claims/pay', { ids: [food.id], payment_ref: 'NEFT-1' }, hr)).body.code, 'CLAIM_NOT_APPROVED')
    assert.equal((await call('POST', '/claims/pay', { ids: [travel.id], payment_ref: 'NEFT-1' }, hr)).body.paid, 1)
    const mine = (await call('GET', '/claims', null, fo)).body.claims
    assert.equal(mine.find((c) => c.id === travel.id).paid.ref, 'NEFT-1')
    assert.equal(mine.find((c) => c.id === food.id).decided.note, 'Not a working lunch')
    // Nobody approves their own claim.
    const own = (await call('POST', '/claims', { date: day.date, kind: 'phone', amount: 100 }, bm)).body.claim
    await call('POST', '/claims/submit', { ids: [own.id] }, bm)
    assert.equal((await call('POST', '/claims/decide', { ids: [own.id], decision: 'approve' }, bm)).status, 403)

    // Incentives: HR sets a rule; the officer sees an estimate; HR approves and pays it.
    const pol = (await call('GET', '/policy', null, fo)).body
    assert.equal(pol.can_edit, false)
    assert.ok(pol.work.some((w) => w.object === 'mw__field_task'))
    const rules = [{ kind: 'per_item', object: 'mw__field_task', amount: 50 }, { kind: 'target', object: null, count: 1, bonus: 100 }]
    assert.equal((await call('PUT', '/policy', { policy: { ...pol.policy, incentives: { rules } } }, fo)).status, 403)
    assert.equal((await call('PUT', '/policy', { policy: { ...pol.policy, incentives: { rules: [{ kind: 'per_item', object: 'mw__nope', amount: 1 }] } } }, hr)).status, 422)
    assert.equal((await call('PUT', '/policy', { policy: { ...pol.policy, incentives: { rules } } }, hr)).status, 200)
    // Finish one of FO-01's tasks so there is something to earn.
    const tasks = data.listRecords('mw__field_task', { where: `mw__officer:${officer.id}` }).records
    const wf = reg.latestSnapshot().snap.workflows.mw__field_task
    const closed = wf?.states.find((s) => s.category === 'closed')
    if (wf && closed && !tasks.some((x) => x.data[wf.state_field] === closed.value)) platformDb().prepare('UPDATE rec SET data = json_set(data, ?, ?) WHERE id = ?').run(`$.${wf.state_field}`, closed.value, tasks[0].id)
    const est = (await call('GET', '/incentives', null, fo)).body.statements[0]
    assert.equal(est.status, 'estimate')
    assert.ok(est.work_count >= 1)
    assert.equal(est.total, est.lines[0].count * 50 + 100)
    const teamInc = (await call('GET', '/incentives?scope=team', null, hr)).body
    assert.ok(teamInc.statements.length >= 1 && teamInc.statements.every((s) => s.linked))
    const month = teamInc.month
    const foId = est.user.id
    assert.equal((await call('POST', '/incentives/approve', { month, users: [foId] }, bm)).status, 403)
    assert.equal((await call('POST', '/incentives/approve', { month, users: [foId] }, hr)).body.approved, 1)
    assert.equal((await call('GET', '/incentives', null, fo)).body.statements[0].status, 'approved')
    assert.equal((await call('POST', '/incentives/pay', { month, users: [foId], payment_ref: 'PAY-12' }, hr)).body.paid, 1)
    assert.equal((await call('GET', '/incentives', null, fo)).body.statements[0].paid.ref, 'PAY-12')

    // A day left open from yesterday is ended at its last position.
    const yesterday = new Date(Date.now() + 5.5 * 3_600_000 - 86_400_000).toISOString().slice(0, 10)
    const hrUser = platformDb().prepare("SELECT user_id FROM app_user WHERE username = 'hr1'").get().user_id
    platformDb().prepare("INSERT INTO work_day (day_id, tenant_id, user_id, work_date, started_at, source, last_t, last_lat, last_lng) VALUES ('day_old', 'tnt_demo', ?, ?, ?, 'browser', ?, 12.9, 77.5)").run(hrUser, yesterday, `${yesterday}T03:30:00.000Z`, Date.parse(`${yesterday}T12:00:00.000Z`))
    await call('GET', '/me/today', null, hr)
    const old = platformDb().prepare("SELECT ended_at, ended_how FROM work_day WHERE day_id = 'day_old'").get()
    assert.equal(old.ended_how, 'auto')
    assert.equal(old.ended_at, `${yesterday}T12:00:00.000Z`)

    // The dashboard: the officer's month and, for managers, the team's.
    const sum = (await call('GET', '/summary', null, bm)).body
    assert.equal(sum.team.started_today, 1)
    assert.equal(sum.team.on_duty_now, 0)
    // Waiting for their decision: the only sent claim is their own, which someone else decides.
    assert.equal(sum.team.claims_waiting.count, 0)
    assert.equal((await call('GET', '/summary', null, ho)).body.team.claims_waiting.count, 1)
    assert.equal((await call('GET', '/summary', null, fo)).body.team, undefined)
    assert.equal((await call('GET', '/summary', null, fo)).body.me.days_worked, 1)
  } finally {
    server.close()
  }
})

test('Roles: HR and head office are manager roles with full licences; their portal is the manager one', async () => {
  const { LICENCE_OF_ROLE } = await import('../shared/billing.ts')
  const { homePortalOf, portalAllows } = await import('../shared/portals.ts')
  assert.equal(LICENCE_OF_ROLE.hr, 'full')
  assert.equal(LICENCE_OF_ROLE.head_office, 'full')
  assert.equal(homePortalOf('hr'), 'manager')
  assert.equal(homePortalOf('head_office'), 'manager')
  assert.equal(homePortalOf('field_officer'), 'field')
  assert.ok(portalAllows('manager', 'hr') && portalAllows('field', 'hr'))
  assert.ok(!portalAllows('admin', 'hr') && !portalAllows('admin', 'head_office'))
  // Record access is unchanged: only field officers are limited to their own records.
  const hr = { id: 'usr_hr_x', name: 'HR', role: 'hr', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  assert.ok(actorStore.run(hr, () => data.listRecords('mw__field_task', {}).total) > 5)
})
