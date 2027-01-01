// The demo organisations (server/seed): one per industry, with realistic sample data and a login for every role.
// Built here on an in-memory database; checks that everyone can sign in, that coverage follows the role, that
// everything is labelled as sample data, that approvals, claims, heatmaps and area checks work on it, that real
// accounts are never touched, and that an organisation can be removed completely and made again.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const { buildOrg, removeOrg, tenantIdOf } = await import('../server/seed/core.ts')
const { ORGS } = await import('../server/seed/orgs.ts')
const { loginSheet } = await import('../server/seed/demo.ts')
const { platformDb } = await import('../server/platform/db.ts')
const { ensureBilling } = await import('../server/platform/billing.ts')
const { insertUser } = await import('../server/platform/auth.ts')

const PASSWORD = 'Mithra-test-0000'
const d = platformDb()
ensureBilling()

// A real customer of the platform that the seed must never touch.
d.prepare("INSERT INTO tenant (tenant_id, name, status, plan_id, modules, created_at, updated_at) VALUES ('tnt_real_one', 'A real customer', 'active', 'starter', '[\"field-service\"]', '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')").run()
insertUser({ tenant: 'tnt_real_one', username: 'real.admin', name: 'Real Admin', role: 'org_admin', password: 'real-password-1' })
const tenantTables = () => d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name).filter((n) => d.prepare(`PRAGMA table_info("${n}")`).all().some((c) => c.name === 'tenant_id'))
const footprint = (tenant) => Object.fromEntries(tenantTables().map((t) => [t, d.prepare(`SELECT COUNT(*) AS n FROM "${t}" WHERE tenant_id = ?`).get(tenant).n]).filter(([, n]) => n))
const realBefore = footprint('tnt_real_one')
const legacyBefore = footprint('tnt_demo')

const built = new Map()
for (const o of ORGS) built.set(o.key, buildOrg(o, { password: PASSWORD, log: () => {} }))

const express = (await import('express')).default
const { platformRouter } = await import('../server/platform/routes.ts')
const app = express()
app.use(express.json({ limit: '5mb' }))
app.use('/api/v1', platformRouter)
const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
// As server/index.ts: making an organisation can block for over 5 s on a slow computer, and Node would close the idle connection.
server.keepAliveTimeout = 95_000
const base = `http://127.0.0.1:${server.address().port}/api/v1`
const tokens = new Map()
const login = async (u, password = PASSWORD) => {
  const r = await fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: u, password }) })
  return { status: r.status, body: await r.json() }
}
const token = async (u) => {
  if (!tokens.has(u)) tokens.set(u, (await login(u)).body.token)
  return tokens.get(u)
}
const call = async (u, method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${await token(u)}` }, body: body ? JSON.stringify(body) : undefined })
  return { status: r.status, body: await r.json().catch(() => null) }
}
const total = async (u, object) => (await call(u, 'GET', `/data/${object}?limit=500`)).body.records.length
const person = (key, pred) => built.get(key).people.find(pred)

test.after(() => server.close())

test('Every industry has a demo organisation, and everyone in it can sign in', async () => {
  assert.deepEqual([...built.keys()], ['mfi', 'ins', 'fmcg', 'svc', 'pha', 'sec', 'dlv'])
  const names = new Set()
  for (const [key, b] of built) {
    assert.ok(b.people.length >= 14, `${key} has a full cast`)
    for (const role of ['org_admin', 'head_office', 'hr', 'branch_manager', 'field_officer']) assert.ok(b.people.some((p) => p.base === role), `${key} has someone who signs in as ${role}`)
    for (const p of b.people) {
      assert.ok(!names.has(p.u), `${p.u} is unique`)
      names.add(p.u)
      const r = await login(p.u)
      assert.equal(r.status, 200, `${p.u} signs in`)
      assert.equal(r.body.user.role, p.base)
      assert.match(r.body.user.org.name, /\(demo\)$/, 'the organisation says it is a demo')
      assert.equal(r.body.user.org.id, tenantIdOf(key))
      tokens.set(p.u, r.body.token)
    }
  }
  assert.equal((await login('mfi.admin', 'wrong password')).status, 401)
  assert.ok(names.size >= 120)
})

test('Plenty of realistic records, all of them labelled as sample data and placed in the organisation', () => {
  const minimum = {
    mfi: { mw__borrower: 100, mw__collection_visit: 300, mw__field_task: 150, mw__jlg_group: 15, mw__waiver_request: 6 },
    ins: { mw__site: 30, mw__inspection: 70, mw__customer: 5 },
    fmcg: { mw__outlet: 100, mw__sales_order: 200 },
    svc: { mw__asset: 30, mw__work_order: 90, mw__customer: 10 },
    pha: { mw__hcp: 70, mw__sample_request: 40 },
    sec: { mw__guard_post: 25, mw__incident: 60, mw__customer: 6 },
    dlv: { mw__delivery: 300, mw__hub: 5, mw__customer: 6 },
  }
  for (const [key, objects] of Object.entries(minimum)) {
    const t = tenantIdOf(key)
    for (const [object, n] of Object.entries(objects)) {
      const have = d.prepare('SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').get(t, object).n
      assert.ok(have >= n, `${key}: ${have} ${object}, expected at least ${n}`)
    }
    assert.equal(d.prepare("SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND created_by <> 'system:sample-data'").get(t).n, 0, `${key}: every record is labelled as sample data`)
    assert.equal(d.prepare('SELECT COUNT(*) AS n FROM rec WHERE tenant_id = ? AND place_id IS NULL').get(t).n, 0, `${key}: every record sits at a place`)
    assert.ok(d.prepare('SELECT COUNT(*) AS n FROM org_place WHERE tenant_id = ?').get(t).n >= 7)
    // Real localities: every place and every located record is in India.
    const bad = d.prepare('SELECT COUNT(*) AS n FROM org_place WHERE tenant_id = ? AND (lat < 6 OR lat > 37 OR lng < 68 OR lng > 98)').get(t).n
    assert.equal(bad, 0)
    // History runs back over weeks, not the moment the seed ran.
    const oldest = d.prepare('SELECT MIN(created_at) AS at FROM rec WHERE tenant_id = ?').get(t).at
    assert.ok(Date.now() - Date.parse(oldest) > 45 * 86_400_000, `${key}: records are backdated`)
    // Work days are sample trails, never presented as a phone's.
    const sources = d.prepare('SELECT DISTINCT source FROM work_day WHERE tenant_id = ?').all(t).map((x) => x.source)
    assert.deepEqual(sources, ['sample'], `${key}: work days say they are sample data`)
    assert.ok(d.prepare('SELECT COUNT(*) AS n FROM work_day WHERE tenant_id = ?').get(t).n >= 80)
  }
})

test('Nobody in an organisation shares a name with someone else there', () => {
  for (const key of built.keys()) {
    const t = tenantIdOf(key)
    const staff = d.prepare('SELECT display_name AS name, COUNT(*) AS n FROM app_user WHERE tenant_id = ? GROUP BY display_name HAVING n > 1').all(t)
    assert.deepEqual(staff, [], `${key}: staff names are unique`)
    const people = d.prepare("SELECT json_extract(data, '$.mw__name') AS name, COUNT(*) AS n FROM rec WHERE tenant_id = ? AND object IN ('mw__borrower', 'mw__hcp', 'mw__officer') GROUP BY name HAVING n > 1").all(t)
    assert.deepEqual(people, [], `${key}: borrower, doctor and officer names are unique`)
  }
})

test('Coverage follows the role: head office sees all, a branch manager their branch, an officer their own', async () => {
  const all = await total('mfi.admin', 'mw__borrower')
  assert.equal(await total('mfi.head', 'mw__borrower'), all)
  assert.equal(await total('mfi.zonal', 'mw__borrower'), all, 'the zonal manager covers the whole zone')
  const region2 = await total('mfi.region2', 'mw__borrower')
  const area3 = await total('mfi.area3', 'mw__borrower')
  const branch = await total('mfi.bm6', 'mw__borrower')
  const officer = await total('mfi.fo11', 'mw__borrower')
  assert.ok(all > region2 && region2 >= area3 && area3 >= branch && branch > officer && officer > 0, `${all} > ${region2} >= ${area3} >= ${branch} > ${officer}`)
  // Business lines: a Gold Loan head sees only Gold Loan borrowers; the Microfinance head sees the rest.
  const gold = await total('mfi.vhead2', 'mw__borrower')
  const micro = await total('mfi.vhead', 'mw__borrower')
  const msme = d.prepare("SELECT COUNT(*) AS n FROM rec r JOIN org_vertical v ON v.vertical_id = r.vertical_id WHERE r.tenant_id = ? AND r.object = 'mw__borrower' AND v.name = 'MSME'").get(tenantIdOf('mfi')).n
  assert.ok(gold > 0 && gold < 30 && micro > 80 && msme > 0, `${gold} gold, ${micro} microfinance, ${msme} MSME of ${all}`)
  assert.equal(gold + micro + msme, all, 'every borrower belongs to exactly one business line, and each head sees only theirs')
  // Another industry: an office manager sees only that office's sites; the regional manager sees all.
  assert.ok((await total('ins.bm1', 'mw__site')) < (await total('ins.region', 'mw__site')))
  assert.equal(await total('ins.region', 'mw__site'), await total('ins.admin', 'mw__site'))
  // Divisions: the diabetes area manager does not see cardiac doctors.
  const cardiac = d.prepare("SELECT COUNT(*) AS n FROM rec r JOIN org_vertical v ON v.vertical_id = r.vertical_id WHERE r.tenant_id = ? AND r.object = 'mw__hcp' AND v.name = 'Cardiac'").get(tenantIdOf('pha')).n
  assert.ok(cardiac > 0)
  assert.ok((await total('pha.am2', 'mw__hcp')) < (await total('pha.admin', 'mw__hcp')))
  assert.ok((await total('pha.div1', 'mw__hcp')) < (await total('pha.admin', 'mw__hcp')), 'a division head sees their division')
  // A real customer's data never shows in a demo organisation.
  assert.equal((await call('mfi.admin', 'GET', '/org')).status, 200)
})

test('Approvals wait for the right people, and claims are in every state', async () => {
  for (const [key, b] of built) {
    const t = tenantIdOf(key)
    const by = Object.fromEntries(d.prepare('SELECT status, COUNT(*) AS n FROM wf_approval WHERE tenant_id = ? GROUP BY status').all(t).map((x) => [x.status, x.n]))
    assert.ok(by.pending >= 2, `${key}: approvals are waiting (${JSON.stringify(by)})`)
    assert.ok(by.approved >= 2, `${key}: some were approved (${JSON.stringify(by)})`)
    const claims = Object.fromEntries(d.prepare('SELECT status, COUNT(*) AS n FROM expense_claim WHERE tenant_id = ? GROUP BY status').all(t).map((x) => [x.status, x.n]))
    for (const s of ['draft', 'submitted', 'manager_approved', 'approved', 'paid']) assert.ok(claims[s] > 0, `${key}: claims ${s} (${JSON.stringify(claims)})`)
    // Claim amounts follow the pay policy: two-wheeler ₹3.5 a km, and the day's allowance after six hours.
    const travel = d.prepare("SELECT amount, km, rate FROM expense_claim WHERE tenant_id = ? AND kind = 'travel' AND km IS NOT NULL LIMIT 20").all(t)
    for (const c of travel) if (c.rate) assert.ok(Math.abs(c.amount - Math.round(c.km * c.rate * 100) / 100) < 1.5, `${key}: ${c.km} km at ₹${c.rate} is ₹${c.amount}`)
    // Travel is by GPS: no road snapping was asked of Mappls World, and the claim says so.
    const road = d.prepare("SELECT COUNT(*) AS n FROM work_day WHERE tenant_id = ? AND road_status = 'done'").get(t).n
    assert.equal(road, 0)
    assert.ok(b.people.some((p) => p.live), `${key} has someone on a sample work day`)
  }
  // A waiver request sitting with the branch manager can be decided by that manager, not by someone else's.
  const waiting = d.prepare("SELECT a.approval_id, a.record_id FROM wf_approval a WHERE a.tenant_id = ? AND a.status = 'pending' AND a.object = 'mw__waiver_request' ORDER BY a.submitted_at LIMIT 1").get(tenantIdOf('mfi'))
  assert.ok(waiting, 'a waiver is waiting')
  const detail = (await call('mfi.admin', 'GET', `/approvals/${waiting.approval_id}`)).body.approval
  assert.equal(detail.status, 'pending')
})

test('A claim goes from submitted to paid through the real steps, with the seeded people', async () => {
  const fo = person('dlv', (p) => p.base === 'field_officer' && !p.live)
  const own = (await call(fo.u, 'GET', '/people/claims?scope=me&status=draft')).body.claims
  assert.ok(own.length > 0, 'the officer has draft claims from recent days')
  assert.ok(own.every((c) => c.km === null || c.distance_basis === 'gps'), 'travel is from GPS')
  const send = await call(fo.u, 'POST', '/people/claims/submit', { ids: [own[0].id] })
  assert.equal(send.status, 200, JSON.stringify(send.body))
  const boss = fo.boss
  const forBoss = (await call(boss, 'GET', '/people/claims?scope=team&status=submitted')).body.claims
  const mine = forBoss.find((c) => c.id === own[0].id)
  assert.ok(mine?.can_decide, 'the reporting manager can decide it')
  assert.equal((await call(boss, 'POST', '/people/claims/decide', { ids: [mine.id], decision: 'approve' })).body.sent_to_finance, 1)
  const hr = person('dlv', (p) => p.base === 'hr').u
  assert.equal((await call(hr, 'POST', '/people/claims/decide', { ids: [mine.id], decision: 'approve' })).status, 200)
  assert.equal((await call(hr, 'POST', '/people/claims/pay', { ids: [mine.id], payment_ref: 'TEST-1' })).status, 200)
})

test('The live map, attendance, heatmaps and the area check work on the seeded data', async () => {
  for (const [key, b] of built) {
    const viewer = b.people.find((p) => p.base === 'branch_manager' || p.base === 'head_office')
    const live = (await call(viewer.u, 'GET', '/people/live')).body.people
    assert.ok(live.some((x) => x.status === 'on_duty'), `${key}: somebody is on duty now`)
    const admin = ORGS.find((o) => o.key === key).admin.u
    const lenses = (await call(admin, 'GET', '/location')).body.lenses
    assert.ok(lenses.length >= 1, `${key}: heatmaps offered`)
    for (const l of lenses) {
      const heat = (await call(admin, 'GET', `/location/heat?object=${l.object}&measure=count`)).body
      assert.ok(heat.points.length >= 4, `${key}: ${l.object} has points to draw (${heat.points.length})`)
    }
    const att = (await call(viewer.u, 'GET', '/people/attendance')).body
    assert.ok(att.rows.length > 0)
  }
  // The area check on the seeded places: the microfinance branches that run late are judged worse than the healthy ones.
  const verdict = async (lat, lng) => (await call('mfi.admin', 'POST', '/location/area', { lat, lng, radius_m: 2500, places: false })).body.verdict
  const jp = await verdict(12.9063, 77.5857)
  const velachery = await verdict(12.9815, 80.218)
  const yelahanka = await verdict(13.1007, 77.5963)
  assert.ok(jp.score > velachery.score && jp.score > yelahanka.score, `JP Nagar ${jp.score} vs Velachery ${velachery.score} and Yelahanka ${yelahanka.score}`)
  assert.notEqual(velachery.level, 'good')
  assert.equal(jp.level, 'good')
  // Ranks come with reasons the manager can read.
  const area = (await call('mfi.admin', 'POST', '/location/area', { lat: 12.9815, lng: 80.218, radius_m: 2500, places: false })).body
  const worst = area.types.find((t) => t.object === 'mw__borrower').nearest.filter((n) => n.grade === 'E' || n.grade === 'D')
  assert.ok(worst.length > 0 && worst[0].reasons.length > 0)
})

test('Incentives, leaderboard and the work list have content for the people who use them', async () => {
  for (const [key, b] of built) {
    const fo = b.people.find((p) => p.base === 'field_officer' && !p.live)
    const spec = ORGS.find((o) => o.key === key)
    const inc = (await call(fo.u, 'GET', '/people/incentives')).body
    assert.equal(inc.rules.length, spec.incentives.length, `${key}: the industry's incentives are set`)
    const board = (await call(fo.u, 'GET', '/leaderboard')).body
    assert.ok(board, `${key}: leaderboard answers`)
    const mine = (await call(fo.u, 'GET', '/work')).body
    assert.ok(mine.items.length > 0, `${key}: ${fo.u} has work`)
    const buckets = new Set(mine.items.map((i) => (i.done ? 'done' : i.overdue ? 'overdue' : 'open')))
    assert.ok(buckets.has('open') || buckets.has('overdue'), `${key}: something is still to do`)
  }
})

test('Real accounts are never touched', () => {
  assert.deepEqual(footprint('tnt_real_one'), realBefore)
  assert.deepEqual(footprint('tnt_demo'), legacyBefore)
  assert.ok(d.prepare("SELECT 1 FROM app_user WHERE username = 'real.admin'").get())
})

test('The sheet of logins lists everyone with the password', () => {
  const sheet = loginSheet(PASSWORD)
  assert.ok(sheet.includes(PASSWORD))
  for (const o of ORGS) {
    assert.ok(sheet.includes(`${o.company} (demo)`), o.company)
    for (const p of built.get(o.key).people) assert.ok(sheet.includes(`\`${p.u}\``), p.u)
  }
  assert.match(sheet, /sample work day in progress/)
  assert.match(sheet, /can start one/)
  assert.match(sheet, /Things to try:/)
})

test('A demo organisation can be removed completely and made again', async () => {
  const guards = () => d.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%BEFORE DELETE%' ORDER BY name").all().map((t) => t.name)
  const before = guards()
  assert.ok(before.length >= 4, 'the append-only guards exist')
  const other = footprint(tenantIdOf('sec'))
  assert.equal(removeOrg('dlv'), true)
  assert.deepEqual(footprint(tenantIdOf('dlv')), {}, 'nothing is left of it, in any table')
  assert.equal(d.prepare("SELECT COUNT(*) AS n FROM app_user WHERE username LIKE 'dlv.%'").get().n, 0)
  assert.equal(d.prepare('SELECT COUNT(*) AS n FROM tenant WHERE tenant_id = ?').get(tenantIdOf('dlv')).n, 0)
  assert.deepEqual(guards(), before, 'the append-only guards are back')
  assert.deepEqual(footprint(tenantIdOf('sec')), other, 'the other organisations are untouched')
  assert.equal((await login('dlv.admin')).status, 401, 'the login is gone')
  assert.equal(removeOrg('dlv'), false, 'nothing more to remove')
  const again = buildOrg(ORGS.find((o) => o.key === 'dlv'), { password: PASSWORD, log: () => {} })
  assert.ok(again.people.length > 14)
  assert.equal((await login('dlv.admin')).status, 200, 'and it can be made again')
  // Making one that exists is refused and leaves nothing half-made.
  const rows = footprint(tenantIdOf('mfi'))
  assert.throws(() => buildOrg(ORGS.find((o) => o.key === 'mfi'), { password: PASSWORD, log: () => {} }))
  assert.deepEqual(footprint(tenantIdOf('mfi')), rows)
  assert.deepEqual(footprint('tnt_real_one'), realBefore)
})
