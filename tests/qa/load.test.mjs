// QA 7: many at once. Bursts of sign-ins, imports that hash hundreds of passwords, many people pressing the same
// button, a soak of mixed traffic, and a server killed in the middle of a write storm.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { client, login, machineFactor, PASSWORD, percentile, pool, rssMb, sleep, startServer } from './harness.mjs'

let s, c
const T = {}

before(async () => {
  s = await startServer()
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
})
after(() => s.stop())

/** Ping a trivial endpoint every 10 ms while `work` runs; returns how long the slowest ping took. */
async function pingWhile(work) {
  const pings = []
  let stop = false
  const pinger = (async () => {
    while (!stop) {
      const t = performance.now()
      await c.get('/auth/status')
      pings.push(performance.now() - t)
      await sleep(10)
    }
  })()
  const result = await work()
  stop = true
  await pinger
  return { result, max: Math.max(...pings), p95: percentile(pings, 95), n: pings.length }
}

test('1. a burst of 90 people signing in at once does not freeze everyone else', async () => {
  const users = Array.from({ length: 90 }, (_, i) => `mfi.fo${(i % 12) + 1}`)
  const { result, max } = await pingWhile(() => Promise.all(users.map((u, i) => c.post('/auth/login', { username: u, password: PASSWORD }, { headers: { 'X-Forwarded-For': `10.2.${i}.1` } }))))
  assert.equal(result.filter((r) => r.status === 200).length, 90, 'every one of them signs in')
  const wait = 600 * machineFactor()
  assert.ok(max < wait, `a trivial request waited ${Math.round(max)} ms while they signed in (limit ${Math.round(wait)})`)
})

test('2. sending many wrong passwords at the same moment does not get past the lock-out', async () => {
  const results = await Promise.all(Array.from({ length: 40 }, (_, i) => c.post('/auth/login', { username: 'mfi.fo9', password: `Wrong-guess-${i}` }, { headers: { 'X-Forwarded-For': '203.0.113.77' } })))
  const guessed = results.filter((r) => r.status === 401).length
  const blocked = results.filter((r) => r.status === 429).length
  assert.ok(guessed <= 5, `${guessed} guesses were actually tried (the limit is 5), ${blocked} were blocked`)
  assert.equal(guessed + blocked, 40)
  // and the right password is held back too while locked (the person must wait or ask the admin)
  const right = await c.post('/auth/login', { username: 'mfi.fo9', password: PASSWORD }, { headers: { 'X-Forwarded-For': '203.0.113.77' } })
  assert.equal(right.status, 429)
  // another address is not punished for it
  assert.equal((await c.post('/auth/login', { username: 'mfi.fo9', password: PASSWORD }, { headers: { 'X-Forwarded-For': '198.51.100.9' } })).status, 200)
})

test('3. adding 100 people at once: nobody else waits long, and every first password works', async () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ name: `Load Person ${i} Rao`, role: 'field_officer' }))
  const { result, max } = await pingWhile(() => c.post('/setup/team', { rows }, { token: T.admin, timeout: 120_000 }))
  assert.equal(result.status, 201, result.text.slice(0, 200))
  assert.equal(result.json.added, 100, `added ${result.json.added}, failed ${result.json.failed}: ${result.json.results.find((r) => !r.ok)?.error ?? ''}`)
  const wait = 2500 * machineFactor()
  assert.ok(max < wait, `other requests waited up to ${Math.round(max)} ms (limit ${Math.round(wait)})`)
  for (const r of [result.json.results[0], result.json.results[50], result.json.results[99]]) {
    const l = await c.post('/auth/login', { username: r.sign_in.username, password: r.sign_in.password })
    assert.equal(l.status, 200, `first password of ${r.sign_in.username}: ${l.status}`)
  }
  // a wrong one does not
  const r0 = result.json.results[1]
  assert.equal((await c.post('/auth/login', { username: r0.sign_in.username, password: 'not-the-first-password' })).status, 401)
})

test('4. checking a big upload is cheap and changes nothing; the real upload then works', async () => {
  const heading = (await c.get('/org/uploads/users', { token: T.admin })).json
  const cols = heading.columns.map((x) => x.name)
  assert.ok(cols.includes('Name') && cols.includes('Role'), cols.join(','))
  const branch = (await c.get('/org', { token: T.admin })).json.places.find((p) => p.level === 'branch')
  const rows = Array.from({ length: 300 }, (_, i) => ({ Name: `Upload Person ${i} Nair`, Role: 'Field officer', 'Employee code': `UP-${i}`, 'Place code': branch.code, Mobile: `98765${String(10000 + i)}` }))
  const before = (await c.get('/auth/users', { token: T.admin })).json.users.length
  const { result: check, max } = await pingWhile(() => c.post('/org/uploads/users', { rows, check: true }, { token: T.admin, timeout: 120_000 }))
  assert.equal(check.status, 200, check.text.slice(0, 200))
  assert.equal(check.json.checked_only, true)
  assert.equal(check.json.failed, 0, JSON.stringify(check.json.results.find((r) => !r.ok)))
  const f = machineFactor()
  assert.ok(max < 2000 * f, `a check of 300 rows made others wait ${Math.round(max)} ms (limit ${Math.round(2000 * f)})`)
  assert.ok(check.ms < 5000 * f, `a check of 300 rows took ${Math.round(check.ms)} ms (limit ${Math.round(5000 * f)})`)
  assert.equal((await c.get('/auth/users', { token: T.admin })).json.users.length, before, 'a check adds nobody')
  const real = await c.post('/org/uploads/users', { rows: rows.slice(0, 40) }, { token: T.admin, timeout: 120_000 })
  assert.equal(real.status, 200, real.text.slice(0, 200))
  assert.equal(real.json.added, 40, `added ${real.json.added}: ${JSON.stringify(real.json.results.find((r) => !r.ok))}`)
  const first = real.json.results.find((r) => r.sign_in)
  assert.equal((await c.post('/auth/login', { username: first.sign_in.username, password: first.sign_in.password })).status, 200, 'the first password of an uploaded person works')
})

test('5. the same username created by many at once: one account, never two', async () => {
  const created = await Promise.all(Array.from({ length: 25 }, () => c.post('/auth/users', { username: 'race.user', name: 'Race User', password: 'Race-Pass-1234', role: 'hr' }, { token: T.admin })))
  assert.equal(created.filter((r) => r.status === 201).length, 1, created.map((r) => r.status).join(','))
  const users = (await c.get('/auth/users', { token: T.admin })).json.users.filter((u) => u.username === 'race.user')
  assert.equal(users.length, 1)
  const signups = await Promise.all(Array.from({ length: 12 }, (_, i) => c.post('/auth/signup', { company: `Race Co ${i}`, name: 'Racer', username: 'race.signup', password: 'Race-Pass-9876', industry: 'bfsi-field-collection' }, { headers: { 'X-Forwarded-For': `192.0.2.${i + 1}` } })))
  const won = signups.filter((r) => r.status === 201).length
  assert.ok(won <= 1, `${won} organisations were made for one username: ${signups.map((r) => r.status).join(',')}`)
  assert.ok(signups.every((r) => r.status < 500), signups.map((r) => r.status + ' ' + r.text.slice(0, 60)).join(' | '))
})

test('6. changing one record at once from many places: the version check lets exactly one through', async () => {
  const rec = (await c.get('/data/mw__borrower?limit=1', { token: T.admin })).json.records[0]
  const v = rec.system_version
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => c.call('PATCH', `/data/mw__borrower/${rec.id}`, { token: T.admin, body: { mw__locality: `Race ${i}` }, headers: { 'If-Match': `"${v}"` } })))
  assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','))
  assert.ok(results.filter((r) => r.status !== 200).every((r) => r.status === 409 || r.status === 412), 'the others are told the record changed')
  const now = (await c.get(`/data/mw__borrower/${rec.id}`, { token: T.admin })).json.record
  assert.equal(now.system_version, v + 1)
})

test('7. one request sent by many at once: a workflow step and an approval happen once', async () => {
  const d = (await c.get('/metadata/describe/mw__waiver_request', { token: T.admin })).json
  const kinds = d.fields.find((f) => f.api_name === 'mw__kind').picklist_values.map((x) => x.value)
  const mine = (await c.get('/data/mw__borrower?limit=500', { token: T.officer })).json.records[0]
  const me = { id: (await c.get('/auth/me', { token: T.officer })).json.user.person.id }
  const made = await c.post('/data/mw__waiver_request', { mw__title: 'Race waiver', mw__borrower: mine.id, mw__officer: me.id, mw__amount: 500, mw__kind: kinds[0], mw__status: 'Draft', mw__reason: 'race' }, { token: T.officer })
  assert.equal(made.status, 201, made.text.slice(0, 200))
  const id = made.json.record.id
  const wf = (await c.get(`/data/mw__waiver_request/${id}/workflow`, { token: T.officer })).json
  const go = (wf.transitions ?? wf.available ?? []).find((t) => t.from === 'Draft' || t.to === 'Submitted') ?? (wf.transitions ?? wf.available)[0]
  assert.ok(go, `a way forward from Draft: ${JSON.stringify(wf).slice(0, 200)}`)
  const name = go.name ?? go.api_name
  const runs = await Promise.all(Array.from({ length: 15 }, () => c.post(`/data/mw__waiver_request/${id}/transitions/${name}`, { comment: 'go' }, { token: T.officer })))
  assert.equal(runs.filter((r) => r.status === 200).length, 1, runs.map((r) => r.status + (r.json?.code ? ':' + r.json.code : '')).join(','))
  const approvals = (await c.get('/approvals?box=all', { token: T.admin })).json
  const forThis = (approvals.approvals ?? approvals).filter?.((a) => a.record_id === id || a.record?.id === id) ?? []
  assert.ok(forThis.length <= 1, `${forThis.length} approvals were opened for one submission`)
})

test('8. a soak: many kinds of request from many people for a while; no error, no runaway memory', { timeout: 300_000 }, async () => {
  const start = rssMb(s.pid)
  const roles = [T.admin, T.manager, T.officer]
  const reads = ['/data/mw__borrower?limit=50', '/data/mw__collection_visit?limit=50', '/customers/mw__borrower?limit=20', '/work?scope=team', '/records/counts', '/approvals?box=all', '/people/summary', '/people/claims', '/people/attendance', '/people/live', '/nudges', '/org', '/location', '/metadata/snapshot', '/auth/me', '/notifications']
  const jobs = Array.from({ length: 4000 }, (_, i) => i)
  const bad = []
  const lat = []
  await pool(jobs, 30, async (i) => {
    const tok = roles[i % 3]
    let r
    if (i % 25 === 0) r = await c.post('/data/mw__borrower', { mw__name: `Soak ${i}`, mw__phone: `5551${String(100000 + i)}`, mw__home: { lat: 12.9, lng: 77.6 } }, { token: T.admin })
    else if (i % 40 === 0) r = await c.post('/auth/login', { username: 'mfi.hr', password: PASSWORD }, { headers: { 'X-Forwarded-For': `10.9.${i % 250}.${(i >> 8) + 1}` } })
    else r = await c.get(reads[i % reads.length], { token: tok })
    lat.push(r.ms)
    if (r.status >= 500) bad.push(`${r.status} ${i}`)
  })
  assert.deepEqual(bad, [], 'server errors during the soak')
  const grown = (rssMb(s.pid) ?? 0) - (start ?? 0)
  assert.ok(grown < 400, `memory grew by ${grown} MB`)
  assert.ok(percentile(lat, 95) < 3000, `p95 latency ${Math.round(percentile(lat, 95))} ms`)
  assert.ok(s.alive())
})

test('9. the server is killed in the middle of a write storm: the database is whole when it starts again', { timeout: 300_000 }, async () => {
  const storm = Promise.all(Array.from({ length: 60 }, async (_, i) => {
    for (let k = 0; k < 40; k++) {
      await c.post('/data/mw__borrower', { mw__name: `Crash ${i}-${k}`, mw__phone: `5552${String(i * 100 + k).padStart(6, '0')}`, mw__home: { lat: 12.9, lng: 77.6 } }, { token: T.admin, timeout: 5000 }).catch(() => null)
    }
  }))
  await sleep(1500)
  // the hardest stop there is: no chance to finish anything
  spawnSync('taskkill', ['/PID', String(s.pid), '/F', '/T'], { encoding: 'utf8' })
  await storm.catch(() => null)
  assert.equal(s.alive(), false)
  // look at the file the way the next start will
  const copy = `${s.db}.after-kill`
  copyFileSync(s.db, copy)
  for (const ext of ['-wal', '-shm']) if (existsSync(s.db + ext)) copyFileSync(s.db + ext, copy + ext)
  const d = new DatabaseSync(copy)
  assert.equal(d.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
  assert.equal(d.prepare('PRAGMA foreign_key_check').all().length, 0)
  // a record and its history are one transaction: never one without the other
  const orphans = d.prepare("SELECT COUNT(*) AS n FROM rec r WHERE r.tenant_id = 'tnt_demo_mfi' AND r.object = 'mw__borrower' AND r.created_by <> 'system:sample-data' AND json_extract(r.data, '$.mw__name') LIKE 'Crash %' AND NOT EXISTS (SELECT 1 FROM rec_history h WHERE h.tenant_id = r.tenant_id AND h.record_id = r.id)").get().n
  assert.equal(orphans, 0, `${orphans} records were saved without their history`)
  const guards = d.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'trigger'").get().n
  assert.ok(guards >= 8, `${guards} triggers`)
  d.close()
})
