// No-code admin: one industry chosen at account set-up, its ready logic, suggestions, a custom form, a workflow
// from activity steps, conditions as rows, and renaming terms. Chrome on 9334, preview on 5176, API on 8788 (fresh DB).
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 220)
const admin = await customerSession(API, 'field-service', 'nocode')
const api = async (path, init = {}) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const setValue = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)} || l.firstChild?.textContent?.trim() === ${JSON.stringify(label)}); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const draftItems = async () => {
  const id = await js(`localStorage.getItem('mithra.studio.changeset')`)
  return id ? (await api(`/metadata/changesets/${id}`)).items : []
}

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
logs.length = 0
http.length = 0

// 1. The Industry page recommends the module MITHRA set the account up with.
await go(`${B}/studio/templates`, 2500)
check('Industry page recommends the account’s module', await waitFor(`document.body.innerText.includes('Recommended: MITHRA set up your account for this module')`, 8000), short(await body()))
const firstCard = await js(`document.querySelector('main h2')?.innerText`)
check('The recommended module is listed first', firstCard === 'Field Service & Maintenance' || /Field Service/i.test(firstCard ?? ''), firstCard)
const navAdmin = await js(`[...document.querySelectorAll('aside nav')].map(n => n.textContent).join(' | ')`)
check('Admin menu: Industry, Forms, Workflows & rules, Names & terms', ['Industry', 'Forms', 'Workflows & rules', 'Names & terms'].every((x) => navAdmin.includes(x)) && !navAdmin.includes('Modules'), navAdmin)
let sug = await api('/builder/suggestions')
check('Before installing, suggestions follow the account’s module', sug.industry?.id === 'field-service' && sug.industry.source === 'account', short(JSON.stringify(sug.industry)))
await shot(OUT, 'n01-industry')

const inst = await api('/templates/field-service/install', { method: 'POST' })
const ap = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
await api('/templates/field-service/sample-data', { method: 'POST' })
check('Field service installed', !!ap.snapshot_seq, short(JSON.stringify(ap)))

// 2. Logic: the module's ready logic in plain words, with switches and suggestions.
await go(`${B}/studio/logic?object=mw__work_order`, 3000)
await waitFor(`document.body.innerText.includes('Happens automatically')`, 10000)
let text = await body()
check('Logic shows the module’s automations', text.includes('P1 breakdown: flag it') && text.includes('Escalate to P1 (button)'), short(text))
check('Conditions read in plain words', text.includes('Priority is “P1”'), short(text.slice(text.indexOf('Happens automatically'), text.indexOf('Happens automatically') + 400)))
check('Steps of the work are listed', text.includes('Steps of the work') && text.includes('Resolved'))
check('Suggestions for the industry are shown with reasons', await waitFor(`document.body.innerText.includes('Suggested for Field Service')`, 6000) && text.includes('Ask the AI Builder') || (await body()).includes('Ask the AI Builder'))
const sw = 'input[role=switch][aria-label^="P1 breakdown: flag it"]'
check('Automation switch is on', await js(`document.querySelector(${JSON.stringify(sw)})?.checked === true`))
await js(`document.querySelector(${JSON.stringify(sw)}).click()`)
await waitFor(`document.querySelector(${JSON.stringify(sw)})?.checked === false`, 6000)
const autos = (await api('/automations')).automations
check('Switching it off in Logic stops it', autos.find((a) => a.key === 'mw__work_order.mw__p1_alert')?.on === false)
await js(`document.querySelector(${JSON.stringify(sw)}).click()`)
check('…and on again', await waitFor(`document.querySelector(${JSON.stringify(sw)})?.checked === true`, 6000))
await shot(OUT, 'n02-logic')
await clickText('Add', 'main ul li button')
check('Adding a suggestion puts it in the draft', await waitFor(`document.body.innerText.includes('Added')`, 8000))
check('The suggestion is in the working changeset', (await draftItems()).some((i) => i.key.includes('c__')), JSON.stringify((await draftItems()).map((i) => i.key)))
await go(`${B}/studio/builder?prompt=${encodeURIComponent('Add a preventive maintenance checklist for chillers')}`, 2500)
check('AI Builder idea opens the builder with the prompt filled in', await waitFor(`[...document.querySelectorAll('main textarea')].some(t => t.value.includes('preventive maintenance'))`, 6000))

// 3. A custom form built from questions, done as field work, following the Field visit steps.
await go(`${B}/studio/forms`, 2500)
check('Forms lists the industry’s forms', await waitFor(`document.body.innerText.includes('Work order') && document.body.innerText.includes('Edit form')`, 8000))
await clickText('Create a custom form')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await byLabel('Form name', 'Site survey')
await setValue('dialog[open] input[aria-label="Question 1"]', 'Signal strength')
await setValue('dialog[open] select[aria-label="Question 1 answer type"]', 'picklist')
await sleep(200)
await setValue('dialog[open] input[aria-label="Question 1 options"]', 'Good, Weak, None')
await clickText('Add question', 'dialog[open] button')
await sleep(200)
await setValue('dialog[open] input[aria-label="Question 2"]', 'Antenna height')
await setValue('dialog[open] select[aria-label="Question 2 answer type"]', 'number')
await byLabel('Steps it goes through', 'visit')
await shot(OUT, 'n03-custom-form')
await clickText('Save form', 'dialog[open] button')
check('Custom form staged and opened', await waitFor(`location.pathname === '/studio/forms/c__site_survey'`, 8000), await js('location.pathname'))
let items = await draftItems()
check('Form, questions, work fields and its workflow are staged together', ['c__site_survey', 'c__site_survey.c__signal_strength', 'c__site_survey.c__assigned_to', 'c__site_survey.c__stage', 'c__site_survey.c__main_form'].every((k) => items.some((i) => i.key === k)) && items.some((i) => i.component_type === 'workflow' && i.key.startsWith('c__site_survey.')), items.map((i) => i.key).join(', '))
check('The custom form gets its own app tile', items.some((i) => i.component_type === 'app' && i.definition?.objects?.includes('c__site_survey') && i.definition.label === 'Site surveys'), items.filter((i) => i.component_type === 'app').map((i) => JSON.stringify(i.definition)).join(' | '))

// 4. Workflow from the steps of the activity.
await go(`${B}/studio/objects/c__site_survey?tab=workflow`, 2500)
check('Workflow tab opens on the steps', await waitFor(`document.body.innerText.includes('Steps, in order') && !!document.querySelector('input[aria-label="Step 2 name"]')`, 8000), short(await body()))
await setValue('input[aria-label="Step 2 name"]', 'On site')
await js(`[...document.querySelectorAll('main label')].filter(l => l.textContent.trim() === 'Needs approval')[1]?.querySelector('input')?.click()`)
await sleep(300)
text = await body()
check('Preview shows the buttons and the approval', text.includes('What field teams will see') && text.includes('approval by Branch manager') && text.includes('On site'), short(text.slice(text.indexOf('What field teams will see'), text.indexOf('What field teams will see') + 300)))
await shot(OUT, 'n04-steps')
await clickText('Save changes')
await sleep(1200)
items = await draftItems()
const wf = items.find((i) => i.component_type === 'workflow' && i.key.startsWith('c__site_survey.'))?.definition
check('Staged workflow has the renamed step and an approval', !!wf && wf.states.some((s) => s.label === 'On site') && wf.transitions.some((t) => t.approval), short(JSON.stringify(wf?.states)))

// 5. Conditions as rows: guard an action without writing a formula.
await clickText('Every action in detail')
await waitFor(`document.body.innerText.includes('Stages') && document.querySelectorAll('main details').length > 0`, 6000)
await js(`document.querySelector('main details summary').click()`)
await sleep(300)
await clickText('Add condition', 'main details[open] button')
await sleep(200)
await setValue('main details[open] select[aria-label="Condition 1: field"]', 'c__signal_strength')
await sleep(150)
await setValue('main details[open] select[aria-label="Condition 1: value"]', 'Good')
check('Rows make a valid condition without showing the formula', await waitFor(`(() => { const t = document.querySelector('main details[open]')?.innerText ?? ''; return t.includes('Valid') && !t.includes('c__signal_strength') })()`, 4000), short(await js(`document.querySelector('main details[open]')?.innerText`)))
await clickText('Formula', 'main details[open] button')
check('…and the formula view shows the same expression', await js(`document.querySelector('main details[open] textarea')?.value === "c__signal_strength = 'Good'"`))
await shot(OUT, 'n05-condition')
await clickText('Save changes')
await sleep(1200)
const wf2 = (await draftItems()).find((i) => i.component_type === 'workflow' && i.key.startsWith('c__site_survey.'))?.definition
check('Guard staged on the first action', wf2?.transitions[0]?.guard === "c__signal_strength = 'Good'", short(JSON.stringify(wf2?.transitions[0])))

// 6. Names & terms: call a work order a job card everywhere.
await go(`${B}/studio/terms?object=mw__work_order`, 2500)
await waitFor(`document.body.innerText.includes('Swap a word everywhere')`, 8000)
await byLabel('Word', 'Work order')
await byLabel('Becomes', 'Job card')
check('Swap previews where it applies', await waitFor(`[...document.querySelectorAll('main button')].some(b => /Rename in [1-9]/.test(b.textContent))`, 4000), short(await body()))
await clickText('Rename in')
check('Swap staged', await waitFor(`document.body.innerText.includes('is now “Job card”')`, 8000))
await shot(OUT, 'n06-terms')

// 6b. Role names: “Branch manager” becomes “Area lead” at once, without publishing.
await byLabel('Manages a team', 'Area lead')
await clickText('Save role names')
check('Role names saved', await waitFor(`document.body.innerText.includes('Everyone sees the new names now.')`, 6000), short(await body()))
check('Server keeps the new name', (await api('/terms')).roles.branch_manager === 'Area lead')
await go(`${B}/studio/users`, 2500)
await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.includes('Add person') && !b.disabled)`, 8000)
await clickText('Add person', 'main button')
check('Adding a person offers the new role name', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Area lead') && !document.querySelector('dialog[open]').innerText.includes('Branch manager')`, 6000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
await js(`document.querySelector('dialog[open]')?.close()`)
await go(`${B}/studio/objects/c__site_survey?tab=workflow`, 2500)
check('Workflow preview uses the new role name', await waitFor(`document.body.innerText.includes('approval by Area lead')`, 8000), short(await body()))

// 7. Publish everything staged and check what field teams get.
const csId = await js(`localStorage.getItem('mithra.studio.changeset')`)
const plan = await api(`/metadata/changesets/${csId}/plan`, { method: 'POST' })
check('Everything staged plans as valid', plan.status !== 'invalid', short(JSON.stringify(plan.errors)))
const pub = await api(`/metadata/changesets/${csId}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
check('Published', !!pub.snapshot_seq, short(JSON.stringify(pub)))
const snap = await api('/metadata/snapshot')
check('Work orders are now called job cards', snap.objects.mw__work_order.label === 'Job card' && snap.workflows.mw__work_order.label !== undefined, snap.objects.mw__work_order.label)
check('Site survey is field work with its steps', !!snap.objects.c__site_survey?.work && snap.workflows.c__site_survey.states.some((s) => s.label === 'On site'))
check('Its app is published', snap.apps.some((a) => a.objects.includes('c__site_survey')))
check('State picklist follows the stages', snap.fields.c__site_survey.find((f) => f.api_name === 'c__stage').picklist_values.some((p) => p.label === 'On site'))
sug = await api('/builder/suggestions')
check('After installing, suggestions follow the installed industry, minus the one added', sug.industry?.source === 'installed' && sug.suggestions.length >= 1, short(JSON.stringify(sug.suggestions.map((s) => s.id))))

await viewport(390, 844)
await go(`${B}/studio/logic`, 2500)
check('Logic fits a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await go(`${B}/studio/objects/c__site_survey?tab=workflow`, 2500)
check('Steps builder fits a phone', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'n07-phone')

const errs = logs.filter((l) => !/GL Driver|favicon|GSI_LOGGER|status of 40[13]/.test(l))
check('No console errors', errs.length === 0, errs.slice(0, 5).join(' | '))
const bad = http.filter((h) => !/ 40[13] .*\/(templates\/.*\/install|auth\/(me|logout))/.test(h))
check('No failed requests', bad.length === 0, bad.slice(0, 5).join(' | '))
summary()
process.exit(0)
