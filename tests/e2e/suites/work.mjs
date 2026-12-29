// One product: an organisation WITHOUT microfinance (Last-mile, plus its own custom form done as field work) gets the generic field app.
// Chrome on 9334, preview on 5176, API on 8788 with a fresh database.
import { adminSession, connect, mapQuotaUsedUp, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const admin = await adminSession(API)
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, mapCheck, summary, logs } = c
const call = async (token, path, init = {}) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  return { status: r.status, json: r.status === 204 ? null : await r.json() }
}
const api = async (path, init) => (await call(admin.token, path, init)).json
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 220)
const login = async (username, password) => (await fetch(API + '/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }) })).json()
const asUser = async (session) => {
  await go(`${B}/signin`, 800)
  await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)
}
const navText = () => js(`[...document.querySelectorAll('aside nav')].map(n => n.innerText).join(' | ')`)

await viewport(1440, 900)
await go(`${B}/signin`, 1500)
// Requests from before this run (the tab polling while the API restarted) are not this suite's errors.
logs.length = 0

// ---- Set up: one industry (Last-mile) with sample data, and a custom form the admin built, done as field work.
const before = (await api('/templates')).templates
{
  const id = 'last-mile-delivery'
  const inst = await api(`/templates/${id}/install`, { method: 'POST' })
  const ap = await api(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })
  const s = await api(`/templates/${id}/sample-data`, { method: 'POST' })
  check(`${id}: installed and sample data added`, !!ap.snapshot_seq && s.created > 0, short(JSON.stringify(s)))
  const second = await api('/templates/fmcg-distribution/install', { method: 'POST' })
  check('A second industry is refused', second.code === 'ONE_INDUSTRY', short(JSON.stringify(second)))
}
const O = 'c__shop_audit'
const F = (api_name, label, datatype, more = {}) => ({ type: 'field', object: O, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...more })
{
  const { changeset_id } = await api('/metadata/changesets', { body: { title: 'Custom form: Shop audit' } })
  for (const d of [
    { type: 'object', api_name: O, label: 'Shop audit', plural_label: 'Shop audits', key_prefix: 'SHA', name_field: 'c__name', icon: 'clipboard-check', behaviors: { location_aware: true, trackable_history: true }, work: { noun: 'Shop audit', assignee_field: 'c__assigned_to', due_field: 'c__due_date', location_fields: ['c__location'] } },
    F('c__name', 'Title', 'text', { required: true, hot: true }), F('c__assigned_to', 'Assigned to', 'lookup', { lookup_object: 'mw__officer', required: true }), F('c__due_date', 'Due date', 'date', { required: true }), F('c__location', 'Location', 'geo_point'),
  ]) await api(`/metadata/changesets/${changeset_id}/components`, { method: 'PUT', body: { definition: d } })
  const plan = await api(`/metadata/changesets/${changeset_id}/plan`, { method: 'POST' })
  const ap = await api(`/metadata/changesets/${changeset_id}/apply`, { body: { plan_hash: plan.plan_hash, acknowledge_warnings: plan.warnings.map((w) => w.id) } })
  check('Custom form done as field work publishes', !!ap.snapshot_seq, short(JSON.stringify(plan.errors ?? ap)))
}
const team = (await api('/data/mw__officer?limit=50')).records
check('One field team of five', team.length === 5, String(team.length))
{
  const fo = team.find((r) => r.data.mw__code === 'FO-01')
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10)
  for (const [i, name] of ['Shop audit: Sri Balaji Stores', 'Shop audit: Annapoorna Mart'].entries()) {
    const r = await api(`/data/${O}`, { body: { c__name: name, c__assigned_to: fo.id, c__due_date: today, c__location: { lat: 12.93 + i / 100, lng: 77.58 } } })
    check(`Custom work assigned: ${name}`, !!r.record?.id || !!r.id, short(JSON.stringify(r)))
  }
}
const tpls = (await api('/templates')).templates
check('Installed module is up to date', tpls.filter((t) => t.installed).every((t) => !t.update_available), JSON.stringify(tpls.map((t) => [t.id, t.installed, t.update_available])))
check('BFSI is not installed', !tpls.find((t) => t.id === 'bfsi-field-collection').installed && before.length === 7)

const fo1 = team.find((r) => r.data.mw__code === 'FO-01')
const u1 = await api('/auth/users', { body: { name: 'Priya Raman', username: 'priya', role: 'field_officer', password: 'priya-pass-1', person_record_id: fo1.id } })
const u2 = await api('/auth/users', { body: { name: 'Branch Boss', username: 'boss', role: 'branch_manager', password: 'boss-pass-1' } })
check('Field officer and branch manager created', !!u1.user && !!u2.user, short(JSON.stringify([u1, u2])))
const priya = await login('priya', 'priya-pass-1')
const boss = await login('boss', 'boss-pass-1')

// ---- API: Priya's work spans modules; a field officer cannot see the team.
const mine = (await call(priya.token, '/work?scope=me')).json
const kinds = new Set(mine.items.map((w) => w.object))
check('Her work comes from the module and the custom form', kinds.has(O) && kinds.has('mw__delivery'), [...kinds].join())
check('All of it is assigned to her', mine.items.every((w) => w.assignee?.id === fo1.id))
const asTeam = (await call(priya.token, '/work?scope=team')).json
check('A field officer asking for the team still gets only her own', asTeam.items.length === mine.items.length)

// ---- Field officer in the browser.
await asUser(priya)
await go(`${B}/signin`, 3000)
await waitFor(`document.querySelector('main h1')?.innerText.includes('Priya')`, 10000)
let text = await body()
check('Home is Today, greeting her by name', /Good (morning|afternoon|evening), Priya/.test(text), short(text))
check('Today has the overdue / due today / done today counts', ['Overdue', 'Due today', 'Done today', 'Coming up'].every((s) => text.includes(s)))
check('Today lists work of several kinds (shop audit, delivery)', /Shop audit: Sri Balaji/.test(text) && /Shop audit\n/i.test(text) && text.includes('Delivery ·'), short(text))
check('No microfinance anywhere on Today', !/borrower|microfinance|Customer 360|loan/i.test(text), short(text))
check('Sample records are labelled', text.includes('Records marked “Sample”') && text.includes('Sample'))
const nav = await navText()
check('Field nav: Today, My work, Approvals (map lives inside My work)', ['Today', 'My work', 'Approvals'].every((s) => nav.includes(s)) && !/\bMap\b/.test(nav), nav)
check('No microfinance screens in the nav', !/Customers|Visit Planner|Sourcing|Voice Report|Customer Map|Microfinance/.test(nav), nav)
check('No "Add new customer" button', !(await js(`!!document.querySelector('a[href="/sourcing/new"]')`)))
check('No officer picker and no built-in demo data', !(await js(`!!document.querySelector('aside select')`)) && !(await body()).includes('Priya Raman (FO-01)'))
await shot(OUT, 'w01-today-officer')

// Next up opens the record.
const nextLink = await js(`[...document.querySelectorAll('main a')].find(a => a.textContent.trim().startsWith('Open'))?.getAttribute('href')`)
check('Next up links to a work record', /^\/o\/mw__\w+\/\w+/.test(nextLink ?? ''), nextLink)

// My work: tabs and kind filter.
await go(`${B}/work`, 2500)
await waitFor(`document.querySelector('[role=tablist]')`, 8000)
text = await body()
check('My work has tabs All open / Overdue / Today / Coming up / No date / Done today', ['All open', 'Overdue', 'Today', 'Coming up', 'No date', 'Done today'].every((s) => text.includes(s)))
const rowsAll = await js(`document.querySelectorAll('main li').length`)
const openCount = mine.items.filter((w) => !w.done).length
check('All open lists every open item', rowsAll === openCount, `${rowsAll} vs ${openCount}`)
await js(`[...document.querySelectorAll('[role=group] button')].find(b => b.textContent.trim() === 'Deliveries')?.click()`)
await sleep(600)
const delivRows = await js(`document.querySelectorAll('main li').length`)
check('Kind filter narrows to deliveries', delivRows === mine.items.filter((w) => !w.done && w.object === 'mw__delivery').length && delivRows > 0, String(delivRows))
check('Filter is kept in the address', (await js('location.search')).includes('kind=mw__delivery'))
await shot(OUT, 'w02-mywork')

// Clicking a row opens the record page.
await js(`document.querySelector('main li a')?.click()`)
await waitFor(`location.pathname.startsWith('/o/mw__delivery/')`, 6000)
check('A work row opens its record', (await js('location.pathname')).startsWith('/o/mw__delivery/'))

// Map with markers.
await go(`${B}/work/map`, 5000)
const mapOk = await waitFor(`document.querySelectorAll('.mapplsworld-marker, [class*=marker]').length > 0 || document.querySelector('main')?.innerText.includes('Coming up')`, 15000)
text = await body()
if (await mapQuotaUsedUp()) check('The work map says its monthly quota is used up', text.includes('map quota is used up'), short(text))
mapCheck('Work map shows the due-date legend', mapOk && /(Overdue|Due today|Coming up|No date)/.test(text), short(text))
await shot(OUT, 'w03-map')

// Microfinance pages are not reachable for this organisation.
await go(`${B}/customers`, 2000)
text = await body()
check('/customers explains it is not one of their modules', text.includes('Not part of your organisation’s modules') && !/Lakshmi|borrower/i.test(text), short(text))
await go(`${B}/team`, 2000)
check('A field officer cannot open Team', (await body()).includes('You can’t open this page'))

// Mobile: bottom bar is Today / Work / Approvals / Month.
await viewport(390, 844)
await go(`${B}/signin`, 2500)
const tabs = await js(`[...document.querySelectorAll('nav[aria-label=Primary] > div a')].map(a => a.innerText.trim()).join(',')`)
check('Mobile tabs: Today, Work, Approvals, Month', tabs === 'Today,Work,Approvals,Month', tabs)
const overflow = await js(`document.documentElement.scrollWidth > window.innerWidth + 1`)
check('Today fits a phone screen', !overflow)
await shot(OUT, 'w04-today-mobile')
await viewport(1440, 900)

// ---- Branch manager: Team view.
await asUser(boss)
await go(`${B}/signin`, 3000)
await waitFor(`location.pathname === '/team'`, 8000)
check('A manager lands on Team', (await js('location.pathname')) === '/team')
await waitFor(`document.querySelector('main table')`, 10000)
text = await body()
check('Team lists the five team members', ['Priya Raman', 'Suresh Kumar'].some((n) => text.includes(n)) && (await js(`document.querySelectorAll('main tbody tr').length`)) >= 5, short(text))
check('Unassigned work is called out', text.includes('Not assigned') || !(await api('/work?scope=team')).items.some((w) => !w.assignee && !w.done))
const tnav = await navText()
check('Team nav: Team, Approvals, All records; no Branch Dashboard', ['Team', 'Approvals', 'All records'].every((s) => tnav.includes(s)) && !tnav.includes('Branch Dashboard'), tnav)
const ws = await js(`[...document.querySelectorAll('nav[aria-label=Workspace] a')].map(a => a.innerText.trim()).join(',')`)
check('A manager who does no field work has only Team (no workspace switcher)', ws === '' || ws === 'Team', ws)
await js(`[...document.querySelectorAll('main tbody th button')].find(b => b.textContent.includes('Priya'))?.click()`)
await sleep(600)
check('Choosing a person shows their work', (await body()).includes('Priya Raman’s work') && (await js('location.search')).includes('who='))
await shot(OUT, 'w05-team')
await js(`[...document.querySelectorAll('main [role=group] button')].find(b => b.textContent.trim() === 'Map')?.click()`)
await sleep(3000)
check('Team map view', (await js('location.search')).includes('view=map'))
await shot(OUT, 'w06-team-map')
// A manager not on the team has no personal work, and is told so.
await go(`${B}/work`, 2500)
check('Manager with no team record: told they are not on the field team', (await body()).includes('You are not on the field team'))
await go(`${B}/manager`, 2000)
check('Branch dashboard (microfinance) is not offered', (await body()).includes('Not part of your organisation’s modules'))

// ---- Org admin: Admin workspace and the Modules page.
await asUser(admin)
await go(`${B}/studio/templates`, 3000)
text = await body()
check('Admin → Industry page', text.includes('Your industry') && text.includes('Last-mile'))
const ws2 = await js(`[...document.querySelectorAll('nav[aria-label=Workspace] a')].map(a => a.innerText.trim()).join(',')`)
check('Admin sees Team and Admin (no field work of their own)', ws2 === 'Team,Admin', ws2)

const bad = logs.filter((l) => /error/i.test(l) && !/40[134]/.test(l))
check('No console errors', bad.length === 0, bad.slice(0, 3).join(' | '))
summary()
process.exit(0)
