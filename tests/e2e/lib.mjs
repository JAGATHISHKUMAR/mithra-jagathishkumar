export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
/**
 * Whether the Mappls World project behind this test server has used up its quota (monthly or daily). Asked once of
 * the suite's own API proxy, which forwards to Mappls World with the server key. When it has, map checks cannot pass
 * whatever the code does: they are reported as skipped with the reason, and refused map requests are not counted
 * as console errors. Any other map failure still fails.
 */
let quotaAnswer
export async function mapQuotaUsedUp() {
  if (quotaAnswer !== undefined) return quotaAnswer
  quotaAnswer = null
  const port = process.env.API_PORT
  if (!port) return quotaAnswer
  try {
    const origin = (process.env.MAPPLS_PROXY_ALLOWED_ORIGINS ?? '').split(',')[0].trim() || 'http://localhost:5174'
    const r = await fetch(`http://127.0.0.1:${port}/api/mappls/v1/tiles/base.json?key=browser-proxy`, { headers: { Origin: origin } })
    if (r.status === 429) {
      const b = await r.json().catch(() => null)
      const wait = b?.error?.details?.retryAfterS ?? Number(r.headers.get('retry-after'))
      if (['month', 'day'].includes(b?.error?.details?.period) || wait > 3600) quotaAnswer = b?.error?.message ?? 'The Mappls World quota is used up.'
    }
  } catch { /* no answer: treat as not used up, so map failures still fail */ }
  return quotaAnswer
}

export async function connect(port = 9334) {
  const quota = await mapQuotaUsedUp()
  if (quota) console.log(`NOTE Mappls World: ${quota} Map checks that fail are reported as skipped; refused map requests are not counted as console errors.`)
  let mapRefused = 0
  // A request to the map proxy refused for the used-up quota (the browser logs each one).
  const quotaNoise = (text) => !!quota && /api\/mappls\//.test(text) && /\b429\b|Too Many Requests/.test(text)
  const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((t) => t.type === 'page')
  const ws = new WebSocket(page.webSocketDebuggerUrl); await new Promise((r) => ws.addEventListener('open', r, { once: true }))
  let id = 0; const p = new Map(); const logs = []; const http = []; const handlers = []
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data)
    if (d.id && p.has(d.id)) { p.get(d.id)(d); p.delete(d.id) }
    if (d.method === 'Runtime.exceptionThrown') logs.push('EXC ' + (d.params.exceptionDetails.exception?.description ?? d.params.exceptionDetails.text).slice(0, 300))
    if (d.method === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(d.params.type)) logs.push(d.params.type + ' ' + d.params.args.map((a) => a.value ?? a.description).join(' ').slice(0, 300))
    if (d.method === 'Log.entryAdded' && quotaNoise(d.params.entry.text + ' ' + (d.params.entry.url ?? ''))) mapRefused++
    else if (d.method === 'Log.entryAdded' && ['error', 'warning'].includes(d.params.entry.level)) logs.push('log ' + d.params.entry.level + ' ' + d.params.entry.text.slice(0, 200) + ' ' + (d.params.entry.url ?? '').slice(0, 100))
    if (d.method === 'Network.responseReceived' && d.params.response.status >= 400) http.push(d.params.response.status + ' ' + d.params.response.url.slice(0, 140))
    for (const h of handlers) h(d)
  })
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; p.set(i, r); ws.send(JSON.stringify({ id: i, method, params })) })
  const js = async (e) => { const r = await send('Runtime.evaluate', { expression: e, returnByValue: true, awaitPromise: true }); if (r.result?.exceptionDetails) return { __error: r.result.exceptionDetails.exception?.description }; return r.result?.result?.value }
  const waitFor = async (e, ms = 20000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await js(e)) return true; await sleep(250) } return false }
  const shot = async (dir, n) => { const r = await send('Page.captureScreenshot', { format: 'png' }); (await import('node:fs')).writeFileSync(`${dir}/${n}.png`, Buffer.from(r.result.data, 'base64')) }
  const viewport = (w, h, mobile = w < 700) => send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile })
  const go = async (url, wait = 1500) => { await send('Page.navigate', { url }); await sleep(wait) }
  const clickText = (text, sel = 'button, a') => js(`(() => { const b = [...document.querySelectorAll(${JSON.stringify(sel)})].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); if (!b) return false; b.click(); return true })()`)
  const body = () => js('document.body.innerText')
  // The tab may still hold the previous suite's page, polling an API that has since been stopped: Chrome would replay its
  // old "502" console entries to this suite when Log is enabled. Start from a blank page.
  await send('Page.navigate', { url: 'about:blank' }); await sleep(300)
  await send('Page.enable'); await send('Runtime.enable'); await send('Network.enable'); await send('Log.enable')
  let pass = 0, fail = 0, skip = 0; const failures = []
  const check = (name, ok, extra = '') => { ok ? pass++ : (fail++, failures.push(name)); console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' — ' + String(extra).slice(0, 220) : ''}`) }
  /** A check that needs the map to draw: skipped, not failed, when the Mappls World quota is used up. */
  const mapCheck = (name, ok, extra = '') => {
    if (!ok && quota) { skip++; console.log(`SKIP ${name} — the Mappls World quota is used up, so no map can draw`); return }
    check(name, ok, extra)
  }
  const summary = () => {
    if (mapRefused) console.log(`NOTE ${mapRefused} map requests were refused for the used-up Mappls World quota (not counted as console errors).`)
    console.log(`\n${pass} passed, ${fail} failed, ${skip} skipped${failures.length ? ': ' + failures.join('; ') : ''}`)
  }
  return { ws, send, js, waitFor, shot, viewport, go, clickText, body, logs, http, handlers, check, mapCheck, summary }
}

/** Sign in as the e2e org admin of the demo organisation. On a fresh server the operator is created first
 *  (allowed because the script runs on the server's computer), then the operator adds the admin. */
export async function adminSession(api = 'http://localhost:8788/api/v1') {
  const post = (p, b, tok) => fetch(api + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })
  let r = await post('/auth/login', { username: 'admin', password: 'admin-pass-1' })
  if (r.ok) return r.json()
  let op = await post('/auth/operator-setup', { name: 'E2E Operator', username: 'e2e-ops', password: 'operator-pass-9' })
  if (op.status === 409) op = await post('/auth/login', { username: 'e2e-ops', password: 'operator-pass-9' })
  const { token } = await op.json()
  const add = await post('/operator/tenants/tnt_demo/admins', { name: 'Test Admin', username: 'admin', password: 'admin-pass-1', reason: 'End-to-end test admin' }, token)
  if (!add.ok) throw new Error('adminSession: ' + add.status + ' ' + (await add.text()))
  r = await post('/auth/login', { username: 'admin', password: 'admin-pass-1' })
  return r.json()
}

/** A fresh customer organisation set up for one industry module, and a session for its admin. */
export async function customerSession(api, module, tag) {
  const post = (p, b, tok) => fetch(api + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })
  await adminSession(api) // makes sure the operator exists
  const { token } = await (await post('/auth/login', { username: 'e2e-ops', password: 'operator-pass-9' })).json()
  const username = `adm-${tag}`.slice(0, 30)
  const t = await post('/operator/tenants', { name: `E2E ${tag}`, plan_id: 'starter', modules: [module], status: 'active', admin: { name: `Admin ${tag}`, username, password: 'tenant-pass-1' }, reason: 'End-to-end test organisation' }, token)
  if (!t.ok) throw new Error('customerSession: ' + t.status + ' ' + (await t.text()))
  return (await post('/auth/login', { username, password: 'tenant-pass-1' })).json()
}
