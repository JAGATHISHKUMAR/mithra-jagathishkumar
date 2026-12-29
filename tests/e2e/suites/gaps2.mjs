// Channels and preferences, report CSV and schedules, photos kept on the device, and the sandbox, end to end.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http, send, handlers } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)
let admin = await customerSession(API, 'field-service', 'gaps2')
const call = async (path, init = {}, who = admin) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${who.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? {} : r.json()
}
const api = (path, init) => call(path, init)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.firstChild?.textContent?.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const valueOf = (label) => js(`(() => { const l = [...document.querySelectorAll('main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); const el = l && document.getElementById(l.htmlFor); return el ? { value: el.value, disabled: el.disabled } : null })()`)
const tick = (text, on = true) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.includes(${JSON.stringify(text)})); const i = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input')); if (!i) return false; if (i.checked !== ${on}) i.click(); return true })()`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const session = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') || 'null')`)
const publishVia = async (title, defs, who = admin) => {
  const cs = await call('/metadata/changesets', { body: { title } }, who)
  for (const d of defs) await call(`/metadata/changesets/${cs.changeset_id}/components`, { method: 'PUT', body: { definition: d } }, who)
  const plan = await call(`/metadata/changesets/${cs.changeset_id}/plan`, { method: 'POST' }, who)
  if (!plan.warnings) throw new Error("plan: " + JSON.stringify(plan).slice(0, 600))
  const ap = await call(`/metadata/changesets/${cs.changeset_id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } }, who)
  return { id: cs.changeset_id, plan, ap }
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); indexedDB.deleteDatabase('mithra-evidence')`)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
http.length = 0
logs.length = 0
const inst = await api('/templates/field-service/install', { method: 'POST' })
const ap0 = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('Field service installed', !!ap0.snapshot_seq, short(JSON.stringify(ap0)))
const upd = await fetch(`${API}/auth/users/${admin.user.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: JSON.stringify({ email: 'adm.gaps2@example.com' }) })
check('Admin has an e-mail address', upd.ok, upd.status)
// A changed address ends the person's sessions: sign in again.
admin = await (await fetch(`${API}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'adm-gaps2', password: 'tenant-pass-1' }) })).json()
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)

const o = 'c__site_audit'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const base = await publishVia('Site audits', [
  { type: 'object', api_name: o, label: 'Site audit', plural_label: 'Site audits', key_prefix: 'AUD', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f('c__name', 'Site', 'text', { required: true }),
  f('c__shots', 'Site photos', 'photo', { capture: { max: 3 } }),
  { type: 'report', object: o, api_name: 'c__audits_by_day', label: 'Audits by day', measure: { agg: 'count' }, group_by: { field: 'created_at', bucket: 'day' }, chart: 'table', on_dashboard: true, schedule: { every: 'day', hour: 0, roles: ['org_admin'], range_days: 7 } },
])
check('Audit object and scheduled report published', !!base.ap.snapshot_seq, short(JSON.stringify(base.ap)))
await api(`/data/${o}`, { body: { c__name: 'Depot 1' } })

// 1. Notification settings: channels, quiet hours, a daily summary, a test, the delivery log.
await go(`${B}/inbox/settings`, 3000)
check('Settings page opens', await waitFor(`document.body.innerText.includes('Where messages reach you')`, 8000), short(await body()))
const email = await valueOf('E-mail')
const sms = await valueOf('SMS')
check('E-mail can be chosen (address on file, provider set up)', email && !email.disabled, JSON.stringify(email))
check('SMS is off with a reason when the server has no SMS provider', sms?.disabled && /not set up on this server/i.test(await body()), JSON.stringify(sms))
await byLabel('E-mail', 'all')
await tick('quiet hours')
await sleep(200)
await shot(OUT, 'h01-settings')
await clickText('Save settings')
check('Settings saved', await waitFor(`document.body.innerText.includes('Saved.')`, 6000))
const prefs = await api('/notifications/preferences')
check('Server keeps the choices', prefs.prefs?.channels.email === 'all' && !!prefs.prefs.quiet, short(JSON.stringify(prefs.prefs)))
await clickText('Send me a test')
check('Test goes to the inbox and is queued for e-mail', await waitFor(`document.body.innerText.includes('queued for 1 other channel')`, 6000), short(await body()))
let logged = false
for (let i = 0; i < 8 && !logged; i++) {
  await sleep(3000)
  const d = await api('/notifications/deliveries')
  logged = d.deliveries?.some((r) => r.channel === 'email' && r.status === 'sent' && r.provider === 'log')
}
check('The outbox worker sent it (test provider)', logged)
await go(`${B}/inbox/settings`, 2500)
check('Delivery log shows it with the address hidden', await waitFor(`(() => { const t = document.querySelector('[role=region][aria-label="Delivery log"]')?.innerText ?? ''; return t.includes('Sent') && t.includes('a•••@example.com') && !t.includes('adm.gaps2@') })()`, 8000), short(await js(`document.querySelector('[role=region][aria-label="Delivery log"]')?.innerText`)))
await shot(OUT, 'h02-delivery-log')

// 2. Reports: CSV download and the scheduled summary.
await go(`${B}/reports`, 3000)
await waitFor(`!!document.querySelector('button[aria-label="Download Audits by day as CSV"]')`, 8000)
await js(`(() => { window.__csv = null; const orig = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__csv = { name: this.download, href: this.href }; return } return orig.call(this) } })()`)
await js(`document.querySelector('button[aria-label="Download Audits by day as CSV"]').click()`)
const csv = await js(`(async () => { const c = window.__csv; if (!c) return null; const buf = new Uint8Array(await (await fetch(c.href)).arrayBuffer()); return { name: c.name, bom: buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf, text: new TextDecoder().decode(buf) } })()`)
check('CSV downloads with a header row and a total', !!csv && /\.csv$/.test(csv.name) && csv.bom && csv.text.includes('"Created","Number of site audits"') && csv.text.includes('"Total","1"'), short(JSON.stringify(csv)))
await go(`${B}/studio/objects/${o}?tab=reports`, 3000)
check('Studio shows the schedule', await waitFor(`document.body.innerText.includes('sent daily at 0:00')`, 8000), short(await body()))
let reported = false
for (let i = 0; i < 14 && !reported; i++) {
  const inbox = await api('/notifications')
  reported = inbox.messages?.some((m) => m.title === 'Report: Audits by day')
  if (!reported) await sleep(3000)
}
check('The scheduled report reached the admin inbox', reported)

// 3. A photo taken without a connection is kept on the device, survives a reload, and is added after saving.
let blockFiles = true
await send('Fetch.enable', { patterns: [{ urlPattern: '*/api/v1/files?*', requestStage: 'Request' }] })
handlers.push((d) => {
  if (d.method !== 'Fetch.requestPaused') return
  if (blockFiles) send('Fetch.failRequest', { requestId: d.params.requestId, errorReason: 'InternetDisconnected' })
  else send('Fetch.continueRequest', { requestId: d.params.requestId })
})
const takePhoto = () => js(`(async () => {
  const cv = document.createElement('canvas'); cv.width = 64; cv.height = 48; const g = cv.getContext('2d'); g.fillStyle = '#7c3aed'; g.fillRect(0, 0, 64, 48)
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'))
  const dt = new DataTransfer(); dt.items.add(new File([blob], 'site.png', { type: 'image/png', lastModified: Date.now() }))
  const input = document.querySelector('input[type=file]'); input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }))
})()`)
await go(`${B}/o/${o}/new`, 3000)
await waitFor(`!!document.querySelector('input[type=file]')`, 10000)
await takePhoto()
check('Photo kept on the device when it cannot be sent', await waitFor(`document.body.innerText.includes('kept on this device until there is a connection')`, 15000), short(await body()))
await shot(OUT, 'h03-photo-kept')
await go(`${B}/o/${o}/new`, 3000)
check('After a reload the photo is still there', await waitFor(`[...document.querySelectorAll('main img')].some(i => i.alt === 'Waiting photo 1')`, 10000), short(await body()))
await byLabel('Site', 'Depot 2')
await clickText('Create site audit')
check('Saving says the photo follows', await waitFor(`document.body.innerText.includes('1 file will be added when there is a connection')`, 8000), short(await body()))
await waitFor(`location.pathname.startsWith('/o/${o}/AUD-')`, 8000)
const recId = await js(`location.pathname.split('/').pop()`)
check('The app shows a photo waiting for a saved record', await waitFor(`!!document.querySelector('[aria-label="Files waiting on this device"]')`, 8000), short(await body()))
await shot(OUT, 'h04-waiting-banner')
blockFiles = false
await clickText('Try now')
check('Once back online it is sent and the banner goes', await waitFor(`!document.querySelector('[aria-label="Files waiting on this device"]')`, 20000))
const rec = (await api(`/data/${o}/${recId}`)).record
check('The record now has the photo', rec?.data.c__shots?.length === 1, short(JSON.stringify(rec?.data)))
await send('Fetch.disable')

// 4. Sandbox: make it, work in it, promote a change, review it in live.
await go(`${B}/studio/changesets`, 3000)
await waitFor(`document.body.innerText.includes('Make a sandbox')`, 8000)
await clickText('Make a sandbox')
check('Sandbox made from the live setup', await waitFor(`document.body.innerText.includes('Open the sandbox')`, 20000), short(await body()))
await shot(OUT, 'h05-sandbox-card')
await clickText('Open the sandbox')
await waitFor(`location.pathname === '/studio'`, 10000)
await sleep(2500)
check('Inside, a banner says it is the sandbox', await waitFor(`document.body.innerText.includes('Sandbox of E2E gaps2')`, 10000), short(await body()))
const sbx = await session()
check('Signed in as the admin in the sandbox', sbx?.user?.org?.sandbox_of?.name === 'E2E gaps2' && sbx.user.org.id !== admin.user.org.id, short(JSON.stringify(sbx?.user?.org)))
const empty = await call(`/data/${o}`, {}, sbx)
check('No records are copied', empty.total === 0, short(JSON.stringify(empty).slice(0, 200)))
const tried = await publishVia('Try a note', [f('c__note', 'Inspector note', 'long_text')], sbx)
check('A change published in the sandbox', !!tried.ap.snapshot_seq, short(JSON.stringify(tried.ap)))
const liveNow = await api(`/metadata/snapshot`)
check('Live does not have it', !JSON.stringify(liveNow).includes('c__note'))
await clickText('Promote to live')
check('Promotion lists the change', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Inspector note')`, 8000), short(await dlg()))
await shot(OUT, 'h06-promote')
await clickText('Promote 1 change', 'dialog[open] button')
check('Staged in live for review', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('in a draft in live')`, 8000), short(await dlg()))
await clickText('Open it in live', 'dialog[open] button')
await waitFor(`location.pathname.startsWith('/studio/changesets/')`, 10000)
await sleep(2500)
const back = await session()
check('Back in live with the same admin', back?.user?.id === admin.user.id && !back.user.org?.sandbox_of, short(JSON.stringify(back?.user?.org)))
check('The changeset from the sandbox opens for review', await waitFor(`document.body.innerText.includes('From the sandbox: 1 change')`, 8000), short(await body()))
check('No sandbox banner in live', !(await body()).includes('Sandbox of'))
await shot(OUT, 'h07-review-in-live')

// 5. Phone.
await viewport(390, 844)
await go(`${B}/inbox/settings`, 2500)
await waitFor(`document.body.innerText.includes('Where messages reach you')`, 8000)
check('Settings fit a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'h08-phone-settings')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[13]|status of 409|Geolocation|geolocation|ERR_INTERNET_DISCONNECTED|Failed to fetch/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = http.filter((h) => !/ 40[13] .*\/(templates\/.*\/install|auth\/(me|logout))/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
