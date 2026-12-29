// Connections (signed webhooks), messages to customers with a stop link, reports split into columns, end to end.
import { createHmac } from 'node:crypto'
import http from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const DB = process.env.PLATFORM_DB
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)

// A receiver for the webhooks (allowed by WEBHOOK_ALLOWED_HOSTS=127.0.0.1:8799 for this run only).
const got = []
const receiver = http.createServer((req, res) => {
  const parts = []
  req.on('data', (x) => parts.push(x))
  req.on('end', () => {
    got.push({ path: req.url, headers: req.headers, body: Buffer.concat(parts).toString('utf8') })
    res.statusCode = req.url === '/down' ? 503 : 200
    res.end()
  })
})
await new Promise((r) => receiver.listen(8799, '127.0.0.1', r))

const admin = await customerSession(API, 'field-service', 'gaps3')
const call = async (path, init = {}) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? {} : r.json()
}
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const fieldState = (label) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && document.getElementById(l.htmlFor); return el ? { value: el.value, disabled: el.disabled, options: [...(el.options ?? [])].map(o => o.textContent) } : null })()`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const publishVia = async (title, defs) => {
  const cs = await call('/metadata/changesets', { body: { title } })
  for (const d of defs) await call(`/metadata/changesets/${cs.changeset_id}/components`, { method: 'PUT', body: { definition: d } })
  const plan = await call(`/metadata/changesets/${cs.changeset_id}/plan`, { method: 'POST' })
  if (!plan.warnings) throw new Error('plan: ' + JSON.stringify(plan).slice(0, 600))
  const ap = await call(`/metadata/changesets/${cs.changeset_id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
  return { plan, ap }
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear()`)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
httpLog.length = 0
logs.length = 0
const inst = await call('/templates/field-service/install', { method: 'POST' })
const ap0 = await call(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('Field service installed', !!ap0.snapshot_seq, short(JSON.stringify(ap0)))

// 1. Connections: a private address is refused, a connection is added, its secret shown once, a signed test delivered.
await go(`${B}/studio/connections`, 3000)
check('Connections page opens, empty', await waitFor(`document.body.innerText.includes('No connections yet')`, 8000), short(await body()))
check('Connections is in the admin navigation', await js(`[...document.querySelectorAll('nav a')].some(a => a.getAttribute('href') === '/studio/connections')`))
await clickText('Add a connection')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name', 'Order system')
await byLabel('Address', 'https://169.254.169.254/latest/meta-data')
await clickText('Add connection', 'dialog[open] button')
check('A private address is refused', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('private or internal network')`, 6000), short(await dlg()))
await byLabel('Address', 'http://127.0.0.1:8799/hook')
await clickText('Add connection', 'dialog[open] button')
check('The secret is shown once', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Copy the signing secret now')`, 6000), short(await dlg()))
const secret = await js(`(document.querySelector('dialog[open]')?.innerText.match(/whsec_[A-Za-z0-9_-]+/) ?? [null])[0]`)
check('The secret starts with whsec_', /^whsec_/.test(secret ?? ''), secret)
await shot(OUT, 'i01-secret-once')
await clickText('I have copied it', 'dialog[open] button')
check('The list never shows the secret', await waitFor(`document.body.innerText.includes('Order system') && !document.body.innerText.includes('whsec_')`, 6000) && !(await body()).includes(secret))
await clickText('Send a test')
check('The test is delivered', await waitFor(`document.body.innerText.includes('Delivered')`, 10000), short(await body()))
const t = got.at(-1)
const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(t?.headers['x-mithra-signature'] ?? '') ?? []
check('The receiver can check the signature', !!v1 && v1 === createHmac('sha256', secret).update(`${ts}.${t.body}`).digest('hex'))
await shot(OUT, 'i02-connections')

// 2. An automation step sends chosen fields when a record changes.
const o = 'c__parcel'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const pl = (...v) => ({ picklist_values: v.map((x) => ({ value: x, label: x })) })
const pub = await publishVia('Parcels', [
  { type: 'object', api_name: o, label: 'Parcel', plural_label: 'Parcels', key_prefix: 'PCL', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f('c__name', 'Parcel', 'text', { required: true }), f('c__zone', 'Zone', 'picklist', pl('North', 'South')), f('c__status', 'Status', 'picklist', pl('Booked', 'Delivered')),
  f('c__mobile', 'Customer mobile', 'phone', { pii_class: 'personal' }), f('c__agrees', 'Agrees to messages', 'checkbox'), f('c__cost', 'Cost', 'currency'),
  { type: 'automation', object: o, api_name: 'c__to_erp', label: 'Tell the order system', trigger: { kind: 'record_created' }, actions: [{ type: 'webhook', endpoint: 'order_system', fields: ['c__name', 'c__zone'] }], on_error: 'continue', recursive_allowed: false },
  { type: 'notification', object: o, api_name: 'c__booked', label: 'Booked', title: 'Parcel {c__name} booked', body: 'We will bring it soon.', urgency: 'normal', recipients: { contact: { field: 'c__mobile', consent_field: 'c__agrees' } }, channels: ['sms'] },
  { type: 'automation', object: o, api_name: 'c__tell_customer', label: 'Tell the customer', trigger: { kind: 'record_created' }, actions: [{ type: 'notify', notification: 'c__booked' }], on_error: 'continue', recursive_allowed: false },
  { type: 'report', object: o, api_name: 'c__zone_status', label: 'Parcels by zone and status', measure: { agg: 'count' }, group_by: { field: 'c__zone' }, split_by: { field: 'c__status' }, chart: 'table', on_dashboard: true },
])
check('Parcels with a webhook step, a customer message and a split report published', !!pub.ap.snapshot_seq, short(JSON.stringify(pub.ap)))
check('The plan warns that personal data is not sent unless chosen', !pub.plan.warnings.some((w) => w.code === 'WEBHOOK_PERSONAL_DATA'))
const before = got.length
const made = await call(`/data/${o}`, { body: { c__name: 'P-100', c__zone: 'North', c__status: 'Booked', c__mobile: '+91 98000 22221', c__agrees: true, c__cost: 40 } })
const p1 = made.record ?? made
await call(`/data/${o}`, { body: { c__name: 'P-101', c__zone: 'North', c__status: 'Delivered', c__agrees: false, c__cost: 60 } })
await call(`/data/${o}`, { body: { c__name: 'P-102', c__zone: 'South', c__status: 'Delivered', c__cost: 10 } })
let ev = null
for (let i = 0; i < 20 && !ev; i++) {
  ev = got.slice(before).map((g) => JSON.parse(g.body)).find((x) => x.record?.id === p1.id)
  if (!ev) await sleep(1000)
}
check('The record was sent to the other system', !!ev && ev.event === 'record.created' && ev.record.c__name === 'P-100' && ev.record.c__zone === 'North', short(JSON.stringify(ev)))
check('Only the chosen fields were sent', !!ev && !('c__mobile' in ev.record) && !('c__cost' in ev.record))
await go(`${B}/studio/connections?tab=log`, 3000)
check('The delivery log lists it in words', await waitFor(`document.body.innerText.includes('Record created') && !document.body.innerText.includes('HTTP 2')`, 8000), short(await body()))

// 3. The customer: the notification dialog explains the rules; the message goes only with consent; the stop link works.
await go(`${B}/studio/objects/${o}?tab=notifications`, 3000)
await waitFor(`document.body.innerText.includes('Booked')`, 8000)
check('The list says it goes to the customer', (await body()).includes('the customer (if they agreed)'), short(await body()))
await clickText('New notification')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
const sendTo = await fieldState('Send to')
check('The customer section offers the phone field', !!sendTo && sendTo.options.includes('Customer mobile'), short(JSON.stringify(sendTo)))
await byLabel('Name', 'Out for delivery')
await byLabel('Title', 'On the way')
await byLabel('Message', 'Parcel {c__name} is on the way.')
await byLabel('Send to', 'c__mobile')
await clickText('Save notification', 'dialog[open] button')
const d1 = await dlg()
check('Consent and a matching channel are required', d1.includes('Choose the tick box that records') && d1.includes('Customers have no MITHRA inbox'), short(d1))
check('The rules are explained', d1.includes('link to stop') && d1.includes('21:00 and 09:00'), short(d1))
await shot(OUT, 'i03-customer-section')
await clickText('Cancel', 'dialog[open] button')

let rows = []
for (let i = 0; i < 10 && !rows.length; i++) {
  const db = new DatabaseSync(DB, { readOnly: true })
  rows = db.prepare("SELECT * FROM ntf_outbox WHERE user_id LIKE 'contact:%'").all()
  db.close()
  if (!rows.length) await sleep(1000)
}
check('One customer message queued, only for the customer who agreed', rows.length === 1 && rows[0].user_id === `contact:${p1.id}` && rows[0].to_addr === '+919800022221', short(JSON.stringify(rows.map((r) => [r.user_id, r.to_addr]))))
const token = /\/optout\/(\S+)/.exec(rows[0]?.body ?? '')?.[1]
check('It carries a stop link', !!token, short(rows[0]?.body))
await go(`${B}/inbox/settings`, 3000)
await waitFor(`document.body.innerText.includes('Delivery log')`, 8000)
const dueAt = Date.parse(rows[0]?.due_at ?? '')
check('The delivery log shows the customer', await waitFor(`document.body.innerText.includes('Customer of ${p1.id}')`, 15000), short(await body()))
check('No customer has stopped yet', (await body()).includes('No customer has stopped messages.'))

// The stop page opens without signing in.
await js(`localStorage.clear()`)
await go(`${B}/optout/${token}`, 2500)
check('The stop page names the sender and hides most of the number', await waitFor(`document.body.innerText.includes('Stop messages from') && document.body.innerText.includes('+91•••21')`, 8000), short(await body()))
check('No sign-in is asked for', !(await body()).includes('Sign in'))
await shot(OUT, 'i04-stop-page')
await clickText('Stop these messages')
check('Messages stopped', await waitFor(`document.body.innerText.includes('Messages stopped')`, 6000), short(await body()))
await go(`${B}/optout/${token.slice(0, -3)}abc`, 2500)
check('A changed link is refused', await waitFor(`document.body.innerText.includes('This link is not valid')`, 6000), short(await body()))
await viewport(390, 844)
await go(`${B}/optout/${token}`, 2500)
check('Stop page fits a phone and says it is already stopped', (await waitFor(`document.body.innerText.includes('Messages stopped')`, 6000)) && (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'i05-stop-phone')
await viewport(1440, 900)

await go(`${B}/admin`, 800)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
await go(`${B}/inbox/settings`, 3000)
check('The admin sees who stopped', await waitFor(`document.body.innerText.includes('Customers who stopped messages') && document.body.innerText.includes('+91•••21')`, 8000), short(await body()))
await call(`/data/${o}`, { body: { c__name: 'P-103', c__zone: 'South', c__status: 'Booked', c__mobile: '+919800022221', c__agrees: true } })
await sleep(1500)
const db2 = new DatabaseSync(DB, { readOnly: true })
const after = db2.prepare("SELECT COUNT(*) AS n FROM ntf_outbox WHERE user_id LIKE 'contact:%'").get().n
db2.close()
check('Nothing more goes to a customer who stopped', after === 1, after)
await byLabel('Start again for a customer who asks you to', '+91 98000 22221')
await clickText('Start again')
check('An admin can start them again when asked', await waitFor(`document.body.innerText.includes('No customer has stopped messages.')`, 6000), short(await body()))
void dueAt

// 4. Reports split into columns.
await go(`${B}/reports`, 3500)
check('The split report is a table with a column per status and totals', await waitFor(`(() => { const t = [...document.querySelectorAll('table')].find(t => t.innerText.includes('Booked') && t.innerText.includes('Delivered')); return !!t && t.innerText.includes('All') && t.innerText.includes('North') })()`, 10000), short(await body()))
const grid = await js(`(() => { const t = [...document.querySelectorAll('table')].find(t => t.innerText.includes('Booked') && t.innerText.includes('Delivered')); return [...t.querySelectorAll('tr')].map(r => [...r.children].map(c => c.innerText.trim())) })()`)
check('Counts are right both ways', JSON.stringify(grid.slice(1)) === JSON.stringify([['North', '1', '1', '2'], ['South', '1', '1', '2'], ['All', '2', '2', '4']]), JSON.stringify(grid))
await js(`(() => { window.__csv = null; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__csv = { name: this.download, href: this.href } } } })()`)
await js(`document.querySelector('button[aria-label="Download Parcels by zone and status as CSV"]').click()`)
const csv = await js(`(async () => { const c = window.__csv; return c ? await (await fetch(c.href)).text() : null })()`)
check('The CSV has the same grid', !!csv && csv.includes('"Zone / Status","Booked","Delivered","All"') && csv.includes('"North","1","1","2"') && csv.includes('"All","2","2","4"'), short(csv))
await shot(OUT, 'i06-split-report')
await go(`${B}/studio/objects/${o}?tab=reports`, 3000)
await clickText('New report')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Grouped by', 'c__zone')
await sleep(300)
const splitSel = await fieldState('Split into columns by')
check('The report editor offers a split, not by the grouping itself', !!splitSel && splitSel.options.includes('Status') && !splitSel.options.includes('Zone'), short(JSON.stringify(splitSel)))
await byLabel('Split into columns by', 'c__status')
await sleep(300)
const showAs = await fieldState('Show as')
check('A split report is shown as a table', showAs?.disabled === true && showAs?.value === 'table', short(JSON.stringify(showAs)))
await clickText('Cancel', 'dialog[open] button')

// 5. The sandbox says how to get sample data.
await call('/sandbox', { method: 'POST' })
await go(`${B}/studio/changesets`, 3000)
check('The sandbox explains sample data', await waitFor(`document.body.innerText.includes('It starts with no records')`, 8000), short(await body()))

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[134]|status of 409|status of 422|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = httpLog.filter((h) => !/(^|\s)404 .*\/optout\/|(^|\s)422 .*\/connections$|(^|\s)40[13] .*\/auth\/(me|logout)/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
receiver.close()
summary()
process.exit(0)
