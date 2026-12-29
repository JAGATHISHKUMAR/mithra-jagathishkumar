// Closing a service job on the engineer's phone: the customer signs, and reads out the code sent to their mobile.
// API on 8788 with SMS_PROVIDER=log (codes are written to the API log, nothing is sent).
import { readFileSync } from 'node:fs'
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const LOG = process.env.E2E_API_LOG ?? `${OUT}/../api.log`
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs, clickText } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 400)
const call = async (method, path, b, token) => {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  const t = await r.text()
  return { status: r.status, json: t ? JSON.parse(t) : {} }
}
const post = async (path, b, token) => (await call('POST', path, b, token)).json
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const setIn = (label, v) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && document.getElementById(l.htmlFor); if (!el) return false
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const press = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].filter(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled).at(-1); if (!b) return false; b.click(); return true })()`)
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }
const draw = () => js(`(() => { const c = document.querySelector('dialog[open] canvas'); if (!c) return false; c.scrollIntoView({ block: 'center' }); const r = c.getBoundingClientRect()
  const ev = (t, x, y) => c.dispatchEvent(new PointerEvent(t, { bubbles: true, pointerId: 1, clientX: r.left + x, clientY: r.top + y }))
  ev('pointerdown', 20, 60); for (let i = 1; i < 24; i++) ev('pointermove', 20 + i * 9, 60 + Math.sin(i / 1.6) * 24); ev('pointerup', 236, 60); return true })()`)

const made = await post('/auth/signup', { company: 'Nandi Cooling', name: 'Arun K', username: 'arun.nandi', password: 'nandi-pass-1', industry: 'field-service' })
const [ravi, meera] = (await post('/setup/team', { rows: [{ name: 'Ravi Tech', phone: '9900114411', role: 'field_officer' }, { name: 'Meera Manager', role: 'branch_manager' }] }, made.token)).results
const login = (s, portal) => post('/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })
const tech = await login(ravi, 'field')
const boss = await login(meera, 'manager')
const cus = (await post('/data/mw__customer', { mw__name: 'Forum Mall', mw__contact_person: 'Facilities', mw__phone: '9845022231', mw__location: { lat: 12.934, lng: 77.611 } }, made.token)).record
const asset = (await post('/data/mw__asset', { mw__name: 'Chiller 1', mw__asset_tag: 'CH-11', mw__category: 'Chiller', mw__customer: 'Basement', mw__account: cus.id, mw__location: { lat: 12.93, lng: 77.61 } }, made.token)).record.id
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const job = async (title) => {
  const { id } = (await post('/data/mw__work_order', { mw__title: title, mw__asset: asset, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: today }, made.token)).record
  const run = (name, values, token) => call('POST', `/data/mw__work_order/${id}/transitions/${name}`, { values }, token)
  const steps = [await run('assign', { mw__assignee: ravi.member_id }, made.token), await run('start', undefined, tech.token), await run('resolve', { mw__resolution: 'Replaced the fan motor' }, tech.token)]
  check(`${title}: resolved by the engineer`, steps.every((s) => s.status === 200), short(JSON.stringify(steps.find((s) => s.status !== 200)?.json)))
  return id
}
const status = async (id) => (await call('GET', `/data/mw__work_order/${id}`, null, made.token)).json.record.data
const one = await job('Chiller not cooling')
const two = await job('Chiller noisy')

// 1. The engineer, on a phone.
await viewport(390, 844, true)
await signInAs(tech)
logs.length = 0
await go(`${B}/o/mw__work_order/${one}`, 2500)
check('Close job is offered', await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim().startsWith('Close job'))`, 8000), short(await body()))
await clickText('Close job')
check('It asks for the signature and the code', await waitFor(`/Customer signature/.test(document.querySelector('dialog[open]')?.innerText ?? '') && /Customer’s code/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 5000), short(await dlg()))
check('The number is masked', /\+91 98•+231/.test(await dlg()) && !(await dlg()).includes('9845022231'), short(await dlg()))
check('The engineer has no way round the code', !(await dlg()).includes('without a code'))
await shot(OUT, 'cl01-dialog')
await press('Close job')
await sleep(300)
check('Nothing filled in: each thing is named', /Signed by is needed/.test(await dlg()) && /Customer signature is needed/.test(await dlg()) && /Send the code first/.test(await dlg()), short(await dlg()))
await setIn('Signed by', 'Kiran, facilities desk')
check('Signature drawn', await draw())
await sleep(200)
check('Signature kept', await press('Use this signature'))
check('Signature shown', await waitFor(`[...document.querySelectorAll('dialog[open] img')].some(i => i.src.startsWith('blob:'))`, 8000), short(await dlg()))
await press('Send code')
check('The code is on its way', await waitFor(`/A code was sent to/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 5000), short(await dlg()))
check('It says that this is a test delivery', (await dlg()).includes('no SMS was sent'))
const code = [...readFileSync(LOG, 'utf8').matchAll(new RegExp(`for ${one}: (\\d{6})`, 'g'))].at(-1)?.[1]
check('The code is not on the screen', !!code && !(await dlg()).includes(code))
await setIn('6-digit code', String((Number(code) + 1) % 1_000_000).padStart(6, '0'))
await press('Close job')
check('A wrong code is refused, with the tries left', await waitFor(`/4 tries left/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 5000), short(await dlg()))
await js(`document.querySelector('dialog[open] fieldset')?.scrollIntoView({ block: 'center' })`)
await shot(OUT, 'cl02-wrong-code')
const fits = (root) => js(`(() => { const wide = [...document.querySelectorAll(${JSON.stringify(root)} + ' *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.right > innerWidth + 1 && !e.closest('.overflow-x-auto') }); return wide.slice(0, 3).map((e) => e.tagName + '.' + String(e.className).slice(0, 80) + ' ' + Math.round(e.getBoundingClientRect().right)).join(' | ') })()`)
const wide1 = await fits('dialog[open]')
check('The dialog fits the phone', !wide1, wide1)
check('Still open on the server', (await status(one)).mw__status === 'Resolved')
await setIn('6-digit code', code)
await press('Close job')
check('The right code closes the job', await waitFor(`!document.querySelector('dialog[open]')`, 6000), short(await dlg()))
const closed = await status(one)
check('Closed, with the name and signature', closed.mw__status === 'Closed' && closed.mw__signed_by === 'Kiran, facilities desk' && /^FIL-/.test(closed.mw__customer_signature), JSON.stringify(closed))
check('The history says the customer confirmed it', await waitFor(`/Confirmed by the customer with the code sent to \\+91 98/.test(document.body.innerText)`, 6000), short(await body()).slice(-300))
check('The signature is on the record', await waitFor(`[...document.querySelectorAll('main img')].some(i => i.src.startsWith('blob:'))`, 6000))
const wide2 = await fits('main')
check('The closed job fits the phone', !wide2, wide2)
await js(`document.querySelector('main img[src^="blob:"]')?.scrollIntoView({ block: 'center' })`)
await sleep(200)
await shot(OUT, 'cl03-closed')

// 2. No number on the customer: the engineer is told, the manager closes with a reason.
await call('PATCH', `/data/mw__customer/${cus.id}`, { mw__phone: null }, made.token)
await go(`${B}/o/mw__work_order/${two}`, 2500)
check('The engineer is told why, and whom to ask', await waitFor(`/has no mobile number.*Ask your manager/s.test(document.querySelector('main')?.innerText ?? '')`, 6000), short(await body()))
await viewport(1440, 900)
await signInAs(boss)
await go(`${B}/o/mw__work_order/${two}`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim().startsWith('Close job'))`, 8000)
await clickText('Close job')
check('The manager sees the reason box', await waitFor(`/Why there is no code/.test(document.querySelector('dialog[open]')?.innerText ?? '')`, 5000), short(await dlg()))
await setIn('Signed by', 'Kiran')
await draw()
await sleep(200)
;await press('Use this signature')
await waitFor(`[...document.querySelectorAll('dialog[open] img')].some(i => i.src.startsWith('blob:'))`, 8000)
await press('Close job')
await sleep(300)
check('A reason is needed', (await dlg()).includes('Say why there is no code'), short(await dlg()))
await shot(OUT, 'cl04-manager')
await setIn('Why there is no code', 'The mall gave us no mobile number')
await press('Close job')
check('The manager closes it', await waitFor(`!document.querySelector('dialog[open]')`, 6000) && (await status(two)).mw__status === 'Closed', short(await dlg()))
check('The history says there was no code', await waitFor(`/Done without the customer’s code/.test(document.body.innerText)`, 6000))

// 3. The admin can switch it off or change it, without code.
await signInAs(made)
await go(`${B}/studio/objects/mw__work_order?tab=workflow`, 3000)
await clickText('Every action in detail')
await sleep(400)
check('The admin sees the option on Close job', await js(`(() => { const d = [...document.querySelectorAll('main details')].find(d => d.querySelector('summary')?.textContent.includes('Close job')); if (!d) return false; d.open = true; d.scrollIntoView(); return /Confirm with a code sent to the customer/.test(d.textContent) && [...d.querySelectorAll('select')].some(s => s.value === 'mw__asset.mw__account.mw__phone' && /Asset → Customer → Mobile/.test(s.selectedOptions[0].textContent)) })()`), short(await body()))
await sleep(300)
await shot(OUT, 'cl05-editor')
check('No errors in the browser', !logs.some((l) => l.type === 'error' && !/422|429|Failed to load resource/.test(l.text)), short(JSON.stringify(logs.filter((l) => l.type === 'error'))))
summary()
process.exit(0)
