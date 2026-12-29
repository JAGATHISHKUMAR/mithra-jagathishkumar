// Location insight inside the modules: a heatmap on the customers map, "is this area good?" from a customer's page
// and from where you stand (phone size), each nearby customer's rank with reasons, and Admin → Maps & areas.
import { connect, customerSession } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, send, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 220)
const admin = await customerSession(API, 'bfsi-field-collection', 'locin')
const api = async (path, init = {}) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin.token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.json()
}
const heatSelect = `[...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith('Heatmap')).querySelector('select')`
const setValue = (sel, v) => js(`(() => { const el = ${sel}; if (!el) return false
  Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)

await viewport(1440, 900)
await go(`${B}/admin`, 800)
await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(admin))})`)
http.length = 0
logs.length = 0
const inst = await api('/templates/bfsi-field-collection/install', { method: 'POST' })
const ap = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
check('BFSI module installed', !!ap.snapshot_seq, short(JSON.stringify(ap)))

// Three borrowers close together in Jayanagar, two of them overdue.
const add = async (name, lat, lng, status, dpd, overdue) => (await api('/data/mw__borrower', { body: { mw__name: name, mw__home: { lat, lng }, mw__status: status, mw__dpd: dpd, mw__overdue: overdue, mw__loan_amount: 50000, mw__outstanding: 30000 } })).record?.id
await add('Lakshmi Devi', 12.925, 77.583, 'Regular', 0, 0)
const meena = await add('Meena Kumari', 12.926, 77.584, 'Overdue', 75, 8000)
await add('Savitha R', 12.927, 77.582, 'Overdue', 20, 2000)
check('Borrowers added', !!meena)

// 1. The customers map carries the heatmap, with the industry's own measures.
await go(`${B}/clients/mw__borrower`, 2500)
await waitFor(`document.body.innerText.includes('Meena Kumari')`, 8000)
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Map')?.click()`)
check('Customers map offers a heatmap and an area check', await waitFor(`document.body.innerText.includes('Heatmap') && document.body.innerText.includes('Around me') && document.body.innerText.includes('Check an area')`, 8000))
const opts = await js(`[...(${heatSelect}).querySelectorAll('option')].map(o => o.textContent).join('|')`)
check('The heatmap measures come from the industry', ['Overdue borrowers', 'Overdue amount', 'Outstanding'].every((x) => opts.includes(x)), opts)
await setValue(heatSelect, 'mw__borrower:overdue_amount')
check('A heatmap says what it shows', await waitFor(`document.body.innerText.includes('Overdue amount: ₹10,000 across 2 places')`, 8000), short(await body()))
await shot(OUT, '01-heatmap')

// 2. From a customer's page: the area around them, ranked.
await go(`${B}/clients/mw__borrower/${meena}`, 2500)
await waitFor(`document.body.innerText.includes('Check the area around')`, 8000)
await clickText('Check the area around')
check('The area check gives a verdict with reasons', await waitFor(`/(Risky|Mixed) area/.test(document.querySelector('dialog[open]')?.innerText ?? '') && document.querySelector('dialog[open]').innerText.includes('borrowers nearby')`, 10000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
const dlg = await js(`document.querySelector('dialog[open]').innerText`)
check('Each nearby borrower has a rank and why', dlg.includes('Meena Kumari') && !!(await js(`!!document.querySelector('dialog[open] [aria-label="Rank E: Very poor"]')`)) && dlg.includes('Repayment status: Overdue'), short(dlg))
check('Mappls World places are counted, or why not is said', dlg.includes('Places nearby') && (/quota|not set|could not be reached/.test(dlg) || /nearest \d/.test(dlg)), short(dlg))
check('It is called an estimate', dlg.includes('has no population or income data'))
await js(`[...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim() === '500 m')?.click()`)
check('The circle can be changed', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('within 500 m')`, 8000))
await shot(OUT, '02-area-check')
await js(`document.querySelector('dialog[open]')?.close()`)

// 3. On a phone: "Around me" uses where you stand.
await send('Browser.grantPermissions', { permissions: ['geolocation'], origin: B })
await send('Emulation.setGeolocationOverride', { latitude: 12.9262, longitude: 77.5832, accuracy: 20 })
await viewport(390, 844, true)
await go(`${B}/clients/mw__borrower`, 2500)
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Map')?.click()`)
await waitFor(`document.body.innerText.includes('Around me')`, 8000)
await clickText('Around me')
check('Around me checks the area where the phone is', await waitFor(`document.querySelector('dialog[open]')?.innerText.includes('12.92620, 77.58320') && document.querySelector('dialog[open]').innerText.includes('Meena Kumari')`, 10000), short(await js(`document.querySelector('dialog[open]')?.innerText`)))
check('The area check fits a phone', await js(`document.documentElement.scrollWidth <= window.innerWidth + 1`))
await shot(OUT, '03-phone')
await js(`document.querySelector('dialog[open]')?.close()`)
await send('Emulation.clearGeolocationOverride')

// 4. The admin decides the parameters for the account.
await viewport(1440, 900)
await go(`${B}/studio/maps`, 2500)
check('Maps & areas shows the industry settings', await waitFor(`document.body.innerText.includes('Maps & areas') && document.body.innerText.includes('BFSI Field Collection settings') && document.body.innerText.includes('Heatmaps people can pick') && document.body.innerText.includes('Places nearby that make an area better or worse')`, 8000), short(await body()))
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === '5 km')?.click()`)
await clickText('Save', 'main button')
check('Saving applies it to every map', await waitFor(`document.body.innerText.includes('Every map uses it now') && document.body.innerText.includes('Your own settings')`, 8000))
check('The menu has Maps & areas', await js(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Maps & areas')`))
await shot(OUT, '04-admin')
await clickText('Back to industry settings')
check('Back to the industry settings', await waitFor(`document.body.innerText.includes('Back to the BFSI Field Collection settings')`, 8000))

// 5. Industry-specific steps and examples when making a form.
await go(`${B}/studio/forms`, 2500)
await waitFor(`document.body.innerText.includes('Create a custom form')`, 8000)
await clickText('Create a custom form')
await waitFor(`!!document.querySelector('dialog[open]')`, 4000)
await waitFor(`!!document.querySelector('dialog[open] optgroup')`, 8000)
const groups = await js(`[...document.querySelectorAll('dialog[open] select optgroup')].map(g => g.label + ': ' + [...g.querySelectorAll('option')].map(o => o.textContent.split(':')[0]).join(', ')).join(' | ')`)
check('The form steps are the industry\u2019s own first', /^For microfinance and banking: Collection visit, Waiver or concession request, Customer verification \| General:/.test(groups), groups)
check('Example questions match the industry', await js(`document.querySelector('dialog[open] input[aria-label="Question 1"]')?.placeholder`) === 'e.g. Amount collected')
await js(`document.querySelector('dialog[open]')?.close()`)

check('No failed requests', !http.some((h) => /^5\d\d /.test(h)), short(http.join(' | ')))
await summary()
process.exit(0)
