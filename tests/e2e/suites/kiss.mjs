// Kissflow-style gaps, end to end: line items with totals, a field copied from the linked record,
// board (picklist and workflow) and calendar layouts, the view editor's layout choice.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 300)

const admin = await customerSession(API, 'field-service', 'kiss')
const call = async (path, init = {}, token = admin.token) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  const text = await r.text()
  return { status: r.status, json: text ? JSON.parse(text) : {} }
}
const setVal = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label, main label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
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

const S = 'c__shop'
const O = 'c__order'
const f = (object, api_name, label, datatype, extra = {}) => ({ type: 'field', object, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const pv = (values) => ({ picklist_values: values.map((v) => ({ value: v, label: v })) })
const ap1 = await publishVia('Orders with line items', [
  { type: 'object', api_name: S, label: 'Shop', plural_label: 'Shops', key_prefix: 'QSH', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f(S, 'c__name', 'Shop name', 'text', { required: true }), f(S, 'c__area', 'Area', 'picklist', pv(['North', 'South'])),
  { type: 'object', api_name: O, label: 'Order', plural_label: 'Orders', key_prefix: 'QOR', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f(O, 'c__name', 'Order', 'text', { required: true }), f(O, 'c__shop', 'Shop', 'lookup', { lookup_object: S }),
  f(O, 'c__area', 'Area', 'picklist', { ...pv(['North', 'South', 'East']), fill_from: { lookup: 'c__shop', field: 'c__area' } }),
  f(O, 'c__lines', 'Items', 'line_items', { table: { max_rows: 5, columns: [
    { key: 'item', label: 'Item', datatype: 'text', required: true },
    { key: 'qty', label: 'Quantity', datatype: 'number', required: true },
    { key: 'rate', label: 'Rate', datatype: 'currency' },
    { key: 'amount', label: 'Amount', datatype: 'currency', formula: 'qty * rate' },
  ] } }),
  f(O, 'c__total', 'Order value', 'formula', { formula: 'SUM_OF(c__lines, "amount")', formula_type: 'number' }),
  f(O, 'c__due', 'Deliver by', 'date'), f(O, 'c__stage', 'Stage', 'picklist', pv(['New', 'Packed', 'Sent'])),
  { type: 'list_view', object: O, api_name: 'c__all', label: 'All orders', columns: ['c__name', 'c__area', 'c__total', 'c__stage'] },
  { type: 'list_view', object: O, api_name: 'c__board', label: 'By stage', columns: ['c__name', 'c__area', 'c__total'], default_view: 'board', board_field: 'c__stage' },
  { type: 'list_view', object: O, api_name: 'c__cal', label: 'Deliveries', columns: ['c__name'], default_view: 'calendar', date_field: 'c__due' },
])
check('Orders with line items, a copied field, board and calendar views published', !!ap1.snapshot_seq, short(JSON.stringify(ap1)))
await call(`/data/${S}`, { body: { c__name: 'Anand Stores', c__area: 'North' } })
await call(`/data/${S}`, { body: { c__name: 'Bala Traders', c__area: 'South' } })

// 1. The form: pick the shop, its area is copied; type rows, the amounts and totals work out as you type.
await go(`${B}/o/${O}/new`, 2500)
await waitFor(`document.body.innerText.includes('Add a row')`, 8000)
check('Copied field shows where it comes from and is not typed in', await js(`document.body.innerText.includes('(from Shop)') && document.body.innerText.includes('Filled in when saved')`), short(await body()))
await byLabel('Order', 'Diwali stock')
await js(`document.querySelector('main input[role=combobox]').focus()`)
await setVal('main input[role=combobox]', 'Anand')
await waitFor(`[...document.querySelectorAll('[role=listbox] button')].some(b => b.textContent.includes('Anand Stores'))`, 5000)
await js(`[...document.querySelectorAll('[role=listbox] button')].find(b => b.textContent.includes('Anand Stores')).click()`)
check('Area copied from the shop at once', await waitFor(`[...document.querySelectorAll('main output')].some(o => o.textContent.trim() === 'North')`, 5000), short(await body()))
await clickText('Add a row')
await sleep(150)
await setVal('input[aria-label="Item, row 1"]', 'Soap')
await setVal('input[aria-label="Quantity, row 1"]', '3')
await setVal('input[aria-label="Rate, row 1"]', '40')
await clickText('Add a row')
await sleep(150)
await setVal('input[aria-label="Item, row 2"]', 'Oil')
await setVal('input[aria-label="Quantity, row 2"]', '2')
await setVal('input[aria-label="Rate, row 2"]', '120.5')
check('Amount worked out per row as typed', await waitFor(`document.querySelector('output[aria-label="Amount, row 1"]')?.textContent.includes('120') && document.querySelector('output[aria-label="Amount, row 2"]')?.textContent.includes('241')`, 3000), short(await js(`[...document.querySelectorAll('output')].map(o => o.getAttribute('aria-label') + '=' + o.textContent).join(' | ')`)))
check('Column totals add quantities and amounts, not unit rates', await js(`document.querySelector('main')?.innerText.includes('Amount: ₹361') && !document.querySelector('main')?.innerText.includes('Rate: ₹')`), short(await body()))
check('Order value worked out live from the rows', await waitFor(`[...document.querySelectorAll('main output')].some(o => o.textContent.trim().replace(/[^0-9.]/g, '') === '361')`, 3000), short(await js(`[...document.querySelectorAll('main output')].map(o => o.textContent).join(' | ')`)))
await byLabel('Deliver by', '2026-12-28')
await byLabel('Stage', 'New')
await shot(OUT, 'k01-line-items-form')
await clickText('Create order')
check('Order saved and opened', await waitFor(`location.pathname.startsWith('/o/${O}/QOR') || /\\/o\\/${O}\\/[A-Za-z0-9_-]+$/.test(location.pathname) && !location.pathname.endsWith('/new')`, 8000), short(await body()))
await waitFor(`document.body.innerText.includes('Soap')`, 8000)
const id = await js(`location.pathname.split('/').pop()`)
const saved = (await call(`/data/${O}/${id}`)).json.record
check('Server kept two rows, worked-out amounts, the total and the copied area', saved?.data?.c__lines?.length === 2 && saved.data.c__total === 361 && saved.data.c__area === 'North', short(JSON.stringify(saved?.data)))
check('Record page shows the rows as a table with totals', await js(`[...document.querySelectorAll('main table')].some(t => t.innerText.includes('Soap') && t.innerText.includes('Oil') && t.innerText.includes('361'))`), short(await body()))
await shot(OUT, 'k02-line-items-detail')

// A second order for the board and calendar.
const o2 = (await call(`/data/${O}`, { body: { c__name: 'Pongal stock', c__shop: (await call(`/data/${S}?q=Bala`)).json.records[0].id, c__due: '2026-12-10', c__stage: 'New' } })).json.record
check('Order through the API also copies the area', o2?.data?.c__area === 'South', short(JSON.stringify(o2)))

// 2. Board by a picklist: move with "Move to", then by dragging.
await go(`${B}/o/${O}?view=c__board`, 2500)
check('Board opens with a column per stage', await waitFor(`['New', 'Packed', 'Sent'].every(s => [...document.querySelectorAll('section[aria-label]')].some(x => x.getAttribute('aria-label').startsWith(s + ',')))`, 8000), short(await body()))
check('Both orders start under New', await js(`document.querySelector('section[aria-label^="New,"]')?.innerText.includes('Diwali stock') && document.querySelector('section[aria-label^="New,"]')?.innerText.includes('Pongal stock')`))
await shot(OUT, 'k03-board')
await setVal('select[aria-label="Move Diwali stock to"]', 'Packed')
check('Moved with the Move-to list', await waitFor(`document.querySelector('section[aria-label^="Packed,"]')?.innerText.includes('Diwali stock')`, 6000), short(await body()))
check('Server has the new stage', (await call(`/data/${O}/${id}`)).json.record.data.c__stage === 'Packed')
await js(`(() => { const card = [...document.querySelectorAll('section li[draggable=true]')].find(li => li.innerText.includes('Pongal stock')); const col = document.querySelector('section[aria-label^="Sent,"]'); const dt = new DataTransfer()
  card.dispatchEvent(new DragEvent('dragstart', { bubbles: true, dataTransfer: dt })); col.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })); col.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })); card.dispatchEvent(new DragEvent('dragend', { bubbles: true, dataTransfer: dt })) })()`)
check('Moved by dragging the card', await waitFor(`document.querySelector('section[aria-label^="Sent,"]')?.innerText.includes('Pongal stock')`, 6000), short(await body()))
check('Server has the dragged stage', (await call(`/data/${O}/${o2.id}`)).json.record.data.c__stage === 'Sent')

// 3. Calendar.
await go(`${B}/o/${O}?view=c__cal&month=2026-12`, 2500)
check('Calendar shows December with both orders on their days', await waitFor(`document.body.innerText.includes('December 2026') && document.body.innerText.includes('Diwali stock') && document.body.innerText.includes('Pongal stock')`, 8000), short(await body()))
check('An order sits on its delivery day', await js(`[...document.querySelectorAll('.grid-cols-7 > div')].some(d => d.querySelector('p')?.textContent.trim() === '28' && d.innerText.includes('Diwali stock'))`))
await shot(OUT, 'k04-calendar')
await js(`document.querySelector('button[aria-label="Next month"]').click()`)
check('Next month is empty and says so', await waitFor(`document.body.innerText.includes('January 2027') && document.body.innerText.includes('Nothing in January 2027')`, 8000), short(await body()))
check('Month kept in the address', await js(`location.search.includes('month=2027-01')`))

// 4. Board by the workflow: actions decide, with their comment and checks.
const asset = (await call('/data/mw__asset', { body: { mw__name: 'Chiller 1', mw__asset_tag: 'CH-1', mw__category: 'Chiller', mw__customer: 'Forum Mall', mw__location: { lat: 12.93, lng: 77.61 } } })).json.record
check('Asset made', !!asset?.id, short(JSON.stringify(asset)))
const wo = (await call('/data/mw__work_order', { body: { mw__title: 'Chiller noise', mw__asset: asset.id, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: '2026-12-24' } })).json.record
check('Work order made in New', wo?.data?.mw__status === 'New', short(JSON.stringify(wo)))
await go(`${B}/o/mw__work_order?mode=board`, 2500)
check('Work-order board has the workflow states as columns', await waitFor(`document.querySelector('section[aria-label^="Waiting for parts approval,"]') && document.querySelector('section[aria-label^="New,"]')?.innerText.includes('Chiller noise')`, 8000), short(await body()))
check('It says moving runs the workflow', (await body()).includes('it runs the workflow’s action'))
await setVal('select[aria-label="Move Chiller noise to"]', 'In progress')
check('A move with no action is refused and explained', await waitFor(`document.body.innerText.includes('Can’t move it to In progress')`, 6000), short(await body()))
await setVal('select[aria-label="Move Chiller noise to"]', 'Cancelled')
check('Cancel opens the workflow’s own dialog', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Cancel?')`, 6000), short(await dlg()))
check('No two buttons both called Cancel', await js(`[...document.querySelectorAll('dialog[open] button')].filter(b => b.textContent.trim() === 'Cancel').length === 1 && [...document.querySelectorAll('dialog[open] button')].some(b => b.textContent.trim() === 'Keep it')`))
await js(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Cancel').click()`)
check('The comment the action needs is asked for', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Add a comment.')`, 3000))
await setVal('dialog[open] textarea', 'Customer withdrew the call')
await shot(OUT, 'k05-board-workflow')
await js(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Cancel').click()`)
check('Card moves to Cancelled after the action', await waitFor(`!document.querySelector('dialog[open]') && document.querySelector('section[aria-label^="Cancelled,"]')?.innerText.includes('Chiller noise')`, 8000), short(await body()))
check('Server ran the transition', (await call(`/data/mw__work_order/${wo.id}`)).json.record.data.mw__status === 'Cancelled')

// 5. Studio: the view editor offers the layouts and their fields.
await go(`${B}/studio/objects/${O}?tab=views`, 2500)
check('View list says what each view opens as', await waitFor(`document.body.innerText.includes('Board by Stage') && document.body.innerText.includes('Calendar by Deliver by')`, 8000), short(await body()))
await clickText('New view')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
check('Opens-as offers board and calendar', await js(`['board', 'calendar'].every(v => [...document.querySelectorAll('dialog[open] select option')].some(o => o.value === v))`))
await byLabel('Name', 'Areas board')
await byLabel('Opens as', 'board')
await sleep(200)
check('Board asks for the column field', (await dlg()).includes('Columns from'), short(await dlg()))
check('A copied field is not offered as board columns', await js(`![...document.querySelectorAll('dialog[open] select option')].some(o => o.value === 'c__area' && o.closest('select').id.endsWith('-b'))`))
await byLabel('Columns from', 'c__stage')
await byLabel('Opens as', 'calendar')
await sleep(200)
check('Calendar asks for the date', (await dlg()).includes('Place records by'), short(await dlg()))
await byLabel('Opens as', 'board')
await sleep(150)
await shot(OUT, 'k06-view-editor')
await js(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Save view').click()`)
check('Board view staged', await waitFor(`!document.querySelector('dialog[open]') && document.body.innerText.includes('Areas board')`, 6000), short(await dlg()))
const csId = (await call('/metadata/changesets?status=open')).json.changesets[0]?.changeset_id
const cs = (await call(`/metadata/changesets/${csId}`)).json
check('Staged view has the board field', JSON.stringify(cs).includes('"board_field":"c__stage"') || false, short(JSON.stringify(cs).slice(0, 300)))

// 6. Phone.
await viewport(390, 844)
await go(`${B}/o/${O}/${id}/edit`, 2500)
check('Line items become cards on a phone and fit', await waitFor(`[...document.querySelectorAll('input')].some(i => i.value === 'Soap')`, 8000) && (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'k07-phone-lines')
await go(`${B}/o/${O}?view=c__cal&month=2026-12`, 2500)
check('Calendar on a phone lists the days with orders', await waitFor(`document.body.innerText.includes('Diwali stock')`, 8000) && (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await go(`${B}/o/${O}?view=c__board`, 2500)
check('Board on a phone scrolls inside itself, the page does not', await waitFor(`!!document.querySelector('section[aria-label^="New,"]')`, 8000) && (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'k08-phone-board')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[134]|status of 409|status of 422|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = httpLog.filter((h) => !/(^|\s)40[13] .*\/auth\/(me|logout)/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
