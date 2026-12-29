// Browser end-to-end tests: each suite runs in headless Chrome against the built app and a fresh, empty API.
//
//   npm run e2e                 every suite
//   npm run e2e -- lb vymo      only these suites (file names in tests/e2e/suites, without .mjs)
//   npm run e2e -- --no-build   use the dist/ already built
//   npm run e2e -- --list       list the suites
//
// Ports: API 8788, app preview 5176, Chrome DevTools 9334 (an app or Chrome already on 5176 / 9334 is reused).
// Your own API on 8787 and its database are never touched. Results, screenshots and API logs go to test-results/e2e/.
// Chrome: found in the usual places, or set CHROME_PATH.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const SUITES = join(ROOT, 'tests/e2e/suites')
const OUT = join(ROOT, 'test-results/e2e')
const API_PORT = 8788
const APP_PORT = 5176
const CDP_PORT = 9334
const APP = `http://localhost:${APP_PORT}`

// Extra server settings some suites need (test providers and stand-ins only; no real credentials).
const EXTRA_ENV = {
  signin: { SMS_PROVIDER: 'log', GOOGLE_CLIENT_ID: 'e2e-test-client.apps.googleusercontent.com' },
  gaps2: { EMAIL_PROVIDER: 'log', VAPID_SUBJECT: 'mailto:ops@example.com' },
  gaps3: { SMS_PROVIDER: 'log', WEBHOOK_ALLOWED_HOSTS: '127.0.0.1:8799' },
  closing: { SMS_PROVIDER: 'log' },
  meetings: { WHATSAPP_PROVIDER: 'log', PUBLIC_URL: APP },
  payments: { RAZORPAY_KEY_ID: 'rzp_test_e2e', RAZORPAY_KEY_SECRET: 'e2e-secret', RAZORPAY_WEBHOOK_SECRET: 'e2e-hook', RAZORPAY_API_BASE: 'http://127.0.0.1:8797' },
}

const args = process.argv.slice(2)
const all = readdirSync(SUITES).filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort()
if (args.includes('--list')) {
  console.log(all.join('\n'))
  process.exit(0)
}
const asked = args.filter((a) => !a.startsWith('--'))
const unknown = asked.filter((a) => !all.includes(a))
if (unknown.length) {
  console.error(`No such suite: ${unknown.join(', ')}. Run with --list to see them.`)
  process.exit(2)
}
const suites = asked.length ? asked : all

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const answers = async (url) => {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok
  } catch {
    return false
  }
}
async function waitUntil(url, ms, what) {
  const t = Date.now()
  while (Date.now() - t < ms) {
    if (await answers(url)) return
    await sleep(300)
  }
  throw new Error(`${what} did not start (${url}).`)
}
const started = []
const stopAll = () => {
  for (const p of started) if (p.exitCode === null) p.kill()
}
process.on('exit', stopAll)
process.on('SIGINT', () => process.exit(130))

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH
  const places =
    process.platform === 'win32'
      ? [`${process.env.PROGRAMFILES}/Google/Chrome/Application/chrome.exe`, `${process.env['PROGRAMFILES(X86)']}/Google/Chrome/Application/chrome.exe`, `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`, `${process.env['PROGRAMFILES(X86)']}/Microsoft/Edge/Application/msedge.exe`]
      : process.platform === 'darwin'
        ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium']
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  return places.find((p) => p && existsSync(p))
}

// 1. The app, built.
if (!args.includes('--no-build')) {
  console.log('Building the app…')
  const b = spawnSync(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: ROOT, stdio: 'inherit' })
  if (b.status !== 0) process.exit(b.status ?? 1)
} else if (!existsSync(join(ROOT, 'dist/index.html'))) {
  console.error('dist/ is missing: run without --no-build.')
  process.exit(2)
}
mkdirSync(OUT, { recursive: true })

// 2. The app preview on 5176. If it stops half-way, the browser keeps showing the app from its service worker while every
// API call fails, so it is checked again before and after each suite. Its own output is in test-results/e2e/preview.log.
const previewLog = openSync(join(OUT, 'preview.log'), 'w')
async function ensureApp() {
  if (await answers(APP)) return
  const p = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(APP_PORT), '--strictPort'], { cwd: ROOT, env: { ...process.env, API_PORT: String(API_PORT) }, stdio: ['ignore', previewLog, previewLog] })
  p.on('exit', (code, signal) => console.log(`The app preview stopped (exit ${code ?? signal}). See test-results/e2e/preview.log`))
  started.push(p)
  await waitUntil(APP, 30_000, 'The app preview')
}
if (await answers(APP)) console.log(`Using the app already running on ${APP_PORT}.`)
await ensureApp()

// 3. Headless Chrome on 9334.
if (!(await answers(`http://127.0.0.1:${CDP_PORT}/json/version`))) {
  const chrome = findChrome()
  if (!chrome) {
    console.error('Chrome was not found. Install Chrome, or set CHROME_PATH.')
    process.exit(2)
  }
  const profile = join(tmpdir(), 'mithra-e2e-chrome')
  const p = spawn(chrome, ['--headless=new', `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank'], { stdio: 'ignore' })
  started.push(p)
  await waitUntil(`http://127.0.0.1:${CDP_PORT}/json/version`, 30_000, 'Chrome')
}

if (await answers(`http://localhost:${API_PORT}/api/v1/auth/status`)) {
  console.error(`Something already answers on port ${API_PORT}. Stop it: each suite needs its own fresh API there.`)
  process.exit(2)
}

// The test API is not running yet, so an answer through the app means its /api goes to some other server (say, your own
// on 8787, when an app already on 5176 was reused). The suites write data: never run them against that.
if (await answers(`${APP}/api/v1/auth/status`)) {
  console.error(`The app on ${APP_PORT} sends its API calls to another server, not to the test API on ${API_PORT}. Stop it and run again.`)
  process.exit(2)
}

// 4. Each suite against its own empty database.
const results = []
for (const suite of suites) {
  const dir = join(OUT, suite)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(join(dir, 'shots'), { recursive: true })
  const db = join(dir, 'platform.db')
  const apiLog = join(dir, 'api.log')
  const env = { ...process.env, ...EXTRA_ENV[suite], PLATFORM_DB: db, API_PORT: String(API_PORT), MAPPLS_PROXY_ALLOWED_ORIGINS: APP, MAPPLS_PROXY_RATE_LIMIT: '5000', E2E_API_LOG: apiLog }
  const logFd = openSync(apiLog, 'w')
  const api = spawn(process.execPath, ['--env-file-if-exists=.env', 'server/index.ts'], { cwd: ROOT, env, stdio: ['ignore', logFd, logFd] })
  started.push(api)
  let apiStopped = null
  api.on('exit', (code, signal) => (apiStopped ??= `exit ${code ?? signal}`))
  const t0 = Date.now()
  let line = ''
  let output = ''
  try {
    await ensureApp()
    await waitUntil(`http://localhost:${API_PORT}/api/v1/auth/status`, 20_000, 'The API')
    process.stdout.write(`\n===== ${suite}\n`)
    const run = spawn(process.execPath, [join(SUITES, `${suite}.mjs`), join(dir, 'shots')], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] })
    const timer = setTimeout(() => run.kill(), 15 * 60_000)
    const onData = (d) => {
      const s = d.toString()
      output += s
      // Passing checks go to the file only; failures and the summary are shown.
      for (const l of s.split('\n')) if (l.trim() && !l.startsWith('PASS')) process.stdout.write(l + '\n')
    }
    run.stdout.on('data', onData)
    run.stderr.on('data', onData)
    const code = await new Promise((r) => run.on('close', r))
    clearTimeout(timer)
    line = [...output.matchAll(/(\d+) passed, (\d+) failed(?:, \d+ skipped)?/g)].pop()?.[0] ?? ''
    if (!line) line = `did not finish (exit ${code})`
    if (apiStopped) line = `the API stopped during this suite (${apiStopped}), so its result means nothing: see api.log`
    if (!(await answers(APP))) line = 'the app preview stopped during this suite, so its result means nothing'
  } catch (e) {
    line = `could not start: ${e.message}`
  } finally {
    api.kill()
    await new Promise((r) => (api.exitCode !== null ? r() : api.on('close', r)))
    writeFileSync(join(dir, 'output.txt'), output)
  }
  const m = line.match(/(\d+) passed, (\d+) failed(?:, (\d+) skipped)?/)
  results.push({ suite, passed: m ? Number(m[1]) : 0, failed: m ? Number(m[2]) : 1, skipped: m?.[3] ? Number(m[3]) : 0, note: m ? '' : line, seconds: Math.round((Date.now() - t0) / 1000) })
}

// 5. Summary.
console.log('\n===== Summary')
for (const r of results) console.log(`${r.failed ? 'FAIL' : 'ok  '} ${r.suite.padEnd(12)} ${String(r.passed).padStart(3)} passed, ${r.failed} failed${r.skipped ? `, ${r.skipped} skipped (map quota)` : ''}${r.note ? ` (${r.note})` : ''}  ${r.seconds}s`)
const failed = results.filter((r) => r.failed)
console.log(`\n${results.length - failed.length} of ${results.length} suites passed. Screenshots, output and API logs: test-results/e2e/<suite>/`)
writeFileSync(join(OUT, 'summary.json'), JSON.stringify(results, null, 2))
stopAll()
process.exit(failed.length ? 1 : 0)
