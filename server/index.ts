/**
 * MITHRA backend: a small API that keeps provider credentials off the browser.
 * Run with: npm run api   (Node 24 runs this TypeScript file directly)
 * The Vite dev server and `vite preview` proxy /api to it (see vite.config.ts).
 * Hosted: `npm start` (--serve-web) also serves the built web app from dist/, so one process is the whole site.
 */
import { connectorBodies, runDuePulls } from './platform/connectors.ts'
import { runWritebacks } from './platform/connectorWriteback.ts'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod/v4'
import { AiError, extractVisitReport, phraseBriefing, readConfig } from './ai.ts'
import { platformRouter } from './platform/routes.ts'
import { needsSetup, requireAuth } from './platform/auth.ts'
import { PlatformError, syncIndexes } from './platform/registry.ts'
import { assertTenantUsable, ensureBilling, listTenants, mapplsMetric, meter, UNATTRIBUTED, verifyMapToken } from './platform/billing.ts'
import { sweepAutomations } from './platform/automation.ts'
import { sweepPlaces } from './platform/geofence.ts'
import { sweepOrphanFiles } from './platform/files.ts'
import { runOutbox } from './platform/channels.ts'
import { runWebhooks } from './platform/webhooks.ts'
import { razorpayWebhook } from './platform/payments.ts'
import { sweepReportSchedules } from './platform/reports.ts'
import { asTenant, currentActor, PLATFORM_TENANT, tenantId } from './platform/db.ts'
import { proxyMappls } from '../api/mappls.ts'
import { AUDIO_TYPES, SARVAM_LLM, sarvamReady, transcribe } from './sarvam.ts'

const PORT = Number(process.env.API_PORT ?? 8787)
// `npm run api:lan` (--lan) listens on every interface so the Android app on the same Wi-Fi can reach it.
const HOST = process.env.API_HOST ?? (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1')
// --serve-web (npm start): serve the built web app too. WEB_DIR overrides where it is (default dist/).
const WEB_DIR = process.argv.includes('--serve-web') || process.env.SERVE_WEB === '1' ? resolve(process.env.WEB_DIR ?? 'dist') : null
/**
 * Which proxies' X-Forwarded-For to believe when working out a client's address (sign-in throttles, SMS limits,
 * Mappls rate limits). Default: only this computer's, which is the Vite proxy in development. Behind an HTTPS proxy
 * on another machine or container, set TRUST_PROXY to its address range (e.g. 10.0.0.0/8) or the number of hops.
 */
const TRUST_PROXY: string | number = /^\d+$/.test(process.env.TRUST_PROXY ?? '') ? Number(process.env.TRUST_PROXY) : (process.env.TRUST_PROXY || 'loopback')

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/

const VisitReportBody = z.object({
  transcript: z.string().trim().min(1).max(4000),
  today: z.string().regex(ISO_DAY),
  weekday: z.string().max(12),
  customers: z.array(z.object({ id: z.string().max(20), name: z.string().max(80), locality: z.string().max(80) })).min(1).max(200),
  selectedCustomerId: z.string().max(20).nullable(),
})

const BriefingBody = z.object({
  officerName: z.string().max(80),
  today: z.string().regex(ISO_DAY),
  facts: z.array(z.string().max(300)).max(20),
  nextVisit: z.object({ subject: z.string().max(120), reasons: z.array(z.string().max(200)).max(10) }).nullable(),
})

/**
 * Browser origins allowed to call this API across origins: the Android app's WebView (https://localhost) by default.
 * The web app needs none: Vite proxies /api, so it calls from its own origin.
 */
const CORS_ORIGINS = new Set((process.env.API_CORS_ORIGINS ?? 'https://localhost,http://localhost,capacitor://localhost').split(',').map((s) => s.trim()).filter(Boolean))

const app = express()
app.disable('x-powered-by')
app.set('trust proxy', TRUST_PROXY)
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'DENY')
  if (req.secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000')
  next()
})
app.use((req, res, next) => {
  const origin = req.headers.origin
  // Map calls answer their own preflight: the SDK sends headers of its own (X-Mappls-Key, X-Mappls-Device).
  if (origin && CORS_ORIGINS.has(origin) && !req.path.startsWith('/api/mappls/')) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, If-Match, If-None-Match')
    res.setHeader('Access-Control-Expose-Headers', 'ETag')
    res.setHeader('Access-Control-Max-Age', '600')
    if (req.method === 'OPTIONS') return void res.sendStatus(204)
  }
  next()
})
// Mappls World, metered per customer (Bible Ch.36): the app sends its map token as the SDK key; the proxy counts
// the call against that customer, then forwards it with the server's real key. Mounted before express.json so
// POST bodies reach the proxy unread.
app.use('/api/mappls', (req, res) => {
  req.url = req.originalUrl
  // The rate limit keys on the client address, as the trusted proxies (TRUST_PROXY) report it.
  req.headers['x-real-ip'] = req.ip ?? req.socket.remoteAddress ?? 'unknown'
  void proxyMappls(req, res, {
    // The Android app's pages live at https://localhost inside the phone, so its follow-up calls need this server's address.
    proxyBase: (origin) => `${CORS_ORIGINS.has(origin) ? `${req.protocol}://${req.get('host')}` : origin}/api/mappls`,
    placeholderFor: (key) => key ?? 'browser-proxy',
    beforeForward: (path, key) => {
      const metric = mapplsMetric(path)
      if (!metric) return null
      const who = verifyMapToken(key)
      try {
        if (who) assertTenantUsable(who.tenant)
        meter(who?.tenant ?? UNATTRIBUTED, metric)
        return null
      } catch (e) {
        if (e instanceof PlatformError) return { status: e.status, code: e.code, message: e.message }
        throw e
      }
    },
  }).catch((e: unknown) => {
    console.error('Mappls proxy failed', e instanceof Error ? e.name : 'unknown error')
    if (!res.headersSent) res.status(502).json({ code: 'unavailable', message: 'Mappls could not be reached.' })
  })
})

// Razorpay tells the server about paid invoices; its signature is over the raw body, so this comes before express.json.
app.post('/api/v1/webhooks/razorpay', express.raw({ type: '*/*', limit: '256kb' }), razorpayWebhook)

// Other systems send JSON, XML, CSV or Excel, and may sign the bytes as sent: these keep the raw body.
connectorBodies(app)
app.use(express.json({ limit: '256kb' }))

app.get('/api/health', (_req, res) => {
  const { provider, model } = readConfig()
  res.json({ ok: true, ai: { configured: provider !== 'none', provider, model }, speech: sarvamReady() ? { provider: 'Sarvam', model: SARVAM_LLM } : null })
})

// The AI endpoints spend the provider key: signed-in users only.
app.use('/api/ai', requireAuth)

app.post('/api/ai/visit-report', async (req, res) => {
  const body = VisitReportBody.safeParse(req.body)
  if (!body.success) return void res.status(400).json({ code: 'bad_request', message: 'The visit report request is not valid.' })
  const { report, model } = await extractVisitReport(body.data)
  meter(tenantId(), 'ai.request')
  res.json({ source: 'ai', model, report })
})

// At most 20 recordings a minute for each person.
const heardLately = new Map<string, number[]>()
function tooManyRecordings(who: string) {
  const since = Date.now() - 60_000
  const at = (heardLately.get(who) ?? []).filter((t) => t > since)
  if (at.length >= 20) return true
  heardLately.set(who, [...at, Date.now()])
  return false
}

// Speech to text for Indian languages. The recording is the raw request body and is not kept.
app.post('/api/ai/transcribe', express.raw({ type: AUDIO_TYPES, limit: '4mb' }), async (req, res) => {
  const language = String(req.query.lang ?? 'unknown')
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim()
  if (!Buffer.isBuffer(req.body) || !req.body.length || !/^([a-z]{2,3}-IN|unknown)$/.test(language))
    return void res.status(400).json({ code: 'bad_request', message: 'Send a short audio recording and a language.' })
  if (tooManyRecordings(`${tenantId()}:${currentActor().id}`)) return void res.status(429).json({ code: 'rate_limited', message: 'Too many recordings. Wait a minute, or type the report.' })
  const heard = await transcribe(req.body, type, language)
  meter(tenantId(), 'ai.request')
  res.json(heard)
})

app.post('/api/ai/briefing', async (req, res) => {
  const body = BriefingBody.safeParse(req.body)
  if (!body.success) return void res.status(400).json({ code: 'bad_request', message: 'The briefing request is not valid.' })
  const { lines, model } = await phraseBriefing(body.data)
  meter(tenantId(), 'ai.request')
  res.json({ source: 'ai', model, lines })
})

// Workmate platform core: metadata registry, generated data API, templates (see server/platform/).
app.use('/api/v1', platformRouter)

app.use('/api', (_req, res) => void res.status(404).json({ code: 'not_found', message: 'No such API endpoint.' }))

if (WEB_DIR) {
  if (!existsSync(join(WEB_DIR, 'index.html'))) throw new Error(`No built web app in ${WEB_DIR}. Run npm run build first.`)
  // Hashed bundles never change, so browsers keep them; index.html, the service worker and the manifest are always rechecked.
  app.use(
    express.static(WEB_DIR, {
      index: false,
      setHeaders: (res, path) => res.setHeader('Cache-Control', /[\\/]assets[\\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache'),
    }),
  )
  // Every other page address is the single-page app.
  app.get(/.*/, (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache')
    res.sendFile(join(WEB_DIR, 'index.html'))
  })
}

/** The 4xx status an http-errors style error (from body parsing or routing) carries, if it has one. */
function httpClientStatus(err: unknown): number | null {
  if (!err || typeof err !== 'object') return null
  const e = err as { status?: unknown; statusCode?: unknown }
  const n = typeof e.status === 'number' ? e.status : typeof e.statusCode === 'number' ? e.statusCode : null
  return n !== null && Number.isInteger(n) && n >= 400 && n < 500 ? n : null
}
const CLIENT_ERRORS: Record<number, [string, string]> = {
  400: ['bad_request', 'The request could not be read.'],
  408: ['request_timeout', 'The request took too long to arrive.'],
  411: ['length_required', 'The request needs a Content-Length.'],
  413: ['payload_too_large', 'That request is too large to accept.'],
  414: ['uri_too_long', 'The address is too long.'],
  415: ['unsupported_media_type', 'This kind of content or encoding is not supported. Send JSON as UTF-8.'],
  431: ['headers_too_large', 'The request headers are too large.'],
}

// Express 5 forwards rejected async handlers here.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AiError) return void res.status(err.status).json({ code: err.code, message: err.message })
  if (err instanceof PlatformError) return void res.status(err.status).json({ code: err.code, message: err.message, remediation: err.remediation })
  if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.parse.failed')
    return void res.status(400).json({ code: 'bad_json', message: 'Request body is not valid JSON.' })
  // Errors the HTTP layer raises about the request itself (body too large, unsupported encoding or charset, a broken
  // %-sequence in the address…) carry their own 4xx status: answer that, not "unexpected server error".
  const clientStatus = httpClientStatus(err)
  if (clientStatus) {
    const [code, message] = CLIENT_ERRORS[clientStatus] ?? ['bad_request', 'The request could not be read.']
    return void res.status(clientStatus).json({ code, message })
  }
  console.error(err)
  res.status(500).json({ code: 'server_error', message: 'Unexpected server error.' })
})

ensureBilling()

// Automations: daily schedules and missed approval deadlines are checked every half minute, per organisation.
const sweep = () => {
  for (const t of listTenants())
    if (t.tenant_id !== PLATFORM_TENANT)
      try {
        asTenant(t.tenant_id, () => {
          sweepAutomations()
          sweepPlaces()
          sweepReportSchedules()
        })
      } catch (err) {
        console.error('automation sweep failed for', t.tenant_id, err)
      }
}
setInterval(sweep, 30_000).unref()
// Abandoned photo uploads (forms never saved) are cleared once an hour.
setInterval(() => {
  for (const t of listTenants())
    if (t.tenant_id !== PLATFORM_TENANT)
      try {
        asTenant(t.tenant_id, () => sweepOrphanFiles())
      } catch (err) {
        console.error('file sweep failed for', t.tenant_id, err)
      }
}, 3_600_000).unref()
setTimeout(sweep, 2_000).unref()
// Messages queued for e-mail, SMS, WhatsApp and push (and daily digests) go out every 10 seconds.
setInterval(() => void runOutbox().catch((err: unknown) => console.error('outbox failed', err)), 10_000).unref()
// Scheduled pulls from connected systems (CRMs, loan and HR systems).
setInterval(() => void runDuePulls().catch((err: unknown) => console.error('connector pulls failed', err)), 60_000).unref()
setInterval(() => void runWritebacks().catch((err: unknown) => console.error('connector write-backs failed', err)), 10_000).unref()
// Webhooks to other systems, with their retries.
setInterval(() => void runWebhooks().catch((err: unknown) => console.error('webhooks failed', err)), 10_000).unref()

// Field indexes match the published fields (also after a database is upgraded).
syncIndexes()

const server = app.listen(PORT, HOST, () => {
  const { provider, model } = readConfig()
  console.log(`MITHRA ${WEB_DIR ? 'web app and API' : 'API'} on http://${HOST}:${PORT}  (AI: ${provider === 'none' ? 'not configured, app uses rule-based extraction' : `${provider} / ${model}`})`)
  if (needsSetup())
    console.log(
      '\nNo one can sign in yet. Open /signin on the MITHRA site in a browser on this computer to create the MITHRA operator, or on a hosted server run\n  npm run operator -- --name "Full name" --username login.name\nThen create each customer (with its admin) in the operator console.\n',
    )
})

// Node closes a connection after 5 idle seconds. An HTTPS proxy in front (Tailscale, a load balancer) keeps idle connections
// for up to 90 seconds and can send a request, such as a save, on one that was just closed. Keep them open longer than that.
server.keepAliveTimeout = 95_000
server.headersTimeout = 100_000
