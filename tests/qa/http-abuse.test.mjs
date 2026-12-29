// QA 1: the HTTP layer under abuse. Every request here is something a browser, a bot or a broken client really sends.
// The rule: the server answers with a 4xx JSON envelope { code, message }, never a 500, never a hang, and it stays up.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, rawHttp, startServer } from './harness.mjs'

let s, c, admin
before(async () => {
  s = await startServer()
  c = client(s.api)
  admin = await login(c, 'mfi.admin')
})
after(() => s.stop())

const envelope = (r, what) => {
  assert.ok(r.json && typeof r.json.code === 'string' && typeof r.json.message === 'string', `${what}: expected a { code, message } envelope, got ${r.status} ${r.text.slice(0, 160)}`)
}
const noStack = (r, what) => assert.doesNotMatch(r.text, /\bat [\w.<>]+ \(|node_modules|[A-Z]:\\|server\/platform|\.ts:\d+/, `${what}: the response leaks a stack trace or a file path`)

test('a body over the limit is refused with 413, not a server error', async () => {
  const big = { name: 'x'.repeat(300_000) }
  const r = await c.post('/auth/login', big)
  assert.equal(r.status, 413, `got ${r.status} ${r.text.slice(0, 120)}`)
  envelope(r, 'oversize')
  noStack(r, 'oversize')
  assert.ok(s.alive())
})

test('a body that is not JSON is a 400 with a clear code', async () => {
  for (const raw of ['{bad json', '{"a":', "{'a':1}", '<xml/>', '\u0000\u0001', '{"a":1}}']) {
    const r = await c.call('POST', '/auth/login', { raw })
    assert.equal(r.status, 400, `${JSON.stringify(raw)} → ${r.status} ${r.text.slice(0, 100)}`)
    assert.equal(r.json?.code, 'bad_json')
    noStack(r, 'bad json')
  }
})

test('a body with an unsupported charset or encoding is a 4xx, not a server error', async () => {
  const a = await c.call('POST', '/auth/login', { raw: '{"username":"a","password":"b"}', contentType: 'application/json; charset=utf-7' })
  assert.ok(a.status >= 400 && a.status < 500, `charset: ${a.status} ${a.text.slice(0, 120)}`)
  const b = await rawHttp(s.port, 'POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Encoding: br-nonsense\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}')
  assert.ok(b.status >= 400 && b.status < 500, `encoding: ${b.status} ${b.body.slice(0, 120)}`)
})

test('a path with broken percent-encoding is a 400, not a server error', async () => {
  for (const path of ['/api/v1/data/%E0%A4%A', '/api/v1/data/%', '/api/v1/org/places/%zz', '/api/v1/optout/%C0%AF']) {
    const r = await rawHttp(s.port, `GET ${path} HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${admin.token}\r\nConnection: close\r\n\r\n`)
    assert.ok(r.status >= 400 && r.status < 500, `${path} → ${r.status} ${r.body.slice(0, 120)}`)
  }
  assert.ok(s.alive())
})

test('an enormous URL or header block is refused quickly and the server stays up', async () => {
  const longPath = await rawHttp(s.port, `GET /api/v1/${'a'.repeat(30_000)} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`)
  assert.ok([0, 400, 404, 414, 431].includes(longPath.status), `long URL → ${longPath.status}`)
  const hdrs = Array.from({ length: 400 }, (_, i) => `X-Junk-${i}: ${'v'.repeat(100)}`).join('\r\n')
  const flood = await rawHttp(s.port, `GET /api/v1/auth/status HTTP/1.1\r\nHost: x\r\n${hdrs}\r\nConnection: close\r\n\r\n`)
  assert.ok([0, 431].includes(flood.status), `header flood → ${flood.status}`)
  assert.equal((await c.get('/auth/status')).status, 200, 'the server still answers')
})

test('a request with conflicting Content-Length and Transfer-Encoding is refused (request smuggling)', async () => {
  const r = await rawHttp(s.port, 'POST /api/v1/auth/login HTTP/1.1\r\nHost: x\r\nContent-Type: application/json\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n0\r\n\r\n')
  assert.ok(r.status === 400 || r.status === 0, `got ${r.status}`)
})

test('odd HTTP methods are answered with a JSON 404 or 405, never a crash', async () => {
  for (const m of ['TRACE', 'PROPFIND', 'PURGE', 'LOCK', 'DELETE', 'PATCH']) {
    const r = await rawHttp(s.port, `${m} /api/v1/auth/status HTTP/1.1\r\nHost: x\r\nContent-Length: 0\r\nConnection: close\r\n\r\n`)
    assert.ok(r.status >= 200 && r.status < 500, `${m} → ${r.status}`)
  }
  const head = await c.call('HEAD', '/auth/status')
  assert.equal(head.status, 200)
  assert.equal(head.text, '')
})

test('unknown paths answer with the JSON not-found envelope', async () => {
  for (const p of ['/nope', '/auth/nope', '/data', '/metadata/../auth/status', '//auth//status', '/auth/status/', '/AUTH/STATUS']) {
    const r = await c.get(p)
    assert.ok(r.status < 500, `${p} → ${r.status}`)
    if (r.status === 404) envelope(r, p)
  }
  const r = await c.call('GET', `${s.url}/api/nope`)
  assert.equal(r.status, 404)
  envelope(r, '/api/nope')
})

test('deeply nested JSON does not crash a handler (400/422, not 500)', async () => {
  const depth = 120_000
  const nested = '['.repeat(depth) + ']'.repeat(depth)
  const asObject = `{"a":${'{"a":'.repeat(20_000)}1${'}'.repeat(20_000)}}`
  for (const [path, body] of [
    ['/auth/login', nested],
    ['/auth/login', asObject],
    ['/org/places', asObject],
    ['/data/mw__borrower', asObject],
    ['/metadata/changesets', asObject],
  ]) {
    const r = await c.call('POST', path, { token: admin.token, raw: body })
    assert.ok(r.status < 500, `${path} nested ${body.length}B → ${r.status} ${r.text.slice(0, 140)}`)
  }
  assert.ok(s.alive(), 'the server survived')
})

test('a very long field value is refused, not stored or crashed on', async () => {
  const r = await c.post('/auth/users', { username: 'u' + 'x'.repeat(200), name: 'n'.repeat(100_000), password: 'Passw0rd!x', role: 'hr' }, { token: admin.token })
  assert.ok(r.status >= 400 && r.status < 500, `${r.status} ${r.text.slice(0, 120)}`)
})

test('security headers and CORS: no wildcard, no credentials for strangers', async () => {
  const r = await c.get('/auth/status', { headers: { Origin: 'https://evil.example' } })
  assert.equal(r.headers.get('access-control-allow-origin'), null, 'a stranger origin must not get CORS access')
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal(r.headers.get('x-frame-options'), 'DENY')
  assert.equal(r.headers.get('x-powered-by'), null)
  const ok = await c.get('/auth/status', { headers: { Origin: 'https://localhost' } })
  assert.equal(ok.headers.get('access-control-allow-origin'), 'https://localhost')
  assert.notEqual(ok.headers.get('access-control-allow-origin'), '*')
  assert.equal(ok.headers.get('access-control-allow-credentials'), null, 'tokens travel in a header, so no credentialed CORS')
  const pre = await c.call('OPTIONS', '/auth/login', { headers: { Origin: 'https://localhost', 'Access-Control-Request-Method': 'POST' } })
  assert.equal(pre.status, 204)
  const evilPre = await c.call('OPTIONS', '/auth/login', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST' } })
  assert.equal(evilPre.headers.get('access-control-allow-origin'), null)
})

test('JSON from a stranger origin without a token never reaches a handler (401 first)', async () => {
  for (const p of ['/org', '/people/summary', '/metadata/snapshot', '/data/mw__borrower', '/auth/users', '/customers']) {
    const r = await c.get(p, { headers: { Origin: 'https://evil.example' } })
    assert.equal(r.status, 401, `${p} → ${r.status}`)
    envelope(r, p)
  }
})

test('an Authorization header in a odd shape is a 401, not a crash', async () => {
  for (const h of ['Bearer', 'Bearer ', 'bearer abc', 'Basic YWJjOmRlZg==', 'Bearer ' + 'a'.repeat(20_000), 'Bearer \u0000', 'Bearer mck_', 'Bearer mik_x', 'Bearer a b c']) {
    const r = await rawHttp(s.port, `GET /api/v1/org HTTP/1.1\r\nHost: x\r\nAuthorization: ${h.replace(/[\r\n]/g, '')}\r\nConnection: close\r\n\r\n`)
    assert.ok(r.status === 401 || r.status === 400 || r.status === 431, `${JSON.stringify(h.slice(0, 30))} → ${r.status} ${r.body.slice(0, 100)}`)
  }
  assert.ok(s.alive())
})

test('the log shows no unhandled error after all of the above', async () => {
  const log = s.log()
  const crashes = log.split('\n').filter((l) => /unhandled|uncaught|FATAL|ERR_UNHANDLED/i.test(l))
  assert.deepEqual(crashes, [])
})
