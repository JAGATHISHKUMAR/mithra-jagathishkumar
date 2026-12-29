// Field app on platform records: Chrome on 9334, app on 5176, API on 8788 with an EMPTY database.
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const session = await adminSession('http://localhost:8788/api/v1')
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const api = async (path, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.token}`, ...(init.headers ?? {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const all = async (obj) => (await api(`/data/${obj}?limit=500`)).records
const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)

await viewport(1440, 900)
await go(`${B}/signin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)

// A. Before the microfinance module: a signed-in organisation never sees the built-in demo data.
await go(`${B}/customers`, 3500)
check('Microfinance screens closed before the module is installed', (await body()).includes('Not part of your organisation’s modules'), (await body()).slice(0, 120))
check('No built-in demo borrowers or officers', !(await body()).includes('Lakshmi') && !(await js(`!!document.querySelector('aside select')`)))
await shot(OUT, 'f01-demo-fallback')

// B. Install the template and its sample data through the API (the Studio flow is covered by platform-e2e).
const inst = await api('/templates/bfsi-field-collection/install', { method: 'POST' })
const applied = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('Template published', !!applied.snapshot_seq, JSON.stringify(applied).slice(0, 200))
const sample = await api('/templates/bfsi-field-collection/sample-data', { method: 'POST' })
check('Sample data added', sample.created === 77, sample.created)

// C. The field app switches to platform records.
await go(`${B}/collections`, 1000)
check('Microfinance screens open on platform records once installed', await waitFor(`document.body.innerText.includes('Priya')`, 25000))
await go(`${B}/customers`, 2500)
const custHref = await js(`[...document.querySelectorAll('a[href^="/customers/"]')].map(a => a.getAttribute('href'))`)
check('Customers are platform borrowers', custHref.length >= 6 && custHref.every((h) => h.startsWith('/customers/BRW-')), custHref.slice(0, 3))
await shot(OUT, 'f02-customers-platform')

// D. Completing a task writes the field task record.
const before = (await all('mw__field_task')).filter((t) => t.data.mw__status === 'Completed').length
await go(`${B}/tasks`, 2500)
const title = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Complete'); const art = b?.closest('article'); b?.click(); return art?.getAttribute('aria-label') })()`)
check('Task completed in the UI', !!title, title)
let after = before
for (let i = 0; i < 20 && after === before; i++) { await sleep(300); after = (await all('mw__field_task')).filter((t) => t.data.mw__status === 'Completed').length }
check('Task status saved to the platform', after === before + 1, `${before} → ${after}`)
const doneRec = (await all('mw__field_task')).find((t) => t.data.mw__title === title)
check('The right task record changed', doneRec?.data.mw__status === 'Completed', doneRec?.data.mw__status)

// E. A visit report becomes a collection visit record.
const lakshmi = (await all('mw__borrower')).find((b) => b.data.mw__name === 'Lakshmi Devi')
const visitsBefore = (await all('mw__collection_visit')).length
await go(`${B}/voice?customer=${lakshmi.id}`, 2500)
check('Voice report preselects the platform borrower', (await js(`document.querySelector('main select').value`)) === lakshmi.id)
await clickText('Fill in by hand')
await sleep(400)
await byLabel('Visit outcome', 'Paid')
await byLabel('Amount collected (₹)', '1500')
await sleep(200)
check('Payment mode asked for a collection', await waitFor(`[...document.querySelectorAll('label')].some(l => l.textContent.trim() === 'Paid by')`, 3000))
await clickText('Confirm and save')
check('Missing payment mode blocks saving', await waitFor(`document.body.innerText.includes('Choose how the customer paid.')`, 3000))
await byLabel('Paid by', 'UPI')
await shot(OUT, 'f03-voice-review')
await clickText('Confirm and save')
let visits = []
for (let i = 0; i < 20; i++) { visits = await all('mw__collection_visit'); if (visits.length > visitsBefore) break; await sleep(300) }
const nv = visits.find((v) => v.created_by !== 'system:sample-data')
check('Visit record created on the platform', visits.length === visitsBefore + 1 && !!nv, `${visitsBefore} → ${visits.length}`)
const officer = (await all('mw__officer')).find((o) => o.data.mw__code === 'FO-01')
check('Visit has outcome, amount, mode and officer', nv?.data.mw__outcome === 'Collected' && nv?.data.mw__amount === 1500 && nv?.data.mw__mode === 'UPI' && nv?.data.mw__officer === officer.id, JSON.stringify(nv?.data))
await go(`${B}/customers/${lakshmi.id}`, 2500)
check('Customer 360 shows the officer report', (await body()).includes('Officer report'))
await shot(OUT, 'f04-customer360')

// F. Records changed elsewhere are re-read when coming back from the platform area.
await api('/data/mw__borrower', { method: 'POST', body: { mw__name: 'Test Borrower E2E', mw__home: { lat: 12.925, lng: 77.59 }, mw__status: 'Regular', mw__officer: officer.id, mw__locality: 'Jayanagar' } })
await go(`${B}/o/mw__borrower`, 2000)
await js(`[...document.querySelectorAll('a')].find(a => a.getAttribute('href') === '/customers')?.click()`)
check('New borrower appears after leaving the platform area', await waitFor(`document.body.innerText.includes('Test Borrower E2E')`, 8000))

// G. A write the platform refuses is reported, and the screens re-read the records.
await go(`${B}/tasks`, 2500)
const victim = await js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Complete'); return b?.closest('article')?.getAttribute('aria-label') })()`)
const vrec = (await all('mw__field_task')).find((t) => t.data.mw__title === victim)
await api(`/data/mw__field_task/${vrec.id}`, { method: 'DELETE' })
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Complete')?.click()`)
check('Failed save is reported', await waitFor(`document.body.innerText.includes('Not saved to MITHRA')`, 8000))
check('Screens re-read: the deleted task is gone', await waitFor(`![...document.querySelectorAll('article')].some(a => a.getAttribute('aria-label') === ${JSON.stringify(victim)})`, 8000))
await shot(OUT, 'f05-sync-error')

// H. The other field screens render on platform data.
for (const [p, txt] of [['/map', 'Customer'], ['/planner', 'Visit'], ['/manager', 'Branch'], ['/sourcing', 'Sourcing']]) {
  await go(`${B}${p}`, 3500)
  check(`Field screen ${p} renders`, (await body()).includes(txt) && !(await body()).includes('Something went wrong'))
  await shot(OUT, `f06${p.replace(/\//g, '_')}`)
}

console.log('\nconsole:', logs.filter((l) => !l.includes('GL Driver') && !l.includes('favicon')).slice(0, 15))
console.log('http>=400:', http.slice(0, 15))
summary()
process.exit(0)
