// Public forms end to end: made in Admin → Integrations, answered by a stranger without signing in, spam refused.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 300)

const admin = await customerSession(API, 'field-service', 'pforms')
const call = async (path, init = {}, token = admin.token) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  const text = await r.text()
  return { status: r.status, json: text ? JSON.parse(text) : {} }
}
const setVal = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const byLabel = (label, v, scope = 'dialog[open], main') => js(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(scope.split(',').map((s) => s.trim() + ' label').join(','))})].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.textContent.trim().startsWith(${JSON.stringify(label + ' ')})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const tick = (text) => js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim() === ${JSON.stringify(text)}); const i = l?.querySelector('input'); if (!i) return false; if (!i.checked) i.click(); return true })()`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); if (!b) return false; b.click(); return true })()`)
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

const O = 'c__enquiry'
const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: O, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
const ap = await publishVia('Enquiries', [
  { type: 'object', api_name: O, label: 'Enquiry', plural_label: 'Enquiries', key_prefix: 'ENQ', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
  f('c__name', 'Your name', 'text', { required: true }), f('c__mobile', 'Mobile', 'phone', { pii_class: 'personal' }),
  f('c__need', 'Looking for', 'picklist', { picklist_values: [{ value: 'Loan', label: 'Loan' }, { value: 'Insurance', label: 'Insurance' }] }),
  f('c__note', 'Message', 'long_text'), f('c__source', 'Source', 'picklist', { required: true, picklist_values: [{ value: 'Website', label: 'Website' }, { value: 'Walk-in', label: 'Walk-in' }] }),
])
check('Enquiries published', !!ap.snapshot_seq, short(JSON.stringify(ap)))

// 1. Admin makes the form.
await go(`${B}/studio/connections?tab=forms`, 2500)
check('Integrations has a Public forms tab with the protection explained', await waitFor(`document.body.innerText.includes('Spam protection is on for every form') && document.body.innerText.includes('No public forms yet')`, 8000), short(await body()))
await clickText('New public form')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Name (for you)', 'Website enquiry')
await byLabel('Each answer makes a', O)
await sleep(300)
check('Only questions a stranger may answer are offered', await js(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Your name') && (document.querySelector('dialog[open]')?.innerText ?? '').includes('Mobile')`), short(await dlg()))
for (const t of ['Your name', 'Mobile', 'Looking for', 'Message']) await tick(t)
await sleep(150)
await js(`(() => { const li = [...document.querySelectorAll('dialog[open] li')].find(li => li.innerText.includes('Mobile')); li.querySelectorAll('input[type=checkbox]')[1]?.click() })()`)
await byLabel('Heading on the page', 'Ask us about a loan')
await dialogClick('Make the form')
check('Missing required field is explained', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Source is needed on every record')`, 3000), short(await dlg()))
await clickText('+ Set a value', 'dialog[open] button')
await sleep(150)
await setVal('dialog[open] select[aria-label="Field 1"]', 'c__source')
await sleep(150)
await setVal('dialog[open] select[aria-label="Value of Source"]', 'Website')
await shot(OUT, 'p01-editor')
await dialogClick('Make the form')
check('Form made and listed with its link', await waitFor(`!document.querySelector('dialog[open]') && document.body.innerText.includes('Taking answers') && document.body.innerText.includes('/f/pf_')`, 6000), short(await body()))
const forms = (await call('/public-forms')).json.forms
const form = forms[0]
check('Server has the form with Mobile required and Source fixed', form?.fields.find((x) => x.field === 'c__mobile')?.required === true && form.defaults.c__source === 'Website', short(JSON.stringify(form)))
await shot(OUT, 'p02-list')

// 2. A stranger answers it (no session at all).
await js(`localStorage.clear(); sessionStorage.clear()`)
await go(`${B}/f/${form.id}`, 1500)
check('Public page opens without signing in', await waitFor(`document.body.innerText.includes('Ask us about a loan') && document.body.innerText.includes('E2E pforms')`, 8000), short(await body()))
check('Shows only the chosen questions, and the consent box', await js(`['Your name', 'Mobile', 'Looking for', 'Message'].every(t => document.body.innerText.includes(t)) && !document.body.innerText.includes('Source') && document.body.innerText.includes('I agree to be contacted')`))
check('The trap field is off screen and out of the keyboard order', await js(`(() => { const i = document.querySelector('input[name=website]'); return !!i && i.tabIndex === -1 && i.getBoundingClientRect().right < 0 })()`))
await js(`document.querySelector('button[type=submit]').click()`)
check('Empty send lists what is needed', await waitFor(`document.body.innerText.includes('answers need attention') && document.body.innerText.includes('Mobile is needed.')`, 3000), short(await body()))
await byLabel('Your name', 'Kavya Iyer', 'main')
await byLabel('Mobile', '9876543210', 'main')
await byLabel('Looking for', 'Loan', 'main')
await byLabel('Message', 'Please call after 5 pm.', 'main')
await js(`[...document.querySelectorAll('main label')].find(l => l.textContent.includes('I agree'))?.querySelector('input')?.click()`)
await shot(OUT, 'p03-public')
const opened = Date.now()
await sleep(Math.max(0, 3200 - (Date.now() - opened)))
const t0 = Date.now()
await js(`document.querySelector('button[type=submit]').click()`)
check('Sent, with a thank-you and a reference', await waitFor(`document.body.innerText.includes('Sent') && document.body.innerText.includes('Your reference: ENQ-')`, 20000), short(await body()))
check('Sending took under 5 seconds (check solved while typing)', Date.now() - t0 < 5000, `${Date.now() - t0} ms`)
await shot(OUT, 'p04-sent')
const ref = await js(`document.body.innerText.match(/ENQ-[A-Z0-9]+/)?.[0]`)
const rec = (await call(`/data/${O}/${ref}`)).json.record
check('Record made with the answers and Source = Website', rec?.data?.c__name === 'Kavya Iyer' && rec.data.c__source === 'Website' && rec.data.c__mobile, short(JSON.stringify(rec)))

// 3. Too fast: a script that fills and sends at once.
await go(`${B}/f/${form.id}`, 300)
await waitFor(`document.body.innerText.includes('Ask us about a loan')`, 8000)
await byLabel('Your name', 'Quick Bot', 'main')
await byLabel('Mobile', '9123456780', 'main')
await js(`[...document.querySelectorAll('main label')].find(l => l.textContent.includes('I agree'))?.querySelector('input')?.click()`)
await js(`document.querySelector('button[type=submit]').click()`)
check('Sending at once is refused, answers kept', await waitFor(`document.body.innerText.includes('That was very quick')`, 8000) && (await js(`[...document.querySelectorAll('input')].some(i => i.value === 'Quick Bot')`)), short(await body()))
await sleep(3300)
await js(`document.querySelector('button[type=submit]').click()`)
check('Pressing Send again after a moment works', await waitFor(`document.body.innerText.includes('Your reference: ENQ-')`, 20000), short(await body()))

// 4. A bot filling the trap through the API gets a thank-you and nothing is saved.
const pg = (await call(`/public/forms/${form.id}`, {}, null)).json
const before = (await call(`/data/${O}?limit=50`)).json.total
const trap = await call(`/public/forms/${form.id}`, { body: { token: pg.challenge.token, nonce: 0, answers: { c__name: 'Bot', c__mobile: '9000000000' }, consent: true, website: 'http://cheap.example' } }, null)
check('Trap answer looks accepted to the bot', trap.status === 201 && trap.json.ok === true, short(JSON.stringify(trap)))
check('…but nothing was saved', (await call(`/data/${O}?limit=50`)).json.total === before)
const forged = await call(`/public/forms/${form.id}`, { body: { token: 'pf_x.abc.1.zzz', nonce: 1, answers: { c__name: 'Bot', c__mobile: '9000000001' }, consent: true } }, null)
check('A made-up token is refused', forged.status === 400 && forged.json.code === 'CHALLENGE_EXPIRED', short(JSON.stringify(forged)))

// 5. Admin sees taken and refused answers, and the inbox message.
await go(`${B}/admin`, 600)
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
await go(`${B}/studio/connections?tab=forms`, 2500)
check('List counts taken and refused in the last day', await waitFor(`document.body.innerText.includes('2 taken') && /[2-9] refused/.test(document.body.innerText)`, 8000), short(await body()))
await js(`document.querySelector('main button[aria-label^="More for Website enquiry"]').click()`)
await clickText('Answers and refusals')
check('Log shows why answers were refused', await waitFor(`['trap field filled', 'sent too fast', 'token not valid'].every(t => (document.querySelector('dialog[open]')?.innerText ?? '').includes(t)) && (document.querySelector('dialog[open]')?.innerText ?? '').includes('Taken')`, 6000), short(await dlg()))
await shot(OUT, 'p05-log')
await dialogClick('Close')
const inbox = (await call('/notifications')).json
check('Admin was told in the inbox', JSON.stringify(inbox).includes('New answer: Website enquiry'), short(JSON.stringify(inbox).slice(0, 300)))

// 6. Pause: the link says so.
await js(`document.querySelector('main button[aria-label^="More for Website enquiry"]').click()`)
await clickText('Pause')
check('Paused in the list', await waitFor(`document.body.innerText.includes('Paused')`, 5000))
await js(`localStorage.clear()`)
await go(`${B}/f/${form.id}`, 1500)
check('Paused link says it is not taking answers', await waitFor(`document.body.innerText.includes('not taking answers just now')`, 6000), short(await body()))
await go(`${B}/f/pf_doesnotexist12345`, 1500)
check('A guessed link finds nothing', await waitFor(`document.body.innerText.includes('This form is not available')`, 6000))

// 7. Phone.
await call(`/public-forms/${form.id}`, { method: 'PATCH', body: { status: 'live' } })
await viewport(390, 844)
await go(`${B}/f/${form.id}`, 1500)
check('Public form fits a phone', await waitFor(`document.body.innerText.includes('Ask us about a loan')`, 8000) && (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'p06-phone')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[0134]|status of 409|status of 410|status of 422|Geolocation|geolocation/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 8).join(' || '))
const bad = httpLog.filter((h) => !/(^|\s)40[13] .*\/auth\/(me|logout)/.test(h) && !/(^|\s)4(00|04|10|22) .*\/public\/forms\//.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
