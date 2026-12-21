import assert from 'node:assert/strict'
import test from 'node:test'
import { Readable } from 'node:stream'
import handler, { isAllowedMapplsRequest, sanitizeMapplsResponse } from '../api/mappls.ts'

test('Mappls proxy allows only the app read endpoints and route calculations', () => {
  assert.equal(isAllowedMapplsRequest('/v1/styles/day.json', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/tiles/base/4/5/6.mvt', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/geocode', 'GET'), true)
  assert.equal(isAllowedMapplsRequest('/v1/geocode-admin', 'GET'), false)
  assert.equal(isAllowedMapplsRequest('/v1/admin', 'GET'), false)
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
