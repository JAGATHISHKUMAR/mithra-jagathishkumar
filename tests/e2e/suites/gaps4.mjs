// Keys for other systems (inbound API), report drill-down and extra measures, Builder examples, end to end.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)

const admin = await customerSession(API, 'field-service', 'gaps4')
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
const inst = (await call('/templates/field-service/install', { method: 'POST' })).json
const ap0 = (await call(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })).json
check('Field service installed', !!ap0.snapshot_seq, short(JSON.stringify(ap0)))

const o = 'c__meter_read'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const pl = (...v) => ({ picklist_values: v.map((x) => ({ value: x, label: x })) })
const ap1 = await publishVia('Meter reads', [
  { type: 'object', api_name: o, label: 'Meter read', plural_label: 'Meter reads', key_prefix: 'MTR', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f('c__name', 'Meter', 'text', { required: true }), f('c__ward', 'Ward', 'picklist', pl('Ward 1', 'Ward 2')), f('c__ok', 'Reading OK', 'checkbox'), f('c__units', 'Units', 'number'), f('c__bill', 'Bill', 'currency'),
  { type: 'report', object: o, api_name: 'c__by_ward', label: 'Reads by ward', measure: { agg: 'count' }, group_by: { field: 'c__ward' }, chart: 'table', on_dashboard: true, also: [{ agg: 'sum', field: 'c__bill' }, { agg: 'avg', field: 'c__units' }] },
  { type: 'report', object: o, api_name: 'c__ward_ok', label: 'Reads by ward and result', measure: { agg: 'count' }, group_by: { field: 'c__ward' }, split_by: { field: 'c__ok' }, chart: 'table', on_dashboard: true },
])
check('Meter reads with a multi-measure and a split report published', !!ap1.snapshot_seq, short(JSON.stringify(ap1)))

// 1. Keys: made in Connections, shown once, used by another system.
await go(`${B}/studio/connections`, 3000)
await clickText('Keys', '[role=tab]')
check('Keys tab on the Integrations page', await waitFor(`location.search.includes('tab=keys') && document.body.innerText.includes('No keys yet')`, 8000), short(await body()))
await clickText('New key')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await clickText('Create key', 'dialog[open] button')
check('A key needs a name and record types', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Name the key after the system')`, 4000), short(await dlg()))
await byLabel('Name', 'Billing system')
await byLabel('It may', 'write')
check('Record types to choose from', await tick('Meter reads'), short(await dlg()))
await clickText('Create key', 'dialog[open] button')
check('The key is shown once', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Copy the key now')`, 6000), short(await dlg()))
const token = await js(`(document.querySelector('dialog[open]')?.innerText.match(/mik_[A-Za-z0-9_-]+/) ?? [null])[0]`)
check('It is an mik_ key with usage notes', /^mik_/.test(token ?? '') && (await dlg()).includes('Idempotency-Key'), token)
await shot(OUT, 'j01-key-once')
await clickText('I have copied it', 'dialog[open] button')
check('Listed by its start only', await waitFor(`document.body.innerText.includes('Billing system') && document.body.innerText.includes('Read and write')`, 6000) && !(await body()).includes(token))

const created = await call(`/data/${o}`, { body: { c__name: 'M-1', c__ward: 'Ward 1', c__ok: true, c__units: 120, c__bill: 600 }, headers: { 'Idempotency-Key': 'bill-0001' } }, token)
check('The other system creates a record with the key', created.status === 201 && created.json.record?.data?.c__name === 'M-1', short(JSON.stringify(created.json)))
const again = await call(`/data/${o}`, { body: { c__name: 'M-1', c__ward: 'Ward 1', c__ok: true, c__units: 120, c__bill: 600 }, headers: { 'Idempotency-Key': 'bill-0001' } }, token)
check('A retry with the same Idempotency-Key returns the same record', again.status === 200 && again.json.record?.id === created.json.record?.id && again.headers.get('idempotent-replayed') === 'true', short(JSON.stringify([again.status, again.json.record?.id])))
await call(`/data/${o}`, { body: { c__name: 'M-2', c__ward: 'Ward 1', c__ok: false, c__units: 80, c__bill: 400 } }, token)
await call(`/data/${o}`, { body: { c__name: 'M-3', c__ward: 'Ward 2', c__ok: true, c__units: 40, c__bill: 200 } }, token)
const changed = await call(`/data/${o}/${created.json.record.id}`, { method: 'PATCH', body: { c__units: 125 } }, token)
check('The key can change a record', changed.status === 200 && changed.json.record?.data?.c__units === 125, short(JSON.stringify(changed.json)))
const listed = await call(`/data/${o}`, {}, token)
check('The key can read the list', listed.status === 200 && listed.json.records?.length === 3, short(JSON.stringify(listed.json).slice(0, 200)))
const del = await call(`/data/${o}/${created.json.record.id}`, { method: 'DELETE' }, token)
check('The key cannot delete', del.status === 403 && del.json.code === 'KEY_SCOPE', short(JSON.stringify(del.json)))
const other = await call('/data/mw__work_order', {}, token)
check('The key cannot read other record types', other.status === 403, short(JSON.stringify(other.json)))
const meta = await call('/metadata/snapshot', {}, token)
check('The key cannot read the setup', meta.status === 403, short(JSON.stringify(meta.json)))
const hist = await call(`/data/${o}/${created.json.record.id}/history`)
check('History names the key', JSON.stringify(hist.json).includes('Key: Billing system'), short(JSON.stringify(hist.json)))

// 2. Reports: extra measures and drill-down.
await go(`${B}/reports`, 3500)
check('Multi-measure table shows each measure', await waitFor(`(() => { const t = [...document.querySelectorAll('table')].find(t => t.innerText.includes('Total Bill')); return !!t && t.innerText.includes('Average Units') })()`, 10000), short(await body()))
const grid = await js(`(() => { const t = [...document.querySelectorAll('table')].find(t => t.innerText.includes('Total Bill')); return [...t.querySelectorAll('tr')].map(r => [...r.children].map(c => c.innerText.trim())) })()`)
check('Its numbers are right', JSON.stringify(grid.slice(1)) === JSON.stringify([['Ward 1', '2', '₹1,000', '102.5'], ['Ward 2', '1', '₹200', '40']]), JSON.stringify(grid))
await js(`[...document.querySelectorAll('table button')].find(b => b.textContent.trim() === 'Ward 1').click()`)
check('Clicking a row lists its records', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Ward 1: 2 records')`, 8000), short(await dlg()))
const links = await js(`[...document.querySelectorAll('dialog[open] a')].map(a => a.textContent.trim()).sort()`)
check('Each is a link to the record', JSON.stringify(links) === JSON.stringify(['M-1', 'M-2']), JSON.stringify(links))
await shot(OUT, 'j02-drill-row')
await js(`[...document.querySelectorAll('dialog[open] a')].find(a => a.textContent.trim() === 'M-2').click()`)
check('The link opens the record', await waitFor(`location.pathname.startsWith('/o/${o}/') && document.body.innerText.includes('M-2')`, 8000), short(await body()))
await go(`${B}/reports`, 3500)
await waitFor(`[...document.querySelectorAll('table')].some(t => t.innerText.includes('Ward 2') && t.innerText.includes('Yes'))`, 10000)
const clicked = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'See the records for Ward 1, No'); if (!b) return false; b.click(); return true })()`)
check('A cell of a split report can be clicked', clicked)
check('It lists the records in that cell', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Ward 1 · No: 1 record') && (document.querySelector('dialog[open]')?.innerText ?? '').includes('M-2')`, 8000), short(await dlg()))
await clickText('Close', 'dialog[open] button')
await js(`(() => { window.__csv = null; HTMLAnchorElement.prototype.click = function () { if (this.download) { window.__csv = { href: this.href } } } })()`)
await js(`document.querySelector('button[aria-label="Download Reads by ward as CSV"]').click()`)
const csv = await js(`(async () => { const c = window.__csv; return c ? await (await fetch(c.href)).text() : null })()`)
check('CSV has every measure', !!csv && csv.includes('"Ward","Number of meter reads","Total Bill","Average Units","Records"') && csv.includes('"Total","3","1200","81.67","3"'), short(csv))

// 3. The report editor: more measures.
await go(`${B}/studio/objects/${o}?tab=reports`, 3000)
await clickText('New report')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Grouped by', 'c__ward')
await sleep(300)
check('More measures can be added', await clickText('+ Add a measure', 'dialog[open] button'))
await sleep(300)
const showAs = await js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim().startsWith('Show as')); const el = l && document.getElementById(l.htmlFor); return el ? { value: el.value, disabled: el.disabled } : null })()`)
check('A report with more measures is a table', showAs?.disabled === true && showAs?.value === 'table', JSON.stringify(showAs))
await shot(OUT, 'j03-more-measures')
await clickText('Cancel', 'dialog[open] button')

// 4. Revoke the key: it stops at once.
await go(`${B}/studio/connections?tab=keys`, 3000)
await waitFor(`document.body.innerText.includes('Billing system')`, 8000)
await js(`document.querySelector('main button[aria-label="More for Billing system"]').click()`)
await sleep(300)
await clickText('Revoke', '[role=menu] button')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await clickText('Revoke', 'dialog[open] button')
check('Revoked', await waitFor(`document.body.innerText.includes('Revoked')`, 6000), short(await body()))
const after = await call(`/data/${o}`, {}, token)
check('A revoked key is refused', after.status === 401 && after.json.code === 'KEY_NOT_VALID', short(JSON.stringify(after.json)))

// 5. The Builder shows the new examples.
await go(`${B}/studio/builder`, 3000)
check('Builder offers the new examples', await waitFor(`document.body.innerText.includes('Text the customer when a Delivery is created') || document.body.innerText.includes('Collection visits marked')`, 8000), short(await body()))

await viewport(390, 844)
await go(`${B}/studio/connections?tab=keys`, 3000)
await waitFor(`document.body.innerText.includes('Billing system')`, 8000)
check('Connections fit a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'j04-phone')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[134]|status of 409|status of 422|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = httpLog.filter((h) => !/(^|\s)40[13] .*\/auth\/(me|logout)/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
