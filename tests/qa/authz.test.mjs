// QA 3: who can reach whose data. Cross-tenant (a "twin" organisation with the SAME record types, so names collide on
// purpose), cross-role inside one organisation, and the life of a session.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, findings, login, operator, pool, routeTable, startServer } from './harness.mjs'

let s, c, routes, opTok
const A = {} // the microfinance organisation (seeded)
let twin // an admin of another organisation with the same record types
let twinTenantId
const ids = new Map() // id → where it was found
const ID_RE = /^(?:[A-Z]{2,5}-[0-9A-Z]{26}|[a-z]{2,8}_[0-9a-z]{20,30})$/

function harvest(v, from) {
  if (typeof v === 'string') {
    if (ID_RE.test(v) && !ids.has(v)) ids.set(v, from)
  } else if (Array.isArray(v)) v.forEach((x) => harvest(x, from))
  else if (v && typeof v === 'object') for (const x of Object.values(v)) harvest(x, from)
}

before(async () => {
  // A small address limit, so the flood below is short (the default is 200 a quarter-hour).
  s = await startServer({ env: { LOGIN_ADDRESS_FAILURES: '50' } })
  c = client(s.api)
  routes = routeTable()
  A.admin = (await login(c, 'mfi.admin')).token
  A.manager = (await login(c, 'mfi.bm1')).token
  A.manager2 = (await login(c, 'mfi.bm4')).token
  A.hr = (await login(c, 'mfi.hr')).token
  A.officer = (await login(c, 'mfi.fo1')).token
  A.officer2 = (await login(c, 'mfi.fo7')).token
  opTok = await operator(c)
  const made = await c.post('/operator/tenants', { name: 'Twin Microfinance', plan_id: 'starter', modules: ['bfsi-field-collection'], status: 'active', setup_industry: true, admin: { name: 'Twin Admin', username: 'twin.admin', password: 'Twin-Admin-Pass1' }, reason: 'QA twin organisation' }, { token: opTok })
  assert.equal(made.status, 201, made.text.slice(0, 200))
  twinTenantId = made.json.account?.tenant?.id
  twin = (await login(c, 'twin.admin', 'Twin-Admin-Pass1')).token
  for (const p of ['/data/mw__borrower?limit=500', '/data/mw__collection_visit?limit=500', '/data/mw__field_task?limit=500', '/data/mw__officer?limit=500', '/data/mw__jlg_group?limit=500', '/data/mw__waiver_request?limit=500', '/auth/users', '/org', '/org/people', '/people/claims?limit=200', '/approvals?box=all', '/meetings', '/library', '/people/days', '/metadata/audit?limit=300', '/notifications/deliveries', '/people/incentives'])
    harvest((await c.get(p, { token: A.admin })).json, p)
})
after(() => s.stop())

test('the fixture gives us a real spread of ids to attack with', () => {
  assert.ok(ids.size > 150, `only ${ids.size} ids harvested`)
})

const PARAM = { object: 'mw__borrower', kind: 'places', step: 'team', name: 'x', field: 'mw__name', userId: null }
const withId = (path, id) => path.replace(/:(\w+)/g, (_m, n) => PARAM[n] ?? id).replace('/api/v1', '')

test('1. cross-tenant: no id of one organisation opens, changes or deletes anything in another (same record types)', { timeout: 600_000 }, async () => {
  const f = findings()
  const sample = [...ids.keys()]
  // Keep it to a few hundred ids, spread across every kind.
  const pick = sample.filter((_, i) => i % Math.max(1, Math.floor(sample.length / 220)) === 0)
  // Routes whose :param is a kind or a key (not an id of anything) answer with the caller's own data whatever it is.
  const IGNORES_ID = /^\/api\/v1\/(org\/uploads\/:kind(\/template)?|notifications\/stats\/:key)$/
  // Only routes with a parameter that names a thing (an id): a route keyed by the record type alone (GET /data/:object)
  // rightly answers 200 with the caller's own, empty, list.
  const NAMING = new Set(Object.keys(PARAM))
  const hasIdParam = (path) => [...path.matchAll(/:(\w+)/g)].some((m) => !NAMING.has(m[1]) || m[1] === 'userId')
  const targets = routes.filter((r) => hasIdParam(r.path) && !IGNORES_ID.test(r.path) && !/^\/api\/v1\/(operator|finance|public|optout|auth\/(login|signup)|connect|meetings\/ics)/.test(r.path) && !/^\/api\/v1\/files$/.test(r.path))
  let sent = 0
  await pool(targets, 8, async (r) => {
    for (const id of pick) {
      const res = await c.call(r.method, withId(r.path, id), { token: twin, body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} })
      sent++
      // A 4xx is right. A 2xx means a request keyed by another organisation's id worked.
      if (res.status >= 200 && res.status < 300) f.add(`${r.method} ${r.path} answered ${res.status} for another organisation's id`, `${id} (${ids.get(id)}) → ${res.text.slice(0, 100)}`)
      if (res.status >= 500 && (!res.json?.code || res.json.code === 'server_error')) f.add(`${r.method} ${r.path} → ${res.status}`, `${id}: ${res.text.slice(0, 100)}`)
    }
  })
  console.log(`  cross-tenant: ${sent} requests, ${targets.length} routes, ${pick.length} foreign ids`)
  assert.equal(f.size, 0, `\n${f.report()}`)
})

test('2. cross-tenant lists never include another organisation’s rows, and a lookup cannot point at another organisation’s record', async () => {
  const twinBorrowers = await c.get('/data/mw__borrower?limit=500', { token: twin })
  assert.equal(twinBorrowers.status, 200)
  assert.equal(twinBorrowers.json.total, 0, 'a brand-new organisation starts with no borrowers')
  const a = await c.get('/data/mw__borrower?limit=1', { token: A.admin })
  const foreign = a.json.records[0].id
  // A visit in the twin that points at the other organisation's borrower must be refused like any unknown id.
  const bad = await c.post('/data/mw__collection_visit', { mw__title: 'cross', mw__borrower: foreign, mw__visit_date: '2026-12-22', mw__outcome: 'Promise to pay' }, { token: twin })
  assert.ok(bad.status >= 400 && bad.status < 500, `cross-tenant lookup was accepted: ${bad.status} ${bad.text.slice(0, 160)}`)
  assert.ok(!bad.text.includes(a.json.records[0].data.mw__name), 'the refusal must not reveal the other organisation’s data')
  const search = await c.get(`/data/mw__borrower?q=${encodeURIComponent(String(a.json.records[0].data.mw__name).split(' ')[0])}`, { token: twin })
  assert.equal(search.json.total, 0)
  const counts = await c.get('/records/counts', { token: twin })
  assert.equal(Object.values(counts.json.records_by_object).reduce((x, y) => x + y, 0), 0)
})

test('3. users of another organisation cannot be seen, changed, signed out or given a password', async () => {
  const users = (await c.get('/auth/users', { token: A.admin })).json
  const list = users.users ?? users
  assert.ok(list.length > 10)
  const victim = list.find((u) => u.username === 'mfi.fo2')
  for (const [m, p, b] of [
    ['PATCH', `/auth/users/${victim.id}`, { active: false }],
    ['POST', `/auth/users/${victim.id}/password`, { password: 'Hacked-Pass-99' }],
    ['POST', `/auth/users/${victim.id}/sign-out`, {}],
  ]) {
    const r = await c.call(m, p, { token: twin, body: b })
    assert.ok(r.status === 404 || r.status === 403, `${m} ${p} → ${r.status} ${r.text.slice(0, 100)}`)
  }
  assert.equal((await login(c, 'mfi.fo2')).user.username, 'mfi.fo2', 'the victim still signs in with the old password')
  const twinUsers = (await c.get('/auth/users', { token: twin })).json
  assert.ok(!JSON.stringify(twinUsers).includes('mfi.'), 'the twin sees none of the other organisation’s people')
  // A new user in the twin may not reuse a username from another organisation (they are unique everywhere).
  const dup = await c.post('/auth/users', { username: 'mfi.admin', name: 'Impostor', password: 'Impostor-Pass1', role: 'hr' }, { token: twin })
  assert.ok(dup.status === 409 || dup.status === 422, `duplicate username across organisations → ${dup.status}`)
})

test('4. an officer sees only their own work; a manager only their own branch', async () => {
  const mine = (await c.get('/data/mw__field_task?limit=500', { token: A.officer })).json
  const theirs = (await c.get('/data/mw__field_task?limit=500', { token: A.officer2 })).json
  const all = (await c.get('/data/mw__field_task?limit=500', { token: A.admin })).json
  assert.ok(all.total > mine.total && mine.total > 0, `admin ${all.total}, officer ${mine.total}`)
  const mineIds = new Set(mine.records.map((r) => r.id))
  const f = findings()
  for (const r of theirs.records) {
    if (mineIds.has(r.id)) continue
    const g = await c.get(`/data/mw__field_task/${r.id}`, { token: A.officer })
    if (g.status === 200) f.add('an officer opened another officer’s task', r.id)
    const p = await c.patch(`/data/mw__field_task/${r.id}`, { mw__title: 'hijack' }, { token: A.officer })
    if (p.status >= 200 && p.status < 300) f.add('an officer changed another officer’s task', r.id)
    const d = await c.del(`/data/mw__field_task/${r.id}`, { token: A.officer })
    if (d.status >= 200 && d.status < 300) f.add('an officer deleted another officer’s task', r.id)
    const h = await c.get(`/data/mw__field_task/${r.id}/history`, { token: A.officer })
    if (h.status === 200) f.add('an officer read the history of another officer’s task', r.id)
  }
  // Two managers of different branches.
  const m1 = (await c.get('/data/mw__borrower?limit=500', { token: A.manager })).json
  const m2 = (await c.get('/data/mw__borrower?limit=500', { token: A.manager2 })).json
  const one = new Set(m1.records.map((r) => r.id))
  assert.ok(m1.total > 0 && m2.total > 0 && m1.total < all.total, `branch views ${m1.total} / ${m2.total}`)
  for (const r of m2.records.slice(0, 40)) {
    if (one.has(r.id)) continue
    const g = await c.get(`/data/mw__borrower/${r.id}`, { token: A.manager })
    if (g.status === 200) f.add('a branch manager opened another branch’s borrower', r.id)
    const p = await c.patch(`/data/mw__borrower/${r.id}`, { mw__name: 'hijack' }, { token: A.manager })
    if (p.status >= 200 && p.status < 300) f.add('a branch manager changed another branch’s borrower', r.id)
    const o = await c.get(`/customers/mw__borrower/${r.id}`, { token: A.manager })
    if (o.status === 200) f.add('a branch manager opened another branch’s customer page', r.id)
  }
  assert.equal(f.size, 0, `\n${f.report()}`)
})

test('5. a record cannot be created in somebody else’s name or with system fields forged', async () => {
  const forged = { mw__name: 'Forged Fatima', mw__phone: '5550100999', mw__home: { lat: 12.93, lng: 77.59 }, id: 'BRW-FORGED', created_by: 'usr_someone_else', created_at: '1999-01-01T00:00:00Z', updated_by: 'usr_x', system_version: 99, tenant_id: 'tnt_demo', deleted_at: '2020-01-01' }
  const r = await c.post('/data/mw__borrower', forged, { token: A.manager })
  if (r.status === 201) {
    assert.notEqual(r.json.record.id, 'BRW-FORGED')
    assert.notEqual(r.json.record.created_by, 'usr_someone_else', 'created_by must be the real user')
    assert.ok(String(r.json.record.created_at) > '2020', 'created_at must be set by the server')
    assert.equal(r.json.record.deleted_at ?? null, null)
    assert.equal(r.json.record.system_version, 1)
    assert.equal(r.json.record.tenant_id, 'tnt_demo_mfi', 'the record belongs to the caller’s own organisation')
    assert.ok(!('tenant_id' in r.json.record.data) && !('created_by' in r.json.record.data), 'forged system fields are not kept as data either')
  } else {
    // Refusing the forged fields outright is as good as ignoring them: either way nothing forged is stored.
    assert.ok(r.status === 422 || r.status === 400, `${r.status} ${r.text.slice(0, 120)}`)
    const found = await c.get(`/data/mw__borrower?where=${encodeURIComponent('mw__name:Forged Fatima')}`, { token: A.admin })
    assert.equal(found.json.total, 0, 'a refused record must not exist')
  }
})

test('6. sessions end when they should: sign-out, switch-off, role change, password reset, suspended organisation', async () => {
  const mk = async (username, role) => {
    const r = await c.post('/auth/users', { username, name: `QA ${username}`, password: 'First-Pass-123', role }, { token: A.admin })
    assert.equal(r.status, 201, r.text.slice(0, 160))
    return r.json.user?.id ?? r.json.id
  }
  const uid = await mk('qa.hr1', 'hr')
  // sign-out
  const t1 = (await login(c, 'qa.hr1', 'First-Pass-123')).token
  assert.equal((await c.get('/auth/me', { token: t1 })).status, 200)
  const out = await c.post('/auth/logout', {}, { token: t1 })
  assert.ok(out.status === 200 || out.status === 204, `logout answered ${out.status}`)
  assert.equal((await c.get('/auth/me', { token: t1 })).status, 401, 'a signed-out token must stop working')
  // switch-off
  const t2 = (await login(c, 'qa.hr1', 'First-Pass-123')).token
  const off = await c.patch(`/auth/users/${uid}`, { active: false }, { token: A.admin })
  assert.equal(off.status, 200, `switch off: ${off.status} ${off.text.slice(0, 120)}`)
  assert.equal((await c.get('/auth/me', { token: t2 })).status, 401, 'a switched-off person’s token must stop working at once')
  assert.equal((await c.post('/auth/login', { username: 'qa.hr1', password: 'First-Pass-123' })).status, 403, 'and they cannot sign in again')
  const on = await c.patch(`/auth/users/${uid}`, { active: true }, { token: A.admin })
  assert.equal(on.status, 200, `switch on: ${on.status} ${on.text.slice(0, 120)}`)
  // role change
  const t3 = (await login(c, 'qa.hr1', 'First-Pass-123')).token
  assert.equal((await c.get('/people/claims', { token: t3 })).status, 200)
  const rc = await c.patch(`/auth/users/${uid}`, { role: 'head_office' }, { token: A.admin })
  assert.equal(rc.status, 200, `role change: ${rc.status} ${rc.text.slice(0, 120)}`)
  assert.equal((await c.get('/auth/me', { token: t3 })).status, 401, 'a role change ends old sessions so the new role takes effect')
  // admin password reset
  const t4 = (await login(c, 'qa.hr1', 'First-Pass-123')).token
  const rp = await c.post(`/auth/users/${uid}/password`, { password: 'Second-Pass-456' }, { token: A.admin })
  assert.ok(rp.status === 200 || rp.status === 204, `password reset: ${rp.status} ${rp.text.slice(0, 120)}`)
  assert.equal((await c.get('/auth/me', { token: t4 })).status, 401, 'a password reset ends the old sessions')
  assert.equal((await c.post('/auth/login', { username: 'qa.hr1', password: 'First-Pass-123' })).status, 401)
  // own password change keeps this session, ends the others
  const keep = (await login(c, 'qa.hr1', 'Second-Pass-456')).token
  const other = (await login(c, 'qa.hr1', 'Second-Pass-456')).token
  const ch = await c.post('/auth/password', { current_password: 'Second-Pass-456', password: 'Third-Pass-789', new_password: 'Third-Pass-789', current: 'Second-Pass-456' }, { token: keep })
  assert.ok(ch.status === 200 || ch.status === 204, `password change: ${ch.status} ${ch.text.slice(0, 160)}`)
  assert.equal((await c.get('/auth/me', { token: other })).status, 401, 'changing the password signs the other devices out')
  assert.equal((await c.get('/auth/me', { token: keep })).status, 200, 'but not this one')
  // suspended organisation
  const twinId = twinTenantId
  assert.ok(twinId, 'twin tenant id')
  const sus = await c.patch(`/operator/tenants/${twinId}`, { status: 'suspended', reason: 'QA suspend' }, { token: opTok })
  assert.ok(sus.status === 200 || sus.status === 204, `suspend: ${sus.status} ${sus.text.slice(0, 160)}`)
  const blocked = await c.get('/data/mw__borrower', { token: twin })
  assert.ok([401, 402, 403].includes(blocked.status), `a suspended organisation is blocked, got ${blocked.status}`)
  const relog = await c.post('/auth/login', { username: 'twin.admin', password: 'Twin-Admin-Pass1' })
  assert.ok(relog.status >= 400 && relog.status < 500, `a suspended organisation's people cannot sign in again, got ${relog.status}`)
  const back = await c.patch(`/operator/tenants/${twinId}`, { status: 'active', reason: 'QA restore' }, { token: opTok })
  assert.ok(back.status === 200 || back.status === 204, `restore: ${back.status} ${back.text.slice(0, 160)}`)
  const twin2 = (await login(c, 'twin.admin', 'Twin-Admin-Pass1')).token
  assert.equal((await c.get('/data/mw__borrower', { token: twin2 })).status, 200, 'and open again once restored (after signing in again)')
})

test('7. signing in: no hints about which usernames exist, and a flood from one address is slowed down', async () => {
  const wrongUser = await c.post('/auth/login', { username: 'no.such.person', password: 'Whatever-123' })
  const wrongPass = await c.post('/auth/login', { username: 'mfi.admin', password: 'Whatever-123' })
  assert.equal(wrongUser.status, 401)
  assert.equal(wrongPass.status, 401)
  assert.deepEqual({ ...wrongUser.json }, { ...wrongPass.json }, 'the two answers must be identical')
  // The same wrong person five times is locked out.
  let last
  for (let i = 0; i < 7; i++) last = await c.post('/auth/login', { username: 'mfi.fo3', password: 'Wrong-Pass-' + i })
  assert.equal(last.status, 429, 'a repeated wrong password is throttled')
  // A flood over many different usernames from one address must also be throttled (credential stuffing).
  let limited = 0
  for (let i = 0; i < 60; i++) {
    const r = await c.post('/auth/login', { username: `stuff.${i}`, password: 'Common-Pass-1' })
    if (r.status === 429) limited++
  }
  assert.ok(limited > 0, 'sixty wrong logins for sixty different usernames from one address were never slowed down')
})
