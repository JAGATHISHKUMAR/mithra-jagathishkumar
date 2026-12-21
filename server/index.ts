/**
 * MITHRA backend: a small API that keeps provider credentials off the browser.
 * Run with: npm run api   (Node 24 runs this TypeScript file directly)
 * The Vite dev server and `vite preview` proxy /api to it (see vite.config.ts).
 */
import express, { type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod/v4'
import { AiError, extractVisitReport, phraseBriefing, readConfig } from './ai.ts'

const PORT = Number(process.env.API_PORT ?? 8787)
// `npm run api:lan` (--lan) listens on every interface so the Android app on the same Wi-Fi can reach it.
const HOST = process.env.API_HOST ?? (process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1')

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
app.use((req, res, next) => {
  const origin = req.headers.origin
  if (origin && CORS_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
    res.setHeader('Access-Control-Max-Age', '600')
    if (req.method === 'OPTIONS') return void res.sendStatus(204)
  }
  next()
})
app.use(express.json({ limit: '64kb' }))

app.get('/api/health', (_req, res) => {
  const { provider, model } = readConfig()
  res.json({ ok: true, ai: { configured: provider !== 'none', provider, model } })
})

app.post('/api/ai/visit-report', async (req, res) => {
  const body = VisitReportBody.safeParse(req.body)
  if (!body.success) return void res.status(400).json({ code: 'bad_request', message: 'The visit report request is not valid.' })
  const { report, model } = await extractVisitReport(body.data)
  res.json({ source: 'ai', model, report })
})

app.post('/api/ai/briefing', async (req, res) => {
  const body = BriefingBody.safeParse(req.body)
  if (!body.success) return void res.status(400).json({ code: 'bad_request', message: 'The briefing request is not valid.' })
  const { lines, model } = await phraseBriefing(body.data)
  res.json({ source: 'ai', model, lines })
})

app.use('/api', (_req, res) => void res.status(404).json({ code: 'not_found', message: 'No such API endpoint.' }))

// Express 5 forwards rejected async handlers here.
app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  if (err instanceof AiError) return void res.status(err.status).json({ code: err.code, message: err.message })
  if (err && typeof err === 'object' && 'type' in err && err.type === 'entity.parse.failed')
    return void res.status(400).json({ code: 'bad_json', message: 'Request body is not valid JSON.' })
  console.error(err)
  res.status(500).json({ code: 'server_error', message: 'Unexpected server error.' })
})

app.listen(PORT, HOST, () => {
  const { provider, model } = readConfig()
  console.log(`MITHRA API on http://${HOST}:${PORT}  (AI: ${provider === 'none' ? 'not configured, app uses rule-based extraction' : `${provider} / ${model}`})`)
})
