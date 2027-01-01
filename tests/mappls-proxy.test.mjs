import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import { brotliDecompressSync, gunzipSync } from 'node:zlib'
import handler, { isAllowedMapplsRequest, proxyMappls, sanitizeMapplsResponse, withMapplsKey } from '../api/mappls.ts'

test('Mappls proxy allows only the app read endpoints and route calculations', () => {
  assert.equal(isAllowedMapplsRequest('/v1/styles/day.json', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/tiles/base/4/5/6.mvt', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/geocode', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/geocode-admin', 'GET'), false)
  assert.equal(isAllowedMapplsRequest('/v1/admin', 'GET'), false)
  assert.equal(isAllowedMapplsRequest('/v1/immersive/config', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/tiles/scene/14/11723/7597.mst', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/models/MB1.glb', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/models-admin', 'GET'), false)
  assert.equal(isAllowedMapplsRequest('/v1/routes', 'POST'), true)
  assert.equal(isAllowedMapplsRequest('/v1/search/text', 'POST'), false)
})

test('Mappls responses rewrite upstream URLs and never return the server key', () => {
  const serverKey = 'msk_test_only_not_a_credential'
  const response = JSON.stringify({
    tiles: [`https://api.mappls.world/v1/tiles/base/{z}/{x}/{y}.mvt?key=${serverKey}`],
    metadata: { credential: serverKey },
  })

  const safe = sanitizeMapplsResponse(response, serverKey, 'https://mithra-mapplworld.vercel.app/api/mappls')
  assert.equal(safe.includes(serverKey), false)
  assert.match(safe, /https:\/\/mithra-mapplworld\.vercel\.app\/api\/mappls\/v1\/tiles/)
  assert.match(safe, /key=browser-proxy/)
})

test('Mappls proxy injects its server key upstream and redacts it from the browser response', async () => {
  const serverKey = 'msk_test_only_not_a_credential'
  const previousKey = process.env.MAPPLS_SERVER_KEY
  const previousFetch = globalThis.fetch
  let upstreamUrl
  let upstreamHeaders

  process.env.MAPPLS_SERVER_KEY = serverKey
  globalThis.fetch = async (url, options) => {
    upstreamUrl = String(url)
    upstreamHeaders = options.headers
    return new Response(JSON.stringify({
      tiles: [`https://api.mappls.world/v1/tiles/base/1/2/3.mvt?key=${serverKey}`],
    }), { status: 200, headers: { 'content-type': 'application/json' } })
  }

  try {
    const request = Readable.from([])
    Object.assign(request, {
      method: 'GET',
      url: '/api/mappls?__mappls_path=%2Fv1%2Fstyles%2Fday.json&key=browser-proxy',
      headers: {
        origin: 'https://mithra-mapplworld.vercel.app',
        referer: 'https://mithra-mapplworld.vercel.app/',
        'x-real-ip': '203.0.113.42',
        accept: 'application/json',
      },
    })
    const response = {
      headers: new Map(),
      statusCode: 0,
      body: '',
      setHeader(name, value) { this.headers.set(name.toLowerCase(), value) },
      end(content = '') { this.body = content.toString() },
    }

    await handler(request, response)

    assert.equal(new URL(upstreamUrl).searchParams.get('key'), serverKey)
    assert.equal(new URL(upstreamUrl).searchParams.has('__mappls_path'), false)
    assert.equal(upstreamHeaders.get('x-mappls-key'), serverKey)
    assert.equal(response.statusCode, 200)
    assert.equal(response.body.includes(serverKey), false)
    assert.match(response.body, /key=browser-proxy/)
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.MAPPLS_SERVER_KEY
    else process.env.MAPPLS_SERVER_KEY = previousKey
  }
})

test('A 3D scene tile is packed for the browser and kept by it; a picture is left as it is', async () => {
  const previousKey = process.env.MAPPLS_SERVER_KEY
  const previousFetch = globalThis.fetch
  process.env.MAPPLS_SERVER_KEY = 'msk_test_only_not_a_credential'
  const tile = Buffer.alloc(200_000, 'mappls scene ')
  const ask = async (path, type, encodings) => {
    globalThis.fetch = async () => new Response(tile, { status: 200, headers: { 'content-type': type, 'cache-control': 'public, max-age=31536000, immutable' } })
    const req = Readable.from([])
    Object.assign(req, { method: 'GET', url: `/api/mappls${path}?v=1&key=browser-proxy`, headers: { origin: 'http://localhost:5173', 'x-real-ip': '203.0.113.43', 'accept-encoding': encodings } })
    const res = { headers: new Map(), statusCode: 0, body: null, setHeader(n, v) { this.headers.set(n.toLowerCase(), v) }, end(b) { this.body = b } }
    await handler(req, res)
    return res
  }
  try {
    const br = await ask('/v1/tiles/scene/14/1/2.mst', 'application/octet-stream', 'gzip, br')
    assert.equal(br.headers.get('content-encoding'), 'br')
    assert.equal(br.headers.get('content-length'), br.body.byteLength)
    assert.deepEqual(brotliDecompressSync(br.body), tile)
    assert.match(br.headers.get('cache-control'), /^private.*immutable/)
    const gz = await ask('/v1/tiles/scene/14/1/2.mst', 'application/octet-stream', 'gzip')
    assert.deepEqual(gunzipSync(gz.body), tile)
    for (const plain of [await ask('/v1/tiles/scene/14/1/2.mst', 'application/octet-stream', ''), await ask('/v1/tiles/imagery/14/1/2', 'image/webp', 'gzip, br')]) {
      assert.equal(plain.headers.has('content-encoding'), false)
      assert.deepEqual(plain.body, tile)
    }
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.MAPPLS_SERVER_KEY
    else process.env.MAPPLS_SERVER_KEY = previousKey
  }
})

test('Mappls proxy rejects requests from unapproved origins', async () => {
  const previousFetch = globalThis.fetch
  globalThis.fetch = async () => {
    throw new Error('an unapproved origin must not reach Mappls')
  }

  try {
    const request = Readable.from([])
    Object.assign(request, {
      method: 'GET',
      url: '/api/mappls/v1/styles/day.json',
      headers: {
        origin: 'https://evil.example',
        referer: 'https://evil.example/',
        'x-real-ip': '203.0.113.43',
      },
    })
    const response = {
      headers: new Map(),
      statusCode: 0,
      body: '',
      setHeader(name, value) { this.headers.set(name.toLowerCase(), value) },
      end(content = '') { this.body = content.toString() },
    }

    await handler(request, response)

    assert.equal(response.statusCode, 403)
    assert.match(response.body, /origin is not allowed/)
  } finally {
    globalThis.fetch = previousFetch
  }
})

test('Hosted proxy: the hook sees the client key and can refuse; URLs carry that key back, never the server key', async () => {
  const serverKey = 'msk_test_only_not_a_credential'
  const previousKey = process.env.MAPPLS_SERVER_KEY
  const previousFetch = globalThis.fetch
  let calls = 0
  process.env.MAPPLS_SERVER_KEY = serverKey
  globalThis.fetch = async () => {
    calls++
    return new Response(JSON.stringify({ tiles: [`https://api.mappls.world/v1/tiles/base/1/2/3.mvt?key=${serverKey}`] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const run = async (key, options) => {
    const request = Readable.from([])
    Object.assign(request, {
      method: 'GET',
      url: `/api/mappls/v1/styles/day.json?key=${key}`,
      headers: { origin: 'http://localhost:5174', 'x-real-ip': '203.0.113.44', accept: 'application/json' },
    })
    const response = {
      headers: new Map(),
      statusCode: 0,
      body: '',
      setHeader(name, value) { this.headers.set(name.toLowerCase(), value) },
      end(content = '') { this.body = content.toString() },
    }
    await proxyMappls(request, response, options)
    return response
  }
  try {
    const seen = []
    const options = {
      proxyBase: (origin) => `${origin}/api/mappls`,
      placeholderFor: (key) => key ?? 'browser-proxy',
      beforeForward: (path, key) => {
        seen.push([path, key])
        return key === 'mt1.used-up' ? { status: 429, code: 'ALLOWANCE_USED_UP', message: 'Used up.' } : null
      },
    }
    const ok = await run('mt1.customer', options)
    assert.equal(ok.statusCode, 200)
    assert.match(ok.body, /http:\/\/localhost:5174\/api\/mappls\/v1\/tiles\/base\/1\/2\/3\.mvt\?key=mt1\.customer/)
    assert.equal(ok.body.includes(serverKey), false)
    const refused = await run('mt1.used-up', options)
    assert.equal(refused.statusCode, 429)
    assert.match(refused.body, /ALLOWANCE_USED_UP/)
    assert.equal(calls, 1)
    assert.deepEqual(seen, [['/v1/styles/day.json', 'mt1.customer'], ['/v1/styles/day.json', 'mt1.used-up']])
  } finally {
    globalThis.fetch = previousFetch
    if (previousKey === undefined) delete process.env.MAPPLS_SERVER_KEY
    else process.env.MAPPLS_SERVER_KEY = previousKey
  }
})

test('A key that is out of quota or refused makes way for the other, and is tried again later', async (t) => {
  const before = [process.env.MAPPLS_SERVER_KEY, process.env.MAPPLS_SERVER_KEY_BACKUP]
  process.env.MAPPLS_SERVER_KEY = 'mpk_test_main'
  process.env.MAPPLS_SERVER_KEY_BACKUP = 'mpk_test_backup'
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
  const state = { mpk_test_main: 429, mpk_test_backup: 200 }
  let asked = []
  const call = async () => {
    asked = []
    return (await withMapplsKey(async (key) => {
      asked.push(key)
      return new Response(JSON.stringify(state[key] === 429 ? { error: { details: { retryAfterS: 220000 } } } : {}), { status: state[key] })
    })).status
  }
  try {
    assert.equal(await call(), 200)
    assert.deepEqual(asked, ['mpk_test_main', 'mpk_test_backup'])
    assert.equal(await call(), 200)
    assert.deepEqual(asked, ['mpk_test_backup'], 'the used-up key is left alone')
    // The backup goes down while the main one works again.
    state.mpk_test_main = 200
    state.mpk_test_backup = 401
    t.mock.timers.tick(15 * 60_000)
    assert.equal(await call(), 200)
    assert.deepEqual(asked, ['mpk_test_main'], 'the main key is preferred once it is due back')
    state.mpk_test_main = 429
    assert.equal(await call(), 401, 'with both down, the answer is passed on')
    await call()
    assert.equal(asked.length, 1, 'with both resting, only one is asked')
  } finally {
    for (const [k, v] of [['MAPPLS_SERVER_KEY', before[0]], ['MAPPLS_SERVER_KEY_BACKUP', before[1]]]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  }
})
