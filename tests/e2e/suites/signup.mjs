// Self sign-up from the MITHRA Admin sign-in page, in a real browser. API on 8788 with an EMPTY database.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const byLabel = (label, v, nth = 0) => js(`(() => { const l = [...document.querySelectorAll('label')].filter(l => l.textContent.trim() === ${JSON.stringify(label)})[${nth}]; if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const clickButton = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(text)}); b?.click(); return !!b })()`)
const token = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') ?? 'null')?.token ?? null`)
const api = async (path, tok, init = {}) => (await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })).json()

await viewport(1440, 900)
// The operator first (a brand-new server), so the Admin page shows its normal sign-in.
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/signin`, 2500)
await waitFor(`document.body.innerText.includes('Create operator and sign in')`, 10000)
await byLabel('Your name', 'Kavya Ops')
await byLabel('Username', 'kavya')
await byLabel('Password', 'operator-pass-1')
await byLabel('Repeat password', 'operator-pass-1')
await submit('Create operator')
await waitFor(`location.pathname === '/operator/dashboard'`, 10000)
const ops = await token()

// 1. The Admin sign-in offers to create an account.
await js('localStorage.clear(); sessionStorage.clear()')
logs.length = 0
await go(`${B}/admin`, 2500)
check('Admin sign-in offers Create an account', await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Create an account')`, 6000), (await body()).slice(0, 400))
await shot(OUT, 'su01-signin')
await clickButton('Create an account')
check('The sign-up form opens with a link back', await waitFor(`document.body.innerText.includes('Create your organisation’s account') && location.search === '?create=1'`, 4000))
check('It says the trial length', (await body()).includes('Free for 30 days'))
check('It lists the industries', await js(`document.querySelectorAll('input[type=radio]').length`) >= 7)

// 2. Missing fields are shown by field, and clear when corrected.
await submit('Create account')
check('Missing fields are flagged', await waitFor(`document.body.innerText.includes('Enter your company’s name.') && document.body.innerText.includes('Choose your industry.')`, 3000))
await byLabel('Company name', 'Kaveri Fixit Services')
check('A corrected field drops its error', await waitFor(`!document.body.innerText.includes('Enter your company’s name.')`, 2000))
await byLabel('Your name', 'Ravi Kumar')
await byLabel('Mobile number', '98450 12345')
await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('Field Service'))?.click()`)
await byLabel('Username', 'kavya')
await byLabel('Password', 'kaveri-pass-1')
await shot(OUT, 'su02-form')
await submit('Create account')
check('A taken username comes back on the field', await waitFor(`document.body.innerText.includes('That username is taken')`, 6000), (await body()).slice(0, 600))
logs.length = 0 // the expected 422 shows in the console

// 3. Created, signed in, industry set up.
await byLabel('Username', 'ravi.kaveri')
await submit('Create account')
check('Signed straight in to MITHRA Admin', await waitFor(`location.pathname.startsWith('/studio')`, 15000), await js('location.pathname'))
await waitFor(`document.body.innerText.includes('Kaveri Fixit Services')`, 6000)
check('Admin shows the new organisation', (await body()).includes('Kaveri Fixit Services'))
await shot(OUT, 'su03-admin')
const me = await api('/auth/me', await token())
check('Signed in as its org admin', me.user?.role === 'org_admin' && me.user?.username === 'ravi.kaveri', JSON.stringify(me).slice(0, 200))
const acct = await api('/account', await token())
check('A trial account with one industry', acct.tenant?.status === 'trial' && JSON.stringify(acct).includes('field-service'), JSON.stringify(acct).slice(0, 300))

// 4. Sign out and back in with the chosen password.
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/admin`, 2000)
await byLabel('Username', 'ravi.kaveri')
await byLabel('Password', 'kaveri-pass-1')
await submit('Sign in')
check('Signs in again with the chosen password', await waitFor(`location.pathname.startsWith('/studio')`, 10000))

// 5. The operator sees the customer, and can switch sign-up off from Plans.
await js('localStorage.clear(); sessionStorage.clear()')
await js(`localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: ops, expires_at: '2099-01-01', user: { role: 'super_admin' } }))})`)
await go(`${B}/console`, 500)
await js('localStorage.clear()')
await go(`${B}/console`, 2000)
await byLabel('Username', 'kavya')
await byLabel('Password', 'operator-pass-1')
await submit('Sign in')
await waitFor(`location.pathname.startsWith('/operator')`, 10000)
await go(`${B}/operator/customers`, 2500)
check('Console lists the new trial customer', await waitFor(`document.body.innerText.includes('Kaveri Fixit Services')`, 6000))
await go(`${B}/operator/plans`, 2500)
check('Plans shows the self sign-up switch', await waitFor(`document.body.innerText.includes('Self sign-up') && document.body.innerText.includes('Turn self sign-up off')`, 6000))
await submit('Turn self sign-up off')
check('A reason is asked for', await waitFor(`document.body.innerText.includes('Say why (at least 3 characters).')`, 3000))
await byLabel('Reason', 'Invite only during the pilot')
await submit('Turn self sign-up off')
check('Switched off', await waitFor(`document.body.innerText.includes('Turn self sign-up on')`, 5000))
await shot(OUT, 'su04-plans')
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/admin`, 2500)
check('Admin sign-in no longer offers to create an account', await waitFor(`document.body.innerText.includes('Sign in to MITHRA Admin')`, 6000) && !(await body()).includes('Create an account'))

// 6. On a phone.
await api('/operator/settings/signup', ops, { method: 'PUT', body: { open: true, reason: 'Open again' } })
await viewport(390, 844)
await go(`${B}/admin?create=1`, 2500)
check('The sign-up form fits a phone', await waitFor(`document.body.innerText.includes('Create your organisation’s account')`, 6000) && (await js('document.documentElement.scrollWidth <= 390')), await js('document.documentElement.scrollWidth'))
await shot(OUT, 'su05-phone')
await viewport(1440, 900)
check('No console errors', logs.length === 0, logs.join(' | '))
summary()
process.exit(0)
