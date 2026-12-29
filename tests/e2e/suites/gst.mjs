// GST tax invoices in a real browser: Company & tax, customer billing details, GST on issued invoices, PDF downloads.
// API on 8788 with an EMPTY database.
import fs from 'node:fs'
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs, send } = c
const DL = process.platform === 'win32' ? `${OUT}/downloads`.replace(/\//g, '\\') : `${OUT}/downloads`
fs.rmSync(DL, { recursive: true, force: true })
fs.mkdirSync(DL, { recursive: true })
await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: DL })

const byLabel = (label, v, nth = 0) => js(`(() => { const l = [...document.querySelectorAll('label')].filter(l => l.textContent.trim() === ${JSON.stringify(label)})[${nth}]; if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const token = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') ?? 'null')?.token ?? null`)
const api = async (path, tok, init = {}) => (await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })).json()
const downloaded = async (name, ms = 6000) => {
  const t = Date.now()
  while (Date.now() - t < ms) {
    const f = fs.readdirSync(DL).find((x) => x === name)
    if (f && fs.statSync(`${DL}/${f}`).size > 1000) return fs.readFileSync(`${DL}/${f}`)
    await sleep(200)
  }
  return null
}
const signInAt = async (portal, u, p) => {
  await js('localStorage.clear(); sessionStorage.clear()')
  await go(`${B}${portal}`, 2000)
  await byLabel('Username', u)
  await byLabel('Password', p)
  await submit('Sign in')
}

await viewport(1440, 900)
await go(`${B}/signin`, 500)
await js('localStorage.clear(); sessionStorage.clear()')
logs.length = 0
await go(`${B}/signin`, 2500)
await waitFor(`document.body.innerText.includes('Create operator and sign in')`, 10000)
await byLabel('Your name', 'Kavya Ops')
await byLabel('Username', 'kavya')
await byLabel('Password', 'operator-pass-1')
await byLabel('Repeat password', 'operator-pass-1')
await submit('Create operator')
await waitFor(`location.pathname === '/operator/dashboard'`, 10000)
const ops = await token()
await api('/operator/staff', ops, { method: 'POST', body: { name: 'Farah Fin', username: 'farah', password: 'finance-pass-1', role: 'billing' } })

// 1. Company & tax: off until saved; the GSTIN is checked as it is typed and by the server.
await clickText('Company & tax', 'nav a')
check('Company & tax says tax invoices are off', await waitFor(`document.body.innerText.includes('Tax invoices are off')`, 6000), (await body()).slice(0, 300))
await byLabel('Legal name', 'MITHRA Field Platforms Pvt Ltd')
await byLabel('GSTIN', '29AAGCB7383J1Z5')
check('A mistyped GSTIN is flagged while typing', await waitFor(`document.body.innerText.includes('The last character does not match')`, 3000))
await byLabel('Registered address', '12 MG Road, Bengaluru')
await byLabel('PIN code', '560001')
await byLabel('SAC', '998315')
await submit('Save GST details')
check('The server refuses it, at the GSTIN field', await waitFor(`!!document.querySelector('[aria-invalid="true"]') && document.body.innerText.includes('Check the highlighted fields')`, 5000), (await body()).slice(0, 400))
// The refusal above is an expected 422 in the console.
logs.length = 0
await byLabel('GSTIN', '29AAGCB7383J1Z4')
check('A good GSTIN shows its state and PAN', await waitFor(`document.body.innerText.includes('Registered in Karnataka (29). PAN AAGCB7383J.')`, 3000))
await byLabel('Account name', 'MITHRA Field Platforms Pvt Ltd')
await byLabel('Account number', '50200012345678')
await byLabel('IFSC', 'HDFC0001234')
await submit('Save GST details')
check('Saved: tax invoices are on, with the number format', await waitFor(`document.body.innerText.includes('Tax invoices are on.') && document.body.innerText.includes('MW/yy-yy/0001')`, 6000), (await body()).slice(0, 400))
await shot(OUT, 'gst01-company-tax')

// 2. A customer; finance adds its billing details on the customer page (state comes from the GSTIN).
const made = await api('/operator/tenants', ops, { method: 'POST', body: { name: 'Chola Logistics', plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: 'Chola admin', username: 'chola', password: 'customer-pass-1' }, reason: 'Order signed' } })
const tid = made.account.tenant.id
await signInAt('/console', 'farah', 'finance-pass-1')
await waitFor(`location.pathname === '/operator/dashboard'`, 10000)
check('Dashboard asks for the missing billing details', await waitFor(`document.body.innerText.includes('Chola Logistics has no billing details')`, 6000))
await go(`${B}/operator/tax`, 2000)
check('Finance reads the GST details but cannot change them', (await body()).includes('Only an operator can change these details.') && !(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Save GST details'))`)))
await go(`${B}/operator/customers/${tid}`, 2500)
check('Customer page has a Billing details card', await waitFor(`document.body.innerText.includes('Billing details') && document.body.innerText.includes('Not given yet')`, 6000))
await clickText('Add')
await waitFor(`!!document.querySelector('form[aria-label="Billing details"]')`, 3000)
await byLabel('Legal name', 'Chola Logistics LLP')
await byLabel('GSTIN (if registered)', '33AAACT2727Q1Z3')
await byLabel('Billing address', '4 Anna Salai, Chennai')
check('The state is taken from the GSTIN', await waitFor(`(() => { const l = [...document.querySelectorAll('label')].find(l => l.textContent.trim() === 'State'); const s = l && document.getElementById(l.htmlFor); return s && s.value === '33' && s.disabled })()`, 3000))
await submit('Save billing details')
check('Billing details saved and shown', await waitFor(`document.body.innerText.includes('Chola Logistics LLP') && document.body.innerText.includes('Tamil Nadu (33)')`, 5000), (await body()).slice(0, 300))
await shot(OUT, 'gst02-customer-billing')

// 3. Issue: GST is added (IGST: Tamil Nadu customer, Karnataka supplier); PDF downloads.
await go(`${B}/operator/billing`, 2000)
await clickText('Issue invoices')
check('The invoice shows the total with GST', await waitFor(`document.body.innerText.includes('₹1,416') && document.body.innerText.includes('incl. GST ₹216')`, 6000), (await body()).slice(0, 500))
const number = await js(`[...document.querySelectorAll('td')].map(t => t.textContent.trim()).find(t => /^MW\\/\\d\\d-\\d\\d\\/0001$/.test(t))`)
check('Numbered within the financial year', !!number, number)
await shot(OUT, 'gst03-billing')
await js(`document.querySelector('button[aria-label="Download ${number} as PDF"]').click()`)
const pdf = await downloaded(`${number.replace(/\//g, '-')}.pdf`)
check('Staff download the tax invoice PDF', !!pdf && pdf.subarray(0, 5).toString() === '%PDF-' && pdf.toString('latin1').includes(`Tax invoice ${number}`))

// 4. The customer's admin sees GST, its billing details, and downloads the same PDF.
fs.rmSync(`${DL}/${number.replace(/\//g, '-')}.pdf`, { force: true })
await signInAt('/admin', 'chola', 'customer-pass-1')
await waitFor(`location.pathname.startsWith('/studio')`, 10000)
await go(`${B}/studio/plan`, 2500)
check('Plan & usage says prices are before GST', await waitFor(`document.body.innerText.includes('Prices are before GST. The invoice adds GST at 18%.')`, 6000), (await body()).slice(0, 300))
check('Plan & usage shows the billing details and the GST on the invoice', (await body()).includes('Chola Logistics LLP') && (await body()).includes('incl. GST ₹216'))
await js(`document.querySelector('button[aria-label="Download ${number} as PDF"]').click()`)
check('The customer downloads its tax invoice PDF', !!(await downloaded(`${number.replace(/\//g, '-')}.pdf`)))
await shot(OUT, 'gst04-plan')
await viewport(390, 844)
await go(`${B}/studio/plan`, 2500)
check('Plan & usage fits a phone', await js('document.documentElement.scrollWidth <= 390'), await js('document.documentElement.scrollWidth'))
await viewport(1440, 900)
check('No console errors', logs.length === 0, logs.join(' | '))
summary()
process.exit(0)
