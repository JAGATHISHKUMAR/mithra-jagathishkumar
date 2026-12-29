// Competitor round end to end: auto-assign, coaching and next-best-action nudges, incentive what-if and questions,
// sign-in security (idle, devices, office ranges, sign out everywhere). Empty API on 8788, preview on 5176.
import { connect, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, waitFor, shot, viewport, go, body, check, summary, logs, clickText } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 400)

const call = async (method, path, b, token) => {
  const r = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: b ? JSON.stringify(b) : undefined })
  const t = await r.text()
  return { status: r.status, json: t ? JSON.parse(t) : {} }
}
const post = async (path, b, token) => (await call('POST', path, b, token)).json
const has = (t) => js(`document.body.innerText.includes(${JSON.stringify(t)})`)
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const setVal = (selector, v) => js(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const byLabel = (label, v, scope = 'main') => js(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(scope + ' label')})].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); if (!b) return false; b.click(); return true })()`)
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Kaveri Cooling', name: 'Arun K', username: 'arunk', password: 'kaveri-pass-1', industry: 'field-service' })
const team = await post('/setup/team', { rows: [{ name: 'Ravi Tech', phone: '9900114411', role: 'field_officer' }, { name: 'Sunil Tech', phone: '9900114412', role: 'field_officer' }, { name: 'Meera Manager', role: 'branch_manager' }] }, made.token)
const [ravi, sunil] = team.results
await call('PATCH', `/data/mw__officer/${ravi.member_id}`, { mw__last_position: { lat: 12.935, lng: 77.612 } }, made.token)
await call('PATCH', `/data/mw__officer/${sunil.member_id}`, { mw__last_position: { lat: 13.05, lng: 77.59 } }, made.token)
const cus = (await post('/data/mw__customer', { mw__name: 'Forum Mall', mw__contact_person: 'Facilities', mw__phone: '9845022231', mw__location: { lat: 12.934, lng: 77.611 } }, made.token)).record
let tagN = 0
const asset = async (lat, lng) => (await post('/data/mw__asset', { mw__name: `Chiller ${++tagN}`, mw__asset_tag: `CH-1${tagN}`, mw__category: 'Chiller', mw__customer: 'Basement', mw__account: cus.id, mw__location: { lat, lng } }, made.token)).record.id
const dayOf = (n) => new Date(Date.now() + 5.5 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10)
const wo = async (t, a, day = 0) => (await post('/data/mw__work_order', { mw__title: t, mw__asset: a, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: dayOf(day) }, made.token)).record
const nearRavi = await asset(12.9352, 77.6121)
const nearSunil = await asset(13.0501, 77.5901)
const waiting = await wo('Waiting job before the rule', nearSunil)
check('Test data ready', !!waiting?.id && ravi.sign_in && team.results[2].sign_in, short(JSON.stringify(team)))
const login = (s, portal) => post('/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })
const meera = await login(team.results[2], 'manager')

// 1. Auto-assign, set up by the manager on the Assign page.
await signInAs(meera)
logs.length = 0
await go(`${B}/team/assign`, 2500)
check('Assign page has an Auto-assign button', await waitFor(`[...document.querySelectorAll('main button')].some(b => b.textContent.trim() === 'Auto-assign')`, 8000), short(await body()))
await clickText('Auto-assign')
check('Dialog lists the kinds of work, off to begin with', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Work orders') && (document.querySelector('dialog[open]')?.innerText ?? '').includes('Off')`, 6000), short(await dlg()))
await js(`(() => { const l = [...document.querySelectorAll('dialog[open] label')].find(l => l.textContent.trim() === 'Work orders'); l.querySelector('input').click() })()`)
await sleep(200)
await byLabel('Who gets it', 'nearest', 'dialog[open]')
await sleep(150)
check('The chosen way is explained', (await dlg()).includes('in a straight line'), short(await dlg()))
await shot(OUT, 'vy01-autoassign')
await dialogClick('Save')
check('Saved and shown as on', await waitFor(`document.body.innerText.includes('given out automatically') && (document.querySelector('dialog[open]')?.innerText ?? '').includes('On: nearest to the work')`, 6000), short(await dlg()))
check('Waiting work can be given out now', await dialogClick('Give out waiting work orders now'))
check('One waiting job given out', await waitFor(`document.body.innerText.includes('1 given out')`, 6000), short(await body()).slice(-300))
const w1 = (await call('GET', `/data/mw__work_order/${waiting.id}`, null, made.token)).json.record
check('It went to the nearest person (Sunil)', w1.data.mw__assignee === sunil.member_id, JSON.stringify(w1.data))
await dialogClick('Done')

// 2. New work arriving with nobody on it is placed at once, with the reason in its history.
const j1 = await wo('Chiller near Ravi not cooling', nearRavi)
check('New job given to Ravi (nearest)', j1.data.mw__assignee === ravi.member_id, JSON.stringify(j1.data))
const hist = (await call('GET', `/data/mw__work_order/${j1.id}/history`, null, made.token)).json
check('History says why', JSON.stringify(hist).includes('Given to Ravi Tech automatically: nearest'), short(JSON.stringify(hist)))
await go(`${B}/o/mw__work_order/${j1.id}`, 2500)
check('The record page shows the auto-assign note', await waitFor(`document.body.innerText.includes('Given to Ravi Tech automatically')`, 8000), short(await body()).slice(-500))

// 3. Coaching nudges for the manager: a pile of overdue work.
for (const n of [1, 2, 3]) await wo(`Old job ${n}`, nearRavi, -3 - n)
await go(`${B}/team`, 2500)
check('Team page shows coaching nudges', await waitFor(`document.body.innerText.includes('Coaching nudges') && document.body.innerText.includes('Ravi Tech has 3 overdue')`, 8000), short(await body()).slice(0, 900))
await clickText('Ravi Tech has 3 overdue')
check('A nudge says why when chosen', await waitFor(`document.body.innerText.includes('Why: Three or more overdue')`, 3000))
await shot(OUT, 'vy02-coaching')

// 4. Incentive rule (by the admin, who pays), then the field person's day and month.
const pol = (await call('GET', '/people/policy', null, made.token)).json
const policy = { ...pol.policy, incentives: { rules: [{ kind: 'target', object: 'mw__work_order', count: 2, bonus: 500 }] } }
const put = await call('PUT', '/people/policy', { policy }, made.token)
check('Incentive rule saved', put.status === 200, short(JSON.stringify(put.json)))
const raviS = await login(ravi, 'field')
await signInAs(raviS)
await go(`${B}/signin`, 3000)
check('Field home shows next best actions', await waitFor(`document.body.innerText.includes('Next best actions')`, 8000), short(await body()).slice(0, 900))
check('Overdue work is not repeated as a nudge (Today leads with it)', !(await has('pieces of work are overdue')))
check('Incentive step is suggested', await has('Finish 2 more work orders to earn the ₹500 bonus'), short(await body()).slice(0, 1200))
await shot(OUT, 'vy03-field-nudges')
await go(`${B}/my-month`, 3000)
check('My month has What if', await waitFor(`document.body.innerText.includes('What if') && document.body.innerText.includes('More finished work orders')`, 8000), short(await body()).slice(0, 900))
await byLabel('More finished work orders', '2')
check('What if shows the bonus reached', await waitFor(`document.body.innerText.includes('With 2 more') && document.body.innerText.includes('+₹500')`, 3000), short(await body()).slice(0, 1400))
await clickText('Ask about this month')
await byLabel('What looks wrong?', 'Two jobs I closed on Monday are not counted.')
await clickText('Send to HR')
check('Question sent', await waitFor(`document.body.innerText.includes('Sent to HR') && document.body.innerText.includes('waiting for an answer')`, 6000), short(await body()).slice(-600))
await shot(OUT, 'vy04-my-month')

// 5. The admin answers it; the answer reaches the field person's inbox.
await signInAs(made)
await go(`${B}/team/incentives?queries=1`, 3000)
check('Question is listed for the payer', await waitFor(`document.body.innerText.includes('Questions from the team') && document.body.innerText.includes('Two jobs I closed on Monday')`, 8000), short(await body()).slice(0, 900))
await setVal('input[id^="ans-"]', 'Checked: they were closed after the month ended, so they count next month.')
await clickText('Answer', 'main button')
check('Answered', await waitFor(`document.body.innerText.includes('Answered. Ravi Tech gets it')`, 6000), short(await body()).slice(-400))
const inbox = (await call('GET', '/notifications', null, raviS.token)).json
check('Field person’s inbox has the answer', JSON.stringify(inbox).includes('Your incentive question was answered'), short(JSON.stringify(inbox)))

// 6. Security: idle sign-out, one device, office ranges that cannot lock the admin out, sign out everywhere.
await go(`${B}/studio/security`, 2500)
check('Security page is in Admin', await waitFor(`document.body.innerText.includes('Sign out after no use for') && document.body.innerText.includes('Your address now')`, 8000), short(await body()).slice(0, 600))
await byLabel('Sign out after no use for', '15')
await byLabel('Devices signed in at once', '1')
await clickText('Save', 'main button')
check('Saved', await waitFor(`document.body.innerText.includes('The rules apply from the next request')`, 6000), short(await body()).slice(-300))
await byLabel('Allowed addresses and ranges', '10.99.0.0/16')
await clickText('Save', 'main button')
check('A list that leaves out the admin is refused, with the fix', await waitFor(`document.body.innerText.includes('would sign you out for good') && document.body.innerText.includes('Add ')`, 6000), short(await body()).slice(0, 900))
await shot(OUT, 'vy05-security')
const mine = await js(`(document.body.innerText.match(/Your address now: ([^ ]+?)\\.(\\s|$)/) ?? [])[1] ?? ''`)
await byLabel('Allowed addresses and ranges', `${mine}\n10.99.0.0/16`)
await clickText('Save', 'main button')
check('With the admin’s own address in the list it saves', await waitFor(`!document.body.innerText.includes('Something went wrong') && document.body.innerText.includes('The rules apply')`, 6000), `${mine} · ` + short(await body()).slice(0, 400))
check('The admin can still work', (await call('GET', '/auth/me', null, made.token)).status === 200)
await byLabel('Allowed addresses and ranges', '')
await clickText('Save', 'main button')
await sleep(500)
// One device: signing in again ends the older session.
const second = await login(ravi, 'field')
check('Older session ended by the new sign-in', (await call('GET', '/auth/me', null, raviS.token)).status === 401 && (await call('GET', '/auth/me', null, second.token)).status === 200)
await go(`${B}/studio/users`, 2500)
check('Users shows signed-in devices', await waitFor(`document.body.innerText.includes('Signed in on 1 device')`, 8000), short(await body()).slice(0, 900))
await js(`document.querySelector('button[aria-label="More for Ravi Tech"]').click()`)
await sleep(200)
await clickText('Sign out everywhere', '[role="menuitem"], [role="menu"] button')
check('Confirm dialog explains what happens', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('clears what it kept on that device')`, 3000), short(await dlg()))
await dialogClick('Sign out everywhere')
check('Signed out', await waitFor(`document.body.innerText.includes('Ravi Tech is signed out on 1 device')`, 6000), short(await body()).slice(-300))
check('Their session no longer works', (await call('GET', '/auth/me', null, second.token)).status === 401)
const audit = (await call('GET', '/metadata/audit?limit=50', null, made.token)).json
check('Security changes are in the audit log', JSON.stringify(audit).includes('security.updated') && JSON.stringify(audit).includes('auth.signed_out_everywhere'), short(JSON.stringify(audit)).slice(0, 200))

check('No console errors', !logs.some((l) => l.type === 'error' && !/429|Failed to load resource/.test(l.text)), short(JSON.stringify(logs.filter((l) => l.type === 'error'))))
summary()
process.exit(0)
