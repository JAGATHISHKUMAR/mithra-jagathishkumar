// Onboarding end to end: the Console creates a company (name, contact person, industry) with the industry set up at
// once; its admin builds a form with amount, number, text and dropdown questions and publishes it; a field officer
// fills it in on the field app, where the dropdown is a real dropdown. Chrome on 9334, preview 5176, API 8788 (fresh).
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 240)
const call = async (path, init = {}, token) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  const text = await r.text()
  return { status: r.status, json: text ? JSON.parse(text) : {} }
}
const setValue = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (label, v, scope = '') => js(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(`${scope} label`.trim())})].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.firstChild?.textContent?.trim() === ${JSON.stringify(label)}); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const as = async (session, path, wait = 2500) => {
  await go(`${B}/signin`, 500)
  await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)
  await go(`${B}${path}`, wait)
}

await viewport(1440, 900)
const op = await call('/auth/operator-setup', { body: { name: 'Onboard Ops', username: 'onb-ops', password: 'operator-pass-9' } })
check('Operator created on a fresh server', op.status === 201, short(JSON.stringify(op.json)))

// 1. The Console's New customer form: company, contact person, industry, set up now.
await as(op.json, '/operator/customers/new', 3000)
check('New customer form asks for company, contact person and industry', await waitFor(`['Company name', 'Contact person', 'Industry', 'Set up the industry now'].every(t => document.body.innerText.includes(t))`, 8000), short(await body()))
check('Set up now is ticked by default', await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('Set up the industry now'))?.querySelector('input')?.checked === true`))
await byLabel('Company name', 'Sri Lakshmi Services')
await byLabel('Name', 'Lakshmi Rao')
await byLabel('Mobile number', '9876543210')
await byLabel('Username', 'lakshmi')
await byLabel('Password', 'company-pass-1')
await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith('Field Service')); document.getElementById(l.htmlFor).click() })()`)
await byLabel('Reason', 'New pilot customer')
await shot(OUT, 'b01-new-customer')
await submit('Create customer')
check('Customer created with its industry set up', await waitFor(`document.body.innerText.includes('Sri Lakshmi Services created.') && document.body.innerText.includes('is set up and live')`, 15000), short(await body()))
await shot(OUT, 'b02-created')

// 2. The contact person signs in and finds the industry ready.
const adm = (await call('/auth/login', { body: { username: 'lakshmi', password: 'company-pass-1' } })).json
check('Contact person signs in as the org admin', adm.user?.role === 'org_admin', short(JSON.stringify(adm)))
const tpl = (await call('/templates', {}, adm.token)).json.templates.find((t) => t.id === 'field-service')
check('Field Service is installed already', tpl?.installed === true, short(JSON.stringify(tpl)))
await as(adm, '/studio', 3000)
check('Overview shows setup with the industry step done', await waitFor(`document.body.innerText.includes('Continue setup') && document.body.innerText.includes('1 of 5 steps')`, 8000), short(await body()))
await shot(OUT, 'b03-admin-home')

// 3. A form with amount, number, text and dropdown questions.
await go(`${B}/studio/forms`, 2500)
await waitFor(`document.body.innerText.includes('Create a custom form')`, 8000)
await clickText('Create a custom form')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
const kinds = await js(`[...document.querySelectorAll('dialog[open] select[aria-label="Question 1 answer type"] option')].map(o => o.textContent)`)
check('Answer types in plain words', ['Short answer', 'Number', 'Amount (₹)', 'Percent', 'Date and time', 'Dropdown (pick one)', 'Pick several (tick boxes)', 'Email'].every((k) => kinds.includes(k)), kinds.join(', '))
await byLabel('Form name', 'Site visit report')
const qs = [['Customer remarks', 'text'], ['Amount collected', 'currency'], ['Units installed', 'number'], ['Site condition', 'picklist', 'Good, Needs repair, Unsafe'], ['Work done', 'multi_picklist', 'Inspection, Cleaning, Repair']]
for (let i = 0; i < qs.length; i++) {
  if (i) { await clickText('Add question', 'dialog[open] button'); await sleep(150) }
  await setValue(`dialog[open] input[aria-label="Question ${i + 1}"]`, qs[i][0])
  await setValue(`dialog[open] select[aria-label="Question ${i + 1} answer type"]`, qs[i][1])
  await sleep(150)
  if (qs[i][2]) await setValue(`dialog[open] input[aria-label="Question ${i + 1} options"]`, qs[i][2])
}
await shot(OUT, 'b04-form')
await clickText('Save form', 'dialog[open] button')
check('Form staged', await waitFor(`location.pathname === '/studio/forms/c__site_visit_report'`, 8000), await js('location.pathname'))
const cs = await js(`localStorage.getItem('mithra.studio.changeset')`)
const plan = (await call(`/metadata/changesets/${cs}/plan`, { method: 'POST' }, adm.token)).json
const ap = await call(`/metadata/changesets/${cs}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: (plan.warnings ?? []).map((w) => w.id) } }, adm.token)
check('Form published', ap.status === 200 && !!ap.json.snapshot_seq, short(JSON.stringify(ap.json)))
const fields = (await call('/metadata/describe/c__site_visit_report', {}, adm.token)).json
const types = Object.fromEntries((fields.fields ?? fields.object?.fields ?? []).map((f) => [f.api_name, f.datatype]))
check('Fields have the chosen types', types.c__amount_collected === 'currency' && types.c__units_installed === 'number' && types.c__customer_remarks === 'text' && types.c__site_condition === 'picklist' && types.c__work_done === 'multi_picklist', short(JSON.stringify(types)))

// 4. A field officer fills it in on the field app: the dropdown is a <select>.
const team = await call('/data/mw__officer', { body: { mw__name: 'Arun Kumar', mw__code: 'FO-01' } }, adm.token)
check('Team member added', team.status === 201, short(JSON.stringify(team.json)))
const mk = await call('/auth/users', { body: { username: 'arun', name: 'Arun Kumar', role: 'field_officer', password: 'field-pass-1', person_record_id: team.json.id ?? team.json.record?.id } }, adm.token)
check('Field officer login added', mk.status === 201, short(JSON.stringify(mk.json)))
const fo = (await call('/auth/login', { body: { username: 'arun', password: 'field-pass-1' } })).json
await viewport(412, 900)
const officerId = team.json.id ?? team.json.record?.id
await as(fo, `/o/c__site_visit_report/new?c__assigned_to=${officerId}`, 3500)
check('Field app opens the new form', await waitFor(`document.body.innerText.includes('Site condition') && document.body.innerText.includes('Amount collected')`, 8000), short(await body()))
const dd = await js(`(() => { const l = [...document.querySelectorAll('main label')].find(l => l.textContent.trim().startsWith('Site condition')); const el = l && document.getElementById(l.htmlFor); return el ? { tag: el.tagName, options: [...el.options].map(o => o.textContent) } : null })()`)
check('Site condition is a dropdown with the options', dd?.tag === 'SELECT' && ['Good', 'Needs repair', 'Unsafe'].every((o) => dd.options.includes(o)), short(JSON.stringify(dd)))
await byLabel('Title', 'Pump house, Jayanagar', 'main')
await byLabel('Due date', new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10), 'main')
await byLabel('Site condition', 'Needs repair', 'main')
await byLabel('Amount collected', '2500', 'main')
await byLabel('Units installed', '3', 'main')
await byLabel('Customer remarks', 'Wiring is loose', 'main')
await js(`[...document.querySelectorAll('main label')].find(l => l.textContent.trim() === 'Repair')?.querySelector('input')?.click()`)
await shot(OUT, 'b05-field-form')
await js(`[...document.querySelectorAll('main button')].find(b => /^(Save|Create)/.test(b.textContent.trim()))?.click()`)
await sleep(2500)
const recs = (await call('/data/c__site_visit_report', {}, fo.token)).json.records ?? []
const r = recs[0]?.data ?? recs[0] ?? {}
check('Saved with the dropdown, amount, number, text and ticked values', r.c__site_condition === 'Needs repair' && Number(r.c__amount_collected) === 2500 && Number(r.c__units_installed) === 3 && r.c__customer_remarks === 'Wiring is loose' && JSON.stringify(r.c__work_done ?? []).includes('Repair'), short(JSON.stringify(recs[0])))
await shot(OUT, 'b06-saved')
const errs = logs.filter((l) => /^(EXC|error)/.test(l) && !/401|favicon|Mappls|map|geolocation/i.test(l))
check('No page errors', errs.length === 0, short(errs.join(' | ')))
summary()
process.exit(0)
