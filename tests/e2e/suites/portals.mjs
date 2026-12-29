// Four portals, four links: /console (MITHRA staff), /admin (customer's admin), /manage (managers), /field (field users).
import { adminSession, connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const byLabel = (label, v) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === ${JSON.stringify(label)}); if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const post = async (p, b, tok) => (await fetch(API + p, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: 'Bearer ' + tok } : {}) }, body: JSON.stringify(b) })).json()
const signIn = async (u, p) => {
  await byLabel('Username', u)
  await byLabel('Password', p)
  await submit('Sign in')
}
const path = () => js('location.pathname')
const signOut = async () => {
  await clickText('Sign out')
  await sleep(1500)
}

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')

// People: operator and org admin (adminSession), a manager and a field user.
const admin = await adminSession(API)
const inst = await post('/templates/bfsi-field-collection/install', {}, admin.token)
await post(`/metadata/changesets/${inst.changeset_id}/apply`, { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) }, admin.token)
await post('/templates/bfsi-field-collection/sample-data', {}, admin.token)
const fo1 = (await (await fetch(`${API}/data/mw__officer?limit=50`, { headers: { Authorization: 'Bearer ' + admin.token } })).json()).records.find((r) => r.data.mw__code === 'FO-01')
await post('/auth/users', { username: 'maya', name: 'Maya Manager', role: 'branch_manager', password: 'manager-pass-1' }, admin.token)
const fu = await post('/auth/users', { username: 'fieldu', name: 'Farid Field', role: 'field_officer', password: 'field-pass-1', person_record_id: fo1.id }, admin.token)
check('Test people created', !!fu.user, JSON.stringify(fu).slice(0, 160))
logs.length = 0
http.length = 0

// 1. The general sign-in at /signin points to the customer portals, not the staff console.
await go(`${B}/signin`, 2500)
check('General sign-in at /signin', await waitFor(`document.body.innerText.includes('Sign in') && document.body.innerText.includes('Or go straight to')`, 8000))
check('It links to Field app, Manager and Admin, not the Console', await js(`(() => { const n = document.querySelector('nav[aria-label="Other sign-in pages"]'); const h = [...(n?.querySelectorAll('a') ?? [])].map(a => a.getAttribute('href')); return h.join(',') })()`) === '/field,/manage,/admin')

// 2. Field link: an operator is turned away to the Console, with a link there.
await go(`${B}/field`, 2500)
check('/field shows the field sign-in', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Field') && document.body.innerText.includes('For field teams')`, 8000))
await shot(OUT, 'p01-field-sign-in')
await signIn('e2e-ops', 'operator-pass-9')
check('Operator refused at the field link, told to use the Console', await waitFor(`document.body.innerText.includes('Your account signs in to MITHRA Console') && document.body.innerText.includes('Go to MITHRA Console')`, 6000))
check('…and not signed in', !(await js(`localStorage.getItem('mithra.session.v1')`)))
await clickText('Go to MITHRA Console')
check('The link opens the Console sign-in', await waitFor(`location.pathname === '/console' && document.body.innerText.includes('Sign in to MITHRA Console')`, 6000), await path())
check('Console sign-in names its audience and does not advertise customer portals', (await body()).includes('For MITHRA staff at Mappls World') && (await body()).includes('Not MITHRA staff?'))
check('The other page\'s error is not carried over', !(await body()).includes('This sign-in page is for field teams'))
await shot(OUT, 'p02-console-sign-in')
await signIn('e2e-ops', 'operator-pass-9')
check('Operator lands on the Console dashboard', await waitFor(`location.pathname === '/operator/dashboard' && document.body.innerText.includes('Needs attention')`, 8000), await path())
await go(`${B}/operator/customers`, 2500)
check('Console shows the sign-in links to hand out', await waitFor(`document.body.innerText.includes('Sign-in links') && document.body.innerText.includes('${B}/admin') && document.body.innerText.includes('${B}/field')`, 6000))
await shot(OUT, 'p03-console-links')

// 3. Signed in as the operator, a customer portal's link says whose page it is.
await go(`${B}/field`, 2500)
check('Operator opening /field sees whose portal it is', await waitFor(`document.body.innerText.includes('This is MITHRA Field') && document.body.innerText.includes('Go to MITHRA Console')`, 6000))
await shot(OUT, 'p04-wrong-portal')
await clickText('Sign out to use another account')
check('Signing out there shows the field sign-in', await waitFor(`location.pathname === '/field' && document.body.innerText.includes('Sign in to MITHRA Field')`, 8000), await path())

// 4. The field user signs in at /field and lands on Today.
await signIn('fieldu', 'field-pass-1')
check('Field user lands on Today', await waitFor(`location.pathname === '/today' && document.body.innerText.includes('Farid')`, 10000), await path())
await go(`${B}/admin`, 2500)
check('Field user opening /admin is told it is the admin’s page', await waitFor(`document.body.innerText.includes('This is MITHRA Admin') && document.body.innerText.includes('Go to MITHRA Field')`, 6000))
await clickText('Go to MITHRA Field')
check('…and taken back to the field app', await waitFor(`location.pathname === '/today'`, 6000))
await signOut()

// 5. Manager link.
await go(`${B}/manage`, 2500)
check('/manage shows the manager sign-in', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Manager')`, 8000))
await signIn('fieldu', 'field-pass-1')
check('Field user refused at the manager link', await waitFor(`document.body.innerText.includes('Your account signs in to MITHRA Field')`, 6000))
await signIn('maya', 'manager-pass-1')
check('Manager lands on Team', await waitFor(`location.pathname === '/team'`, 10000), await path())
await signOut()

// 6. Admin link.
await go(`${B}/admin`, 2500)
check('/admin shows the admin sign-in', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Admin') && document.body.innerText.includes('your MITHRA contact set up for you')`, 8000))
await signIn('maya', 'manager-pass-1')
check('Manager refused at the admin link', await waitFor(`document.body.innerText.includes('Your account signs in to MITHRA Manager')`, 6000))
await signIn('admin', 'admin-pass-1')
check('Admin lands on Admin overview', await waitFor(`location.pathname === '/studio'`, 10000), await path())
await go(`${B}/studio/users`, 2500)
check('Users page shows the three customer links', await waitFor(`document.body.innerText.includes('Sign-in links') && document.body.innerText.includes('${B}/manage') && !document.body.innerText.includes('${B}/console')`, 8000))
await shot(OUT, 'p05-users-links')
await go(`${B}/manage`, 2500)
check('Admin may open the manager link, landing on Team', await waitFor(`location.pathname === '/team'`, 6000), await path())

// 7. A session that ends on an admin page shows the admin sign-in there.
await go(`${B}/studio/users`, 2500)
await signOut()
check('Signing out on an admin page shows MITHRA Admin sign-in', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Admin')`, 8000))

// 8. Phone width.
await viewport(390, 844)
await go(`${B}/manage`, 2500)
check('Manager sign-in fits a phone', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Manager') && document.documentElement.scrollWidth <= 390`, 6000))
await shot(OUT, 'p06-mobile')

// Expected: 403 for refused sign-ins, 401 for checks made while signed out or right after signing out.
const bad = http.filter((h) => !/^403 .*\/auth\/login$/.test(h) && !/^401 .*\/(auth\/(me|logout)|metadata\/snapshot|work|nudges|data\/|terms|notifications\/count|people\/me\/today)/.test(h))
check('No unexpected HTTP errors', bad.length === 0, JSON.stringify(bad.slice(0, 4)))
const errs = logs.filter((l) => !/status of 40[13]|Unauthorized|Forbidden|GSI_LOGGER/.test(l))
check('No console errors or warnings', errs.length === 0, JSON.stringify(errs.slice(0, 4)))
summary()
process.exit(0)
