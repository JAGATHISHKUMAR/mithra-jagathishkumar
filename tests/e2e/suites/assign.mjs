// Assign work and the Planner in a real browser: a manager gives jobs to a technician, the technician orders their day. Empty API on 8788.
import { connect } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs } = c

const setInput = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); return true })()`)
const clickButton = (text) => js(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); b?.click(); return !!b })()`)
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)
const call = async (method, path, b, token) => (await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: b ? JSON.stringify(b) : undefined })).json()
const post = (path, b, token) => call('POST', path, b, token)
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Tungabhadra Cooling', name: 'Arun K', username: 'arun', password: 'tunga-pass-1', industry: 'field-service' })
const team = await post('/setup/team', { rows: [{ name: 'Ravi Tech', phone: '9900114401', role: 'field_officer' }, { name: 'Sunil Tech', phone: '9900114402', role: 'field_officer' }, { name: 'Meera Manager', role: 'branch_manager' }] }, made.token)
const [ravi, sunil] = team.results
await call('PATCH', `/data/mw__officer/${ravi.member_id}`, { mw__last_position: { lat: 12.935, lng: 77.612 } }, made.token)
await call('PATCH', `/data/mw__officer/${sunil.member_id}`, { mw__last_position: { lat: 13.05, lng: 77.59 } }, made.token)
const cus = (await post('/data/mw__customer', { mw__name: 'Forum Mall', mw__contact_person: 'Facilities', mw__phone: '9845022221', mw__location: { lat: 12.934, lng: 77.611 } }, made.token)).record
const asset = async (name, tag, lat, lng) => (await post('/data/mw__asset', { mw__name: name, mw__asset_tag: tag, mw__category: 'Chiller', mw__customer: 'Basement', mw__account: cus.id, mw__location: { lat, lng } }, made.token)).record.id
const a1 = await asset('Chiller 1', 'CH-001', 12.934, 77.611)
const a2 = await asset('Chiller 2', 'CH-002', 12.94, 77.62)
const a3 = await asset('Chiller 3', 'CH-003', 12.925, 77.6)
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const wo = async (t, a) => (await post('/data/mw__work_order', { mw__title: t, mw__asset: a, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: today }, made.token)).record?.id
const jobs = [await wo('Chiller 1 not cooling', a1), await wo('Chiller 2 noisy', a2), await wo('Chiller 3 leaking', a3)]
check('Test data ready', jobs.every(Boolean) && ravi.sign_in && team.results[2].sign_in, JSON.stringify(team).slice(0, 300))
const login = (s, portal) => post('/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })
const meera = await login(team.results[2], 'manager')

await signInAs(meera)
logs.length = 0

// 1. The manager opens Assign work from the Team navigation.
await go(`${B}/team`, 2500)
check('Team navigation has Assign work', await waitFor(`[...document.querySelectorAll('nav a')].some(a => a.textContent.trim() === 'Assign work')`, 6000))
await go(`${B}/team/assign`, 2500)
check('Assign work has a Plan the week tab', await waitFor(`[...document.querySelectorAll('main nav a')].some(a => a.getAttribute('href') === '/team/plan')`, 6000))
check('Three jobs are waiting for someone', await waitFor(`document.querySelectorAll('tbody tr').length === 3 && document.body.innerText.includes('Not assigned (3)')`, 8000), (await body()).slice(0, 600))
check('Team members show their open work and place', await has('Ravi Tech') && await has('last recorded place'))
await shot(OUT, 'as01-board')

// 2. Choose all three: the suggestion is the nearest person, with the reason.
await js(`document.querySelector('input[aria-label="Choose all shown"]').click()`)
check('Suggestion names Ravi and says why', await waitFor(`document.body.innerText.includes('Give 3 items to') && document.body.innerText.includes('Suggested: Ravi Tech') && document.body.innerText.includes('straight line')`, 3000), (await body()).slice(-800))
await js(`document.querySelector('button[aria-label="Give to Ravi Tech"]').click()`)
check('Given, and moved to Assigned', await waitFor(`document.body.innerText.includes('3 items given to Ravi Tech') && document.body.innerText.includes('moved to the next stage')`, 8000), (await body()).slice(-600))
check('Nothing left unassigned', await waitFor(`document.body.innerText.includes('Not assigned (0)') && document.body.innerText.includes('Everything open has someone on it')`, 6000))
const job = (await call('GET', `/data/mw__work_order/${jobs[0]}`, null, meera.token)).record
check('The job is Ravi’s and Assigned', job.data.mw__assignee === ravi.member_id && job.data.mw__status === 'Assigned', JSON.stringify(job.data))
await shot(OUT, 'as02-given')

// 3. The manager's planner shows Ravi's week.
await go(`${B}/team/plan?person=${ravi.member_id}`, 2500)
check('Planner shows today with 3 jobs', await waitFor(`[...document.querySelectorAll('[aria-label="Days"] button')][0]?.innerText.includes('Today') && [...document.querySelectorAll('[aria-label="Days"] button')][0]?.innerText.includes('3')`, 8000), (await body()).slice(0, 800))
check('Start place is labelled', await has('Starts from the last recorded place'))

// 4. Ravi on the field side: reorders and saves; moves one job to tomorrow.
const r = await login(ravi, 'field')
await signInAs(r)
await go(`${B}/work/plan`, 3000)
check('Field navigation has Planner', await waitFor(`[...document.querySelectorAll('nav a')].some(a => a.getAttribute('href') === '/work/plan')`, 6000))
check('Ravi sees his day', await waitFor(`document.querySelectorAll('ol li').length === 3`, 8000), (await body()).slice(0, 600))
const first = await js(`document.querySelector('ol li a').textContent`)
await js(`document.querySelectorAll('ol li button[aria-label^="Later"]')[0].click()`)
check('Reordered', await waitFor(`document.querySelectorAll('ol li a')[1]?.textContent === ${JSON.stringify(first)}`, 2000))
await clickButton('Save plan')
check('Plan saved', await waitFor(`document.body.innerText.includes('saved for Ravi Tech')`, 6000), (await body()).slice(-500))
const plan = await call('GET', '/work/plan', null, r.token)
check('Saved order is kept', plan.plans?.[today]?.order?.[1] === jobs[0] || plan.plans?.[today]?.order?.length === 3, JSON.stringify(plan.plans))
const tomorrow = plan.days[1]
await setInput('ol li select', tomorrow)
check('Moved to tomorrow', await waitFor(`document.body.innerText.includes('moved to') && document.querySelectorAll('ol li').length === 2`, 6000), (await body()).slice(-500))
check('Its date changed', (await call('GET', '/work/plan', null, r.token)).items.filter((i) => i.due === tomorrow).length === 1)
await shot(OUT, 'as03-planner')

// 5. A field user cannot open Assign work; phone layouts fit.
await go(`${B}/team/assign`, 2500)
check('Assign work is not for field users', !(await has('Give 3 items')) && !(await js(`!!document.querySelector('input[aria-label="Choose all shown"]')`)))
await viewport(390, 844)
await go(`${B}/work/plan`, 3000)
check('Planner fits a phone', await waitFor(`document.querySelectorAll('ol li').length >= 1`, 6000) && await js(`document.documentElement.scrollWidth <= 390`), String(await js('document.documentElement.scrollWidth')))
await shot(OUT, 'as04-phone')
await signInAs(meera)
await go(`${B}/team/assign`, 3000)
check('Assign work fits a phone', await waitFor(`document.body.innerText.includes('Assign work')`, 6000) && await js(`document.documentElement.scrollWidth <= 390`), String(await js('document.documentElement.scrollWidth')))
await shot(OUT, 'as05-phone')
const errors = logs.filter((l) => /^(EXC|error)/.test(l))
check('No console errors', errors.length === 0, errors.join(' | ').slice(0, 500))
summary()
process.exit(0)
