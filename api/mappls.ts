import { Buffer } from 'node:buffer'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { promisify } from 'node:util'
import { brotliCompress, constants, gzip } from 'node:zlib'

const MAPPLS_ORIGIN = 'https://api.mappls.world'
const PROXY_PREFIX = '/api/mappls'
const PLACEHOLDER_KEY = 'browser-proxy'
const MAX_REQUEST_BYTES = 64 * 1024
const RATE_WINDOW_MS = 60_000
// Map requests per client address per minute. A deployment can change it with MAPPLS_PROXY_RATE_LIMIT; the browser
// tests raise it, because every page they open draws a map from the same address.
// One 3D view asks for a few hundred tiles as it opens, and more as the camera travels.
const DEFAULT_RATE_LIMIT = 1500
const rateLimit = () => {
  const n = Number(process.env.MAPPLS_PROXY_RATE_LIMIT)
  return Number.isInteger(n) && n > 0 ? n : DEFAULT_RATE_LIMIT
}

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
  '/v1/immersive/',
  '/v1/models',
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

/** The server's Mappls keys in order of preference: the main one, then the backup. */
export function mapplsKeys(): string[] {
  const keys = [process.env.MAPPLS_SERVER_KEY, process.env.MAPPLS_SERVER_KEY_BACKUP].map((k) => k?.trim() ?? '')
  return [...new Set(keys.filter((k) => /^(mpk|msk)_/.test(k)))]
}

/** A failed key is left alone for a while, then tried again, so the main key returns by itself when its quota renews. */
const MAX_REST_MS = 15 * 60_000
const restingUntil = new Map<string, number>()

async function restMs(r: Response): Promise<number> {
  const body = (await r.clone().json().catch(() => null)) as { error?: { details?: { retryAfterS?: unknown } } } | null
  const seconds = Number(body?.error?.details?.retryAfterS ?? r.headers.get('retry-after'))
  return Math.min(MAX_REST_MS, Math.max(1000, (Number.isFinite(seconds) && seconds > 0 ? seconds : 60) * 1000))
}

/**
 * Sends one Mappls request with the first key that works. A key that is out of quota or refused (401, 402, 403, 429)
 * makes way for the other; when neither works, the last answer is returned as it came.
 */
export async function withMapplsKey(send: (key: string) => Promise<Response>): Promise<Response> {
  const keys = mapplsKeys()
  if (!keys.length) throw new Error('No Mappls server key is configured.')
  const until = (k: string) => restingUntil.get(k) ?? 0
  const ready = keys.filter((k) => until(k) <= Date.now())
  // With every key resting, ask only the one that is due back first.
  const order = ready.length ? ready : [keys.reduce((a, b) => (until(b) < until(a) ? b : a))]
  let answer: Response | undefined
  for (const key of order) {
    answer = await send(key)
    if (![401, 402, 403, 429].includes(answer.status)) {
      restingUntil.delete(key)
      return answer
    }
    // 403 can be about this one endpoint, so the key is not rested for it.
    if (answer.status !== 403) restingUntil.set(key, Date.now() + (await restMs(answer)))
  }
  return answer!
}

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
  res.setHeader('Access-Control-Expose-Headers', 'X-Request-Id, X-Mappls-Status, X-Mappls-Max-Zoom, X-RateLimit-Limit, X-RateLimit-Remaining, X-RateLimit-Reset, Retry-After')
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
  if (bucket.count >= rateLimit()) return Math.max(1, Math.ceil((bucket.startedAt + RATE_WINDOW_MS - now) / 1000))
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

const brotli = promisify(brotliCompress)
const gzipped = promisify(gzip)

/**
 * Packs a tile again for the way to the browser: `fetch` unpacked it, and a 3D scene tile is 8 MB unpacked against
 * 1.5 MB packed (hosts such as Vercel refuse answers over 4.5 MB). Pictures are packed already and stay as they are.
 */
async function pack(body: Buffer, contentType: string, accepts: string): Promise<{ body: Buffer; encoding: 'br' | 'gzip' | null }> {
  if (body.byteLength < 16 * 1024 || contentType.startsWith('image/')) return { body, encoding: null }
  if (/\bbr\b/.test(accepts)) return { body: await brotli(body, { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } }), encoding: 'br' }
  if (/\bgzip\b/.test(accepts)) return { body: await gzipped(body, { level: 5 }), encoding: 'gzip' }
  return { body, encoding: null }
}

function rewriteValue(value: unknown, proxyBase: string, placeholder: string): unknown {
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, proxyBase, placeholder))
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, rewriteValue(item, proxyBase, placeholder)]))
  }
  if (typeof value !== 'string') return value
  return rewriteMapplsUrls(value, proxyBase, placeholder)
}

/** `placeholder` replaces any key in URLs: the browser placeholder, or (MITHRA server) the caller's map token. */
export function rewriteMapplsUrls(value: string, proxyBase: string, placeholder = PLACEHOLDER_KEY): string {
  return value
    .replace(/https?:\/\/api\.mappls\.world(?=\/v1(?:\/|[?#]|$))/gi, proxyBase)
    .replace(/(^|[\s"'(])\/v1\//g, `$1${proxyBase}/v1/`)
    .replace(/([?&]key=)[^&#\s"'<>}]*/gi, `$1${placeholder}`)
}

export function sanitizeMapplsResponse(content: string, serverKey: string, proxyBase: string, placeholder = PLACEHOLDER_KEY): string {
  const redacted = content
    .split(serverKey).join(placeholder)
    .split(encodeURIComponent(serverKey)).join(placeholder)
  try {
    return JSON.stringify(rewriteValue(JSON.parse(redacted) as unknown, proxyBase, placeholder))
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return rewriteMapplsUrls(redacted, proxyBase, placeholder)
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

/**
 * Options for hosting the proxy elsewhere (the MITHRA server, which meters each call per customer):
 * - proxyBase: the absolute base that URLs in responses are rewritten to (default: MAPPLS_PROXY_PUBLIC_BASE)
 * - beforeForward: called once a request is known to be allowed; return an error to refuse it (e.g. allowance used up)
 * - placeholderFor: the key written back into URLs in responses, so follow-up requests (tiles) carry it too
 */
export type ProxyOptions = {
  proxyBase?: (origin: string) => string
  beforeForward?: (path: string, clientKey: string | null) => { status: number; code: string; message: string } | null
  placeholderFor?: (clientKey: string | null) => string
}

function clientKeyOf(req: IncomingMessage, url: URL): string | null {
  const header = req.headers['x-mappls-key']
  return url.searchParams.get('key') ?? (typeof header === 'string' ? header : null)
}

export default function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  return proxyMappls(req, res)
}

export async function proxyMappls(req: IncomingMessage, res: ServerResponse, options: ProxyOptions = {}): Promise<void> {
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

  const serverKeys = mapplsKeys()
  if (!serverKeys.length) {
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

  const clientKey = clientKeyOf(req, requestUrl)
  const refusal = options.beforeForward?.(decodedPath, clientKey)
  if (refusal) {
    sendJson(res, refusal.status, refusal.code, refusal.message)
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

  const headers = new Headers({
    Accept: req.headers.accept ?? 'application/json, */*',
    Origin: origin,
    Referer: `${origin}/`,
  })
  for (const name of ['accept-language', 'x-mappls-device', 'content-type'] as const) {
    const value = req.headers[name]
    if (typeof value === 'string') headers.set(name, value)
  }

  let upstream: Response
  try {
    upstream = await withMapplsKey((key) => {
      upstreamUrl.searchParams.set('key', key)
      headers.set('X-Mappls-Key', key)
      return fetch(upstreamUrl, { method, headers, body, redirect: 'manual', signal: AbortSignal.timeout(35_000) })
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
  for (const name of ['content-type', 'x-request-id', 'x-mappls-status', 'x-mappls-max-zoom', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after']) {
    const value = upstream.headers.get(name)
    if (value) responseHeaders.set(name, value)
  }
  // A tile or model asked for by its version never changes, so the browser keeps it: a second look costs no quota.
  const immutable = /^\/v1\/(tiles|models)\//.test(decodedPath) && /\bimmutable\b/.test(upstream.headers.get('cache-control') ?? '')
  responseHeaders.set('Cache-Control', method !== 'GET' || !upstream.ok ? 'no-store' : immutable ? 'private, max-age=604800, immutable' : 'private, max-age=30')
  responseHeaders.set('X-Content-Type-Options', 'nosniff')
  responseHeaders.set('Vary', 'Origin')
  for (const [name, value] of responseHeaders) res.setHeader(name, value)

  const responseBuffer = Buffer.from(await upstream.arrayBuffer())
  const contentType = upstream.headers.get('content-type') ?? ''
  if (contentType.includes('json') || contentType.startsWith('text/')) {
    const proxyBase = options.proxyBase ? options.proxyBase(origin) : getProxyBase()
    const placeholder = options.placeholderFor?.(clientKey) ?? PLACEHOLDER_KEY
    const content = serverKeys.reduce((text, key) => sanitizeMapplsResponse(text, key, proxyBase, placeholder), responseBuffer.toString('utf8'))
    res.setHeader('Content-Length', Buffer.byteLength(content))
    res.statusCode = upstream.status
    res.end(content)
    return
  }
  if (serverKeys.some((key) => responseBuffer.includes(key) || responseBuffer.includes(encodeURIComponent(key)))) {
    sendJson(res, 502, 'unavailable', 'Mappls returned a response that could not be safely proxied.')
    return
  }
  const packed = await pack(responseBuffer, contentType, String(req.headers['accept-encoding'] ?? ''))
  if (packed.encoding) res.setHeader('Content-Encoding', packed.encoding)
  res.setHeader('Vary', 'Origin, Accept-Encoding')
  res.setHeader('Content-Length', packed.body.byteLength)
  res.statusCode = upstream.status
  res.end(packed.body)
}
