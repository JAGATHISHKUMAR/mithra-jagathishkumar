// The organisation structure: levels, places, verticals, uploads, the configuration file, who covers what, and
// claims approved by the reporting manager then finance. In-memory SQLite.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
delete process.env.MAPPLS_SERVER_KEY
const reg = await import('../server/platform/registry.ts')
const data = await import('../server/platform/data.ts')
const { TEMPLATES } = await import('../server/platform/templates.ts')
const { insertUser, sessionFor } = await import('../server/platform/auth.ts')
const { INDUSTRY_PRESETS } = await import('../shared/org.ts')

test('Organisation: preset, uploads, coverage, config file and two-step claims', async () => {
  const t = TEMPLATES.find((x) => x.id === 'bfsi-field-collection')
  const cs = reg.openChangeset('Install', 'api')
  for (const c of t.components) reg.stageComponent(cs, c)
  const plan = reg.computePlan(cs)
  reg.applyChangeset(cs, plan.plan_hash, plan.warnings.map((w) => w.id))
  const admin = sessionFor(insertUser({ tenant: 'tnt_demo', username: 'orgadmin', name: 'Admin', role: 'org_admin', password: 'long enough pass' })).token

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
  const login = (username, password) => fetch(base + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) }).then((r) => r.json()).then((j) => j.token)

  try {
    // ---- The industry's starting point, not saved until applied.
    const first = (await call('GET', '/org')).body
    assert.equal(first.settings.saved, false)
    assert.deepEqual(first.settings.levels.map((l) => l.name), ['Zone', 'Region', 'Area', 'Branch'])
    assert.equal(first.settings.claim_approval, 'manager_then_finance')
    const applied = (await call('POST', '/org/preset')).body.applied
    assert.deepEqual(applied, { settings: true, verticals: 3, roles: INDUSTRY_PRESETS['bfsi-field-collection'].roles.length })
    assert.equal((await call('POST', '/org/preset')).body.applied.roles, 0, 'applying again adds nothing')
    const roles = (await call('GET', '/access')).body.roles
    assert.equal(roles.find((r) => r.name === 'Zonal Manager').access.data, 'place')
    assert.equal(roles.find((r) => r.name === 'Vertical Head').access.data, 'vertical')

    // ---- Places from a sheet: children before parents, one bad row; check saves nothing.
    const cols = (await call('GET', '/org/uploads/places')).body.columns
    assert.deepEqual(cols.filter((c) => c.required).map((c) => c.name), ['Level', 'Name', 'Code'])
    const tpl = await call('GET', '/org/uploads/places/template')
    assert.match(tpl.body, /^\uFEFF?Level \*,Name \*,Code \*,Parent code,/)
    const places = [
      { 'Level *': 'Branch', 'Name *': 'Jayanagar', 'Code *': 'BR-1', 'Parent code': 'AR-1' },
      { 'Level *': 'Branch', 'Name *': 'Hebbal', 'Code *': 'BR-2', 'Parent code': 'AR-2' },
      { 'Level *': 'Area', 'Name *': 'Bengaluru South', 'Code *': 'AR-1', 'Parent code': 'RG-1' },
      { 'Level *': 'Area', 'Name *': 'Bengaluru North', 'Code *': 'AR-2', 'Parent code': 'RG-1' },
      { 'Level *': 'Region', 'Name *': 'Karnataka', 'Code *': 'RG-1', 'Parent code': 'ZN-S' },
      { 'Level *': 'Zone', 'Name *': 'South', 'Code *': 'ZN-S', Latitude: '12.97', Longitude: '77.59' },
      { 'Level *': 'Branch', 'Name *': 'Nowhere', 'Code *': 'BR-9', 'Parent code': 'AR-404' },
      { 'Level *': 'Town', 'Name *': 'X', 'Code *': 'T-1' },
    ]
    const checked = (await call('POST', '/org/uploads/places', { rows: places, check: true })).body
    assert.equal(checked.checked_only, true)
    assert.deepEqual([checked.added, checked.failed], [6, 2])
    assert.match(checked.results[6].errors[0], /No place has the code AR-404/)
    assert.match(checked.results[7].errors[0], /Level “Town” is not one of/)
    assert.equal((await call('GET', '/org')).body.places.length, 0, 'a check saves nothing')
    const imported = (await call('POST', '/org/uploads/places', { rows: places.slice(0, 6) })).body
    assert.deepEqual([imported.added, imported.updated, imported.failed], [6, 0, 0])
    const again = (await call('POST', '/org/uploads/places', { rows: [{ Level: 'Branch', Name: 'Jayanagar 4th Block', Code: 'br-1', 'Parent code': 'AR-1' }] })).body
    assert.deepEqual([again.added, again.updated], [0, 1], 'the same code updates')
    const org = (await call('GET', '/org')).body
    const placeId = (code) => org.places.find((p) => p.code === code).id
    assert.equal(org.places.find((p) => p.code === 'BR-1').name, 'Jayanagar 4th Block')

    // Rules: a level in use stays; a branch is not at the top.
    const lv = org.settings.levels
    assert.equal((await call('PUT', '/org/settings', { ...org.settings, levels: lv.filter((l) => l.key !== 'area') })).status, 422)
    assert.equal((await call('POST', '/org/places', { level: 'branch', name: 'Top branch', code: 'BR-X' })).status, 422)
    assert.equal((await call('PATCH', `/org/places/${placeId('AR-1')}`, { active: false })).status, 422, 'it still has a branch under it')

    // ---- People from a sheet: managers further down, a custom role, verticals by name.
    const gold = org.verticals.find((v) => v.name === 'Gold Loan')
    const micro = org.verticals.find((v) => v.name === 'Microfinance')
    const people = [
      { 'Name *': 'Fiona Officer', 'Employee code *': 'E10', 'Mobile *': '9000000010', 'Role *': 'Field officer', 'Place code *': 'BR-1', 'Reports to': 'E2', Vertical: 'Gold Loan' },
      { 'Name *': 'Bala Branch', 'Employee code *': 'E2', 'Mobile *': '9000000002', 'Role *': 'Branch Manager', 'Place code *': 'BR-1', 'Reports to': 'E1' },
      { 'Name *': 'Zara Zonal', 'Employee code *': 'E1', 'Mobile *': '9000000001', 'Role *': 'Zonal Manager', 'Place code *': 'ZN-S' },
      { 'Name *': 'Hari North', 'Employee code *': 'E3', 'Mobile *': '9000000003', 'Role *': 'Branch Manager', 'Place code *': 'BR-2' },
      { 'Name *': 'Vani Vertical', 'Employee code *': 'E4', 'Mobile *': '9000000004', 'Role *': 'Vertical Head', 'Place code *': 'ZN-S', Vertical: 'gold loan' },
      { 'Name *': 'Fay Finance', 'Employee code *': 'E5', 'Mobile *': '9000000005', 'Role *': 'HR', 'Place code *': 'ZN-S' },
      { 'Name *': 'No Place', 'Employee code *': 'E6', 'Mobile *': '9000000006', 'Role *': 'Wizard' },
    ]
    const pc = (await call('POST', '/org/uploads/users', { rows: people, check: true })).body
    assert.deepEqual([pc.added, pc.failed], [6, 1])
    assert.deepEqual(pc.results[6].errors, ['Place code is required.', 'Role “Wizard” is not one of your roles.'])
    assert.ok(pc.results.every((r) => !r.sign_in), 'a check gives out no passwords')
    const pu = (await call('POST', '/org/uploads/users', { rows: people.slice(0, 6) })).body
    assert.deepEqual([pu.added, pu.failed], [6, 0])
    const pass = Object.fromEntries(pu.results.map((r, i) => [people[i]['Employee code *'], r.sign_in]))
    const tok = {}
    for (const [code, s] of Object.entries(pass)) tok[code] = await login(s.username, s.password)
    const placed = (await call('GET', '/org/people')).body.people
    const who = (code) => placed.find((p) => p.employee_code === code)
    assert.equal(who('E10').manager_name, 'Bala Branch')
    assert.equal(who('E2').manager_name, 'Zara Zonal')
    assert.deepEqual(who('E10').verticals, [gold.id])
    assert.equal((await call('PUT', `/org/people/${who('E1').id}`, { manager_id: who('E10').id })).status, 422, 'no reporting loops')

    // ---- Who covers which records.
    const grp = (name, query = '', token = admin) => call('POST', `/data/mw__jlg_group${query}`, { mw__name: name, mw__meeting_place: { lat: 12.9, lng: 77.6 } }, token)
    assert.equal((await grp('South group', '?place=BR-1')).status, 201)
    assert.equal((await grp('North group', `?place=${placeId('BR-2')}`)).status, 201)
    assert.equal((await grp('Gold group', `?place=BR-1&vertical=${gold.id}`)).status, 201)
    assert.equal((await grp('Micro group', `?place=BR-2&vertical=${micro.code}`)).status, 201)
    assert.equal((await grp('Bad place', '?place=NOPE')).status, 422)
    const sees = async (code) => (await call('GET', '/data/mw__jlg_group?limit=500', null, tok[code])).body.records.map((r) => r.data.mw__name).filter((n) => /group$/.test(n)).sort()
    assert.deepEqual(await sees('E2'), ['Gold group', 'South group'], 'the branch manager: their branch')
    assert.deepEqual(await sees('E3'), ['Micro group', 'North group'])
    assert.deepEqual(await sees('E1'), ['Gold group', 'Micro group', 'North group', 'South group'], 'the zonal manager: the whole zone')
    assert.deepEqual(await sees('E4'), ['Gold group', 'North group', 'South group'], 'the vertical head: gold loan and the shared ones')
    // A branch manager cannot file something in another branch; their own records sit at their branch.
    assert.equal((await grp('Sneaky', '?place=BR-2', tok.E2)).status, 403)
    const mine = (await grp('Bala group', '', tok.E2)).body.record
    assert.equal(mine.place_id, placeId('BR-1'))
    assert.ok(!(await sees('E3')).includes('Bala group'))

    // ---- The team screens show only the people one covers.
    const live = async (code) => (await call('GET', '/people/live', null, tok[code])).body.people.map((p) => p.user.name).sort()
    assert.ok((await live('E3')).every((n) => n === 'Hari North'), (await live('E3')).join())
    assert.ok((await live('E1')).includes('Fiona Officer'))

    // ---- Claims: the reporting manager, then finance, then paid.
    const day = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
    const claim = (await call('POST', '/people/claims', { date: day, kind: 'phone', amount: 100 }, tok.E10)).body.claim
    await call('POST', '/people/claims/submit', { ids: [claim.id] }, tok.E10)
    assert.equal((await call('POST', '/people/claims/decide', { ids: [claim.id], decision: 'approve' }, tok.E3)).status, 403, 'another branch’s manager')
    assert.equal((await call('POST', '/people/claims/decide', { ids: [claim.id], decision: 'approve' }, tok.E1)).status, 403, 'not their reporting manager')
    const bmView = (await call('GET', '/people/claims?scope=team', null, tok.E2)).body.claims
    assert.deepEqual(bmView.map((c) => [c.id, c.waiting_for, c.can_decide]), [[claim.id, 'manager', true]])
    assert.equal((await call('GET', '/people/claims?scope=team', null, tok.E3)).body.claims.length, 0)
    assert.equal((await call('POST', '/people/claims/decide', { ids: [claim.id], decision: 'approve' }, tok.E2)).body.sent_to_finance, 1)
    assert.equal((await call('POST', '/people/claims/decide', { ids: [claim.id], decision: 'approve' }, tok.E5)).body.decided, 1)
    assert.equal((await call('POST', '/people/claims/pay', { ids: [claim.id], payment_ref: 'NEFT-9' }, tok.E5)).body.paid, 1)
    const done = (await call('GET', '/people/claims', null, tok.E10)).body.claims[0]
    assert.equal(done.manager_approved.by, 'Bala Branch')
    assert.equal(done.paid.ref, 'NEFT-9')
    // With "manager" approval, the manager's approval is the last one.
    await call('PUT', '/org/settings', { ...org.settings, claim_approval: 'manager' })
    const c2 = (await call('POST', '/people/claims', { date: day, kind: 'phone', amount: 50 }, tok.E10)).body.claim
    await call('POST', '/people/claims/submit', { ids: [c2.id] }, tok.E10)
    assert.equal((await call('POST', '/people/claims/decide', { ids: [c2.id], decision: 'approve' }, tok.E2)).body.sent_to_finance, 0)
    assert.equal((await call('POST', '/people/claims/pay', { ids: [c2.id], payment_ref: 'NEFT-10' }, tok.E5)).body.paid, 1)

    // ---- Any record type from a sheet, with its required columns and a place.
    const rc = (await call('GET', '/org/uploads/records:mw__jlg_group')).body.columns
    const req = rc.filter((c) => c.required).map((c) => c.name)
    assert.ok(req.length >= 2 && rc.some((c) => c.name === 'Place code'), JSON.stringify(rc))
    const [nameCol, placeCol] = [rc.find((c) => c.required && /name/i.test(c.name)).name, rc.find((c) => /meeting place/i.test(c.name)).name]
    const ru = (await call('POST', '/org/uploads/records:mw__jlg_group', { rows: [{ [nameCol]: 'Sheet group', [placeCol]: '12.91, 77.61', 'Place code': 'BR-2' }, { [nameCol]: 'No place group' }] })).body
    assert.deepEqual([ru.added, ru.failed], [1, 1])
    assert.match(ru.results[1].errors[0], /is required/)
    assert.ok((await sees('E3')).includes('Sheet group'))

    // ---- The whole setup as one file: export, check, apply.
    const file = (await call('GET', '/org/config')).body
    assert.equal(file.format, 'mithra.org-config/1')
    assert.deepEqual(file.places.map((p) => p.code).slice(0, 2), ['ZN-S', 'RG-1'], 'parents first')
    assert.ok(file.roles.some((r) => r.name === 'Zonal Manager' && r.data === 'place'))
    const same = (await call('POST', '/org/config?check=true', file)).body
    assert.deepEqual([same.problems.length, same.places, same.applied], [0, 6, false])
    const changed = { ...file, places: [...file.places, { level: 'branch', name: 'Mysuru', code: 'BR-3', parent: 'AR-1' }], verticals: [...file.verticals, { name: 'MSME Plus', code: 'MSMEP' }] }
    const ok = (await call('POST', '/org/config', changed)).body
    assert.equal(ok.applied, true)
    assert.ok((await call('GET', '/org')).body.places.some((p) => p.code === 'BR-3'))
    const broken = { ...file, places: [...file.places, { level: 'branch', name: 'Orphan', code: 'BR-4', parent: 'AR-404' }, { level: 'branch', name: 'Orphan 2', code: 'BR-5', parent: 'AR-1' }] }
    const no = (await call('POST', '/org/config', broken)).body
    assert.equal(no.applied, false)
    assert.equal(no.problems[0].where, 'Place BR-4')
    assert.ok(!(await call('GET', '/org')).body.places.some((p) => p.code === 'BR-5'), 'one problem and nothing is applied')
    assert.equal((await call('POST', '/org/config', { format: 'something else' })).status, 422)

    // Only the org admin changes the structure; everyone reads it.
    assert.equal((await call('POST', '/org/places', { level: 'zone', name: 'West', code: 'ZN-W' }, tok.E1)).status, 403)
    assert.equal((await call('GET', '/org', null, tok.E10)).status, 200)
    assert.equal((await call('GET', '/org/config', null, tok.E1)).status, 403)
  } finally {
    server.close()
    void data
  }
})
