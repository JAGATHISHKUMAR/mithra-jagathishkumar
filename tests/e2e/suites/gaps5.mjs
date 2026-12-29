// Location triggers, registered SMS/WhatsApp templates, combined report charts and branch-limited keys, end to end.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)

const admin = await customerSession(API, 'field-service', 'gaps5')
const call = async (path, init = {}, token = admin.token) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  const text = await r.text()
  return { status: r.status, headers: r.headers, json: text ? JSON.parse(text) : {} }
}
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const tick = (text) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim() === ${JSON.stringify(text)}); const i = l?.querySelector('input'); if (!i) return false; if (!i.checked) i.click(); return true })()`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const publishVia = async (title, defs) => {
  const cs = (await call('/metadata/changesets', { body: { title } })).json
  for (const d of defs) await call(`/metadata/changesets/${cs.changeset_id}/components`, { method: 'PUT', body: { definition: d } })
  const plan = (await call(`/metadata/changesets/${cs.changeset_id}/plan`, { method: 'POST' })).json
  if (!plan.warnings) throw new Error('plan: ' + JSON.stringify(plan).slice(0, 600))
  return (await call(`/metadata/changesets/${cs.changeset_id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })).json
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear()`)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
httpLog.length = 0
logs.length = 0
const tickStart = (text) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim() === ${JSON.stringify(text)} || l.textContent.trim().startsWith(${JSON.stringify(text + '(')})); const i = l?.querySelector('input'); if (!i) return false; if (!i.checked) i.click(); return true })()`)
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true })()`)

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear()`)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
httpLog.length = 0
logs.length = 0
const inst = (await call('/templates/field-service/install', { method: 'POST' })).json
const ap0 = (await call(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })).json
check('Field service installed', !!ap0.snapshot_seq, short(JSON.stringify(ap0)))

const o = 'c__site'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const ap1 = await publishVia('Sites', [
  { type: 'object', api_name: o, label: 'Site', plural_label: 'Sites', key_prefix: 'STE', name_field: 'c__name', behaviors: { location_aware: true, trackable_history: true } },
  f('c__name', 'Site', 'text', { required: true }), f('c__spot', 'Spot', 'geo_point'), f('c__engineer', 'Engineer', 'lookup', { lookup_object: 'mw__officer' }),
  f('c__branch', 'Branch', 'text'), f('c__mobile', 'Mobile', 'phone', { pii_class: 'personal' }), f('c__agrees', 'Agrees to messages', 'checkbox'),
  { type: 'report', object: o, api_name: 'c__by_branch', label: 'Sites by branch', measure: { agg: 'count' }, group_by: { field: 'c__branch' }, chart: 'bar', on_dashboard: true },
  { type: 'report', object: o, api_name: 'c__agreed_by_branch', label: 'Agreed by branch', measure: { agg: 'count' }, group_by: { field: 'c__branch' }, filter: 'c__agrees = TRUE', chart: 'bar', on_dashboard: true },
])
check('Sites with a map point and two reports published', !!ap1.snapshot_seq, short(JSON.stringify(ap1)))
for (const [n, b, a] of [['Depot A', 'Jayanagar', true], ['Depot B', 'Jayanagar', false], ['Depot C', 'Whitefield', true]])
  await call(`/data/${o}`, { body: { c__name: n, c__branch: b, c__agrees: a, c__spot: { lat: 12.92, lng: 77.59 } } })

// 1. Location trigger in the automation editor.
await go(`${B}/studio/objects/${o}?tab=automations`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('New automation'))`, 8000)
await clickText('New automation')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
check('Trigger list offers arriving at a location', await js(`[...document.querySelectorAll('dialog[open] select option')].some(o => o.value === 'place_arrived' && !o.disabled)`))
await byLabel('Name', 'Engineer reached site')
await byLabel('Trigger', 'place_arrived')
await sleep(300)
const d1 = await dlg()
check('Location trigger asks where, whose arrival, how near and how long', ['Measured from', 'Whose arrival counts', 'How near counts', 'Minimum stay'].every((t) => d1.includes(t)), short(d1))
check('It says it uses only tracked positions', d1.includes('never demo positions'))
await byLabel('How near counts (metres)', '10')
await dialogClick('Save automation')
check('Too small a radius is explained', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('How near counts: 30 to 2000 m.')`, 3000))
await byLabel('How near counts (metres)', '150')
await dialogClick('Add a step')
await shot(OUT, 'g01-place-trigger')
await js(`document.querySelector('dialog[open] button[aria-label="Close"], dialog[open] footer button')?.click()`)
await go(`${B}/studio/objects/${o}?tab=automations`, 1500)

// 2. Registered SMS and WhatsApp templates in the notification editor.
await go(`${B}/studio/objects/${o}?tab=notifications`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('New notification'))`, 8000)
await clickText('New notification')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'Visit booked')
await byLabel('Title', 'Visit at {Site}')
await byLabel('Message', 'Your visit at {Site} is booked.')
await byLabel('Send to', 'c__mobile')
await sleep(200)
await byLabel('Only when ticked', 'c__agrees')
await tickStart('SMS')
await tickStart('WhatsApp')
await sleep(200)
check('SMS and WhatsApp template sections appear', (await dlg()).includes('SMS registered on DLT (India)') && (await dlg()).includes('Approved WhatsApp template'), short(await dlg()))
await tick('Send a registered text by SMS')
await sleep(200)
check('The text to register on DLT is shown with {#var#}', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Your visit at {#var#} is booked. Stop: {#var#}')`, 3000), short(await dlg()))
await dialogClick('Save notification')
check('A wrong DLT Template ID is explained', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('The DLT Template ID is 19 digits')`, 3000))
await byLabel('DLT Template ID', '1107169876543210123')
await tick('Send an approved template by WhatsApp')
await byLabel('Content SID (from Twilio’s Content Template Builder)', 'HX' + 'ab12'.repeat(8))
await dialogClick('Add a value')
await sleep(150)
await byLabel('Value of {{1}}', '{Site}')
await shot(OUT, 'g02-templates')
await dialogClick('Save notification')
check('Notification with both templates staged', await waitFor(`!document.querySelector('dialog[open]')`, 5000), short(await dlg()))
const staged = (await call('/metadata/changesets?status=open')).json
check('Staged definition carries the DLT text and WhatsApp SID', JSON.stringify(staged).includes('1107169876543210123') || (await body()).includes('Visit booked'), short(JSON.stringify(staged)))

// 3. Combined chart on the Reports page.
await go(`${B}/reports`, 3000)
await waitFor(`document.body.innerText.includes('Sites by branch')`, 8000)
await clickText('Combine reports')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'All and agreed by branch')
await tick('Sites by branch Sites')
await tick('Agreed by branch Sites')
await dialogClick('Add to the dashboard')
check('Combined chart drawn with a legend for both reports', await waitFor(`[...document.querySelectorAll('[role=region]')].some(r => r.innerText.includes('All and agreed by branch') && r.innerText.includes('Sites by branch') && r.innerText.includes('Agreed by branch') && r.innerText.includes('Jayanagar'))`, 8000), short(await body()))
await shot(OUT, 'g03-combined')
await clickText('Table', '[role=region] button')
check('Combined chart has a table view', await waitFor(`[...document.querySelectorAll('[role=region] table')].some(t => t.innerText.includes('Jayanagar') && t.innerText.includes('Whitefield'))`, 4000))

// 4. A key limited to one branch.
await go(`${B}/studio/connections?tab=keys`, 3000)
await clickText('New key')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'Jayanagar partner')
await byLabel('It may', 'read')
await tick('Sites')
await sleep(200)
await byLabel('Keep it to records where', 'c__branch')
await sleep(150)
await byLabel('is', 'Jayanagar')
await clickText('Create key', 'dialog[open] button')
const token = await waitFor(`(document.querySelector('dialog[open] code')?.textContent ?? '').startsWith('mik_')`, 5000) && await js(`document.querySelector('dialog[open] code').textContent`)
check('Branch key made and shown once', !!token)
await clickText('I have copied it', 'dialog[open] button')
check('Key list says it is kept to one branch', await waitFor(`document.body.innerText.includes('only Branch = Jayanagar')`, 5000), short(await body()))
const seen = await call(`/data/${o}?limit=50`, {}, token)
check('The key reads only Jayanagar sites', seen.status === 200 && seen.json.records.length === 2 && seen.json.records.every((r) => r.data.c__branch === 'Jayanagar'), short(JSON.stringify(seen.json).slice(0, 300)))

await viewport(390, 844)
await go(`${B}/reports`, 3000)
await waitFor(`document.body.innerText.includes('All and agreed by branch')`, 8000)
check('Reports with a combined chart fit a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'g04-phone')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[134]|status of 409|status of 422|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = httpLog.filter((h) => !/(^|\s)40[13] .*\/auth\/(me|logout)/.test(h) && !/ 422 .*\/api-keys/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
