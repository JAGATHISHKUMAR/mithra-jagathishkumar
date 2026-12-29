// Sign-in and roles in a real browser. Chrome on 9334, app on 5176, API on 8788 with an EMPTY database.
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const token = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') ?? 'null')?.token ?? null`)
const api = async (path, tok, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const navLabels = () => js(`[...document.querySelectorAll('aside nav a')].map(a => a.textContent.trim())`)

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')

// 1. A fresh server: the only first-run step is the MITHRA operator, created on this computer.
await go(`${B}/signin`, 2500)
check('First visit on this computer shows the setup screen', await waitFor(`document.body.innerText.includes('Set up MITHRA')`, 10000), (await body()).slice(0, 120))
check('No setup code is asked for', !(await body()).toLowerCase().includes('setup code'))
check('Setup creates the operator, not an org admin', (await body()).includes('Create operator and sign in') && !(await body()).includes('Create org admin'))
await shot(OUT, 'a01-setup')
await submit('Create operator')
check('Empty setup form explains every field', await waitFor(`document.body.innerText.includes('Enter your name.') && document.body.innerText.includes('Use at least 8 characters.')`, 3000))
await byLabel('Your name', 'Ravi Ops')
await byLabel('Username', 'ravi')
await byLabel('Password', 'operator-pass-1')
await byLabel('Repeat password', 'operator-pass-1')
await submit('Create operator')
check('Setup signs the operator in to the console', await waitFor(`location.pathname === '/operator/dashboard' && document.body.innerText.includes('Needs attention')`, 10000), await js('location.pathname'))

// 1b. The operator adds the demo organisation's admin.
await go(`${B}/operator/customers/tnt_demo`, 2500)
check('Customer page offers Add an org admin', await waitFor(`document.body.innerText.includes('Add an org admin')`, 8000))
await submit('Add admin')
check('Add admin without a reason is refused with a message', await waitFor(`document.body.innerText.includes('Say why; the customer can read this.')`, 3000))
const addCard = `[...document.querySelectorAll('form')].find(f => f.innerText.includes('Add admin'))`
const inCard = (label, v) => js(`(() => { const f = ${addCard}; const l = [...f.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); const el = document.getElementById(l.htmlFor); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
await inCard('Name', 'Asha Admin')
await inCard('Username', 'asha')
await inCard('Password', 'admin-pass-1')
await inCard('Reason', 'Demo organisation handed to Asha')
await shot(OUT, 'a01b-add-admin')
await submit('Add admin')
check('Operator adds the admin', await waitFor(`document.body.innerText.includes('Asha Admin can now sign in')`, 6000))
await clickText('Sign out')
check('Operator signs out to the Console sign-in link', await waitFor(`location.pathname === '/console' && document.body.innerText.includes('Sign in to MITHRA Console') && !localStorage.getItem('mithra.session.v1')`, 6000), await js('location.pathname'))
check('No setup or operator link once the operator exists', !(await body()).includes('Create the operator') && !(await body()).includes('Set up MITHRA'))
// The admin uses the general sign-in at /signin (the portals suite covers each portal's own link).
await go(`${B}/signin`, 2500)
await byLabel('Username', 'asha')
await byLabel('Password', 'admin-pass-1')
await submit('Sign in')
check('The new admin signs in', await waitFor(`!!localStorage.getItem('mithra.session.v1') && document.body.innerText.includes('Asha Admin')`, 10000))
await waitFor(`location.pathname === '/team' && [...document.querySelectorAll('nav a')].some((a) => a.textContent.trim() === 'All records')`, 8000)
const nav = await navLabels()
check('Admin lands on Team and can switch to Admin; no Field app without field work; no microfinance screens before the module', ['Team', 'Admin', 'Approvals', 'All records'].every((l) => nav.includes(l)) && !nav.includes('Field') && !nav.includes('Customer Map') && !nav.includes('Branch Dashboard') && (await js('location.pathname')) === '/team', nav.join(',') + ' @ ' + (await js('location.pathname')))
check('Admin role shown', (await body()).includes('Org admin'))
await shot(OUT, 'a02-admin-dashboard')

// 2. Install the template and its sample data as the admin.
const admin = await token()
const inst = await api('/templates/bfsi-field-collection/install', admin, { method: 'POST' })
await api(`/metadata/changesets/${inst.changeset_id}/apply`, admin, { method: 'POST', body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
const sample = await api('/templates/bfsi-field-collection/sample-data', admin, { method: 'POST' })
check('Template and sample data installed with the admin token', sample.created === 77, JSON.stringify(sample).slice(0, 120))

// 3. Users page: add a field officer linked to FO-02.
await go(`${B}/studio/users`, 2500)
check('Users page lists the admin', await waitFor(`document.body.innerText.includes('asha') && document.body.innerText.includes('(you)')`, 8000))
await clickText('Add person')
await sleep(500)
await js(`document.querySelector('dialog form')?.requestSubmit()`)
check('Add person explains what is missing', await waitFor(`document.querySelector('dialog')?.innerText.includes('Choose the officer record this person signs in as.')`, 3000))
await byLabel('Name', 'Suresh Kumar')
await byLabel('Username', 'suresh')
await byLabel('Password (optional with Google or mobile)', 'field-pass-2')
const fo2 = await js(`[...document.querySelectorAll('dialog select option')].find(o => o.textContent.includes('(FO-02)'))?.value`)
await byLabel('Signs in as officer', fo2)
await shot(OUT, 'a03-add-person')
await js(`document.querySelector('dialog form')?.requestSubmit()`)
check('Field officer added', await waitFor(`!document.querySelector('dialog[open]') && document.body.innerText.includes('suresh') && document.body.innerText.includes('Suresh Kumar (FO-02)')`, 6000))
await shot(OUT, 'a04-users')

// 4. Admin: choose whose day the field screens show.
await go(`${B}/collections`, 2500)
await js(`(() => { const s = [...document.querySelectorAll('aside select')][0]; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'FO-03'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)
check('Admin can view the field screens as another officer', await waitFor(`document.querySelector('main')?.innerText.includes('Anitha')`, 6000))
await js(`(() => { const s = [...document.querySelectorAll('aside select')][0]; const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, 'FO-01'); s.dispatchEvent(new Event('change', { bubbles: true })) })()`)

// 5. Sign out, then sign in as the field officer.
await clickText('Sign out')
check('Sign out returns to the sign-in screen', await waitFor(`document.body.innerText.includes('Sign in') && !localStorage.getItem('mithra.session.v1')`, 6000))
await go(`${B}/field`, 2500)
check('The field link shows the field sign-in', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Field')`, 6000))
check('Device copy of field data removed on sign out', (await js(`localStorage.getItem('mithra.fielddata.v1')`)) === null)
await byLabel('Username', 'suresh')
await byLabel('Password', 'wrong-password')
await submit('Sign in')
check('Wrong password is refused', await waitFor(`document.body.innerText.includes('Wrong username or password.')`, 5000))
await byLabel('Password', 'field-pass-2')
await shot(OUT, 'a05-sign-in')
await submit('Sign in')
check('Field officer signed in', await waitFor(`document.body.innerText.includes('Field officer') && document.body.innerText.includes('Suresh Kumar')`, 10000))
const fnav = await navLabels()
check('Field officer sees Today and the microfinance screens, no Admin or Team', !fnav.includes('Admin') && !fnav.includes('Branch Dashboard') && !fnav.includes('Audit log') && !fnav.includes('Team') && ['Today', 'My work', 'Customer Map', 'Approvals'].every((l) => fnav.includes(l)), fnav.join(','))
check('Field officer cannot choose another officer', (await js(`document.querySelectorAll('aside select').length`)) === 0)
await shot(OUT, 'a06-officer-dashboard')

const fo = await token()
// The browser admin session was signed out above: sign in again over the API.
const admin2 = (await (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'asha', password: 'admin-pass-1' }) })).json()).token
const mine = await api('/data/mw__borrower?limit=500', fo)
const everyone = await api('/data/mw__borrower?limit=500', admin2)
check('Server returns only the officer’s borrowers', mine.total > 0 && mine.total < everyone.total && mine.records.every((r) => r.data.mw__officer === fo2), `${mine.total} of ${everyone.total}`)
await go(`${B}/customers`, 3000)
const shown = await js(`[...document.querySelectorAll('a[href^="/customers/BRW-"]')].length`)
check('Customers page lists only their borrowers', shown === mine.total, `${shown} shown, ${mine.total} assigned`)
await go(`${B}/studio`, 2000)
check('Studio is closed to field officers', (await body()).includes('You can’t open this page'))
await go(`${B}/manager`, 2000)
check('Branch dashboard is closed to field officers', (await body()).includes('You can’t open this page'))
check('Server refuses configuration to field officers', (await api('/templates', fo)).code === 'FORBIDDEN')
await go(`${B}/o/mw__borrower`, 3000)
check('Record list shows only their borrowers', await waitFor(`document.body.innerText.includes('Showing ${mine.total} of ${mine.total}')`, 6000), (await body()).slice(0, 600))
check('No Configure button for field officers', !(await body()).includes('Configure'))
await shot(OUT, 'a07-officer-records')

// 6. Mobile: sign-out is in the More menu.
await viewport(390, 844)
await go(`${B}/signin`, 2500)
await clickText('More')
await sleep(400)
check('Mobile More menu has the account and Sign out', await waitFor(`[...document.querySelectorAll('nav[aria-label=Primary] button')].some(b => b.textContent.trim() === 'Sign out')`, 3000))
await shot(OUT, 'a08-mobile-more')

// 7. Switching the account off ends the officer's session on the next request.
await api(`/auth/users/${(await api('/auth/me', fo)).user.id}`, admin2, { method: 'PATCH', body: { active: false } })
await viewport(1440, 900)
await go(`${B}/o/mw__field_task`, 500)
check('Switched-off account is sent back to sign in', await waitFor(`document.body.innerText.includes('Sign in') && document.body.innerText.includes('Your session has ended')`, 8000), (await body()).slice(0, 150))
await shot(OUT, 'a09-session-ended')

console.log('\nconsole:', logs.filter((l) => !l.includes('GL Driver') && !l.includes('favicon')).slice(0, 15))
console.log('http>=400:', http.slice(0, 20))
summary()
process.exit(0)
