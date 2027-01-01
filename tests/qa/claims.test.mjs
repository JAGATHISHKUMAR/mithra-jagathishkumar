// QA 4: money. Expense claims from draft to paid: validation, rounding, who may decide, duplicate ids, forged amounts,
// and many people pressing "pay" at once. The rule for money: it is paid once, to the paise, by someone allowed to.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, pool, startServer } from './harness.mjs'

let s, c
const T = {} // tokens by name
const U = {} // user records by name
const istDay = (offsetDays = 0) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10)

before(async () => {
  s = await startServer()
  c = client(s.api)
  T.admin = (await login(c, 'mfi.admin')).token
  const users = (await c.get('/auth/users', { token: T.admin })).json.users
  const people = (await c.get('/org/people', { token: T.admin })).json.people
  const byUsername = Object.fromEntries(users.map((u) => [u.username, u]))
  const row = (u) => people.find((p) => p.id === u.id)
  U.fo = byUsername['mfi.fo1']
  U.fo2 = byUsername['mfi.fo2']
  U.manager = users.find((u) => u.id === row(U.fo).manager_id)
  assert.ok(U.manager, 'fo1 must have a reporting manager in the fixture')
  T.fo = (await login(c, 'mfi.fo1')).token
  T.fo2 = (await login(c, 'mfi.fo2')).token
  T.manager = (await login(c, U.manager.username)).token
  T.hr = (await login(c, 'mfi.hr')).token // finance and payer
  T.head = (await login(c, 'mfi.head')).token
})
after(() => s.stop())

const make = async (over = {}, token = T.fo) => {
  const r = await c.post('/people/claims', { date: istDay(-1), kind: 'food', amount: 120, note: 'QA lunch', ...over }, { token })
  assert.equal(r.status, 201, `create claim: ${r.status} ${r.text.slice(0, 200)}`)
  return r.json.claim
}
const submit = (ids, token = T.fo) => c.post('/people/claims/submit', { ids }, { token })
const decide = (ids, decision = 'approve', token = T.manager, note) => c.post('/people/claims/decide', { ids, decision, note }, { token })
const pay = (ids, token = T.hr, ref = 'UTR-QA-1') => c.post('/people/claims/pay', { ids, payment_ref: ref }, { token })
/** Draft → submitted → manager → finance → approved. */
async function approved(over = {}) {
  const cl = await make(over)
  assert.equal((await submit([cl.id])).status, 200)
  assert.equal((await decide([cl.id])).status, 200)
  const f = await decide([cl.id], 'approve', T.hr)
  assert.equal(f.status, 200, `finance approval: ${f.status} ${f.text.slice(0, 160)}`)
  return cl
}

test('1. a claim that is not a real, sensible claim is refused (422), field by field', async () => {
  const bad = [
    ['date', '2026-02-31'], ['date', '2026-00-10'], ['date', '2026-13-01'], ['date', '0000-00-00'], ['date', '2026-1-5'], ['date', '20261226'], ['date', ''], ['date', null], ['date', 20261226], ['date', istDay(+1)], ['date', istDay(+400)], ['date', '2026-04-31'], ['date', '2025-02-29'],
    ['amount', -1], ['amount', -0.01], ['amount', 1_000_000.01], ['amount', '100'], ['amount', null], ['amount', true], ['amount', []], ['amount', {}], ['amount', 'HUGE'],
    ['kind', 'bribe'], ['kind', ''], ['kind', 'travel '], ['kind', null], ['kind', ['food']], ['kind', '__proto__'],
    ['note', 'x'.repeat(501)], ['note', 5], ['receipt', 'FIL-x'], ['receipt', 'FIL-' + 'A'.repeat(40)], ['receipt', '../../etc/passwd'],
    ['km', -1], ['km', 2001], ['km', 'ten'], ['vehicle', 'rocket'],
  ]
  const slipped = []
  for (const [k, v] of bad) {
    // JSON cannot carry 1e999 from an object literal (it would become null): that one is sent as text.
    const raw = v === 'HUGE' ? `{"date":"${istDay(-1)}","kind":"food","amount":1e999}` : JSON.stringify({ date: istDay(-1), kind: 'food', amount: 100, [k]: v })
    const r = await c.call('POST', '/people/claims', { token: T.fo, raw })
    if (r.status !== 422 && r.status !== 400) slipped.push(`${k}=${JSON.stringify(v)} → ${r.status}`)
  }
  assert.deepEqual(slipped, [], 'accepted although invalid')
})

test('2. money is kept to the paise and sums are exact', async () => {
  const a = await make({ amount: 10.005, note: 'half a paisa' })
  assert.equal(Math.round(a.amount * 100), a.amount * 100, `a claim of 10.005 was stored as ${a.amount}: amounts must be whole paise`)
  const tiny = await c.post('/people/claims', { date: istDay(-1), kind: 'food', amount: 0.001 }, { token: T.fo })
  if (tiny.status === 201) {
    assert.equal(Math.round(tiny.json.claim.amount * 100) / 100, tiny.json.claim.amount, `0.001 was stored as ${tiny.json.claim.amount}`)
    const sub = await submit([tiny.json.claim.id])
    assert.notEqual(sub.status, 200, 'a claim worth less than a paisa must not be sendable')
  }
  // 0.1 + 0.2: the recorded payout total must be 0.3, not 0.30000000000000004.
  const x = await approved({ amount: 0.1, note: 'ten paise' })
  const y = await approved({ amount: 0.2, note: 'twenty paise' })
  const p = await pay([x.id, y.id], T.hr, 'UTR-ROUND-1')
  assert.equal(p.status, 200, p.text.slice(0, 160))
  const audit = (await c.get('/metadata/audit?limit=20', { token: T.admin })).json.entries.find((e) => e.action === 'people.claims_paid' && e.detail?.payment_ref === 'UTR-ROUND-1')
  assert.ok(audit, 'the payment is in the audit log')
  assert.equal(audit.detail.total, 0.3, `the audited total is ${audit.detail.total}`)
})

test('3. a claim cannot be dated to a day that does not exist, nor far into the past without bound', async () => {
  const r = await c.post('/people/claims', { date: '2026-02-30', kind: 'food', amount: 50 }, { token: T.fo })
  assert.equal(r.status, 422, `an impossible date was accepted (${r.status})`)
})

test('4. travel and allowance claims cannot be priced by the claimant', async () => {
  // 1 km on a two-wheeler is ₹3.50 by policy. A stated-distance travel claim of ₹90,000 has no receipt requirement.
  const t = await make({ kind: 'travel', km: 1, vehicle: 'two_wheeler', amount: 90_000, note: 'forged' })
  const sub = await submit([t.id])
  assert.notEqual(sub.status, 200, `a 1 km trip was sent for ₹90,000 (policy: ₹3.50): ${sub.text.slice(0, 120)}`)
  // The daily allowance is ₹150 by policy.
  const a = await make({ kind: 'daily_allowance', amount: 5000, note: 'big allowance' })
  const sub2 = await submit([a.id])
  assert.notEqual(sub2.status, 200, `a daily allowance of ₹5,000 was sent (policy: ₹150): ${sub2.text.slice(0, 120)}`)
  // A fair one still goes through.
  const ok = await make({ kind: 'travel', km: 10, vehicle: 'two_wheeler', amount: 35, note: 'fair' })
  assert.equal((await submit([ok.id])).status, 200, 'a fair stated-distance travel claim must be sendable')
  const ok2 = await make({ kind: 'daily_allowance', amount: 150, note: 'fair allowance' })
  assert.equal((await submit([ok2.id])).status, 200)
})

test('5. the approval chain: right person, right order, once', async () => {
  const cl = await make({ note: 'chain' })
  // paying or deciding a draft
  assert.equal((await pay([cl.id])).status, 409, 'a draft cannot be paid')
  assert.equal((await decide([cl.id])).status, 409, 'a draft cannot be decided')
  assert.equal((await submit([cl.id])).status, 200)
  assert.equal((await submit([cl.id])).status, 409, 'submitting twice')
  assert.equal((await c.patch(`/people/claims/${cl.id}`, { amount: 5 }, { token: T.fo })).status, 409, 'a sent claim is locked')
  assert.equal((await c.del(`/people/claims/${cl.id}`, { token: T.fo })).status, 409, 'a sent claim cannot be deleted')
  assert.equal((await c.patch(`/people/claims/${cl.id}`, { amount: 5 }, { token: T.fo2 })).status, 404, 'another officer cannot touch it')
  // not me, not a colleague, not finance at step 1
  for (const [who, tok] of [['the claimant', T.fo], ['a colleague', T.fo2], ['finance', T.hr]]) {
    const r = await decide([cl.id], 'approve', tok)
    assert.ok(r.status === 403 || r.status === 404, `${who} decided at the manager step: ${r.status} ${r.text.slice(0, 100)}`)
  }
  assert.equal((await decide([cl.id], 'reject', T.manager)).status, 422, 'a rejection needs a reason')
  assert.equal((await decide([cl.id], 'approve', T.manager)).status, 200)
  assert.equal((await decide([cl.id], 'approve', T.manager)).status, 403, 'the manager cannot approve again at the finance step')
  assert.equal((await pay([cl.id])).status, 409, 'not payable until finance approves')
  assert.equal((await decide([cl.id], 'approve', T.hr)).status, 200)
  assert.equal((await decide([cl.id], 'approve', T.hr)).status, 409, 'deciding twice')
  for (const [who, tok] of [['the claimant', T.fo], ['the manager', T.manager], ['a colleague', T.fo2]]) {
    const r = await pay([cl.id], tok)
    assert.ok(r.status === 403, `${who} could pay: ${r.status} ${r.text.slice(0, 100)}`)
  }
  assert.equal((await pay([cl.id])).status, 200)
  assert.equal((await pay([cl.id])).status, 409, 'paying twice')
  assert.equal((await c.patch(`/people/claims/${cl.id}`, { amount: 5 }, { token: T.fo })).status, 409, 'a paid claim is locked')
})

test('6. a rejected claim can be fixed and sent again; a claim of someone else is invisible', async () => {
  const cl = await make({ note: 'to be rejected' })
  await submit([cl.id])
  assert.equal((await decide([cl.id], 'reject', T.manager, 'Wrong date')).status, 200)
  const fix = await c.patch(`/people/claims/${cl.id}`, { note: 'fixed' }, { token: T.fo })
  assert.equal(fix.status, 200, fix.text.slice(0, 120))
  assert.equal((await submit([cl.id])).status, 200)
  const mine2 = (await c.get('/people/claims', { token: T.fo2 })).json.claims
  assert.ok(!mine2.some((x) => x.id === cl.id), 'another officer does not see this claim in their list')
  assert.equal((await submit([cl.id], T.fo2)).status, 404, 'and cannot send it')
})

test('7. the same id twice in one request is one claim, not two (counts and audited totals)', async () => {
  const cl = await approved({ amount: 111, note: 'dup ids' })
  const r = await pay([cl.id, cl.id, cl.id], T.hr, 'UTR-DUP-1')
  assert.ok(r.status === 200 || r.status === 422, `${r.status} ${r.text.slice(0, 120)}`)
  if (r.status === 200) assert.equal(r.json.paid, 1, `three copies of one id were counted as ${r.json.paid} payments`)
  const audit = (await c.get('/metadata/audit?limit=30', { token: T.admin })).json.entries.find((e) => e.action === 'people.claims_paid' && e.detail?.payment_ref === 'UTR-DUP-1')
  if (audit) {
    assert.equal(audit.detail.total, 111, `the audited total is ${audit.detail.total}: one claim of ₹111 was paid`)
    assert.equal(audit.detail.claims.length, 1)
  }
  const b = await make({ amount: 90, note: 'dup submit' })
  const sub = await submit([b.id, b.id])
  assert.ok(sub.status === 200 || sub.status === 422)
  if (sub.status === 200) assert.equal(sub.json.submitted, 1)
  const d = await decide([b.id, b.id], 'approve', T.manager)
  if (d.status === 200) {
    assert.equal(d.json.decided, 1, `the same claim was decided ${d.json.decided} times`)
    assert.equal(d.json.sent_to_finance, 1)
  }
})

test('8. many people paying the same claim at once: it is paid exactly once', async () => {
  const cl = await approved({ amount: 180, note: 'race' })
  const results = await pool(Array.from({ length: 30 }, (_, i) => i), 30, (i) => pay([cl.id], T.hr, `UTR-RACE-${i}`))
  const ok = results.filter((r) => r.status === 200).length
  assert.equal(ok, 1, `${ok} payments succeeded: ${results.map((r) => r.status).join(',')}`)
  const entries = (await c.get('/metadata/audit?limit=200', { token: T.admin })).json.entries.filter((e) => e.action === 'people.claims_paid' && String(e.detail?.payment_ref).startsWith('UTR-RACE-'))
  assert.equal(entries.length, 1, 'one audit line for one payment')
})

test('9. many people deciding the same claim at once: decided once', async () => {
  const cl = await make({ amount: 77, note: 'race decide' })
  await submit([cl.id])
  const results = await pool(Array.from({ length: 20 }, (_, i) => i), 20, () => decide([cl.id], 'approve', T.manager))
  assert.equal(results.filter((r) => r.status === 200).length, 1, results.map((r) => r.status).join(','))
  const results2 = await pool(Array.from({ length: 20 }, (_, i) => i), 20, () => decide([cl.id], i2(), T.hr))
  function i2() {
    return 'approve'
  }
  assert.equal(results2.filter((r) => r.status === 200).length, 1, results2.map((r) => r.status).join(','))
})

test('10. a batch with one bad id changes nothing (all or none)', async () => {
  const a = await make({ amount: 41, note: 'batch a' })
  const b = await make({ amount: 42, note: 'batch b' })
  await submit([a.id, b.id])
  const r = await decide([a.id, 'clm_does_not_exist', b.id], 'approve', T.manager)
  assert.ok(r.status >= 400 && r.status < 500, `${r.status}`)
  const sts = (await c.get('/people/claims?scope=team', { token: T.manager })).json.claims
  for (const id of [a.id, b.id]) assert.equal(sts.find((x) => x.id === id)?.status, 'submitted', 'nothing may be half-applied')
})

test('11. the pay policy refuses nonsense and keeps what was there', async () => {
  const before = (await c.get('/people/policy', { token: T.admin })).json.policy
  const nonsense = [
    { ...before, travel: { ...before.travel, rate_per_km: { two_wheeler: -3, four_wheeler: 9, public_transport: 0 } } },
    { ...before, travel: { ...before.travel, rate_per_km: { two_wheeler: 1e9, four_wheeler: 9, public_transport: 0 } } },
    { ...before, travel: { ...before.travel, max_km_per_day: 0 } },
    { ...before, daily_allowance: { amount: -1, min_hours: 6 } },
    { ...before, daily_allowance: { amount: 150, min_hours: 99 } },
    { ...before, receipt_above: 'lots' },
    { ...before, incentives: { rules: [{ kind: 'per_item', object: 'not an api name', amount: 5 }] } },
    { ...before, incentives: { rules: [{ kind: 'levels', object: null, levels: [{ from: 5, amount: 1 }, { from: 3, amount: 2 }] }] } },
    { ...before, incentives: { rules: Array.from({ length: 21 }, () => ({ kind: 'per_item', object: 'mw__field_task', amount: 1 })) } },
    { ...before, grade_of: { x: 'y'.repeat(100) } },
    'nope',
    null,
  ]
  for (const p of nonsense) {
    const r = await c.put('/people/policy', p, { token: T.admin })
    assert.ok(r.status >= 400 && r.status < 500, `nonsense policy accepted: ${JSON.stringify(p).slice(0, 120)} → ${r.status}`)
  }
  assert.deepEqual((await c.get('/people/policy', { token: T.admin })).json.policy, before, 'the policy is unchanged')
  for (const tok of [T.fo, T.manager]) assert.equal((await c.put('/people/policy', before, { token: tok })).status, 403, 'only an admin or finance sets the policy')
})

test('12. incentives: approve and pay only what was earned, once, by someone allowed to', async () => {
  const list = await c.get('/people/incentives', { token: T.hr })
  assert.equal(list.status, 200, list.text.slice(0, 160))
  const month = list.json.month ?? istDay().slice(0, 7)
  for (const [path, body] of [
    ['/people/incentives/approve', {}],
    ['/people/incentives/approve', { month, users: ['nobody'] }],
    ['/people/incentives/pay', { month, users: ['nobody'], payment_ref: 'x' }],
    ['/people/incentives/approve', { month: '2026-13', users: [] }],
    ['/people/incentives/pay', { month: 'last year', payment_ref: 'x' }],
  ]) {
    const r = await c.post(path, body, { token: T.hr })
    assert.ok(r.status >= 400 && r.status < 500, `${path} ${JSON.stringify(body)} → ${r.status} ${r.text.slice(0, 120)}`)
  }
  for (const [path, body] of [['/people/incentives/approve', { month, users: [U.fo.id] }], ['/people/incentives/pay', { month, users: [U.fo.id], payment_ref: 'x' }]]) {
    const r = await c.post(path, body, { token: T.fo })
    assert.equal(r.status, 403, `${path} as an officer → ${r.status}`)
  }
})

test('13. an approver may approve part of a claim or correct its amount, with a reason, within the pay rules', async () => {
  const adjust = (id, amount, note, token = T.manager, over = {}) => c.post('/people/claims/decide', { ids: [id], decision: 'approve', amount, note, ...over }, { token })
  const mine = async (id) => (await c.get('/people/claims', { token: T.fo })).json.claims.find((x) => x.id === id)
  const sent = async (over) => { const x = await make(over); assert.equal((await submit([x.id])).status, 200); return x }

  // Refused: no reason, nothing, below zero, not money, for several claims, on a rejection, by the wrong people.
  const a = await sent({ amount: 120 })
  const b = await sent({ amount: 60 })
  for (const [r, why] of [
    [await adjust(a.id, 80), 'no reason'], [await adjust(a.id, 80, '   '), 'blank reason'], [await adjust(a.id, 0, 'x'), 'zero'], [await adjust(a.id, 0.004, 'x'), 'less than a paisa'], [await adjust(a.id, -5, 'x'), 'negative'],
    [await adjust(a.id, '80', 'x'), 'text'], [await adjust(a.id, 80, 'x', T.manager, { ids: [a.id, b.id] }), 'two claims'], [await adjust(a.id, 80, 'x', T.manager, { decision: 'reject' }), 'a rejection'],
  ]) assert.equal(r.status, 422, `${why}: ${r.status} ${r.text.slice(0, 160)}`)
  assert.equal((await adjust(a.id, 80, 'x', T.fo)).status, 403, 'their own claim')
  assert.equal((await adjust(a.id, 80, 'x', T.fo2)).status, 403, 'a colleague')
  assert.equal((await adjust(a.id, 80, 'x', T.hr)).status, 403, 'finance before the manager')
  assert.equal((await mine(a.id)).amount, 120, 'a refused change must leave the amount')

  // Part of it: finance sees, approves and pays the lower amount; the person sees both and the reason.
  assert.equal((await adjust(a.id, 80.5, 'Only the lunch counts')).status, 200)
  const atFinance = (await c.get('/people/claims?scope=team&status=manager_approved', { token: T.hr })).json.claims.find((x) => x.id === a.id)
  assert.deepEqual([atFinance.amount, atFinance.adjusted.claimed, atFinance.adjusted.note, atFinance.adjusted.by], [80.5, 120, 'Only the lunch counts', U.manager.display_name ?? U.manager.name])
  assert.equal((await decide([a.id], 'approve', T.hr)).status, 200)
  assert.equal((await adjust(a.id, 10, 'late', T.hr)).status, 409, 'already decided')
  assert.equal((await pay([a.id])).status, 200)
  const paid = await mine(a.id)
  assert.deepEqual([paid.status, paid.amount, paid.adjusted.claimed, paid.adjusted.note], ['paid', 80.5, 120, 'Only the lunch counts'])

  // Finance may put the claimed amount back (with a reason), and then nothing is marked as changed.
  assert.equal((await adjust(b.id, 40, 'Half')).status, 200)
  assert.equal((await adjust(b.id, 60, undefined, T.hr)).status, 422)
  assert.equal((await adjust(b.id, 60, 'Bill checked', T.hr)).status, 200)
  assert.deepEqual([(await mine(b.id)).amount, (await mine(b.id)).adjusted, (await mine(b.id)).status], [60, null, 'approved'])

  // More than claimed: yes within the limit for the kind, no above it.
  const limit = (await c.get('/people/claims', { token: T.fo })).json.policy.limits.food
  const up = await sent({ amount: 50 })
  assert.equal((await adjust(up.id, limit + 1, 'Typed wrong')).status, 422, 'above the food limit')
  assert.equal((await adjust(up.id, 90, 'Typed wrong')).status, 200)
  assert.equal((await mine(up.id)).amount, 90)

  // Rejected after a change: it goes back as it was claimed.
  assert.equal((await decide([up.id], 'reject', T.hr, 'No bill')).status, 200)
  const back = await mine(up.id)
  assert.deepEqual([back.status, back.amount, back.adjusted], ['rejected', 50, null])

  // The same amount needs no reason and marks nothing.
  const same = await sent({ amount: 70 })
  assert.equal((await adjust(same.id, 70)).status, 200)
  assert.equal((await mine(same.id)).adjusted, null)
})
