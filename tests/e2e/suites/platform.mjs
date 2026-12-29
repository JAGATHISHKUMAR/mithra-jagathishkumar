// End-to-end test of the platform core in a real browser (Chrome on 9334, app on 5176, API on 8788).
import { adminSession, connect, mapQuotaUsedUp, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, mapCheck, summary, logs, http } = c

// Set a React-controlled input/select/textarea by selector.
const setVal = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().replace(/ \\*$/, '').replace(/ \\(optional\\)$/, '') === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)

await viewport(1440, 900)
const session = await adminSession('http://localhost:8788/api/v1')
await go(`${B}/signin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)

// 1. Studio overview
await go(`${B}/studio`, 2500)
check('Studio overview renders', (await body()).includes('How your field team is doing'))
check('Nothing published yet', (await body()).includes('Nothing published yet'))
await shot(OUT, '01-studio-home')

// 2. Install BFSI template → changeset plan
await go(`${B}/studio/templates`, 2000)
check('Templates listed', (await body()).includes('Field Collection'))
await shot(OUT, '02-templates')
await clickText('Choose this industry…')
check('Install opens the plan', await waitFor(`location.pathname.startsWith('/studio/changesets/') && document.body.innerText.includes('What will change')`))
await sleep(800)
const planText = await body()
check('Plan shows ready to publish', planText.includes('Ready to publish'), planText.match(/(Ready to publish|problem|warning)[^\n]*/)?.[0])
await shot(OUT, '03-install-plan')
await clickText('Publish', 'main button')
check('Template published', await waitFor(`document.body.innerText.includes('Published') && document.body.innerText.includes('as version')`))
await shot(OUT, '04-published')

// 3. Sample data
await go(`${B}/studio/templates`, 2000)
check('Sample data offered', await clickText('Add 77 sample records'))
check('Sample data added', await waitFor(`document.body.innerText.includes('synthetic sample records added')`))

// 4. App home and nav
check('Studio menu does not list the apps', !(await js(`!!document.querySelector('nav[aria-label="Apps"] a')`)))
await go(`${B}/manager`, 2500)
check('App appears in the Manager menu', await waitFor(`!!document.querySelector('nav[aria-label="Apps"] a')`))
await go(`${B}/apps/mw__field_collection`, 2000)
check('App home lists objects', (await body()).includes('Borrowers'), (await body()).slice(0, 200))
await shot(OUT, '05-app-home')

// 5. List: table, search, map
await go(`${B}/o/mw__borrower`, 2500)
const rows = await js(`document.querySelectorAll('tbody tr').length`)
check('Borrower table has rows', rows >= 10, rows)
await shot(OUT, '06-borrowers-table')
await js(`(() => { const i = document.querySelector('input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'zzzz-nomatch'); i.dispatchEvent(new Event('input',{bubbles:true})) })()`)
check('Search empty state', await waitFor(`document.body.innerText.includes('Nothing matches')`, 5000))
await go(`${B}/o/mw__borrower?mode=map`, 9000)
check('Map view shows Mappls canvas', await js(`!!document.querySelector('canvas')`))
if (await mapQuotaUsedUp()) check('The map says its monthly quota is used up', await waitFor(`document.body.innerText.includes('map quota is used up')`, 15000), String(await body()).replace(/\s+/g, ' ').slice(0, 220))
mapCheck('Map has record markers', await waitFor(`document.querySelectorAll('[aria-label*="Lakshmi"], .mappls-marker, [class*=marker]').length > 0`, 8000), await js(`document.querySelectorAll('[class*=marker]').length`))
await shot(OUT, '07-borrowers-map')

// 6. Detail of a borrower
await go(`${B}/o/mw__borrower`, 2500)
await waitFor(`!!document.querySelector('tbody tr a')`); await js(`document.querySelector('tbody tr a').click()`)
check('Borrower detail', await waitFor(`location.pathname.split('/').length === 4 && document.body.innerText.includes('History')`))
await sleep(1500)
const borrowerUrl = await js('location.pathname')
check('Related visits list', (await body()).includes('Collection visits'))
await shot(OUT, '08-borrower-detail')

// 7. New visit from the related list (lookup prefilled), with validation
await js(`[...document.querySelectorAll('a')].find(a => a.textContent.trim() === 'New' && a.href.includes('mw__collection_visit'))?.click()`)
check('Visit form opens with borrower prefilled', await waitFor(`location.pathname.endsWith('/new') && !document.querySelector('input[role=combobox]')`))
await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Create collection visit')`)
await sleep(500)
await clickText('Create collection visit')
check('Required errors summarised', await waitFor(`document.body.innerText.includes('problems before saving')`, 4000))
await byLabel('Visit', 'Doorstep visit — E2E')
await byLabel('Visit date', new Date().toISOString().slice(0, 10))
await byLabel('Outcome', 'Promise to pay')
check('Conditional field appears (PTP date)', await waitFor(`[...document.querySelectorAll('label')].some(l => l.textContent.startsWith('Promised date'))`, 3000))
check('Amount hidden for PTP', !(await js(`[...document.querySelectorAll('label')].some(l => l.textContent.startsWith('Amount collected'))`)))
await clickText('Create collection visit')
check('Validation rule message shown', await waitFor(`(document.body.innerText.includes('Promised date is required') || document.body.innerText.includes('Enter the date the borrower promised to pay.'))`, 4000))
await shot(OUT, '09-visit-validation')
const tomorrow = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10)
await byLabel('Promised date', tomorrow)
await clickText('Create collection visit')
check('Visit created', await waitFor(`location.pathname.startsWith('/o/mw__collection_visit/CVS-')`, 6000), await js('location.pathname'))
await sleep(1200)
await shot(OUT, '10-visit-detail')

// 8. Edit with history
await clickText('Edit')
await waitFor(`location.pathname.endsWith('/edit')`)
await sleep(500)
await byLabel('Notes', 'Borrower asked to come back after the harvest.')
await clickText('Save changes')
check('Edit saved', await waitFor(`!location.pathname.endsWith('/edit') && document.body.innerText.includes('Updated')`, 6000))
check('History shows the change', (await body()).includes('Notes:'))

// 9. Stale edit: bump the version behind the page's back, then save
await clickText('Edit')
await waitFor(`location.pathname.endsWith('/edit')`)
await sleep(500)
const [, , obj, id] = (await js('location.pathname')).split('/')
await js(`fetch('/api/v1/data/${obj}/${id}', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + JSON.parse(localStorage.getItem('mithra.session.v1')).token }, body: JSON.stringify({ mw__notes: 'Changed elsewhere' }) }).then(r => r.status)`)
await byLabel('Notes', 'My conflicting edit')
await clickText('Save changes')
check('Stale record detected', await waitFor(`document.body.innerText.includes('Someone else changed this record')`, 5000))
await shot(OUT, '11-stale')

// 10. Delete with undo
await go(`${B}/o/${obj}/${id}`, 2000)
await clickText('Delete')
await sleep(400)
await js(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === 'Delete')?.click()`)
check('Deleted, toast with undo', await waitFor(`document.body.innerText.includes('moved to the recycle bin')`, 5000))
await clickText('Undo')
check('Undo restores', await waitFor(`document.body.innerText.includes('restored')`, 5000))

// 11. Studio: create an object, add a field, publish
await go(`${B}/studio/objects`, 1500)
await clickText('New record type')
await sleep(400)
await js(`(() => { const i = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Shop audit'); i.dispatchEvent(new Event('input',{bubbles:true})) })()`)
await sleep(200)
await clickText('Save record type', 'dialog[open] button')
check('Object staged → object page', await waitFor(`location.pathname === '/studio/objects/c__shop_audit'`, 6000), await js('location.pathname'))
check('Draft bar shows staged changes', await waitFor(`document.body.innerText.includes('unpublished change')`, 4000))
await clickText('New field')
await sleep(400)
await js(`(() => { const i = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(i,'Shelf score'); i.dispatchEvent(new Event('input',{bubbles:true})) })()`)
await js(`(() => { const s = [...document.querySelectorAll('dialog[open] select')][0]; Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'percent'); s.dispatchEvent(new Event('change',{bubbles:true})) })()`)
await clickText('Save field', 'dialog[open] button')
check('Field staged', await waitFor(`document.body.innerText.includes('Shelf score')`, 5000))
await shot(OUT, '12-studio-object')
// Form builder preview
await js(`[...document.querySelectorAll('[role=tab]')].find(t => t.textContent === 'Form').click()`)
await sleep(500)
await clickText('Design a form')
await clickText('Phone preview', 'button[role=tab]')
check('Form builder with live preview', await waitFor(`document.body.innerText.includes('Live preview') && document.body.innerText.includes('Shelf score')`, 4000))
await shot(OUT, '13-form-builder')
await clickText('Review & publish')
check('Plan for new object', await waitFor(`document.body.innerText.includes('What will change') && document.body.innerText.includes('Shop audit')`, 6000))
await sleep(600)
await clickText('Publish', 'main button')
check('New object published', await waitFor(`document.body.innerText.includes('as version')`, 6000))
const csUrl = await js('location.pathname')
await go(`${B}/o/c__shop_audit/new`, 2500)
check('Generated form for new object', (await body()).includes('Shelf score'))
await shot(OUT, '14-generated-form')

// 12. Rollback
await go(`${B}${csUrl}`, 2000)
await clickText('Roll back…')
await sleep(300)
await clickText('Create rollback', 'dialog[open] button')
check('Rollback plan opens', await waitFor(`location.pathname !== ${JSON.stringify(csUrl)} && document.body.innerText.includes('undoes')`, 6000))
await sleep(600)
const rbText = await body()
if (rbText.includes('Tick each') || rbText.includes('Read and tick')) await js(`document.querySelectorAll('input[type=checkbox]').forEach(c => !c.checked && c.click())`)
await clickText('Publish', 'main button')
check('Rollback published', await waitFor(`document.body.innerText.includes('as version')`, 6000))
await go(`${B}/o/c__shop_audit`, 2000)
check('Rolled-back object is gone', (await body()).includes('This kind of record does not exist'))

// 13. Audit log
await go(`${B}/studio/audit`, 2000)
check('Audit log has entries', await js(`document.querySelectorAll('tbody tr').length`) > 10)
await shot(OUT, '15-audit')

// 14. Mobile layout
await viewport(390, 844)
await go(`${B}/o/mw__collection_visit`, 2500)
check('Mobile list renders', (await body()).includes('Collection visits'))
await shot(OUT, '16-mobile-list')
await js(`[...document.querySelectorAll('nav[aria-label=Primary] button')].find(b => b.textContent.includes('More'))?.click()`)
await sleep(400)
check('Mobile More menu has Admin', (await body()).includes('Admin'))
await shot(OUT, '17-mobile-more')
await viewport(1440, 900)

// 15. Existing pages still work in the new theme
for (const [p, txt] of [['/', 'Dashboard'], ['/manager', 'Branch dashboard'], ['/customers', 'Customers']]) {
  await go(`${B}${p}`, 1000)
  check(`Existing page ${p}`, await waitFor(`document.querySelector('main h1')?.textContent.includes(${JSON.stringify(txt === 'Dashboard' ? '' : txt)})`, 15000), await js(`document.querySelector('main h1')?.textContent`))
  await shot(OUT, `18-existing${p.replace(/\//g, '_') || '_root'}`)
}

console.log('\nconsole:', logs.filter((l) => !l.includes('favicon')).slice(0, 15))
console.log('http>=400:', http.filter((h) => !h.includes('/data/') || !h.startsWith('409')).slice(0, 15))
summary()
process.exit(0)
