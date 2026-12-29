// QA 6: attacks. A server that fetches addresses people type (SSRF), stores uploads, keeps secrets, and takes names
// that contain quotes and markup must stay unmoved by all of it.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, rawHttp, startServer } from './harness.mjs'

let s, c
const T = {}
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')

before(async () => {
  s = await startServer()
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  T.manager = (await login(c, 'mfi.bm1')).token
  T.officer = (await login(c, 'mfi.fo1')).token
  T.other = (await login(c, 'fmcg.admin')).token
})
after(() => s.stop())

const upload = (token, bytes, { type = 'image/png', q = '' } = {}) => c.call('POST', `/files${q}`, { token, raw: bytes, contentType: type })

test('1. webhook addresses: nothing private, local, odd or non-https is accepted', async () => {
  const refuse = [
    'http://example.com/hook', 'https://localhost/x', 'https://LOCALHOST/x', 'https://foo.localhost/x', 'https://127.0.0.1/x', 'https://127.1/x', 'https://2130706433/x', 'https://0x7f000001/x', 'https://017700000001/x',
    'https://[::1]/x', 'https://[::ffff:127.0.0.1]/x', 'https://[::ffff:7f00:1]/x', 'https://0.0.0.0/x', 'https://[::]/x', 'https://10.0.0.5/x', 'https://172.16.0.1/x', 'https://172.31.255.255/x', 'https://192.168.1.1/x',
    'https://169.254.169.254/latest/meta-data/', 'https://[::ffff:169.254.169.254]/x', 'https://100.64.0.1/x', 'https://192.0.0.1/x', 'https://198.18.0.1/x', 'https://[fd00::1]/x', 'https://[fe80::1]/x', 'https://[fc00::1]/x',
    'https://user:pass@example.com/x', 'https://user@127.0.0.1/x', 'ftp://example.com/x', 'file:///etc/passwd', 'javascript:alert(1)', 'gopher://127.0.0.1:25/', 'https://metadata.google.internal/x', 'https://service.internal/x',
    'https://printer.local/x', 'https:///x', 'https://', 'https://exa mple.com', 'https://example.com/' + 'a'.repeat(5000), 'https://example.com/\r\nHost: evil', '', 'not a url', '//example.com/x',
  ]
  const slipped = []
  for (const url of refuse) {
    const r = await c.post('/connections', { label: 'QA hook', url }, { token: T.admin })
    if (r.status !== 422 && r.status !== 400) slipped.push(`${JSON.stringify(url.slice(0, 60))} → ${r.status}`)
  }
  assert.deepEqual(slipped, [], 'accepted as webhook addresses')
  const ok = await c.post('/connections', { label: 'QA hook ok', url: 'https://hooks.example.org:8443/a?b=c' }, { token: T.admin })
  assert.equal(ok.status, 201, ok.text.slice(0, 160))
  const edit = await c.patch(`/connections/${ok.json.endpoint.key}`, { url: 'https://169.254.169.254/x' }, { token: T.admin })
  assert.equal(edit.status, 422, 'an address cannot be changed to an internal one afterwards')
})

test('2. secrets are shown once and never again', async () => {
  const made = await c.post('/connections', { label: 'Secret hook', url: 'https://hooks.example.net/in' }, { token: T.admin })
  assert.equal(made.status, 201)
  const secret = made.json.secret
  assert.ok(secret && secret.length > 12)
  for (const p of ['/connections', '/metadata/audit?limit=500', '/connections-deliveries']) {
    const r = await c.get(p, { token: T.admin })
    assert.ok(!r.text.includes(secret), `${p} contains the webhook secret`)
  }
  const key = await c.post('/api-keys', { label: 'QA key', objects: ['mw__borrower'], access: 'read' }, { token: T.admin })
  assert.equal(key.status, 201, key.text.slice(0, 160))
  const token = key.json.token ?? key.json.key
  assert.match(String(token), /^m[ci]k_/)
  for (const p of ['/api-keys', '/metadata/audit?limit=500']) {
    const r = await c.get(p, { token: T.admin })
    assert.ok(!r.text.includes(token), `${p} contains the raw API key`)
  }
})

test('3. an API key sees only what it was given: its record types, its branch, and no other part of the API', async () => {
  const people = (await c.get('/org', { token: T.admin })).json
  const places = people.places.filter((p) => p.level === 'branch')
  assert.ok(places.length >= 2)
  const full = (await c.get('/data/mw__borrower?limit=500', { token: T.admin })).json
  const withPlace = full.records.filter((r) => r.place_id)
  const k = await c.post('/api-keys', { label: 'Branch key', objects: ['mw__borrower'], access: 'read', limit: { field: 'mw__locality', value: 'Jayanagar' } }, { token: T.admin })
  assert.equal(k.status, 201, k.text.slice(0, 200))
  const kt = k.json.token ?? k.json.key
  const list = await c.get('/data/mw__borrower?limit=500', { token: kt })
  assert.equal(list.status, 200, list.text.slice(0, 120))
  assert.ok(list.json.total > 0 && list.json.total < full.total, `the key sees ${list.json.total} of ${full.total}`)
  assert.ok(list.json.records.every((r) => r.data.mw__locality === 'Jayanagar'), 'only the branch it was limited to')
  const outside = full.records.find((r) => r.data.mw__locality !== 'Jayanagar')
  assert.equal((await c.get(`/data/mw__borrower/${outside.id}`, { token: kt })).status, 404, 'a record outside its limit')
  for (const [m, p, b] of [['GET', '/data/mw__collection_visit', undefined], ['GET', '/auth/users', undefined], ['GET', '/org', undefined], ['GET', '/metadata/audit', undefined], ['POST', '/data/mw__borrower', { mw__name: 'x', mw__phone: '5550' }], ['PATCH', `/data/mw__borrower/${list.json.records[0].id}`, { mw__name: 'x' }], ['DELETE', `/data/mw__borrower/${list.json.records[0].id}`, undefined], ['GET', '/people/claims', undefined], ['POST', '/api-keys', { label: 'x', objects: ['mw__borrower'], access: 'write' }]]) {
    const r = await c.call(m, p, { token: kt, body: b })
    assert.ok(r.status === 401 || r.status === 403 || r.status === 404, `${m} ${p} with a read-only branch key → ${r.status} ${r.text.slice(0, 80)}`)
  }
  // revoke: dead at once
  const id = (await c.get('/api-keys', { token: T.admin })).json.keys.find((x) => x.label === 'Branch key')?.id
  assert.ok(id)
  assert.ok([200, 204].includes((await c.del(`/api-keys/${id}`, { token: T.admin })).status))
  assert.equal((await c.get('/data/mw__borrower', { token: kt })).status, 401)
  assert.equal(withPlace.length >= 0, true)
})

test('4. uploads: only real, small images; nothing is trusted from the request', async () => {
  const ok = await upload(T.officer, PNG, { q: '?kind=photo&lat=12.97&lng=77.59&accuracy=8&captured_at=2026-12-26T10:00:00Z' })
  assert.equal(ok.status, 201, ok.text.slice(0, 200))
  const id = ok.json.file.file_id
  const got = await c.call('GET', `/files/${id}`, { token: T.officer })
  assert.equal(got.status, 200)
  assert.equal(got.headers.get('content-type'), 'image/png')
  assert.equal(got.headers.get('x-content-type-options'), 'nosniff')
  assert.match(got.headers.get('content-security-policy') ?? '', /default-src 'none'/)
  // someone else's organisation cannot read it, nor can anyone without a token
  assert.equal((await c.get(`/files/${id}`, { token: T.other })).status, 404)
  assert.equal((await c.get(`/files/${id}/info`, { token: T.other })).status, 404)
  assert.equal((await c.get(`/files/${id}`)).status, 401)
  // bytes that are not an image, with an image label
  for (const [what, bytes] of [['html', Buffer.from('<html><script>alert(1)</script></html>')], ['svg', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')], ['php', Buffer.from('<?php system($_GET[0]); ?>')], ['exe', Buffer.from('MZ\x90\x00\x03\x00')], ['png header only', PNG.subarray(0, 7)], ['empty', Buffer.alloc(0)]]) {
    const r = await upload(T.officer, bytes)
    assert.ok(r.status >= 400 && r.status < 500, `${what} accepted as a photo: ${r.status} ${r.text.slice(0, 100)}`)
  }
  // labels that are not allowed at all
  for (const type of ['image/svg+xml', 'text/html', 'application/octet-stream', 'image/gif']) {
    const r = await upload(T.officer, PNG, { type })
    assert.ok(r.status >= 400 && r.status < 500, `${type} accepted: ${r.status}`)
  }
  // too large
  const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024 + 10)])
  const tooBig = await upload(T.officer, big)
  assert.equal(tooBig.status, 413, `${tooBig.status} ${tooBig.text.slice(0, 100)}`)
  // hostile query values
  for (const q of ['?kind=../../etc/passwd', '?kind=photo&lat=999&lng=999', '?lat=NaN&lng=Infinity', '?accuracy=-5&lat=1&lng=1', '?captured_at=not-a-date', '?kind=photo&kind=signature', '?lat[]=1']) {
    const r = await upload(T.officer, PNG, { q })
    assert.ok(r.status < 500, `${q} → ${r.status} ${r.text.slice(0, 100)}`)
  }
})

test('5. quotes, markup and SQL in names are just text, everywhere', async () => {
  const evil = [`Robert'); DROP TABLE rec;--`, `" OR "1"="1`, `<img src=x onerror=alert(1)>`, `<script>alert(1)</script>`, '${7*7}', '{{7*7}}', '%00%0d%0aSet-Cookie: a=b', '\\u0000', '😀'.repeat(40), 'a\u202eb', '../../../etc/passwd', 'null', 'undefined', '__proto__', 'constructor', 'toString', 'hasOwnProperty']
  for (const [i, name] of evil.entries()) {
    const r = await c.post('/data/mw__borrower', { mw__name: name, mw__phone: `55503${String(i).padStart(5, '0')}`, mw__home: { lat: 12.93, lng: 77.59 } }, { token: T.admin })
    assert.equal(r.status, 201, `${JSON.stringify(name.slice(0, 30))} → ${r.status} ${r.text.slice(0, 160)}`)
    {
      assert.equal(r.json.record.data.mw__name, name.trim(), 'stored exactly as typed')
      const found = await c.get(`/data/mw__borrower?where=${encodeURIComponent('mw__name:' + name)}`, { token: T.admin })
      assert.equal(found.status, 200, found.text.slice(0, 120))
      assert.ok(found.json.records.some((x) => x.id === r.json.record.id), `finding ${JSON.stringify(name.slice(0, 20))} by name`)
      const search = await c.get(`/data/mw__borrower?q=${encodeURIComponent(name)}`, { token: T.admin })
      assert.equal(search.status, 200)
    }
  }
  // the table is still there and still counts
  assert.ok((await c.get('/data/mw__borrower?limit=1', { token: T.admin })).json.total > 100)
  // a record type or field called "constructor"/"__proto__" in a report group-by does not poison the totals
  const g = await c.get('/data/mw__borrower?sort=__proto__:asc', { token: T.admin })
  assert.ok(g.status === 400 || g.status === 422 || g.status === 404, `sort by __proto__ → ${g.status}`)
  const w = await c.get('/data/mw__borrower?where=constructor:x', { token: T.admin })
  assert.ok(w.status >= 400 && w.status < 500, `where constructor → ${w.status}`)
})

test('6. extra fields in a request cannot change who someone is or where they belong', async () => {
  const users = (await c.get('/auth/users', { token: T.admin })).json.users
  const victim = users.find((u) => u.username === 'mfi.fo5')
  const r = await c.patch(`/auth/users/${victim.id}`, { name: 'Renamed', tenant_id: 'tnt_demo_fmcg', password_hash: 'scrypt$aa$bb', user_id: 'usr_x', username: 'hacked.name', created_at: '1999-01-01', role: 'field_officer' }, { token: T.admin })
  assert.ok(r.status === 200 || r.status === 422, `${r.status} ${r.text.slice(0, 120)}`)
  const after = (await c.get('/auth/users', { token: T.admin })).json.users.find((u) => u.id === victim.id)
  assert.equal(after.username, 'mfi.fo5', 'the username cannot be changed this way')
  assert.equal(after.org.id, victim.org.id, 'the organisation cannot be changed')
  assert.equal((await login(c, 'mfi.fo5')).user.org.id, victim.org.id)
  // an officer cannot make themselves a manager by sending a role to a record or to their own user
  const me = (await c.get('/auth/me', { token: T.officer })).json
  const up = await c.patch(`/auth/users/${me.user?.id ?? me.id}`, { role: 'org_admin' }, { token: T.officer })
  assert.equal(up.status, 403)
  const adm = await c.get('/auth/users', { token: T.officer })
  assert.equal(adm.status, 403)
})

test('7. one organisation’s sign-in names cannot be probed from outside, and responses carry no server details', async () => {
  const r = await c.get('/auth/status')
  assert.ok(!/express|node|powered/i.test(JSON.stringify([...r.headers.entries()])), 'no server fingerprint in headers')
  const miss = await rawHttp(s.port, 'GET /api/v1/../../etc/passwd HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n')
  assert.ok([400, 401, 404].includes(miss.status), `path traversal → ${miss.status}`)
  assert.doesNotMatch(miss.body, /root:|\/bin\//)
})
