// QA 16: things that are allowed but make no sense. Seven industries, each with its own people: what was approved or
// finished stays as it was, nobody dates work in the future that has already "happened", a field officer does not
// remove what others use or set the money that a manager sets, and a manager sees the customers their branch serves.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, startServer } from './harness.mjs'

let s, c
const T = {}
const as = async (u) => (T[u] ??= (await login(c, u)).token)
const list = async (u, o) => {
  const r = await c.get(`/data/${o}?limit=500`, { token: await as(u) })
  assert.equal(r.status, 200, r.text.slice(0, 200))
  return r.json.records
}
const patch = async (u, o, id, body) => c.patch(`/data/${o}/${id}`, body, { token: await as(u) })
const del = async (u, o, id) => c.del(`/data/${o}/${id}`, { token: await as(u) })
const step = async (u, o, id, name, values, comment) => c.post(`/data/${o}/${id}/transitions/${name}`, { values, comment }, { token: await as(u) })
/** A new record like the person's first one, with some fields changed and its stage left to the workflow. */
const like = async (u, o, stage, over) => {
  const d = { ...(await list(u, o))[0].data, ...over }
  if (stage) delete d[stage]
  for (const k of Object.keys(d)) if (d[k] === null) delete d[k]
  return c.post(`/data/${o}`, d, { token: await as(u) })
}
const ok = (r, what) => assert.ok(r.status < 300, `${what}: ${r.status} ${r.text.slice(0, 240)}`)
const refused = (r, code, what) => {
  assert.ok(r.status >= 400 && r.status < 500, `${what} was accepted (${r.status})`)
  if (code) assert.match(r.text, new RegExp(code), `${what}: ${r.text.slice(0, 240)}`)
}
const day = (n) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10)

before(async () => {
  s = await startServer({ seed: 'all' })
  c = client(s.api)
})
after(() => s.stop())

const ORDER = 'mw__sales_order'
test('an order confirmed because it was small cannot be made big afterwards, nor changed once delivered', async () => {
  const made = await like('fmcg.fo1', ORDER, 'mw__status', { mw__title: 'QA order', mw__value: 40000, mw__discount_pct: 2, mw__order_date: day(0), mw__delivered_on: null, mw__notes: null })
  ok(made, 'create')
  const { id } = made.json.record
  ok(await patch('fmcg.fo1', ORDER, id, { mw__value: 41000 }), 'a draft can change')
  ok(await step('fmcg.fo1', ORDER, id, 'confirm'), 'confirm')
  refused(await patch('fmcg.fo1', ORDER, id, { mw__value: 900000 }), 'SETTLED', 'raising the value past the approval limit')
  refused(await patch('fmcg.fo1', ORDER, id, { mw__discount_pct: 19 }), 'SETTLED', 'raising the discount past the approval limit')
  ok(await patch('fmcg.fo1', ORDER, id, { mw__notes: 'Leave at the back door' }), 'a note can still be added')
  refused(await del('fmcg.fo1', ORDER, id), 'RECORD_SETTLED', 'deleting a confirmed order')
  ok(await step('fmcg.fo1', ORDER, id, 'dispatch'), 'dispatch')
  refused(await step('fmcg.fo1', ORDER, id, 'deliver', { mw__delivered_on: '2020-01-01' }), 'before the order date', 'delivering before it was ordered')
  refused(await step('fmcg.fo1', ORDER, id, 'deliver', { mw__delivered_on: day(3) }), 'not happened yet', 'delivering in the future')
  ok(await step('fmcg.fo1', ORDER, id, 'deliver', { mw__delivered_on: day(0) }), 'deliver')
  refused(await patch('fmcg.fo1', ORDER, id, { mw__notes: 'something else' }), 'SETTLED', 'changing a delivered order')
  const seen = (await c.get(`/data/${ORDER}/${id}`, { token: await as('fmcg.fo1') })).json
  assert.equal(seen.settled, 'delivered')
  assert.equal(seen.can_remove, false)
  assert.ok(seen.locked_fields.includes('mw__value'))
  ok(await patch('fmcg.admin', ORDER, id, { mw__value: 42000 }), 'the org admin can correct a mistake')
})

test('what was approved stays as it was approved; sending it back to draft opens it again', async () => {
  const o = 'mw__sample_request'
  const made = await like('pha.fo1', o, 'mw__status', { mw__title: 'QA samples', mw__value: 4000, mw__quantity: 10, mw__needed_by: day(2), mw__received_on: null })
  ok(made, 'create')
  const { id } = made.json.record
  ok(await step('pha.fo1', o, id, 'submit', { mw__justification: 'New launch' }), 'submit')
  const work = (await c.get('/work?scope=me', { token: await as('pha.fo1') })).json
  assert.ok(!work.items.some((w) => w.id === id && w.overdue))
  const w = (await c.get(`/data/${o}/${id}/workflow`, { token: await as('pha.am1') })).json
  ok(await c.post(`/approvals/${w.pending.id}/decide`, { decision: 'approve' }, { token: await as('pha.am1') }), 'approve')
  refused(await patch('pha.fo1', o, id, { mw__quantity: 400 }), 'SETTLED', 'asking for 40 times what was approved')
  refused(await patch('pha.am1', o, id, { mw__quantity: 400 }), 'SETTLED', 'the manager changing what they approved')

  const again = await like('pha.fo1', o, 'mw__status', { mw__title: 'QA samples 2', mw__value: 4000, mw__quantity: 10, mw__needed_by: day(2), mw__received_on: null })
  const id2 = again.json.record.id
  ok(await step('pha.fo1', o, id2, 'submit', { mw__justification: 'New launch' }), 'submit')
  const w2 = (await c.get(`/data/${o}/${id2}/workflow`, { token: await as('pha.am1') })).json
  ok(await c.post(`/approvals/${w2.pending.id}/decide`, { decision: 'reject', comment: 'Too many' }, { token: await as('pha.am1') }), 'reject')
  ok(await step('pha.fo1', o, id2, 'revise'), 'revise')
  ok(await patch('pha.fo1', o, id2, { mw__quantity: 5 }), 'a request sent back can be changed')
})

test('a rider cannot change the cash to collect, before or after the delivery', async () => {
  const o = 'mw__delivery'
  const mine = await list('dlv.fo1', o)
  const out = mine.find((r) => r.data.mw__status === 'Out for delivery') ?? mine.find((r) => r.data.mw__status === 'Created')
  refused(await patch('dlv.fo1', o, out.id, { mw__cod: 1 }), 'MANAGERS_ONLY', 'changing the cash before delivery')
  const done = mine.find((r) => r.data.mw__status === 'Delivered' && r.data.mw__cod > 0)
  refused(await patch('dlv.fo1', o, done.id, { mw__cod: 0 }), 'SETTLED', 'changing the cash after delivery')
  refused(await patch('dlv.hm1', o, done.id, { mw__cod: 0 }), 'SETTLED', 'the manager changing the cash after delivery')
})

test('field officers do not set the money a manager sets', async () => {
  const shop = (await list('fmcg.fo1', 'mw__outlet'))[0]
  refused(await patch('fmcg.fo1', 'mw__outlet', shop.id, { mw__credit_limit: 99999999 }), 'MANAGERS_ONLY', 'raising a credit limit')
  ok(await patch('fmcg.fo1', 'mw__outlet', shop.id, { mw__owner: 'New Owner' }), 'the rest of the shop stays theirs to keep up to date')
  const boss = (await c.get('/org/people', { token: await as('fmcg.admin') })).status
  assert.equal(boss, 200)
  const b = (await list('mfi.fo1', 'mw__borrower'))[0]
  refused(await patch('mfi.fo1', 'mw__borrower', b.id, { mw__outstanding: 0, mw__overdue: 0, mw__dpd: 0 }), 'MANAGERS_ONLY', 'writing off their own borrower')
  ok(await patch('mfi.bm1', 'mw__borrower', b.id, { mw__outstanding: b.data.mw__outstanding - 1 }), 'the branch manager can')
})

test('field officers do not remove the shops, doctors, posts and hubs that others use', async () => {
  for (const [u, o] of [['fmcg.fo1', 'mw__outlet'], ['pha.fo1', 'mw__hcp'], ['sec.fo1', 'mw__guard_post'], ['dlv.fo1', 'mw__hub'], ['ins.fo1', 'mw__site'], ['svc.fo1', 'mw__asset']]) {
    const r = (await list(u, o))[0]
    if (!r) continue
    refused(await del(u, o, r.id), 'FORBIDDEN', `${u} deleting a ${o}`)
    assert.equal((await c.get(`/data/${o}/${r.id}`, { token: await as(u) })).json.can_remove, false)
  }
})

test('things that have happened are not dated in the future, and dates follow each other', async () => {
  refused(await like('mfi.fo1', 'mw__collection_visit', null, { mw__visit_date: day(4), mw__ptp_date: null, mw__outcome: 'Not met' }), 'not happened yet', 'a visit next week')
  refused(await like('sec.fo1', 'mw__incident', 'mw__status', { mw__occurred_at: new Date(Date.now() + 3 * 86_400_000).toISOString() }), 'not happened yet', 'an incident next week')
  refused(await like('ins.fo1', 'mw__inspection', 'mw__stage', { mw__critical_fail: false, mw__result: 'Fail', mw__inspection_date: day(0), mw__corrective_due: day(-9) }), 'before the inspection', 'a fix due before the inspection')
  const doctor = (await list('pha.fo1', 'mw__hcp'))[0]
  refused(await patch('pha.fo1', 'mw__hcp', doctor.id, { mw__last_call: day(9) }), 'not happened yet', 'a last call next week')
  ok(await patch('pha.fo1', 'mw__hcp', doctor.id, { mw__last_call: day(0) }), 'a call today')
})

test('a branch sees the customers filed above it that it serves, and cannot change them', async () => {
  const hub = await list('dlv.hm1', 'mw__customer')
  assert.ok(hub.length > 0, 'the hub manager sees no merchant at all')
  const all = await list('dlv.admin', 'mw__customer')
  assert.ok(hub.length < all.length, 'merchants of another city stay with that city')
  const id = hub[0].id
  const page = await c.get(`/customers/mw__customer/${id}`, { token: await as('dlv.hm1') })
  ok(page, 'open the merchant')
  assert.equal(page.json.can_edit, false)
  refused(await patch('dlv.hm1', 'mw__customer', id, { mw__contact_person: 'Me' }), 'above yours', 'changing the city’s merchant')
  refused(await del('dlv.hm1', 'mw__customer', id), 'above yours', 'deleting the city’s merchant')
  refused(await step('dlv.hm1', 'mw__customer', id, 'hold', {}, 'x'), 'above yours', 'putting the city’s merchant on hold')
  assert.ok((await c.get(`/data/mw__customer/${id}/workflow`, { token: await as('dlv.hm1') })).json.transitions.every((t) => !t.available))
  ok(await patch('dlv.city1', 'mw__customer', id, { mw__contact_person: 'City Contact' }), 'the city manager can')
  assert.ok((await list('ins.bm1', 'mw__customer')).length > 0, 'the office sees no client at all')
  // The list, its counts and the page agree.
  const l = (await c.get('/customers/mw__customer', { token: await as('dlv.hm1') })).json
  assert.equal(l.total ?? l.matched, hub.length)
})

test('a linked record the person cannot open is named, not linked', async () => {
  const d = (await list('dlv.fo1', 'mw__delivery')).find((r) => r.data.mw__account)
  const r = (await c.get(`/data/mw__delivery/${d.id}`, { token: await as('dlv.fo1') })).json
  for (const f of ['mw__account', 'mw__hub']) {
    const open = (await c.get(`/data/${f === 'mw__hub' ? 'mw__hub' : 'mw__customer'}/${d.data[f]}`, { token: await as('dlv.fo1') })).status === 200
    assert.equal(r.closed_links.includes(d.data[f]), !open, f)
    assert.ok(r.names[d.data[f]], `${f} has a name`)
  }
})

test('a rep in one division does not see the other divisions’ doctors', async () => {
  const people = (await c.get('/org', { token: await as('pha.admin') })).json
  const name = new Map(people.verticals.map((v) => [v.id, v.name]))
  const seen = new Set((await list('pha.fo1', 'mw__hcp')).map((r) => name.get(r.vertical_id) ?? 'shared'))
  assert.ok(!seen.has('Diabetes'), [...seen].join())
  assert.ok(seen.has('Cardiac') && seen.size <= 2, [...seen].join())
  // Someone in no division works for all of them.
  assert.ok((await list('fmcg.fo1', 'mw__outlet')).length > 0)
})

test('work waiting for a manager’s approval is not late on the person who sent it', async () => {
  for (const u of ['fmcg.fo1', 'fmcg.fo2', 'fmcg.fo3', 'pha.fo1', 'svc.fo1', 'sec.fo1', 'ins.fo1', 'dlv.fo1']) {
    const r = await c.get('/work?scope=me', { token: await as(u) })
    ok(r, `${u} work`)
    const late = r.json.items.filter((w) => w.overdue && /Pending approval|Parts approval|Closure review|Under review|Fix verification|Return requested/.test(w.state?.value ?? ''))
    assert.deepEqual(late.map((w) => w.title), [], u)
  }
})

// Every approval that has two steps when the amount or severity is high.
for (const [what, officer, manager, admin, object, state, submit, over] of [
  ['a large waiver', 'mfi.fo1', 'mfi.bm1', 'mfi.admin', 'mw__waiver_request', 'mw__status', 'submit', { mw__title: 'QA waiver', mw__amount: 20000, mw__reason: 'QA' }],
  ['a large order', 'fmcg.fo1', null, 'fmcg.admin', 'mw__sales_order', 'mw__status', 'submit', { mw__title: 'QA large order', mw__value: 300000, mw__order_date: day(0), mw__delivered_on: null }],
  ['a costly sample request', 'pha.fo1', 'pha.am1', 'pha.admin', 'mw__sample_request', 'mw__status', 'submit', { mw__title: 'QA samples', mw__value: 9000, mw__justification: 'QA', mw__received_on: null }],
]) {
  test(`${what} is approved by two different people`, async () => {
    const send = async () => {
      const made = await like(officer, object, state, over)
      ok(made, 'create')
      const r = await step(officer, object, made.json.record.id, submit)
      ok(r, 'submit')
      return { id: r.json.workflow.pending.id, steps: r.json.workflow.pending.steps.length }
    }
    const post = async (u, path, body) => c.post(path, body, { token: await as(u) })
    const mine = async (u) => (await c.get('/approvals', { token: await as(u) })).json.approvals
    const a = await send()
    assert.equal(a.steps, 2)
    const first = await post(admin, `/approvals/${a.id}/decide`, { decision: 'approve' })
    ok(first, 'the admin takes the first step')
    refused(await post(admin, `/approvals/${a.id}/decide`, { decision: 'approve' }), 'another person', 'the same admin taking the second step')
    // The only admin of the account: the request is not lost, and is handed to somebody who has not approved it.
    const kept = (await mine(admin)).find((x) => x.id === a.id)
    assert.ok(kept?.needs_handing && !kept.can_decide, 'it stays on the admin’s list, to be handed on')
    const people = (await c.get(`/approvals/people?approval=${a.id}`, { token: await as(admin) })).json.people
    assert.ok(people.length > 0)
    const boss = manager ?? 'fmcg.zonal'
    const him = (await login(c, boss)).user.id
    assert.ok(people.some((p) => p.id === him), 'the manager can be handed it')
    ok(await post(admin, `/approvals/${a.id}/reassign`, { user_id: him }), 'hand on')
    assert.ok(!(await mine(admin)).some((x) => x.id === a.id), 'handed on, it leaves the admin’s list')
    const done = await post(boss, `/approvals/${a.id}/decide`, { decision: 'approve' })
    ok(done, 'the second person')
    assert.equal((done.json.approval ?? done.json).status, 'approved')
    // The usual way round: manager, then admin. The manager who took the first step cannot be handed the second.
    const b = await send()
    ok(await post(boss, `/approvals/${b.id}/decide`, { decision: 'approve' }), 'manager first')
    refused(await post(admin, `/approvals/${b.id}/reassign`, { user_id: him }), 'REASSIGN_TO_APPROVER', 'handing it back to the first approver')
    ok(await post(admin, `/approvals/${b.id}/decide`, { decision: 'approve' }), 'admin second')
  })
}

test('standing in for the first approver does not give a second step', async () => {
  const made = await like('mfi.fo1', 'mw__waiver_request', 'mw__status', { mw__title: 'QA stand-in', mw__amount: 20000, mw__reason: 'QA' })
  ok(made, 'create')
  const id = (await step('mfi.fo1', 'mw__waiver_request', made.json.record.id, 'submit')).json.workflow.pending.id
  const bm = (await login(c, 'mfi.bm1')).user.id
  ok(await c.post('/approvals/away', { to_user: bm, starts_on: day(0), ends_on: day(1) }, { token: await as('mfi.admin') }), 'the admin is away')
  ok(await c.post(`/approvals/${id}/decide`, { decision: 'approve' }, { token: await as('mfi.admin') }), 'admin, step one')
  refused(await c.post(`/approvals/${id}/decide`, { decision: 'approve' }, { token: await as('mfi.bm1') }), 'FORBIDDEN', 'the stand-in deciding step two for the same admin')
})

test('a claim is not approved by one person as both manager and finance', async () => {
  const all = (await c.get('/people/claims?scope=team', { token: await as('mfi.admin') })).json.claims
  const claim = all.find((x) => x.waiting_for === 'manager' && x.can_decide)
  assert.ok(claim, 'a claim waits for a manager')
  const decide = async (u) => c.post('/people/claims/decide', { ids: [claim.id], decision: 'approve' }, { token: await as(u) })
  assert.equal((await decide('mfi.admin')).json.sent_to_finance, 1)
  refused(await decide('mfi.admin'), 'approved this claim as the manager', 'the same admin approving for finance')
  ok(await decide('mfi.hr'), 'finance approves')
})

// ---------- Closing a service job: the customer signs, and reads out the code sent to their mobile ----------

const WORK = 'mw__work_order'
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
/** A server of its own (its SMS setting differs) with one resolved job per call of `resolved`. */
async function jobServer(env) {
  const srv = await startServer({ seed: 'all', env, clock: true })
  const x = client(srv.api)
  const tokens = {}
  const tk = async (u) => (tokens[u] ??= (await login(x, u)).token)
  const act = async (u, id, name, body = {}) => x.post(`/data/${WORK}/${id}/transitions/${name}`, body, { token: await tk(u) })
  const send = async (u, id) => x.post(`/data/${WORK}/${id}/transitions/close/code`, {}, { token: await tk(u) })
  const sign = async (u, kind = 'signature') => {
    const r = await fetch(`${srv.api}/files?kind=${kind}`, { method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${await tk(u)}` }, body: PNG })
    return (await r.json()).file.file_id
  }
  const codeFor = (id) => [...srv.log().matchAll(new RegExp(`for ${id}: (\\d{6})`, 'g'))].at(-1)?.[1]
  const started = (await x.get(`/data/${WORK}?limit=500`, { token: await tk('svc.fo1') })).json.records.filter((r) => ['Assigned', 'In progress'].includes(r.data.mw__status))
  const resolved = async () => {
    const r = started.shift()
    assert.ok(r, 'svc.fo1 has open jobs')
    if (r.data.mw__status === 'Assigned') ok(await act('svc.fo1', r.id, 'start'), 'start')
    ok(await act('svc.fo1', r.id, 'resolve', { values: { mw__resolution: 'QA' } }), 'resolve')
    const asset = (await x.get(`/data/mw__asset/${r.data.mw__asset}`, { token: await tk('svc.admin') })).json.record
    return { id: r.id, customer: asset.data.mw__account, asset: asset.id }
  }
  const signed = async (u = 'svc.fo1') => ({ mw__signed_by: 'Site manager', mw__customer_signature: await sign(u) })
  const closeStep = async (u, id) => (await x.get(`/data/${WORK}/${id}/workflow`, { token: await tk(u) })).json.transitions.find((t) => t.api_name === 'close')
  return { srv, x, tk, act, send, sign, signed, codeFor, resolved, closeStep }
}

test('a job closes only with the customer’s signature and the code sent to the customer', async () => {
  const j = await jobServer({ SMS_PROVIDER: 'log' })
  try {
    const { id } = await j.resolved()
    const fo = 'svc.fo1'
    refused(await j.act(fo, id, 'close'), 'VALIDATION_FAILED', 'closing with nothing')
    refused(await j.act(fo, id, 'close', { values: { mw__signed_by: 'X' } }), 'signature', 'closing without a signature')
    refused(await j.act(fo, id, 'close', { values: { mw__signed_by: 'X', mw__customer_signature: await j.sign(fo, 'photo') } }), '', 'a photo as the signature')
    const values = await j.signed()
    refused(await j.act(fo, id, 'close', { values }), 'CODE_REQUIRED', 'closing without a code')
    refused(await j.act(fo, id, 'close', { values, code: '123456' }), 'CODE_USED', 'a made-up code when none was sent')
    refused(await j.act(fo, id, 'close', { values, without_code: true, comment: 'busy' }), 'CODE_WAIVE_FORBIDDEN', 'the engineer going on without a code')
    const sent = await j.send(fo, id)
    ok(sent, 'send')
    const code = j.codeFor(id)
    assert.match(code, /^\d{6}$/)
    assert.ok(!sent.text.includes(code), 'the engineer’s phone is never told the code')
    assert.match(sent.json.phone, /•/, 'and sees the number masked')
    refused(await j.send(fo, id), 'TOO_SOON', 'a second code at once')
    const wrong = String((Number(code) + 1) % 1_000_000).padStart(6, '0')
    refused(await j.act(fo, id, 'close', { values, code: wrong }), '4 tries left', 'a wrong code')
    // A step that fails for another reason does not spend the code.
    refused(await j.act(fo, id, 'close', { values, code, expected_version: 1 }), 'STALE_RECORD', 'an old version')
    const done = await j.act(fo, id, 'close', { values, code })
    ok(done, 'close')
    assert.equal(done.json.record.data.mw__status, 'Closed')
    const hist = (await j.x.get(`/data/${WORK}/${id}/history`, { token: await j.tk(fo) })).text
    assert.match(hist, /code_phone/)
    assert.ok(!hist.includes(code), 'the code is not in the history')

    // Another job: neither that code nor that signature counts again.
    const two = await j.resolved()
    ok(await j.send(fo, two.id), 'send for the second job')
    const code2 = j.codeFor(two.id)
    if (code2 !== code) refused(await j.act(fo, two.id, 'close', { values: await j.signed(), code }), 'BAD_CODE', 'the first job’s code')
    refused(await j.act(fo, two.id, 'close', { values, code: code2 }), 'SIGNATURE_REUSED', 'the first job’s signature')
    // Five wrong tries end it, even for the right code; ten minutes end it too.
    for (let i = 0; i < 6; i++) await j.act(fo, two.id, 'close', { values: await j.signed(), code: wrong === code2 ? code : wrong })
    refused(await j.act(fo, two.id, 'close', { values: await j.signed(), code: code2 }), 'TOO_MANY_ATTEMPTS', 'the right code after five wrong ones')
    const t0 = Date.now()
    await j.srv.setNow(new Date(t0 + 60_000).toISOString())
    ok(await j.send(fo, two.id), 'a new code a minute later')
    const code3 = j.codeFor(two.id)
    if (code3 !== code2) refused(await j.act(fo, two.id, 'close', { values: await j.signed(), code: code2 }), 'BAD_CODE', 'the replaced code')
    await j.srv.setNow(new Date(t0 + 12 * 60_000).toISOString())
    refused(await j.act(fo, two.id, 'close', { values: await j.signed(), code: code3 }), 'CODE_EXPIRED', 'after ten minutes')
    // Sends are limited per job.
    let last
    for (let i = 0; i < 5; i++) {
      await j.srv.setNow(new Date(t0 + (30 + i) * 60_000).toISOString())
      last = await j.send(fo, two.id)
      if (i < 4) ok(last, `code ${i + 1} in 15 minutes`)
    }
    refused(last, 'TOO_MANY_CODES', 'a fifth code within 15 minutes')
    refused(await j.send('svc.fo5', two.id), '', 'an engineer of another centre sending a code')
    refused(await j.x.post(`/data/${WORK}/${two.id}/transitions/close/code`, {}, { token: await as('fmcg.admin') }), '', 'another organisation')
  } finally {
    await j.srv.stop()
  }
})

test('the code cannot go to the engineer, and a manager can close without one only with a reason', async () => {
  const j = await jobServer({ SMS_PROVIDER: 'log' })
  try {
    const job = await j.resolved()
    const admin = 'svc.admin'
    const phone = async (u, mw__phone) => j.x.patch(`/data/mw__customer/${job.customer}`, { mw__phone }, { token: await j.tk(u) })
    const team = (await j.x.get('/data/mw__officer?limit=100', { token: await j.tk(admin) })).json.records
    const staff = team.find((m) => m.data.mw__phone).data.mw__phone
    ok(await phone(admin, staff), 'a staff number on the customer')
    refused(await j.send('svc.fo1', job.id), 'one of your own people', 'a code to a staff number')
    assert.equal((await j.closeStep('svc.fo1', job.id)).available, false)
    const mine = await phone('svc.fo1', '9845012345')
    if (mine.status === 200) refused(await j.send('svc.fo1', job.id), 'yourself', 'a code to a number the engineer typed in')
    ok(await phone(admin, null), 'no number')
    const step = await j.closeStep('svc.fo1', job.id)
    assert.equal(step.available, false)
    assert.match(step.reason, /no mobile number.*manager/)
    const seen = await j.closeStep('svc.bm1', job.id)
    assert.ok(seen.available && seen.code_check.can_waive && seen.code_check.problem, JSON.stringify(seen))
    const values = await j.signed('svc.bm1')
    refused(await j.act('svc.bm1', job.id, 'close', { values, without_code: true }), 'COMMENT_REQUIRED', 'no reason')
    refused(await j.act('svc.bm1', job.id, 'close', { without_code: true, comment: 'Customer has no mobile' }), 'VALIDATION_FAILED', 'no signature')
    ok(await j.act('svc.bm1', job.id, 'close', { values, without_code: true, comment: 'Customer has no mobile' }), 'the manager closes it')
    assert.match((await j.x.get(`/data/${WORK}/${job.id}/history`, { token: await j.tk(admin) })).text, /without_code/)
  } finally {
    await j.srv.stop()
  }
})

test('with no SMS on the server nothing is faked: the engineer is told, and a manager closes', async () => {
  const mine = (await list('svc.bm1', WORK)).find((r) => r.data.mw__status === 'Resolved')
  assert.ok(mine, 'a resolved job')
  const view = async (u) => (await c.get(`/data/${WORK}/${mine.id}/workflow`, { token: await as(u) })).json.transitions.find((t) => t.api_name === 'close')
  assert.match((await view('svc.bm1')).code_check.problem, /SMS is not set up/)
  refused(await c.post(`/data/${WORK}/${mine.id}/transitions/close/code`, {}, { token: await as('svc.bm1') }), 'CODE_NOT_POSSIBLE', 'sending')
})
