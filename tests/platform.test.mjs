// Platform core tests: WEL, metadata registry (plan/apply/rollback), generated data API. In-memory SQLite.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
const { compileWel, evaluateWel, welIsTrue } = await import('../shared/wel.ts')
const reg = await import('../server/platform/registry.ts')
const data = await import('../server/platform/data.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { platformDb, actorStore } = await import('../server/platform/db.ts')

const ev = (src, record, prior) => {
  const c = compileWel(src)
  assert.ok(c.ok, `${src}: ${c.ok ? '' : c.error.message}`)
  return evaluateWel(c, { record, prior, today: '2026-12-22' })
}

/** Stage components, plan, acknowledge every warning, apply. Returns the applied plan. */
function publish(title, defs, { deletions = [], ack = true } = {}) {
  const id = reg.openChangeset(title, 'api')
  for (const d of defs) reg.stageComponent(id, d)
  for (const [type, key] of deletions) reg.stageDeletion(id, type, key)
  const plan = reg.computePlan(id)
  if (plan.status === 'invalid') return { id, plan }
  reg.applyChangeset(id, plan.plan_hash, ack ? plan.warnings.map((w) => w.id) : [])
  return { id, plan }
}
const expectCode = (fn, code) => assert.throws(fn, (e) => e.code === code || assert.fail(`expected ${code}, got ${e.code}: ${e.message}`))

test('WEL evaluates comparisons, functions and blanks safely', () => {
  assert.equal(ev("status = 'Overdue' AND dpd > 7", { status: 'overdue', dpd: 12 }), true)
  assert.equal(ev('ISBLANK(ptp)', { ptp: '' }), true)
  assert.equal(ev('amount * 2 + 1', { amount: 10 }), 21)
  assert.equal(ev('amount / 0', { amount: 10 }), null)
  assert.equal(ev("DAYS_BETWEEN('2026-12-20', d)", { d: '2026-12-25' }), 5)
  assert.equal(ev('TODAY()', {}), '2026-12-22')
  assert.equal(ev('ISCHANGED(x)', { x: 2 }, { x: 1 }), true)
  assert.equal(ev('PRIORVALUE(x)', { x: 2 }, { x: 1 }), 1)
  assert.equal(ev('DISTANCE(home, LATLNG(12.93, 77.583))', { home: { lat: 12.93, lng: 77.593 } }) > 1000, true)
  assert.equal(ev('NOT(flag) || flag', { flag: null }), true)
  assert.equal(ev('missing > 3', {}), false)
  assert.equal(welIsTrue('1 +', {}), false)
})

test('WEL rejects bad expressions with positioned, coded errors', () => {
  const c1 = compileWel("status = 'x", new Set(['status']))
  assert.equal(c1.ok, false)
  assert.equal(c1.error.code, 'WEL_SYNTAX')
  assert.equal(compileWel('nope > 1', new Set(['status'])).error.code, 'WEL_UNKNOWN_FIELD')
  assert.equal(compileWel('FETCH(1)').error.code, 'WEL_UNKNOWN_FUNCTION')
  assert.equal(compileWel('IF(1, 2)').error.code, 'WEL_ARITY')
  assert.equal(compileWel('ISCHANGED(1)').error.code, 'WEL_SYNTAX')
  assert.equal(compileWel(Array(200).fill('1').join('+')).error.code, 'WEL_TOO_COMPLEX')
})

test('A template installs through plan/apply and its sample data passes its own rules', () => {
  const t = TEMPLATES.find((x) => x.id === 'bfsi-field-collection')
  const { plan } = publish('Install BFSI', t.components)
  assert.equal(plan.status, 'valid', JSON.stringify(plan.errors))
  assert.ok(plan.diff.every((d) => d.op === 'create'))
  // Parents before children in the apply order.
  assert.equal(plan.diff[0].type, 'object')
  const { snap } = reg.latestSnapshot()
  assert.equal(snap.seq, 1)
  assert.equal(Object.keys(snap.objects).length, 6)
  assert.equal(snap.workflows.mw__waiver_request.api_name, 'mw__waiver_approval')
  const ids = new Map()
  for (const g of t.sample)
    for (const { $id, ...rest } of g.records) {
      const rec = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v && typeof v === 'object' && '$ref' in v ? ids.get(v.$ref) : v]))
      ids.set($id, data.createRecord(g.object, rec).id)
    }
  assert.equal(data.listRecords('mw__borrower', {}).total, 20)
  assert.match(ids.get('b1'), /^BRW-[0-9A-Z]{26}$/)
})

test('Validation rules, requiredness, picklists and lookups are enforced by the generated API', () => {
  const b = data.listRecords('mw__borrower', { where: 'mw__name:Geetha R.' }).records[0]
  assert.ok(b)
  expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: b.id, mw__visit_date: '2026-12-22', mw__outcome: 'Promise to pay' }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: b.id, mw__visit_date: '2026-12-22', mw__outcome: 'Maybe' }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: 'BRW-01JZZZZZZZZZZZZZZZZZZZZZZZ', mw__visit_date: '2026-12-22', mw__outcome: 'Not met' }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord('mw__collection_visit', { bogus: 1 }), 'VALIDATION_FAILED')
  // The form makes the dispute reason required only when it is visible.
  expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: b.id, mw__visit_date: '2026-12-22', mw__outcome: 'Dispute' }, 'mw__default'), 'VALIDATION_FAILED')
  const ok = data.createRecord('mw__collection_visit', { mw__title: 'PTP', mw__borrower: b.id, mw__visit_date: '2026-12-22', mw__outcome: 'Promise to pay', mw__ptp_date: '2026-12-26' }, 'mw__default')
  assert.equal(ok.data.mw__outcome, 'Promise to pay')
  // Duplicate unique phone.
  expectCode(() => data.createRecord('mw__borrower', { mw__name: 'Dup', mw__phone: b.data.mw__phone, mw__home: { lat: 12.9, lng: 77.5 }, mw__status: 'Regular' }), 'VALIDATION_FAILED')
})

test('Record updates use optimistic concurrency and keep field history', () => {
  const b = data.listRecords('mw__borrower', { where: 'mw__name:Saraswathi N.' }).records[0]
  const v1 = data.updateRecord('mw__borrower', b.id, { mw__locality: 'Jayanagar 9th Block East' }, b.system_version)
  assert.equal(v1.system_version, b.system_version + 1)
  expectCode(() => data.updateRecord('mw__borrower', b.id, { mw__locality: 'stale' }, b.system_version), 'STALE_RECORD')
  const h = data.recordHistory('mw__borrower', b.id)
  assert.deepEqual(h[0].changes.mw__locality, ['Jayanagar 9th Block', 'Jayanagar 9th Block East'])
  data.deleteRecord('mw__borrower', b.id)
  assert.equal(data.listRecords('mw__borrower', {}).total, 19)
  data.restoreRecord('mw__borrower', b.id)
  assert.equal(data.listRecords('mw__borrower', {}).total, 20)
})

test('Plans block unsafe changes and require acknowledgement of warnings', () => {
  const comps = reg.loadComponents()
  const locality = comps.get('field:mw__borrower.mw__locality').def
  // Deleting a field a list view still shows is a referential error.
  const del = publish('Delete locality', [], { deletions: [['field', 'mw__borrower.mw__locality']] })
  assert.equal(del.plan.status, 'invalid')
  assert.ok(del.plan.errors.some((e) => e.code === 'REFERENCED_COMPONENT'))
  // Narrowing a datatype with data is blocked.
  const narrow = publish('Locality to number', [{ ...locality, datatype: 'number' }])
  assert.ok(narrow.plan.errors.some((e) => e.code === 'DATATYPE_CHANGE_BLOCKED'))
  // Making a half-empty field required needs a default; with one it backfills after acknowledgement.
  const kyc = comps.get('field:mw__borrower.mw__dpd').def
  const visits = comps.get('field:mw__collection_visit.mw__notes').def
  const noDefault = publish('Notes required', [{ ...visits, required: true }])
  assert.ok(noDefault.plan.errors.some((e) => e.code === 'REQUIRED_NEEDS_DEFAULT'))
  const id = reg.openChangeset('Notes required with default', 'api')
  reg.stageComponent(id, { ...visits, required: true, default: 'No notes' })
  const plan = reg.computePlan(id)
  assert.equal(plan.status, 'valid_with_warnings')
  expectCode(() => reg.applyChangeset(id, plan.plan_hash, []), 'WARNINGS_NOT_ACKNOWLEDGED')
  expectCode(() => reg.applyChangeset(id, 'sha256:wrong', plan.warnings.map((w) => w.id)), 'PLAN_DRIFT')
  reg.applyChangeset(id, plan.plan_hash, plan.warnings.map((w) => w.id))
  const filled = data.listRecords('mw__collection_visit', { where: 'mw__notes:No notes' })
  assert.ok(filled.total >= 2)
  assert.ok(kyc)
})

test('Concurrent edits are detected as stale', () => {
  const name = reg.loadComponents().get('field:mw__jlg_group.mw__meeting_time').def
  const a = reg.openChangeset('A', 'api')
  const b = reg.openChangeset('B', 'api')
  reg.stageComponent(a, { ...name, label: 'Meeting time (A)' })
  reg.stageComponent(b, { ...name, label: 'Meeting time (B)' })
  const pa = reg.computePlan(a)
  reg.applyChangeset(a, pa.plan_hash, [])
  const pb = reg.computePlan(b)
  assert.ok(pb.errors.some((e) => e.code === 'STALE_BASE'))
})

test('Rollback restores the previous state, deleted names stay reserved, and history is immutable', () => {
  const obj = { type: 'object', api_name: 'c__asset', label: 'Asset', plural_label: 'Assets', key_prefix: 'AST', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } }
  const nameF = { type: 'field', object: 'c__asset', api_name: 'c__name', label: 'Name', datatype: 'text' }
  const serial = { type: 'field', object: 'c__asset', api_name: 'c__serial', label: 'Serial', datatype: 'text', unique: true }
  publish('Create asset', [obj, nameF, serial])
  const r = data.createRecord('c__asset', { c__name: 'Pump 1', c__serial: 'SN-1' })
  const del = publish('Delete serial', [], { deletions: [['field', 'c__asset.c__serial']] })
  assert.ok(del.plan.warnings.some((w) => w.code === 'FIELD_HAS_DATA'))
  assert.equal(reg.latestSnapshot().snap.fields.c__asset.length, 1)
  // The data is still stored, just hidden.
  assert.equal(data.getRecord('c__asset', r.id).record.data.c__serial, 'SN-1')
  // The name cannot be reused...
  const again = publish('Recreate serial', [serial])
  assert.ok(again.plan.errors.some((e) => e.code === 'API_NAME_RESERVED'))
  // ...but rolling the deletion back restores the field and its data.
  const rb = reg.createRollback(del.id)
  const plan = reg.computePlan(rb)
  assert.equal(plan.status, 'valid', JSON.stringify(plan.errors))
  reg.applyChangeset(rb, plan.plan_hash, [])
  assert.equal(reg.latestSnapshot().snap.fields.c__asset.length, 2)
  expectCode(() => reg.createRollback(del.id), 'ALREADY_ROLLED_BACK')
  assert.throws(() => platformDb().exec('UPDATE md_version SET definition = definition'), /immutable/)
  assert.throws(() => platformDb().exec('DELETE FROM md_audit'), /append-only/)
})

test('Deleting an object cascades to its components; mw__ is reserved for templates in the Studio', () => {
  const del = publish('Delete asset', [], { deletions: [['object', 'c__asset']] })
  assert.ok(del.plan.diff.some((d) => d.cascade && d.key === 'c__asset.c__name'))
  assert.ok(del.plan.warnings.some((w) => w.code === 'OBJECT_HAS_RECORDS'))
  assert.equal(reg.latestSnapshot().snap.objects.c__asset, undefined)
  const id = reg.openChangeset('Studio wm', 'studio')
  reg.stageComponent(id, { type: 'object', api_name: 'mw__x', label: 'X', plural_label: 'Xs', key_prefix: 'XXX', name_field: 'mw__n', behaviors: { location_aware: false, trackable_history: true } })
  assert.ok(reg.computePlan(id).errors.some((e) => e.code === 'NAMESPACE_RESERVED'))
})

test('Hot fields get a real index that exact-match queries use', () => {
  const idx = reg.indexedFields()
  // One index per field name, keyed by object first: borrowers and field tasks share ix_hot_mw__status.
  assert.ok(idx.includes('ix_hot_mw__status'))
  assert.ok(!idx.some((n) => n.startsWith('ix_hot_mw__borrower__')))
  const plan = platformDb()
    .prepare("EXPLAIN QUERY PLAN SELECT * FROM rec WHERE tenant_id = 'tnt_demo' AND object = 'mw__borrower' AND deleted_at IS NULL AND json_extract(data, '$.mw__status') = 'Overdue'")
    .all()
    .map((r) => r.detail)
    .join(' ')
  assert.match(plan, /ix_hot_mw__status/)
  // A location-aware object without a location field is refused.
  const id = reg.openChangeset('Geo', 'api')
  reg.stageComponent(id, { type: 'object', api_name: 'c__shop', label: 'Shop', plural_label: 'Shops', key_prefix: 'SHP', name_field: 'c__name', behaviors: { location_aware: true, trackable_history: true } })
  reg.stageComponent(id, { type: 'field', object: 'c__shop', api_name: 'c__name', label: 'Name', datatype: 'text' })
  assert.ok(reg.computePlan(id).errors.some((e) => e.code === 'LOCATION_FIELD_REQUIRED'))
  // Near queries filter and sort by distance.
  const near = data.listRecords('mw__borrower', { near: '12.9262,77.596', radius_m: '1500' })
  assert.equal(near.records[0].data.mw__name, 'Lakshmi Devi')
  assert.ok(near.records.every((r) => r.distance_m <= 1500))
})

test('Field officers see and change only records assigned to them', () => {
  const officers = data.listRecords('mw__officer', { limit: '500' }).records
  const me = officers.find((o) => o.data.mw__code === 'FO-01')
  const other = officers.find((o) => o.data.mw__code === 'FO-02')
  const actor = { id: 'usr_test_fo1', name: 'FO one', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: me.id }
  const all = data.listRecords('mw__borrower', { limit: '500' }).records
  const mine = all.filter((b) => b.data.mw__officer === me.id)
  const theirs = all.find((b) => b.data.mw__officer === other.id)
  assert.ok(mine.length > 0 && theirs)
  actorStore.run(actor, () => {
    const seen = data.listRecords('mw__borrower', { limit: '500' })
    assert.equal(seen.total, mine.length)
    // Officers are not scoped (everyone may see who the officers are) but cannot be changed.
    assert.equal(data.listRecords('mw__officer', {}).total, officers.length)
    expectCode(() => data.updateRecord('mw__officer', me.id, { mw__phone: '9000000000' }, null), 'FORBIDDEN')
    // Someone else's borrower is reported as missing, and cannot be linked to.
    expectCode(() => data.getRecord('mw__borrower', theirs.id), 'RECORD_NOT_FOUND')
    expectCode(() => data.updateRecord('mw__borrower', theirs.id, { mw__locality: 'x' }, null), 'RECORD_NOT_FOUND')
    expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: theirs.id, mw__visit_date: '2026-12-22', mw__outcome: 'Not met' }), 'VALIDATION_FAILED')
    // A new record is assigned to the officer automatically, and cannot name someone else.
    const v = data.createRecord('mw__collection_visit', { mw__title: 'Visit', mw__borrower: mine[0].id, mw__visit_date: '2026-12-22', mw__outcome: 'Not met' })
    assert.equal(v.data.mw__officer, me.id)
    assert.equal(v.created_by, 'usr_test_fo1')
    expectCode(() => data.createRecord('mw__collection_visit', { mw__title: 'x', mw__borrower: mine[0].id, mw__visit_date: '2026-12-22', mw__outcome: 'Not met', mw__officer: other.id }), 'FORBIDDEN')
    expectCode(() => data.updateRecord('mw__borrower', mine[0].id, { mw__officer: other.id }, null), 'FORBIDDEN')
    // They may delete what they created, not what someone else created.
    data.deleteRecord('mw__collection_visit', v.id)
    expectCode(() => data.deleteRecord('mw__borrower', mine[0].id), 'FORBIDDEN')
    assert.equal(data.recordHistory('mw__collection_visit', v.id)[0].actor, 'usr_test_fo1')
  })
})

test('Workflows: plan checks the state machine; transitions, multi-step approvals, withdraw and reopen', async () => {
  const wf = await import('../server/platform/workflow.ts')
  const comps = reg.loadComponents()
  const def = comps.get('workflow:mw__waiver_request.mw__waiver_approval').def

  // Plan-time checks: unknown states, values missing from the picklist, dead ends, one workflow per object.
  const broken = structuredClone(def)
  broken.transitions = broken.transitions.filter((t) => t.api_name !== 'withdraw')
  broken.transitions[0].to = 'Nowhere'
  broken.states.push({ value: 'Parked', label: 'Parked', category: 'open' })
  broken.transitions.push({ api_name: 'park', label: 'Park', from: ['Draft'], to: 'Parked' })
  const bad = publish('Break workflow', [broken])
  assert.equal(bad.plan.status, 'invalid')
  const codes = bad.plan.errors.map((e) => e.code)
  for (const c of ['UNKNOWN_STATE', 'STATE_NOT_IN_PICKLIST', 'STATE_DEAD_END']) assert.ok(codes.includes(c), `${c} in ${codes}`)
  const second = publish('Second workflow', [{ ...def, api_name: 'mw__other' }])
  assert.ok(second.plan.errors.some((e) => e.code === 'ONE_WORKFLOW_PER_OBJECT'))
  const badGuard = publish('Bad guard', [{ ...def, transitions: def.transitions.map((t, i) => (i === 0 ? { ...t, guard: 'mw__nope > 1' } : t)) }])
  assert.ok(badGuard.plan.errors.some((e) => e.code === 'WEL_UNKNOWN_FIELD'))

  const officers = data.listRecords('mw__officer', { limit: '500' }).records
  const o1 = officers.find((o) => o.data.mw__code === 'FO-01')
  const o2 = officers.find((o) => o.data.mw__code === 'FO-02')
  const fo1 = { id: 'usr_wf_fo1', name: 'FO one', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: o1.id }
  const fo2 = { id: 'usr_wf_fo2', name: 'FO two', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: o2.id }
  const bm = { id: 'usr_wf_bm', name: 'Manager', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const admin = { id: 'usr_wf_admin', name: 'Admin', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const as = (a, fn) => actorStore.run(a, fn)
  const borrower = data.listRecords('mw__borrower', { limit: '500' }).records.find((b) => b.data.mw__officer === o1.id)
  const W = 'mw__waiver_request'
  const newWaiver = (amount) => as(fo1, () => data.createRecord(W, { mw__title: `Waiver ${amount}`, mw__borrower: borrower.id, mw__kind: 'Late fee', mw__amount: amount }))

  // Small waiver: one step. New records start in Draft and the state field cannot be set by hand.
  const small = newWaiver(500)
  assert.equal(small.data.mw__status, 'Draft')
  expectCode(() => as(fo1, () => data.createRecord(W, { mw__title: 'x', mw__borrower: borrower.id, mw__kind: 'Late fee', mw__amount: 5, mw__status: 'Approved' })), 'STATE_NEEDS_TRANSITION')
  expectCode(() => as(fo1, () => data.updateRecord(W, small.id, { mw__status: 'Approved' }, null)), 'STATE_NEEDS_TRANSITION')
  const view = as(fo1, () => wf.recordWorkflow(W, small.id))
  assert.deepEqual(view.transitions.map((t) => t.api_name), ['submit'])
  assert.equal(view.transitions[0].approval.steps.length, 1)
  // The reason is required by the transition; other fields cannot ride along with it.
  expectCode(() => as(fo1, () => wf.runTransition(W, small.id, 'submit', {})), 'VALIDATION_FAILED')
  expectCode(() => as(fo1, () => wf.runTransition(W, small.id, 'submit', { values: { mw__amount: 1 } })), 'FIELD_NOT_PART_OF_TRANSITION')
  expectCode(() => as(fo1, () => wf.runTransition(W, small.id, 'reopen', {})), 'TRANSITION_NOT_ALLOWED')
  const sub = as(fo1, () => wf.runTransition(W, small.id, 'submit', { values: { mw__reason: 'Hospital stay' }, comment: 'Please approve' }))
  assert.equal(sub.record.data.mw__status, 'Submitted')
  assert.equal(sub.workflow.pending.steps[0].state, 'current')
  assert.ok(sub.workflow.pending.due_at)
  // Locked while waiting; the submitter cannot decide; another officer cannot see it.
  expectCode(() => as(fo1, () => data.updateRecord(W, small.id, { mw__amount: 600 }, null)), 'RECORD_LOCKED')
  expectCode(() => as(fo1, () => data.deleteRecord(W, small.id)), 'RECORD_LOCKED')
  const apr = sub.workflow.pending.id
  expectCode(() => as(fo1, () => wf.decideApproval(apr, { decision: 'approve' })), 'FORBIDDEN')
  expectCode(() => as(fo2, () => wf.decideApproval(apr, { decision: 'approve' })), 'RECORD_NOT_FOUND')
  assert.equal(as(fo2, () => wf.listApprovals({ box: 'all' })).approvals.length, 0)
  assert.equal(as(bm, () => wf.listApprovals({ box: 'mine' })).approvals.length, 1)
  assert.equal(as(fo1, () => wf.listApprovals({ box: 'submitted' })).approvals.length, 1)
  expectCode(() => as(bm, () => wf.decideApproval(apr, { decision: 'reject' })), 'COMMENT_REQUIRED')
  const done = as(bm, () => wf.decideApproval(apr, { decision: 'approve', comment: 'OK' }))
  assert.equal(done.status, 'approved')
  assert.equal(as(fo1, () => data.getRecord(W, small.id)).record.data.mw__status, 'Approved')
  expectCode(() => as(bm, () => wf.decideApproval(apr, { decision: 'approve' })), 'APPROVAL_CLOSED')

  // Large waiver: the head-office step applies; a branch manager cannot decide it.
  const big = newWaiver(15000)
  const bigSub = as(fo1, () => wf.runTransition(W, big.id, 'submit', { values: { mw__reason: 'Flood' } }))
  assert.equal(bigSub.workflow.pending.steps.length, 2)
  const mid = as(bm, () => wf.decideApproval(bigSub.workflow.pending.id, { decision: 'approve' }))
  assert.equal(mid.status, 'pending')
  assert.equal(mid.step_index, 1)
  assert.equal(as(fo1, () => data.getRecord(W, big.id)).record.data.mw__status, 'Submitted')
  expectCode(() => as(bm, () => wf.decideApproval(mid.id, { decision: 'approve' })), 'FORBIDDEN')
  // Changing the workflow while a request waits is a plan warning; the request keeps its steps.
  const csEdit = reg.openChangeset('One step only', 'api')
  reg.stageComponent(csEdit, { ...def, transitions: def.transitions.map((t) => (t.approval ? { ...t, approval: { ...t.approval, steps: [t.approval.steps[0]] } } : t)) })
  assert.ok(reg.computePlan(csEdit).warnings.some((w) => w.code === 'APPROVALS_IN_FLIGHT'))
  reg.discardChangeset(csEdit)
  const rej = as(admin, () => wf.decideApproval(mid.id, { decision: 'reject', comment: 'Above policy' }))
  assert.equal(rej.status, 'rejected')
  assert.equal(as(fo1, () => data.getRecord(W, big.id)).record.data.mw__status, 'Rejected')
  assert.deepEqual(rej.decisions.map((d) => d.action), ['submitted', 'approved', 'rejected'])

  // Withdraw closes the request; reopen goes back to Draft. History records every move.
  const third = newWaiver(700)
  const s3 = as(fo1, () => wf.runTransition(W, third.id, 'submit', { values: { mw__reason: 'Bank error' } }))
  const w3 = as(fo1, () => wf.runTransition(W, third.id, 'withdraw', { comment: 'Paid after all' }))
  assert.equal(w3.record.data.mw__status, 'Withdrawn')
  assert.equal(w3.workflow.pending, null)
  assert.equal(w3.workflow.approvals.find((a) => a.id === s3.workflow.pending.id).status, 'withdrawn')
  const r3 = as(fo1, () => wf.runTransition(W, third.id, 'reopen', {}))
  assert.equal(r3.record.data.mw__status, 'Draft')
  const h = as(fo1, () => data.recordHistory(W, third.id))
  assert.deepEqual(h.filter((x) => x.action === 'transition').map((x) => x.changes._workflow.transition), ['reopen', 'withdraw', 'submit'])
})

test('Every industry template installs alongside the others, with a valid workflow and sample data', async () => {
  const wf = await import('../server/platform/workflow.ts')
  const others = TEMPLATES.filter((t) => t.id !== 'bfsi-field-collection')
  assert.ok(TEMPLATES.length >= 7)
  // One field pattern per template, and no two templates may claim the same object, record prefix or app,
  // except the field team, which every template ships with the very same definition.
  assert.equal(new Set(TEMPLATES.map((t) => t.pattern)).size, TEMPLATES.length)
  const teamDefs = TEMPLATES.map((t) => JSON.stringify(t.components.filter((c) => c.object === 'mw__officer' || (c.type === 'object' && c.api_name === 'mw__officer'))))
  assert.equal(new Set(teamDefs).size, 1, 'every template ships the same field team')
  // Every template declares the work its field team does, so the field app works for any module.
  for (const t of TEMPLATES) assert.ok(t.components.some((c) => c.type === 'object' && c.work), `${t.id} declares a work item`)
  // Customers too are one definition, wherever a module has them.
  const customerDefs = TEMPLATES.map((t) => t.components.filter((c) => c.object === 'mw__customer' || (c.type === 'object' && c.api_name === 'mw__customer'))).filter((x) => x.length).map((x) => JSON.stringify(x))
  assert.ok(customerDefs.length >= 4, 'field service, security, inspection and delivery have customers')
  assert.equal(new Set(customerDefs).size, 1, 'every template ships the same customers')
  const objs = TEMPLATES.flatMap((t) => t.components.filter((c) => c.type === 'object' && c.api_name !== 'mw__officer' && c.api_name !== 'mw__customer'))
  assert.equal(new Set(objs.map((o) => o.api_name)).size, objs.length)
  assert.equal(new Set(objs.map((o) => o.key_prefix)).size, objs.length)
  for (const t of others) {
    const { plan } = publish(`Install ${t.label}`, t.components)
    assert.notEqual(plan.status, 'invalid', `${t.id}: ${JSON.stringify(plan.errors)}`)
  }
  const { snap } = reg.latestSnapshot()
  const admin = { id: 'usr_tpl_admin', name: 'Admin', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  for (const t of TEMPLATES) {
    const flows = t.components.filter((c) => c.type === 'workflow')
    assert.ok(flows.length >= 1, `${t.id} has a workflow`)
    for (const f of flows) assert.equal(snap.workflows[f.object]?.api_name, f.api_name)
    if (t.id === 'bfsi-field-collection') continue
    const ids = new Map()
    for (const g of t.sample)
      for (const { $id, ...rest } of g.records) {
        if (g.object === 'mw__officer') {
          const existing = data.listRecords('mw__officer', { where: `mw__code:${rest.mw__code}` }).records[0]
          if (existing) {
            ids.set($id, existing.id)
            continue
          }
        }
        const rec = Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v && typeof v === 'object' && '$ref' in v ? ids.get(v.$ref) : v]))
        const created = data.createRecord(g.object, rec)
        ids.set($id, created.id)
        // Samples never sit in a waiting state: there would be no approval request behind them.
        const w = snap.workflows[g.object]
        if (w) assert.ok(!w.transitions.some((x) => x.approval?.pending_state === created.data[w.state_field]), `${t.id} ${$id} is in a waiting state`)
      }
    // Every record with a workflow offers at least one action in its state, or is finished.
    for (const f of flows)
      for (const r of data.listRecords(f.object, { limit: '500' }).records) {
        const view = actorStore.run(admin, () => wf.recordWorkflow(f.object, r.id))
        assert.ok(view.state.known, `${t.id} ${r.id} state ${view.state.value}`)
        assert.ok(view.transitions.length > 0 || view.state.category === 'closed', `${t.id} ${r.id} stuck in ${view.state.value}`)
      }
  }
  // Conditional routing: a big FMCG order cannot be confirmed directly and gets the head-office step.
  const big = data.listRecords('mw__sales_order', { where: 'mw__title:Bulk order – Om Sai' }).records[0]
  const view = actorStore.run(admin, () => wf.recordWorkflow('mw__sales_order', big.id))
  assert.equal(view.transitions.find((x) => x.api_name === 'confirm').available, false)
  assert.deepEqual(view.transitions.find((x) => x.api_name === 'submit').approval.steps.map((s) => s.label), ['Sales manager', 'Head office'])
  // The service job closes with the customer's signature and the code sent to their mobile.
  const fo = { id: 'usr_tpl_fo', name: 'Tech', role: 'field_officer', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const job = data.listRecords('mw__work_order', { where: 'mw__title:Quarterly PM – DG set' }).records[0]
  // The technician is the one the job is assigned to (field users see only their own work).
  fo.person_object = 'mw__officer'
  fo.person_record_id = job.data[reg.latestSnapshot().snap.objects.mw__work_order.work.assignee_field]
  assert.ok(fo.person_record_id)
  actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'start', {}))
  actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'resolve', { values: { mw__resolution: 'Oil and filters changed.' } }))
  expectCode(() => actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'close', {})), 'VALIDATION_FAILED')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
  const { saveFile } = await import('../server/platform/files.ts')
  const { lastStepCode } = await import('../server/platform/stepCodes.ts')
  const signature = actorStore.run(fo, () => saveFile(png, { kind: 'signature' })).file_id
  const values = { mw__signed_by: 'Maintenance office', mw__customer_signature: signature }
  const sms = process.env.SMS_PROVIDER
  try {
    delete process.env.SMS_PROVIDER
    expectCode(() => actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'close', { values, code: '123456' })), 'CODE_NOT_POSSIBLE')
    process.env.SMS_PROVIDER = 'log'
    expectCode(() => actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'close', { values })), 'CODE_REQUIRED')
    const sent = await actorStore.run(fo, () => wf.sendTransitionCode('mw__work_order', job.id, 'close'))
    assert.ok(!sent.phone.includes('5550300502') && !JSON.stringify(sent).includes(lastStepCode(job.id)), JSON.stringify(sent))
    const closed = actorStore.run(fo, () => wf.runTransition('mw__work_order', job.id, 'close', { values, code: lastStepCode(job.id) })).record.data
    assert.equal(closed.mw__status, 'Closed')
    assert.equal(closed.mw__customer_signature, signature)
  } finally {
    if (sms === undefined) delete process.env.SMS_PROVIDER
    else process.env.SMS_PROVIDER = sms
  }
})

test('Work: one list of field work across every installed module, scoped to the person', async () => {
  const { listWork } = await import('../server/platform/work.ts')
  const me = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
  const fo = { id: 'usr_work_fo1', name: 'FO one', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: me.id }
  const manager = { id: 'usr_work_bm', name: 'BM', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const mine = actorStore.run(fo, () => listWork('me'))
  assert.equal(mine.person.id, me.id)
  // Work comes from several modules, all of it assigned to this person, with a place to go to.
  const modules = new Set(mine.items.map((w) => w.object))
  assert.ok(modules.has('mw__field_task') && modules.has('mw__sales_order') && modules.has('mw__delivery'), [...modules].join())
  assert.ok(mine.items.every((w) => w.assignee?.id === me.id))
  assert.ok(mine.items.filter((w) => !w.done).every((w) => w.location), 'open work has a location')
  // Overdue work comes first.
  const firstNotOverdue = mine.items.findIndex((w) => !w.overdue)
  assert.ok(mine.items.slice(firstNotOverdue).every((w) => !w.overdue))
  // A field officer asking for the team still gets only their own work; a manager gets everyone's.
  const asTeam = actorStore.run(fo, () => listWork('team'))
  assert.ok(asTeam.items.every((w) => w.assignee?.id === me.id))
  const team = actorStore.run(manager, () => listWork('team'))
  assert.ok(new Set(team.items.map((w) => w.assignee?.id)).size >= 4)
  assert.ok(team.items.some((w) => w.assignee === null), 'unassigned work is shown to managers')
  // Someone with no team record has no personal work list.
  assert.deepEqual(actorStore.run(manager, () => listWork('me')).items, [])
  // Each item says what it is about, in the module's own words.
  const task = team.items.find((w) => w.object === 'mw__field_task' && !w.done)
  assert.equal(task.noun, 'task')
  assert.ok(task.subjects.some((x) => x.field === 'mw__type'))
})

test('Automations: plan checks and dry run; triggers, fail-all and replay, re-entrancy and depth, kill switch, buttons, deadlines and schedule', async () => {
  const auto = await import('../server/platform/automation.ts')
  const wf = await import('../server/platform/workflow.ts')
  const { tx } = await import('../server/platform/db.ts')
  const T = 'mw__field_task'
  const W = 'mw__waiver_request'
  const A = (api_name, object, rest) => ({ type: 'automation', object, api_name, label: api_name.slice(3).replaceAll('_', ' '), on_error: 'stop', recursive_allowed: false, ...rest })
  const o1 = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
  const fo1 = { id: 'usr_au_fo1', name: 'FO one', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: o1.id }
  const bm = { id: 'usr_au_bm', name: 'Manager', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const as = (a, fn) => actorStore.run(a, fn)
  const runsOf = (name, object = T) => auto.listRuns({ automation: `${object}.${name}`, limit: '500' }).runs

  // Plan: the state field moves only through the workflow; fields, required values and deadlines must exist.
  const bad = publish('Bad automations', [
    A('c__set_state', W, { trigger: { kind: 'record_created' }, actions: [{ type: 'update_record', values: { mw__status: { value: 'Approved' } } }] }),
    A('c__unknown', T, { trigger: { kind: 'record_created' }, actions: [{ type: 'update_record', values: { mw__nope: { value: 1 } } }] }),
    A('c__missing_required', T, { trigger: { kind: 'record_created' }, actions: [{ type: 'create_record', object: T, values: { mw__title: { value: 'x' } } }] }),
    A('c__no_sla', T, { trigger: { kind: 'approval_sla_breached' }, actions: [{ type: 'add_note', text: 'late' }] }),
  ])
  const codes = bad.plan.errors.map((e) => e.code)
  for (const c of ['AUTOMATION_STATE_FIELD', 'REFERENCED_COMPONENT', 'AUTOMATION_REQUIRED_FIELD', 'AUTOMATION_NO_SLA']) assert.ok(codes.includes(c), `${c} in ${codes}`)

  // A reschedule adds a note, sets the notes field and creates a follow-up for the same officer and borrower.
  const followUp = A('c__follow_up', T, {
    trigger: { kind: 'record_updated' },
    condition: "ISCHANGED(mw__status) AND mw__status = 'Rescheduled'",
    actions: [
      { type: 'update_record', values: { mw__notes: { value: 'Follow-up created' } } },
      { type: 'add_note', text: '{mw__title} was rescheduled' },
      { type: 'create_record', object: T, values: { mw__title: { value: 'Follow-up call' }, mw__type: { value: 'Follow-up' }, mw__officer: { wel: 'mw__officer' }, mw__borrower: { wel: 'mw__borrower' }, mw__due_date: { wel: 'TODAY()' } } },
    ],
  })
  const ok = publish('Follow-up automation', [followUp])
  assert.equal(ok.plan.status, 'valid_with_warnings', JSON.stringify(ok.plan.errors))
  const warnCodes = ok.plan.warnings.map((w) => w.code)
  assert.ok(warnCodes.includes('AUTOMATION_DRY_RUN') && warnCodes.includes('AUTOMATION_CHAIN'), warnCodes.join())
  assert.match(ok.plan.warnings.find((w) => w.code === 'AUTOMATION_DRY_RUN').message, /condition holds for 0/)

  const task = as(fo1, () => data.listRecords(T, { where: 'mw__status:Pending' }).records[0])
  const before = data.listRecords(T, { limit: '500' }).total
  const saved = as(fo1, () => data.updateRecord(T, task.id, { mw__status: 'Rescheduled' }, null))
  assert.equal(saved.data.mw__notes, 'Follow-up created', 'the person saving sees what the automation did')
  assert.equal(data.listRecords(T, { limit: '500' }).total, before + 1)
  const created = data.listRecords(T, { where: 'mw__type:Follow-up', limit: '500' }).records.find((r) => r.data.mw__title === 'Follow-up call')
  assert.equal(created.data.mw__officer, o1.id)
  assert.equal(created.data.mw__status, 'Pending')
  const hist = data.recordHistory(T, task.id)
  assert.ok(hist.some((h) => h.action === 'note' && h.changes._note.text.endsWith('was rescheduled') && h.actor_name === 'Automation: follow up'))
  const [reentry, first] = runsOf('c__follow_up')
  assert.equal(first.status, 'succeeded')
  assert.deepEqual(first.steps.map((s) => s.status), ['done', 'done', 'done'])
  assert.equal(first.started_by.id, fo1.id)
  // Its own change to the task does not start it again on the same record.
  assert.equal(reentry.status, 'skipped')
  assert.match(reentry.error, /re-entrancy/)
  assert.equal(reentry.depth, 2)

  // Fail-all: an invalid second step undoes the first; after a fix, replay runs it with the original event.
  const boom = (type) => A('c__boom', T, {
    trigger: { kind: 'record_updated' },
    condition: "ISCHANGED(mw__notes) AND mw__notes = 'boom'",
    actions: [
      { type: 'update_record', values: { mw__due_time: { value: '09:00' } } },
      { type: 'create_record', object: T, values: { mw__title: { value: 'Check' }, mw__type: { value: type }, mw__officer: { wel: 'mw__officer' }, mw__borrower: { wel: 'mw__borrower' }, mw__group: { wel: 'mw__group' }, mw__due_date: { wel: 'TODAY()' } } },
    ],
  })
  publish('Boom', [boom('Nope')])
  const other = as(fo1, () => data.listRecords(T, { where: 'mw__status:Pending' }).records[0])
  as(fo1, () => data.updateRecord(T, other.id, { mw__notes: 'boom', mw__due_time: '' }, null))
  assert.equal(data.getRecord(T, other.id).record.data.mw__due_time ?? null, null, 'the first step was undone')
  const failed = runsOf('c__boom').find((r) => r.status === 'failed')
  assert.deepEqual(failed.steps.map((s) => s.status), ['undone', 'failed'])
  assert.ok(failed.replayable)
  assert.ok(auto.listRuns({ status: 'attention' }).runs.some((r) => r.id === failed.id))
  publish('Fix boom', [boom('Visit')])
  const replayed = auto.replayRun(failed.id)
  assert.equal(replayed.status, 'succeeded', JSON.stringify(replayed.steps))
  assert.equal(replayed.replay_of, failed.id)
  assert.equal(data.getRecord(T, other.id).record.data.mw__due_time, '09:00')
  expectCode(() => auto.replayRun(failed.id), 'ALREADY_REPLAYED')

  // Depth limit: an automation allowed to restart itself still stops after five steps, with an alert.
  publish('Bump', [A('c__bump', W, { recursive_allowed: true, trigger: { kind: 'record_updated' }, condition: 'ISCHANGED(mw__amount)', actions: [{ type: 'update_record', values: { mw__amount: { wel: 'mw__amount + 1' } } }] })])
  const borrower = data.listRecords('mw__borrower', { limit: '500' }).records.find((b) => b.data.mw__officer === o1.id)
  const waiver = as(fo1, () => data.createRecord(W, { mw__title: 'Bump test', mw__borrower: borrower.id, mw__kind: 'Late fee', mw__amount: 100 }))
  as(fo1, () => data.updateRecord(W, waiver.id, { mw__amount: 200 }, null))
  assert.equal(data.getRecord(W, waiver.id).record.data.mw__amount, 205)
  const halted = runsOf('c__bump', W).find((r) => r.status === 'halted')
  assert.equal(halted.depth, 6)
  assert.match(halted.error, /limit is 5/)

  // Kill switch: off at once (with a reason), audited, and nothing runs until it is on again.
  const key = `${W}.c__bump`
  expectCode(() => auto.switchAutomation(key, false, ''), 'REASON_REQUIRED')
  assert.equal(auto.switchAutomation(key, false, 'Runaway').on, false)
  as(fo1, () => data.updateRecord(W, waiver.id, { mw__amount: 300 }, null))
  assert.equal(data.getRecord(W, waiver.id).record.data.mw__amount, 300)
  assert.equal(runsOf('c__bump', W)[0].error, 'Switched off.')
  assert.ok(reg.auditLog().some((a) => a.action === 'automation.switched_off'))

  // A button on the record, for managers only.
  publish('Escalate button', [A('c__escalate', T, { trigger: { kind: 'manual', button_label: 'Escalate', roles: ['branch_manager', 'org_admin'] }, actions: [{ type: 'add_note', text: 'Escalated by the branch' }] })])
  assert.deepEqual(as(fo1, () => auto.recordButtons(T, task.id)), [])
  assert.equal(as(bm, () => auto.recordButtons(T, task.id))[0].label, 'Escalate')
  const pressed = as(bm, () => auto.pressButton(T, task.id, 'c__escalate'))
  assert.equal(pressed.status, 'succeeded')
  assert.equal(pressed.started_by.id, bm.id)
  expectCode(() => as(fo1, () => auto.pressButton(T, task.id, 'c__escalate')), 'FORBIDDEN')

  // A missed approval deadline fires once per step; a daily schedule once per day.
  publish('Deadline and schedule', [
    A('c__late_review', W, { trigger: { kind: 'approval_sla_breached' }, actions: [{ type: 'add_note', text: 'Branch review is late' }] }),
    A('c__morning', T, { trigger: { kind: 'schedule', at: '00:00' }, condition: "mw__status = 'Pending' AND mw__due_date < TODAY()", actions: [{ type: 'add_note', text: 'Still pending' }] }),
  ])
  const sub = as(fo1, () => data.createRecord(W, { mw__title: 'Late one', mw__borrower: borrower.id, mw__kind: 'Late fee', mw__amount: 50 }))
  as(fo1, () => wf.runTransition(W, sub.id, 'submit', { values: { mw__reason: 'Hardship' } }))
  auto.sweepAutomations(new Date())
  assert.equal(runsOf('c__late_review', W).length, 0, 'not late yet')
  const later = new Date(Date.now() + 25 * 3_600_000)
  auto.sweepAutomations(later)
  auto.sweepAutomations(later)
  const late = runsOf('c__late_review', W)
  assert.equal(late.length, 1)
  assert.equal(late[0].event_meta.step, 'Branch review')
  const overdue = data.listRecords(T, { filter: "mw__status = 'Pending' AND mw__due_date < TODAY()", limit: '500' }).total
  assert.ok(overdue > 0)
  assert.equal(runsOf('c__morning').length, overdue)
  assert.equal(runsOf('c__morning').filter((r) => r.trigger === 'schedule' && r.started_by.id === 'system').length, overdue)

  // A change rolled back never starts an automation.
  const n = runsOf('c__follow_up').length
  assert.throws(() => as(fo1, () => tx(() => {
    data.updateRecord(T, other.id, { mw__status: 'Rescheduled' }, null)
    throw new Error('abort')
  })), /abort/)
  assert.equal(runsOf('c__follow_up').length, n)

  // The list for the Studio: switch state, today's runs, budget, what needs attention.
  const list = auto.listAutomations()
  const bump = list.automations.find((a) => a.key === key)
  assert.equal(bump.on, false)
  assert.equal(bump.switched.reason, 'Runaway')
  assert.ok(bump.needs_attention >= 1, 'the halted run needs attention')
  assert.equal(list.budget.max_depth, 5)
  assert.ok(list.automations.find((a) => a.key === `${T}.c__follow_up`).today.succeeded >= 1)
})

test('AI Builder: template-first genesis, rules and AI generation with self-correction, review by story, attribution, explain with citations, rework telemetry', async () => {
  const b = await import('../server/platform/builder.ts')
  const billing = await import('../server/platform/billing.ts')
  const admin = { id: 'usr_bld_admin', name: 'Builder Admin', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const as = (a, fn) => actorStore.run(a, fn)
  const publishCs = (a, cs) => as(a, () => {
    const plan = reg.computePlan(cs)
    assert.equal(plan.errors.length, 0, JSON.stringify(plan.errors))
    return reg.applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  })
  b.setBuilderModel({ available: () => false })
  try {
    // Retrieval before generation: descriptions are matched to industry templates.
    assert.equal(b.matchTemplates('We are a 60-agent NBFC doing two-wheeler loan collection, PTP tracking and settlements')[0].id, 'bfsi-field-collection')
    assert.equal(b.matchTemplates('Our technicians do AMC maintenance and breakdown repairs on elevators')[0].id, 'field-service')

    // Genesis in a new organisation: the template is staged by the Builder, never published by it.
    const at = new Date().toISOString()
    platformDb().prepare("INSERT INTO tenant (tenant_id, name, status, plan_id, modules, trial_ends_at, status_reason, created_at, updated_at) VALUES ('tnt_bld', 'Lift Co', 'active', 'enterprise', '[\"field-service\"]', NULL, NULL, ?, ?)").run(at, at)
    const liftAdmin = { ...admin, id: 'usr_bld_lift', name: 'Lift Admin', tenant_id: 'tnt_bld' }
    const g = await as(liftAdmin, () => b.understand('We maintain lifts: our technicians do AMC visits and breakdown repairs'))
    assert.equal(g.intent.mode, 'genesis')
    assert.equal(g.intent.template.id, 'field-service')
    assert.equal(g.source, 'rules')
    const gs = await as(liftAdmin, () => b.stageRun(g.id))
    assert.equal(gs.status, 'staged', JSON.stringify(gs.attempts))
    assert.ok(gs.result.walkthrough[0].startsWith('Start from the Field Service & Maintenance template'))
    assert.ok(gs.result.walkthrough.at(-1).includes('Nothing changes for anyone until you publish'))
    const gcs = as(liftAdmin, () => reg.getChangeset(gs.changeset_id))
    assert.equal(gcs.source, 'package')
    assert.notEqual(gcs.status, 'applied', 'the Builder never publishes')
    assert.equal(gcs.created_by, 'ai_builder:usr_bld_lift', 'staged as the Builder, on behalf of the admin')
    await assert.rejects(as(liftAdmin, () => b.stageRun(g.id)), (e) => e.code === 'ALREADY_STAGED')
    // A template outside the subscription is refused.
    const nb = await as(liftAdmin, () => b.understand('We are an NBFC doing loan collection with PTP and borrower visits'))
    await assert.rejects(as(liftAdmin, () => b.stageRun(nb.id)), (e) => e.code === 'MODULE_NOT_IN_PLAN')

    // Evolution on rules: a field added to an existing object, explained as a story.
    const ev = await as(admin, () => b.understand('Add a date field Next service date to Field task'))
    assert.equal(ev.intent.mode, 'evolution')
    const es = await as(admin, () => b.stageRun(ev.id))
    assert.equal(es.status, 'staged', JSON.stringify(es.attempts))
    assert.ok(es.result.walkthrough.some((l) => l === 'Field task records get a date field “Next service date”.'), es.result.walkthrough.join(' | '))
    const items = reg.changesetItems(es.changeset_id)
    assert.equal(items.length, 1)
    assert.equal(JSON.parse(items[0].definition).api_name, 'c__next_service_date')
    // A person adjusts it before publishing: the rework is recorded against the Builder.
    as(admin, () => reg.stageComponent(es.changeset_id, { ...JSON.parse(items[0].definition), help_text: 'When the next service is due.' }))
    publishCs(admin, es.changeset_id)
    const pick = await as(admin, async () => b.stageRun((await b.understand('Add a picklist field Risk with values Low, Medium, High to Borrower')).id))
    assert.deepEqual(JSON.parse(reg.changesetItems(pick.changeset_id)[0].definition).picklist_values.map((v) => v.value), ['Low', 'Medium', 'High'])
    publishCs(admin, pick.changeset_id)
    const obj = await as(admin, async () => b.stageRun((await b.understand('Create an object Vehicle with fields Registration number, Insurance expiry (date), Odometer (number)')).id))
    assert.equal(obj.status, 'staged', JSON.stringify(obj.attempts))
    const defs = reg.changesetItems(obj.changeset_id).map((i) => JSON.parse(i.definition))
    assert.deepEqual(defs.filter((d) => d.type === 'field').map((d) => [d.api_name, d.datatype]).sort(), [['c__insurance_expiry', 'date'], ['c__name', 'text'], ['c__odometer', 'number'], ['c__registration_number', 'text']])
    assert.ok(defs.some((d) => d.type === 'form') && defs.some((d) => d.type === 'list_view'))
    // Requests the rules cannot read say so, with examples; scope gaps are named, never dropped.
    const vague = await as(admin, async () => b.stageRun((await b.understand('Make everything better for the team')).id))
    assert.equal(vague.status, 'no_match')
    assert.ok(vague.result.notes.some((n) => n.includes('Add a date field')))
    const gaps = await as(admin, () => b.understand('Alert agents on a geofence and send an SMS to the borrower'))
    assert.ok(gaps.intent.out_of_scope.some((x) => x.startsWith('Geofence')) && !gaps.intent.out_of_scope.some((x) => /customer/i.test(x)), JSON.stringify(gaps.intent.out_of_scope))

    // The AI path: the validator is the judge, and its errors drive up to three corrections.
    const usage0 = billing.usageForMonth('tnt_demo')['ai.request']
    const seen = []
    const goodField = { type: 'field', object: 'mw__borrower', api_name: 'c__gst_number', label: 'GST number', datatype: 'text', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false }
    b.setBuilderModel({
      available: () => true,
      intent: async () => ({ model: 'stub', intent: { mode: 'evolution', summary: 'Borrowers need a GST number', entities: ['borrower'], processes: [], roles: [], evidence: [], vocabulary: [{ theirs: 'shop', ours: 'mw__borrower' }], template: null, out_of_scope: [] } }),
      generate: async (_p, _i, _d, feedback) => {
        seen.push(feedback)
        return feedback.length ? { components: [goodField], notes: ['Assumed a text field.'], out_of_scope: [], model: 'stub' } : { components: [{ ...goodField, datatype: 'gstin' }], notes: [], out_of_scope: [], model: 'stub' }
      },
    })
    const ai = await as(admin, () => b.understand('Shops need their GST number recorded'))
    assert.equal(ai.source, 'ai')
    const ais = await as(admin, () => b.stageRun(ai.id))
    assert.equal(ais.status, 'staged')
    assert.equal(ais.attempts.length, 2)
    assert.equal(ais.attempts[0].errors[0].code, 'SCHEMA_INVALID')
    assert.equal(seen[1][0].code, 'SCHEMA_INVALID', 'the validator errors went back to the model')
    assert.deepEqual(ais.result.notes, ['Assumed a text field.'])
    assert.equal(billing.usageForMonth('tnt_demo')['ai.request'] - usage0, 3, 'one understanding and two generations are metered')
    // Three failures: the half-finished draft is kept for the Studio (no dead ends); the failed attempts are discarded.
    b.setBuilderModel({ generate: async () => ({ components: [{ ...goodField, object: 'mw__borrower', api_name: 'c__x', label: 'X', datatype: 'lookup' }], notes: [], out_of_scope: [], model: 'stub' }) })
    const bad = await as(admin, async () => b.stageRun((await b.understand('Link borrowers to something')).id))
    assert.equal(bad.status, 'needs_attention')
    assert.equal(bad.attempts.length, 3)
    assert.equal(as(admin, () => reg.getChangeset(bad.changeset_id)).status, 'open')
    const discarded = platformDb().prepare("SELECT COUNT(*) AS n FROM md_changeset WHERE tenant_id = 'tnt_demo' AND source = 'builder' AND status = 'discarded'").get().n
    assert.ok(discarded >= 3, `failed attempts discarded (${discarded})`)

    // Explain: answers cite components; an AI answer citing nothing real is not shown.
    b.setBuilderModel({ available: () => false })
    const q = await as(admin, () => b.explain('What happens when a waiver request is submitted for approval?'))
    assert.equal(q.status, 'answered')
    assert.ok(q.result.cited.some((c) => c.type === 'workflow' && c.label === 'Waiver approval'), JSON.stringify(q.result.cited.map((c) => c.ref)))
    assert.ok(q.result.lines.some((l) => l.includes('Submit for approval')))
    b.setBuilderModel({ available: () => true, explain: async () => ({ answer: 'Made up.', cites: ['workflow:nope'], declined: false, model: 'stub' }) })
    const q2 = await as(admin, () => b.explain('What happens when a waiver request is submitted?'))
    assert.equal(q2.source, 'rules')
    assert.notEqual(q2.result.answer, 'Made up.')

    // History: published Builder changes, and how many a person changed first.
    const hist = as(admin, () => b.listRuns())
    assert.ok(hist.quality.published >= 2)
    assert.ok(hist.quality.reworked >= 1)
    assert.equal(hist.runs.find((r) => r.id === ev.id).outcome.edited_by_person, 1)
  } finally {
    b.setBuilderModel(null)
  }
})

test('Sign-in: operator setup on this computer only, operator adds the customer admin, sessions, roles and throttling over HTTP', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    const status = (await call('GET', '/auth/status')).body
    assert.equal(status.needs_setup, true)
    assert.equal(status.setup_allowed_here, true)
    assert.equal((await call('GET', '/metadata/snapshot')).status, 401)
    // Through a proxy for another device (the proxy appends the real address last), setup is refused,
    // even when the device forges a loopback address earlier in the header.
    const viaProxy = async (xff) => (await fetch(base + '/auth/operator-setup', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': xff }, body: JSON.stringify({ name: 'Eve', username: 'eve', password: 'correct horse' }) })).json()
    assert.equal((await viaProxy('192.168.1.20')).code, 'SETUP_NOT_LOCAL')
    assert.equal((await viaProxy('127.0.0.1, 192.168.1.20')).code, 'SETUP_NOT_LOCAL')
    assert.equal((await (await fetch(base + '/auth/status', { headers: { 'X-Forwarded-For': '192.168.1.20' } })).json()).setup_allowed_here, false)
    // One onboarding path: the only first-run step is the MITHRA operator; there is no separate org-admin setup.
    assert.equal((await call('POST', '/auth/setup', { name: 'Asha', username: 'asha', password: 'correct horse' })).status, 401)
    const op = await call('POST', '/auth/operator-setup', { name: 'Ops', username: 'ops', password: 'operator pass' })
    assert.equal(op.status, 201)
    assert.equal((await call('GET', '/auth/status')).body.needs_setup, false)
    // The operator gives a customer (here the demo organisation) its admin, with a reason.
    assert.equal((await call('POST', '/operator/tenants/tnt_demo/admins', { name: 'Asha', username: 'Asha', password: 'correct horse' }, op.body.token)).status, 422)
    assert.equal((await call('POST', '/operator/tenants/tnt_platform/admins', { name: 'X', username: 'xx', password: 'correct horse', reason: 'test' }, op.body.token)).body.code, 'NOT_A_CUSTOMER')
    const added = await call('POST', '/operator/tenants/tnt_demo/admins', { name: 'Asha', username: 'Asha', password: 'correct horse', reason: 'Demo organisation admin' }, op.body.token)
    assert.equal(added.status, 201, JSON.stringify(added.body))
    const setup = await call('POST', '/auth/login', { username: 'asha', password: 'correct horse' })
    assert.equal(setup.body.user.role, 'org_admin')
    assert.equal(setup.body.user.username, 'asha')
    assert.equal(setup.body.user.org.id, 'tnt_demo')
    const admin = setup.body.token
    // Customers cannot add admins to other customers through the operator console.
    assert.equal((await call('POST', '/operator/tenants/tnt_demo/admins', { name: 'B', username: 'bob', password: 'correct horse', reason: 'nope' }, admin)).status, 403)

    // A field officer must be linked to an officer record.
    const fo1 = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
    assert.equal((await call('POST', '/auth/users', { username: 'ravi', name: 'Ravi', role: 'field_officer', password: 'field pass 1' }, admin)).body.issues[0].path, 'person_record_id')
    const made = await call('POST', '/auth/users', { username: 'ravi', name: 'Ravi', role: 'field_officer', password: 'field pass 1', person_record_id: fo1.id }, admin)
    assert.equal(made.status, 201)
    assert.equal(made.body.user.person.code, 'FO-01')
    // The same officer cannot be held by two active users.
    assert.equal((await call('POST', '/auth/users', { username: 'ravi2', name: 'Ravi 2', role: 'field_officer', password: 'field pass 1', person_record_id: fo1.id }, admin)).status, 422)

    // Each portal lets in only the people it is for, and names the one they should use; no portal = any role.
    const wrong = await call('POST', '/auth/login', { username: 'ravi', password: 'field pass 1', portal: 'admin' })
    assert.equal(wrong.status, 403)
    assert.equal(wrong.body.code, 'WRONG_PORTAL')
    assert.deepEqual(wrong.body.current, { portal: 'field', path: '/field', title: 'MITHRA Field' })
    assert.equal((await call('POST', '/auth/login', { username: 'ops', password: 'operator pass', portal: 'field' })).body.current.portal, 'console')
    assert.equal((await call('POST', '/auth/login', { username: 'asha', password: 'correct horse', portal: 'console' })).body.code, 'WRONG_PORTAL')
    assert.equal((await call('POST', '/auth/login', { username: 'asha', password: 'correct horse', portal: 'manager' })).status, 200)
    assert.equal((await call('POST', '/auth/login', { username: 'ops', password: 'operator pass', portal: 'console' })).status, 200)
    assert.equal((await call('POST', '/auth/login', { username: 'ravi', password: 'field pass 1', portal: 'nowhere' })).status, 422)
    const login = await call('POST', '/auth/login', { username: 'RAVI', password: 'field pass 1', portal: 'field' })
    assert.equal(login.status, 200)
    const fo = login.body.token
    assert.equal((await call('GET', '/auth/me', null, fo)).body.user.name, 'Ravi')
    // Configuration is for org admins; the published snapshot and scoped data are for everyone.
    assert.equal((await call('GET', '/templates', null, fo)).status, 403)
    assert.equal((await call('GET', '/metadata/audit', null, fo)).status, 403)
    assert.equal((await call('POST', '/metadata/changesets', { title: 'x' }, fo)).status, 403)
    assert.equal((await call('GET', '/auth/users', null, fo)).status, 403)
    assert.equal((await call('GET', '/metadata/snapshot', null, fo)).status, 200)
    const seen = (await call('GET', '/data/mw__borrower?limit=500', null, fo)).body
    assert.ok(seen.total > 0 && seen.records.every((r) => r.data.mw__officer === fo1.id))
    // Writes are stamped with the signed-in user.
    const task = await call('POST', '/data/mw__field_task', { mw__title: 'Call back', mw__type: 'Follow-up', mw__due_date: '2026-12-24', mw__borrower: seen.records[0].id }, fo)
    assert.equal(task.status, 201, JSON.stringify(task.body))
    assert.equal(task.body.record.created_by, made.body.user.id)
    assert.equal(task.body.record.data.mw__officer, fo1.id)
    const audit = (await call('GET', '/metadata/audit', null, admin)).body.entries
    assert.equal(audit[0].action, 'auth.user_created')
    assert.equal(audit[0].actor_name, 'Asha')

    // Switching the account off ends its sessions.
    await call('PATCH', `/auth/users/${made.body.user.id}`, { active: false }, admin)
    assert.equal((await call('GET', '/auth/me', null, fo)).status, 401)
    assert.equal((await call('POST', '/auth/login', { username: 'ravi', password: 'field pass 1' })).body.code, 'USER_INACTIVE')
    // The last org admin cannot be switched off or demoted.
    assert.equal((await call('PATCH', `/auth/users/${setup.body.user.id}`, { role: 'branch_manager' }, admin)).body.code, 'LAST_ADMIN')
    // Signing out ends the session.
    assert.equal((await call('POST', '/auth/logout', null, admin)).status, 204)
    assert.equal((await call('GET', '/auth/me', null, admin)).status, 401)
    // Five wrong passwords lock the username for a while.
    for (let i = 0; i < 5; i++) assert.equal((await call('POST', '/auth/login', { username: 'asha', password: 'nope' })).body.code, 'BAD_CREDENTIALS')
    assert.equal((await call('POST', '/auth/login', { username: 'asha', password: 'correct horse' })).body.code, 'TOO_MANY_ATTEMPTS')
  } finally {
    server.close()
  }
})

test('Sign-in with Google and SMS codes: admins add the email / number, tokens are checked, codes expire and are single-use', async () => {
  const express = (await import('express')).default
  const crypto = await import('node:crypto')
  const { platformRouter } = await import('../server/platform/routes.ts')
  const identity = await import('../server/platform/identity.ts')
  const { insertUser } = await import('../server/platform/auth.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  // A key pair standing in for Google's: the server checks real RS256 signatures against it.
  const CLIENT = 'test-client.apps.googleusercontent.com'
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const { privateKey: otherKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  identity.setGoogleKeySource(async () => ({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' }], maxAgeS: 3600 }))
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
  const googleToken = (claims, key = privateKey) => {
    const head = b64({ alg: 'RS256', kid: 'k1', typ: 'JWT' })
    const body = b64({ iss: 'https://accounts.google.com', aud: CLIENT, exp: Math.floor(Date.now() / 1000) + 600, iat: Math.floor(Date.now() / 1000), email_verified: true, ...claims })
    return `${head}.${body}.${crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url')}`
  }
  const saved = { g: process.env.GOOGLE_CLIENT_ID, s: process.env.SMS_PROVIDER, m: process.env.AUTH_METHODS }
  try {
    // Nothing configured: only passwords, and the other routes are off.
    delete process.env.GOOGLE_CLIENT_ID
    delete process.env.SMS_PROVIDER
    let methods = (await call('GET', '/auth/status')).body.methods
    assert.deepEqual([methods.password, methods.google, methods.phone], [true, null, null])
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'x', email: 'x@gmail.com' }) })).body.code, 'METHOD_OFF')
    process.env.GOOGLE_CLIENT_ID = CLIENT
    process.env.SMS_PROVIDER = 'log'
    methods = (await call('GET', '/auth/status')).body.methods
    assert.equal(methods.google.client_id, CLIENT)
    assert.equal(methods.phone.test_delivery, true)

    insertUser({ tenant: 'tnt_demo', username: 'idadmin', name: 'Id Admin', role: 'org_admin', password: 'id admin pass' })
    const admin = (await call('POST', '/auth/login', { username: 'idadmin', password: 'id admin pass' })).body.token
    // A person with no way in is refused; a Google email or a mobile number is enough without a password.
    assert.equal((await call('POST', '/auth/users', { username: 'nobody', name: 'No Way', role: 'branch_manager' }, admin)).body.issues[0].path, 'password')
    assert.equal((await call('POST', '/auth/users', { username: 'badnum', name: 'Bad', role: 'branch_manager', phone: '12345' }, admin)).body.issues[0].path, 'phone')
    const meena = await call('POST', '/auth/users', { username: 'meena', name: 'Meena', role: 'branch_manager', email: 'Meena.R@Gmail.com', phone: '98765 43210' }, admin)
    assert.equal(meena.status, 201, JSON.stringify(meena.body))
    assert.equal(meena.body.user.email, 'meena.r@gmail.com')
    assert.equal(meena.body.user.phone, '+919876543210')
    assert.deepEqual(meena.body.user.sign_in, { password: false, google: true, phone: true, google_linked: false })
    // Emails and numbers are unique across organisations.
    assert.equal((await call('POST', '/auth/users', { username: 'meena2', name: 'M2', role: 'branch_manager', phone: '+919876543210' }, admin)).body.issues[0].code, 'DUPLICATE_VALUE')
    // Without a password there is nothing to log in with by username.
    assert.equal((await call('POST', '/auth/login', { username: 'meena', password: 'none' })).body.code, 'BAD_CREDENTIALS')

    // Google: forged, expired, wrong-app and unknown-email tokens are refused.
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'meena.r@gmail.com' }, otherKey) })).body.code, 'GOOGLE_TOKEN_INVALID')
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'meena.r@gmail.com', exp: 1000 }) })).body.code, 'GOOGLE_TOKEN_INVALID')
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'meena.r@gmail.com', aud: 'another-app' }) })).body.code, 'GOOGLE_TOKEN_INVALID')
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'meena.r@gmail.com', email_verified: false }) })).body.code, 'EMAIL_NOT_VERIFIED')
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-9', email: 'stranger@gmail.com' }) })).body.code, 'NO_ACCOUNT')
    const g = await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'MEENA.R@gmail.com' }) })
    assert.equal(g.status, 200, JSON.stringify(g.body))
    assert.equal(g.body.user.username, 'meena')
    assert.equal(g.body.user.sign_in.google_linked, true)
    assert.equal((await call('GET', '/auth/me', null, g.body.token)).body.user.name, 'Meena')
    // Changing the email unlinks the Google account and ends sessions.
    await call('PATCH', `/auth/users/${meena.body.user.id}`, { email: 'meena@example.org' }, admin)
    assert.equal((await call('GET', '/auth/me', null, g.body.token)).status, 401)
    assert.equal((await call('POST', '/auth/google', { credential: googleToken({ sub: 'g-1', email: 'meena.r@gmail.com' }) })).body.code, 'NO_ACCOUNT')
    // Removing every way in is refused.
    assert.equal((await call('PATCH', `/auth/users/${meena.body.user.id}`, { email: '', phone: '' }, admin)).status, 422)

    // SMS: the same answer for unknown numbers, a 6-digit code, wrong tries counted, single use.
    const unknown = await call('POST', '/auth/phone/start', { phone: '9000000001' })
    assert.equal(unknown.status, 202)
    assert.equal(identity.lastTestCode('+919000000001'), null, 'nothing is sent to a number without an account')
    assert.equal((await call('POST', '/auth/phone/verify', { otp_id: unknown.body.otp_id, code: '123456' })).body.code, 'BAD_CODE')
    const start = await call('POST', '/auth/phone/start', { phone: '+91 98765-43210' })
    assert.equal(start.status, 202)
    assert.equal(start.body.phone, '+91 98•••••210')
    const code = identity.lastTestCode('+919876543210')
    assert.match(code, /^\d{6}$/)
    assert.equal((await call('POST', '/auth/phone/start', { phone: '9876543210' })).body.code, 'TOO_SOON')
    const wrongCode = code === '000000' ? '111111' : '000000'
    assert.equal((await call('POST', '/auth/phone/verify', { otp_id: start.body.otp_id, code: wrongCode })).body.code, 'BAD_CODE')
    const ok = await call('POST', '/auth/phone/verify', { otp_id: start.body.otp_id, code })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.equal(ok.body.user.username, 'meena')
    assert.equal((await call('POST', '/auth/phone/verify', { otp_id: start.body.otp_id, code })).body.code, 'CODE_USED')
    // Five wrong tries use up a code.
    platformDb().prepare('DELETE FROM auth_otp').run()
    const again = await call('POST', '/auth/phone/start', { phone: '9876543210' })
    const right = identity.lastTestCode('+919876543210')
    for (let i = 0; i < 5; i++) await call('POST', '/auth/phone/verify', { otp_id: again.body.otp_id, code: right === '000000' ? '111111' : '000000' })
    assert.equal((await call('POST', '/auth/phone/verify', { otp_id: again.body.otp_id, code: right })).body.code, 'TOO_MANY_ATTEMPTS')
    // AUTH_METHODS switches methods off (how Mappls World sign-in will replace these later).
    process.env.AUTH_METHODS = 'password'
    methods = (await call('GET', '/auth/status')).body.methods
    assert.deepEqual([methods.google, methods.phone], [null, null])
    assert.equal((await call('POST', '/auth/phone/start', { phone: '9876543210' })).body.code, 'METHOD_OFF')
  } finally {
    for (const [k, v] of [['GOOGLE_CLIENT_ID', saved.g], ['SMS_PROVIDER', saved.s], ['AUTH_METHODS', saved.m]]) {
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
    server.close()
  }
})

test('Accounts: operators create customers; plans bill per user per month and cap trials; usage is recorded per customer, never limited', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const billing = await import('../server/platform/billing.ts')
  const { asTenant } = await import('../server/platform/db.ts')
  const { roleLabels } = await import('../server/platform/terms.ts')
  const roleLabelsFor = () => roleLabels().branch_manager
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    // The operator was created once, on this computer (sign-in test); a second one is refused.
    assert.equal((await call('GET', '/auth/status')).body.operator_setup_allowed_here, false)
    const op = await call('POST', '/auth/login', { username: 'ops', password: 'operator pass' })
    assert.equal(op.body.user.role, 'super_admin')
    const ops = op.body.token
    assert.equal((await call('POST', '/auth/operator-setup', { name: 'Ops 2', username: 'ops2', password: 'operator pass' })).body.code, 'ALREADY_SET_UP')
    // Operators see accounts, never customer data; customers never see the operator console.
    assert.equal((await call('GET', '/metadata/snapshot', null, ops)).body.code, 'OPERATOR_NO_CUSTOMER_DATA')
    assert.equal((await call('GET', '/data/mw__borrower', null, ops)).status, 403)
    assert.ok((await call('GET', '/operator/overview', null, ops)).body.tenants.some((t) => t.tenant.id === 'tnt_demo'))

    const newCustomer = (extra) => call('POST', '/operator/tenants', { name: 'Acme Logistics', plan_id: 'trial', modules: ['last-mile-delivery'], status: 'trial', admin: { name: 'Meera', username: 'meera', password: 'customer pass' }, reason: 'Pilot signed', ...extra }, ops)
    assert.equal((await newCustomer({ modules: ['last-mile-delivery', 'field-service'] })).body.code, 'TOO_MANY_MODULES')
    assert.equal((await newCustomer({ reason: '' })).status, 422)
    const made = await newCustomer({})
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const tid = made.body.account.tenant.id
    assert.ok(made.body.account.tenant.trial_ends_at)

    // The customer's admin signs in to their own, empty organisation.
    const login = await call('POST', '/auth/login', { username: 'meera', password: 'customer pass' })
    assert.equal(login.body.user.org.id, tid)
    const cust = login.body.token
    assert.equal((await call('GET', '/metadata/snapshot', null, cust)).body.seq, 0)
    assert.equal((await call('GET', '/data/mw__borrower', null, cust)).status, 404)
    assert.equal((await call('GET', '/operator/overview', null, cust)).status, 403)
    // Only modules in the plan install.
    const templates = (await call('GET', '/templates', null, cust)).body.templates
    assert.deepEqual(templates.filter((t) => t.in_plan).map((t) => t.id), ['last-mile-delivery'])
    assert.equal((await call('POST', '/templates/field-service/install', null, cust)).body.code, 'MODULE_NOT_IN_PLAN')
    assert.equal((await call('POST', '/templates/last-mile-delivery/install', null, cust)).status, 201)
    // Licences: the trial has two full licences, the admin holds one.
    assert.equal((await call('POST', '/auth/users', { username: 'mgr1', name: 'M1', role: 'branch_manager', password: 'manager pass' }, cust)).status, 201)
    assert.equal((await call('POST', '/auth/users', { username: 'mgr2', name: 'M2', role: 'branch_manager', password: 'manager pass' }, cust)).body.code, 'LICENCE_LIMIT')
    // Usernames are unique across organisations.
    assert.equal((await call('POST', '/auth/users', { username: 'ops', name: 'X', role: 'branch_manager', password: 'manager pass' }, cust)).status, 422)

    // "Set up the industry now": the module is published while the customer is created; the admin starts with it.
    const ready = await call('POST', '/operator/tenants', { name: 'Volt Services', plan_id: 'trial', modules: ['field-service'], status: 'trial', admin: { name: 'Ravi', username: 'ravi.volt', password: 'customer pass' }, reason: 'Pilot signed', setup_industry: true }, ops)
    assert.equal(ready.status, 201, JSON.stringify(ready.body))
    assert.equal(ready.body.industry?.module, 'field-service')
    assert.equal(ready.body.industry_error, null)
    const ravi = (await call('POST', '/auth/login', { username: 'ravi.volt', password: 'customer pass' })).body.token
    assert.ok((await call('GET', '/templates', null, ravi)).body.templates.find((t) => t.id === 'field-service').installed)
    assert.ok((await call('GET', '/metadata/snapshot', null, ravi)).body.objects.mw__work_order)
    // Meera's organisation (created without it) is untouched.
    assert.equal((await call('GET', '/metadata/snapshot', null, cust)).body.objects.mw__work_order, undefined)

    // Map tokens name the customer; tampering or expiry makes them worthless.
    const token = login.body.map_token
    assert.deepEqual(billing.verifyMapToken(token)?.tenant, tid)
    assert.equal(billing.verifyMapToken(token.replace(tid, 'tnt_demo')), null)
    assert.equal(billing.verifyMapToken(billing.mapTokenFor({ id: 'u', tenant_id: tid }, new Date(Date.now() - 1000).toISOString())), null)
    assert.equal(billing.mapplsMetric('/v1/styles/day.json'), 'mappls.map_load')
    assert.equal(billing.mapplsMetric('/v1/routes'), 'mappls.api')
    assert.equal(billing.mapplsMetric('/v1/tiles/base/1/2/3.mvt'), 'mappls.tiles')
    assert.equal(billing.mapplsMetric('/v1/config'), null)

    // Calls are recorded, never refused: the subscription is per user, not per call.
    billing.meter(tid, 'mappls.map_load', 5_000)
    billing.meter(tid, 'mappls.map_load')
    billing.meter(tid, 'mappls.tiles', 50)
    const acct = (await call('GET', '/account', null, cust)).body
    assert.equal(acct.usage.find((u) => u.metric === 'mappls.map_load').used, 5_001)
    assert.equal(acct.usage.find((u) => u.metric === 'mappls.tiles').used, 50)
    assert.deepEqual(acct.licences.find((l) => l.type === 'full'), { type: 'full', used: 2, limit: 2 })
    assert.deepEqual(acct.bill, { lines: [{ type: 'full', users: 2, rate: 0, amount: 0 }, { type: 'field', users: 0, rate: 0, amount: 0 }], total: 0 })
    // A paid plan lifts the trial's cap and bills each active user; the change and its reason reach the customer's own audit log.
    const up = await call('PATCH', `/operator/tenants/${tid}`, { plan_id: 'starter', status: 'active', reason: 'Signed the Starter order' }, ops)
    assert.equal(up.status, 200, JSON.stringify(up.body))
    assert.equal(up.body.account.tenant.trial_ends_at, null)
    assert.equal((await call('POST', '/auth/users', { username: 'mgr2', name: 'M2', role: 'branch_manager', password: 'manager pass' }, cust)).status, 201)
    const paid = (await call('GET', '/account', null, cust)).body
    assert.equal(paid.bill.lines[0].users, 3)
    assert.equal(paid.bill.total, 3 * paid.plan.definition.per_user_inr_month.full)
    // A plan saved before per-user pricing is upgraded: per-user prices, no call allowances.
    const { upgradePlanDefinition: old } = await import('../shared/billing.ts')
    const upgraded = old('starter', { licences: { full: 5, field: 25 }, max_modules: 1, allowances: { 'mappls.api': 1 }, overage: 'soft', storage_mb: 10 })
    assert.deepEqual(upgraded, { per_user_inr_month: { full: 1_200, field: 500 }, licences: { full: null, field: null }, max_modules: 1, storage_mb: 10 })
    assert.equal(old('starter', upgraded), null)
    const seen = (await call('GET', '/metadata/audit', null, cust)).body.entries.find((e) => e.action === 'operator.tenant.changed')
    assert.ok(seen && JSON.stringify(seen).includes('Signed the Starter order'))
    // Usage is kept per customer: the demo organisation saw none of it.
    assert.equal(billing.usageForMonth('tnt_demo')['mappls.map_load'], 0)
    assert.equal(asTenant(tid, () => billing.moduleEnabled('last-mile-delivery')), true)
    // The organisation names its roles; only its admin can, every role needs a name, and it is audited.
    assert.equal((await call('GET', '/terms', null, cust)).body.roles.branch_manager, 'Branch manager')
    const mgr = (await call('POST', '/auth/login', { username: 'mgr1', password: 'manager pass' })).body.token
    const names = { org_admin: 'Org admin', branch_manager: 'Area lead', field_officer: 'Field officer' }
    assert.equal((await call('PUT', '/terms', { roles: names }, mgr)).status, 403)
    assert.equal((await call('PUT', '/terms', { roles: { ...names, field_officer: '  ' } }, cust)).body.code, 'VALIDATION_FAILED')
    // An app that sends only the first three roles keeps the default names of the newer ones.
    assert.deepEqual((await call('PUT', '/terms', { roles: names }, cust)).body.roles, { ...names, head_office: 'Head office', hr: 'HR' })
    assert.equal((await call('GET', '/terms', null, mgr)).body.roles.branch_manager, 'Area lead')
    assert.equal((await call('GET', '/terms', null, ops)).status, 403)
    assert.ok((await call('GET', '/metadata/audit', null, cust)).body.entries.some((e) => e.action === 'terms.roles.renamed' && JSON.stringify(e).includes('Area lead')))
    asTenant('tnt_demo', () => assert.equal(roleLabelsFor(), 'Branch manager'))

    // Suspension signs everyone out and refuses sign-in, with the reason.
    assert.equal((await call('PATCH', `/operator/tenants/${tid}`, { status: 'suspended', reason: 'Invoice 42 overdue' }, ops)).status, 200)
    assert.equal((await call('GET', '/auth/me', null, cust)).status, 401)
    const refused = await call('POST', '/auth/login', { username: 'meera', password: 'customer pass' })
    assert.equal(refused.body.code, 'ACCOUNT_SUSPENDED')
    assert.match(refused.body.message, /Invoice 42 overdue/)
    // Plans are data: an operator can change one, with a reason.
    const plans = (await call('GET', '/operator/plans', null, ops)).body.plans
    const starter = plans.find((p) => p.id === 'starter')
    const edited = await call('PATCH', '/operator/plans/starter', { label: 'Starter', definition: { ...starter.definition, per_user_inr_month: { full: 1_800, field: 700 } }, reason: 'New price list' }, ops)
    assert.deepEqual(edited.body.plan.definition.per_user_inr_month, { full: 1_800, field: 700 })
    const log = (await call('GET', '/operator/audit', null, ops)).body.entries
    assert.deepEqual(log.slice(0, 4).map((e) => e.action), ['plan.changed', 'tenant.changed', 'tenant.changed', 'tenant.created'])
    // Even a plan an operator widens to three modules gets one industry per customer.
    const ent = plans.find((p) => p.id === 'enterprise')
    assert.equal((await call('PATCH', '/operator/plans/enterprise', { label: ent.label, definition: { ...ent.definition, max_modules: 3 }, reason: 'Test wider plan' }, ops)).status, 200)
    const two = await newCustomer({ plan_id: 'enterprise', status: 'active', modules: ['last-mile-delivery', 'field-service'], admin: { name: 'Ravi', username: 'ravi', password: 'customer pass' } })
    assert.equal(two.body.code, 'ONE_INDUSTRY', JSON.stringify(two.body))
    assert.equal((await call('PATCH', `/operator/tenants/${tid}`, { plan_id: 'enterprise', modules: ['last-mile-delivery', 'field-service'], reason: 'Add a module' }, ops)).body.code, 'ONE_INDUSTRY')
  } finally {
    server.close()
  }
})

test('One industry per organisation: its own can be updated, a second is refused', async () => {
  const { assertOneIndustry, industryState } = await import('../server/platform/industry.ts')
  const { installed } = industryState()
  assert.ok(installed.length >= 1)
  for (const id of installed) assertOneIndustry(id)
  expectCode(() => assertOneIndustry('another-industry'), 'ONE_INDUSTRY')
})

test('Every module brings ready-made logic, and every suggestion for its industry plans as valid', async () => {
  const { STARTER_AUTOMATIONS } = await import('../server/platform/templateLogic.ts')
  const { suggestionsFor } = await import('../server/platform/suggestions.ts')
  for (const t of TEMPLATES) {
    assert.ok((STARTER_AUTOMATIONS[t.id] ?? []).length >= 2, `${t.id} ships automations`)
    for (const a of STARTER_AUTOMATIONS[t.id]) assert.ok(t.components.includes(a), `${t.id} includes ${a.api_name}`)
    const sg = suggestionsFor(t.id)
    assert.ok(sg.length >= 2, `${t.id} has suggestions`)
    assert.ok(sg.every((x) => x.why && x.components.every((c) => c.api_name.startsWith('c__'))), 'suggestions explain themselves and use the custom namespace')
    const { plan } = publish(`Suggestions for ${t.label}`, sg.flatMap((x) => x.components))
    assert.notEqual(plan.status, 'invalid', `${t.id}: ${JSON.stringify(plan.errors)}`)
    assert.equal(suggestionsFor(t.id).length, 0, 'added suggestions are not suggested again')
  }
})

test('Workflows built from the steps of an activity plan as valid, and read back as the same steps', async () => {
  const { RECIPES, activityToWorkflow, workflowToActivity, stepsShowAll } = await import('../src/modules/studio/workflowSteps.ts')
  for (const r of RECIPES) {
    const o = `c__steps_${r.id}`
    const wf = activityToWorkflow(r.activity, { object: o, api_name: 'c__flow', label: r.label, state_field: 'c__stage' })
    const prefix = `Q${String.fromCharCode(65 + RECIPES.indexOf(r))}Z`
    const { plan } = publish(`Steps: ${r.label}`, [
      { type: 'object', api_name: o, label: r.label, plural_label: r.label, key_prefix: prefix, name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
      { type: 'field', object: o, api_name: 'c__name', label: 'Name', datatype: 'text', required: true, unique: false, constraints: {}, pii_class: 'none', hot: true },
      { type: 'field', object: o, api_name: 'c__stage', label: 'Stage', datatype: 'picklist', required: false, unique: false, constraints: {}, pii_class: 'none', hot: true, picklist_values: wf.states.map((s) => ({ value: s.value, label: s.label })) },
      wf,
    ])
    assert.notEqual(plan.status, 'invalid', `${r.id}: ${JSON.stringify(plan.errors)}`)
    const back = workflowToActivity(wf)
    assert.deepEqual(back.steps.map((s) => s.label), r.activity.steps.map((s) => s.label), `${r.id} steps`)
    assert.deepEqual(back.endings.map((e) => e.label), r.activity.endings.map((e) => e.label), `${r.id} endings`)
    assert.ok(stepsShowAll(wf), `${r.id} rebuilds unchanged from its steps`)
  }
  // Workflows with branches or approval chains the steps cannot show open in the detailed view instead.
  const waiver = TEMPLATES.find((t) => t.id === 'bfsi-field-collection').components.find((c) => c.type === 'workflow')
  assert.equal(stepsShowAll(waiver), false, 'a two-step approval is not flattened into steps')
  const delivery = TEMPLATES.find((t) => t.id === 'last-mile-delivery').components.find((c) => c.type === 'workflow' && c.object === 'mw__delivery')
  assert.ok(stepsShowAll(delivery))
})

test('Conditions read as rows and plain words, and rows write the same WEL back', async () => {
  const { parseWel, rowsToWel, describeWel } = await import('../src/modules/studio/conditions.ts')
  const fields = [
    { api_name: 'mw__outcome', label: 'Outcome', datatype: 'picklist', picklist_values: [{ value: 'Promise to pay', label: 'Promise to pay' }] },
    { api_name: 'mw__ptp_date', label: 'PTP date', datatype: 'date' },
    { api_name: 'mw__amount', label: 'Amount', datatype: 'currency' },
    { api_name: 'mw__ok', label: 'OK', datatype: 'checkbox' },
  ]
  const src = "mw__outcome = 'Promise to pay' AND NOT(ISBLANK(mw__ptp_date)) AND mw__amount > 500 AND mw__ok = TRUE AND mw__ptp_date >= TODAY()"
  const rows = parseWel(src)
  assert.equal(rows.rows.length, 5)
  assert.equal(rowsToWel(rows, fields), src)
  assert.ok(compileWel(rowsToWel(rows, fields)).ok)
  assert.equal(describeWel("mw__outcome = 'Promise to pay' OR mw__amount > 500", fields), 'Outcome is “Promise to pay” or Amount is more than 500')
  assert.equal(parseWel("mw__a = 'x' AND mw__b = 'y' OR mw__c = 'z'"), null, 'mixed joins stay a formula')
  assert.equal(parseWel('DAYS_BETWEEN(mw__a, TODAY()) > 2'), null, 'functions stay a formula')
  assert.equal(rowsToWel({ join: 'AND', rows: [{ field: 'mw__outcome', op: 'eq', value: "O'Brien" }] }, fields), "mw__outcome = 'O\\'Brien'")
  assert.equal(parseWel("mw__outcome = 'O\\'Brien'").rows[0].value, "O'Brien")
})

test('Calculated fields: plan checks, worked out on every save, refused as input, recalculated on publish', () => {
  const o = 'c__calc_check'
  const obj = { type: 'object', api_name: o, label: 'Shop audit', plural_label: 'Shop audits', key_prefix: 'QCK', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } }
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const base = [obj, f('c__name', 'text', { required: true }), f('c__qty', 'number'), f('c__price', 'currency'), f('c__fail', 'checkbox')]
  const total = f('c__total', 'formula', { formula: 'c__qty * c__price', formula_type: 'number' })
  const codes = (p) => p.errors.map((e) => e.code)
  // A formula of a formula, a required formula and a formula with no type are refused.
  let { plan } = publish('Bad formulas', [...base, total, f('c__with_tax', 'formula', { formula: 'c__total * 1.18', formula_type: 'number' })])
  assert.ok(codes(plan).includes('FORMULA_USES_FORMULA'), JSON.stringify(plan.errors))
  ;({ plan } = publish('Bad formulas 2', [...base, { ...total, required: true }, f('c__x', 'formula', { formula: 'c__qty' })]))
  assert.ok(codes(plan).includes('FORMULA_REQUIRED') && codes(plan).includes('FORMULA_TYPE_MISSING'), JSON.stringify(plan.errors))
  ;({ plan } = publish('Bad formulas 3', [...base, f('c__y', 'text', { formula: 'c__qty' })]))
  assert.ok(codes(plan).includes('FORMULA_NOT_CALCULATED'))
  // An automation cannot set a calculated field.
  ;({ plan } = publish('Bad automation', [...base, total, { type: 'automation', object: o, api_name: 'c__set_total', label: 'Set total', trigger: { kind: 'record_created' }, actions: [{ type: 'update_record', values: { c__total: { value: 1 } } }], on_error: 'stop', recursive_allowed: false }]))
  assert.ok(codes(plan).includes('AUTOMATION_CALCULATED_FIELD'))

  ;({ plan } = publish('Shop audit with a total', [...base, total, f('c__verdict', 'formula', { formula: "IF(c__fail, 'Fail', 'Pass')", formula_type: 'text' })]))
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const r = data.createRecord(o, { c__name: 'Shop 1', c__qty: 3, c__price: 12.5 })
  assert.equal(r.data.c__total, 37.5)
  assert.equal(r.data.c__verdict, 'Pass')
  expectCode(() => data.createRecord(o, { c__name: 'Shop 2', c__total: 5 }), 'VALIDATION_FAILED')
  const u = data.updateRecord(o, r.id, { c__qty: 4, c__fail: true }, r.system_version)
  assert.equal(u.data.c__total, 50)
  assert.equal(u.data.c__verdict, 'Fail')
  // Changing the formula recalculates the records already there, with history.
  publish('Total with tax', [{ ...total, formula: 'ROUND(c__qty * c__price * 1.18, 2)' }])
  const again = data.getRecord(o, r.id).record
  assert.equal(again.data.c__total, 59)
  assert.ok(data.recordHistory(o, r.id).some((h) => h.actor === 'system:formula'))
})

test('Field evidence: photos and signatures are real images, belong to the organisation and follow the capture policy', async () => {
  const files = await import('../server/platform/files.ts')
  const o = 'c__evidence_check'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const { plan: bad } = publish('Bad capture', [
    { type: 'object', api_name: o, label: 'Site visit', plural_label: 'Site visits', key_prefix: 'QEV', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__shots', 'photo', { capture: { min: 3, max: 2 } }), f('c__note', 'text', { capture: { max: 1 } }),
  ])
  assert.ok(bad.errors.some((e) => e.code === 'CAPTURE_RANGE') && bad.errors.some((e) => e.code === 'CAPTURE_NOT_PHOTO'), JSON.stringify(bad.errors))
  const { plan } = publish('Site visit with evidence', [
    { type: 'object', api_name: o, label: 'Site visit', plural_label: 'Site visits', key_prefix: 'QEV', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__shots', 'photo', { required: true, capture: { min: 2, max: 3, geotag_required: true } }), f('c__sign', 'signature'),
  ])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32)])
  expectCode(() => files.saveFile(Buffer.from('<svg onload=alert(1)>'), { kind: 'photo' }), 'FILE_TYPE')
  expectCode(() => files.saveFile(Buffer.alloc(files.MAX_FILE_BYTES + 1, 0xff), { kind: 'photo' }), 'FILE_TOO_LARGE')
  const here = () => files.saveFile(png, { kind: 'photo', lat: '12.9716', lng: '77.5946', accuracy: '8', captured_at: '2026-12-23T05:00:00Z' }).file_id
  const a = here()
  const b = here()
  const nowhere = files.saveFile(png, { kind: 'photo' }).file_id
  const sig = files.saveFile(png, { kind: 'signature' }).file_id
  assert.equal(files.fileInfo(a).lat, 12.9716)
  assert.equal(files.fileInfo(nowhere).lat, null)
  // Too few, a photo without a position, a file that does not exist, a signature used as a photo: all refused.
  expectCode(() => data.createRecord(o, { c__name: 'v1', c__shots: [a] }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord(o, { c__name: 'v2', c__shots: [a, nowhere] }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord(o, { c__name: 'v3', c__shots: [a, 'FIL-01JZZZZZZZZZZZZZZZZZZZZZZZ'] }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord(o, { c__name: 'v4', c__shots: [a, sig] }), 'VALIDATION_FAILED')
  expectCode(() => data.createRecord(o, { c__name: 'v5', c__shots: [a, b], c__sign: a }), 'VALIDATION_FAILED')
  const ok = data.createRecord(o, { c__name: 'v6', c__shots: [a, b], c__sign: sig })
  assert.deepEqual(ok.data.c__shots, [a, b])
  // Another organisation cannot read the files.
  const { asTenant } = await import('../server/platform/db.ts')
  asTenant('tnt_other_org', () => expectCode(() => files.fileBytes(a), 'FILE_NOT_FOUND'))
  assert.ok(files.fileBytes(a).bytes.length > 8)
})

test('Conditional sections: a hidden section asks nothing', () => {
  const o = 'c__section_check'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const form = { type: 'form', object: o, api_name: 'c__main_form', label: 'Audit form', sections: [
    { id: 'a', label: 'Basics', columns: 2, fields: [{ field: 'c__name' }, { field: 'c__fridge' }] },
    { id: 'b', label: 'Cold chain', columns: 1, visible_when: 'c__fridge = true', collapsed: true, fields: [{ field: 'c__temp', required: true }] },
  ] }
  const { plan } = publish('Conditional section', [
    { type: 'object', api_name: o, label: 'Audit', plural_label: 'Audits', key_prefix: 'QSC', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__fridge', 'checkbox'), f('c__temp', 'number'), form,
  ])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  assert.ok(data.createRecord(o, { c__name: 'No fridge', c__fridge: false }, 'c__main_form').id)
  expectCode(() => data.createRecord(o, { c__name: 'Fridge', c__fridge: true }, 'c__main_form'), 'VALIDATION_FAILED')
  assert.ok(data.createRecord(o, { c__name: 'Fridge', c__fridge: true, c__temp: 4 }, 'c__main_form').id)
  const { plan: bad } = publish('Bad section rule', [{ ...form, sections: [form.sections[0], { ...form.sections[1], visible_when: 'c__nope = 1' }] }])
  assert.ok(bad.errors.some((e) => e.code === 'WEL_UNKNOWN_FIELD'), JSON.stringify(bad.errors))
})

test('Checklist scoring: weights, passing answers, N/A, tolerance bands, and a critical fail fails the whole inspection', () => {
  const o = 'c__audit_check'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const obj = { type: 'object', api_name: o, label: 'Audit', plural_label: 'Audits', key_prefix: 'QSA', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } }
  const yn = [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }, { value: 'NA', label: 'Not applicable' }]
  const { plan: bad } = publish('Bad scoring', [
    obj, f('c__name', 'text', { required: true }),
    f('c__clean', 'picklist', { picklist_values: yn, scoring: { weight: 10 } }),
    f('c__temp', 'number', { scoring: { weight: 10 } }),
    f('c__note', 'text', { scoring: { weight: 10 } }),
    f('c__pct', 'score'),
  ])
  const codes = bad.errors.map((e) => e.code)
  for (const c of ['SCORING_PASS_MISSING', 'SCORING_BAND_MISSING', 'SCORING_TYPE', 'SCORE_OUTPUT_MISSING']) assert.ok(codes.includes(c), `${c} in ${codes}`)
  const { plan: noQuestions } = publish('Score with nothing to add up', [{ ...obj, api_name: 'c__empty_audit', key_prefix: 'QSB' }, { ...f('c__name', 'text'), object: 'c__empty_audit' }, { ...f('c__pct', 'score', { score: { output: 'percent' } }), object: 'c__empty_audit' }])
  assert.ok(noQuestions.errors.some((e) => e.code === 'SCORE_NO_QUESTIONS'), JSON.stringify(noQuestions.errors))

  const defs = [
    obj, f('c__name', 'text', { required: true }),
    f('c__clean', 'picklist', { picklist_values: yn, scoring: { weight: 50, pass: ['Yes'], na: ['NA'] } }),
    f('c__temp', 'number', { scoring: { weight: 10, pass_min: 0, pass_max: 5, critical: true } }),
    f('c__lights', 'checkbox', { scoring: { weight: 40 } }),
    f('c__pct', 'score', { score: { output: 'percent' } }),
    f('c__result', 'score', { score: { output: 'result', pass_mark: 80 } }),
  ]
  const { plan } = publish('Scored audit', defs)
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const all = data.createRecord(o, { c__name: 'All good', c__clean: 'Yes', c__temp: 4, c__lights: true })
  assert.equal(all.data.c__pct, 100)
  assert.equal(all.data.c__result, 'pass')
  // 90% would pass the mark, but the cold-chain temperature is critical: the inspection fails anyway.
  const warm = data.createRecord(o, { c__name: 'Warm fridge', c__clean: 'Yes', c__temp: 9, c__lights: true })
  assert.equal(warm.data.c__pct, 90)
  assert.equal(warm.data.c__result, 'fail')
  // Not applicable is left out: 10 + 40 of 50 answered weight.
  const na = data.createRecord(o, { c__name: 'No sink', c__clean: 'NA', c__temp: 3, c__lights: true })
  assert.equal(na.data.c__pct, 100)
  const low = data.createRecord(o, { c__name: 'Dirty', c__clean: 'No', c__temp: 3, c__lights: true })
  assert.equal(low.data.c__pct, 50)
  assert.equal(low.data.c__result, 'fail')
  expectCode(() => data.createRecord(o, { c__name: 'Typed', c__pct: 100 }), 'VALIDATION_FAILED')
  // A new weight is applied to the inspections already stored, with history.
  publish('Lights matter less', [f('c__lights', 'checkbox', { scoring: { weight: 10 } })])
  assert.equal(data.getRecord(o, low.id).record.data.c__pct, Math.round((20 / 70) * 1000) / 10)
  assert.ok(data.recordHistory(o, low.id).some((h) => h.actor === 'system:formula'))
})

test('Notifications: templates sent by automations reach the right inboxes, never leak, never repeat, and are rate limited', async () => {
  const auth = await import('../server/platform/auth.ts')
  const ntf = await import('../server/platform/notifications.ts')
  const auto = await import('../server/platform/automation.ts')
  const { asTenant } = await import('../server/platform/db.ts')
  const o = 'c__incident'
  const officers = data.listRecords('mw__officer', { limit: '2' }).records
  const [o1, o2] = officers
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const obj = { type: 'object', api_name: o, label: 'Incident', plural_label: 'Incidents', key_prefix: 'QIN', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } }
  const fields = [obj, f('c__name', 'text', { required: true }), f('c__officer', 'lookup', { lookup_object: 'mw__officer' }), f('c__severity', 'picklist', { picklist_values: [{ value: 'high', label: 'High' }, { value: 'low', label: 'Low' }] }), f('c__cost', 'currency')]
  const N = (rest) => ({ type: 'notification', object: o, api_name: 'c__alert', label: 'Incident alert', title: 'Incident {c__name}', body: 'Severity {c__severity} on {id}', urgency: 'urgent', recipients: { roles: ['branch_manager', 'field_officer'], assignee: true }, ...rest })
  const A = { type: 'automation', object: o, api_name: 'c__tell_people', label: 'Tell people', trigger: { kind: 'record_created' }, condition: "c__severity = 'high'", actions: [{ type: 'notify', notification: 'c__alert' }], on_error: 'stop', recursive_allowed: false }
  const { plan: bad } = publish('Bad notifications', [...fields, N({ title: 'About {c__nope}', recipients: {} }), { ...A, actions: [{ type: 'notify', notification: 'c__missing' }] }])
  const codes = bad.errors.map((e) => e.code)
  for (const c of ['NOTIFY_NO_RECIPIENTS', 'REFERENCED_COMPONENT']) assert.ok(codes.includes(c), `${c} in ${codes}`)
  assert.ok(bad.errors.some((e) => e.message.includes('c__missing')) && bad.errors.some((e) => e.message.includes('{c__nope}')), JSON.stringify(bad.errors))
  const { plan } = publish('Incident alerts', [...fields, N(), A])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))

  const user = (username, role, person = null) => {
    const id = auth.insertUser({ tenant: 'tnt_demo', username, name: username, role, password: 'Password-123', person })
    return { id, name: username, role, tenant_id: 'tnt_demo', person_object: person ? 'mw__officer' : null, person_record_id: person }
  }
  const bm = user('ntf.manager', 'branch_manager')
  const fo1 = user('ntf.fo1', 'field_officer', o1.id)
  const fo2 = user('ntf.fo2', 'field_officer', o2.id)
  const as = (a, fn) => actorStore.run(a, fn)

  const r = data.createRecord(o, { c__name: 'Pump fire', c__officer: o1.id, c__severity: 'high' })
  data.createRecord(o, { c__name: 'Scratch', c__officer: o1.id, c__severity: 'low' })
  const mine = as(bm, () => ntf.inbox({}))
  assert.equal(mine.messages.length, 1)
  assert.equal(mine.messages[0].title, 'Incident Pump fire')
  assert.equal(mine.messages[0].body, `Severity High on ${r.id}`)
  assert.equal(mine.urgent, 1)
  // The assigned officer hears once (role and assignee are one person); the other officer, about someone else's record, not at all.
  assert.equal(as(fo1, () => ntf.inbox({})).messages.length, 1)
  assert.equal(as(fo2, () => ntf.inbox({})).messages.length, 0)
  const runs = auto.listRuns({ automation: `${o}.c__tell_people` }).runs
  assert.deepEqual(runs.map((x) => x.status).sort(), ['skipped', 'succeeded'])
  assert.match(runs.find((x) => x.status === 'succeeded').steps[0].detail, /^Sent "Incident alert" to (\d+) of \1 people$/)
  // The same message again within ten minutes is dropped.
  const { snap } = reg.latestSnapshot()
  const again = ntf.sendTemplate(snap, snap.notifications[o][0], data.getRecord(o, r.id).record)
  assert.equal(again.sent, 0)
  assert.ok(again.repeats >= 2)
  // Read receipts are per person; nobody can mark someone else's message.
  as(bm, () => ntf.markRead(mine.messages[0].message_id))
  assert.equal(as(bm, () => ntf.inboxCount()).unread, 0)
  as(fo2, () => expectCode(() => ntf.markRead(mine.messages[0].message_id), 'MESSAGE_NOT_FOUND'))
  // Normal messages are limited per person per hour; urgent ones always go.
  const burst = Array.from({ length: 31 }, (_, i) => ntf.deliver([bm.id], { title: `Note ${i}`, body: 'x', urgency: 'normal', source: 'test:burst' }))
  assert.equal(burst.filter((b) => b.limited).length, 1)
  assert.equal(ntf.deliver([bm.id], { title: 'Urgent', body: 'x', urgency: 'urgent', source: 'test:burst' }).sent, 1)
  as(bm, () => ntf.markAllRead())
  assert.equal(as(bm, () => ntf.inboxCount()).unread, 0)
  // Another organisation sees none of it.
  asTenant('tnt_other_org', () => assert.equal(ntf.inbox({}).messages.length, 0))
})

test('Reports: grouped counts and totals, run as the viewer, with date ranges, and plan checks', async () => {
  const reports = await import('../server/platform/reports.ts')
  const o = 'c__incident'
  const officers = data.listRecords('mw__officer', { limit: '2' }).records
  const fo1 = { id: 'usr_rp_fo1', name: 'FO', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: officers[0].id }
  data.createRecord(o, { c__name: 'Leak', c__officer: officers[1].id, c__severity: 'low', c__cost: 1500 })
  data.updateRecord(o, data.listRecords(o, { where: 'c__name:Pump fire' }).records[0].id, { c__cost: 2500.5 }, null)
  const R = (api_name, rest) => ({ type: 'report', object: o, api_name, label: api_name.slice(3), chart: 'bar', on_dashboard: true, ...rest })
  const { plan: bad } = publish('Bad reports', [
    R('c__sum_text', { measure: { agg: 'sum', field: 'c__name' }, group_by: { field: 'c__severity' } }),
    R('c__sum_nothing', { measure: { agg: 'sum' }, group_by: { field: 'c__severity' } }),
    R('c__one', { measure: { agg: 'count' }, group_by: { field: 'c__severity' }, chart: 'number' }),
    R('c__bucket', { measure: { agg: 'count' }, group_by: { field: 'c__severity', bucket: 'month' } }),
  ])
  const codes = bad.errors.map((e) => e.code)
  for (const c of ['REPORT_MEASURE_TYPE', 'REPORT_MEASURE_FIELD', 'REPORT_CHART', 'REPORT_BUCKET']) assert.ok(codes.includes(c), `${c} in ${codes}`)
  const { plan } = publish('Incident reports', [
    R('c__by_severity', { measure: { agg: 'count' }, group_by: { field: 'c__severity' } }),
    R('c__cost_by_month', { measure: { agg: 'sum', field: 'c__cost' }, group_by: { field: 'created_at', bucket: 'month' }, chart: 'table' }),
    R('c__high_cost', { measure: { agg: 'sum', field: 'c__cost' }, filter: "c__severity = 'high'", chart: 'number' }),
  ])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const sev = reports.runReport(o, 'c__by_severity', {})
  assert.deepEqual(sev.rows.map((x) => [x.label, x.value]), [['High', 1], ['Low', 2]])
  assert.equal(sev.count, 3)
  assert.equal(reports.runReport(o, 'c__high_cost', {}).total, 2500.5)
  const month = reports.runReport(o, 'c__cost_by_month', {})
  assert.equal(month.rows.length, 1)
  assert.equal(month.rows[0].value, 4000.5)
  assert.ok(month.currency)
  // A field officer's dashboard counts only their own records.
  const theirs = actorStore.run(fo1, () => reports.runReport(o, 'c__by_severity', {}))
  assert.equal(theirs.count, 2)
  // The date range applies to the report's date (created, by default).
  assert.equal(reports.runReport(o, 'c__by_severity', { from: '2099-01-01' }).count, 0)
  expectCode(() => reports.runReport(o, 'c__by_severity', { from: '2026-12-31', to: '2026-01-01' }), 'BAD_RANGE')
  // The Studio previews a report before it is published.
  const preview = reports.previewReport(R('c__draft', { measure: { agg: 'avg', field: 'c__cost' }, chart: 'number' }), {})
  assert.equal(preview.total, Math.round((4000.5 / 2) * 100) / 100)
  assert.equal(reports.listReports().reports.length, 3)
})

test('Publishing rules: review before publishing by another admin, stale approvals, change freezes, rollbacks still work', async () => {
  const gov = await import('../server/platform/governance.ts')
  const ntf = await import('../server/platform/notifications.ts')
  const auth = await import('../server/platform/auth.ts')
  const mk = (username) => ({ id: auth.insertUser({ tenant: 'tnt_demo', username, name: username, role: 'org_admin', password: 'Password-123' }), name: username, role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null })
  const a1 = mk('gov.admin1')
  const a2 = mk('gov.admin2')
  const as = (a, fn) => actorStore.run(a, fn)
  const field = (label) => ({ type: 'field', object: 'c__incident', api_name: 'c__reviewed_note', label, datatype: 'text', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false })
  as(a1, () => gov.setPolicy({ require_review: true }))
  const stageNote = (label) => as(a1, () => { const id = reg.openChangeset(`Note: ${label}`, 'studio'); reg.stageComponent(id, field(label)); return id })
  const applyAs = (a, id) => as(a, () => { const plan = reg.computePlan(id); return reg.applyChangeset(id, plan.plan_hash, plan.warnings.map((w) => w.id)) })

  const id = stageNote('Note')
  expectCode(() => applyAs(a1, id), 'REVIEW_REQUIRED')
  as(a1, () => gov.requestReview(id, 'Adds a note field'))
  assert.ok(as(a2, () => ntf.inbox({})).messages.some((m) => m.title === 'Review asked: Note: Note' && m.link === `/studio/changesets/${id}`))
  expectCode(() => as(a1, () => gov.decideReview(id, 'approve', null)), 'REVIEW_OWN_CHANGE')
  expectCode(() => as(a2, () => gov.decideReview(id, 'changes', '')), 'VALIDATION_FAILED')
  const view = as(a2, () => gov.decideReview(id, 'approve', 'Looks right'))
  assert.equal(view.review.status, 'approved')
  assert.equal(view.review.current, true)
  // An edit after the approval needs a new review.
  as(a1, () => reg.stageComponent(id, field('Reviewed note')))
  expectCode(() => applyAs(a1, id), 'REVIEW_REQUIRED')
  as(a1, () => gov.requestReview(id, null))
  as(a2, () => gov.decideReview(id, 'approve', null))
  assert.ok(as(a1, () => ntf.inbox({})).messages.some((m) => m.title === 'Approved: Note: Note'))
  as(a2, () => gov.addComment(id, 'Publish after lunch.'))
  assert.deepEqual(as(a1, () => gov.reviewView(id)).comments.map((c) => c.kind), ['requested', 'approved', 'requested', 'approved', 'comment'])
  assert.ok(applyAs(a1, id).snapshot_seq > 0)

  // A freeze holds everything but rollbacks; it needs a reason and a future end.
  expectCode(() => as(a1, () => gov.setPolicy({ require_review: false, freeze_until: '2020-01-01T00:00:00Z', freeze_reason: 'Old' })), 'VALIDATION_FAILED')
  expectCode(() => as(a1, () => gov.setPolicy({ require_review: false, freeze_until: new Date(Date.now() + 3_600_000).toISOString() })), 'VALIDATION_FAILED')
  as(a1, () => gov.setPolicy({ require_review: false, freeze_until: new Date(Date.now() + 3_600_000).toISOString(), freeze_reason: 'Month-end close' }))
  const id2 = stageNote('Frozen note')
  expectCode(() => applyAs(a1, id2), 'CHANGE_FREEZE')
  const rb = as(a1, () => reg.createRollback(id))
  assert.ok(applyAs(a1, rb).snapshot_seq > 0)
  as(a1, () => gov.setPolicy({ require_review: false }))
  assert.ok(reg.auditLog(50).some((e) => e.action === 'governance.policy_changed'))
  assert.ok(reg.auditLog(50).some((e) => e.action === 'changeset.review_approved'))
})

test('Finance: MITHRA finance issues per-user invoices, records payments and suspends non-payers; the dashboard and assistant say why', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { platformDb } = await import('../server/platform/db.ts')
  const finance = await import('../server/platform/finance.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  const prev = process.env.AI_PROVIDER
  process.env.AI_PROVIDER = 'none'
  try {
    const ops = (await call('POST', '/auth/login', { username: 'ops', password: 'operator pass' })).body.token
    // Operators add finance staff; finance signs in to the Console.
    assert.equal((await call('POST', '/operator/staff', { name: 'Farah', username: 'farah', password: 'finance pass', role: 'billing' }, ops)).status, 201)
    const fl = await call('POST', '/auth/login', { username: 'farah', password: 'finance pass', portal: 'console' })
    assert.equal(fl.body.user.role, 'billing', JSON.stringify(fl.body))
    const fin = fl.body.token
    // Finance reads accounts and runs billing; plans, customers, admins and staff stay with operators; no customer data.
    assert.equal((await call('GET', '/operator/overview', null, fin)).status, 200)
    assert.equal((await call('PATCH', '/operator/plans/starter', { label: 'X', definition: {}, reason: 'test' }, fin)).status, 403)
    assert.equal((await call('POST', '/operator/tenants', { name: 'X' }, fin)).status, 403)
    assert.equal((await call('GET', '/operator/staff', null, fin)).status, 403)
    assert.equal((await call('GET', '/metadata/snapshot', null, fin)).body.code, 'OPERATOR_NO_CUSTOMER_DATA')

    // A paying customer with two full users.
    const made = await call('POST', '/operator/tenants', { name: 'Nila Couriers', plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: 'Nila', username: 'nila', password: 'customer pass' }, reason: 'Order signed' }, ops)
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const nid = made.body.account.tenant.id
    const nila = (await call('POST', '/auth/login', { username: 'nila', password: 'customer pass' })).body.token
    assert.equal((await call('POST', '/auth/users', { username: 'nila.mgr', name: 'Mani', role: 'branch_manager', password: 'manager pass' }, nila)).status, 201)
    const bill = (await call('GET', '/account', null, nila)).body.bill
    assert.equal(bill.lines[0].users, 2)

    // Invoices for this month: one per paying customer, from its bill; issuing again changes nothing.
    const issued = await call('POST', '/operator/invoices/issue', {}, fin)
    assert.equal(issued.status, 201)
    const mine = issued.body.issued.find((i) => i.tenant_id === nid)
    assert.equal(mine.amount, bill.total)
    assert.ok(issued.body.skipped.some((x) => x.why === 'On trial' || x.why === 'Suspended'))
    assert.ok((await call('POST', '/operator/invoices/issue', {}, fin)).body.skipped.some((x) => x.tenant_id === nid && x.why.startsWith('Already invoiced')))
    const inv = (await call('GET', '/operator/invoices?status=due', null, fin)).body.invoices.find((i) => i.tenant_id === nid)
    assert.equal(inv.number, mine.number)

    // 20 days past due: the dashboard suggests suspension, with the facts; the assistant answers from the same rules.
    const past = new Date(Date.now() + 5.5 * 3_600_000 - 20 * 86_400_000).toISOString().slice(0, 10)
    platformDb().prepare('UPDATE invoice SET due_on = ? WHERE invoice_id = ?').run(past, inv.invoice_id)
    const dash = (await call('GET', '/operator/dashboard', null, fin)).body
    const hint = dash.insights.find((i) => i.id === `suspend-${nid}`)
    assert.ok(hint && hint.severity === 'high' && hint.why.includes(inv.number) && hint.why.includes('20 days'), JSON.stringify(dash.insights))
    assert.ok(dash.invoices.overdue.count >= 1)
    const ans = (await call('POST', '/operator/assistant/ask', { question: 'Whom should we suspend?' }, fin)).body.answer
    assert.equal(ans.source, 'rules')
    assert.ok(ans.customers.some((c) => c.id === nid) && ans.lines.join(' ').includes(inv.number))
    assert.match(ans.note, /No AI provider/)
    assert.ok((await call('POST', '/operator/assistant/ask', { question: 'How is Nila Couriers doing?' }, fin)).body.answer.lines[0].startsWith('Nila Couriers'))
    assert.equal(finance.ruleAnswer('hello', { month: '2026-12', today: '2026-12-24', customers: [], invoices: [] }).lines.at(-1).startsWith('You can ask'), true)

    // Finance suspends for non-payment: everyone is signed out and sign-in is refused with the reason.
    assert.equal((await call('POST', `/operator/tenants/${nid}/suspend`, { reason: `Invoice ${inv.number} unpaid` }, fin)).status, 200)
    assert.equal((await call('GET', '/auth/me', null, nila)).status, 401)
    const refused = await call('POST', '/auth/login', { username: 'nila', password: 'customer pass' })
    assert.equal(refused.body.code, 'ACCOUNT_SUSPENDED')
    assert.match(refused.body.message, new RegExp(inv.number))

    // The payment arrives: recorded with its reference (not in the future, only once), then access is restored.
    const tomorrow = new Date(Date.now() + 5.5 * 3_600_000 + 86_400_000).toISOString().slice(0, 10)
    assert.equal((await call('POST', `/operator/invoices/${inv.invoice_id}/paid`, { paid_on: tomorrow, reference: 'UTR 1' }, fin)).status, 422)
    const paid = await call('POST', `/operator/invoices/${inv.invoice_id}/paid`, { paid_on: past, reference: 'UTR 402118' }, fin)
    assert.equal(paid.body.invoice.status, 'paid')
    assert.equal(paid.body.invoice.overdue_days, 0)
    assert.equal((await call('POST', `/operator/invoices/${inv.invoice_id}/paid`, { paid_on: past, reference: 'again' }, fin)).body.code, 'INVOICE_CLOSED')
    assert.ok((await call('GET', '/operator/dashboard', null, fin)).body.insights.some((i) => i.id === `restore-${nid}`))
    assert.equal((await call('POST', `/operator/tenants/${nid}/restore`, { reason: 'Paid, UTR 402118' }, fin)).status, 200)
    const back = (await call('POST', '/auth/login', { username: 'nila', password: 'customer pass' })).body.token
    // The customer sees its invoice and every finance action in its own audit log.
    const acct = (await call('GET', '/account', null, back)).body
    assert.equal(acct.invoices[0].status, 'paid')
    assert.equal(acct.invoices[0].payment_ref, 'UTR 402118')
    const actions = (await call('GET', '/metadata/audit', null, back)).body.entries.map((e) => e.action)
    for (const a of ['operator.invoice.issued', 'operator.invoice.paid', 'operator.tenant.changed']) assert.ok(actions.includes(a), a)

    // Switched-off staff cannot sign in; an operator cannot switch themselves off.
    const staff = (await call('GET', '/operator/staff', null, ops)).body.staff
    assert.equal((await call('PATCH', `/operator/staff/${staff.find((x) => x.username === 'ops').id}`, { active: false }, ops)).body.code, 'NOT_YOURSELF')
    assert.equal((await call('PATCH', `/operator/staff/${staff.find((x) => x.username === 'farah').id}`, { active: false }, ops)).status, 200)
    assert.equal((await call('POST', '/auth/login', { username: 'farah', password: 'finance pass' })).body.code, 'USER_INACTIVE')
  } finally {
    if (prev === undefined) delete process.env.AI_PROVIDER
    else process.env.AI_PROVIDER = prev
    server.close()
  }
})

test('Online payment (Razorpay): checkout is paid only with a valid signature; payment links and signed webhooks pay invoices once; late payments are flagged for refund', async () => {
  const express = (await import('express')).default
  const http = await import('node:http')
  const { createHmac } = await import('node:crypto')
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { razorpayWebhook } = await import('../server/platform/payments.ts')
  // A stand-in for api.razorpay.com that records what MITHRA sends.
  const seen = []
  let n = 0
  const gw = http.createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : {}
      seen.push({ path: req.url, auth: req.headers.authorization, body })
      n += 1
      res.setHeader('Content-Type', 'application/json')
      if (req.url === '/v1/orders') return res.end(JSON.stringify({ id: `order_T${n}`, entity: 'order', amount: body.amount, currency: body.currency, receipt: body.receipt, status: 'created' }))
      if (req.url === '/v1/payment_links') return res.end(JSON.stringify({ id: `plink_T${n}`, short_url: `https://rzp.io/i/T${n}`, status: 'created', reference_id: body.reference_id }))
      if (/^\/v1\/payment_links\/[^/]+\/cancel$/.test(req.url)) return res.end(JSON.stringify({ status: 'cancelled' }))
      res.statusCode = 404
      res.end(JSON.stringify({ error: { description: 'not found' } }))
    })
  })
  await new Promise((r) => gw.listen(0, '127.0.0.1', r))
  const app = express()
  app.post('/api/v1/webhooks/razorpay', express.raw({ type: '*/*' }), razorpayWebhook)
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  const SECRET = 'test key secret'
  const HOOK = 'test webhook secret'
  const hook = async (event, eventId, secret = HOOK) => {
    const raw = JSON.stringify(event)
    const r = await fetch(`${base}/webhooks/razorpay`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Razorpay-Signature': createHmac('sha256', secret).update(raw).digest('hex'), 'X-Razorpay-Event-Id': eventId }, body: raw })
    return { status: r.status, body: await r.json() }
  }
  const keys = ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET', 'RAZORPAY_API_BASE']
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]))
  for (const k of keys) delete process.env[k]
  try {
    const ops = (await call('POST', '/auth/login', { username: 'ops', password: 'operator pass' })).body.token
    const customer = async (name, user) => {
      const made = await call('POST', '/operator/tenants', { name, plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: `${name} admin`, username: user, password: 'customer pass', email: `${user}@example.com` }, reason: 'Order signed' }, ops)
      assert.equal(made.status, 201, JSON.stringify(made.body))
      return { id: made.body.account.tenant.id, token: (await call('POST', '/auth/login', { username: user, password: 'customer pass' })).body.token }
    }
    const a = await customer('Ganga Freight', 'ganga')
    const b = await customer('Yamuna Field', 'yamuna')
    const c = await customer('Kaveri Agents', 'kaveri')
    await call('POST', '/operator/invoices/issue', {}, ops)
    const due = (await call('GET', '/operator/invoices?status=due', null, ops)).body.invoices
    const invOf = (t) => due.find((i) => i.tenant_id === t.id)
    const [ia, ib, ic] = [invOf(a), invOf(b), invOf(c)]
    assert.ok(ia && ib && ic)

    // Without keys there is no online payment, and the screens say so.
    assert.equal((await call('GET', '/account', null, a.token)).body.payments.online, false)
    assert.equal((await call('POST', `/account/invoices/${ia.invoice_id}/checkout`, {}, a.token)).body.code, 'PAYMENTS_OFF')

    process.env.RAZORPAY_KEY_ID = 'rzp_test_MITHRA'
    process.env.RAZORPAY_KEY_SECRET = SECRET
    process.env.RAZORPAY_WEBHOOK_SECRET = HOOK
    process.env.RAZORPAY_API_BASE = `http://127.0.0.1:${gw.address().port}`
    assert.deepEqual((await call('GET', '/account', null, a.token)).body.payments, { online: true, gateway: 'Razorpay', mode: 'test', webhook: true })

    // Checkout: the server makes the order (in paise, with its key secret) and gives the browser only the key id.
    const co = await call('POST', `/account/invoices/${ia.invoice_id}/checkout`, {}, a.token)
    assert.equal(co.status, 201, JSON.stringify(co.body))
    assert.equal(co.body.checkout.key_id, 'rzp_test_MITHRA')
    assert.equal(co.body.checkout.amount, ia.amount * 100)
    assert.ok(!JSON.stringify(co.body).includes(SECRET))
    const order = seen.find((s) => s.path === '/v1/orders')
    assert.equal(order.auth, `Basic ${Buffer.from(`rzp_test_MITHRA:${SECRET}`).toString('base64')}`)
    assert.ok(order.body.receipt.length <= 40)
    // Another customer cannot pay (or see) this invoice.
    assert.equal((await call('POST', `/account/invoices/${ia.invoice_id}/checkout`, {}, b.token)).body.code, 'INVOICE_NOT_FOUND')
    const orderId = co.body.checkout.order_id
    const forged = await call('POST', `/account/invoices/${ia.invoice_id}/checkout/verify`, { razorpay_order_id: orderId, razorpay_payment_id: 'pay_A1', razorpay_signature: createHmac('sha256', 'wrong').update(`${orderId}|pay_A1`).digest('hex') }, a.token)
    assert.equal(forged.body.code, 'BAD_SIGNATURE')
    const ok = await call('POST', `/account/invoices/${ia.invoice_id}/checkout/verify`, { razorpay_order_id: orderId, razorpay_payment_id: 'pay_A1', razorpay_signature: createHmac('sha256', SECRET).update(`${orderId}|pay_A1`).digest('hex') }, a.token)
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.deepEqual(ok.body.invoice, { number: ia.number, status: 'paid', payment_ref: 'Razorpay pay_A1' })
    // The same payment arriving by webhook as well changes nothing.
    assert.equal((await hook({ event: 'order.paid', payload: { order: { entity: { id: orderId } }, payment: { entity: { id: 'pay_A1', amount: ia.amount * 100, order_id: orderId } } } }, 'evt_A')).status, 200)
    assert.equal((await call('POST', `/account/invoices/${ia.invoice_id}/checkout`, {}, a.token)).body.code, 'INVOICE_CLOSED')

    // Finance sends a payment link (Razorpay e-mails the admin); asking again returns the same link.
    const link = await call('POST', `/operator/invoices/${ib.invoice_id}/payment-link`, { notify: true }, ops)
    assert.equal(link.status, 201, JSON.stringify(link.body))
    assert.match(link.body.short_url, /^https:\/\/rzp\.io\//)
    assert.deepEqual(link.body.notified, { email: true, sms: false })
    const sent = seen.find((s) => s.path === '/v1/payment_links').body
    assert.equal(sent.amount, ib.amount * 100)
    assert.equal(sent.customer.email, 'yamuna@example.com')
    assert.equal(sent.accept_partial, false)
    assert.equal((await call('POST', `/operator/invoices/${ib.invoice_id}/payment-link`, {}, ops)).body.short_url, link.body.short_url)
    assert.equal(link.body.invoice.payment_link.short_url, link.body.short_url)
    // It works while the account is suspended: the signed webhook pays the invoice, once.
    assert.equal((await call('POST', `/operator/tenants/${b.id}/suspend`, { reason: 'Unpaid' }, ops)).status, 200)
    const plink = link.body.short_url.split('/').pop()
    const paidEvent = { event: 'payment_link.paid', payload: { payment_link: { entity: { id: `plink_${plink}`, reference_id: sent.reference_id, status: 'paid' } }, payment: { entity: { id: 'pay_B1', amount: ib.amount * 100 } } } }
    assert.equal((await hook(paidEvent, 'evt_B', 'not the secret')).status, 400)
    assert.deepEqual((await hook(paidEvent, 'evt_B')).body, { ok: true })
    assert.equal((await hook(paidEvent, 'evt_B')).body.duplicate, true)
    const bInv = (await call('GET', '/operator/invoices?status=paid', null, ops)).body.invoices.find((i) => i.invoice_id === ib.invoice_id)
    assert.equal(bInv.payment_ref, 'Razorpay pay_B1')
    assert.equal(bInv.closed_by, 'Razorpay (online payment)')
    assert.ok((await call('GET', '/operator/dashboard', null, ops)).body.insights.some((i) => i.id === `restore-${b.id}`))

    // A link paid after its invoice was voided is kept and flagged for a refund, until finance resolves it.
    const cl = await call('POST', `/operator/invoices/${ic.invoice_id}/payment-link`, { notify: false }, ops)
    assert.deepEqual(cl.body.notified, { email: false, sms: false })
    assert.equal((await call('POST', `/operator/invoices/${ic.invoice_id}/void`, { reason: 'Raised in error' }, ops)).status, 200)
    for (let i = 0; i < 50 && !seen.some((s) => s.path === `/v1/payment_links/plink_${cl.body.short_url.split('/').pop()}/cancel`); i++) await new Promise((r) => setTimeout(r, 20))
    assert.ok(seen.some((s) => s.path === `/v1/payment_links/plink_${cl.body.short_url.split('/').pop()}/cancel`))
    await hook({ event: 'payment_link.paid', payload: { payment_link: { entity: { id: `plink_${cl.body.short_url.split('/').pop()}` } }, payment: { entity: { id: 'pay_C1', amount: ic.amount * 100 } } } }, 'evt_C')
    const list = (await call('GET', '/operator/invoices', null, ops)).body
    const refund = list.to_refund.find((x) => x.gateway_payment === 'pay_C1')
    assert.ok(refund && /voided|void/.test(refund.note), JSON.stringify(list.to_refund))
    assert.equal(list.invoices.find((i) => i.invoice_id === ic.invoice_id).status, 'void')
    assert.ok((await call('GET', '/operator/dashboard', null, ops)).body.insights.some((i) => i.id === `refund-${refund.id}`))
    assert.equal((await call('POST', `/operator/payments/${refund.id}/resolve`, { reason: 'Refunded in Razorpay, rfnd_1' }, ops)).status, 200)
    assert.ok(!(await call('GET', '/operator/invoices', null, ops)).body.to_refund.some((x) => x.id === refund.id))
    // Unknown events and payments that are not MITHRA's are acknowledged and ignored.
    assert.equal((await hook({ event: 'payment.authorized', payload: {} }, 'evt_D')).body.ignored, true)
  } finally {
    for (const k of keys) if (prev[k] === undefined) delete process.env[k]
    else process.env[k] = prev[k]
    server.close()
    gw.close()
  }
})

test('GST tax invoices: checked GSTINs, CGST+SGST or IGST by place of supply, numbers within the financial year, and a PDF for staff and the customer', async () => {
  const gst = await import('../shared/gst.ts')
  // The rules on their own.
  assert.equal(gst.gstinProblem('27AAPFU0939F1ZV'), null)
  assert.equal(gst.gstinProblem('29AAGCB7383J1Z4'), null)
  assert.match(gst.gstinProblem('29AAGCB7383J1Z5'), /does not match/)
  assert.match(gst.gstinProblem('25AAGCB7383J1Z4'), /not a GST state code/)
  assert.match(gst.gstinProblem('29AAGCB7383'), /15 characters/)
  assert.deepEqual(gst.taxSplit(1200, 18, '29', '29'), { taxable: 1200, cgst: 108, sgst: 108, igst: 0, total: 1416, rate: 18, intra: true })
  assert.deepEqual(gst.taxSplit(1200, 18, '29', '33'), { taxable: 1200, cgst: 0, sgst: 0, igst: 216, total: 1416, rate: 18, intra: false })
  assert.equal(gst.taxSplit(650, 18, '29', '29').cgst, 59)
  assert.equal(gst.financialYear('2027-03-31'), '26-27')
  assert.equal(gst.financialYear('2027-04-01'), '27-28')
  assert.equal(gst.rupeesInWords(1416), 'Rupees One Thousand Four Hundred Sixteen Only')
  assert.equal(gst.rupeesInWords(12345678), 'Rupees One Crore Twenty Three Lakh Forty Five Thousand Six Hundred Seventy Eight Only')

  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const type = r.headers.get('content-type') ?? ''
    return { status: r.status, type, disposition: r.headers.get('content-disposition'), body: type.includes('json') ? await r.json() : Buffer.from(await r.arrayBuffer()) }
  }
  try {
    const ops = (await call('POST', '/auth/login', { username: 'ops', password: 'operator pass' })).body.token
    await call('POST', '/operator/staff', { name: 'Gita', username: 'gita', password: 'finance pass', role: 'billing' }, ops)
    const fin = (await call('POST', '/auth/login', { username: 'gita', password: 'finance pass', portal: 'console' })).body.token
    const customer = async (name, user) => {
      const made = await call('POST', '/operator/tenants', { name, plan_id: 'starter', modules: ['last-mile-delivery'], status: 'active', admin: { name: `${name} admin`, username: user, password: 'customer pass' }, reason: 'Order signed' }, ops)
      assert.equal(made.status, 201, JSON.stringify(made.body))
      return { id: made.body.account.tenant.id, token: (await call('POST', '/auth/login', { username: user, password: 'customer pass' })).body.token }
    }
    const tn = await customer('Chola Logistics', 'chola')
    const ka = await customer('Hoysala Services', 'hoysala')
    const none = await customer('Pallava Agents', 'pallava')

    // MITHRA's GST details: checked, and only operators change them.
    const supplier = { legal_name: 'MITHRA Field Platforms Pvt Ltd', gstin: '29AAGCB7383J1Z4', address: '12 MG Road, Bengaluru', pin: '560001', sac: '998315', rate: 18, prefix: 'mw', bank: { account_name: 'MITHRA Field Platforms Pvt Ltd', account_number: '50200012345678', ifsc: 'HDFC0001234' } }
    const bad = await call('PUT', '/operator/settings/tax', { ...supplier, gstin: '29AAGCB7383J1Z5', prefix: 'TOOLONG' }, ops)
    assert.equal(bad.status, 422)
    assert.ok(bad.body.issues.some((i) => i.path === 'gstin') && bad.body.issues.some((i) => i.path === 'prefix'), JSON.stringify(bad.body.issues))
    assert.equal((await call('PUT', '/operator/settings/tax', supplier, fin)).status, 403)
    const saved = await call('PUT', '/operator/settings/tax', supplier, ops)
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    assert.equal(saved.body.supplier.state, '29')
    assert.equal(saved.body.supplier.prefix, 'MW')
    assert.deepEqual((await call('GET', '/operator/settings/tax', null, fin)).body.tax, { gst: true, rate: 18, supplier_state: '29' })

    // Customers' billing details: the GSTIN decides the state; a state that disagrees is refused.
    const tnGstin = `33AAACT2727Q1Z${gst.gstinCheckChar('33AAACT2727Q1Z')}`
    assert.equal((await call('PUT', '/account/billing', { legal_name: 'Chola Logistics LLP', gstin: tnGstin, address: '4 Anna Salai, Chennai', state: '29' }, tn.token)).body.issues[0].path, 'state')
    assert.equal((await call('PUT', '/account/billing', { legal_name: 'Chola Logistics LLP', gstin: tnGstin.toLowerCase(), address: '4 Anna Salai, Chennai', pin: '600002' }, tn.token)).body.billing.state, '33')
    assert.equal((await call('PUT', `/operator/tenants/${ka.id}/billing`, { legal_name: 'Hoysala Services', address: '8 Residency Road, Bengaluru', state: '29' }, fin)).status, 200)
    assert.equal((await call('PUT', '/account/billing', { legal_name: 'Pallava Agents', address: 'Somewhere far' }, none.token)).body.issues[0].path, 'state')
    const acct = (await call('GET', '/account', null, tn.token)).body
    assert.equal(acct.tax.gst, true)
    assert.equal(acct.billing.gstin, tnGstin)
    assert.ok((await call('GET', '/operator/dashboard', null, fin)).body.insights.some((i) => i.id === `billing-${none.id}`))

    // Issue: plan prices are before GST; IGST to Tamil Nadu, CGST + SGST within Karnataka; numbers run on in the year.
    const issued = (await call('POST', '/operator/invoices/issue', {}, fin)).body.issued
    const byTenant = (t) => issued.find((i) => i.tenant_id === t.id)
    // An earlier test changes the Starter price, so the bill is read back rather than assumed.
    const billOf = async (t) => (await call('GET', '/account', null, t.token)).body.bill.total
    const B = await billOf(tn)
    const half = Math.round((B * 18) / 200)
    const full = Math.round((B * 18) / 100)
    for (const t of [tn, ka, none]) assert.equal(await billOf(t), B)
    assert.equal(byTenant(tn).amount, B + full)
    assert.equal(byTenant(ka).amount, B + 2 * half)
    assert.equal(byTenant(none).amount, B + 2 * half)
    const fy = gst.financialYear(new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10))
    const numbers = [tn, ka, none].map((t) => byTenant(t).number).sort()
    assert.deepEqual(numbers, [1, 2, 3].map((n) => `MW/${fy}/000${n}`))
    assert.ok(numbers.every((n) => n.length <= 16))
    const all = (await call('GET', '/operator/invoices', null, fin)).body.invoices
    const inv = (t) => all.find((i) => i.tenant_id === t.id && i.number.startsWith('MW/'))
    assert.deepEqual([inv(tn).taxable, inv(tn).igst, inv(tn).cgst, inv(tn).place_of_supply], [B, full, 0, '33'])
    assert.deepEqual([inv(ka).cgst, inv(ka).sgst, inv(ka).igst, inv(ka).place_of_supply], [half, half, 0, '29'])
    // No billing details: taxed in MITHRA's own state.
    assert.deepEqual([inv(none).cgst, inv(none).place_of_supply], [half, '29'])
    // Details changed later do not change an issued invoice.
    await call('PUT', '/account/billing', { legal_name: 'Chola Renamed', gstin: tnGstin, address: 'New address' }, tn.token)
    assert.equal(JSON.parse((await call('GET', '/operator/invoices', null, fin)).body.invoices.find((i) => i.invoice_id === inv(tn).invoice_id).recipient).legal_name, 'Chola Logistics LLP')

    // The PDF: for staff, and for the customer's own invoices only.
    const pdf = await call('GET', `/operator/invoices/${inv(tn).invoice_id}/pdf`, null, fin)
    assert.equal(pdf.status, 200)
    assert.equal(pdf.type, 'application/pdf')
    assert.match(pdf.disposition, /MW-\d\d-\d\d-0001\.pdf|MW-\d\d-\d\d-000\d\.pdf/)
    assert.equal(pdf.body.subarray(0, 5).toString(), '%PDF-')
    assert.ok(pdf.body.toString('latin1').includes(`Tax invoice ${inv(tn).number}`))
    assert.equal((await call('GET', `/account/invoices/${inv(tn).invoice_id}/pdf`, null, tn.token)).type, 'application/pdf')
    assert.equal((await call('GET', `/account/invoices/${inv(tn).invoice_id}/pdf`, null, ka.token)).body.code, 'INVOICE_NOT_FOUND')
    // An invoice from before the GST details were set prints as a plain invoice.
    const old = all.find((i) => !i.number.startsWith('MW/'))
    assert.ok(old)
    assert.ok((await call('GET', `/operator/invoices/${old.invoice_id}/pdf`, null, fin)).body.toString('latin1').includes(`Invoice ${old.number}`))
  } finally {
    server.close()
  }
})

test('Photo storage: the plan allowance is a hard limit, and abandoned uploads are cleared', async () => {
  const files = await import('../server/platform/files.ts')
  const billing = await import('../server/platform/billing.ts')
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(64)])
  const plan = billing.planById('enterprise')
  const setStorage = (mb) => platformDb().prepare('UPDATE plan SET definition = ? WHERE plan_id = ?').run(JSON.stringify({ ...plan.definition, storage_mb: mb }), 'enterprise')
  setStorage(0)
  expectCode(() => files.saveFile(png, { kind: 'photo' }), 'STORAGE_FULL')
  setStorage(null)
  const kept = files.saveFile(png, { kind: 'signature' }).file_id
  const left = files.saveFile(png, { kind: 'photo' }).file_id
  data.createRecord('c__evidence_check', { c__name: 'keeps', c__shots: [files.saveFile(png, { kind: 'photo', lat: '12.9', lng: '77.5' }).file_id, files.saveFile(png, { kind: 'photo', lat: '12.9', lng: '77.5' }).file_id], c__sign: kept })
  const used = billing.accountSummary('tnt_demo').storage
  assert.ok(used.used_bytes > 0 && used.limit_bytes === null && used.files > 0)
  platformDb().prepare("UPDATE rec_file SET uploaded_at = '2020-01-01T00:00:00Z' WHERE tenant_id = 'tnt_demo'").run()
  const gone = files.sweepOrphanFiles()
  assert.ok(gone >= 1)
  expectCode(() => files.fileInfo(left), 'FILE_NOT_FOUND')
  assert.equal(files.fileInfo(kept).kind, 'signature')
  platformDb().prepare('UPDATE plan SET definition = ? WHERE plan_id = ?').run(JSON.stringify(plan.definition), 'enterprise')
})

test('Channels: Web Push is encrypted to RFC 8291 and signed (VAPID), sent only to push services; preferences, quiet hours, digests and retries decide the rest', async () => {
  const crypto = await import('node:crypto')
  const http = await import('node:http')
  const auth = await import('../server/platform/auth.ts')
  const ntf = await import('../server/platform/notifications.ts')
  const ch = await import('../server/platform/channels.ts')
  const b64u = (b) => Buffer.from(b).toString('base64url')
  // A browser: its own key pair and auth secret. The test decrypts what the server sends, as a browser would.
  const ua = crypto.createECDH('prime256v1')
  ua.generateKeys()
  const uaAuth = crypto.randomBytes(16)
  const decrypt = (buf) => {
    const salt = buf.subarray(0, 16)
    assert.equal(buf.readUInt32BE(16), 4096)
    const idlen = buf[20]
    const asPub = buf.subarray(21, 21 + idlen)
    const ct = buf.subarray(21 + idlen)
    const secret = ua.computeSecret(asPub)
    const ikm = Buffer.from(crypto.hkdfSync('sha256', secret, uaAuth, Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPub]), 32))
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
    const dec = crypto.createDecipheriv('aes-128-gcm', cek, nonce)
    dec.setAuthTag(ct.subarray(ct.length - 16))
    const plain = Buffer.concat([dec.update(ct.subarray(0, ct.length - 16)), dec.final()])
    assert.equal(plain[plain.length - 1], 2, 'last-record delimiter')
    return plain.subarray(0, plain.length - 1).toString()
  }
  assert.equal(decrypt(ch.encryptPush(Buffer.from('hello'), b64u(ua.getPublicKey()), b64u(uaAuth))), 'hello')

  // A push service on this computer: /ok accepts, /gone says the device unsubscribed, /flaky fails.
  const got = []
  const server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => {
      got.push({ path: req.url, headers: req.headers, body: Buffer.concat(parts) })
      res.statusCode = req.url === '/ok' ? 201 : req.url === '/gone' ? 410 : 500
      res.end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const host = `127.0.0.1:${server.address().port}`
  Object.assign(process.env, { EMAIL_PROVIDER: 'log', SMS_PROVIDER: 'log', VAPID_SUBJECT: 'mailto:ops@example.com', PUSH_ALLOWED_HOSTS: host })
  try {
    assert.equal(ch.allowedEndpoint('https://fcm.googleapis.com/fcm/send/abc'), true)
    assert.equal(ch.allowedEndpoint('https://fcm.googleapis.com.evil.example/x'), false)
    assert.equal(ch.allowedEndpoint('http://fcm.googleapis.com/x'), false)
    assert.equal(ch.allowedEndpoint('http://169.254.169.254/latest'), false)

    const id = auth.insertUser({ tenant: 'tnt_demo', username: 'ch.manager', name: 'Channel manager', role: 'branch_manager', password: 'Password-123', email: 'ch.manager@example.com', phone: '9123456780' })
    const me = { id, name: 'Channel manager', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
    const as = (fn) => actorStore.run(me, fn)
    const keys = { p256dh: b64u(ua.getPublicKey()), auth: b64u(uaAuth) }
    as(() => {
      expectCode(() => ch.subscribe({ endpoint: 'https://evil.example/push', keys }, 'test'), 'VALIDATION_FAILED')
      ch.subscribe({ endpoint: `http://${host}/ok`, keys }, 'test')
      ch.setPreferences({ channels: { push: 'all', email: 'all', sms: 'urgent', whatsapp: 'off' }, quiet: null, digest_hour: null })
    })
    const rows = (source) => platformDb().prepare('SELECT channel, status, due_at, attempts, provider, error FROM ntf_outbox WHERE source = ? ORDER BY channel').all(source)

    // Normal message: e-mail and push; SMS is urgent-only; WhatsApp is off.
    const sent = ntf.deliver([id], { title: 'Hello', body: 'A normal message', urgency: 'normal', source: 'test:ch1', channels: ['email', 'sms', 'whatsapp', 'push'] })
    assert.equal(sent.queued, 2)
    assert.deepEqual(rows('test:ch1').map((r) => r.channel), ['email', 'push'])
    // A message whose template does not name a channel stays in the inbox.
    assert.equal(ntf.deliver([id], { title: 'Inbox only', body: 'x', urgency: 'normal', source: 'test:ch0' }).queued, 0)
    await ch.runOutbox()
    assert.deepEqual(rows('test:ch1').map((r) => [r.status, r.provider]), [['sent', 'log'], ['sent', 'webpush']])
    const push = got.find((g) => g.path === '/ok')
    assert.equal(push.headers['content-encoding'], 'aes128gcm')
    const payload = JSON.parse(decrypt(push.body))
    assert.equal(payload.title, 'Hello')
    // The VAPID token is an ES256 JWT for the push service's origin, signed with the server's key.
    const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(push.headers.authorization)
    const [h, c, s] = t.split('.')
    const claims = JSON.parse(Buffer.from(c, 'base64url'))
    assert.equal(claims.aud, `http://${host}`)
    assert.equal(claims.sub, 'mailto:ops@example.com')
    const raw = Buffer.from(k, 'base64url')
    const pub = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33)) }, format: 'jwk' })
    assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(s, 'base64url')))

    // Quiet hours 22:00–07:00 India time: a normal message at 22:30 waits until 07:00; an urgent one does not.
    as(() => ch.setPreferences({ channels: { push: 'off', email: 'all', sms: 'urgent', whatsapp: 'off' }, quiet: { from: '22:00', to: '07:00' }, digest_hour: null }))
    const night = Date.parse('2026-12-23T17:00:00Z')
    ch.queueExternal(id, ['email', 'sms'], { messageId: 'm1', title: 'Late', body: 'x', urgency: 'normal', source: 'test:quiet', link: null }, night)
    ch.queueExternal(id, ['email', 'sms'], { messageId: 'm2', title: 'Fire', body: 'x', urgency: 'urgent', source: 'test:urgent', link: null }, night)
    assert.deepEqual(rows('test:quiet').map((r) => [r.channel, r.due_at]), [['email', '2026-12-24T01:30:00.000Z']])
    assert.deepEqual(rows('test:urgent').map((r) => [r.channel, r.due_at]), [['email', '2026-12-23T17:00:00.000Z'], ['sms', '2026-12-23T17:00:00.000Z']])

    // Daily summary at 18:00: normal e-mails wait as one bundle; the originals are marked bundled.
    as(() => ch.setPreferences({ channels: { push: 'off', email: 'all', sms: 'off', whatsapp: 'off' }, quiet: null, digest_hour: 18 }))
    for (const [n, title] of [['m3', 'One'], ['m4', 'Two']]) ch.queueExternal(id, ['email'], { messageId: n, title, body: 'x', urgency: 'normal', source: 'test:digest', link: null }, night)
    assert.deepEqual(rows('test:digest').map((r) => r.status), ['digest', 'digest'])
    assert.equal(ch.bundleDigests(Date.parse('2026-12-24T10:00:00Z')), 0) // 15:30 India time: not yet
    assert.equal(ch.bundleDigests(Date.parse('2026-12-24T12:35:00Z')), 1)
    assert.deepEqual(rows('test:digest').map((r) => r.status), ['bundled', 'bundled'])
    assert.equal(rows('system:digest')[0].status, 'queued')
    assert.match(platformDb().prepare("SELECT subject, body FROM ntf_outbox WHERE source = 'system:digest'").get().body, /• One\n• Two/)

    // A device that unsubscribed is removed at once; a failing push service is retried after 1 and 5 minutes, then given up.
    platformDb().prepare("DELETE FROM ntf_outbox WHERE status IN ('queued', 'digest')").run()
    as(() => {
      ch.setPreferences({ channels: { push: 'all', email: 'off', sms: 'off', whatsapp: 'off' }, quiet: null, digest_hour: null })
      ch.subscribe({ endpoint: `http://${host}/gone`, keys }, 'test')
      ch.subscribe({ endpoint: `http://${host}/flaky`, keys }, 'test')
    })
    const t0 = Date.now()
    ntf.deliver([id], { title: 'Retry me', body: 'x', urgency: 'urgent', source: 'test:retry', channels: ['push'] })
    await ch.runOutbox(t0 + 1000)
    const subs = () => platformDb().prepare('SELECT endpoint FROM ntf_push_sub WHERE user_id = ? ORDER BY endpoint').all(id).map((r) => new URL(r.endpoint).pathname)
    assert.deepEqual(subs(), ['/flaky', '/ok'])
    const byPath = () => Object.fromEntries(platformDb().prepare("SELECT s.endpoint, o.status, o.attempts FROM ntf_outbox o LEFT JOIN ntf_push_sub s ON s.sub_id = o.to_addr WHERE o.source = 'test:retry'").all().map((r) => [r.endpoint ? new URL(r.endpoint).pathname : 'gone', `${r.status}/${r.attempts}`]))
    assert.deepEqual(byPath(), { '/ok': 'sent/1', '/flaky': 'queued/1', gone: 'failed/1' })
    await ch.runOutbox(t0 + 30_000) // not due yet
    assert.equal(byPath()['/flaky'], 'queued/1')
    await ch.runOutbox(t0 + 62_000)
    assert.equal(byPath()['/flaky'], 'queued/2')
    await ch.runOutbox(t0 + 62_000 + 301_000)
    assert.equal(byPath()['/flaky'], 'failed/3')
    // The delivery log never shows a whole address.
    const log = actorStore.run(me, () => ch.deliveryLog(50)).deliveries
    assert.ok(log.length > 0 && log.every((r) => !String(r.to_addr).includes('ch.manager@example.com') && !String(r.to_addr).includes('9123456780')))
  } finally {
    server.close()
    for (const k of ['EMAIL_PROVIDER', 'SMS_PROVIDER', 'VAPID_SUBJECT', 'PUSH_ALLOWED_HOSTS']) delete process.env[k]
  }
})

test('Reports: grouping by a field of the linked record, and scheduled reports sent once per day to the roles named', async () => {
  const reports = await import('../server/platform/reports.ts')
  const ntf = await import('../server/platform/notifications.ts')
  const o = 'c__incident'
  const base = { type: 'report', object: o, label: 'Incidents by branch', measure: { agg: 'count' }, chart: 'table', on_dashboard: true }
  const { plan: bad } = publish('Bad path', [{ ...base, api_name: 'c__by_bad', group_by: { field: 'c__severity.mw__name' } }])
  assert.ok(bad.errors.length > 0, 'grouping through a non-lookup is refused')
  const officerFields = (reg.latestSnapshot().snap.fields.mw__officer ?? []).map((x) => x.api_name)
  const target = officerFields.includes('mw__branch') ? 'mw__branch' : 'mw__name'
  const { plan } = publish('By branch', [{ ...base, api_name: 'c__by_branch', group_by: { field: `c__officer.${target}` }, schedule: { every: 'day', hour: 0, roles: ['branch_manager'], range_days: 30 } }])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const r = reports.runReport('c__incident', 'c__by_branch', {})
  assert.ok(r.rows.length > 0 && r.rows.reduce((a, x) => a + x.value, 0) >= 3, JSON.stringify(r.rows))
  const auth = await import('../server/platform/auth.ts')
  const bm = auth.insertUser({ tenant: 'tnt_demo', username: 'rpt.manager', name: 'Report reader', role: 'branch_manager', password: 'Password-123' })
  const sent = reports.sweepReportSchedules()
  assert.ok(sent >= 1)
  assert.equal(reports.sweepReportSchedules(), 0, 'once per day')
  const mine = actorStore.run({ id: bm, name: 'm', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }, () => ntf.inbox({}))
  assert.ok(mine.messages.some((m) => m.title === 'Report: Incidents by branch' && m.link === '/reports'))
})

test('Photos kept on a device are attached to the saved record later: only by the person who took them, only to file fields', async () => {
  const files = await import('../server/platform/files.ts')
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)])
  const shot = () => files.saveFile(png, { kind: 'photo', lat: '12.9', lng: '77.5' }).file_id
  const rec = data.createRecord('c__evidence_check', { c__name: 'later', c__shots: [shot(), shot()] })
  const late = shot()
  assert.equal(data.attachFile('c__evidence_check', rec.id, 'c__shots', late).data.c__shots.length, 3)
  assert.equal(data.attachFile('c__evidence_check', rec.id, 'c__shots', late).data.c__shots.length, 3, 'sending twice adds it once')
  expectCode(() => data.attachFile('c__evidence_check', rec.id, 'c__name', late), 'NOT_A_FILE_FIELD')
  expectCode(() => data.attachFile('c__evidence_check', rec.id, 'c__sign', late), 'WRONG_FILE_KIND')
  const sig = files.saveFile(png, { kind: 'signature' }).file_id
  const someoneElse = { id: 'usr_other', name: 'x', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  actorStore.run(someoneElse, () => expectCode(() => data.attachFile('c__evidence_check', rec.id, 'c__sign', sig), 'FORBIDDEN'))
  // A fourth photo is past the field's limit: refused like any other save (the app keeps it and shows why).
  expectCode(() => data.attachFile('c__evidence_check', rec.id, 'c__shots', shot()), 'VALIDATION_FAILED')
  assert.equal(data.attachFile('c__evidence_check', rec.id, 'c__sign', sig).data.c__sign, sig)
})

test('Sandbox: a copy of the published setup with no records; promoting stages only its own changes in live, reports conflicts, and live rules still apply', async () => {
  const auth = await import('../server/platform/auth.ts')
  const sbx = await import('../server/platform/sandbox.ts')
  const billing = await import('../server/platform/billing.ts')
  const adminId = auth.insertUser({ tenant: 'tnt_demo', username: 'sbx.admin', name: 'Sandbox admin', role: 'org_admin', password: 'Password-123' })
  const admin = { id: adminId, name: 'Sandbox admin', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const asAdmin = (fn) => actorStore.run(admin, fn)
  const liveCount = reg.loadComponents().size
  const made = asAdmin(() => sbx.makeSandbox())
  assert.ok(made.copied > 10)
  const sid = made.sandbox.id
  assert.ok(!billing.listTenants().some((t) => t.tenant_id === sid), 'not listed as a customer')
  const session = asAdmin(() => sbx.enterSandbox())
  assert.equal(session.user.org.id, sid)
  assert.equal(session.user.org.sandbox_of.id, 'tnt_demo')
  assert.equal(session.user.role, 'org_admin')
  assert.equal(asAdmin(() => sbx.enterSandbox()).user.id, session.user.id, 'the same sandbox user each time')
  const me = { id: session.user.id, name: 'Sandbox admin', role: 'org_admin', tenant_id: sid, person_object: null, person_record_id: null }
  const inSandbox = (fn) => actorStore.run(me, fn)
  inSandbox(() => {
    assert.equal(data.listRecords('c__incident', {}).total, 0, 'records are not copied')
    expectCode(() => sbx.makeSandbox(), 'IN_SANDBOX')
  })
  assert.equal(asTenantSize(sid), [...reg.loadComponents().values()].filter((c) => c.status === 'published').length)
  assert.ok(liveCount > 0)

  const hasNote = () => (reg.latestSnapshot().snap.fields.c__incident ?? []).some((x) => x.api_name === 'c__sbx_note')
  const alert = reg.latestSnapshot().snap.notifications.c__incident.find((n) => n.api_name === 'c__alert')
  const note = { type: 'field', object: 'c__incident', api_name: 'c__sbx_note', label: 'Sandbox note', datatype: 'text', required: false, unique: false, constraints: {}, pii_class: 'none', hot: false }
  inSandbox(() => {
    const { plan } = publish('Try things', [note, { ...alert, title: 'Sandbox says {c__name}' }])
    assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
    assert.equal(data.createRecord('c__incident', { c__name: 'Test only', c__severity: 'low', c__sbx_note: 'x' }).data.c__sbx_note, 'x')
  })
  // Meanwhile someone changes the same message in live.
  publish('Live wording', [{ ...alert, title: 'Live says {c__name}' }])
  assert.equal(asAdmin(() => sbx.sandboxStatus()).sandbox.changes, 1)
  const changes = inSandbox(() => sbx.sandboxChanges())
  assert.deepEqual(changes.changes.map((c) => c.key), ['c__incident.c__sbx_note'])
  assert.deepEqual(changes.conflicts.map((c) => c.key), ['c__incident.c__alert'])
  const promoted = inSandbox(() => sbx.promoteSandbox())
  assert.equal(promoted.staged, 1)
  const cs = reg.getChangeset(promoted.changeset_id)
  assert.equal(cs.source, 'sandbox')
  assert.equal(cs.created_by, adminId, 'staged as the live admin, not the sandbox user')
  assert.equal(cs.status, 'open', 'not published by the promotion')
  assert.equal(hasNote(), false)
  const plan = reg.computePlan(promoted.changeset_id)
  reg.applyChangeset(promoted.changeset_id, plan.plan_hash, plan.warnings.map((w) => w.id))
  assert.equal(hasNote(), true)
  assert.equal(data.listRecords('c__incident', { where: 'c__name:Test only' }).total, 0, 'sandbox records stay there')
  assert.equal(inSandbox(() => sbx.promoteSandbox()).staged, 0, 'nothing left to promote')
  // Reset: the sandbox matches live again.
  asAdmin(() => sbx.makeSandbox())
  const after = asAdmin(() => sbx.sandboxStatus()).sandbox
  assert.deepEqual([after.changes, after.conflicts], [0, 0])
  // A suspended organisation's sandbox is closed too; its usage counts against the organisation.
  platformDb().prepare("UPDATE tenant SET status = 'suspended' WHERE tenant_id = 'tnt_demo'").run()
  try {
    expectCode(() => billing.assertTenantUsable(sid), 'ACCOUNT_SUSPENDED')
  } finally {
    platformDb().prepare("UPDATE tenant SET status = 'active' WHERE tenant_id = 'tnt_demo'").run()
  }
  const before = billing.usageForMonth('tnt_demo')['automation.run']
  billing.meter(sid, 'automation.run')
  assert.equal(billing.usageForMonth('tnt_demo')['automation.run'], before + 1)
  assert.equal(billing.usageForMonth(sid)['automation.run'], 0)
})

function asTenantSize(id) {
  return platformDb().prepare("SELECT COUNT(*) AS n FROM md_component WHERE tenant_id = ? AND status = 'published'").get(id).n
}

test('AI Builder (rules path): photo fields, checklist scores, messages and scheduled reports plan as valid', async () => {
  const builder = await import('../server/platform/builder.ts')
  const o = 'c__site_audit'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3).replace(/_/g, ' '), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const yn = [{ value: 'Yes', label: 'Yes' }, { value: 'No', label: 'No' }, { value: 'N/A', label: 'Not applicable' }]
  publish('Site audit', [
    { type: 'object', api_name: o, label: 'Site audit', plural_label: 'Site audits', key_prefix: 'QSD', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__clean', 'checkbox'), f('c__signage', 'picklist', { picklist_values: yn }), f('c__mood', 'picklist', { picklist_values: [{ value: 'Calm', label: 'Calm' }, { value: 'Busy', label: 'Busy' }] }),
  ])
  const gen = (p) => builder.rulesGenerate(p, builder.describeOrg())
  assert.deepEqual(builder.scopeGaps('Add photos and a signature, notify managers and build a report'), [])
  const photo = gen('Add a photos field Shop front to Site audit')
  assert.equal(photo.components[0].datatype, 'photo')

  const score = gen('Score Site audit with a pass mark of 80')
  assert.deepEqual(score.components.map((c) => c.api_name), ['c__clean', 'c__signage', 'c__score', 'c__result'])
  assert.deepEqual(score.components[1].scoring, { weight: 10, pass: ['Yes'], na: ['N/A'] })
  assert.ok(score.notes.some((n) => /not scored.*mood/i.test(n)), JSON.stringify(score.notes))
  const { plan } = publish('Builder: score', [...photo.components, ...score.components])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const r = data.createRecord(o, { c__name: 'Shop 1', c__clean: true, c__signage: 'No' })
  assert.deepEqual([r.data.c__score, r.data.c__result], [50, 'fail'])

  const notify = gen('Notify branch managers and the assigned officer by e-mail when a Site audit is created')
  const [n, a] = notify.components
  assert.deepEqual([n.type, a.type, a.trigger.kind, a.actions[0].notification], ['notification', 'automation', 'record_created', n.api_name])
  // Site audits are not assigned to anyone, so "the assigned officer" is left out, with a note; the role still counts.
  assert.deepEqual(n.recipients, { roles: ['branch_manager', 'field_officer'] })
  assert.ok(notify.notes.some((x) => x.includes('not assigned to anyone')))
  assert.deepEqual(n.channels, ['email'])
  const report = gen('Report the number of Site audits by Signage every Monday to managers')
  assert.deepEqual(report.components[0].schedule, { every: 'week', hour: 8, roles: ['branch_manager'], range_days: 7 })
  const total = gen('Report the number of Site audits by week')
  assert.deepEqual(total.components[0].group_by, { field: 'created_at', bucket: 'week' })
  const { plan: p2 } = publish('Builder: message and reports', [...notify.components, ...report.components, ...total.components])
  assert.notEqual(p2.status, 'invalid', JSON.stringify(p2.errors))
  assert.match(gen('Notify somebody when a Site audit is created').notes[0], /could not tell who/)
  assert.match(gen('Report the number of Site audits by Colour').notes[0], /no field called/)
})

test('Webhooks: only public https addresses, signed deliveries, retries, no redirects, resend; automation steps send only the chosen fields', async () => {
  const crypto = await import('node:crypto')
  const http = await import('node:http')
  const wh = await import('../server/platform/webhooks.ts')
  const { asTenant } = await import('../server/platform/db.ts')
  // Addresses
  for (const ip of ['10.1.2.3', '127.0.0.1', '169.254.169.254', '172.20.0.1', '192.168.1.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1']) assert.equal(wh.isPublicAddress(ip), false, ip)
  for (const ip of ['8.8.8.8', '1.1.1.1', '2606:4700::1111']) assert.equal(wh.isPublicAddress(ip), true, ip)
  assert.match(wh.addressProblem('http://example.com/hook'), /https/)
  assert.match(wh.addressProblem('https://169.254.169.254/latest'), /private/)
  assert.match(wh.addressProblem('https://[::1]/x'), /private/)
  assert.match(wh.addressProblem('https://db.internal/x'), /private/)
  assert.match(wh.addressProblem('https://u:p@example.com/x'), /password/)
  assert.equal(wh.addressProblem('https://hooks.example.com/mithra'), null)
  expectCode(() => wh.addEndpoint({ label: 'Metadata', url: 'https://127.0.0.1/x' }), 'VALIDATION_FAILED')

  // A local receiver, allowed for tests only.
  const got = []
  const server = http.createServer((req, res) => {
    const parts = []
    req.on('data', (c) => parts.push(c))
    req.on('end', () => {
      got.push({ path: req.url, headers: req.headers, body: Buffer.concat(parts).toString('utf8') })
      if (req.url === '/moved') {
        res.writeHead(302, { Location: 'http://169.254.169.254/' })
        return res.end()
      }
      res.statusCode = req.url === '/ok' ? 200 : 500
      res.end()
    })
  })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const host = `127.0.0.1:${server.address().port}`
  process.env.WEBHOOK_ALLOWED_HOSTS = host
  try {
    const { endpoint, secret } = wh.addEndpoint({ label: 'ERP orders', url: `http://${host}/ok` })
    assert.equal(endpoint.key, 'erp_orders')
    assert.match(secret, /^whsec_/)
    assert.ok(!JSON.stringify(wh.listEndpoints()).includes(secret), 'the secret is shown once only')
    assert.ok(!JSON.stringify(platformDb().prepare('SELECT * FROM md_audit').all()).includes(secret), 'not in the audit log')
    const t = await wh.testEndpoint('erp_orders')
    assert.equal(t.status, 'sent')
    const first = got.at(-1)
    const [, ts, v1] = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(first.headers['x-mithra-signature'])
    assert.equal(v1, crypto.createHmac('sha256', secret).update(`${ts}.${first.body}`).digest('hex'))
    assert.equal(JSON.parse(first.body).id, first.headers['x-mithra-delivery'])
    assert.equal(JSON.parse(first.body).organisation, 'tnt_demo')

    // An automation step sends the chosen fields only, and the previous values on a change.
    const o = 'c__order'
    const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
    const base = [
      { type: 'object', api_name: o, label: 'Order', plural_label: 'Orders', key_prefix: 'QOR', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
      f('c__name', 'text', { required: true }), f('c__amount', 'currency'), f('c__phone', 'phone', { pii_class: 'personal' }),
    ]
    const A = (actions, kind = 'record_updated') => ({ type: 'automation', object: o, api_name: 'c__to_erp', label: 'To ERP', trigger: { kind }, actions, on_error: 'stop', recursive_allowed: false })
    const planOnly = (title, defs) => {
      const cs = reg.openChangeset(title, 'api')
      for (const d of defs) reg.stageComponent(cs, d)
      return { plan: reg.computePlan(cs) }
    }
    const { plan: bad } = planOnly('Bad webhook', [...base, A([{ type: 'webhook', endpoint: 'nowhere', fields: ['c__nope', 'c__phone'] }])])
    assert.ok(bad.errors.some((e) => e.code === 'REFERENCED_COMPONENT' && e.message.includes('c__nope')), JSON.stringify(bad.errors))
    const { plan: warned } = planOnly('Webhook warnings', [...base, A([{ type: 'webhook', endpoint: 'nowhere', fields: ['c__phone'] }])])
    assert.deepEqual(warned.warnings.map((w) => w.code).filter((c) => /CONNECTION|WEBHOOK/.test(c)).sort(), ['CONNECTION_MISSING', 'WEBHOOK_PERSONAL_DATA'])
    const { plan } = publish('Orders to ERP', [...base, A([{ type: 'webhook', endpoint: 'erp_orders', fields: ['c__name', 'c__amount'] }])])
    assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
    const r = data.createRecord(o, { c__name: 'PO-1', c__amount: 100, c__phone: '+919800000001' })
    data.updateRecord(o, r.id, { c__amount: 250 }, null)
    await wh.runWebhooks()
    const ev = JSON.parse(got.at(-1).body)
    assert.equal(ev.event, 'record.updated')
    assert.deepEqual(ev.record, { id: r.id, c__name: 'PO-1', c__amount: 250 })
    assert.deepEqual(ev.previous, { c__name: 'PO-1', c__amount: 100 })
    assert.ok(!got.at(-1).body.includes('+9198'), 'personal fields not chosen are never sent')

    // A failing receiver is retried later, then marked failed; a redirect is not followed.
    wh.updateEndpoint('erp_orders', { url: `http://${host}/fail` })
    const id = wh.queueWebhook('erp_orders', 'test', {}, 'test')
    let now = Date.now()
    await wh.runWebhooks(now)
    const row = () => platformDb().prepare('SELECT * FROM wh_delivery WHERE delivery_id = ?').get(id)
    assert.deepEqual([row().status, row().attempts, row().response_code], ['queued', 1, 500])
    await wh.runWebhooks(now)
    assert.equal(row().attempts, 1, 'not again before it is due')
    for (const m of wh.WEBHOOK_RETRIES_MIN) {
      now += m * 60_000 + 1000
      await wh.runWebhooks(now)
    }
    assert.deepEqual([row().status, row().attempts], ['failed', 5])
    wh.updateEndpoint('erp_orders', { url: `http://${host}/moved` })
    wh.resend(id)
    expectCode(() => wh.resend(id), 'NOT_FAILED')
    const hits = got.length
    for (let i = 0; i < 5; i++) await wh.runWebhooks((now += 3 * 3600_000))
    assert.equal(row().status, 'failed')
    assert.match(row().error, /redirects are not followed/)
    assert.ok(got.slice(hits).every((g) => g.path === '/moved'), 'the redirect target is never called')
    // Switched off: queueing refuses; another organisation sees nothing.
    wh.updateEndpoint('erp_orders', { active: false })
    expectCode(() => wh.queueWebhook('erp_orders', 'test', {}, 'test'), 'CONNECTION_OFF')
    asTenant('tnt_other', () => {
      assert.deepEqual(wh.listEndpoints(), [])
      assert.deepEqual(wh.deliveries({}).deliveries, [])
      expectCode(() => wh.queueWebhook('erp_orders', 'test', {}, 'test'), 'CONNECTION_NOT_FOUND')
    })
    wh.deleteEndpoint('erp_orders')
  } finally {
    delete process.env.WEBHOOK_ALLOWED_HOSTS
    server.close()
  }
})

test('Messages to customers: only with consent, by a matching channel, never at night or from the sandbox, and a signed link stops them', async () => {
  const ch = await import('../server/platform/channels.ts')
  const cm = await import('../server/platform/customerMessages.ts')
  const o = 'c__delivery'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const base = [
    { type: 'object', api_name: o, label: 'Delivery', plural_label: 'Deliveries', key_prefix: 'QDL', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__mobile', 'phone', { pii_class: 'personal' }), f('c__mail', 'email', { pii_class: 'personal' }), f('c__agrees', 'checkbox'), f('c__note', 'text'),
  ]
  const N = (rest) => ({ type: 'notification', object: o, api_name: 'c__on_way', label: 'On the way', title: 'Your parcel {c__name}', body: 'It is on the way.', urgency: 'normal', recipients: { contact: { field: 'c__mobile', consent_field: 'c__agrees' } }, channels: ['sms'], ...rest })
  const A = { type: 'automation', object: o, api_name: 'c__tell_customer', label: 'Tell customer', trigger: { kind: 'record_created' }, actions: [{ type: 'notify', notification: 'c__on_way' }], on_error: 'continue', recursive_allowed: false }
  const planOnly = (defs) => {
    const cs = reg.openChangeset('Customer message checks', 'api')
    for (const d of defs) reg.stageComponent(cs, d)
    return reg.computePlan(cs)
  }
  const codes = (n) => planOnly([...base, n]).errors.map((e) => e.code)
  assert.ok(codes(N({ recipients: { contact: { field: 'c__note', consent_field: 'c__agrees' } } })).includes('CONTACT_FIELD_TYPE'))
  assert.ok(codes(N({ recipients: { contact: { field: 'c__mobile', consent_field: 'c__note' } } })).includes('CONSENT_FIELD_TYPE'))
  assert.ok(codes(N({ channels: ['email'] })).includes('CONTACT_NO_CHANNEL'))
  assert.ok(codes(N({ recipients: { contact: { field: 'c__mail', consent_field: 'c__agrees' } }, channels: ['email'] })).every((c) => !c.startsWith('CONTACT')))
  const { plan } = publish('Customer messages', [...base, N(), A])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))

  const rows = (id) => platformDb().prepare('SELECT * FROM ntf_outbox WHERE user_id = ?').all(`contact:${id}`)
  const saved = { ...process.env }
  try {
    delete process.env.SMS_PROVIDER
    const notReady = data.createRecord(o, { c__name: 'P0', c__mobile: '+91 98000 11111', c__agrees: true })
    assert.equal(rows(notReady.id).length, 0)
    process.env.SMS_PROVIDER = 'twilio'
    process.env.TWILIO_ACCOUNT_SID = 'AC_test'
    process.env.TWILIO_AUTH_TOKEN = 'x'
    process.env.TWILIO_FROM = '+15005550006'
    delete process.env.PUBLIC_URL
    const { snap } = reg.latestSnapshot()
    const def = snap.notifications[o][0]
    // A real provider and no PUBLIC_URL: nothing goes, because the message could not carry its stop link.
    const ntf = await import('../server/platform/notifications.ts')
    assert.match(ntf.sendTemplate(snap, def, notReady).customer.skipped, /PUBLIC_URL/)
    process.env.SMS_PROVIDER = 'log'
    const noConsent = data.createRecord(o, { c__name: 'P1', c__mobile: '+919800011112', c__agrees: false })
    assert.equal(rows(noConsent.id).length, 0)
    const ok = data.createRecord(o, { c__name: 'P2', c__mobile: '+91 98000-11113', c__agrees: true })
    const [row] = rows(ok.id)
    assert.equal(row.to_addr, '+919800011113')
    assert.equal(row.channel, 'sms')
    assert.match(row.body, /To stop these messages: .*\/optout\//)
    // Normal messages wait until 09:00 India time when they would arrive at night.
    const at = (h) => Date.parse(`2026-12-23T${String(h).padStart(2, '0')}:00:00+05:30`)
    const night = cm.queueCustomer(def, { id: 'QDL-night', data: { c__name: 'N', c__mobile: '+919800011114', c__agrees: true } }, 'Night', 'x', at(22))
    assert.equal(night.queued, 1)
    assert.equal(rows('QDL-night')[0].due_at, new Date(Date.parse('2026-12-24T09:00:00+05:30')).toISOString())
    cm.queueCustomer({ ...def, urgency: 'urgent' }, { id: 'QDL-urgent', data: { c__name: 'U', c__mobile: '+919800011115', c__agrees: true } }, 'Urgent', 'x', at(23))
    assert.equal(rows('QDL-urgent')[0].due_at, new Date(at(23)).toISOString())
    // The same message within ten minutes is not repeated; a day's normal messages are limited.
    assert.match(cm.queueCustomer(def, ok, row.subject, 'again').skipped, /ten minutes/)
    for (let i = 0; i < 4; i++) cm.queueCustomer(def, ok, `Note ${i}`, 'x')
    assert.match(cm.queueCustomer(def, ok, 'One too many', 'x').skipped, /5 messages today/)
    // The stop link: signed, opens without signing in, stops waiting messages and future ones.
    const token = /\/optout\/([^\s]+)/.exec(row.body)[1]
    expectCode(() => cm.optoutInfo(token.slice(0, -2) + 'xx'), 'LINK_NOT_VALID')
    assert.deepEqual(cm.optoutInfo(token), { organisation: cm.optoutInfo(token).organisation, address: '+91•••13', stopped: false })
    cm.optOut(token)
    assert.equal(cm.optoutInfo(token).stopped, true)
    assert.ok(rows(ok.id).every((r) => r.status !== 'queued'))
    const again = data.createRecord(o, { c__name: 'P3', c__mobile: '+919800011113', c__agrees: true })
    assert.equal(rows(again.id).length, 0)
    assert.deepEqual(cm.optouts().optouts.map((x) => x.address), ['+91•••13'])
    // Sent with the customer's copy as written; the delivery log names them "Customer".
    await ch.runOutbox(Math.max(Date.now(), at(23)) + 60_000)
    const log = ch.deliveryLog(200).deliveries.find((d) => d.customer_of === 'QDL-urgent')
    assert.deepEqual([log.display_name, log.status], ['Customer', 'sent'])
    // A sandbox never messages customers.
    platformDb().prepare("INSERT INTO sandbox (tenant_id, live_id, base, created_by, created_at, refreshed_at) VALUES ('tnt_cm_sbx', 'tnt_cm_live', '{}', 'x', 'x', 'x')").run()
    const { asTenant } = await import('../server/platform/db.ts')
    assert.match(asTenant('tnt_cm_sbx', () => cm.queueCustomer(def, { id: 'QDL-sbx', data: { c__mobile: '+919800011119', c__agrees: true } }, 'S', 'x')).skipped, /sandbox/)
    cm.optIn('+91 98000 11113')
    expectCode(() => cm.optIn('+91 98000 11113'), 'NOT_STOPPED')
  } finally {
    for (const k of ['SMS_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'PUBLIC_URL']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]
  }
})

test('Reports split into columns: a cross-tab with totals both ways, only as a table, and checked when planned', async () => {
  const rep = await import('../server/platform/reports.ts')
  const o = 'c__inspection_x'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const pl = (...v) => ({ picklist_values: v.map((x) => ({ value: x, label: x[0].toUpperCase() + x.slice(1) })) })
  const base = [
    { type: 'object', api_name: o, label: 'Inspection', plural_label: 'Inspections', key_prefix: 'QIX', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__zone', 'picklist', pl('north', 'south')), f('c__result', 'picklist', pl('pass', 'fail')), f('c__cost', 'currency'), f('c__on', 'date'), f('c__urgent', 'checkbox'),
  ]
  const R = (rest) => ({ type: 'report', object: o, api_name: 'c__by_zone', label: 'By zone', measure: { agg: 'count' }, group_by: { field: 'c__zone' }, split_by: { field: 'c__result' }, chart: 'table', on_dashboard: true, ...rest })
  const planOnly = (defs) => {
    const cs = reg.openChangeset('Split checks', 'api')
    for (const d of defs) reg.stageComponent(cs, d)
    return reg.computePlan(cs).errors.map((e) => e.code)
  }
  assert.ok(planOnly([...base, R({ chart: 'bar' })]).includes('REPORT_CHART'))
  assert.ok(planOnly([...base, R({ split_by: { field: 'c__on' } })]).includes('REPORT_SPLIT_TYPE'))
  assert.ok(planOnly([...base, R({ split_by: { field: 'c__zone' } })]).includes('REPORT_SPLIT_SAME'))
  assert.ok(planOnly([...base, R({ group_by: undefined, chart: 'number' })]).includes('REPORT_SPLIT_NO_GROUP'))
  const { plan } = publish('Split report', [...base, R(), R({ api_name: 'c__cost_zone', label: 'Cost by zone', measure: { agg: 'sum', field: 'c__cost' }, split_by: { field: 'c__urgent' } })])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  for (const [zone, result, cost, urgent] of [['north', 'pass', 100, true], ['north', 'fail', 50, false], ['north', 'fail', 25, false], ['south', 'pass', 10, true], [null, 'pass', 5, false]])
    data.createRecord(o, { c__name: `${zone}-${result}`, c__zone: zone, c__result: result, c__cost: cost, c__urgent: urgent })
  const r = rep.runReport(o, 'c__by_zone', {})
  assert.deepEqual(r.split.columns.map((c) => c.key), ['pass', 'fail'])
  assert.deepEqual(r.rows.map((x) => [x.label, x.cells.pass, x.cells.fail, x.value]), [['North', 1, 2, 3], ['South', 1, 0, 1], ['Blank', 1, 0, 1]])
  assert.deepEqual(r.split.totals, { pass: 3, fail: 2 })
  const c = rep.runReport(o, 'c__cost_zone', {})
  assert.deepEqual(c.split.columns.map((x) => x.label).sort(), ['No', 'Yes'])
  assert.deepEqual(c.rows.find((x) => x.key === 'north').cells, { false: 75, true: 100 })
  assert.equal(c.total, 190)
})

test('Keys for other systems: shown once, kept hashed, limited to their record types and access, revocable, rate-limited', async () => {
  const keys = await import('../server/platform/apiKeys.ts')
  const { asTenant } = await import('../server/platform/db.ts')
  publish('Key target', [{ type: 'object', api_name: 'c__key_target', label: 'Key target', plural_label: 'Key targets', key_prefix: 'QKT', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } }, { type: 'field', object: 'c__key_target', api_name: 'c__name', label: 'Name', datatype: 'text', required: true, unique: false, constraints: {}, pii_class: 'none', hot: false }])
  const objects = Object.keys(reg.latestSnapshot().snap.objects)
  const obj = 'c__key_target'
  expectCode(() => keys.createKey({ label: 'Bad', objects: ['c__nothing_here'], access: 'read' }, objects), 'VALIDATION_FAILED')
  const { key, token } = keys.createKey({ label: 'Loan system', objects: [obj], access: 'write' }, objects)
  assert.match(token, /^mik_/)
  assert.ok(!JSON.stringify(keys.listKeys()).includes(token), 'only a hint is listed')
  assert.ok(!JSON.stringify(platformDb().prepare('SELECT * FROM api_key').all()).includes(token), 'only the hash is stored')
  const req = (method, path) => ({ method, path })
  const a = keys.actorForKey(token, req('GET', `/data/${obj}`))
  assert.deepEqual([a.name, a.role, a.tenant_id], ['Key: Loan system', 'branch_manager', 'tnt_demo'])
  keys.actorForKey(token, req('POST', `/data/${obj}`))
  keys.actorForKey(token, req('PATCH', `/data/${obj}/X-1`))
  expectCode(() => keys.actorForKey(token, req('DELETE', `/data/${obj}/X-1`)), 'KEY_SCOPE')
  expectCode(() => keys.actorForKey(token, req('GET', '/metadata/snapshot')), 'KEY_SCOPE')
  expectCode(() => keys.actorForKey(token, req('GET', '/data/mw__other_thing')), 'KEY_SCOPE')
  const ro = keys.createKey({ label: 'Reader', objects: [obj], access: 'read' }, objects)
  expectCode(() => keys.actorForKey(ro.token, req('POST', `/data/${obj}`)), 'KEY_SCOPE')
  // Idempotent creates: the same Idempotency-Key within a day finds the first record.
  assert.equal(keys.idempotentRecord(key.id, 'order-77').record_id, null)
  keys.rememberIdempotent(key.id, 'order-77', 'REC-1')
  assert.equal(keys.idempotentRecord(key.id, 'order-77').record_id, 'REC-1')
  assert.equal(keys.idempotentRecord(ro.key.id, 'order-77').record_id, null, 'per key')
  // Rate limit, then revoke.
  let limited = false
  for (let i = 0; i < keys.KEY_RATE_PER_MINUTE + 5 && !limited; i++) {
    try { keys.actorForKey(ro.token, req('GET', `/data/${obj}`)) } catch (e) { limited = e.code === 'RATE_LIMITED' }
  }
  assert.ok(limited)
  keys.revokeKey(key.id)
  expectCode(() => keys.actorForKey(token, req('GET', `/data/${obj}`)), 'KEY_NOT_VALID')
  expectCode(() => keys.revokeKey(key.id), 'KEY_NOT_FOUND')
  asTenant('tnt_other', () => assert.deepEqual(keys.listKeys().keys, []))
})

test('Reports: more than one measure in a table, and the records behind a row or cell (drill-down)', async () => {
  const rep = await import('../server/platform/reports.ts')
  const o = 'c__job_y'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const pl = (...v) => ({ picklist_values: v.map((x) => ({ value: x, label: x })) })
  const base = [
    { type: 'object', api_name: o, label: 'Job', plural_label: 'Jobs', key_prefix: 'QJY', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__zone', 'picklist', pl('East', 'West')), f('c__done', 'checkbox'), f('c__cost', 'currency'), f('c__mins', 'number'), f('c__note', 'text'),
  ]
  const R = (rest) => ({ type: 'report', object: o, api_name: 'c__jobs', label: 'Jobs by zone', measure: { agg: 'count' }, group_by: { field: 'c__zone' }, chart: 'table', on_dashboard: true, also: [{ agg: 'sum', field: 'c__cost' }, { agg: 'avg', field: 'c__mins' }], ...rest })
  const planOnly = (defs) => {
    const cs = reg.openChangeset('Also checks', 'api')
    for (const d of defs) reg.stageComponent(cs, d)
    return reg.computePlan(cs).errors.map((e) => e.code)
  }
  assert.ok(planOnly([...base, R({ also: [{ agg: 'sum', field: 'c__note' }] })]).includes('REPORT_MEASURE_TYPE'))
  assert.ok(planOnly([...base, R({ chart: 'bar' })]).includes('REPORT_CHART'))
  assert.ok(planOnly([...base, R({ split_by: { field: 'c__done' } })]).includes('REPORT_ALSO_SPLIT'))
  const { plan } = publish('Jobs reports', [...base, R(), R({ api_name: 'c__jobs_split', label: 'Jobs split', also: undefined, split_by: { field: 'c__done' } })])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const made = [['J1', 'East', true, 100, 30], ['J2', 'East', false, 50, 60], ['J3', 'West', true, 20, 15]].map(([n, z, d, c, m]) => data.createRecord(o, { c__name: n, c__zone: z, c__done: d, c__cost: c, c__mins: m }))
  const r = rep.runReport(o, 'c__jobs', {})
  assert.deepEqual(r.more.map((m) => [m.label, m.currency, m.total]), [['Total cost', true, 170], ['Average mins', false, 35]])
  assert.deepEqual(r.rows.map((x) => [x.label, x.value, ...x.more]), [['East', 2, 150, 45], ['West', 1, 20, 15]])
  // Drill-down: a row, a cell of a split report, everything.
  const east = rep.reportRecords(o, 'c__jobs', {}, 'East', null)
  assert.deepEqual([east.title, east.total, east.records.map((x) => x.name).sort()], ['East', 2, ['J1', 'J2']])
  const cell = rep.reportRecords(o, 'c__jobs_split', {}, 'East', 'false')
  assert.deepEqual([cell.title, cell.records.map((x) => x.id)], ['East · No', [made[1].id]])
  assert.equal(rep.reportRecords(o, 'c__jobs', {}, null, null).total, 3)
  expectCode(() => rep.reportRecords(o, 'c__jobs', {}, 'North', null), 'ROW_NOT_FOUND')
  expectCode(() => rep.reportRecords(o, 'c__jobs', {}, 'East', 'x'), 'NOT_SPLIT')
})

test('AI Builder (rules path): messages to customers with consent, sending to a connection, and split reports', async () => {
  const builder = await import('../server/platform/builder.ts')
  const wh = await import('../server/platform/webhooks.ts')
  const o = 'c__drop'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3).replace(/_/g, ' '), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const pl = (...v) => ({ picklist_values: v.map((x) => ({ value: x, label: x })) })
  publish('Drops', [
    { type: 'object', api_name: o, label: 'Drop', plural_label: 'Drops', key_prefix: 'QDR', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__mobile', 'phone', { pii_class: 'personal' }), f('c__zone', 'picklist', pl('East', 'West')), f('c__outcome', 'picklist', pl('Done', 'Missed')), f('c__cost', 'currency'),
  ])
  const gen = (p) => builder.rulesGenerate(p, builder.describeOrg())
  const cust = gen('Text the customer when a Drop is created')
  assert.deepEqual(cust.components.map((c) => c.type), ['field', 'notification', 'automation'])
  const [consent, n] = cust.components
  assert.equal(consent.datatype, 'checkbox')
  assert.deepEqual([n.recipients, n.channels], [{ contact: { field: 'c__mobile', consent_field: consent.api_name } }, ['sms']])
  assert.ok(cust.notes.some((x) => /DLT/.test(x)))
  const { plan } = publish('Builder: customer', cust.components)
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  assert.match(gen('Email the customer when a Drop is created').notes[0], /no e-mail field/)

  assert.match(gen('Send Drops to Dispatch system when created').notes[0], /no connection called/)
  process.env.WEBHOOK_ALLOWED_HOSTS = '127.0.0.1:9'
  try {
    wh.addEndpoint({ label: 'Dispatch system', url: 'https://dispatch.example.com/in' })
  } finally {
    delete process.env.WEBHOOK_ALLOWED_HOSTS
  }
  const send = gen('Send Drops to Dispatch system when created')
  const step = send.components[0].actions[0]
  assert.deepEqual([step.type, step.endpoint], ['webhook', 'dispatch_system'])
  assert.ok(!step.fields.includes('c__mobile') && step.fields.includes('c__zone'))
  assert.ok(send.notes.some((x) => x.includes('Personal fields are left out')))
  const split = gen('Report the number of Drops by Zone split by Outcome')
  assert.deepEqual([split.components[0].split_by, split.components[0].chart], [{ field: 'c__outcome' }, 'table'])
  assert.match(gen('Report the number of Drops by Zone split by Zone').notes[0], /cannot be split/)
  const { plan: p2 } = publish('Builder: send and split', [...send.components, ...split.components])
  assert.notEqual(p2.status, 'invalid', JSON.stringify(p2.errors))
})

test('Self sign-up: a company creates its own trial account with its industry set up, signs in as its admin, and operators can switch it off', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.set('trust proxy', false)
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }
  try {
    const info = await call('GET', '/auth/signup')
    assert.equal(info.body.open, true)
    assert.equal(info.body.trial_days, 30)
    assert.deepEqual(info.body.licences, { full: 2, field: 5 })
    assert.ok(info.body.industries.some((m) => m.id === 'field-service'))

    // Mistakes come back by field.
    const bad = await call('POST', '/auth/signup', { company: 'X', name: '', username: 'a', password: 'short', industry: 'nope' })
    assert.equal(bad.status, 422)
    const paths = bad.body.issues.map((i) => i.path).sort()
    assert.deepEqual(paths, ['company', 'industry', 'name', 'password', 'username'])
    // A username someone already has.
    const taken = await call('POST', '/auth/signup', { company: 'Kaveri Fixit', name: 'Ravi', username: 'ops', password: 'kaveri pass', industry: 'field-service' })
    assert.equal(taken.body.issues[0].path, 'username')

    const made = await call('POST', '/auth/signup', { company: 'Kaveri Fixit', name: 'Ravi Kumar', username: 'ravi.kaveri', password: 'kaveri pass', industry: 'field-service', email: 'ravi@kaveri.example', phone: '' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    assert.ok(made.body.token)
    assert.equal(made.body.user.role, 'org_admin')
    assert.equal(made.body.user.org.name, 'Kaveri Fixit')
    assert.equal(made.body.account.tenant.status, 'trial')
    assert.ok(made.body.account.tenant.trial_ends_at)
    assert.equal(made.body.industry?.module, 'field-service', made.body.industry_error)
    // Signed in at once, and later with the password, on the Admin page.
    assert.equal((await call('GET', '/auth/me', null, made.body.token)).body.user.username, 'ravi.kaveri')
    assert.equal((await call('POST', '/auth/login', { username: 'ravi.kaveri', password: 'kaveri pass', portal: 'admin' })).status, 200)
    // The account is on the Trial plan with the one industry, and its industry is published.
    const tenantId = made.body.user.org.id
    const row = platformDb().prepare('SELECT plan_id, modules FROM tenant WHERE tenant_id = ?').get(tenantId)
    assert.equal(row.plan_id, 'trial')
    assert.deepEqual(JSON.parse(row.modules), ['field-service'])

    // Operators see it in the operator log, and can switch sign-up off (finance cannot).
    const ops = (await call('POST', '/auth/login', { username: 'ops', password: 'operator pass' })).body.token
    const log = platformDb().prepare("SELECT actor_name, reason FROM op_audit WHERE tenant_id = ? AND action = 'tenant.signed_up'").get(tenantId)
    assert.equal(log.actor_name, 'Ravi Kumar (self sign-up)')
    assert.equal((await call('PUT', '/operator/settings/signup', { open: false, reason: 'x' }, ops)).status, 422)
    assert.equal((await call('PUT', '/operator/settings/signup', { open: false }, made.body.token)).status, 403)
    const off = await call('PUT', '/operator/settings/signup', { open: false, reason: 'Invite only for now' }, ops)
    assert.equal(off.body.open, false)
    assert.deepEqual((await call('GET', '/auth/signup')).body, { open: false, trial_days: null, industries: [] })
    const closed = await call('POST', '/auth/signup', { company: 'Late Co', name: 'Lata', username: 'lata.late', password: 'late pass 1', industry: 'field-service' })
    assert.equal(closed.body.code, 'SIGNUP_CLOSED')
    assert.equal((await call('PUT', '/operator/settings/signup', { open: true, reason: 'Open again' }, ops)).body.open, true)
  } finally {
    server.close()
  }
})

test('Guided setup: status and next step, the team in bulk with sign-ins, clients from a spreadsheet (checked first), only for admins', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { importDate } = await import('../server/platform/onboarding.ts')
  assert.equal(importDate('05/01/2026'), '2026-01-05')
  assert.equal(importDate('2026-1-5'), '2026-01-05')
  assert.equal(importDate('12 Jan 2026'), '2026-01-12')
  assert.equal(importDate('Jan 12'), null)
  const app = express()
  app.use(express.json({ limit: '2mb' }))
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Cauvery Microfinance', name: 'Lakshmi', username: 'lakshmi.cauvery', password: 'cauvery pass', industry: 'bfsi-field-collection' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token

    let st = (await call('GET', '/setup', null, admin)).body
    assert.equal(st.industry.installed, true)
    assert.equal(st.done.industry, true)
    assert.equal(st.next.step, 'team')
    // Groups come before borrowers: borrowers link to their group by name.
    assert.deepEqual(st.clients.map((c) => c.object), ['mw__jlg_group', 'mw__borrower'])
    assert.equal(st.work.objects[0].noun, 'task')

    // The team, several at once. The Trial plan has 2 admin/manager sign-ins: the admin and Arjun; Kiran is refused.
    const team = await call('POST', '/setup/team', { rows: [
      { name: 'Priya Sharma', phone: '98450 12345', zone: 'Jayanagar', role: 'field_officer' },
      { name: 'Arjun Rao', role: 'branch_manager' },
      { name: 'Meena', role: 'none' },
      { name: 'Kiran Manager', role: 'branch_manager' },
      { name: 'Ravi Bad Phone', phone: '12', role: 'field_officer' },
    ] }, admin)
    assert.equal(team.status, 201)
    const [priya, arjun, meena, kiran, bad] = team.body.results
    assert.equal(priya.ok, true)
    assert.equal(priya.code, 'T-01')
    assert.equal(priya.sign_in.username, 'priya.sharma')
    assert.match(priya.sign_in.password, /^[a-z2-9]{5}-[a-z2-9]{5}$/)
    assert.equal(arjun.ok && arjun.code === null && arjun.sign_in.role === 'branch_manager', true)
    assert.equal(meena.ok && meena.sign_in === null && meena.code === 'T-02', true)
    assert.equal(kiran.ok, false)
    assert.match(kiran.error, /allows 2/)
    assert.equal(bad.ok, false)
    assert.match(bad.error, /10-digit/)
    // A failed row leaves nothing behind: no team member for Ravi.
    assert.equal((await call('GET', '/setup', null, admin)).body.team.members, 2)
    // Priya signs in to the field app with her first password, linked to her team member.
    const p = await call('POST', '/auth/login', { username: 'priya.sharma', password: priya.sign_in.password, portal: 'field' })
    assert.equal(p.status, 200)
    assert.equal(p.body.user.person.id, priya.member_id)
    // Only admins use setup.
    assert.equal((await call('GET', '/setup', null, p.body.token)).status, 403)

    st = (await call('GET', '/setup', null, admin)).body
    assert.equal(st.done.team && st.done.people, true)
    assert.equal(st.next.step, 'clients')

    // Groups: checked first (nothing saved), then imported. Values are read as people write them.
    const groups = [
      { mw__name: 'Lotus SHG', mw__meeting_day: 'tuesday', mw__meeting_place: '12.9301, 77.5834', mw__officer: 'Priya Sharma' },
      { mw__name: 'Jasmine JLG', mw__meeting_day: 'Friday', mw__meeting_place: '12.92, 77.59', mw__officer: 't-01' },
      { mw__name: 'Bad Day', mw__meeting_day: 'Sunday', mw__meeting_place: 'here' },
    ]
    const check = await call('POST', '/setup/import/mw__jlg_group', { rows: groups, check: true }, admin)
    assert.equal(check.body.checked_only, true)
    assert.equal(check.body.ok, 2)
    assert.equal(check.body.failed, 1)
    assert.equal(check.body.results[2].errors.length, 2)
    assert.equal((await call('GET', '/setup', null, admin)).body.clients[0].count, 0)
    const g = await call('POST', '/setup/import/mw__jlg_group', { rows: groups.slice(0, 2) }, admin)
    assert.equal(g.body.ok, 2)

    // Borrowers link to the groups by name; dates, yes/no and picklists in everyday forms.
    const b = await call('POST', '/setup/import/mw__borrower', { rows: [
      { mw__name: 'Sita Devi', mw__phone: '9845011111', mw__group: 'Lotus SHG', mw__home: '12.931, 77.584', mw__status: 'overdue', mw__overdue: '1,200', mw__dpd: '9', mw__kyc_verified: 'Yes', mw__disbursed_on: '05/01/2026', mw__officer: 'Priya Sharma' },
      { mw__name: 'Gowri', mw__group: 'Rose SHG', mw__home: '12.93, 77.58' },
      { mw__name: 'No Home' },
    ] }, admin)
    assert.equal(b.body.ok, 1, JSON.stringify(b.body))
    assert.match(b.body.results[1].errors[0], /no group called “Rose SHG”/)
    assert.equal(b.body.results[2].ok, false)
    const sita = platformDb().prepare("SELECT data, created_by FROM rec WHERE object = 'mw__borrower' AND id = ?").get(b.body.results[0].id)
    const data = JSON.parse(sita.data)
    assert.equal(data.mw__status, 'Overdue')
    assert.equal(data.mw__overdue, 1200)
    assert.equal(data.mw__kyc_verified, true)
    assert.equal(data.mw__disbursed_on, '2026-01-05')
    assert.equal(data.mw__group, g.body.results[0].id)
    assert.match(sita.created_by, /^system:import:/)

    st = (await call('GET', '/setup', null, admin)).body
    assert.equal(st.done.clients, true)
    assert.equal(st.next.step, 'automations')
    assert.ok(st.automations.active > 0)
    st = (await call('POST', '/setup/steps/automations/done', null, admin)).body
    assert.equal(st.done.automations, true)
    assert.equal(st.next.step, 'go_live')
    assert.match(st.next.reason, /first task/)
  } finally {
    server.close()
  }
})

test('Meetings: calendar invites (RFC 5545) to the client by e-mail, WhatsApp text with a signed calendar link and a reminder; changes and cancellations follow; only the people in it see it', async () => {
  const { buildIcs, providerOfLink, istToIso, isoToIst } = await import('../shared/meetings.ts')
  assert.equal(providerOfLink('https://meet.google.com/abc-defg-hij'), 'google_meet')
  assert.equal(providerOfLink('https://teams.microsoft.com/l/meetup-join/x'), 'teams')
  assert.equal(providerOfLink('https://us02web.zoom.us/j/123'), 'zoom')
  assert.equal(providerOfLink('https://wa.me/919845012345'), 'whatsapp')
  assert.equal(providerOfLink('https://evilmeet.google.com.example.org/x'), 'other')
  assert.equal(providerOfLink('http://meet.google.com/abc'), null)
  assert.equal(providerOfLink('not a link'), null)
  assert.equal(istToIso('2026-12-26', '10:30'), '2026-12-26T05:00:00.000Z')
  assert.deepEqual(isoToIst('2026-12-26T05:00:00.000Z'), ['2026-12-26', '10:30'])
  const ics = buildIcs({ uid: 'm1@mithra', sequence: 2, method: 'REQUEST', start: '2026-12-26T05:00:00.000Z', end: '2026-12-26T05:30:00.000Z', title: 'Review; loans, and visits', description: 'Line one\nLine two '.repeat(10), location: null, url: null, organiser: { name: 'Lakshmi', email: 'ops@example.com' }, attendees: [{ name: 'Sita', email: 'sita@example.com' }], remindMin: 60, stamp: '2026-12-24T00:00:00.000Z' })
  assert.match(ics, /^BEGIN:VCALENDAR\r\n/)
  assert.match(ics, /\r\nMETHOD:REQUEST\r\n/)
  assert.match(ics, /\r\nSEQUENCE:2\r\n/)
  assert.match(ics, /\r\nDTSTART:20261226T050000Z\r\n/)
  assert.match(ics, /SUMMARY:Review\\; loans\\, and visits/)
  assert.match(ics, /TRIGGER:-PT60M/)
  assert.ok(ics.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'lines fold at 75 octets')
  assert.ok(!/[^\r]\n/.test(ics), 'CRLF only')

  const saved = { ...process.env }
  Object.assign(process.env, { EMAIL_PROVIDER: 'log', WHATSAPP_PROVIDER: 'log', PUBLIC_URL: 'https://mithra.example' })
  delete process.env.SMS_PROVIDER
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { calendarToken } = await import('../server/platform/meetings.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const text = await r.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* a calendar file */ }
    return { status: r.status, body: json, text, type: r.headers.get('content-type') }
  }
  const outbox = (id) => platformDb().prepare('SELECT channel, to_addr, subject, body, status, due_at, attachment, source, user_id FROM ntf_outbox WHERE source LIKE ? ORDER BY created_at, rowid').all(`meeting:${id}%`)
  try {
    const made = await call('POST', '/auth/signup', { company: 'Kaveri Field Services', name: 'Divya', username: 'divya.kaveri', password: 'kaveri pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const team = (await call('POST', '/setup/team', { rows: [{ name: 'Ravi Kumar', phone: '9900112201', role: 'field_officer' }, { name: 'Anil Das', phone: '9900112202', role: 'field_officer' }] }, admin)).body.results
    const login = async (s) => (await call('POST', '/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal: 'field' })).body
    const ravi = await login(team[0])
    const anil = await login(team[1])

    const start = new Date(Date.now() + 2 * 86_400_000).toISOString()
    const body = { title: 'Chiller service review', starts_at: start, duration_min: 45, mode: 'video', link: 'https://meet.google.com/abc-defg-hij', client: { name: 'Hotel Annapoorna', email: 'Gm@Annapoorna.example', phone: '98450 99999' }, attendees: [ravi.user.id], notes: 'Bring the last service report.', invite: { email: true, whatsapp: true, sms: false }, remind_min: 60 }

    // Checked: a video meeting needs a link; an e-mail invite needs an address; a free link can be made.
    assert.equal((await call('POST', '/meetings', { ...body, link: '' }, admin)).body.issues[0].path, 'link')
    assert.equal((await call('POST', '/meetings', { ...body, client: { ...body.client, email: '' } }, admin)).body.issues[0].path, 'client.email')
    assert.equal((await call('POST', '/meetings', { ...body, link: 'http://meet.google.com/x' }, admin)).status, 422)
    const jitsi = await call('POST', '/meetings', { ...body, link: '', make_link: true, client: null }, admin)
    assert.equal(jitsi.status, 201)
    assert.match(jitsi.body.meeting.link, /^https:\/\/meet\.jit\.si\/MITHRA-[A-Za-z0-9]+$/)
    assert.equal(jitsi.body.meeting.provider, 'jitsi')

    const m = await call('POST', '/meetings', body, admin)
    assert.equal(m.status, 201, JSON.stringify(m.body))
    const id = m.body.meeting.id
    assert.equal(m.body.meeting.provider, 'google_meet')
    assert.deepEqual(m.body.sent.map((s) => `${s.to}:${s.channel}:${s.status}`), ['client:email:queued', 'client:whatsapp:queued', 'team:inbox:queued'])
    let rows = outbox(id)
    const mail = rows.find((r) => r.channel === 'email')
    assert.equal(mail.to_addr, 'gm@annapoorna.example')
    assert.match(mail.subject, /^Invitation: Chiller service review/)
    assert.match(mail.user_id, /^contact:meeting:/)
    const att = JSON.parse(mail.attachment)
    assert.equal(att.filename, 'invite.ics')
    assert.match(att.type, /method=REQUEST/)
    const inv = Buffer.from(att.content, 'base64').toString().replaceAll('\r\n ', '')
    assert.match(inv, /METHOD:REQUEST/)
    assert.match(inv, /SEQUENCE:0/)
    assert.match(inv, /ATTENDEE.*mailto:gm@annapoorna\.example/)
    assert.match(inv, /meet\.google\.com\/abc-defg-hij/)
    const wa = rows.filter((r) => r.channel === 'whatsapp')
    assert.equal(wa.length, 2)
    assert.equal(wa[0].to_addr, '+919845099999')
    assert.match(wa[0].body, /Join: https:\/\/meet\.google\.com\/abc-defg-hij/)
    assert.match(wa[0].body, /Add to your calendar: https:\/\/mithra\.example\/api\/v1\/meetings\/ics\//)
    assert.match(wa[0].body, /optout/)
    assert.equal(wa[1].source, `meeting:${id}:reminder`)
    assert.equal(Date.parse(wa[1].due_at), Date.parse(start) - 60 * 60_000)

    // Ravi is in it and sees it (cannot change it); Anil is not and does not.
    assert.equal((await call('GET', '/meetings', null, ravi.token)).body.meetings.some((x) => x.id === id), true)
    const seen = await call('GET', `/meetings/${id}`, null, ravi.token)
    assert.equal(seen.body.can_change, false)
    assert.ok(seen.body.deliveries.every((d) => d.to.includes('•••')), 'addresses are masked')
    assert.equal((await call('GET', `/meetings/${id}`, null, anil.token)).status, 404)
    assert.equal((await call('GET', '/meetings', null, anil.token)).body.meetings.some((x) => x.id === id), false)
    assert.equal((await call('PATCH', `/meetings/${id}`, body, ravi.token)).status, 403)
    assert.match((await call('GET', `/meetings/${id}/ics`, null, ravi.token)).text, /METHOD:PUBLISH/)

    // The client's calendar link is signed.
    const tok = calendarToken(id)
    const pub = await call('GET', `/meetings/ics/${tok}`)
    assert.equal(pub.status, 200)
    assert.match(pub.type, /text\/calendar/)
    assert.match(pub.text, /Kaveri Field Services/)
    assert.equal((await call('GET', `/meetings/ics/${id}.${'x'.repeat(32)}`)).status, 404)

    // A new time: an updated invite (same UID, next sequence), the old reminder is not sent, a new one is planned.
    const later = new Date(Date.parse(start) + 86_400_000).toISOString()
    const ch = await call('PATCH', `/meetings/${id}`, { ...body, starts_at: later }, admin)
    assert.equal(ch.status, 200)
    rows = outbox(id)
    assert.equal(rows.find((r) => r.source.endsWith(':reminder') && r.due_at === wa[1].due_at).status, 'cancelled')
    assert.equal(rows.filter((r) => r.source.endsWith(':reminder') && r.status === 'queued').length, 1)
    const upd = rows.filter((r) => r.channel === 'email').at(-1)
    assert.match(upd.subject, /^Updated:/)
    const updIcs = Buffer.from(JSON.parse(upd.attachment).content, 'base64').toString()
    assert.match(updIcs, /SEQUENCE:1/)
    assert.match(updIcs, new RegExp(`UID:${id}@mithra`))

    // Cancelled: METHOD:CANCEL to the client, no reminder left, and it cannot be changed again.
    const cx = await call('POST', `/meetings/${id}/cancel`, { reason: 'The chiller was fixed.' }, admin)
    assert.equal(cx.status, 200)
    assert.equal(cx.body.meeting.status, 'cancelled')
    rows = outbox(id)
    const cancelMail = rows.filter((r) => r.channel === 'email').at(-1)
    assert.match(cancelMail.subject, /^Cancelled:/)
    assert.match(Buffer.from(JSON.parse(cancelMail.attachment).content, 'base64').toString(), /METHOD:CANCEL[\s\S]*SEQUENCE:2[\s\S]*STATUS:CANCELLED/)
    assert.match(rows.filter((r) => r.channel === 'whatsapp').at(-1).body, /is cancelled\. The chiller was fixed\./)
    assert.equal(rows.filter((r) => r.source.endsWith(':reminder') && r.status === 'queued').length, 0)
    assert.equal((await call('PATCH', `/meetings/${id}`, body, admin)).status, 409)
  } finally {
    server.close()
    for (const k of ['EMAIL_PROVIDER', 'WHATSAPP_PROVIDER', 'PUBLIC_URL', 'SMS_PROVIDER']) if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]
  }
})

test('Roles & access: only the org admin maps it; record types (see/add/edit/remove: none, own, all) and team screens are enforced everywhere; custom roles on a base role', async () => {
  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Godavari Credit', name: 'Kavya', username: 'kavya.godavari', password: 'godavari pass', industry: 'bfsi-field-collection' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const team = (await call('POST', '/setup/team', { rows: [
      { name: 'Latha Field', phone: '9900113301', role: 'field_officer' },
      { name: 'Mohan Manager', role: 'branch_manager' },
      { name: 'Nisha Officer', phone: '9900113302', role: 'none' },
    ] }, admin)).body.results
    const login = async (s, portal) => (await call('POST', '/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })).body
    const latha = await login(team[0], 'field')
    const mohan = await login(team[1], 'manager')
    assert.ok(latha.token && mohan.token, JSON.stringify(team))
    await call('POST', '/setup/import/mw__jlg_group', { rows: [{ mw__name: 'Lotus SHG', mw__meeting_day: 'Tuesday', mw__meeting_place: '12.93, 77.58', mw__officer: team[0].code }] }, admin)
    const imp = await call('POST', '/setup/import/mw__borrower', { rows: [
      { mw__name: 'Sita Devi', mw__phone: '9845011111', mw__group: 'Lotus SHG', mw__home: '12.931, 77.584', mw__officer: team[0].code },
      { mw__name: 'Gowri', mw__phone: '9845011112', mw__group: 'Lotus SHG', mw__home: '12.932, 77.585', mw__officer: team[2].code },
    ] }, admin)
    assert.equal(imp.body.ok, 2, JSON.stringify(imp.body))
    const [sita, gowri] = imp.body.results.map((r) => r.id)
    const names = async (token) => (await call('GET', '/data/mw__borrower', null, token)).body.records.map((r) => r.data.mw__name).sort()

    // As before: a field user sees only their own; a manager sees all.
    assert.deepEqual(await names(latha.token), ['Sita Devi'])
    assert.deepEqual(await names(mohan.token), ['Gowri', 'Sita Devi'])
    assert.equal((await call('GET', `/data/mw__borrower/${gowri}`, null, latha.token)).status, 404)

    // Only the org admin maps access; everyone can read their own.
    assert.equal((await call('GET', '/access', null, mohan.token)).status, 403)
    assert.equal((await call('PUT', '/access/roles/base:field_officer', { access: {} }, latha.token)).status, 403)
    const mine = (await call('GET', '/access/me', null, latha.token)).body.access
    assert.equal(mine.records.mw__borrower.see, 'own')
    assert.equal(mine.screens.team_tracking, false)
    const cfg = (await call('GET', '/access', null, admin)).body
    const role = (id) => cfg.roles.find((r) => r.id === id)
    assert.equal(role('base:org_admin').editable, false)
    assert.equal(cfg.objects.find((o) => o.api_name === 'mw__borrower').assignable, true)
    assert.equal(role('base:field_officer').people, 1)
    assert.equal((await call('PUT', '/access/roles/base:org_admin', { access: role('base:field_officer').access }, admin)).status, 409)

    // The admin lets field users see every borrower, change only their own, and add none.
    const fieldAccess = structuredClone(role('base:field_officer').access)
    fieldAccess.records.mw__borrower = { see: 'all', add: false, edit: 'own', remove: 'none' }
    fieldAccess.records.mw__jlg_group = { see: 'none', add: true, edit: 'all', remove: 'all' } // tidied: nothing beyond seeing
    let put = await call('PUT', '/access/roles/base:field_officer', { access: fieldAccess }, admin)
    assert.equal(put.status, 200, JSON.stringify(put.body))
    assert.deepEqual(put.body.roles.find((r) => r.id === 'base:field_officer').access.records.mw__jlg_group, { see: 'none', add: false, edit: 'none', remove: 'none' })
    assert.deepEqual(await names(latha.token), ['Gowri', 'Sita Devi'])
    assert.equal((await call('GET', '/data/mw__jlg_group', null, latha.token)).body.records.length, 0)
    assert.equal((await call('PATCH', `/data/mw__borrower/${gowri}`, { mw__phone: '9845000000' }, latha.token)).status, 403)
    const own = await call('PATCH', `/data/mw__borrower/${sita}`, { mw__phone: '9845000001' }, latha.token)
    assert.equal(own.status, 200, JSON.stringify(own.body))
    const add = await call('POST', '/data/mw__borrower', { mw__name: 'New', mw__home: { lat: 12.9, lng: 77.5 } }, latha.token)
    assert.equal(add.status, 403)
    assert.match(add.body.message, /cannot add borrowers/i)
    assert.equal((await call('DELETE', `/data/mw__borrower/${sita}`, null, latha.token)).status, 403)
    // Lookups cannot point at what they cannot see.
    assert.equal((await call('GET', '/access/me', null, latha.token)).body.access.records.mw__jlg_group.see, 'none')

    // A custom role on the branch-manager base: an auditor who reads everything and changes nothing.
    const mgr = structuredClone(role('base:branch_manager').access)
    for (const k of Object.keys(mgr.records)) mgr.records[k] = { see: 'all', add: false, edit: 'none', remove: 'none' }
    mgr.other = { see: 'all', add: false, edit: 'none', remove: 'none' }
    Object.assign(mgr.screens, { team_tracking: false, claims_approve: false, reports: false, meetings_all: false })
    assert.equal((await call('POST', '/access/roles', { name: 'x', base: 'branch_manager' }, admin)).status, 422)
    const created = await call('POST', '/access/roles', { name: 'Auditor', description: 'Reads, never changes', base: 'branch_manager', access: mgr }, admin)
    assert.equal(created.status, 201, JSON.stringify(created.body))
    const auditor = created.body.id
    assert.equal((await call('POST', '/access/roles', { name: 'auditor', base: 'hr' }, admin)).body.issues[0].path, 'name')
    // It is for branch managers only.
    assert.equal((await call('PUT', `/access/people/${latha.user.id}`, { role_id: auditor }, admin)).status, 422)
    assert.equal((await call('PUT', `/access/people/${mohan.user.id}`, { role_id: auditor }, admin)).status, 200)
    assert.deepEqual(await names(mohan.token), ['Gowri', 'Sita Devi'])
    assert.equal((await call('PATCH', `/data/mw__borrower/${gowri}`, { mw__phone: '9845000002' }, mohan.token)).status, 403)
    assert.equal((await call('GET', '/people/live', null, mohan.token)).status, 403)
    assert.equal((await call('GET', '/people/claims?scope=team', null, mohan.token)).status, 403)
    assert.equal((await call('GET', '/reports', null, mohan.token)).status, 403)
    const listed = (await call('GET', '/access', null, admin)).body.roles
    assert.equal(listed.find((r) => r.id === auditor).people, 1)
    assert.equal(listed.find((r) => r.id === 'base:branch_manager').people, 0)

    // Removing the role returns its people to their sign-in role's access.
    const del = await call('DELETE', `/access/roles/${auditor}`, null, admin)
    assert.equal(del.body.moved, 1)
    assert.equal((await call('GET', '/people/live', null, mohan.token)).status, 200)
    assert.equal((await call('PATCH', `/data/mw__borrower/${gowri}`, { mw__phone: '9845000003' }, mohan.token)).status, 200)
    const audit = platformDb().prepare("SELECT action, detail FROM md_audit WHERE action LIKE 'access.%' ORDER BY rowid").all().map((r) => r.action)
    assert.ok(audit.includes('access.role_changed') && audit.includes('access.role_created') && audit.includes('access.person_role_set') && audit.includes('access.role_deleted'))
  } finally {
    server.close()
  }
})

test('Customers, assigning work and the planner: one customer record type, bulk assignment that takes the "assign" step, a saved day plan, only own plans for field users', async () => {
  const express = (await import('express')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Tungabhadra Cooling', name: 'Arun', username: 'arun.tunga', password: 'tunga pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    // Customers come first: assets link to them.
    assert.deepEqual((await call('GET', '/setup', null, admin)).body.clients.map((c) => c.object), ['mw__customer', 'mw__asset'])

    const team = (await call('POST', '/setup/team', { rows: [
      { name: 'Ravi Tech', phone: '9900114401', role: 'field_officer' },
      { name: 'Sunil Tech', phone: '9900114402', role: 'field_officer' },
      { name: 'Meera Manager', role: 'branch_manager' },
    ] }, admin)).body.results
    const login = async (s, portal) => (await call('POST', '/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })).body
    const ravi = await login(team[0], 'field')
    const meera = await login(team[2], 'manager')
    const [raviId, sunilId] = [team[0].member_id, team[1].member_id]
    await call('PATCH', `/data/mw__officer/${sunilId}`, { mw__last_position: { lat: 12.97, lng: 77.6 } }, admin)
    await call('PATCH', `/data/mw__officer/${raviId}`, { mw__last_position: { lat: 12.93, lng: 77.62 } }, admin)

    // A customer: onboarding needs a contact person and phone before it is active.
    const cus = (await call('POST', '/data/mw__customer', { mw__name: 'Forum Mall', mw__location: { lat: 12.934, lng: 77.611 } }, admin)).body.record
    assert.equal(cus.data.mw__status, 'Prospect')
    assert.equal((await call('POST', `/data/mw__customer/${cus.id}/transitions/activate`, {}, admin)).status, 422)
    await call('PATCH', `/data/mw__customer/${cus.id}`, { mw__contact_person: 'Facilities desk', mw__phone: '9845022221' }, admin)
    assert.equal((await call('POST', `/data/mw__customer/${cus.id}/transitions/activate`, {}, admin)).body.record.data.mw__status, 'Active')
    // Meetings find customers as clients.
    assert.ok((await call('GET', '/meetings/clients?q=forum', null, admin)).body.clients.some((c) => c.object === 'mw__customer' && c.id === cus.id))

    const asset = (await call('POST', '/data/mw__asset', { mw__name: 'Chiller 1', mw__asset_tag: 'CH-001', mw__category: 'Chiller', mw__customer: 'Basement', mw__account: cus.id, mw__location: { lat: 12.934, lng: 77.611 } }, admin)).body.record
    const asset2 = (await call('POST', '/data/mw__asset', { mw__name: 'DG set', mw__asset_tag: 'DG-001', mw__category: 'DG set', mw__customer: 'Roof', mw__account: cus.id, mw__location: { lat: 12.94, lng: 77.62 } }, admin)).body.record
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
    const wo = async (title, a) => (await call('POST', '/data/mw__work_order', { mw__title: title, mw__asset: a.id, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: today }, admin)).body.record.id
    const [w1, w2] = [await wo('Chiller not cooling', asset), await wo('DG will not start', asset2)]

    // Assign work is a team screen: not for field users.
    assert.equal((await call('GET', '/work/assign/board', null, ravi.token)).status, 403)
    const board = (await call('GET', '/work/assign/board', null, meera.token)).body
    assert.equal(board.items.filter((i) => !i.assignee).length, 2)
    assert.equal(board.team.find((m) => m.id === raviId).position.source, 'record')
    assert.equal(board.team.find((m) => m.id === raviId).signs_in, true)
    assert.equal((await call('POST', '/work/assign', { items: [], person_id: raviId }, meera.token)).status, 422)
    const given = (await call('POST', '/work/assign', { items: [{ object: 'mw__work_order', id: w1 }, { object: 'mw__work_order', id: w2 }, { object: 'mw__nope', id: 'x' }], person_id: raviId }, meera.token)).body
    assert.equal(given.assigned, 2, JSON.stringify(given))
    assert.equal(given.results.filter((r) => r.moved === 'Assigned').length, 2)
    assert.equal(given.results[2].ok, false)
    const job = (await call('GET', `/data/mw__work_order/${w1}`, null, ravi.token)).body.record
    assert.equal(job.data.mw__assignee, raviId)
    assert.equal(job.data.mw__status, 'Assigned')

    // The planner: Ravi plans his own day; he cannot open Sunil's; the manager can.
    let plan = (await call('GET', '/work/plan', null, ravi.token)).body
    assert.equal(plan.person.id, raviId)
    assert.equal(plan.days.length, 7)
    assert.equal(plan.days[0], today)
    assert.equal(plan.items.length, 2)
    assert.equal(plan.start.source, 'record')
    assert.equal((await call('GET', `/work/plan?person=${sunilId}`, null, ravi.token)).status, 403)
    assert.equal((await call('PUT', '/work/plan', { date: today, order: [w2, w1, 'someone-else'] }, ravi.token)).status, 422)
    const saved = await call('PUT', '/work/plan', { date: today, order: [w2, w1], route: { metres: 2400, seconds: 600, profile: 'bike', source: 'mappls' } }, ravi.token)
    assert.equal(saved.status, 200, JSON.stringify(saved.body))
    plan = (await call('GET', `/work/plan?person=${raviId}`, null, meera.token)).body
    assert.deepEqual(plan.plans[today].order, [w2, w1])
    assert.equal(plan.plans[today].route.metres, 2400)
    assert.equal(plan.can_plan_others, true)
    assert.equal(plan.objects.find((o) => o.object === 'mw__work_order').due_field, 'mw__reported_on')
    assert.equal((await call('GET', `/work/plan?person=${sunilId}`, null, meera.token)).body.items.length, 0)
    assert.equal((await call('GET', '/work/plan?from=2026-13-01', null, ravi.token)).status, 422)
  } finally {
    server.close()
  }
})

test('Pay grades and incentive levels: grades override rates and limits per person; rules narrowed by a field value and by grade; levels pay every item at the level reached', async () => {
  const { computeIncentive, policyFor, DEFAULT_POLICY, PayPolicy } = await import('../shared/people.ts')
  const names = { objects: { mw__meeting: 'Meeting' }, fields: { 'mw__meeting.mw__type': 'Meeting type' }, grades: [{ id: 'sr', name: 'Senior' }] }
  const done = (n, type) => Array.from({ length: n }, (_, i) => ({ object: 'mw__meeting', id: `${type}${i}`, title: 'm', values: { mw__type: type }, done_on: '2026-12-01' }))
  const levels = { kind: 'levels', object: 'mw__meeting', levels: [{ from: 1, amount: 40 }, { from: 30, amount: 60 }, { from: 50, amount: 80 }] }
  let r = computeIncentive([levels], done(35, 'Group'), names)
  assert.equal(r.total, 35 * 60)
  assert.deepEqual(r.lines[0].progress, { done: 35, of: 50 })
  assert.match(r.lines[0].label, /₹40 from 1, ₹60 from 30, ₹80 from 50/)
  r = computeIncentive([{ ...levels, levels: [{ from: 10, amount: 40 }] }], done(5, 'Group'), names)
  assert.equal(r.total, 0)
  // Only group meetings count.
  r = computeIncentive([{ kind: 'per_item', object: 'mw__meeting', amount: 100, when: { field: 'mw__type', value: 'Group' } }], [...done(3, 'Group'), ...done(4, 'One to one')], names)
  assert.equal(r.total, 300)
  assert.match(r.lines[0].label, /only where Meeting type is Group/)
  assert.equal(PayPolicy.safeParse({ ...DEFAULT_POLICY, incentives: { rules: [{ ...levels, levels: [{ from: 30, amount: 1 }, { from: 10, amount: 2 }] }] } }).success, false)

  const policy = { ...DEFAULT_POLICY, limits: { ...DEFAULT_POLICY.limits, food: 300 }, grades: [{ id: 'sr', name: 'Senior', rate_per_km: { two_wheeler: 5 }, daily_allowance: 300, limits: { food: 600 } }], grade_of: { u1: 'sr' }, incentives: { rules: [{ kind: 'per_item', object: 'mw__meeting', amount: 10 }, { kind: 'per_item', object: 'mw__meeting', amount: 20, grades: ['sr'] }] } }
  const sr = policyFor(policy, 'u1')
  const std = policyFor(policy, 'u2')
  assert.equal(sr.grade.name, 'Senior')
  assert.equal(sr.travel.rate_per_km.two_wheeler, 5)
  assert.equal(sr.travel.rate_per_km.four_wheeler, DEFAULT_POLICY.travel.rate_per_km.four_wheeler)
  assert.equal(sr.daily_allowance.amount, 300)
  assert.equal(sr.limits.food, 600)
  assert.equal(sr.incentives.rules.length, 2)
  assert.equal(std.grade, null)
  assert.equal(std.limits.food, 300)
  assert.equal(std.incentives.rules.length, 1)

  // Through the API: only payers set grades; a senior's food limit is theirs, others keep the standard one.
  const express = (await import('express')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: res.status, body: res.status === 204 ? null : await res.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Bhadra Services', name: 'Asha', username: 'asha.bhadra', password: 'bhadra pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const team = (await call('POST', '/setup/team', { rows: [{ name: 'Senior Sam', phone: '9900116601', role: 'field_officer' }, { name: 'New Nikhil', phone: '9900116602', role: 'field_officer' }] }, admin)).body.results
    const login = async (s) => (await call('POST', '/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal: 'field' })).body
    const [sam, nikhil] = [await login(team[0]), await login(team[1])]
    const view = (await call('GET', '/people/policy', null, admin)).body
    assert.ok(view.people.some((p) => p.id === sam.user.id), JSON.stringify(view.people))
    const wo = view.work.find((w) => w.object === 'mw__work_order')
    assert.ok(wo.choices.some((c) => c.api_name === 'mw__job_type' && c.values.some((v) => v.value === 'Breakdown')))
    const next = { ...view.policy, receipt_above: 1000, limits: { ...view.policy.limits, food: 300 }, grades: [{ id: 'sr', name: 'Senior', limits: { food: 600 } }], grade_of: { [sam.user.id]: 'sr' },
      incentives: { rules: [{ kind: 'levels', object: 'mw__work_order', levels: [{ from: 1, amount: 50 }, { from: 20, amount: 75 }], when: { field: 'mw__job_type', value: 'Breakdown' }, grades: ['sr'] }] } }
    assert.equal((await call('PUT', '/people/policy', { policy: next }, sam.token)).status, 403)
    assert.equal((await call('PUT', '/people/policy', { policy: { ...next, grade_of: { [sam.user.id]: 'nope' } } }, admin)).status, 422)
    assert.equal((await call('PUT', '/people/policy', { policy: { ...next, incentives: { rules: [{ ...next.incentives.rules[0], when: { field: 'mw__job_type', value: 'Party' } }] } } }, admin)).status, 422)
    assert.equal((await call('PUT', '/people/policy', { policy: { ...next, grades: [...next.grades, { id: 'sr2', name: 'senior' }] } }, admin)).status, 422)
    const put = await call('PUT', '/people/policy', { policy: next }, admin)
    assert.equal(put.status, 200, JSON.stringify(put.body))
    assert.equal((await call('GET', '/people/policy', null, sam.token)).body.mine.name, 'Senior')
    const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
    const claim = async (s) => (await call('POST', '/people/claims', { date: today, kind: 'food', amount: 500 }, s.token)).body.claim
    const [c1, c2] = [await claim(sam), await claim(nikhil)]
    assert.deepEqual(c1.problems, [])
    assert.match(c2.problems[0], /at most ₹300/)
    assert.equal((await call('POST', '/people/claims/submit', { ids: [c1.id] }, sam.token)).status, 200)
    assert.equal((await call('POST', '/people/claims/submit', { ids: [c2.id] }, nikhil.token)).status, 422)
    const mine = (await call('GET', '/people/incentives', null, sam.token)).body
    assert.equal(mine.statements[0].lines.length, 1)
    assert.match(mine.statements[0].lines[0].label, /Senior only/)
    assert.equal((await call('GET', '/people/incentives', null, nikhil.token)).body.statements[0].lines.length, 0)
  } finally {
    server.close()
  }
})

test('Connectors: a loan management system pushes borrowers matched on Loan ID (created, then updated), with a key; a test changes nothing; suggestions explain themselves; pulls are https and public only', async () => {
  const express = (await import('express')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { at, rowsOf } = await import('../server/platform/connectors.ts')
  assert.equal(at({ a: { b: [{ c: 5 }] } }, 'a.b[0].c'), 5)
  assert.deepEqual(rowsOf({ data: [1, 2] }, ''), [1, 2])
  assert.deepEqual(rowsOf({ x: { loans: [3] } }, 'x.loans'), [3])
  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Kaveri Finance', name: 'Uma', username: 'uma.kaveri', password: 'kaveri pass', industry: 'bfsi-field-collection' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const team = (await call('POST', '/setup/team', { rows: [{ name: 'Leela Field', phone: '9900117701', role: 'field_officer' }] }, admin)).body.results
    const leela = (await call('POST', '/auth/login', { username: team[0].sign_in.username, password: team[0].sign_in.password, portal: 'field' })).body

    const cfg = (await call('GET', '/connectors', null, admin)).body
    assert.equal(cfg.presets[0].object, 'mw__borrower')
    assert.equal(cfg.presets[0].match_field, 'mw__loan_id')
    assert.equal((await call('GET', '/connectors', null, leela.token)).status, 403)

    // What one loan system sends (its own names, nested).
    const sample = { status: 'ok', data: { loans: [{ loan_account_no: 'LN-1001', customer: { name: 'Sita Devi', mobile: '9845011111' }, emi: 1250, pos: 42000, overdue_amount: 0, dpd: 0, sanction_amount: 50000, geo: { lat: 12.931, lng: 77.584 }, officer_code: team[0].code, product: 'JLG 12M' }] } }
    const sug = (await call('POST', '/connectors/suggest', { object: 'mw__borrower', sample, list_path: 'data.loans' }, admin)).body
    const to = (path) => sug.mapping.find((m) => m.from === path)?.to
    assert.equal(to('loan_account_no'), 'mw__loan_id')
    assert.equal(to('customer.mobile'), 'mw__phone')
    assert.equal(to('emi'), 'mw__instalment')
    assert.equal(to('pos'), 'mw__outstanding')
    assert.equal(to('geo'), 'mw__home')
    assert.equal(to('officer_code'), 'mw__officer')
    assert.match(sug.mapping.find((m) => m.from === 'emi').why, /usually means Instalment/)

    const body = { name: 'TrueCell loans', kind: 'loan', object: 'mw__borrower', match_field: 'mw__loan_id', list_path: 'data.loans', mapping: sug.mapping.map(({ from, to }) => ({ from, to })) }
    assert.equal((await call('POST', '/connectors', { ...body, match_field: 'mw__locality' }, admin)).status, 422)
    assert.equal((await call('POST', '/connectors', { ...body, mapping: body.mapping.filter((m) => m.to !== 'mw__loan_id') }, admin)).status, 422)
    assert.equal((await call('POST', '/connectors', { ...body, pull: { url: 'https://10.0.0.5/loans', header_name: 'Authorization' } }, admin)).status, 422)
    const c = await call('POST', '/connectors', body, admin)
    assert.equal(c.status, 201, JSON.stringify(c.body))
    const key = c.body.key
    assert.ok(key.startsWith('mck_'))
    const id = c.body.connector.id
    assert.equal(JSON.stringify(c.body.connector).includes(key), false)

    const borrowers = async () => (await call('GET', '/data/mw__borrower', null, admin)).body.records
    // A test changes nothing.
    const t = (await call('POST', `/connectors/${id}/test`, { payload: sample }, admin)).body
    assert.deepEqual([t.test, t.received, t.created, t.failed], [true, 1, 1, 0])
    assert.equal((await borrowers()).length, 0)

    // The loan system pushes with its key: created, then the same loan again is an update.
    assert.equal((await call('POST', '/connect/in', sample)).status, 401)
    assert.equal((await call('POST', '/connect/in', sample, 'mck_wrong')).status, 401)
    let r = await call('POST', '/connect/in', sample, key)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual([r.body.created, r.body.updated, r.body.failed], [1, 0, 0], JSON.stringify(r.body))
    sample.data.loans[0].pos = 40750
    sample.data.loans[0].overdue_amount = 1250
    sample.data.loans[0].dpd = 9
    sample.data.loans.push({ loan_account_no: 'LN-1002', customer: { name: 'No Place' }, emi: 900 })
    r = await call('POST', '/connect/in', sample, key)
    assert.deepEqual([r.body.created, r.body.updated, r.body.failed], [0, 1, 1], JSON.stringify(r.body))
    assert.ok(r.body.results[1].errors.some((e) => /Home location/.test(e)), JSON.stringify(r.body.results[1]))
    const list = await borrowers()
    assert.equal(list.length, 1)
    assert.equal(list[0].data.mw__outstanding, 40750)
    assert.equal(list[0].data.mw__dpd, 9)
    assert.equal(list[0].data.mw__phone, '+919845011111')
    assert.equal(list[0].data.mw__officer, team[0].member_id)
    // Leela sees the borrower assigned to her by the loan system.
    assert.equal((await call('GET', '/data/mw__borrower', null, leela.token)).body.records.length, 1)

    const log = (await call('GET', '/connectors', null, admin)).body.log
    assert.equal(log.length, 3)
    assert.equal(log[0].source, 'push')
    assert.equal(log[0].failed, 1)
    assert.equal(log[2].test, true)

    // Off: pushes are refused; a new key replaces the old one.
    await call('PUT', `/connectors/${id}`, { ...body, active: false }, admin)
    assert.equal((await call('POST', '/connect/in', sample, key)).status, 403)
    await call('PUT', `/connectors/${id}`, { ...body, active: true }, admin)
    const k2 = (await call('POST', `/connectors/${id}/key`, {}, admin)).body.key
    assert.equal((await call('POST', '/connect/in', sample, key)).status, 401)
    assert.equal((await call('POST', '/connect/in', sample, k2)).status, 200)
    assert.equal((await call('POST', `/connectors/${id}/pull`, {}, admin)).status, 422)

    // An HR system (Darwinbox, HROne or any other) keeps the field team up to date, matched on employee code.
    const hr = { employees: [{ employee_id: 'EMP-501', full_name: 'Ravi Kumar', personal_mobile: '9900117709', branch_name: 'Mysuru' }] }
    const hs = (await call('POST', '/connectors/suggest', { object: 'mw__officer', sample: hr, list_path: 'employees' }, admin)).body.mapping
    assert.deepEqual(Object.fromEntries(hs.map((m) => [m.from, m.to])), { employee_id: 'mw__code', full_name: 'mw__name', personal_mobile: 'mw__phone', branch_name: 'mw__zone' })
    assert.ok((await call('GET', '/connectors', null, admin)).body.presets.some((p) => p.id === 'hrms' && p.match_field === 'mw__code'))
    const hc = (await call('POST', '/connectors', { name: 'Darwinbox', kind: 'hrms', object: 'mw__officer', match_field: 'mw__code', list_path: 'employees', mapping: hs.map(({ from, to }) => ({ from, to })) }, admin)).body
    assert.equal((await call('POST', '/connect/in', hr, hc.key)).body.created, 1)
    hr.employees[0].branch_name = 'Hassan'
    assert.equal((await call('POST', '/connect/in', hr, hc.key)).body.updated, 1)
    const emp = (await call('GET', '/data/mw__officer', null, admin)).body.records.find((x) => x.data.mw__code === 'EMP-501')
    assert.equal(emp.data.mw__zone, 'Hassan')
  } finally {
    server.close()
  }
})

test('CRM connectors: OAuth sign-in (refresh token, renewed when it runs out), {api_domain} from the token, cursor and next-link paging, scheduled pulls, ready settings for leading CRMs', async () => {
  const http = await import('node:http')
  const express = (await import('express')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const { nextPage, runDuePulls } = await import('../server/platform/connectors.ts')
  assert.equal(nextPage({ kind: 'cursor', path: 'paging.next.after', param: 'after' }, { paging: { next: { after: '42' } } }, 'https://x.example/a?limit=2', 1), 'https://x.example/a?limit=2&after=42')
  assert.equal(nextPage({ kind: 'next_link', path: '@odata.nextLink' }, { '@odata.nextLink': 'https://x.example/b?$skiptoken=9' }, 'https://x.example/a', 1), 'https://x.example/b?$skiptoken=9')
  assert.equal(nextPage({ kind: 'next_link', path: 'nextRecordsUrl' }, { nextRecordsUrl: '/services/data/v62.0/query/01g-2000' }, 'https://acme.my.salesforce.com/services/data/v62.0/query?q=x', 1), 'https://acme.my.salesforce.com/services/data/v62.0/query/01g-2000')
  assert.equal(nextPage({ kind: 'page', param: 'page', start: 1 }, {}, 'https://x.example/v/1', 1), 'https://x.example/v/1?page=2')
  assert.equal(nextPage({ kind: 'cursor', path: 'info.next_page_token', param: 'page_token' }, { info: { more_records: false } }, 'https://x.example/a', 1), null)

  // A CRM that works like Zoho: a refresh-token sign-in giving api_domain, then pages by next_page_token.
  let tokenCalls = 0
  let lastAuth = ''
  const accounts = [
    { id: '9001', Account_Name: 'Forum Mall', Phone: '9845033301', Billing_Street: 'Hosur Road' },
    { id: '9002', Account_Name: 'Orion Mall', Phone: '9845033302', Billing_Street: 'Rajajinagar' },
    { id: '9003', Account_Name: 'Phoenix', Phone: '9845033303', Billing_Street: 'Whitefield' },
  ]
  const crm = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    if (req.method === 'POST' && u.pathname === '/oauth/v2/token') {
      let b = ''
      req.on('data', (c) => (b += c))
      req.on('end', () => {
        const f = new URLSearchParams(b)
        tokenCalls++
        res.setHeader('Content-Type', 'application/json')
        if (f.get('grant_type') !== 'refresh_token' || f.get('refresh_token') !== 'rt-1' || f.get('client_secret') !== 'cs-1') return res.end(JSON.stringify({ error: 'invalid_client' }))
        res.end(JSON.stringify({ access_token: `at-${tokenCalls}`, expires_in: 3600, api_domain: `http://${req.headers.host}` }))
      })
      return
    }
    lastAuth = req.headers.authorization ?? ''
    if (!lastAuth.startsWith('Zoho-oauthtoken at-')) return void res.writeHead(401).end('{}')
    const page = u.searchParams.get('page_token') ? 2 : 1
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(page === 1 ? { data: accounts.slice(0, 2), info: { more_records: true, next_page_token: 'tok-2' } } : { data: accounts.slice(2), info: { more_records: false } }))
  })
  await new Promise((r) => crm.listen(0, '127.0.0.1', r))
  const crmHost = `127.0.0.1:${crm.address().port}`
  process.env.WEBHOOK_ALLOWED_HOSTS = [process.env.WEBHOOK_ALLOWED_HOSTS, crmHost].filter(Boolean).join(',')

  const app = express()
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s))
  })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: r.status === 204 ? null : await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Tunga Facility', name: 'Ira', username: 'ira.tunga', password: 'tunga facility pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const cfg = (await call('GET', '/connectors', null, admin)).body
    const preset = cfg.presets.find((p) => p.id === 'crm')
    assert.deepEqual([preset.object, preset.match_field], ['mw__customer', 'mw__external_id'])
    assert.deepEqual(cfg.crm_systems.map((s) => s.id), ['hubspot', 'zoho', 'salesforce', 'dynamics', 'freshsales'])
    const zoho = cfg.crm_systems.find((s) => s.id === 'zoho')
    assert.equal(zoho.pull.auth.token_prefix, 'Zoho-oauthtoken')

    // Placeholders need OAuth; <angle brackets> must be filled in.
    const body = { name: 'Zoho CRM', kind: 'crm', object: 'mw__customer', match_field: 'mw__external_id', list_path: 'data', mapping: zoho.mapping,
      pull: { ...zoho.pull, url: zoho.pull.url, auth: { ...zoho.pull.auth, token_url: `http://${crmHost}/oauth/v2/token`, client_id: 'ci-1' }, every_min: 15 },
      pull_secrets: { client_secret: 'cs-1', refresh_token: 'rt-1' } }
    assert.equal((await call('POST', '/connectors', { ...body, pull: { ...body.pull, auth: { kind: 'header', header_name: 'Authorization' } } }, admin)).status, 422)
    assert.equal((await call('POST', '/connectors', { ...body, pull: { ...body.pull, auth: { ...body.pull.auth, token_url: 'https://login.microsoftonline.com/<tenant-id>/oauth2/v2.0/token' } } }, admin)).status, 422)
    const made2 = await call('POST', '/connectors', body, admin)
    assert.equal(made2.status, 201, JSON.stringify(made2.body))
    const c = made2.body.connector
    assert.deepEqual(Object.entries(c.secrets_set).filter(([, v]) => v).map(([k]) => k), ['client_secret', 'refresh_token'])
    assert.equal(JSON.stringify(c).includes('rt-1') || JSON.stringify(c).includes('cs-1'), false)

    // A test reads only the first page and saves nothing.
    let r = await call('POST', `/connectors/${c.id}/pull`, { check: true }, admin)
    assert.deepEqual([r.status, r.body.received, r.body.created, r.body.pages], [200, 2, 2, 1], JSON.stringify(r.body))
    assert.equal((await call('GET', '/data/mw__customer', null, admin)).body.records.length, 0)
    // A real pull follows the pages; the token is reused.
    r = await call('POST', `/connectors/${c.id}/pull`, {}, admin)
    assert.deepEqual([r.body.received, r.body.created, r.body.pages], [3, 3, 2], JSON.stringify(r.body))
    assert.equal(tokenCalls, 1)
    assert.equal(lastAuth, 'Zoho-oauthtoken at-1')
    accounts[0].Phone = '9845033399'
    r = await call('POST', `/connectors/${c.id}/pull`, {}, admin)
    assert.deepEqual([r.body.created, r.body.updated], [0, 3])
    const forum = (await call('GET', '/data/mw__customer', null, admin)).body.records.find((x) => x.data.mw__external_id === '9001')
    assert.equal(forum.data.mw__phone, '+919845033399')
    assert.equal(forum.data.mw__name, 'Forum Mall')

    // A wrong secret: the pull fails with a reason, and the reason is in the log.
    await call('PUT', `/connectors/${c.id}`, { ...body, pull_secrets: { client_secret: 'wrong' } }, admin)
    r = await call('POST', `/connectors/${c.id}/pull`, {}, admin)
    assert.equal(r.status, 502)
    assert.match(r.body.message, /Sign-in was refused/)
    const log = (await call('GET', '/connectors', null, admin)).body.log
    assert.match(log[0].problems[0].errors[0], /Sign-in was refused/)
    // Fixed again; the refresh token kept from before.
    await call('PUT', `/connectors/${c.id}`, { ...body, pull_secrets: { client_secret: 'cs-1' } }, admin)
    assert.equal((await call('GET', '/connectors', null, admin)).body.connectors[0].secrets_set.refresh_token, true)

    // Scheduled: due now (the failed pull counted), then not again within 15 minutes.
    const { platformDb } = await import('../server/platform/db.ts')
    platformDb().prepare('UPDATE connector SET last_pull_at = ? WHERE connector_id = ?').run(new Date(Date.now() - 16 * 60_000).toISOString(), c.id)
    assert.equal(await runDuePulls(), 1)
    assert.equal(await runDuePulls(), 0)
    assert.equal((await call('GET', '/connectors', null, admin)).body.log[0].source, 'pull')
  } finally {
    server.close()
    crm.close()
  }
})

test('Connector protocols: CSV, Excel and XML in; their signature checked; POST and SOAP pulls with Basic and key sign-in; offset paging; only what changed; waiting on 429; OAuth sign-in by an admin; SFTP files with a pinned host key; write-back in their format; a fixed outgoing proxy', async () => {
  const http = await import('node:http')
  const net = await import('node:net')
  const zlib = await import('node:zlib')
  const { createHmac } = await import('node:crypto')
  const express = (await import('express')).default
  const ssh2 = (await import('ssh2')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const cn = await import('../server/platform/connectors.ts')
  const fmt = await import('../server/platform/connectorFormats.ts')
  const wb = await import('../server/platform/connectorWriteback.ts')
  const { platformDb } = await import('../server/platform/db.ts')

  // ---- Formats, on their own ----
  assert.deepEqual(fmt.tableToRecords(fmt.parseCsv('Loan No;Name;Note\r\nL-1;"Rao; S";"said ""yes"""\r\n')), [{ 'Loan No': 'L-1', Name: 'Rao; S', Note: 'said "yes"' }])
  const soap = fmt.parseXml('<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><r:ListResponse xmlns:r="urn:x"><r:Customer id="7"><r:Name>Asha &amp; Co</r:Name></r:Customer></r:ListResponse></s:Body></s:Envelope>')
  assert.deepEqual(cn.rowsOf(soap, 'Envelope.Body.ListResponse.Customer'), [{ '@id': '7', Name: 'Asha & Co' }])
  assert.throws(() => fmt.parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>'), /DOCTYPE/)
  assert.equal(cn.formatSince(new Date('2026-12-25T10:20:30.456Z'), 'iso_no_zone'), '2026-12-25T10:20:30')
  assert.equal(cn.formatSince(new Date('2026-12-25T10:20:30.456Z'), 'epoch_s'), '1798194030')
  assert.equal(cn.retryAfter('7'), 7)
  assert.equal(cn.nextPage({ kind: 'offset', param: '$skip', size: 2 }, {}, 'https://x.example/s?$top=2', 1, 2), 'https://x.example/s?%24top=2&%24skip=2')
  assert.deepEqual(wb.setAt({}, 'data[0].Phone', '1'), { data: [{ Phone: '1' }] })

  // A small Excel file: a shared-string header, a number kept as text, a date cell (format 14).
  const zip = (files) => {
    const locals = []
    const central = []
    let offset = 0
    for (const [name, text] of Object.entries(files)) {
      const raw = Buffer.from(text)
      const data = zlib.deflateRawSync(raw)
      const n = Buffer.from(name)
      const crc = zlib.crc32(raw)
      const lh = Buffer.alloc(30)
      lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(raw.length, 22); lh.writeUInt16LE(n.length, 26)
      const ch = Buffer.alloc(46)
      ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(data.length, 20); ch.writeUInt32LE(raw.length, 24); ch.writeUInt16LE(n.length, 28); ch.writeUInt32LE(offset, 42)
      locals.push(lh, n, data)
      central.push(ch, n)
      offset += 30 + n.length + data.length
    }
    const cd = Buffer.concat(central)
    const end = Buffer.alloc(22)
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(files).length, 8); end.writeUInt16LE(Object.keys(files).length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16)
    return Buffer.concat([...locals, cd, end])
  }
  const xlsx = zip({
    'xl/workbook.xml': '<workbook xmlns:r="r"><sheets><sheet name="Accounts" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    'xl/sharedStrings.xml': '<sst><si><t>CRM ID</t></si><si><t>Account Name</t></si><si><t>Since</t></si><si><t>Kaveri Traders</t></si></sst>',
    'xl/styles.xml': '<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="A2"><v>5001</v></c><c r="B2" t="s"><v>3</v></c><c r="C2" s="1"><v>46000</v></c></row></sheetData></worksheet>',
  })
  assert.deepEqual(fmt.readXlsx(xlsx), [{ 'CRM ID': '5001', 'Account Name': 'Kaveri Traders', Since: '2025-12-09' }])

  // ---- The other system (one fake server for its API, token address and write-back) ----
  const seen = { since: [], busy: 0, writes: [], soapBodies: [], proxied: 0, tunnels: 0 }
  const accounts = [{ ID: 'A1', NAME: 'Ganga Stores' }, { ID: 'A2', NAME: 'Yamuna Stores' }, { ID: 'A3', NAME: 'Kaveri Stores' }]
  const read = (req) => new Promise((r) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => r(b)) })
  const other = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x')
    const body = await read(req)
    const json = (s, v, h = {}) => { res.writeHead(s, { 'Content-Type': 'application/json', ...h }); res.end(v === null ? '' : JSON.stringify(v)) }
    if (u.pathname === '/token') {
      const f = new URLSearchParams(body)
      if (f.get('client_secret') !== 'cs-9') return json(401, { error: 'invalid_client' })
      if (f.get('grant_type') === 'authorization_code') return f.get('code') === 'good-code' && f.get('redirect_uri')?.endsWith('/api/v1/connect/oauth/callback') ? json(200, { access_token: 'at-code', refresh_token: 'rt-oauth', expires_in: 3600 }) : json(400, { error: 'invalid_grant' })
      if (f.get('grant_type') === 'refresh_token' && f.get('refresh_token') === 'rt-oauth') return json(200, { access_token: 'at-refreshed', expires_in: 3600 })
      return json(400, { error: 'unsupported_grant_type' })
    }
    if (u.pathname === '/soap') {
      if (req.headers.authorization !== `Basic ${Buffer.from('svc:pw-1').toString('base64')}`) return json(401, {})
      seen.soapBodies.push(body)
      const page = Number(/<page>(\d+)<\/page>/.exec(body)?.[1])
      const rows = page === 1 ? accounts.slice(0, 2) : page === 2 ? accounts.slice(2) : []
      res.writeHead(200, { 'Content-Type': 'text/xml; charset=utf-8' })
      return res.end(`<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><ListResponse>${rows.map((a) => `<Customer><ID>${a.ID}</ID><NAME>${a.NAME}</NAME></Customer>`).join('')}</ListResponse></soap:Body></soap:Envelope>`)
    }
    if (u.pathname === '/odata') {
      if (u.searchParams.get('api_key') !== 'k-1') return json(401, {})
      seen.since.push(u.searchParams.get('changed_since'))
      const skip = Number(u.searchParams.get('$skip') ?? 0)
      return json(200, { d: { results: accounts.slice(skip, skip + 2).map((a) => ({ __metadata: { type: 'X' }, BusinessPartner: a.ID, BusinessPartnerFullName: a.NAME, CreationDate: '/Date(1735689600000)/' })) } })
    }
    if (u.pathname === '/busy') {
      seen.busy++
      if (seen.busy === 1) return json(429, {}, { 'Retry-After': '1' })
      if (u.searchParams.get('forever')) return json(429, {}, { 'Retry-After': '120' })
      return json(200, { data: [] })
    }
    if (u.pathname === '/export.csv') {
      res.writeHead(200, { 'Content-Type': 'text/csv' })
      return res.end(u.searchParams.get('who') === 'oauth' ? `ID,NAME\nA8,Mahanadi Stores\n` : 'ID,NAME\nA9,Tapti Stores\n')
    }
    if (u.pathname.startsWith('/accounts')) {
      seen.writes.push({ method: req.method, path: u.pathname, auth: req.headers.authorization, body: body ? JSON.parse(body) : null })
      if (u.pathname === '/accounts/BAD') return json(400, { message: 'Phone format' })
      if (u.pathname === '/accounts/DOWN') return json(503, {})
      if (req.method === 'POST') return json(201, { id: 'NEW-1' })
      return json(204, null)
    }
    json(404, {})
  })
  await new Promise((r) => other.listen(0, '127.0.0.1', r))
  const oh = `127.0.0.1:${other.address().port}`

  // ---- An SFTP server with two files waiting ----
  const hostKey = ssh2.utils.generateKeyPairSync('ed25519')
  const files = new Map([['csv/accounts-1.csv', Buffer.from('CRM ID,Account Name\nS1,Narmada Agencies\nS2,Godavari Agencies\n')], ['csv/accounts-2.xlsx', xlsx], ['csv/readme.txt', Buffer.from('x')]])
  const sftpServer = new ssh2.Server({ hostKeys: [hostKey.private] }, (client) => {
    client.on('authentication', (ctx) => (ctx.method === 'password' && ctx.username === 'loader' && ctx.password === 'sftp-pw' ? ctx.accept() : ctx.reject(['password'])))
    client.on('error', () => {})
    client.on('ready', () => client.on('session', (accept) => accept().on('sftp', (acc) => {
      const sftp = acc()
      const { STATUS_CODE } = ssh2.utils.sftp
      const handles = new Map()
      let next = 0
      const handle = (v) => { const h = Buffer.alloc(4); h.writeUInt32BE(next++); handles.set(h.readUInt32BE(), v); return h }
      sftp.on('REALPATH', (id, p) => sftp.name(id, [{ filename: p, longname: p, attrs: {} }]))
      sftp.on('OPENDIR', (id, p) => sftp.handle(id, handle({ dir: p.replace(/^\.\/?/, '').replace(/\/$/, ''), done: false })))
      sftp.on('READDIR', (id, h) => {
        const d = handles.get(h.readUInt32BE())
        if (d.done) return sftp.status(id, STATUS_CODE.EOF)
        d.done = true
        const list = [...files.keys()].filter((k) => k.startsWith(`${d.dir}/`)).map((k) => ({ filename: k.slice(d.dir.length + 1), longname: `-rw-r--r-- 1 u g ${files.get(k).length} Dec 25 10:00 ${k}`, attrs: { mode: 0o100644, size: files.get(k).length, mtime: 1766656800, atime: 1766656800, uid: 0, gid: 0 } }))
        sftp.name(id, list)
      })
      sftp.on('OPEN', (id, p) => (files.has(p) ? sftp.handle(id, handle({ file: p })) : sftp.status(id, STATUS_CODE.NO_SUCH_FILE)))
      sftp.on('READ', (id, h, off, len) => {
        const f = files.get(handles.get(h.readUInt32BE()).file)
        if (off >= f.length) return sftp.status(id, STATUS_CODE.EOF)
        sftp.data(id, f.subarray(off, off + len))
      })
      sftp.on('FSTAT', (id, h) => sftp.attrs(id, { mode: 0o100644, size: files.get(handles.get(h.readUInt32BE()).file).length, uid: 0, gid: 0, atime: 0, mtime: 0 }))
      sftp.on('CLOSE', (id, h) => { handles.delete(h.readUInt32BE()); sftp.status(id, STATUS_CODE.OK) })
      sftp.on('RENAME', (id, from, to) => { files.set(to, files.get(from)); files.delete(from); sftp.status(id, STATUS_CODE.OK) })
    })))
  })
  await new Promise((r) => sftpServer.listen(0, '127.0.0.1', r))
  const sftpPort = sftpServer.address().port

  // ---- A forward proxy (absolute-form http and CONNECT tunnels) ----
  const proxy = http.createServer((req, res) => {
    seen.proxied++
    const u = new URL(req.url)
    const up = http.request({ host: u.hostname, port: u.port, path: u.pathname + u.search, method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res) })
    req.pipe(up)
  })
  proxy.on('connect', (req, sock, head) => {
    seen.tunnels++
    const [h, p] = req.url.split(':')
    const up = net.connect(Number(p), h, () => { sock.write('HTTP/1.1 200 Connection established\r\n\r\n'); up.write(head); up.pipe(sock); sock.pipe(up) })
    up.on('error', () => sock.destroy())
    sock.on('error', () => up.destroy())
  })
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r))

  process.env.WEBHOOK_ALLOWED_HOSTS = [process.env.WEBHOOK_ALLOWED_HOSTS, oh, `127.0.0.1:${sftpPort}`].filter(Boolean).join(',')
  const app = express()
  cn.connectorBodies(app)
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  let admin
  const call = async (method, path, body, token, headers = {}) => {
    const raw = Buffer.isBuffer(body) || typeof body === 'string'
    const r = await fetch(base + path, { method, redirect: 'manual', headers: { ...(raw ? {} : { 'Content-Type': 'application/json' }), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined || body === null ? undefined : raw ? body : JSON.stringify(body) })
    const text = await r.text()
    let parsed = null
    try { parsed = JSON.parse(text) } catch { parsed = text }
    return { status: r.status, body: parsed, headers: r.headers }
  }
  const customers = async () => (await call('GET', '/data/mw__customer?limit=200', null, admin)).body.records
  const mapping = [{ from: 'ID', to: 'mw__external_id' }, { from: 'NAME', to: 'mw__name' }]
  const baseBody = { kind: 'erp', object: 'mw__customer', match_field: 'mw__external_id', mapping }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Sindhu Facility', name: 'Ravi', username: 'ravi.sindhu', password: 'sindhu facility pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    admin = made.body.token
    const cfg = (await call('GET', '/connectors', null, admin)).body
    assert.deepEqual(cfg.erp_systems.map((s) => s.id), ['sap_odata_v2', 'sap_odata_v4', 'sftp_files'])
    assert.match(cfg.oauth_redirect, /\/api\/v1\/connect\/oauth\/callback$/)
    assert.deepEqual(cfg.egress, { via_proxy: false, ip: null })

    // 1. Push CSV, Excel and XML; the other system's signature is checked when set.
    const pushMap = [{ from: 'CRM ID', to: 'mw__external_id' }, { from: 'Account Name', to: 'mw__name' }, { from: 'Since', to: 'mw__customer_since' }]
    const push = await call('POST', '/connectors', { ...baseBody, name: 'Files pushed', mapping: pushMap, verify: { header: 'X-Sig', algorithm: 'sha256', encoding: 'hex', prefix: 'sha256=' }, pull_secrets: { signing_secret: 'whsec-1' } }, admin)
    assert.equal(push.status, 201, JSON.stringify(push.body))
    const key = push.body.key
    const sig = (b) => `sha256=${createHmac('sha256', 'whsec-1').update(b).digest('hex')}`
    const csv = 'CRM ID,Account Name\nP1,Krishna Mart\nP2,Tunga Mart\n'
    let r = await call('POST', '/connect/in', csv, key, { 'Content-Type': 'text/csv', 'X-Sig': 'sha256=00' })
    assert.deepEqual([r.status, r.body.code], [401, 'BAD_SIGNATURE'])
    r = await call('POST', '/connect/in', csv, key, { 'Content-Type': 'text/csv', 'X-Sig': sig(csv) })
    assert.deepEqual([r.status, r.body.created], [200, 2], JSON.stringify(r.body))
    r = await call('POST', '/connect/in?name=accounts.xlsx', xlsx, key, { 'Content-Type': 'application/octet-stream', 'X-Sig': sig(xlsx) })
    assert.deepEqual([r.status, r.body.created], [200, 1], JSON.stringify(r.body))
    assert.equal((await customers()).find((c) => c.data.mw__external_id === '5001').data.mw__customer_since, '2025-12-09')
    // XML, with a time in the signature: an old time is refused.
    const xmlBody = '<accounts><account><CRM_ID>X1</CRM_ID></account></accounts>'
    r = await call('PUT', `/connectors/${push.body.connector.id}`, { ...baseBody, name: 'Files pushed', list_path: 'accounts.account', mapping: [{ from: 'CRM_ID', to: 'mw__external_id' }, { from: 'NAME', to: 'mw__name' }], verify: { header: 'X-Sig', prefix: 'sha256=', timestamp_header: 'X-Time' } }, admin)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    r = await call('POST', '/connect/in', xmlBody, key, { 'Content-Type': 'application/xml', 'X-Sig': sig(xmlBody), 'X-Time': '100' })
    assert.deepEqual([r.status, r.body.code], [401, 'SIGNATURE_STALE'])
    const ts = String(Math.floor(Date.now() / 1000))
    r = await call('POST', '/connect/in', xmlBody, key, { 'Content-Type': 'application/xml', 'X-Sig': sig(`${ts}.${xmlBody}`), 'X-Time': ts })
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.failed, 1) // No name: refused, with the reason.
    // An upload by the admin, tested first.
    r = await call('POST', `/connectors/${push.body.connector.id}/upload?name=more.csv&check=true`, Buffer.from('CRM_ID,NAME\nU1,Upload Mart\n'), admin, { 'Content-Type': 'text/csv' })
    assert.deepEqual([r.status, r.body.test, r.body.file, r.body.created], [200, true, 'more.csv', 1], JSON.stringify(r.body))

    // 2. A SOAP API listed with POST, Basic sign-in, numbered pages in the body.
    const soapC = await call('POST', '/connectors', { ...baseBody, name: 'Loan system (SOAP)', list_path: 'Envelope.Body.ListResponse.Customer',
      pull: { url: `http://${oh}/soap`, method: 'POST', content_type: 'text/xml', soap_action: 'urn:List', body: '<Envelope><Body><List><page>{page}</page><since>{since}</since></List></Body></Envelope>', auth: { kind: 'basic', username: 'svc' }, paging: { kind: 'page', param: 'page', start: 1 } },
      pull_secrets: { password: 'pw-1' } }, admin)
    assert.equal(soapC.status, 201, JSON.stringify(soapC.body))
    r = await call('POST', `/connectors/${soapC.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, r.body.created, r.body.pages], [200, 3, 3], JSON.stringify(r.body))
    assert.match(seen.soapBodies[0], /<since>1970-01-01T00:00:00Z<\/since>/)
    // A GET with a body is refused.
    assert.equal((await call('POST', '/connectors', { ...baseBody, name: 'Bad', pull: { url: `http://${oh}/soap`, body: '<x/>' } }, admin)).status, 422)

    // 3. OData with a key in the address, $skip paging, and only what changed since the last pull.
    const od = await call('POST', '/connectors', { ...baseBody, name: 'SAP', list_path: 'd.results', mapping: [{ from: 'BusinessPartner', to: 'mw__external_id' }, { from: 'BusinessPartnerFullName', to: 'mw__name' }, { from: 'CreationDate', to: 'mw__customer_since' }],
      pull: { url: `http://${oh}/odata?$top=2&changed_since={since}`, auth: { kind: 'query', param: 'api_key' }, paging: { kind: 'offset', param: '$skip', size: 2 }, since_format: 'iso_no_zone' }, pull_secrets: { header_value: 'k-1' } }, admin)
    assert.equal(od.status, 201, JSON.stringify(od.body))
    r = await call('POST', `/connectors/${od.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, r.body.updated, r.body.pages], [200, 3, 2], JSON.stringify(r.body))
    assert.equal((await customers()).find((c) => c.data.mw__external_id === 'A1').data.mw__customer_since, '2025-01-01')
    r = await call('POST', `/connectors/${od.body.connector.id}/pull`, {}, admin)
    assert.equal(seen.since[0], '1970-01-01T00:00:00')
    assert.ok(Date.parse(`${seen.since[2]}Z`) > Date.now() - 6 * 60_000, seen.since.join(' | '))

    // 4. Told to slow down: waits as told and carries on; told to wait too long: a clear reason.
    const busy = await call('POST', '/connectors', { ...baseBody, name: 'Busy', pull: { url: `http://${oh}/busy` } }, admin)
    r = await call('POST', `/connectors/${busy.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, seen.busy], [200, 2], JSON.stringify(r.body))
    await call('PUT', `/connectors/${busy.body.connector.id}`, { ...baseBody, name: 'Busy', pull: { url: `http://${oh}/busy?forever=1` } }, admin)
    r = await call('POST', `/connectors/${busy.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, r.body.code], [502, 'PULL_FAILED'])
    assert.match(r.body.message, /slow down \(429/)

    // 5. OAuth: an admin signs in once in the browser; the refresh token is kept and used.
    const oc = await call('POST', '/connectors', { ...baseBody, name: 'CRM (sign in)', pull: { url: `http://${oh}/export.csv?who=oauth`, auth: { kind: 'oauth2', grant: 'authorization_code', authorize_url: `http://${oh}/authorize?access_type=offline`, token_url: `http://${oh}/token`, client_id: 'ci-9', scope: 'read' } }, pull_secrets: { client_secret: 'cs-9' } }, admin)
    assert.equal(oc.status, 201, JSON.stringify(oc.body))
    r = await call('POST', `/connectors/${oc.body.connector.id}/pull`, {}, admin)
    assert.match(r.body.message, /Not signed in yet/)
    r = await call('POST', `/connectors/${oc.body.connector.id}/oauth/start`, { return_to: 'http://app.example:5174' }, admin)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const go = new URL(r.body.url)
    assert.deepEqual([go.searchParams.get('access_type'), go.searchParams.get('client_id'), go.searchParams.get('response_type'), go.searchParams.get('scope')], ['offline', 'ci-9', 'code', 'read'])
    const state = go.searchParams.get('state')
    r = await call('GET', `/connect/oauth/callback?code=good-code&state=${state}`)
    assert.equal(r.status, 302, JSON.stringify(r.body))
    assert.match(r.headers.get('location'), /^http:\/\/app\.example:5174\/studio\/connections\?tab=systems&connector=con_[^&]+&oauth=ok$/)
    assert.equal((await call('GET', `/connect/oauth/callback?code=good-code&state=${state}`)).status, 400) // used once
    r = await call('POST', `/connectors/${oc.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, r.body.created], [200, 1], JSON.stringify(r.body))
    assert.equal((await call('GET', '/connectors', null, admin)).body.connectors.find((c) => c.id === oc.body.connector.id).secrets_set.refresh_token, true)

    // 6. SFTP: check shows the fingerprint; nothing is read until it is saved; then each file once.
    const sf = await call('POST', '/connectors', { ...baseBody, name: 'SFTP drop', mapping: [{ from: 'CRM ID', to: 'mw__external_id' }, { from: 'Account Name', to: 'mw__name' }], sftp: { host: '127.0.0.1', port: sftpPort, username: 'loader', dir: 'csv', pattern: 'accounts-*', after: 'move', move_to: 'done' }, pull_secrets: { password: 'sftp-pw' } }, admin)
    assert.equal(sf.status, 201, JSON.stringify(sf.body))
    const sid = sf.body.connector.id
    r = await call('POST', `/connectors/${sid}/files`, {}, admin)
    assert.deepEqual([r.status, r.body.code], [502, 'SFTP_FAILED'])
    assert.match(r.body.message, /fingerprint/)
    r = await call('POST', `/connectors/${sid}/files`, { check: true }, admin)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.match(r.body.fingerprint, /^SHA256:[A-Za-z0-9+/]{43}$/)
    assert.deepEqual(r.body.files.map((f) => f.name), ['accounts-1.csv', 'accounts-2.xlsx'])
    const fp = r.body.fingerprint
    assert.equal((await call('POST', `/connectors/${sid}/fingerprint`, { fingerprint: fp }, admin)).status, 200)
    r = await call('POST', `/connectors/${sid}/files`, {}, admin)
    assert.deepEqual([r.status, r.body.files, r.body.created + r.body.updated], [200, 2, 3], JSON.stringify(r.body))
    assert.deepEqual([...files.keys()].sort(), ['csv/readme.txt', 'done/accounts-1.csv', 'done/accounts-2.xlsx'])
    files.set('csv/accounts-1.csv', files.get('done/accounts-1.csv'))
    r = await call('POST', `/connectors/${sid}/files`, {}, admin)
    assert.equal(r.body.files, 0) // same name, time and size: read before
    // A different server key is refused.
    await call('POST', `/connectors/${sid}/fingerprint`, { fingerprint: `SHA256:${'A'.repeat(43)}` }, admin)
    r = await call('POST', `/connectors/${sid}/files`, {}, admin)
    assert.match(r.body.message, /not the one saved/)
    await call('POST', `/connectors/${sid}/fingerprint`, { fingerprint: fp }, admin)

    // 7. Write-back: changes made in MITHRA go to their API in their shape; the connector's own changes do not.
    const wbC = await call('POST', '/connectors', { ...baseBody, name: 'CRM write-back', mapping, pull: { url: `http://${oh}/export.csv`, auth: { kind: 'header', header_name: 'Authorization' } }, pull_secrets: { header_value: 'Token t-1' },
      writeback: { on: ['created', 'updated'], update: { method: 'PATCH', url: `http://${oh}/accounts/{id}` }, create: { method: 'POST', url: `http://${oh}/accounts`, id_path: 'id' }, fields: [{ from: 'mw__phone', to: 'properties.phone' }, { from: 'mw__name', to: 'properties.name' }] } }, admin)
    assert.equal(wbC.status, 201, JSON.stringify(wbC.body))
    // Write-back needs {id} in the update address.
    assert.equal((await call('POST', '/connectors', { ...baseBody, name: 'No id', pull: { url: `http://${oh}/x` }, writeback: { on: ['updated'], update: { url: `http://${oh}/accounts` }, fields: [{ from: 'mw__phone', to: 'phone' }] } }, admin)).status, 422)
    const outbox = () => platformDb().prepare('SELECT * FROM connector_outbox WHERE connector_id = ? ORDER BY created_at, rowid').all(wbC.body.connector.id)
    r = await call('POST', `/connectors/${wbC.body.connector.id}/pull`, {}, admin)
    assert.equal(r.body.created, 1, JSON.stringify(r.body))
    assert.equal(outbox().length, 0) // brought in by the connector: not sent back
    const a9 = (await customers()).find((c) => c.data.mw__external_id === 'A9')
    assert.equal((await call('PATCH', `/data/mw__customer/${a9.id}`, { mw__phone: '9845044401' }, admin)).status, 200)
    assert.equal(outbox().length, 1)
    await wb.runWritebacks()
    assert.deepEqual(seen.writes.at(-1), { method: 'PATCH', path: '/accounts/A9', auth: 'Token t-1', body: { properties: { phone: '+919845044401', name: 'Tapti Stores' } } })
    assert.equal(outbox()[0].status, 'sent', JSON.stringify(outbox()[0]))
    // A customer made in MITHRA is created there and gets their ID back (and that is not sent again).
    const fresh = await call('POST', '/data/mw__customer', { mw__name: 'New Narmada', mw__phone: '9845044402' }, admin)
    assert.equal(fresh.status, 201, JSON.stringify(fresh.body))
    await wb.runWritebacks()
    assert.deepEqual([seen.writes.at(-1).method, seen.writes.at(-1).path], ['POST', '/accounts'])
    assert.equal((await call('GET', `/data/mw__customer/${fresh.body.record.id}`, null, admin)).body.record.data.mw__external_id, 'NEW-1')
    assert.equal(outbox().filter((o) => o.status === 'queued').length, 0)
    // Refused: failed at once with their reason. Down: tried again later.
    const bad = await call('POST', '/data/mw__customer', { mw__name: 'Bad One', mw__external_id: 'BAD' }, admin)
    const down = await call('POST', '/data/mw__customer', { mw__name: 'Down One', mw__external_id: 'DOWN' }, admin)
    await call('PATCH', `/data/mw__customer/${bad.body.record.id}`, { mw__phone: '9845044403' }, admin)
    await call('PATCH', `/data/mw__customer/${down.body.record.id}`, { mw__phone: '9845044404' }, admin)
    await wb.runWritebacks()
    const byRec = (id) => outbox().filter((o) => o.record_id === id).at(-1)
    assert.deepEqual([byRec(bad.body.record.id).status, byRec(bad.body.record.id).last_status], ['failed', 400])
    assert.match(byRec(bad.body.record.id).last_error, /Phone format/)
    assert.deepEqual([byRec(down.body.record.id).status, byRec(down.body.record.id).attempts], ['queued', 1])
    const list = (await call('GET', `/connector-writebacks?connector=${wbC.body.connector.id}`, null, admin)).body.items
    assert.ok(list.some((i) => i.record_label === 'Bad One' && i.status === 'failed'), JSON.stringify(list))
    assert.equal((await call('POST', `/connector-writebacks/${byRec(bad.body.record.id).outbox_id}/resend`, {}, admin)).status, 200)

    // 8. A fixed outgoing address: everything goes through the proxy (http as absolute-form, SFTP as a CONNECT tunnel).
    process.env.CONNECTOR_PROXY = `http://127.0.0.1:${proxy.address().port}`
    process.env.CONNECTOR_EGRESS_IP = '203.0.113.7'
    assert.deepEqual((await call('GET', '/connectors', null, admin)).body.egress, { via_proxy: true, ip: '203.0.113.7' })
    r = await call('POST', `/connectors/${wbC.body.connector.id}/pull`, {}, admin)
    assert.deepEqual([r.status, seen.proxied > 0], [200, true], JSON.stringify(r.body))
    r = await call('POST', `/connectors/${sid}/files`, { check: true }, admin)
    assert.deepEqual([r.status, seen.tunnels > 0], [200, true], JSON.stringify(r.body))
  } finally {
    delete process.env.CONNECTOR_PROXY
    delete process.env.CONNECTOR_EGRESS_IP
    server.close()
    other.close()
    proxy.close()
    sftpServer.close()
  }
})

test('Connectors by feature: customers, the team and each kind of field work; an ID field added in one step; service tickets from another system become work orders given to the engineer it names (by mobile or code), or to a default person, taking the workflow’s assign step', async () => {
  const express = (await import('express')).default
  ;(await import('../server/platform/signup.ts')).resetSignupRate()
  const { platformRouter } = await import('../server/platform/routes.ts')
  const cn = await import('../server/platform/connectors.ts')
  const app = express()
  cn.connectorBodies(app)
  app.use(express.json())
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, body: await r.json() }
  }
  try {
    const made = await call('POST', '/auth/signup', { company: 'Krishna Lifts', name: 'Meera', username: 'meera.krishna', password: 'krishna lifts pass', industry: 'field-service' })
    assert.equal(made.status, 201, JSON.stringify(made.body))
    const admin = made.body.token
    const team = (await call('POST', '/setup/team', { rows: [{ name: 'Suresh Tech', phone: '9900118801', role: 'field_officer' }, { name: 'Imran Tech', phone: '9900118802', role: 'field_officer' }] }, admin)).body.results
    const [suresh, imran] = team
    const asset = await call('POST', '/data/mw__asset', { mw__name: 'Lift 3, Forum Mall', mw__asset_tag: 'LFT-3', mw__category: 'Lift', mw__customer: 'Forum Mall', mw__location: { lat: 12.9345, lng: 77.6112 } }, admin)
    assert.equal(asset.status, 201, JSON.stringify(asset.body))

    let cfg = (await call('GET', '/connectors', null, admin)).body
    assert.deepEqual(cfg.features.map((f) => f.id), ['customers', 'work:mw__work_order', 'team'])
    let wo = cfg.features.find((f) => f.id === 'work:mw__work_order')
    assert.deepEqual([wo.match_field, wo.assignee_field, wo.state_field, wo.noun], [null, 'mw__assignee', 'mw__status', 'job'])
    assert.equal(cfg.team.length, 2)
    // One step adds "ID in your system"; a second time changes nothing.
    assert.deepEqual((await call('POST', '/connectors/features/id-field', { object: 'mw__work_order' }, admin)).body.added, true)
    assert.deepEqual((await call('POST', '/connectors/features/id-field', { object: 'mw__work_order' }, admin)).body.added, false)
    cfg = (await call('GET', '/connectors', null, admin)).body
    wo = cfg.features.find((f) => f.id === 'work:mw__work_order')
    assert.deepEqual([wo.match_field, wo.match_label], ['mw__external_id', 'ID in your system'])

    // A default person only for field work, and only someone in the team.
    const body = { name: 'Helpdesk tickets', kind: 'other', object: 'mw__work_order', match_field: 'mw__external_id', list_path: 'tickets',
      mapping: [{ from: 'ticket_no', to: 'mw__external_id' }, { from: 'subject', to: 'mw__title' }, { from: 'asset', to: 'mw__asset' }, { from: 'type', to: 'mw__job_type' }, { from: 'raised_on', to: 'mw__reported_on' }, { from: 'engineer', to: 'mw__assignee' }], assign_to: imran.member_id }
    assert.equal((await call('POST', '/connectors', { ...body, assign_to: 'nobody' }, admin)).status, 422)
    assert.equal((await call('POST', '/connectors', { ...body, object: 'mw__asset', match_field: 'mw__asset_tag', mapping: [{ from: 'tag', to: 'mw__asset_tag' }] }, admin)).status, 422)
    const c = await call('POST', '/connectors', body, admin)
    assert.equal(c.status, 201, JSON.stringify(c.body))
    const push = (payload) => fetch(`${base}/connect/in`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${c.body.key}` }, body: JSON.stringify(payload) }).then(async (r) => ({ status: r.status, body: await r.json() }))
    const r = await push({ tickets: [
      { ticket_no: 'HD-1', subject: 'Lift stuck', asset: 'Lift 3, Forum Mall', type: 'Breakdown', raised_on: '2026-12-24', engineer: '+91 99001 18801' },
      { ticket_no: 'HD-2', subject: 'Quarterly service', asset: 'Lift 3, Forum Mall', type: 'Preventive maintenance', raised_on: '2026-12-24' },
      { ticket_no: 'HD-3', subject: 'Door sensor', asset: 'Lift 3, Forum Mall', type: 'Breakdown', raised_on: '2026-12-24', engineer: suresh.code },
    ] })
    assert.deepEqual([r.status, r.body.created, r.body.failed], [200, 3, 0], JSON.stringify(r.body))
    const jobs = (await call('GET', '/data/mw__work_order', null, admin)).body.records
    const job = (no) => jobs.find((j) => j.data.mw__external_id === no).data
    assert.deepEqual([job('HD-1').mw__assignee, job('HD-1').mw__status], [suresh.member_id, 'Assigned'])
    assert.deepEqual([job('HD-2').mw__assignee, job('HD-2').mw__status], [imran.member_id, 'Assigned'])
    assert.equal(job('HD-3').mw__assignee, suresh.member_id)
    // Sent again with another engineer: the job moves to them.
    const again = await push({ tickets: [{ ticket_no: 'HD-2', engineer: '9900118801' }] })
    assert.equal(again.body.updated, 1, JSON.stringify(again.body))
    const j2 = (await call('GET', '/data/mw__work_order', null, admin)).body.records.find((j) => j.data.mw__external_id === 'HD-2').data
    assert.equal(j2.mw__assignee, suresh.member_id)
  } finally {
    server.close()
  }
})

test('Location triggers: arriving after a stay, leaving after a visit, only the person named, accuracy and edge jitter ignored, stationary phones confirmed by the sweep, cleared at day end', async () => {
  const auto = await import('../server/platform/automation.ts')
  const geo = await import('../server/platform/geofence.ts')
  const o1 = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
  const o2 = data.listRecords('mw__officer', { where: 'mw__code:FO-02' }).records[0]
  const S = 'c__site'
  const F = (api_name, datatype, rest = {}) => ({ type: 'field', object: S, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...rest })
  const A = (api_name, trigger, actions) => ({ type: 'automation', object: S, api_name, label: api_name.slice(3).replaceAll('_', ' '), on_error: 'stop', recursive_allowed: false, trigger, actions })
  const base = [
    { type: 'object', api_name: S, label: 'Site', plural_label: 'Sites', key_prefix: 'QGS', name_field: 'c__name', behaviors: { location_aware: true, trackable_history: true } },
    F('c__name', 'text', { required: true }),
    F('c__spot', 'geo_point'),
    F('c__visitor', 'lookup', { lookup_object: 'mw__officer' }),
    F('c__note', 'text'),
  ]
  // Plan checks: the field must be a map point, the person field a link to the team; leaving with no stay warns.
  const bad = publish('Bad place triggers', [...base, A('c__bad', { kind: 'place_arrived', field: 'c__name', radius_m: 100, dwell_min: 0, person_field: 'c__note' }, [{ type: 'add_note', text: 'x' }])])
  const codes = bad.plan.errors.map((e) => e.code)
  assert.ok(codes.includes('AUTOMATION_PLACE_FIELD') && codes.includes('AUTOMATION_PLACE_PERSON'), codes.join())
  const ok = publish('Place triggers', [
    ...base,
    A('c__arrived', { kind: 'place_arrived', field: 'c__spot', radius_m: 100, dwell_min: 2, person_field: 'c__visitor' }, [{ type: 'add_note', text: '{person} reached {c__name}' }]),
    A('c__left', { kind: 'place_left', field: 'c__spot', radius_m: 100, dwell_min: 2 }, [{ type: 'update_record', values: { c__note: { value: 'visited' } } }]),
    A('c__passing', { kind: 'place_left', field: 'c__spot', radius_m: 100, dwell_min: 0 }, [{ type: 'add_note', text: 'passed' }]),
  ])
  assert.notEqual(ok.plan.status, 'invalid', JSON.stringify(ok.plan.errors))
  assert.ok(ok.plan.warnings.some((w) => w.code === 'AUTOMATION_PLACE_PASSING'))
  const site = data.createRecord(S, { c__name: 'Jayanagar depot', c__spot: { lat: 12.925, lng: 77.5938 }, c__visitor: o1.id })
  const runs = (n) => auto.listRuns({ automation: `${S}.${n}`, limit: '50' }).runs.filter((r) => r.record_id === site.id)
  const fo1 = { id: 'usr_geo_1', name: 'Asha Rao', person: o1.id }
  const fo2 = { id: 'usr_geo_2', name: 'Other officer', person: o2.id }
  const t0 = Date.parse('2026-12-25T05:00:00Z')
  const at = (min, dLatM, acc = 15) => ({ t: t0 + min * 60_000, lat: 12.925 + dLatM / 111_320, lng: 77.5938, acc })

  geo.checkPlaces(fo1, at(0, 2000))
  geo.checkPlaces(fo1, at(1, 10, 400)) // too inaccurate to count
  assert.equal(platformDb().prepare('SELECT COUNT(*) AS n FROM geo_presence WHERE user_id = ?').get(fo1.id).n, 0)
  geo.checkPlaces(fo1, at(2, 20))
  assert.equal(runs('c__arrived').length, 0, 'not yet: the stay is 2 minutes')
  geo.checkPlaces(fo2, at(2, 10))
  geo.checkPlaces(fo2, at(5, 10))
  assert.equal(runs('c__arrived').length, 0, 'only the person the site names')
  geo.checkPlaces(fo1, at(4.5, 30))
  const arrived = runs('c__arrived')
  assert.equal(arrived.length, 1)
  assert.equal(arrived[0].status, 'succeeded')
  assert.match(arrived[0].steps[0].detail, /Asha Rao reached Jayanagar depot/)
  assert.equal(arrived[0].event_meta.person, 'Asha Rao')
  geo.checkPlaces(fo1, at(5, 110)) // just past the edge, inside the margin: still there
  assert.equal(runs('c__left').length, 0)
  geo.checkPlaces(fo1, at(6, 20))
  geo.checkPlaces(fo1, at(7, 600))
  assert.equal(runs('c__left').filter((r) => r.event_meta.user_id === fo1.id).length, 1)
  assert.equal(data.getRecord(S, site.id).record.data.c__note, 'visited')
  assert.equal(runs('c__arrived').length, 1, 'one arrival per visit')
  // Back within 10 minutes: the same visit, no second arrival.
  geo.checkPlaces(fo1, at(9, 10))
  geo.checkPlaces(fo1, at(12, 10))
  assert.equal(runs('c__arrived').length, 1)

  // A phone that stops moving sends few fixes: the sweep confirms the stay from the open day's newest fix.
  const now = Date.now()
  platformDb().prepare("INSERT INTO app_user (user_id, tenant_id, username, display_name, password_hash, role, active, created_at, updated_at, person_object, person_record_id) VALUES ('usr_geo_3', 'tnt_demo', 'geo3', 'Still Officer', 'x', 'field_officer', 1, '2026-12-25', '2026-12-25', 'mw__officer', ?)").run(o1.id)
  platformDb().prepare("INSERT INTO work_day (day_id, tenant_id, user_id, work_date, started_at, source, last_t, last_lat, last_lng, last_acc) VALUES ('day_geo_3', 'tnt_demo', 'usr_geo_3', '2026-12-25', ?, 'phone', ?, 12.925, 77.5938, 10)").run(new Date(now - 3_600_000).toISOString(), now - 60_000)
  actorStore.run({ id: 'usr_geo_3', name: 'Still Officer', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: o1.id }, () =>
    geo.checkPlaces({ id: 'usr_geo_3', name: 'Still Officer', person: o1.id }, { t: now - 3 * 60_000, lat: 12.925, lng: 77.5938, acc: 10 }))
  assert.equal(runs('c__arrived').length, 1)
  assert.ok(geo.sweepPlaces(now) >= 1)
  assert.equal(runs('c__arrived').length, 2)
  assert.equal(geo.sweepPlaces(now), 0, 'once per visit')
  geo.clearPlaces('usr_geo_3')
  assert.equal(platformDb().prepare("SELECT COUNT(*) AS n FROM geo_presence WHERE user_id = 'usr_geo_3'").get().n, 0)
})

test('Push to the Android app (Firebase HTTP v1): signed service-account sign-in, the token reused, sends per install, dead installs dropped, never without FCM_SERVICE_ACCOUNT', async () => {
  const crypto = await import('node:crypto')
  const fs = await import('node:fs')
  const os = await import('node:os')
  const path = await import('node:path')
  const auth = await import('../server/platform/auth.ts')
  const ch = await import('../server/platform/channels.ts')
  const fcm = await import('../server/platform/fcm.ts')
  const saved = { VAPID_SUBJECT: process.env.VAPID_SUBJECT, FCM_SERVICE_ACCOUNT: process.env.FCM_SERVICE_ACCOUNT }
  delete process.env.VAPID_SUBJECT
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
  const file = path.join(os.tmpdir(), `mithra-fcm-${process.pid}.json`)
  fs.writeFileSync(file, JSON.stringify({ type: 'service_account', project_id: 'mithra-test', client_email: 'push@mithra-test.iam.gserviceaccount.com', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }), token_uri: 'https://oauth2.googleapis.com/token' }))
  const calls = []
  fcm.setFcmFetch(async (url, init) => {
    calls.push({ url: String(url), init })
    if (String(url).endsWith('/token')) {
      const jwt = new URLSearchParams(String(init.body)).get('assertion').split('.')
      assert.ok(crypto.verify('RSA-SHA256', Buffer.from(`${jwt[0]}.${jwt[1]}`), publicKey, Buffer.from(jwt[2], 'base64url')), 'signed with the service account key')
      const claims = JSON.parse(Buffer.from(jwt[1], 'base64url').toString())
      assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging')
      return new Response(JSON.stringify({ access_token: 'ya29.test', expires_in: 3600 }), { status: 200 })
    }
    const body = JSON.parse(init.body)
    if (body.message.token.startsWith('dead')) return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } }), { status: 404 })
    return new Response(JSON.stringify({ name: 'projects/mithra-test/messages/1' }), { status: 200 })
  })
  try {
    const id = auth.insertUser({ tenant: 'tnt_demo', username: 'fcm.officer', name: 'FCM officer', role: 'field_officer', password: 'Password-123' })
    const me = { id, name: 'FCM officer', role: 'field_officer', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
    delete process.env.FCM_SERVICE_ACCOUNT
    actorStore.run(me, () => assert.throws(() => fcm.registerDevice({ token: 'live-token-0123456789abcdef', platform: 'android' }), (e) => e.code === 'CHANNEL_NOT_READY'))
    process.env.FCM_SERVICE_ACCOUNT = file
    assert.equal(ch.providerOf('push'), 'fcm')
    actorStore.run(me, () => {
      fcm.registerDevice({ token: 'live-token-0123456789abcdef', platform: 'android' })
      assert.equal(fcm.registerDevice({ token: 'dead-token-0123456789abcdef', platform: 'android' }).devices, 2)
      assert.equal(ch.myPreferences().push.app, true)
      assert.equal(ch.queueExternal(id, ['push'], { messageId: 'fm1', title: 'Visit due', body: 'Ravi at 11:00', urgency: 'urgent', source: 'test:fcm', link: '/work' }), 2)
    })
    await actorStore.run(me, () => ch.runOutbox())
    const sends = calls.filter((c) => c.url.includes('/messages:send'))
    assert.equal(sends.length, 2)
    assert.equal(calls.filter((c) => c.url.endsWith('/token')).length, 1, 'the access token is reused')
    assert.equal(sends[0].url, 'https://fcm.googleapis.com/v1/projects/mithra-test/messages:send')
    assert.equal(sends[0].init.headers.Authorization, 'Bearer ya29.test')
    const msg = JSON.parse(sends.find((s) => s.init.body.includes('live-')).init.body).message
    assert.deepEqual([msg.notification.title, msg.data.url, msg.android.priority], ['Visit due', '/work', 'high'])
    const rows = platformDb().prepare("SELECT status, provider FROM ntf_outbox WHERE source = 'test:fcm' ORDER BY status").all()
    assert.ok(rows.some((r) => r.status === 'sent' && r.provider === 'fcm'), JSON.stringify(rows))
    assert.equal(platformDb().prepare("SELECT COUNT(*) AS n FROM ntf_fcm_token WHERE token LIKE 'dead%'").get().n, 0, 'an unregistered install is dropped')
    actorStore.run(me, () => assert.equal(fcm.forgetDevice('live-token-0123456789abcdef').devices, 0))
  } finally {
    fcm.setFcmFetch(null)
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    fs.rmSync(file, { force: true })
  }
})

test('Registered templates: SMS goes as the DLT-registered text (shown with {#var#}), free-text SMS to +91 is refused when DLT is required, WhatsApp goes by its approved Content SID with filled values', async () => {
  const ch = await import('../server/platform/channels.ts')
  const { dltPattern } = await import('../shared/metadata.ts')
  const o = 'c__parcel'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const base = [
    { type: 'object', api_name: o, label: 'Parcel', plural_label: 'Parcels', key_prefix: 'QPC', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__mobile', 'phone', { pii_class: 'personal' }), f('c__agrees', 'checkbox'),
  ]
  const SID = 'HX' + 'ab12'.repeat(8)
  const N = (rest) => ({ type: 'notification', object: o, api_name: 'c__out', label: 'Out for delivery', title: 'Parcel {c__name}', body: 'Out for delivery.', urgency: 'urgent', recipients: { contact: { field: 'c__mobile', consent_field: 'c__agrees' } }, channels: ['sms', 'whatsapp'], ...rest })
  const sms = { dlt_template_id: '1107169876543210123', text: 'Parcel {c__name} is out for delivery. Stop: {stop_link} -ACME' }
  const wa = { content_sid: SID, variables: ['{c__name}', '{stop_link}'] }
  const planOnly = (defs) => {
    const cs = reg.openChangeset('Template checks', 'api')
    for (const d of defs) reg.stageComponent(cs, d)
    return reg.computePlan(cs).errors.map((e) => e.code)
  }
  assert.ok(planOnly([...base, N({ sms_template: { ...sms, text: 'Parcel {c__name} is out. -ACME' } })]).includes('SMS_TEMPLATE_STOP'))
  assert.ok(planOnly([...base, N({ sms_template: { ...sms, text: 'Hi {c__nope} {stop_link}' } })]).includes('REFERENCED_COMPONENT'))
  assert.ok(planOnly([...base, N({ channels: ['whatsapp'], sms_template: sms })]).includes('TEMPLATE_CHANNEL_OFF'))
  assert.equal(dltPattern(sms.text), 'Parcel {#var#} is out for delivery. Stop: {#var#} -ACME')
  const A = { type: 'automation', object: o, api_name: 'c__tell', label: 'Tell', trigger: { kind: 'record_created' }, actions: [{ type: 'notify', notification: 'c__out' }], on_error: 'continue', recursive_allowed: false }
  const { plan } = publish('Registered templates', [...base, N({ sms_template: sms, whatsapp_template: wa }), A])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))

  const keep = ['SMS_PROVIDER', 'WHATSAPP_PROVIDER', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_WHATSAPP_FROM', 'TWILIO_MESSAGING_SERVICE_SID', 'PUBLIC_URL', 'SMS_DLT_ENTITY_ID']
  const saved = Object.fromEntries(keep.map((k) => [k, process.env[k]]))
  const realFetch = globalThis.fetch
  const sent = []
  globalThis.fetch = async (url, init) => {
    if (String(url).startsWith('https://api.twilio.com/')) {
      sent.push(Object.fromEntries(new URLSearchParams(String(init.body))))
      return new Response('{}', { status: 201 })
    }
    return realFetch(url, init)
  }
  try {
    delete process.env.TWILIO_MESSAGING_SERVICE_SID
    Object.assign(process.env, { SMS_PROVIDER: 'twilio', WHATSAPP_PROVIDER: 'twilio', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+15005550006', TWILIO_WHATSAPP_FROM: '+14155238886', PUBLIC_URL: 'https://mithra.example', SMS_DLT_ENTITY_ID: '1101234567890123456' })
    data.createRecord(o, { c__name: 'PX-77', c__mobile: '9876543210', c__agrees: true })
    await ch.runOutbox(Date.now() + 1000)
    const smsSent = sent.find((x) => !x.To.startsWith('whatsapp:'))
    assert.match(smsSent.Body, /^Parcel PX-77 is out for delivery\. Stop: https:\/\/mithra\.example\/optout\/[\w.-]+ -ACME$/)
    const waSent = sent.find((x) => x.To.startsWith('whatsapp:'))
    assert.equal(waSent.ContentSid, SID)
    assert.equal(waSent.Body, undefined)
    const vars = JSON.parse(waSent.ContentVariables)
    assert.equal(vars['1'], 'PX-77')
    assert.match(vars['2'], /^https:\/\/mithra\.example\/optout\//)

    // Without a registered text, SMS to an Indian number is not sent at all while DLT is required.
    publish('No DLT text', [N({ sms_template: undefined, whatsapp_template: undefined, channels: ['sms'] })])
    sent.length = 0
    const r = data.createRecord(o, { c__name: 'PX-78', c__mobile: '9876543211', c__agrees: true })
    await ch.runOutbox(Date.now() + 1000)
    assert.equal(sent.length, 0)
    const run = (await import('../server/platform/automation.ts')).listRuns({ automation: `${o}.c__tell`, limit: '5' }).runs.find((x) => x.record_id === r.id)
    assert.match(run.steps[0].detail, /DLT-registered text/)
  } finally {
    globalThis.fetch = realFetch
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
  }
})

test('Combined charts: two to four grouped reports side by side, lined up by group, one scale only, run as the viewer, explained when they no longer fit', async () => {
  const combos = await import('../server/platform/reportCombos.ts')
  const o = 'c__incident'
  const R = (api_name, rest) => ({ type: 'report', object: o, api_name, label: api_name.slice(3).replaceAll('_', ' '), chart: 'bar', on_dashboard: true, ...rest })
  const { plan } = publish('Reports to combine', [
    R('c__count_by_sev', { measure: { agg: 'count' }, group_by: { field: 'c__severity' } }),
    R('c__open_by_sev', { measure: { agg: 'count' }, group_by: { field: 'c__severity' }, filter: "c__severity <> 'low'" }),
    R('c__cost_by_sev', { measure: { agg: 'sum', field: 'c__cost' }, group_by: { field: 'c__severity' } }),
    R('c__all_count', { measure: { agg: 'count' }, chart: 'number' }),
  ])
  assert.notEqual(plan.status, 'invalid', JSON.stringify(plan.errors))
  const mismatch = (reports) => assert.throws(() => combos.createCombo({ label: 'x', reports }), (e) => e.code === 'COMBO_MISMATCH')
  mismatch([`${o}.c__count_by_sev`, `${o}.c__cost_by_sev`])
  mismatch([`${o}.c__count_by_sev`, `${o}.c__all_count`])
  mismatch([`${o}.c__count_by_sev`, `${o}.c__nope`])
  const c = combos.createCombo({ label: 'All and serious', reports: [`${o}.c__count_by_sev`, `${o}.c__open_by_sev`] })
  const r = combos.runCombo(c.id, {})
  assert.equal(r.series.length, 2)
  assert.equal(r.currency, false)
  const low = r.groups.find((g) => /low/i.test(g.label))
  assert.ok(low && low.values[0] > 0 && low.values[1] === null, JSON.stringify(r.groups))
  const all = r.groups.reduce((n, g) => n + (g.values[0] ?? 0), 0)
  assert.equal(all, r.series[0].total)
  assert.ok(combos.listCombos().combos.some((x) => x.id === c.id && x.reports[1].label === 'open by sev'))
  // A report removed later: the chart says why it cannot be drawn.
  publish('Drop one', [], { deletions: [['report', `${o}.c__open_by_sev`]] })
  assert.throws(() => combos.runCombo(c.id, {}), (e) => e.code === 'COMBO_MISMATCH' && /no published report/.test(e.message))
  assert.equal(combos.deleteCombo(c.id).combos.some((x) => x.id === c.id), false)
})

test('Keys for one branch: a key limited to one value of a field reads only those records, creates in that branch, cannot move records out, and needs the field on every record type', async () => {
  const keys = await import('../server/platform/apiKeys.ts')
  const o = 'c__branch_lead'
  const f = (api_name, datatype, extra = {}) => ({ type: 'field', object: o, api_name, label: api_name.slice(3), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  publish('Branch leads', [
    { type: 'object', api_name: o, label: 'Branch lead', plural_label: 'Branch leads', key_prefix: 'QBL', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'text', { required: true }), f('c__branch', 'text'),
  ])
  const snap = reg.latestSnapshot().snap
  const objects = Object.keys(snap.objects)
  const names = (x) => (snap.fields[x] ?? []).map((y) => y.api_name)
  data.createRecord(o, { c__name: 'North lead', c__branch: 'Jayanagar' })
  data.createRecord(o, { c__name: 'South lead', c__branch: 'Whitefield' })
  expectCode(() => keys.createKey({ label: 'Mixed', objects: [o, 'c__key_target'], access: 'read', limit: { field: 'c__branch', value: 'Jayanagar' } }, objects, names), 'KEY_LIMIT_FIELD')
  const { token, key } = keys.createKey({ label: 'Jayanagar DSA', objects: [o], access: 'write', limit: { field: 'c__branch', value: 'Jayanagar' } }, objects, names)
  assert.deepEqual(key.limit, { field: 'c__branch', value: 'Jayanagar' })
  const actor = keys.actorForKey(token, { method: 'GET', path: `/data/${o}` })
  await actorStore.run(actor, async () => {
    const seen = data.listRecords(o, { limit: '50' }).records.map((r) => r.data.c__name)
    assert.deepEqual(seen, ['North lead'])
    const south = platformDb().prepare("SELECT id FROM rec WHERE object = ? AND json_extract(data, '$.c__name') = 'South lead'").get(o).id
    expectCode(() => data.getRecord(o, south), 'RECORD_NOT_FOUND')
    const made = data.createRecord(o, { c__name: 'New lead' })
    assert.equal(made.data.c__branch, 'Jayanagar')
    expectCode(() => data.createRecord(o, { c__name: 'Elsewhere', c__branch: 'Whitefield' }), 'FORBIDDEN')
    expectCode(() => data.updateRecord(o, made.id, { c__branch: 'Whitefield' }, null), 'FORBIDDEN')
    data.updateRecord(o, made.id, { c__name: 'New lead (called)' }, null)
  })
})

test('Kissflow-style approvals: parallel sign-offs, handing a step to someone, out of office, and the late-approvals report', async () => {
  const wf = await import('../server/platform/workflow.ts')
  const def = reg.loadComponents().get('workflow:mw__waiver_request.mw__waiver_approval').def
  const together = { ...def, transitions: def.transitions.map((t) => (t.approval ? { ...t, approval: { ...t.approval, mode: 'together', steps: [{ label: 'Branch check', roles: ['branch_manager'], sla_hours: 1 }, { label: 'Head office check', roles: ['head_office'], sla_hours: 2 }] } } : t)) }
  assert.notEqual(publish('Parallel waiver sign-off', [together]).plan.status, 'invalid')

  const officers = data.listRecords('mw__officer', { limit: '500' }).records
  const o1 = officers.find((o) => o.data.mw__code === 'FO-01')
  const o2 = officers.find((o) => o.data.mw__code === 'FO-02')
  const now = new Date().toISOString()
  const user = (id, name, role, person = null) => {
    platformDb().prepare("INSERT OR IGNORE INTO app_user (user_id, tenant_id, username, display_name, password_hash, role, person_object, person_record_id, active, created_at, updated_at) VALUES (?, 'tnt_demo', ?, ?, 'none', ?, ?, ?, 1, ?, ?)")
      .run(id, id, name, role, person ? 'mw__officer' : null, person, now, now)
    return { id, name, role, tenant_id: 'tnt_demo', person_object: person ? 'mw__officer' : null, person_record_id: person }
  }
  const fo1 = user('usr_k_fo1', 'Field one', 'field_officer', o1.id)
  const fo2 = user('usr_k_fo2', 'Field two', 'field_officer', o2.id)
  const bm = user('usr_k_bm', 'Branch head', 'branch_manager')
  const ho = user('usr_k_ho', 'Head office', 'head_office')
  const admin2 = user('usr_k_admin2', 'Second admin', 'org_admin')
  const as = (a, fn) => actorStore.run(a, fn)
  const borrower = data.listRecords('mw__borrower', { limit: '500' }).records.find((b) => b.data.mw__officer === o1.id)
  const W = 'mw__waiver_request'
  const submit = (amount) => {
    const r = as(fo1, () => data.createRecord(W, { mw__title: `K waiver ${amount}`, mw__borrower: borrower.id, mw__kind: 'Late fee', mw__amount: amount }))
    return { id: r.id, apr: as(fo1, () => wf.runTransition(W, r.id, 'submit', { values: { mw__reason: 'Kissflow test' } })).workflow.pending }
  }

  // Together: both steps open at once, each on its own deadline; all must approve.
  const a = submit(900)
  assert.equal(a.apr.mode, 'together')
  assert.deepEqual(a.apr.open_steps, [0, 1])
  assert.equal(a.apr.steps.filter((s) => s.state === 'current').length, 2)
  const a1 = as(ho, () => wf.decideApproval(a.apr.id, { decision: 'approve', comment: 'HO fine' }))
  assert.equal(a1.status, 'pending')
  assert.deepEqual(a1.steps.map((s) => s.state), ['current', 'approved'])
  expectCode(() => as(ho, () => wf.decideApproval(a.apr.id, { decision: 'approve' })), 'FORBIDDEN')
  assert.equal(as(fo1, () => data.getRecord(W, a.id)).record.data.mw__status, 'Submitted')
  const a2 = as(bm, () => wf.decideApproval(a.apr.id, { decision: 'approve' }))
  assert.equal(a2.status, 'approved')
  assert.equal(as(fo1, () => data.getRecord(W, a.id)).record.data.mw__status, 'Approved')
  // One rejection rejects the whole request.
  const b = submit(950)
  const rj = as(bm, () => wf.decideApproval(b.apr.id, { decision: 'reject', comment: 'No' }))
  assert.equal(rj.status, 'rejected')
  assert.equal(as(fo1, () => data.getRecord(W, b.id)).record.data.mw__status, 'Rejected')

  // Reassign: to someone who can see the record and did not submit it; only they decide it then.
  const c = submit(980)
  expectCode(() => as(fo2, () => wf.reassignStep(c.apr.id, { user_id: admin2.id, step: 1 })), 'RECORD_NOT_FOUND')
  expectCode(() => as(bm, () => wf.reassignStep(c.apr.id, { user_id: fo1.id, step: 1 })), 'REASSIGN_TO_SUBMITTER')
  expectCode(() => as(bm, () => wf.reassignStep(c.apr.id, { user_id: fo2.id, step: 1 })), 'REASSIGN_CANNOT_SEE')
  const people = as(bm, () => wf.approvalPeople(c.apr.id)).people.map((p) => p.id)
  assert.ok(people.includes(admin2.id) && people.includes(ho.id))
  assert.ok(!people.includes(fo1.id) && !people.includes(fo2.id) && !people.includes(bm.id))
  const handed = as(bm, () => wf.reassignStep(c.apr.id, { user_id: admin2.id, step: 1, comment: 'HO is travelling' }))
  assert.equal(handed.steps[1].assignee.name, 'Second admin')
  assert.equal(handed.decisions.at(-1).action, 'reassigned')
  expectCode(() => as(ho, () => wf.decideApproval(c.apr.id, { decision: 'approve' })), 'FORBIDDEN')
  assert.equal(platformDb().prepare("SELECT COUNT(*) AS n FROM ntf_message WHERE user_id = ? AND source = 'system:approvals'").get(admin2.id).n, 1)
  const c1 = as(admin2, () => wf.decideApproval(c.apr.id, { decision: 'approve' }))
  assert.deepEqual(c1.steps.map((s) => s.state), ['current', 'approved'])

  // Out of office: the head office person lets the second admin decide for them; the decision says so.
  const d = submit(990)
  expectCode(() => as(admin2, () => wf.decideApproval(d.apr.id, { decision: 'approve' })), 'FORBIDDEN')
  expectCode(() => as(fo1, () => wf.createDelegation({ to_user: admin2.id, starts_on: '2026-01-01', ends_on: '2030-01-01' })), 'FORBIDDEN')
  const today = data.todayIst()
  const later = new Date(Date.parse(today) + 3 * 86_400_000).toISOString().slice(0, 10)
  expectCode(() => as(ho, () => wf.createDelegation({ to_user: admin2.id, starts_on: later, ends_on: today })), 'DATES')
  expectCode(() => as(ho, () => wf.createDelegation({ to_user: ho.id, starts_on: today, ends_on: later })), 'DELEGATE_SELF')
  const dl = as(ho, () => wf.createDelegation({ to_user: admin2.id, starts_on: today, ends_on: later, note: 'On leave' }))
  assert.equal(dl.status, 'active')
  expectCode(() => as(ho, () => wf.createDelegation({ to_user: bm.id, starts_on: today, ends_on: today })), 'DELEGATION_OVERLAP')
  assert.equal(as(admin2, () => wf.listDelegations()).for_others[0].from.name, 'Head office')
  const mine = as(admin2, () => wf.listApprovals({ box: 'mine' })).approvals.find((x) => x.id === d.apr.id)
  assert.equal(mine.on_behalf_of.name, 'Head office')
  const d1 = as(admin2, () => wf.decideApproval(d.apr.id, { decision: 'approve' }))
  const last = d1.decisions.at(-1)
  assert.equal(last.on_behalf_of, ho.id)
  assert.equal(last.on_behalf_of_name, 'Head office')
  as(ho, () => wf.cancelDelegation(dl.id))
  const e = submit(995)
  expectCode(() => as(admin2, () => wf.decideApproval(e.apr.id, { decision: 'approve' })), 'FORBIDDEN')

  // Late approvals: a step past its deadline shows in the report, open or decided late.
  platformDb().prepare('UPDATE wf_approval SET submitted_at = ?, step_started_at = ? WHERE approval_id = ?').run(new Date(Date.now() - 3 * 3_600_000).toISOString(), new Date(Date.now() - 3 * 3_600_000).toISOString(), e.apr.id)
  const dues = wf.openStepDues(platformDb().prepare('SELECT * FROM wf_approval WHERE approval_id = ?').get(e.apr.id))
  assert.equal(dues.length, 2)
  const late = as(bm, () => wf.listApprovals({ box: 'late' }))
  const row = late.approvals.find((x) => x.id === e.apr.id)
  assert.deepEqual(row.late_steps.map((s) => s.label).sort(), ['Branch check', 'Head office check'])
  assert.ok(row.late_steps.every((s) => s.hours_late >= 0.9 && s.done_at === null))
  assert.ok(late.late.by_step.some((s) => s.label === 'Branch check' && s.still_waiting >= 1))
  assert.ok(!late.approvals.some((x) => x.id === a.apr.id), 'decided in time is not late')
  publish('Back to one after another', [def])
})

test('Line items, filled-from-link fields, and board and calendar views: totals with SUM_OF, row formulas, copies from the linked record, and plan checks', () => {
  const f = (object, api_name, datatype, extra = {}) => ({ type: 'field', object, api_name, label: api_name.slice(3).replace(/_/g, ' '), datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const S = 'c__shop'
  const O = 'c__order'
  const area = (values) => ({ picklist_values: values.map((v) => ({ value: v, label: v })) })
  const lines = f(O, 'c__lines', 'line_items', { table: { max_rows: 3, columns: [
    { key: 'item', label: 'Item', datatype: 'text', required: true },
    { key: 'qty', label: 'Quantity', datatype: 'number', required: true },
    { key: 'rate', label: 'Rate', datatype: 'currency' },
    { key: 'amount', label: 'Amount', datatype: 'currency', formula: 'qty * rate' },
  ] } })
  const base = [
    { type: 'object', api_name: S, label: 'Shop', plural_label: 'Shops', key_prefix: 'QSH', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f(S, 'c__name', 'text', { required: true }), f(S, 'c__area', 'picklist', area(['North', 'South'])),
    { type: 'object', api_name: O, label: 'Order', plural_label: 'Orders', key_prefix: 'QOR', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f(O, 'c__name', 'text', { required: true }), f(O, 'c__shop', 'lookup', { lookup_object: S }),
    f(O, 'c__area', 'picklist', { ...area(['North', 'South', 'East']), fill_from: { lookup: 'c__shop', field: 'c__area' } }),
    lines,
    f(O, 'c__total', 'formula', { formula: 'SUM_OF(c__lines, "amount")', formula_type: 'number' }),
    f(O, 'c__count', 'formula', { formula: 'COUNT_OF(c__lines)', formula_type: 'number' }),
    f(O, 'c__due', 'date'), f(O, 'c__stage', 'picklist', area(['New', 'Packed', 'Sent'])),
    { type: 'list_view', object: O, api_name: 'c__board', label: 'Board', columns: ['c__name'], default_view: 'board', board_field: 'c__stage' },
    { type: 'list_view', object: O, api_name: 'c__cal', label: 'Calendar', columns: ['c__name'], default_view: 'calendar', date_field: 'c__due' },
  ]

  // Plan checks.
  const swap = (key, patch) => base.map((d) => (d.api_name === key && (d.object === O || d.type === 'list_view') ? { ...d, ...patch } : d))
  const codes = (defs) => publish('Bad', defs).plan.errors.map((e) => e.code)
  assert.ok(codes(swap('c__total', { formula: 'SUM_OF(c__lines, "price")' })).includes('ROWS_UNKNOWN_COLUMN'))
  assert.ok(codes(swap('c__total', { formula: 'SUM_OF(c__lines, "item")' })).includes('ROWS_COLUMN_NOT_NUMBER'))
  assert.ok(codes(swap('c__total', { formula: 'SUM_OF(c__name, "amount")' })).includes('ROWS_NOT_TABLE'))
  assert.ok(codes(swap('c__area', area(['North']))).includes('FILL_TYPE'))
  assert.ok(codes(swap('c__area', { fill_from: { lookup: 'c__name', field: 'c__area' } })).includes('FILL_LOOKUP'))
  assert.ok(codes(swap('c__board', { board_field: 'c__name' })).includes('BOARD_FIELD_TYPE'))
  assert.ok(codes(swap('c__cal', { date_field: undefined })).includes('CALENDAR_FIELD_MISSING'))
  assert.ok(codes(swap('c__cal', { date_field: 'c__stage' })).includes('CALENDAR_FIELD_TYPE'))
  const badCols = (cols) => codes(swap('c__lines', { table: { max_rows: 3, columns: cols } }))
  assert.ok(badCols([{ key: 'item', label: 'Item', datatype: 'text' }, { key: 'x', label: 'X', datatype: 'number', formula: 'nope * 2' }]).includes('WEL_UNKNOWN_FIELD'))
  assert.ok(badCols([{ key: 'item', label: 'Item', datatype: 'text', formula: '1' }]).includes('TABLE_FORMULA_TYPE'))
  assert.ok(badCols([{ key: 'kind', label: 'Kind', datatype: 'picklist' }]).includes('TABLE_OPTIONS_MISSING'))
  assert.ok(codes(swap('c__lines', { table: undefined })).includes('TABLE_COLUMNS_MISSING'))
  const good = publish('Orders with line items', base)
  assert.notEqual(good.plan.status, 'invalid', JSON.stringify(good.plan.errors))

  // Rows: blank rows dropped, typed amounts ignored (worked out from the row), totals added up.
  const north = data.createRecord(S, { c__name: 'Anand Stores', c__area: 'North' })
  const south = data.createRecord(S, { c__name: 'Bala Traders', c__area: 'South' })
  const o = data.createRecord(O, { c__name: 'Order 1', c__shop: north.id, c__area: 'East', c__due: '2026-12-28', c__stage: 'New', c__lines: [
    { item: 'Soap', qty: '3', rate: 40 }, { item: '', qty: '', rate: '' }, { item: 'Oil', qty: 2, rate: 120.5, amount: 9999 },
  ] })
  assert.equal(o.data.c__lines.length, 2)
  assert.deepEqual(o.data.c__lines.map((r) => r.amount), [120, 241])
  assert.equal(o.data.c__total, 361)
  assert.equal(o.data.c__count, 2)
  // Filled from the shop, whatever was typed.
  assert.equal(o.data.c__area, 'North')
  assert.equal(data.updateRecord(O, o.id, { c__area: 'East' }, null).data.c__area, 'North')
  assert.equal(data.updateRecord(O, o.id, { c__shop: south.id }, null).data.c__area, 'South')
  assert.equal(data.updateRecord(O, o.id, { c__shop: null }, null).data.c__area, null)
  // Bad rows are refused with the row named.
  const bad = (rows) => { try { data.createRecord(O, { c__name: 'x', c__lines: rows }); return null } catch (e) { return e.issues?.[0]?.message ?? e.message } }
  assert.match(bad([{ item: 'Soap', qty: 'lots' }]), /Row 1 .*Quantity must be a number/)
  assert.match(bad([{ item: 'Soap', qty: 1 }, { qty: 2 }]), /Row 2 .*Item is required/)
  assert.match(bad([{ item: 'Soap', qty: 1, colour: 'red' }]), /no column "colour"/)
  assert.match(bad([1, 2, 3, 4].map((n) => ({ item: `I${n}`, qty: n }))), /at most 3 rows/)
  // Calendar ranges are WEL filters on the date field.
  const inDec = data.listRecords(O, { view: 'c__cal', filter: 'c__due >= "2026-12-01" AND c__due <= "2026-12-31"' })
  assert.equal(inDec.total, 1)
})

test('Public forms: only chosen questions, values set on every answer, and spam protection (trap, signed single-use token, proof of work, limits, links, duplicates)', async () => {
  process.env.PUBLIC_FORM_POW_BITS = '8'
  process.env.PUBLIC_FORM_MIN_SECONDS = '0'
  const pf = await import('../server/platform/publicForms.ts')
  const { powOk } = await import('../shared/proofOfWork.ts')
  const f = (api_name, label, datatype, extra = {}) => ({ type: 'field', object: 'c__enquiry', api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra })
  const ok = publish('Enquiries', [
    { type: 'object', api_name: 'c__enquiry', label: 'Enquiry', plural_label: 'Enquiries', key_prefix: 'ENQ', name_field: 'c__name', behaviors: { location_aware: false, trackable_history: true } },
    f('c__name', 'Your name', 'text', { required: true }), f('c__mobile', 'Mobile', 'phone'), f('c__need', 'Looking for', 'picklist', { picklist_values: [{ value: 'Loan', label: 'Loan' }, { value: 'Insurance', label: 'Insurance' }] }),
    f('c__note', 'Message', 'long_text'), f('c__source', 'Source', 'text', { required: true }), f('c__owner', 'Owner', 'lookup', { lookup_object: 'c__enquiry' }),
  ])
  assert.notEqual(ok.plan.status, 'invalid', JSON.stringify(ok.plan.errors))
  const base = { label: 'Website enquiry', object: 'c__enquiry', title: 'Talk to us', fields: [{ field: 'c__name' }, { field: 'c__mobile', required: true }, { field: 'c__need' }, { field: 'c__note' }], defaults: { c__source: 'Website' }, consent_text: 'You may call me about this.' }
  // Settings checks.
  const codes = (b) => { try { pf.createPublicForm(b); return [] } catch (e) { return e.issues.map((i) => i.code) } }
  assert.ok(codes({ ...base, defaults: {} }).includes('REQUIRED_NOT_ON_FORM'), 'Source is needed but neither asked nor set')
  assert.ok(codes({ ...base, fields: [...base.fields, { field: 'c__owner' }] }).includes('NOT_ASKABLE'), 'a lookup would show other records')
  const { form } = pf.createPublicForm(base)
  assert.match(form.id, /^pf_[A-Za-z0-9_-]{16}$/)

  const page = pf.publicFormPage(form.id)
  assert.deepEqual(page.form.fields.map((x) => x.api_name), ['c__name', 'c__mobile', 'c__need', 'c__note'])
  assert.equal(page.form.fields[1].required, true)
  assert.ok(!JSON.stringify(page).includes('c__owner'), 'nothing else of the record type is shown')
  const solve = (token) => { let n = 0; while (!powOk(token, n, 8)) n++; return n }
  const req = (ip = '203.0.113.7') => ({ ip })
  const fresh = () => { const t = pf.publicFormPage(form.id).challenge.token; return { token: t, nonce: solve(t) } }
  const answers = { c__name: 'Kavya', c__mobile: '9876543210', c__need: 'Loan', c__note: 'Call after 5', c__source: 'Hacked' }
  const count = () => data.listRecords('c__enquiry', {}).total

  // The trap: looks fine, saves nothing.
  assert.equal(pf.submitPublicForm(form.id, { ...fresh(), answers, consent: true, website: 'http://spam.example' }, req()).ok, true)
  assert.equal(count(), 0)
  // Made-up token, unsolved sum, too fast.
  expectCode(() => pf.submitPublicForm(form.id, { token: 'pf_x.y.z.w', nonce: 0, answers, consent: true }, req()), 'CHALLENGE_EXPIRED')
  const t1 = pf.publicFormPage(form.id).challenge.token
  let bad = 0
  while (powOk(t1, bad, 8)) bad++
  expectCode(() => pf.submitPublicForm(form.id, { token: t1, nonce: bad, answers, consent: true }, req()), 'CHALLENGE_UNSOLVED')
  process.env.PUBLIC_FORM_MIN_SECONDS = '3'
  expectCode(() => pf.submitPublicForm(form.id, { ...fresh(), answers, consent: true }, req()), 'CHALLENGE_TOO_FAST')
  process.env.PUBLIC_FORM_MIN_SECONDS = '0'
  // Answers checked: consent, required, links.
  expectCode(() => pf.submitPublicForm(form.id, { ...fresh(), answers }, req()), 'VALIDATION_FAILED')
  expectCode(() => pf.submitPublicForm(form.id, { ...fresh(), answers: { ...answers, c__mobile: '' }, consent: true }, req()), 'VALIDATION_FAILED')
  expectCode(() => pf.submitPublicForm(form.id, { ...fresh(), answers: { ...answers, c__note: 'see https://a.example www.b.example http://c.example' }, consent: true }, req()), 'TOO_MANY_LINKS')

  // Taken: only the asked questions, plus Source = Website whatever was sent.
  const sent = fresh()
  const r1 = pf.submitPublicForm(form.id, { ...sent, answers, consent: true }, req())
  assert.match(r1.reference, /^ENQ-/)
  const rec = data.getRecord('c__enquiry', r1.reference).record
  assert.equal(rec.data.c__source, 'Website')
  assert.equal(rec.data.c__name, 'Kavya')
  assert.equal(rec.created_by, `form:${form.id}`)
  expectCode(() => pf.submitPublicForm(form.id, { ...sent, answers, consent: true }, req()), 'CHALLENGE_USED')
  // The same answers again: taken once.
  assert.equal(pf.submitPublicForm(form.id, { ...fresh(), answers, consent: true }, req()).reference, r1.reference)
  assert.equal(count(), 1)
  // Five an hour from one network.
  for (let i = 0; i < 3; i++) pf.submitPublicForm(form.id, { ...fresh(), answers: { ...answers, c__name: `Person ${i}` }, consent: true }, req())
  expectCode(() => pf.submitPublicForm(form.id, { ...fresh(), answers: { ...answers, c__name: 'Sixth' }, consent: true }, req()), 'TOO_MANY_ANSWERS')
  assert.ok(pf.submitPublicForm(form.id, { ...fresh(), answers: { ...answers, c__name: 'Other network' }, consent: true }, req('198.51.100.9')).reference)

  // The log says what was refused and why.
  const log = pf.publicFormAnswers(form.id).answers
  for (const why of ['trap field filled', 'token not valid', 'proof of work missing', 'sent too fast', 'too many web links', 'same answers again']) assert.ok(log.some((a) => a.reason === why), why)
  assert.equal(pf.listPublicForms().forms[0].last_day.taken, 5)
  // Paused, then closed.
  pf.updatePublicForm(form.id, { status: 'paused' })
  expectCode(() => pf.publicFormPage(form.id), 'FORM_PAUSED')
  pf.updatePublicForm(form.id, { status: 'live', title: 'Talk to us today' })
  assert.equal(pf.publicFormPage(form.id).form.title, 'Talk to us today')
  pf.closePublicForm(form.id)
  expectCode(() => pf.publicFormPage(form.id), 'FORM_NOT_FOUND')
  expectCode(() => pf.publicFormPage('pf_guess'), 'FORM_NOT_FOUND')
})

test('Competitor round: auto-assign by load, place, turn and zone; nudges with reasons; incentive what-if; sign-in security', async () => {
  const alloc = await import('../server/platform/allocation.ts')
  const nudges = await import('../server/platform/nudges.ts')
  const sec = await import('../server/platform/security.ts')
  const { computeIncentive, simulateIncentive, nextIncentiveStep } = await import('../shared/people.ts')
  const { listWork } = await import('../server/platform/work.ts')
  const bm = { id: 'usr_vy_bm', name: 'Manager', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const as = (a, fn) => actorStore.run(a, fn)

  // ---- Auto-assign ----
  expectCode(() => as(bm, () => alloc.saveAllocationRule('mw__borrower', { mode: 'least_loaded', active: true })), 'NOT_FIELD_WORK')
  expectCode(() => as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'lottery', active: true })), 'VALIDATION_FAILED')
  const view = as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'least_loaded', active: true, signed_in_only: false }))
  assert.equal(view.objects.find((o) => o.object === 'mw__delivery').rule.mode, 'least_loaded')
  const sample = as(bm, () => data.listRecords('mw__delivery', { limit: '1' })).records[0]
  let awb = 0
  const newDelivery = (extra = {}) => {
    const { mw__assignee: _a, mw__status: _s, ...rest } = sample.data
    return as(bm, () => data.createRecord('mw__delivery', { ...rest, mw__awb: `VY${Date.now() % 100000}${awb++}`, ...extra }, undefined, 'form:pf_test'))
  }
  const team = as(bm, () => alloc.teamLoad(false))
  const least = [...team].sort((a, b) => a.open - b.open || a.name.localeCompare(b.name))[0]
  const d1 = newDelivery()
  assert.equal(d1.data.mw__assignee, least.id, 'given to the person with the least open work')
  const notes = as(bm, () => data.recordHistory('mw__delivery', d1.id)).filter((h) => h.action === 'note')
  assert.match(JSON.stringify(notes), /least open work/)
  // Someone who names a person keeps that person.
  const other = team.find((t) => t.id !== least.id)
  assert.equal(newDelivery({ mw__assignee: other.id }).data.mw__assignee, other.id)
  // Take turns: two in a row go to two different people, in name order.
  as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'round_robin', active: true, signed_in_only: false }))
  const r1 = newDelivery().data.mw__assignee
  const r2 = newDelivery().data.mw__assignee
  const order = team.map((t) => t.id)
  assert.equal(order.indexOf(r2), (order.indexOf(r1) + 1) % order.length)
  // Nearest: to the drop point.
  as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'nearest', active: true, signed_in_only: false }))
  const placed = team.filter((t) => t.position)
  const target = placed[placed.length - 1]
  const d3 = newDelivery({ mw__drop: { lat: target.position.lat + 0.0005, lng: target.position.lng } })
  assert.equal(d3.data.mw__assignee, target.id)
  assert.match(JSON.stringify(as(bm, () => data.recordHistory('mw__delivery', d3.id))), /nearest: about \d+ m away in a straight line/)
  // Zone matching, and saying so when nobody is in that zone.
  const fake = [{ id: 'a', name: 'Asha', zone: 'North', position: null, open: 0 }, { id: 'b', name: 'Bala', zone: 'South', position: null, open: 3 }]
  const rule = { mode: 'least_loaded', signed_in_only: 0, same_zone_field: 'mw__customer', last_person: null }
  assert.equal(as(bm, () => alloc.choose(rule, 'mw__delivery', { mw__customer: 'south' }, fake)).person.id, 'b')
  assert.match(as(bm, () => alloc.choose(rule, 'mw__delivery', { mw__customer: 'East' }, fake)).reason, /nobody is in zone East/)
  assert.match(as(bm, () => alloc.choose({ ...rule, mode: 'nearest' }, 'mw__delivery', { mw__customer: 'North' }, fake)).reason, /position is known|no location/)
  // Off: new work waits for a person; the backlog can then be given out in one go.
  as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'least_loaded', active: false, signed_in_only: false }))
  const waiting = newDelivery()
  assert.equal(waiting.data.mw__assignee ?? null, null)
  expectCode(() => as(bm, () => alloc.allocateBacklog('mw__delivery')), 'RULE_OFF')
  // Sample data never gets auto-assigned.
  as(bm, () => alloc.saveAllocationRule('mw__delivery', { mode: 'least_loaded', active: true, signed_in_only: false }))
  const { mw__assignee: _x, mw__status: _y, ...seedData } = sample.data
  assert.equal(as(bm, () => data.createRecord('mw__delivery', { ...seedData, mw__awb: 'VYSEED1' }, undefined, 'system:sample-data')).data.mw__assignee ?? null, null)

  // ---- Nudges ----
  const teamNudges = as(bm, () => nudges.teamNudges())
  const un = teamNudges.find((n) => n.id === 'unassigned')
  assert.ok(un && un.action.to === '/team/assign', JSON.stringify(teamNudges))
  assert.ok(teamNudges.every((n) => n.why.length > 20), 'every nudge says why')
  const ran = as(bm, () => alloc.allocateBacklog('mw__delivery'))
  assert.ok(ran.given.some((g) => g.id === waiting.id))
  assert.equal(as(bm, () => listWork('team')).items.filter((w) => w.object === 'mw__delivery' && !w.done && !w.assignee).length, 0)
  const me = data.listRecords('mw__officer', { where: 'mw__code:FO-01' }).records[0]
  const fo = { id: 'usr_vy_fo', name: 'FO one', role: 'field_officer', tenant_id: 'tnt_demo', person_object: 'mw__officer', person_record_id: me.id }
  const mine = as(fo, () => nudges.myNudges())
  assert.ok(!mine.some((n) => n.id === 'overdue'), 'Today already leads with overdue work; nudges do not repeat it')
  assert.ok(mine.every((n) => n.why && n.title))
  // A field officer gets no coaching nudges about others.
  assert.deepEqual(as(fo, () => nudges.teamNudges()), [])

  // ---- Incentive what-if ----
  const rules = [
    { kind: 'levels', object: 'v', levels: [{ from: 1, amount: 40 }, { from: 5, amount: 60 }] },
    { kind: 'target', object: null, count: 10, bonus: 500 },
    { kind: 'share_of_field', object: 'v', field: 'amt', percent: 1 },
  ]
  const done = [1, 2, 3].map((i) => ({ object: 'v', id: `v${i}`, title: `V${i}`, values: { amt: 1000 }, done_on: '2026-12-10' }))
  const names = { objects: { v: 'visit' }, fields: { 'v.amt': 'Amount' } }
  const { lines, total } = computeIncentive(rules, done, names)
  assert.equal(total, 120 + 0 + 30)
  const sim = simulateIncentive(rules, lines, { v: 2 })
  assert.equal(sim.now, 150)
  assert.deepEqual(sim.lines.map((l) => l.then), [300, 0, 50])
  assert.equal(sim.lines[1].note, '5 more for the ₹500 bonus.')
  assert.equal(simulateIncentive(rules, lines, { v: 7 }).lines[1].then, 500)
  const step = nextIncentiveStep(rules, lines, names)
  assert.equal(step.need, 2)
  assert.equal(step.gain, 180)
  assert.match(step.words, /Finish 2 more visit/)

  // ---- Sign-in security ----
  const admin = { id: 'usr_vy_admin', name: 'Admin', role: 'org_admin', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  expectCode(() => as(admin, () => sec.saveSecurity({ idle_minutes: 30, max_sessions: 1, ip_ranges: ['10.0.0.0/40'], ip_roles: ['org_admin'] }, '10.1.1.1')), 'VALIDATION_FAILED')
  expectCode(() => as(admin, () => sec.saveSecurity({ idle_minutes: 30, max_sessions: 1, ip_ranges: ['10.0.0.0/8'], ip_roles: ['org_admin'] }, '192.168.1.5')), 'WOULD_LOCK_YOU_OUT')
  as(admin, () => sec.saveSecurity({ idle_minutes: 30, max_sessions: 1, ip_ranges: ['10.0.0.0/8', '203.0.113.7'], ip_roles: ['org_admin', 'branch_manager'] }, '10.1.1.1'))
  assert.equal(sec.ipInRanges('10.200.3.4', ['10.0.0.0/8']), true)
  assert.equal(sec.ipInRanges('11.0.0.1', ['10.0.0.0/8']), false)
  assert.equal(sec.ipInRanges('203.0.113.7', ['203.0.113.7']), true)
  assert.equal(sec.ipInRanges('2001:db8:10::5', ['2001:db8:10::/48']), true)
  assert.equal(sec.ipInRanges('2001:db8:11::5', ['2001:db8:10::/48']), false)
  assert.equal(sec.ipInRanges('::1', ['::1']), true)
  assert.equal(sec.ipInRanges('10.1.1.1', ['::1']), false, 'families never mix')
  assert.equal(sec.parseRange('2001:db8::/8'), null, 'too wide')
  assert.equal(sec.parseRange('1:2:3:4:5:6:7:8:9'), null)
  assert.equal(sec.clientIp({ ip: '::ffff:10.2.3.4' }), '10.2.3.4')
  sec.assertIpAllowed('tnt_demo', 'org_admin', { ip: '::ffff:10.9.9.9' })
  expectCode(() => sec.assertIpAllowed('tnt_demo', 'branch_manager', { ip: '8.8.8.8' }), 'IP_NOT_ALLOWED')
  sec.assertIpAllowed('tnt_demo', 'field_officer', { ip: '8.8.8.8' })
  // One device at a time: a new sign-in ends the older one.
  platformDb().prepare("INSERT OR IGNORE INTO app_user (user_id, tenant_id, username, display_name, password_hash, role, active, created_at, updated_at) VALUES ('usr_vy_s', 'tnt_demo', 'vys', 'S', 'x', 'field_officer', 1, '2026-12-25', '2026-12-25')").run()
  const future = new Date(Date.now() + 3_600_000).toISOString()
  platformDb().prepare("INSERT INTO app_session (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES ('h_old', 'usr_vy_s', '2026-12-25T01:00:00Z', ?, ?)").run(future, new Date().toISOString())
  platformDb().prepare("INSERT INTO app_session (token_hash, user_id, created_at, expires_at, last_seen_at) VALUES ('h_new', 'usr_vy_s', '2026-12-25T02:00:00Z', ?, ?)").run(future, new Date().toISOString())
  sec.trimSessions('usr_vy_s', 'tnt_demo')
  assert.deepEqual(platformDb().prepare("SELECT token_hash FROM app_session WHERE user_id = 'usr_vy_s'").all().map((r) => r.token_hash), ['h_new'])
  // Unused for longer than the limit: signed out, and the session is gone.
  expectCode(() => sec.touchSession('h_new', 'tnt_demo', new Date(Date.now() - 31 * 60_000).toISOString(), '2026-12-25T02:00:00Z'), 'UNAUTHENTICATED')
  assert.equal(platformDb().prepare("SELECT COUNT(*) AS n FROM app_session WHERE user_id = 'usr_vy_s'").get().n, 0)
  as(admin, () => sec.saveSecurity({ idle_minutes: null, max_sessions: null, ip_ranges: [], ip_roles: [] }, '10.1.1.1'))
  sec.assertIpAllowed('tnt_demo', 'branch_manager', { ip: '8.8.8.8' })
})

test('Leaderboard and content library: ranks with reasons, who sees the board, role-limited items, files checked by content, and who opened what', async () => {
  const people = await import('../server/platform/people.ts')
  const lib = await import('../server/platform/library.ts')
  const { storageUse } = await import('../server/platform/billing.ts')
  const as = (a, fn) => actorStore.run(a, fn)
  const actor = (id, role, rec = null) => ({ id, name: id, role, tenant_id: 'tnt_demo', person_object: rec ? 'mw__officer' : null, person_record_id: rec })
  const sys = actor('system:test', 'system')
  const admin = actor('usr_lb_admin', 'org_admin')
  const bm = actor('usr_lb_bm', 'branch_manager')

  // A new field person with ten deliveries finished this month, all by their due date.
  const officer = as(sys, () => data.listRecords('mw__officer', { limit: '1' })).records[0]
  const { mw__code: _c, ...officerData } = officer.data
  const me = as(sys, () => data.createRecord('mw__officer', { ...officerData, mw__code: 'FO-LB1', mw__name: 'Leela Board' }, undefined, 'system:test'))
  const addUser = (id, role, rec = null) =>
    platformDb().prepare("INSERT OR IGNORE INTO app_user (user_id, tenant_id, username, display_name, password_hash, role, active, person_record_id, created_at, updated_at) VALUES (?, 'tnt_demo', ?, ?, 'x', ?, 1, ?, '2026-12-25', '2026-12-25')").run(id, id, id === 'usr_lb_fo' ? 'Leela Board' : id, role, rec)
  addUser('usr_lb_fo', 'field_officer', me.id)
  addUser('usr_lb_bm', 'branch_manager')
  addUser('usr_lb_admin', 'org_admin')
  const fo = actor('usr_lb_fo', 'field_officer', me.id)
  const sample = as(sys, () => data.listRecords('mw__delivery', { limit: '1' })).records[0]
  const { mw__assignee: _a, mw__status: _s, ...rest } = sample.data
  const due = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
  for (let i = 0; i < 10; i++) {
    const d = as(sys, () => data.createRecord('mw__delivery', { ...rest, mw__awb: `LB${Date.now() % 100000}${i}`, mw__assignee: me.id, mw__delivery_date: due }, undefined, 'system:test'))
    platformDb().prepare("UPDATE rec SET data = json_set(data, '$.mw__status', 'Delivered') WHERE tenant_id = 'tnt_demo' AND id = ?").run(d.id)
  }
  const full = as(bm, () => people.leaderboardView())
  assert.equal(full.shown, 'full')
  const row = full.rows.find((r) => r.user.id === 'usr_lb_fo')
  assert.equal(row.finished, 10)
  assert.equal(row.on_time_pct, 100)
  assert.deepEqual(row.badges.map((b) => b.key).sort(), ['finished_10', 'on_time'])
  assert.match(row.badges.find((b) => b.key === 'on_time').why, /10 of 10 finished by their due date/)
  // Sorted by finished work; the same numbers share a rank.
  for (let i = 1; i < full.rows.length; i++) {
    const [a, b] = [full.rows[i - 1], full.rows[i]]
    assert.ok(a.finished >= b.finished)
    if (a.finished === b.finished && a.on_time_pct === b.on_time_pct) assert.equal(a.rank, b.rank)
    else assert.equal(b.rank, i + 1)
  }
  // What field staff see is chosen by the org admin or HR, never by field staff.
  expectCode(() => as(fo, () => people.setLeaderboardVisibility({ visibility: 'off' })), 'FORBIDDEN')
  expectCode(() => as(admin, () => people.setLeaderboardVisibility({ visibility: 'everyone' })), 'VALIDATION_FAILED')
  assert.equal(as(fo, () => people.leaderboardView()).rows.length, full.rows.length)
  as(admin, () => people.setLeaderboardVisibility({ visibility: 'own_rank' }))
  const own = as(fo, () => people.leaderboardView())
  assert.equal(own.shown, 'own_rank')
  assert.deepEqual(own.rows.map((r) => r.user.id), ['usr_lb_fo'])
  assert.equal(own.mine.rank, row.rank)
  as(admin, () => people.setLeaderboardVisibility({ visibility: 'off' }))
  assert.equal(as(fo, () => people.leaderboardView()).shown, 'off')
  assert.equal(as(bm, () => people.leaderboardView()).shown, 'full', 'managers always see the board')
  as(admin, () => people.setLeaderboardVisibility({ visibility: 'full' }))

  // ---- Content library ----
  const pdf = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n')
  expectCode(() => as(fo, () => lib.saveLibraryFile(pdf, 'x.pdf')), 'FORBIDDEN')
  expectCode(() => as(bm, () => lib.saveLibraryFile(Buffer.from('MZ not a pdf'), 'x.exe')), 'FILE_TYPE')
  expectCode(() => as(bm, () => lib.saveLibraryFile(Buffer.alloc(0), 'x.pdf')), 'FILE_EMPTY')
  const before = storageUse('tnt_demo').used_bytes
  const f = as(bm, () => lib.saveLibraryFile(pdf, 'Rate card <2026>.pdf'))
  assert.equal(f.mime, 'application/pdf')
  assert.equal(f.name, 'Rate card _2026_.pdf')
  assert.equal(storageUse('tnt_demo').used_bytes, before + pdf.length, 'library files count towards storage')
  expectCode(() => as(bm, () => lib.addLibraryItem({ title: 'Site', kind: 'link', url: 'http://example.com' })), 'VALIDATION_FAILED')
  expectCode(() => as(bm, () => lib.addLibraryItem({ title: 'Card', kind: 'file' })), 'VALIDATION_FAILED')
  expectCode(() => as(fo, () => lib.addLibraryItem({ title: 'Mine', kind: 'link', url: 'https://example.com' })), 'FORBIDDEN')
  const managersOnly = as(bm, () => lib.addLibraryItem({ title: 'Rate card for managers', kind: 'file', file_id: f.id, roles: ['branch_manager'] }))
  expectCode(() => as(bm, () => lib.addLibraryItem({ title: 'Copy', kind: 'file', file_id: f.id })), 'FILE_IN_USE')
  const guide = as(bm, () => lib.addLibraryItem({ title: 'How to collect a signature', description: 'Two-minute guide', kind: 'link', url: 'https://example.com/guide', pinned: true }))
  // Field staff see only what is meant for them.
  const mine = as(fo, () => lib.listLibrary())
  assert.equal(mine.can_manage, false)
  assert.ok(!mine.items.some((i) => i.id === managersOnly.id))
  assert.equal(mine.items[0].id, guide.id, 'pinned first')
  assert.equal(mine.items[0].seen, null, 'field staff do not see who opened what')
  expectCode(() => as(fo, () => lib.openLibraryItem(managersOnly.id)), 'NOT_FOUND')
  expectCode(() => as(fo, () => lib.libraryFile(f.id)), 'NOT_FOUND')
  assert.equal(as(bm, () => lib.libraryFile(f.id)).mime, 'application/pdf')
  // Opening is recorded; managers see "seen by".
  assert.deepEqual(as(fo, () => lib.openLibraryItem(guide.id)), { kind: 'link', url: 'https://example.com/guide' })
  as(fo, () => lib.openLibraryItem(guide.id))
  assert.ok(as(fo, () => lib.listLibrary()).items.find((i) => i.id === guide.id).opened_at)
  const seen = as(bm, () => lib.listLibrary()).items.find((i) => i.id === guide.id).seen
  assert.ok(seen.by >= 1 && seen.of >= seen.by)
  assert.deepEqual(seen.people.find((p) => p.name === 'Leela Board').count, 2)
  const mgr = as(bm, () => lib.listLibrary()).items.find((i) => i.id === managersOnly.id)
  assert.equal(mgr.seen.by, 0)
  assert.ok(mgr.seen.of >= 1)
  // Removing an item deletes its file and frees the storage.
  as(bm, () => lib.removeLibraryItem(managersOnly.id))
  assert.equal(storageUse('tnt_demo').used_bytes, before)
  assert.ok(!as(bm, () => lib.listLibrary()).items.some((i) => i.id === managersOnly.id))
  expectCode(() => as(bm, () => lib.libraryFile(f.id)), 'NOT_FOUND')
  assert.ok(reg.auditLog(50).some((e) => e.action === 'library.removed'))
  assert.ok(reg.auditLog(50).some((e) => e.action === 'people.leaderboard_visibility'))
})

test('No silent first page: pay, the leaderboard and team work count every record, past the 500-row API page', async () => {
  const people = await import('../server/platform/people.ts')
  const { listWork } = await import('../server/platform/work.ts')
  const as = (a, fn) => actorStore.run(a, fn)
  const sys = { id: 'system:test', name: 'test', role: 'system', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const bm = { id: 'usr_pg_bm', name: 'Manager', role: 'branch_manager', tenant_id: 'tnt_demo', person_object: null, person_record_id: null }
  const officer = as(sys, () => data.listRecords('mw__officer', { limit: '1' })).records[0]
  const { mw__code: _c, ...officerData } = officer.data
  const me = as(sys, () => data.createRecord('mw__officer', { ...officerData, mw__code: 'FO-PG1', mw__name: 'Page Test' }, undefined, 'system:test'))
  platformDb().prepare("INSERT OR IGNORE INTO app_user (user_id, tenant_id, username, display_name, password_hash, role, active, person_record_id, created_at, updated_at) VALUES ('usr_pg_fo', 'tnt_demo', 'usr_pg_fo', 'Page Test', 'x', 'field_officer', 1, ?, '2026-12-25', '2026-12-25')").run(me.id)
  const sample = as(sys, () => data.listRecords('mw__delivery', { limit: '1' })).records[0]
  const { mw__assignee: _a, mw__status: _s, ...rest } = sample.data
  const N = 520
  const ids = []
  for (let i = 0; i < N; i++) ids.push(as(sys, () => data.createRecord('mw__delivery', { ...rest, mw__awb: `PG${i}x${Date.now() % 1000}`, mw__assignee: me.id }, undefined, 'system:test')).id)
  // The API still pages at 500.
  assert.equal(as(bm, () => data.listRecords('mw__delivery', { where: `mw__assignee:${me.id}`, limit: '9999' })).records.length, 500)
  // Team work sees all 520 open ones.
  assert.equal(as(bm, () => listWork('team')).items.filter((w) => w.assignee?.id === me.id && !w.done).length, N)
  // Finish them all: the board (and so pay) counts every one.
  platformDb().prepare(`UPDATE rec SET data = json_set(data, '$.mw__status', 'Delivered') WHERE tenant_id = 'tnt_demo' AND id IN (${ids.map(() => '?').join(',')})`).run(...ids)
  const row = as(bm, () => people.leaderboardView()).rows.find((r) => r.user.id === 'usr_pg_fo')
  assert.equal(row.finished, N)
})
