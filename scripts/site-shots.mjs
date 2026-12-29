/**
 * Takes the website's map pictures from the live Mappls World maps: each industry's day on a phone, and the large maps
 * of the front page (src/website/shots/phone-*.webp and map-*.webp).
 *
 *   npm run build && node --env-file=.env scripts/site-shots.mjs [fmcg map-route …]
 *
 * It seeds the demo organisations into a new temporary database and removes it afterwards; server/data is never opened.
 * It uses the project's Mappls World quota. A picture is only saved when the map has really been drawn.
 */
import { spawn, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const USERS = { microfinance: 'mfi.fo1', fmcg: 'fmcg.fo1', service: 'svc.fo1', delivery: 'dlv.fo1', inspection: 'ins.fo1', pharma: 'pha.fo1', security: 'sec.fo1' }
/** Front page maps: who is signed in, the page, what is pressed first, and which map is photographed. */
const SCENES = {
  'map-customers': { user: 'mfi.fo1', path: '/map', press: ['Whole branch'], map: 'Customer map', size: [1060, 860] },
  'map-reach': { user: 'mfi.fo1', path: '/map', press: ['Reachable in'], map: 'Customer map', size: [1480, 860] },
  'map-route': { user: 'mfi.fo1', path: '/planner', press: ['Optimise visit order'], map: 'Visit plan map', size: [1460, 780] },
  'map-drive': { user: 'mfi.fo1', path: '/planner', press: ['Optimise visit order', 'mmersive'], map: 'Visit plan map', size: [1460, 780] },
  'map-team': { user: 'mfi.bm1', path: '/manager', press: [], map: 'Branch map', size: [1480, 900] },
  'phone-drive': { user: 'mfi.fo1', path: '/planner', press: ['Optimise visit order', 'mmersive'], map: 'Visit plan map', size: [390, 844] },
}
const SHOTS = { ...Object.fromEntries(Object.entries(USERS).map(([k, user]) => [`phone-${k}`, { user, path: '/work/map', press: [], size: [390, 844] }])), ...SCENES }
const chosen = process.argv.slice(2).length ? process.argv.slice(2).map((c) => (USERS[c] ? `phone-${c}` : c)) : Object.keys(SHOTS)
const unknown = chosen.filter((c) => !SHOTS[c])
if (unknown.length) throw new Error(`Unknown: ${unknown.join(', ')}. Choose from ${Object.keys(SHOTS).join(', ')}.`)

const dir = mkdtempSync(join(tmpdir(), 'mithra-shots-'))
const port = 20000 + (process.pid % 10000)
const base = `http://127.0.0.1:${port}`
const password = randomBytes(12).toString('hex')
const env = { ...process.env, PLATFORM_DB: join(dir, 'demo.db'), MITHRA_DEMO_PASSWORD: password, API_PORT: String(port), SERVE_WEB: '1', MAPPLS_PROXY_ALLOWED_ORIGINS: base, MAPPLS_PROXY_RATE_LIMIT: '5000' }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const until = async (f, tries, what) => { for (let i = 0; i < tries; i++) { const v = await f().catch(() => null); if (v) return v; await sleep(250) } if (what) throw new Error(what); return null }

const running = []
let saved = 0
let closeChrome = async () => {}
try {
  const seed = spawnSync('node', ['server/seed/cli.ts'], { env, encoding: 'utf8' })
  if (seed.status !== 0) throw new Error(`The demo data could not be made.\n${seed.stderr}`)
  running.push(spawn('node', ['server/index.ts'], { env, stdio: 'ignore' }))
  running.push(spawn(process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', `--remote-debugging-port=${port + 10000}`, `--user-data-dir=${join(dir, 'chrome')}`, '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' }))
  await until(() => fetch(`${base}/api/health`).then((r) => r.ok), 60, 'The server did not start.')
  const tab = await until(() => fetch(`http://127.0.0.1:${port + 10000}/json/list`).then((r) => r.json()).then((l) => l.find((x) => x.type === 'page')), 60, 'Chrome did not start.')
  const ws = new WebSocket(tab.webSocketDebuggerUrl)
  await new Promise((r) => ws.addEventListener('open', r))
  let id = 0
  const waiting = new Map()
  let refused = 0
  const loading = new Set()
  let lastLoad = 0
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data)
    waiting.get(d.id)?.(d.result)
    if (d.method === 'Network.requestWillBeSent' && d.params.request.url.includes('/api/mappls/')) { loading.add(d.params.requestId); lastLoad = Date.now() }
    if ((d.method === 'Network.loadingFinished' || d.method === 'Network.loadingFailed') && loading.delete(d.params.requestId)) lastLoad = Date.now()
    if (d.method === 'Network.responseReceived' && d.params.response.url.includes('/api/mappls/') && d.params.response.status >= 400) refused = d.params.response.status
  })
  const send = (method, params = {}) => new Promise((r) => { waiting.set(++id, r); ws.send(JSON.stringify({ id, method, params })) })
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value
  closeChrome = () => Promise.race([send('Browser.close'), sleep(2000)])
  await send('Network.enable')
  /** Until the map has asked for nothing new for a moment: tiles, labels and pins are there. */
  const drawn = async () => { await sleep(1500); await until(async () => !loading.size && Date.now() - lastLoad > 1500, 60); await sleep(700) }
  for (const name of chosen) {
    const { user, path, press, map, size: [width, height] } = SHOTS[name]
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: width < 700 ? 2 : 1.5, mobile: width < 700 })
    await send('Page.navigate', { url: `${base}/signin` })
    await sleep(800)
    const ok = await js(`fetch('/api/v1/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: ${JSON.stringify(JSON.stringify({ username: user, password }))} }).then(r => r.ok ? r.json() : null).then(s => { if (!s) return false; localStorage.clear(); localStorage.setItem('mithra.session.v1', JSON.stringify(s)); return true })`)
    if (!ok) { console.log(`${name}: could not sign in`); continue }
    refused = 0
    loading.clear()
    await send('Page.navigate', { url: `${base}${path}` })
    const canvas = await until(() => js(`!!document.querySelector('main canvas')`), 40)
    await drawn()
    let missing = ''
    for (const text of press) {
      const done = await until(() => js(`(() => { const b = [...document.querySelectorAll('main button')].find(x => x.textContent.includes(${JSON.stringify(text)}) && !x.disabled); b?.click(); return !!b })()`), 24)
      if (!done) missing = text
      await drawn()
    }
    if (missing) { console.log(`${name}: not saved, there is no “${missing}” button`); continue }
    // The map itself, with the controls drawn over it; on a phone, the screen from its header down.
    const box = await js(`(() => {
      const named = ${JSON.stringify(map ?? '')} && document.querySelector('[aria-label="${map}"]')
      const el = named || document.querySelector('main canvas').closest('.rounded-2xl') || document.querySelector('main canvas')
      const bar = innerWidth < 700 ? document.querySelector('header')?.getBoundingClientRect().height ?? 0 : 0
      el.style.scrollMarginTop = bar + 'px'
      el.scrollIntoView({ block: 'start', behavior: 'instant' })
      const r = el.getBoundingClientRect()
      return { x: Math.max(0, r.x), y: Math.max(0, r.y), width: Math.min(r.width, innerWidth), height: Math.min(r.bottom, innerHeight) - Math.max(0, r.y), top: scrollY }
    })()`)
    await drawn()
    if (refused || !canvas) { console.log(`${name}: not saved, ${refused === 429 ? 'the Mappls World quota is used up' : refused ? `the maps answered ${refused}` : 'no map was drawn'}`); continue }
    const shot = await send('Page.captureScreenshot', { format: 'webp', quality: 86, ...(width < 700 ? {} : { clip: { x: box.x, y: box.y + box.top, width: box.width, height: box.height, scale: 1 } }) })
    writeFileSync(`src/website/shots/${name}.webp`, Buffer.from(shot.data, 'base64'))
    saved++
    console.log(`${name}: saved`)
  }
} finally {
  await closeChrome()
  for (const p of running) p.kill()
  // Windows lets go of the browser's files a moment after it closes.
  const gone = await until(async () => { rmSync(dir, { recursive: true, force: true }); return true }, 60)
  if (!gone) console.log(`Could not remove ${dir}`)
}
console.log(`${saved} of ${chosen.length} saved. Look at each one before building the site.`)
process.exit(saved === chosen.length ? 0 : 1)
