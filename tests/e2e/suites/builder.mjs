// AI Builder in a real browser, rules mode (the e2e API has no AI provider). API on 8788, fresh DB.
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const setText = (sel, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const api = async (path, tok, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
const session = await adminSession(API)
const tok = session.token
// The BFSI module, published, so there is something to change and ask about.
const inst = await api('/templates/bfsi-field-collection/install', tok, { method: 'POST' })
await api(`/metadata/changesets/${inst.changeset_id}/apply`, tok, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))}); localStorage.setItem('mithra.lastUser', ${JSON.stringify(session.user.id)})`)
http.length = 0

// 1. The page, from the admin nav.
await go(`${B}/studio`, 2500)
check('AI Builder is in the admin nav', await waitFor(`[...document.querySelectorAll('aside nav a')].some(a => a.textContent.trim() === 'AI Builder')`, 8000))
await clickText('AI Builder', 'aside nav a')
check('Builder page opens', await waitFor(`location.pathname === '/studio/builder' && document.body.innerText.includes('What do you want?')`, 6000))
check('Says honestly that it works on rules without an AI provider', (await body()).includes('No AI provider is set up on the server'))
await shot(OUT, 'b01-builder')
await clickText('Understand')
check('Empty request explained', await waitFor(`document.body.innerText.includes('Describe what you want in a few words.')`, 2000))

// 2. Evolution on rules: understood, played back, staged, told as a story.
await clickText('Add a date field Next visit date to Field task')
await clickText('Understand')
check('What was understood is played back first', await waitFor(`document.body.innerText.includes('Here’s what I understood') && document.body.innerText.toUpperCase().includes('CHANGE YOUR SETUP')`, 6000), (await body()).slice(0, 300))
await shot(OUT, 'b02-understood')
await clickText('Save as a draft')
check('Staged for review', await waitFor(`document.body.innerText.includes('Ready for your review')`, 8000), (await body()).slice(0, 400))
check('Told as a story', (await body()).includes('Field task records get a date field “Next visit date”.'))
check('Says nothing changes until published', (await body()).includes('Nothing changes for anyone until you publish'))
await js(`document.querySelector('main details summary')?.click()`)
check('Shows how it was checked', await waitFor(`document.body.innerText.includes('Attempt 1: passed every check.')`, 2000))
await shot(OUT, 'b03-staged')
await clickText('Review and publish')
check('Opens the changeset, marked as from the AI Builder', await waitFor(`location.pathname.startsWith('/studio/changesets/') && document.body.innerText.includes('AI Builder') && document.body.innerText.includes('Ready to publish')`, 8000), (await body()).slice(0, 300))
await sleep(500)
await clickText('Publish', 'main button')
check('The admin publishes it', await waitFor(`document.body.innerText.includes('as version')`, 8000))

// 3. History shows what became of it.
await go(`${B}/studio/builder`, 2500)
check('History: published as staged', await waitFor(`document.body.innerText.includes('Published as suggested')`, 6000), (await body()).slice(-500))

// 4. One industry: describing another industry's work does not add a second one, and says why.
await setText('textarea', 'We do last-mile parcel delivery with riders and proof of delivery')
await clickText('Understand')
check('Another industry is not proposed as a second module', await waitFor(`document.body.innerText.includes('Here’s what I understood') && document.body.innerText.includes('is not added as a second industry')`, 6000) && !(await body()).includes('Start from the Last-mile Delivery template'), (await body()).slice(0, 400))
await clickText('Not right, change it')
await sleep(300)

// 5. Scope honesty and requests the rules cannot read.
await setText('textarea', 'Alert the manager when an agent leaves the geofence')
await clickText('Understand')
check('Says what is not possible yet', await waitFor(`document.body.innerText.includes('Not possible yet') && document.body.innerText.includes('Geofence triggers are set up on the Automations tab')`, 6000))
await clickText('Change the description')
await setText('textarea', 'Make everything better for the team')
await clickText('Understand')
await waitFor(`document.body.innerText.includes('Save as a draft')`, 6000)
await clickText('Save as a draft')
check('Nothing staged, with examples it does understand', await waitFor(`document.body.innerText.includes('Nothing changed') && document.body.innerText.includes('Make Phone required on Borrower')`, 6000), (await body()).slice(0, 400))

// 6. Ask about the setup: answers cite components.
await clickText('Ask about your setup', '[role=tab]')
await setText('input[placeholder^="e.g. What happens"]', 'What happens when a waiver request is submitted?')
await clickText('Ask', 'button[type=submit]')
check('Answer cites the waiver workflow', await waitFor(`document.body.innerText.includes('Submit for approval') && [...document.querySelectorAll('a')].some(a => a.textContent.includes('workflow: Waiver approval'))`, 6000), (await body()).slice(0, 500))
await shot(OUT, 'b04-ask')

// 7. Phone width.
await viewport(390, 844)
await go(`${B}/studio/builder`, 2500)
check('Builder fits a phone', await waitFor(`document.body.innerText.includes('What do you want?')`, 6000) && !(await js('document.documentElement.scrollWidth > window.innerWidth')))
await shot(OUT, 'b05-mobile')

const ours = logs.filter((l) => !/status of (401|404|422)/.test(l))
check('No console errors', ours.length === 0, ours.join(' | '))
const badHttp = http.filter((h) => !/^401 .*\/(metadata\/snapshot|auth\/me)/.test(h) && !/^422 .*\/builder\//.test(h))
check('No unexpected HTTP errors', badHttp.length === 0, badHttp.join(' | '))
summary()
process.exit(0)
