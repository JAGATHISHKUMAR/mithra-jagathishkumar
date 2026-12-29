// Workflows and approvals in a real browser. Chrome on 9334, app on 5176, API on 8788 with an EMPTY database
// started with MITHRA_SETUP_CODE=E2ESETUP1.
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const admin = await adminSession('http://localhost:8788/api/v1')
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const api = async (path, tok, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const login = async (username, password) => (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()
const openAs = async (s, path) => {
  await go(`${B}/manifest.webmanifest`, 300)
  await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(s))})`)
  await go(`${B}${path}`, 2500)
}
const dialogText = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const typeIn = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)

// Setup: template, sample data, a branch manager and the field officer who owns the first draft waiver.
const tok = admin.token
const inst = await api('/templates/bfsi-field-collection/install', tok, { method: 'POST' })
check('Template plan is valid and includes the workflow', inst.plan.status !== 'invalid' && inst.plan.diff.some((d) => d.type === 'workflow'), inst.plan.status)
await api(`/metadata/changesets/${inst.changeset_id}/apply`, tok, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
const sample = await api('/templates/bfsi-field-collection/sample-data', tok, { method: 'POST' })
check('Sample data includes waiver requests', sample.created === 77, sample.created)
const waivers = (await api('/data/mw__waiver_request?limit=50', tok)).records
const small = waivers.find((w) => w.data.mw__status === 'Draft' && w.data.mw__amount < 10000)
const officerId = small.data.mw__officer
await api('/auth/users', tok, { method: 'POST', body: { username: 'meena', name: 'Meena Manager', role: 'branch_manager', password: 'manager-pass-1' } })
await api('/auth/users', tok, { method: 'POST', body: { username: 'ravi', name: 'Ravi Officer', role: 'field_officer', password: 'officer-pass-1', person_record_id: officerId } })
const fo = await login('ravi', 'officer-pass-1')
const bm = await login('meena', 'manager-pass-1')
check('Users created', !!fo.token && !!bm.token)

// 1. Officer opens a draft waiver: status, the Submit action, and a read-only status on the edit form.
await viewport(1440, 900)
await openAs(fo, `/o/mw__waiver_request/${small.id}`)
check('Record shows the workflow and its status', await waitFor(`document.body.innerText.includes('Waiver approval') && document.body.innerText.includes('Submit for approval')`, 10000), (await body()).slice(0, 300))
await shot(OUT, 'w01-draft')
await go(`${B}/o/mw__waiver_request/${small.id}/edit`, 2500)
check('Status cannot be edited on the form', await js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.startsWith('Status')); const el = l && document.getElementById(l.htmlFor); return !!el && el.disabled })()`))
check('Form explains how the status changes', (await body()).includes('Changes through the actions on the record'))
await go(`${B}/o/mw__waiver_request/${small.id}`, 2500)

// 2. Submit: the dialog shows who approves and asks for the reason (prefilled from the record).
await clickText('Submit for approval')
check('Submit dialog lists the approval step', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Who approves') && document.querySelector('dialog[open]')?.innerText.includes('Branch review')`, 4000), await dialogText())
check('Head office step not shown for a small waiver', !(await dialogText()).includes('Head office'))
await typeIn('dialog[open] textarea:last-of-type', 'Please approve – hospital papers attached.')
await shot(OUT, 'w02-submit-dialog')
await dialogClick('Submit for approval')
check('Record now waits for approval and is locked', await waitFor(`document.body.innerText.includes('Waiting for approval') && !document.querySelector('a[href$="/edit"]')`, 8000), (await body()).slice(0, 400))
check('Officer cannot decide their own request', (await body()).includes('You submitted this request, so someone else must decide it.'))
check('History records the submit with the comment', await waitFor(`document.body.innerText.includes('Submit for approval') && document.body.innerText.includes('hospital papers attached')`, 5000))
await shot(OUT, 'w03-waiting')

// 3. Officer's approvals page defaults to what they submitted.
await go(`${B}/approvals`, 2500)
check('Approvals is in the officer nav', (await js(`[...document.querySelectorAll('aside nav a')].map(a => a.textContent.trim())`)).includes('Approvals'))
check('Officer sees their submitted request', await waitFor(`document.body.innerText.includes('Submitted by me (1)')`, 6000), (await body()).slice(0, 300))

// 4. Manager: inbox, reject needs a reason, then reject.
await openAs(bm, '/approvals')
check('Manager inbox lists the request with its deadline', await waitFor(`document.body.innerText.includes('Waiting for me (1)') && /due in/.test(document.body.innerText)`, 8000), (await body()).slice(0, 400))
await shot(OUT, 'w04-inbox')
await clickText('Reject')
await sleep(400)
await dialogClick('Reject')
check('Rejecting without a reason is stopped', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('Say why')`, 3000), await dialogText())
await typeIn('dialog[open] textarea', 'Attach the discharge summary and resubmit.')
await dialogClick('Reject')
check('Rejected; inbox empty', await waitFor(`document.body.innerText.includes('Nothing is waiting for your decision.')`, 6000), (await body()).slice(0, 300))

// 5. Officer: sees the reason, reopens, resubmits; manager approves from the record page.
await openAs(fo, `/o/mw__waiver_request/${small.id}`)
check('Officer sees Rejected and can reopen', await waitFor(`document.body.innerText.includes('Rejected') && document.body.innerText.includes('Reopen as draft')`, 8000))
await clickText('Reopen as draft')
await sleep(400)
await dialogClick('Reopen as draft')
check('Back to Draft', await waitFor(`(() => { const b = [...document.querySelectorAll('main button')].map(b => b.textContent.trim()); return b.includes('Submit for approval') && !b.includes('Reopen as draft') })()`, 6000))
await js(`document.querySelector('main details')?.setAttribute('open', '')`)
check('Earlier request keeps the rejection reason', (await body()).includes('Attach the discharge summary'))
await shot(OUT, 'w05-reopened')
await clickText('Submit for approval')
await sleep(400)
await dialogClick('Submit for approval')
await waitFor(`document.body.innerText.includes('Waiting for approval')`, 6000)
await openAs(bm, `/o/mw__waiver_request/${small.id}`)
check('Manager can approve on the record', await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Approve')`, 8000))
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Approve').click()`)
await sleep(400)
check('Approve dialog says this is the last step', (await dialogText()).includes('last step'), await dialogText())
await dialogClick('Approve')
check('Approved; no further actions', await waitFor(`document.body.innerText.includes('No further actions')`, 6000), (await body()).slice(0, 400))
await shot(OUT, 'w06-approved')

// 6. A large waiver needs head office: the manager approves step 1, only the admin can approve step 2.
const big = (await api('/data/mw__waiver_request', fo.token, { method: 'POST', body: { mw__title: 'Penal interest waiver – flood', mw__borrower: small.data.mw__borrower, mw__kind: 'Penal interest', mw__amount: 15000, mw__reason: 'Shop flooded.' } })).record
check('Officer created a large waiver in Draft', big?.data.mw__status === 'Draft', JSON.stringify(big).slice(0, 200))
await api(`/data/mw__waiver_request/${big.id}/transitions/submit`, fo.token, { method: 'POST', body: {} })
await openAs(bm, '/approvals')
await waitFor(`document.body.innerText.includes('Waiting for me (1)')`, 6000)
check('Shows step 1 of 2', (await body()).includes('Step 1 of 2'))
await clickText('Approve')
await sleep(400)
check('Dialog says it moves on to head office', (await dialogText()).includes('Head office approval'), await dialogText())
await dialogClick('Approve')
check('Manager inbox empty after step 1', await waitFor(`document.body.innerText.includes('Nothing is waiting for your decision.')`, 6000))
await clickText('All requests')
check('All requests shows it still waiting', await waitFor(`document.body.innerText.includes('Penal interest waiver') && document.body.innerText.includes('Step 2 of 2')`, 6000), (await body()).slice(0, 500))
await openAs(admin, '/approvals')
check('Admin inbox has step 2', await waitFor(`document.body.innerText.includes('Waiting for me (1)') && document.body.innerText.includes('Head office approval')`, 8000), (await body()).slice(0, 400))
await clickText('Details')
await sleep(300)
await shot(OUT, 'w07-admin-inbox')
await clickText('Approve')
await sleep(400)
await dialogClick('Approve')
check('Admin approval finishes it', await waitFor(`document.body.innerText.includes('Nothing is waiting for your decision.')`, 6000))
const after = await api(`/data/mw__waiver_request/${big.id}`, tok)
check('Record is Approved', after.record.data.mw__status === 'Approved', after.record.data.mw__status)

// 7. Studio edits the workflow: every action in detail, with its approval chain and conditions.
await go(`${B}/studio/objects/mw__waiver_request?tab=workflow`, 3000)
await waitFor(`document.body.innerText.includes('Every action in detail')`, 8000)
await clickText('Every action in detail')
await waitFor(`document.querySelectorAll('main details').length > 0`, 6000)
await js(`document.querySelectorAll('main details').forEach((d) => { d.open = true })`)
await sleep(400)
const wfText = await js(`document.querySelector('main').innerText + ' ' + [...document.querySelectorAll('main input, main textarea')].map(e => e.value + ' ' + (e.getAttribute('aria-label') ?? '')).join(' ') + ' ' + [...document.querySelectorAll('main code')].map(e => e.textContent).join(' ')`)
await shot(OUT, 'wf-studio')
check('Studio workflow tab lists states and approval steps', ['Submitted', 'Head office approval', 'approves their own request', '10000'].every((x) => wfText.includes(x)), 'missing: ' + ['Submitted', 'Head office approval', 'approves their own request', '10000'].filter((x) => !wfText.includes(x)).join(', '))
await shot(OUT, 'w08-studio')

// 8. Phone width: approvals page and the record panel fit.
await viewport(390, 844)
await go(`${B}/approvals?box=all`, 2500)
check('Mobile approvals page has no horizontal overflow', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'w09-mobile-approvals')
await go(`${B}/o/mw__waiver_request/${big.id}`, 2500)
check('Mobile record page has no horizontal overflow', (await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`)) === true)
await shot(OUT, 'w10-mobile-record')

console.log('\nconsole:', logs.filter((l) => !l.includes('GL Driver') && !l.includes('favicon')).slice(0, 15))
console.log('http>=400:', http.slice(0, 20))
summary()
process.exit(0)
