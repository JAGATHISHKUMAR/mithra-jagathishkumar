// Location insight inside every module: heatmaps per record type, ranking each record A–E with reasons, judging an
// area (good / mixed / risky) from the records inside it, the industry's preset parameters and the admin's own.
// In-memory SQLite; Mappls World is not asked (no server key), and the area check says so.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const reg = await import('../server/platform/registry.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { insertUser, sessionFor } = await import('../server/platform/auth.ts')
const loc = await import('../shared/location.ts')

test('Scoring: ranks by position among the others, grades A–E, and an area verdict with reasons', () => {
  const lens = { object: 'mw__borrower', heat: [], rank: [{ kind: 'match', field: 's', values: ['Overdue'], weight: 3 }, { kind: 'number', field: 'dpd', worse: 'high', weight: 3 }] }
  const fields = [{ api_name: 's', label: 'Repayment status' }, { api_name: 'dpd', label: 'Days past due' }]
  const r = loc.rankRecords(lens, fields, [{ s: 'Regular', dpd: 0 }, { s: 'Overdue', dpd: 10 }, { s: 'Overdue', dpd: 90 }])
  assert.deepEqual(r.map((x) => x.grade), ['A', 'D', 'E'], 'overdue (3 of 6) plus halfway on days past due (1.5 of 6) is 0.75: D')
  assert.ok(r[2].reasons.includes('Repayment status: Overdue'))
  assert.ok(r[2].reasons.some((x) => x.startsWith('Days past due 90: higher than 100%')), r[2].reasons.join(' | '))
  assert.equal(loc.signalValue({ kind: 'sum', field: 'x' }, { x: -5 }), 0, 'negative amounts do not heat the map')
  assert.equal(loc.signalValue({ kind: 'match', field: 'x', values: ['A'] }, { x: ['B', 'A'] }), 1, 'multi-select values match')

  const good = loc.judgeArea({ ranked: [{ label: 'Borrowers', badness: [0, 0.1, 0.05] }], places: null })
  assert.equal(good.level, 'good')
  assert.match(good.reasons[0], /3 borrowers nearby: none rank D or E/)
  const risky = loc.judgeArea({ ranked: [{ label: 'Borrowers', badness: [0.9, 0.8, 1] }], places: [{ q: 'bank', label: 'Other banks', effect: 'bad', count: 9, nearest_m: 100 }] })
  assert.equal(risky.level, 'risky')
  assert.ok(risky.reasons.some((x) => x.includes('other banks within reach (competes)')))
  const few = loc.judgeArea({ ranked: [{ label: 'Borrowers', badness: [0] }], places: null })
  assert.ok(few.reasons.some((x) => x.includes('less certain')))
  assert.equal(loc.judgeArea({ ranked: [], places: null }).level, 'unknown')
  assert.ok(Math.abs(loc.metresBetween({ lat: 12.9, lng: 77.5 }, { lat: 12.91, lng: 77.5 }) - 1112) < 5)
})

test('Every industry preset names real record types and fields of its module', () => {
  for (const t of TEMPLATES) {
    const p = loc.LOCATION_PRESETS[t.id]
    assert.ok(p, `${t.id} has location parameters`)
    assert.ok(loc.LocationSettings.safeParse(p).success, `${t.id} preset is valid`)
    const fields = (o) => t.components.filter((c) => c.type === 'field' && c.object === o)
    for (const l of p.lenses) {
      const fs = fields(l.object)
      assert.ok(fs.some((f) => f.datatype === 'geo_point'), `${t.id}: ${l.object} has a location`)
      const has = (f) => fs.some((x) => x.api_name === f)
      for (const m of l.heat) if (m.signal.kind !== 'count') assert.ok(has(m.signal.field), `${t.id}: ${l.object}.${m.signal.field}`)
      for (const r of l.rank) assert.ok(has(r.field), `${t.id}: ${l.object}.${r.field}`)
      for (const s of [...l.heat.map((m) => m.signal), ...l.rank]) {
        if (s.kind !== 'match') continue
        const f = fs.find((x) => x.api_name === s.field)
        for (const v of s.values) assert.ok(f.picklist_values.some((pv) => pv.value === v), `${t.id}: ${s.field} has ${v}`)
      }
    }
  }
})

test('Location API: heatmap, area check with ranks, admin parameters', async () => {
  const t = TEMPLATES.find((x) => x.id === 'bfsi-field-collection')
  const cs = reg.openChangeset('Install', 'api')
  for (const c of t.components) reg.stageComponent(cs, c)
  const plan = reg.computePlan(cs)
  reg.applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  const admin = sessionFor(insertUser({ tenant: 'tnt_demo', username: 'locadmin', name: 'Admin', role: 'org_admin', password: 'long enough pass' })).token
  const officer = sessionFor(insertUser({ tenant: 'tnt_demo', username: 'locfo', name: 'Officer', role: 'field_officer', password: 'long enough pass' })).token

  const express = (await import('express')).default
  const { platformRouter } = await import('../server/platform/routes.ts')
  const app = express()
  app.use(express.json({ limit: '5mb' }))
  app.use('/api/v1', platformRouter)
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)) })
  const base = `http://127.0.0.1:${server.address().port}/api/v1`
  const call = async (method, path, body, token = admin) => {
    const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })
    const text = await r.text()
    let json
    try { json = JSON.parse(text) } catch { json = text }
    return { status: r.status, body: json }
  }

  try {
    // Jayanagar: three borrowers close together, two of them badly overdue. Hebbal (≈13 km away): one regular.
    const add = async (name, lat, lng, status, dpd = 0, overdue = 0) => {
      const r = await call('POST', '/data/mw__borrower', { mw__name: name, mw__home: { lat, lng }, mw__status: status, mw__dpd: dpd, mw__overdue: overdue, mw__loan_amount: 50000, mw__outstanding: 30000 })
      assert.equal(r.status, 201, JSON.stringify(r.body))
      return r.body.record.id
    }
    await add('Lakshmi', 12.925, 77.583, 'Regular')
    const bad = await add('Meena', 12.926, 77.584, 'Overdue', 75, 8000)
    await add('Savitha', 12.927, 77.582, 'Overdue', 20, 2000)
    await add('Hebbal Ravi', 13.035, 77.597, 'Regular')

    const lenses = (await call('GET', '/location')).body
    const borrower = lenses.lenses.find((l) => l.object === 'mw__borrower')
    assert.ok(borrower, JSON.stringify(lenses))
    assert.deepEqual(borrower.heat.map((h) => h.id), ['count', 'overdue', 'overdue_amount', 'outstanding'], 'the BFSI preset')
    assert.equal(borrower.heat.find((h) => h.id === 'overdue_amount').money, true)
    assert.ok(lenses.lenses.some((l) => l.object === 'mw__jlg_group'))
    assert.ok(!lenses.lenses.some((l) => l.object === 'mw__officer'), 'the team’s positions are never a heatmap')

    const heat = (await call('GET', '/location/heat?object=mw__borrower&measure=overdue_amount')).body
    assert.equal(heat.points.length, 2, 'only overdue borrowers weigh on this heatmap')
    assert.equal(heat.total, 10000)
    assert.equal(Math.max(...heat.points.map((p) => p.weight)), 1, 'weights are scaled to the biggest')
    assert.equal((await call('GET', '/location/heat?object=mw__officer')).status, 404)

    // ---- Is Jayanagar good? Two of three nearby borrowers are overdue: risky or mixed, with the ranks and reasons.
    const area = (await call('POST', '/location/area', { lat: 12.926, lng: 77.583, radius_m: 1000 })).body
    const b = area.types.find((x) => x.object === 'mw__borrower')
    assert.equal(b.count, 3, 'Hebbal is outside the circle')
    const meena = b.nearest.find((n) => n.id === bad)
    assert.equal(meena.grade, 'E')
    assert.ok(meena.reasons.includes('Repayment status: Overdue'))
    assert.equal(meena.link, `/clients/mw__borrower/${bad}`, 'a borrower is a customer: it opens on Customers')
    assert.ok(['risky', 'mixed'].includes(area.verdict.level), JSON.stringify(area.verdict))
    assert.equal(area.places.status, 'unavailable', 'no server key: nearby places are not checked, and it says so')
    assert.match(area.places.reason, /key is not set/)
    assert.equal(b.totals.find((x) => x.label === 'Overdue amount').value, 10000)

    const hebbal = (await call('POST', '/location/area', { lat: 13.035, lng: 77.597, radius_m: 1000, places: false })).body
    assert.equal(hebbal.types.find((x) => x.object === 'mw__borrower').nearest[0].grade, 'A')
    assert.ok(hebbal.verdict.reasons.some((r) => r.includes('less certain')))
    assert.equal((await call('POST', '/location/area', { lat: 95, lng: 0 })).status, 422)

    // ---- Admin parameters: the preset, a change, a refusal, and back to the preset.
    assert.equal((await call('GET', '/location/settings', undefined, officer)).status, 403)
    const st = (await call('GET', '/location/settings')).body
    assert.equal(st.customised, false)
    assert.equal(st.industry.id, 'bfsi-field-collection')
    assert.ok(st.objects.find((o) => o.object === 'mw__borrower').fields.some((f) => f.api_name === 'mw__dpd'))
    const mine = structuredClone(st.settings)
    mine.radius_m = 5000
    mine.lenses[0].rank = [{ kind: 'number', field: 'mw__dpd', worse: 'high', weight: 3 }]
    const put = await call('PUT', '/location/settings', mine)
    assert.equal(put.status, 200, JSON.stringify(put.body))
    assert.equal((await call('GET', '/location')).body.radius_m, 5000)
    const broken = structuredClone(mine)
    broken.lenses[0].rank = [{ kind: 'number', field: 'mw__nope', worse: 'high', weight: 1 }]
    assert.equal((await call('PUT', '/location/settings', broken)).status, 422)
    assert.equal((await call('DELETE', '/location/settings')).body.customised, false)
    assert.equal((await call('GET', '/location')).body.radius_m, 2000)

    // ---- A field officer uses the heatmap and area check on their own records too.
    assert.equal((await call('GET', '/location', undefined, officer)).status, 200)
    assert.equal((await call('POST', '/location/area', { lat: 12.926, lng: 77.583 }, officer)).status, 200)
  } finally {
    server.close()
  }
})
