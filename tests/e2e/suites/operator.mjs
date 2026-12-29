// Super Admin, plans and metering in a real browser. Chrome on 9334, app on 5176, API on 8788 with an EMPTY database
// and MAPPLS_PROXY_ALLOWED_ORIGINS including http://localhost:5176.
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http } = c

const byLabel = (label, v, nth = 0) => js(`(() => { const l = [...document.querySelectorAll('label')].filter(l => l.textContent.trim() === ${JSON.stringify(label)})[${nth}]; if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const tickModule = (label) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && document.getElementById(l.htmlFor); if (!el) return 'none'; if (el.disabled) return 'disabled'; el.click(); return true })()`)
const token = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') ?? 'null')?.token ?? null`)
const api = async (path, tok, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.status === 204 ? null : r.json()
}
const signIn = async (u, p) => {
  await byLabel('Username', u)
  await byLabel('Password', p)
  await submit('Sign in')
}

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
// Requests the previous suite's page made while its API was being replaced are not this suite's.
logs.length = 0

// 1. The operator account is created on the server's computer, from the sign-in screen.
await go(`${B}/signin`, 2500)
check('Fresh server opens straight on operator setup', await waitFor(`document.body.innerText.includes('Set up MITHRA') && document.body.innerText.includes('Create operator and sign in')`, 10000), (await body()).slice(0, 160))
check('Operator setup explains what operators can and cannot do', await waitFor(`document.body.innerText.includes('Operators cannot open customers’ records')`, 3000))
await byLabel('Your name', 'Kavya Ops')
await byLabel('Username', 'kavya')
await byLabel('Password', 'operator-pass-1')
await byLabel('Repeat password', 'operator-pass-1')
await submit('Create operator')
check('Operator lands on the Console dashboard', await waitFor(`location.pathname === '/operator/dashboard' && document.body.innerText.includes('MITHRA Console') && document.body.innerText.includes('Needs attention') && document.body.innerText.includes('Revenue this month')`, 10000), await js('location.pathname'))
check('Operators see Plans and Staff tabs', await js(`['Dashboard', 'Customers', 'Billing', 'Plans', 'Staff', 'Operator log'].every(t => [...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === t))`))
await shot(OUT, 'o00-dashboard')
await clickText('Customers', 'nav a')
await waitFor(`document.body.innerText.includes('MITHRA demo organisation')`, 6000)
check('Console has no field, manager or studio navigation', !(await body()).includes('Customer Map') && !(await body()).includes('Branch Dashboard') && !(await body()).includes('Templates'))
check('Unattributed usage is shown', (await body()).includes('Not attributed to a customer'))
await shot(OUT, 'o01-customers')
const ops = await token()
await go(`${B}/studio`, 2000)
check('Studio address sends an operator back to the console', await js(`location.pathname`) === '/operator/dashboard')
await go(`${B}/operator/customers`, 2000)

// 2. Create a customer through the form.
await clickText('New customer')
check('New customer form opens', await waitFor(`document.body.innerText.includes('Contact person')`, 5000))
await submit('Create customer')
check('Empty form explains what is missing', await waitFor(`document.body.innerText.includes('Choose the company’s industry.') && document.body.innerText.includes('Say why')`, 3000))
await byLabel('Company name', 'Acme Logistics')
const isChecked = (label) => js(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && document.getElementById(l.htmlFor); return !!el && el.checked })()`)
check('Industry is one choice: picking another replaces the first', (await tickModule('Field Service')) === true && (await tickModule('Last-mile Delivery')) === true && (await isChecked('Last-mile Delivery')) && !(await isChecked('Field Service')))
await byLabel('Name', 'Meera Nair')
await byLabel('Username', 'meera')
await byLabel('Password', 'customer-pass-1')
await js(`[...document.querySelectorAll('label')].find(l => l.textContent.includes('Set up the industry now'))?.querySelector('input')?.click()`)
await byLabel('Reason', 'Pilot agreed, PO-1042')
await shot(OUT, 'o02-new-customer')
await submit('Create customer')
check('Created customer opens on its page, on trial', await waitFor(`location.pathname.startsWith('/operator/customers/tnt_') && document.body.innerText.includes('Acme Logistics') && document.body.innerText.includes('trial ends')`, 8000), (await body()).slice(0, 200))
check('Operator log on the customer page shows the creation and reason', (await body()).includes('Customer created') && (await body()).includes('Pilot agreed, PO-1042'))
const tid = await js(`location.pathname.split('/').pop()`)
await shot(OUT, 'o03-customer')

// 3. Plans are editable data.
await clickText('Plans', 'nav a')
check('Plans page lists every plan', await waitFor(`['Trial', 'Starter', 'Growth', 'Enterprise'].every(p => document.body.innerText.includes('Save ' + p))`, 5000))
await byLabel('₹ per user / month: admins and managers', '1800', 1)
await byLabel('₹ per user / month: field officers', '700', 1)
await byLabel('Reason', '2027 price list', 2)
await submit('Save Starter')
check('Plan saved', await waitFor(`document.body.innerText.includes('Starter saved.')`, 5000))
check('Plans are priced per user, with no call allowances', !(await body()).includes('Over the allowance') && (await body()).includes('Most users'))
await shot(OUT, 'o04-plans')

// 4. Move the customer to Starter: more licences, still one module.
await go(`${B}/operator/customers/${tid}`, 2500)
await byLabel('Plan', 'starter')
await byLabel('Status', 'active')
await submit('Save changes')
check('A change without a reason is refused in the form', await waitFor(`document.body.innerText.includes('Say why; the customer can read this.')`, 3000))
await byLabel('Reason', 'Signed Starter order SO-77', 1)
await submit('Save changes')
check('Customer page shows the per-user bill, not call limits', await waitFor(`document.body.innerText.includes('Subscription this month') && document.body.innerText.includes('Price per user') && !document.body.innerText.includes('Used up')`, 6000))
check('Subscription change saved and logged', await waitFor(`document.body.innerText.includes('Subscription changed') && document.body.innerText.includes('plan trial → starter')`, 6000), (await body()).slice(0, 300))

// 5. The customer's admin signs in to their own organisation.
await clickText('Sign out')
await waitFor(`location.pathname === '/console' && document.body.innerText.includes('Sign in')`, 6000)
await go(`${B}/admin`, 2500)
await signIn('meera', 'customer-pass-1')
check('Customer admin signs in to their organisation', await waitFor(`!!localStorage.getItem('mithra.session.v1') && document.body.innerText.includes('Meera Nair')`, 10000))
const session = await js(`JSON.parse(localStorage.getItem('mithra.session.v1'))`)
check('Session carries a map token for this customer', typeof session.map_token === 'string' && session.map_token.startsWith(`mt1.${tid}.`))
await go(`${B}/studio/plan`, 3000)
check('Plan & usage shows the Starter plan, licences and modules', await waitFor(`document.body.innerText.includes('Plan & usage') && document.body.innerText.includes('Starter') && document.body.innerText.includes('Full (admins, managers, head office and HR)')`, 6000), (await body()).slice(0, 300))
await shot(OUT, 'o05-plan-usage')
await go(`${B}/studio/templates`, 3000)
const tpl = await body()
check('Templates: only the subscribed module can be installed', tpl.includes('Your subscription includes 1 of these') && tpl.split('Not in your subscription').length - 1 === 6, tpl.slice(0, 200))
await shot(OUT, 'o06-templates')

// 6. Opening the map is counted against this customer at the server.
const ops2 = (await api('/auth/login', null, { method: 'POST', body: { username: 'kavya', password: 'operator-pass-1' } })).token
const before = (await api(`/operator/tenants/${tid}`, ops2)).account.usage.find((u) => u.metric === 'mappls.map_load').used
await go(`${B}/work/map`, 9000)
const after = (await api(`/operator/tenants/${tid}`, ops2)).account.usage.find((u) => u.metric === 'mappls.map_load').used
check('Map load counted for the customer', after > before, `${before} → ${after}`)
const leaked = await js(`performance.getEntriesByType('resource').map(e => e.name).filter(n => n.includes('/api/mappls') && !n.includes('key=mt1.'))`)
check('Map requests carry the map token, never a Mappls key', Array.isArray(leaked) && !(await js(`performance.getEntriesByType('resource').some(e => /key=(mpk|msk)_/.test(e.name))`)), JSON.stringify(leaked).slice(0, 200))
await shot(OUT, 'o07-map')

// 7. Suspension ends the session and explains itself at sign-in.
await api(`/operator/tenants/${tid}`, ops2, { method: 'PATCH', body: { status: 'suspended', reason: 'Invoice 42 overdue' } })
await go(`${B}/studio/plan`, 3000)
check('Suspended customer is signed out', await waitFor(`document.body.innerText.includes('Your session has ended')`, 8000), (await body()).slice(0, 200))
await signIn('meera', 'customer-pass-1')
check('Sign-in explains the suspension and its reason', await waitFor(`document.body.innerText.includes('Acme Logistics is suspended: Invoice 42 overdue')`, 6000), (await body()).slice(0, 300))
await shot(OUT, 'o08-suspended')

// 7b. MITHRA finance: restores the paid-up customer, invoices it, records the payment, asks the assistant.
await api('/operator/staff', ops2, { method: 'POST', body: { name: 'Farah Finance', username: 'farah', password: 'finance-pass-1', role: 'billing' } })
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/console`, 2500)
await signIn('farah', 'finance-pass-1')
check('Finance lands on the dashboard', await waitFor(`location.pathname === '/operator/dashboard' && document.body.innerText.includes('MITHRA Console · Finance')`, 10000), await js('location.pathname'))
check('Finance has Billing but not Plans or Staff', await js(`(() => { const t = [...document.querySelectorAll('nav a')].map(a => a.textContent.trim()); return t.includes('Billing') && !t.includes('Plans') && !t.includes('Staff') })()`))
await go(`${B}/operator/customers/${tid}`, 3000)
check('Finance sees the account read-only, with suspend/restore', await waitFor(`document.body.innerText.includes('Restore access')`, 6000) && !(await body()).includes('Save changes') && !(await body()).includes('Add an admin'))
await byLabel('Reason', 'Invoice 42 paid, UTR 77001')
await submit('Restore access')
check('Finance restores the customer', await waitFor(`document.body.innerText.includes('restored: they can sign in again')`, 6000), (await body()).slice(0, 300))
await clickText('Billing', 'nav a')
await waitFor(`document.body.innerText.includes('Issue invoices for')`, 6000)
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.includes('Issue invoices for'))?.click()`)
check('Invoices issued from the per-user bill', await waitFor(`document.body.innerText.includes('Acme Logistics') && /MITHRA-\\d{4}-\\d{2}-0001/.test(document.body.innerText) && document.body.innerText.includes('₹1,800')`, 8000), (await body()).slice(0, 400))
check('Quoted and trial customers are listed as not invoiced', (await body()).includes('not invoiced'))
await shot(OUT, 'o08b-billing')
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Record payment')?.click()`)
await byLabel('Payment reference', 'UTR 99120')
await js(`[...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.includes('Save payment'))?.click()`)
check('Payment recorded', await waitFor(`document.body.innerText.includes('Payment recorded for')`, 6000), (await body()).slice(0, 300))
await clickText('Dashboard', 'nav a')
await waitFor(`document.body.innerText.includes('Assistant')`, 6000)
await js(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'What is this month’s revenue?')?.click()`)
check('Assistant answers with its basis and says it is rule-based', await waitFor(`document.body.innerText.includes('subscription revenue') && document.body.innerText.includes('Rule-based') && document.body.innerText.includes('Based on:')`, 8000), (await body()).slice(-600))
await shot(OUT, 'o08c-assistant')
await viewport(390, 844)
check('Dashboard fits a phone', await js(`document.documentElement.scrollWidth <= 392`), await js(`document.documentElement.scrollWidth`))
await viewport(1440, 900)

// 8. Mobile: the console fits a phone.
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/signin`, 2500)
await signIn('kavya', 'operator-pass-1')
await waitFor(`document.body.innerText.includes('MITHRA Console')`, 8000)
await viewport(390, 844)
await go(`${B}/operator/customers/${tid}`, 2500)
check('Customer page fits a phone', await js(`document.documentElement.scrollWidth <= 392`), await js(`document.documentElement.scrollWidth`))
await shot(OUT, 'o09-mobile')

// 401 and 403 are expected after the suspension (session ended, sign-in refused).
const badLogs = logs.filter((l) => !/favicon|Download the React DevTools/.test(l) && !/status of 40[13]/.test(l))
check('No console errors', badLogs.length === 0, badLogs.slice(0, 4).join(' | '))
console.log('HTTP>=400:', [...new Set(http)].slice(0, 12).join('\n  '))
summary()
c.ws.close()
process.exit(0)
