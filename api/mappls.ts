import { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'

const MAPPLS_ORIGIN = 'https://api.mappls.world'
const PROXY_PREFIX = '/api/mappls'
const PLACEHOLDER_KEY = 'browser-proxy'
const MAX_REQUEST_BYTES = 64 * 1024
const RATE_WINDOW_MS = 60_000
const RATE_LIMIT = 240

const defaultAllowedOrigins = [
  'https://mithra-mapplworld.vercel.app',
  'https://mithra-jagathishkumar.vercel.app',
  'https://localhost',
  'capacitor://localhost',
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:4173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5174',
  'http://127.0.0.1:4173',
]

const allowedGetPrefixes = [
  '/v1/styles/',
  '/v1/tiles/',
  '/v1/fonts/',
  '/v1/sprites/',
  '/v1/features/',
  '/v1/search/',
  '/v1/geocode',
  '/v1/reverse',
  '/v1/config',
  '/v1/health',
]

const allowedPostPaths = new Set([
  '/v1/routes',
  '/v1/routes/optimize',
  '/v1/matrix',
  '/v1/isochrone',
])

const requestCounts = new Map<string, { startedAt: number; count: number }>()

function normalizeOrigin(value: string): string | null {
  try {
    const url = new URL(value)
    return url.origin === 'null' ? `${url.protocol}//${url.host}` : url.origin
  } catch {
    return null
  }
}

function getAllowedOrigins(): Set<string> {
  const configured = process.env.MAPPLS_PROXY_ALLOWED_ORIGINS?.split(',').map((item) => item.trim()).filter(Boolean) ?? []
  return new Set([...defaultAllowedOrigins, ...configured].map((origin) => normalizeOrigin(origin)).filter((origin): origin is string => !!origin))
}

function requestOrigin(req: IncomingMessage): string | null {
  const originHeader = req.headers.origin
  const refererHeader = req.headers.referer
  const origin = typeof originHeader === 'string' ? normalizeOrigin(originHeader) : null
  const refererOrigin = typeof refererHeader === 'string' ? normalizeOrigin(refererHeader) : null
  if (origin && refererOrigin && origin !== refererOrigin) return null
  return origin ?? refererOrigin
}

function setCorsHeaders(res: ServerResponse, origin: string): void {
  res.setHeader('Access-Control-Allow-Origin', origin)
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Accept, Content-Type, X-Mappls-Key, X-Mappls-Device, Accept-Language')
  res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, X-Mappls-Status, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After')
  res.setHeader('Access-Control-Max-Age', '600')
  res.setHeader('Vary', 'Origin')
}

function sendJson(res: ServerResponse, status: number, code: string, message: string, retryAfter?: number): void {
  const requestId = `mithra-proxy-${Date.now().toString(36)}`
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.setHeader('X-Content-Type-Options', 'nosniff')
  if (retryAfter !== undefined) res.setHeader('Retry-After', String(retryAfter))
  res.end(JSON.stringify({ error: { code, message }, requestId }))
}

function clientIp(req: IncomingMessage): string | null {
  const realIp = req.headers['x-real-ip']
  if (typeof realIp === 'string' && realIp.trim()) return realIp.trim()
  const forwarded = req.headers['x-forwarded-for']
  return typeof forwarded === 'string' ? forwarded.split(',')[0].trim() || null : null
}

function rateLimitRetryAfter(ip: string, now: number): number | null {
  for (const [key, bucket] of requestCounts) {
    if (now - bucket.startedAt >= RATE_WINDOW_MS) requestCounts.delete(key)
  }
  const bucket = requestCounts.get(ip)
  if (!bucket || now - bucket.startedAt >= RATE_WINDOW_MS) {
    requestCounts.set(ip, { startedAt: now, count: 1 })
    if (requestCounts.size > 10_000) {
      const oldest = [...requestCounts.entries()].sort((a, b) => a[1].startedAt - b[1].startedAt)
      for (const [key] of oldest.slice(0, requestCounts.size - 10_000)) requestCounts.delete(key)
    }
    return null
  }
  if (bucket.count >= RATE_LIMIT) return Math.max(1, Math.ceil((bucket.startedAt + RATE_WINDOW_MS - now) / 1000))
  bucket.count += 1
  return null
}

export function isAllowedMapplsRequest(path: string, method: string): boolean {
  if (method === 'GET') {
    return allowedGetPrefixes.some((prefix) => prefix.endsWith('/')
      ? path.startsWith(prefix)
      : path === prefix || path.startsWith(`${prefix}/`))
  }
  return method === 'POST' && allowedPostPaths.has(path)
}

function rewriteValue(value: unknown, proxyBase: string): unknown {
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, proxyBase))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteValue(item, proxyBase)]))
  }
  if (typeof value !== 'string') return value
  return rewriteMapplsUrls(value, proxyBase)
}

export function rewriteMapplsUrls(value: string, proxyBase: string): string {
  return value
    .replace(/https?:\/\/api\.mappls\.world(?=\/v1(?:\/|[?#]|$))/gi, proxyBase)
    .replace(/(^|[\s"'(])\/v1\//g, `$1${proxyBase}/v1/`)
    .replace(/([?&]key=)[^&#\s"'<>}]*/gi, `$1${PLACEHOLDER_KEY}`)
}

export function sanitizeMapplsResponse(content: string, serverKey: string, proxyBase: string): string {
  const redacted = content
    .split(serverKey).join(PLACEHOLDER_KEY)
    .split(encodeURIComponent(serverKey)).join(PLACEHOLDER_KEY)
  try {
    return JSON.stringify(rewriteValue(JSON.parse(redacted) as unknown, proxyBase))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return rewriteMapplsUrls(redacted, proxyBase)
  }
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += part.byteLength
    if (total > MAX_REQUEST_BYTES) throw new RangeError('request body too large')
    chunks.push(part)
  }
  return Buffer.concat(chunks)
}

function getProxyBase(): string {
  const configured = process.env.MAPPLS_PROXY_PUBLIC_BASE?.trim() || 'https://mithra-mapplworld.vercel.app'
  const origin = normalizeOrigin(configured)
  if (!origin || !origin.startsWith('https://')) throw new Error('MAPPLS_PROXY_PUBLIC_BASE must be an HTTPS origin.')
  return `${origin}${PROXY_PREFIX}`
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const origin = requestOrigin(req)
  if (!origin || !getAllowedOrigins().has(origin)) {
    sendJson(res, 403, 'forbidden', 'This app origin is not allowed to use the Mappls proxy.')
    return
  }
  setCorsHeaders(res, origin)

  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.end()
    return
  }

  const method = req.method ?? ''
  if (method !== 'GET' && method !== 'POST') {
    sendJson(res, 405, 'bad_request', 'This Mappls proxy method is not allowed.')
    return
  }

  const ip = clientIp(req)
  if (!ip) {
    sendJson(res, 503, 'unavailable', 'The proxy could not identify the client for rate limiting.')
    return
  }
  const retryAfter = rateLimitRetryAfter(ip, Date.now())
  if (retryAfter !== null) {
    sendJson(res, 429, 'rate_limited', 'Too many map requests. Please wait before trying again.', retryAfter)
    return
  }

  const serverKey = process.env.MAPPLS_SERVER_KEY?.trim()
  if (!serverKey || (!serverKey.startsWith('mpk_') && !serverKey.startsWith('msk_'))) {
    sendJson(res, 503, 'unavailable', 'The server-side Mappls key is not configured.')
    return
  }

  let requestUrl: URL
  try {
    requestUrl = new URL(req.url ?? '/', origin)
  } catch {
    sendJson(res, 400, 'bad_request', 'The Mappls proxy URL is invalid.')
    return
  }
  if (requestUrl.pathname !== PROXY_PREFIX && !requestUrl.pathname.startsWith(`${PROXY_PREFIX}/`)) {
    sendJson(res, 404, 'not_found', 'No such Mappls proxy endpoint.')
    return
  }

  const rewrittenPaths = requestUrl.searchParams.getAll('__mappls_path')
  if (rewrittenPaths.length > 1) {
    sendJson(res, 400, 'bad_request', 'The Mappls proxy path is ambiguous.')
    return
  }
  const routePath = rewrittenPaths[0] ?? requestUrl.pathname.slice(PROXY_PREFIX.length)
  const path = routePath.startsWith('/') ? routePath : `/${routePath}`
  let decodedPath: string
  try {
    decodedPath = decodeURIComponent(path)
  } catch {
    sendJson(res, 400, 'bad_request', 'The Mappls proxy path is invalid.')
    return
  }
  if (
    !decodedPath.startsWith('/')
    || decodedPath.includes('\\')
    || decodedPath.split('/').slice(1).some((part) => part === '' || part === '.' || part === '..')
    || !isAllowedMapplsRequest(decodedPath, method)
  ) {
    sendJson(res, 404, 'not_found', 'This Mappls endpoint is not available through the proxy.')
    return
  }
  if ((requestUrl.search ?? '').length > 8192) {
    sendJson(res, 400, 'bad_request', 'The Mappls proxy query is too large.')
    return
  }

  let body: Buffer | undefined
  if (method === 'POST') {
    const contentType = req.headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
    if (contentType !== 'application/json') {
      sendJson(res, 415, 'bad_request', 'Mappls proxy POST requests must use JSON.')
      return
    }
    const contentLength = Number(req.headers['content-length'] ?? 0)
    if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
      sendJson(res, 413, 'bad_request', 'The Mappls proxy request body is too large.')
      return
    }
    try {
      body = await readRequestBody(req)
    } catch (error) {
      if (!(error instanceof RangeError)) throw error
      sendJson(res, 413, 'bad_request', 'The Mappls proxy request body is too large.')
      return
    }
  }

  const upstreamUrl = new URL(path, MAPPLS_ORIGIN)
  requestUrl.searchParams.forEach((value, key) => {
    if (key.toLowerCase() !== 'key' && key.toLowerCase() !== '__mappls_path') upstreamUrl.searchParams.append(key, value)
  })
  upstreamUrl.searchParams.set('key', serverKey)

  const headers = new Headers({
    Accept: req.headers.accept ?? 'application/json, */*',
    'X-Mappls-Key': serverKey,
    Origin: origin,
    Referer: `${origin}/`,
  })
  for (const name of ['accept-language', 'x-mappls-device', 'content-type'] as const) {
    const value = req.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await fetch(upstreamUrl, {
      method,
      headers,
      body,
      redirect: 'manual',
      signal: AbortSignal.timeout(35_000),
    })
  } catch (error) {
    console.error('Mappls proxy upstream request failed', error instanceof Error ? error.name : 'unknown error')
    sendJson(res, 502, 'unavailable', 'Mappls could not be reached. Please try again.')
    return
  }

  if (upstream.status >= 300 && upstream.status < 400) {
    sendJson(res, 502, 'unavailable', 'Mappls returned an unexpected redirect.')
    return
  }

  const responseHeaders = new Headers()
  for (const name of ['content-type', 'x-request-id', 'x-mappls-status', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']) {
    const value = upstream.headers.get(name)
    if (value) responseHeaders.set(name, value)
  }
  responseHeaders.set('Cache-Control', method === 'GET' && upstream.ok ? 'private, max-age=30' : 'no-store')
  responseHeaders.set('X-Content-Type-Options', 'nosniff')
  responseHeaders.set('Vary', 'Origin')
  for (const [name, value] of responseHeaders) res.setHeader(name, value)

  const responseBuffer = Buffer.from(await upstream.arrayBuffer())
  const contentType = upstream.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.startsWith('text/')) {
    const proxyBase = getProxyBase()
    const content = sanitizeMapplsResponse(responseBuffer.toString('utf8'), serverKey, proxyBase)
    res.setHeader('Content-Length', Buffer.byteLength(content))
    res.statusCode = upstream.status
    res.end(content)
    return
  }
  if (responseBuffer.includes(serverKey) || responseBuffer.includes(encodeURIComponent(serverKey))) {
    sendJson(res, 502, 'unavailable', 'Mappls returned a response that could not be safely proxied.')
    return
  }
  res.setHeader('Content-Length', responseBuffer.byteLength)
  res.statusCode = upstream.status
  res.end(responseBuffer)
}
