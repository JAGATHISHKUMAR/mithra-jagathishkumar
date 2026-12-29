// Online payment (Razorpay) in a real browser. API on 8788 with an EMPTY database and RAZORPAY_* pointing at the
// stand-in gateway this suite starts on 8797 (tests/e2e/run.mjs sets the env). Checkout itself is replaced by a stand-in
// window.Razorpay that signs like Razorpay does (HMAC of order_id|payment_id with the test key secret).
import http from 'node:http'
import { createHmac } from 'node:crypto'
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const SECRET = 'e2e-secret'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, clickText, body, check, summary, logs } = c

let n = 0
const gw = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (d) => (raw += d))
  req.on('end', () => {
    const b = raw ? JSON.parse(raw) : {}
    n += 1
    res.setHeader('Content-Type', 'application/json')
    if (req.url === '/v1/orders') return res.end(JSON.stringify({ id: `order_E${n}`, amount: b.amount, currency: b.currency, status: 'created' }))
    if (req.url === '/v1/payment_links') return res.end(JSON.stringify({ id: `plink_E${n}`, short_url: `https://rzp.io/i/E${n}`, status: 'created' }))
    res.end(JSON.stringify({ status: 'cancelled' }))
  })
})
await new Promise((r) => gw.listen(8797, '127.0.0.1', r))

const byLabel = (label, v, nth = 0) => js(`(() => { const l = [...document.querySelectorAll('label')].filter(l => l.textContent.trim() === ${JSON.stringify(label)})[${nth}]; if (!l) return 'nolabel'; const el = document.getElementById(l.htmlFor); if (!el) return 'noel'
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
const submit = (text) => js(`(() => { const b = [...document.querySelectorAll('button[type=submit]')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)})); b?.click(); return !!b })()`)
const token = () => js(`JSON.parse(localStorage.getItem('mithra.session.v1') ?? 'null')?.token ?? null`)
const api = async (path, tok, init = {}) => {
  const r = await fetch(API + path, { ...init, headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}) }, body: init.body ? JSON.stringify(init.body) : undefined })
  return r.json()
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
const made = await api('/operator/tenants', ops, { method: 'POST', body: { name: 'Tara Couriers', plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: 'Tara', username: 'tara', password: 'customer-pass-1', email: 'tara@example.com' }, reason: 'Order signed' } })
const made2 = await api('/operator/tenants', ops, { method: 'POST', body: { name: 'Vaigai Field', plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: 'Vel', username: 'vel', password: 'customer-pass-2', email: 'vel@example.com' }, reason: 'Order signed' } })
check('Two paying customers created', !!made.account && !!made2.account, JSON.stringify(made).slice(0, 200))
await api('/operator/invoices/issue', ops, { method: 'POST', body: {} })

// Finance side: the gateway is on in test mode, and a payment link goes out from Billing.
await go(`${B}/operator/billing`, 2000)
check('Billing says online payment is on, in test mode', await waitFor(`document.body.innerText.includes('Online payment through Razorpay is on in test mode')`, 6000), (await body()).slice(0, 300))
check('Unpaid invoices offer Send payment link', await waitFor(`[...document.querySelectorAll('button')].filter(b => b.textContent.includes('Send payment link')).length === 2`, 4000))
await shot(OUT, 'pay01-billing')
const vaigaiRow = `[...document.querySelectorAll('tr')].find(r => r.textContent.includes('Vaigai Field'))`
await js(`[...${vaigaiRow}.querySelectorAll('button')].find(b => b.textContent.includes('Send payment link'))?.click()`)
check('Sending a link says Razorpay e-mailed it', await waitFor(`document.body.innerText.includes('Payment link sent by e-mail')`, 6000), (await body()).slice(0, 300))
check('The invoice shows the link with Copy', await waitFor(`${vaigaiRow}?.textContent.includes('Link sent') && !!${vaigaiRow}?.querySelector('button[aria-label^="Copy payment link https://rzp.io/"]')`, 4000))
check('Only the other invoice still offers Send payment link', await js(`[...document.querySelectorAll('button')].filter(b => b.textContent.includes('Send payment link')).length === 1`))
await shot(OUT, 'pay02-link-sent')

// Customer side: Tara pays in Admin → Plan & usage.
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/admin`, 2000)
await byLabel('Username', 'tara')
await byLabel('Password', 'customer-pass-1')
await submit('Sign in')
await waitFor(`location.pathname.startsWith('/studio')`, 10000)
await go(`${B}/studio/plan`, 2500)
check('Plan & usage offers Pay online with the amount', await waitFor(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Pay ₹1,200'))`, 8000), (await body()).slice(0, 400))
check('It says payments go through Razorpay and test mode takes no money', (await body()).includes('Pay online by card, UPI or net banking through Razorpay') && (await body()).includes('Test mode: no real money is taken.'))
await shot(OUT, 'pay03-plan')
// The stand-in Checkout: first a closed window (nothing happens), then a payment.
await js(`window.__rzpMode = 'close'; window.Razorpay = function (o) { this.on = () => {}; this.open = async () => {
  if (window.__rzpMode === 'close') return setTimeout(() => o.modal.ondismiss(), 50)
  const pay = 'pay_E2E1'
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(${JSON.stringify(SECRET)}), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(o.order_id + '|' + pay)))].map(b => b.toString(16).padStart(2, '0')).join('')
  window.__opened = { key: o.key, amount: o.amount, order: o.order_id, email: o.prefill?.email }
  setTimeout(() => o.handler({ razorpay_payment_id: pay, razorpay_order_id: o.order_id, razorpay_signature: sig }), 50) } }; true`)
await clickText('Pay ₹1,200')
await sleep(800)
check('Closing Checkout leaves the invoice unpaid, with no error', (await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Pay ₹1,200') && !b.disabled)`)) && !(await body()).includes('Something went wrong'))
await js(`window.__rzpMode = 'pay'`)
await clickText('Pay ₹1,200')
check('Paying marks the invoice paid with the Razorpay reference', await waitFor(`document.body.innerText.includes('is paid') && document.body.innerText.includes('Ref Razorpay pay_E2E1')`, 8000), (await body()).slice(0, 500))
const opened = await js('window.__opened')
check('Checkout got the publishable key id, the amount in paise and the admin e-mail', opened?.key === 'rzp_test_e2e' && opened?.amount === 120000 && opened?.email === 'tara@example.com', JSON.stringify(opened))
check('No Pay button is left', !(await js(`[...document.querySelectorAll('button')].some(b => b.textContent.includes('Pay ₹'))`)))
await shot(OUT, 'pay04-paid')
await viewport(390, 844)
await go(`${B}/studio/plan`, 2500)
check('Plan & usage fits a phone', await js('document.documentElement.scrollWidth <= 390'), await js('document.documentElement.scrollWidth'))
await viewport(1440, 900)

// A webhook for the link Vel was sent pays that invoice too (signed with the webhook secret).
const links = (await api('/operator/invoices?status=due', ops)).invoices
const vel = links.find((i) => i.tenant_name === 'Vaigai Field')
const plink = `plink_${vel.payment_link.short_url.split('/').pop()}`
const raw = JSON.stringify({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: plink } }, payment: { entity: { id: 'pay_E2E2', amount: vel.amount * 100 } } } })
const wr = await fetch(`${API}/webhooks/razorpay`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': createHmac('sha256', 'e2e-hook').update(raw).digest('hex'), 'X-Razorpay-Event-Id': 'evt_e2e_1' }, body: raw })
check('Signed webhook accepted', wr.status === 200)
await js('localStorage.clear(); sessionStorage.clear()')
await go(`${B}/console`, 2000)
await byLabel('Username', 'kavya')
await byLabel('Password', 'operator-pass-1')
await submit('Sign in')
await waitFor(`location.pathname === '/operator/dashboard'`, 10000)
await go(`${B}/operator/billing?status=paid`, 2500)
check('Billing shows both invoices paid online', await waitFor(`document.body.innerText.includes('Ref Razorpay pay_E2E1') && document.body.innerText.includes('Ref Razorpay pay_E2E2')`, 6000), (await body()).slice(0, 400))
await shot(OUT, 'pay05-paid-billing')
check('No console errors', logs.length === 0, logs.join(' | '))
summary()
gw.close()
process.exit(0)
