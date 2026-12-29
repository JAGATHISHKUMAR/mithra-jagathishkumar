// QA 10: MITHRA's own billing. Invoices are issued once, numbered without gaps, paid once; the payment gateway's
// messages are checked for a signature, applied once, and never forgotten before they were applied.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { after, before, test } from 'node:test'
import { client, login, operator, startServer } from './harness.mjs'

const WEBHOOK_SECRET = 'qa-webhook-secret'
let s, c, op
const tenants = []

const sign = (body, secret = WEBHOOK_SECRET) => createHmac('sha256', secret).update(body).digest('hex')
const hook = (body, { sig, event } = {}) => {
  const raw = typeof body === 'string' ? body : JSON.stringify(body)
  const headers = { 'X-Razorpay-Signature': sig ?? sign(raw) }
  if (event) headers['X-Razorpay-Event-Id'] = event
  return c.call('POST', `${s.url}/api/v1/webhooks/razorpay`, { raw, headers, contentType: 'application/json' })
}

before(async () => {
  s = await startServer({
    env: { RAZORPAY_KEY_ID: 'rzp_test_qa', RAZORPAY_KEY_SECRET: 'qa-secret', RAZORPAY_WEBHOOK_SECRET: WEBHOOK_SECRET, RAZORPAY_API_BASE: 'http://127.0.0.1:9' },
    // A payment whose invoice is missing: acting on it fails, which is how a "lost event" would happen.
    prepare: (db) => {
      const d = new DatabaseSync(db)
      d.exec('PRAGMA foreign_keys = OFF')
      d.prepare("INSERT INTO payment (payment_id, invoice_id, tenant_id, kind, gateway_ref, amount_paise, status, created_at, created_by) VALUES ('pay_qa_orphan', 'inv_missing', 'tnt_demo_mfi', 'link', 'plink_qa_orphan', 120000, 'created', '2026-12-01T00:00:00Z', 'qa')").run()
      d.close()
    },
  })
  c = client(s.api)
  op = await operator(c)
  for (const i of [1, 2, 3]) {
    const r = await c.post('/operator/tenants', { name: `Bill Co ${i}`, plan_id: 'starter', modules: ['field-service'], status: 'active', setup_industry: true, admin: { name: `Bill Admin ${i}`, username: `bill.admin${i}`, password: 'Bill-Admin-Pass1' }, reason: 'QA billing' }, { token: op })
    assert.equal(r.status, 201, r.text.slice(0, 200))
    tenants.push(r.json.account.tenant.id)
  }
})
after(() => s.stop())

const invoices = async () => (await c.get('/operator/invoices', { token: op })).json.invoices

test('1. issuing invoices many times at once makes one per customer, numbered without gaps', async () => {
  const runs = await Promise.all(Array.from({ length: 12 }, () => c.post('/operator/invoices/issue', {}, { token: op })))
  assert.ok(runs.every((r) => r.status === 201), runs.map((r) => r.status).join(','))
  const all = await invoices()
  const mine = all.filter((i) => tenants.includes(i.tenant_id))
  assert.equal(mine.length, 3, `${mine.length} invoices for 3 customers`)
  assert.equal(new Set(mine.map((i) => i.tenant_id)).size, 3)
  const numbers = mine.map((i) => i.number).sort()
  assert.equal(new Set(numbers).size, 3, 'numbers are unique')
  const seqs = numbers.map((n) => Number(n.split('-').pop()))
  assert.deepEqual(seqs, [1, 2, 3], `numbers ${numbers.join(', ')}`)
  for (const i of mine) assert.ok(i.amount > 0 && Math.round(i.amount * 100) === i.amount * 100, `${i.number} amount ${i.amount}`)
})

test('2. an invoice is paid once, voided once, and not both', async () => {
  const all = (await invoices()).filter((i) => tenants.includes(i.tenant_id))
  const [a, b, d] = all
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
  const tomorrow = new Date(Date.now() + 5.5 * 3_600_000 + 86_400_000).toISOString().slice(0, 10)
  for (const bad of [{ paid_on: tomorrow, reference: 'UTR-1' }, { paid_on: '2026-02-31', reference: 'UTR-1' }, { paid_on: 'today', reference: 'UTR-1' }, { paid_on: today, reference: '' }, { paid_on: today, reference: 'x' }, { paid_on: today }, {}]) {
    const r = await c.post(`/operator/invoices/${a.id ?? a.invoice_id}/paid`, bad, { token: op })
    assert.equal(r.status, 422, `${JSON.stringify(bad)} → ${r.status}`)
  }
  const idOf = (x) => x.id ?? x.invoice_id
  const paid = await Promise.all(Array.from({ length: 12 }, (_, i) => c.post(`/operator/invoices/${idOf(a)}/paid`, { paid_on: today, reference: `UTR-RACE-${i}` }, { token: op })))
  assert.equal(paid.filter((r) => r.status === 200).length, 1, paid.map((r) => r.status).join(','))
  assert.equal((await c.post(`/operator/invoices/${idOf(a)}/void`, { reason: 'Mistake after payment' }, { token: op })).status, 409, 'a paid invoice cannot be voided')
  const voided = await Promise.all(Array.from({ length: 8 }, () => c.post(`/operator/invoices/${idOf(b)}/void`, { reason: 'Wrong plan chosen' }, { token: op })))
  assert.equal(voided.filter((r) => r.status === 200).length, 1, voided.map((r) => r.status).join(','))
  assert.equal((await c.post(`/operator/invoices/${idOf(b)}/paid`, { paid_on: today, reference: 'UTR-LATE' }, { token: op })).status, 409, 'a voided invoice cannot be paid')
  assert.equal((await c.post(`/operator/invoices/${idOf(d)}/void`, {}, { token: op })).status, 422, 'a void needs a reason')
  assert.equal((await c.post('/operator/invoices/inv_nope/paid', { paid_on: today, reference: 'UTR-9' }, { token: op })).status, 404)
})

test('3. the gateway webhook: forged, unsigned, malformed and oversize messages change nothing', async () => {
  const body = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_qa_unknown' } }, payment: { entity: { id: 'pay_1', amount: 100 } } } }
  const raw = JSON.stringify(body)
  assert.equal((await hook(raw, { sig: '' })).status, 400, 'no signature')
  assert.equal((await hook(raw, { sig: 'deadbeef' })).status, 400, 'a short signature')
  assert.equal((await hook(raw, { sig: 'z'.repeat(64) })).status, 400, 'a signature that is not hex')
  assert.equal((await hook(raw, { sig: sign(raw, 'the-wrong-secret') })).status, 400, 'signed with another secret')
  assert.equal((await hook(raw, { sig: sign(raw + ' ') })).status, 400, 'a signature for different bytes')
  assert.equal((await hook(raw, { sig: sign(raw).toUpperCase() })).status, 200, 'hex in capitals is the same signature')
  assert.equal((await hook('{"event":', {})).status, 400, 'signed, but not JSON')
  assert.equal((await hook('not json at all', {})).status, 400)
  const big = await hook('x'.repeat(300_000), {})
  assert.equal(big.status, 413, `oversize → ${big.status}`)
  const ok = await hook(raw)
  assert.equal(ok.json.ignored, true, 'a payment we never asked for is ignored, not an error')
  assert.ok(s.alive())
})

test('4. a repeated delivery is applied once; a delivery that failed is not remembered as done', async () => {
  const unknown = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_nothing' } }, payment: { entity: { id: 'pay_2', amount: 100 } } } }
  const first = await hook(unknown, { event: 'evt_qa_1' })
  assert.equal(first.status, 200)
  const again = await hook(unknown, { event: 'evt_qa_1' })
  assert.equal(again.json.duplicate, true, 'the same event id twice')
  // The invoice behind this payment is gone, so applying the event fails.
  const broken = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: 'plink_qa_orphan' } }, payment: { entity: { id: 'pay_3', amount: 120000 } } } }
  const f1 = await hook(broken, { event: 'evt_qa_broken' })
  assert.ok(f1.status >= 400, `applying an impossible payment answered ${f1.status}`)
  const f2 = await hook(broken, { event: 'evt_qa_broken' })
  assert.notEqual(f2.json?.duplicate, true, 'a delivery that failed was remembered as done: the retry would never be applied')
  assert.ok(s.alive())
})

test('5. customers see only their own invoices, and cannot pay or void anyone’s', async () => {
  const all = (await invoices()).filter((i) => tenants.includes(i.tenant_id))
  const mine = await login(c, 'bill.admin1', 'Bill-Admin-Pass1')
  const theirs = all.find((i) => i.tenant_id !== tenants[0])
  const account = await c.get('/account', { token: mine.token })
  assert.equal(account.status, 200, account.text.slice(0, 120))
  const text = JSON.stringify(account.json)
  assert.ok(text.includes(all.find((i) => i.tenant_id === tenants[0]).number), 'my own invoice is in my account')
  assert.ok(!text.includes(theirs.number), 'another customer’s invoice number is in my account')
  for (const [m, p] of [['POST', `/operator/invoices/${theirs.id ?? theirs.invoice_id}/paid`], ['POST', `/operator/invoices/${theirs.id ?? theirs.invoice_id}/void`], ['GET', `/operator/invoices/${theirs.id ?? theirs.invoice_id}/pdf`], ['GET', `/account/invoices/${theirs.id ?? theirs.invoice_id}/pdf`], ['POST', `/account/invoices/${theirs.id ?? theirs.invoice_id}/checkout`], ['POST', `/account/invoices/${theirs.id ?? theirs.invoice_id}/checkout/verify`]]) {
    const r = await c.call(m, p, { token: mine.token, body: m === 'POST' ? { razorpay_order_id: 'order_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'sig', paid_on: '2026-12-01', reference: 'UTR-ATTACK', reason: 'attack' } : undefined })
    // (422: the message itself is checked first, e.g. "Not a Razorpay signature"; it still gives nothing away.)
    assert.ok([401, 403, 404, 422, 503].includes(r.status), `${m} ${p} → ${r.status} ${r.text.slice(0, 80)}`)
    assert.ok(r.status !== 503 || /PAYMENTS_OFF|not set up/i.test(r.text), 'only "payments not set up" may be a 503')
  }
})
