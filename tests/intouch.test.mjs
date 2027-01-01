// Mappls InTouch: who gets the client ID and secret, and when. In-memory SQLite; no call to Mappls.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const { insertUser, sessionFor } = await import('../server/platform/auth.ts')
await import('../server/platform/db.ts')

test('InTouch credentials go only to a listed organisation, to a phone, while the day is open', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const mk = (username) => insertUser({ tenant: 'tnt_demo', username, name: username.toUpperCase(), role: 'field_officer', password: 'long enough pass', person: null })
  const call = async (method, path, token, body) => {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/people${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, cache: r.headers.get('cache-control'), body: await r.json() }
  }
  const OFF = { enabled: false }
  const position = { lat: 12.97, lng: 77.59, accuracy: 9 }
  try {
    const user = mk('it1')
    const phone = sessionFor(user).token
    const web = sessionFor(mk('it2')).token
    const get = (token = phone) => call('GET', '/day/intouch', token)

    delete process.env.INTOUCH_ORGS
    process.env.INTOUCH_CLIENT_ID = 'test-id'
    process.env.INTOUCH_CLIENT_SECRET = 'test-secret'
    assert.equal((await call('POST', '/day/start', phone, { source: 'phone', position })).status, 201)
    assert.deepEqual((await get()).body, OFF, 'no organisation is listed')
    process.env.INTOUCH_ORGS = 'tnt_other'
    assert.deepEqual((await get()).body, OFF, 'another organisation is listed')
    assert.equal((await call('GET', '/me/today', phone)).body.intouch, false)

    process.env.INTOUCH_ORGS = 'tnt_other, tnt_demo'
    const on = await get()
    const today0 = await call('GET', '/me/today', phone)
    assert.deepEqual(on.body, { enabled: true, client_id: 'test-id', client_secret: 'test-secret', device: on.body.device })
    assert.match(on.body.device, /^usr_/, 'an id, not a name')
    assert.equal(today0.body.day.user_id, on.body.device, 'the id of the person asking')
    assert.match(on.cache, /no-store/)
    const today = await call('GET', '/me/today', phone)
    assert.equal(today.body.intouch, true, 'people are told')
    assert.ok(!JSON.stringify(today.body).includes('test-secret'))

    assert.equal((await get(null)).status, 401, 'signed-in users only')
    assert.deepEqual((await get(web)).body, OFF, 'no day open')
    await call('POST', '/day/start', web, { source: 'browser', position })
    assert.deepEqual((await get(web)).body, OFF, 'a day recorded by a browser')

    delete process.env.INTOUCH_CLIENT_SECRET
    assert.deepEqual((await get()).body, OFF, 'no secret set')
    process.env.INTOUCH_CLIENT_SECRET = 'test-secret'
    assert.equal((await call('POST', '/day/end', phone, { vehicle: 'two_wheeler', position })).status, 200)
    assert.deepEqual((await get()).body, OFF, 'the day has ended')
  } finally {
    server.close()
  }
})
