// Leaderboard and content library end to end. Empty API on 8788, preview on 5176.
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
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)
const byLabel = (label, v, scope = 'main') => js(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(scope + ' label')})].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const el = l && (document.getElementById(l.htmlFor) ?? l.querySelector('input,select,textarea')); if (!el) return false
  const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
const tick = (label, scope = 'dialog[open]') => js(`(() => { const l = [...document.querySelectorAll(${JSON.stringify(scope + ' label')})].find(l => l.textContent.trim().startsWith(${JSON.stringify(label)})); const i = l?.querySelector('input'); if (!i) return false; i.click(); return true })()`)
const dialogClick = (text) => js(`(() => { const b = [...document.querySelectorAll('dialog[open] button')].find(b => b.textContent.trim().startsWith(${JSON.stringify(text)}) && !b.disabled); if (!b) return false; b.click(); return true })()`)
const signInAs = async (s) => { await go(`${B}/admin`, 400); await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify({ token: s.token, expires_at: s.expires_at, user: s.user, map_token: s.map_token }))})`) }

await viewport(1440, 900)
const made = await post('/auth/signup', { company: 'Kaveri Cooling', name: 'Arun K', username: 'arunk', password: 'kaveri-pass-1', industry: 'field-service' })
const team = await post('/setup/team', { rows: [{ name: 'Ravi Tech', phone: '9900114411', role: 'field_officer' }, { name: 'Sunil Tech', phone: '9900114412', role: 'field_officer' }, { name: 'Meera Manager', role: 'branch_manager' }] }, made.token)
const [ravi, sunil, meeraRow] = team.results
const cus = (await post('/data/mw__customer', { mw__name: 'Forum Mall', mw__contact_person: 'Facilities', mw__phone: '9845022231', mw__location: { lat: 12.934, lng: 77.611 } }, made.token)).record
const asset = (await post('/data/mw__asset', { mw__name: 'Chiller 1', mw__asset_tag: 'CH-11', mw__category: 'Chiller', mw__customer: 'Basement', mw__account: cus.id, mw__location: { lat: 12.93, lng: 77.61 } }, made.token)).record.id
const today = new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10)
const run = (id, name, values, more = {}) => call('POST', `/data/mw__work_order/${id}/transitions/${name}`, { values, ...more }, made.token)
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const sign = async () => (await (await fetch(`${API}/files?kind=signature`, { method: 'POST', headers: { 'Content-Type': 'image/png', Authorization: `Bearer ${made.token}` }, body: PNG })).json()).file.file_id
async function finishJob(title, person) {
  const wo = (await post('/data/mw__work_order', { mw__title: title, mw__asset: asset, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: today }, made.token)).record
  const steps = [await run(wo.id, 'assign', { mw__assignee: person }), await run(wo.id, 'start'), await run(wo.id, 'resolve', { mw__resolution: 'Replaced the fan motor' }), await run(wo.id, 'close', { mw__signed_by: 'Facilities', mw__customer_signature: await sign() }, { without_code: true, comment: 'No SMS in this test' })]
  const bad = steps.findIndex((s) => s.status !== 200)
  return bad < 0 ? 'ok' : `step ${bad}: ${short(JSON.stringify(steps[bad].json))}`
}
const f1 = await finishJob('Chiller not cooling', ravi.member_id)
const f2 = await finishJob('Chiller noisy', ravi.member_id)
const f3 = await finishJob('Chiller leaking', sunil.member_id)
check('Three jobs finished (two by Ravi, one by Sunil)', f1 === 'ok' && f2 === 'ok' && f3 === 'ok', `${f1} | ${f2} | ${f3}`)
const login = (s, portal) => post('/auth/login', { username: s.sign_in.username, password: s.sign_in.password, portal })

// 1. The org admin sees the whole board and chooses what field staff see.
await signInAs(made)
logs.length = 0
await go(`${B}/leaderboard`, 2500)
check('Leaderboard page loads', await waitFor(`document.body.innerText.includes('Leaderboard') && !!document.querySelector('main table')`, 8000), short(await body()))
const rows = await js(`[...document.querySelectorAll('main tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))`)
check('Ravi first with 2 finished, Sunil next with 1', /Ravi Tech/.test(rows[0] ?? '') && /\b2\b/.test(rows[0] ?? '') && /Sunil Tech/.test(rows[1] ?? ''), short(JSON.stringify(rows)))
check('Ranking is explained', (await body()).includes('Work finished this month, then the share finished by its due date'))
await clickText('Ravi Tech', 'main tbody button')
check('Selecting a name shows the numbers behind it', await waitFor(`document.body.innerText.includes('2 finished this month, 0 last month')`, 3000), short(await body()).slice(-500))
check('The admin can choose what field staff see', await js(`!!document.querySelector('main select')`))
await shot(OUT, 'lb01-board-admin')
await byLabel('What field staff see', 'own_rank')
check('Saved: only their own rank', await waitFor(`document.body.innerText.includes('Field staff see the change')`, 5000))
const board = (await call('GET', '/people/leaderboard', null, made.token)).json
check('Server keeps the choice', board.visibility === 'own_rank', short(JSON.stringify(board)))

// 2. A field person sees only their own place.
const raviS = await login(ravi, 'field')
await signInAs(raviS)
await go(`${B}/leaderboard`, 2500)
check('Ravi sees his place', await waitFor(`document.body.innerText.includes('Your place') && document.body.innerText.includes('#1') && document.body.innerText.includes('of 2')`, 8000), short(await body()))
check('Ravi does not see Sunil', !(await body()).includes('Sunil Tech'))
check('No visibility setting for field staff', !(await js(`!!document.querySelector('main select')`)))
check('Field nav has Leaderboard and Library', await js(`(() => { const t = [...document.querySelectorAll('nav a')].map(a => a.textContent.trim()); return t.includes('Leaderboard') && t.includes('Library') })()`))
await shot(OUT, 'lb02-own-rank')
await call('PUT', '/people/leaderboard/settings', { visibility: 'off' }, made.token)
await go(`${B}/leaderboard`, 2500)
check('Turned off: field staff are told so', await waitFor(`document.body.innerText.includes('not shown to field staff')`, 8000), short(await body()))
const ravSet = await call('PUT', '/people/leaderboard/settings', { visibility: 'full' }, raviS.token)
check('Field staff cannot change it', ravSet.status === 403, short(JSON.stringify(ravSet)))

// 3. The manager fills the library: a PDF for everyone, a pinned link for field staff.
const meera = await login(meeraRow, 'manager')
await signInAs(meera)
await go(`${B}/library`, 2500)
check('Library starts empty with a way to add', await waitFor(`document.body.innerText.includes('The library is empty') && [...document.querySelectorAll('main button')].some(b => b.textContent.includes('Add to library'))`, 8000), short(await body()))
await clickText('Add to library', 'main button')
await sleep(300)
await byLabel('Title', 'Chiller rate card 2027', 'dialog[open]')
await byLabel('What it is for', 'Prices for AMC visits and parts', 'dialog[open]')
const put = await js(`(() => { const i = document.querySelector('dialog[open] input[type=file]'); const dt = new DataTransfer(); dt.items.add(new File(['%PDF-1.4\\n1 0 obj << >> endobj\\ntrailer << >>\\n%%EOF\\n'], 'rate-card.pdf', { type: 'application/pdf' })); i.files = dt.files; i.dispatchEvent(new Event('change', { bubbles: true })); return true })()`)
check('File uploaded and ready', put && (await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Ready: rate-card.pdf')`, 6000)), short(await dlg()))
await shot(OUT, 'lb03-add-file')
await dialogClick('Add')
check('PDF added', await waitFor(`document.body.innerText.includes('was added to the library') && document.body.innerText.includes('Chiller rate card 2027')`, 6000), short(await body()))
// A link with http:// is refused in words.
await clickText('Add to library', 'main button')
await sleep(300)
await byLabel('Title', 'Safety checklist', 'dialog[open]')
await tick('A link')
await sleep(150)
await byLabel('Link', 'http://example.com/safety', 'dialog[open]')
await dialogClick('Add')
check('Plain http link refused', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('https://')`, 5000), short(await dlg()))
await byLabel('Link', 'https://example.com/safety', 'dialog[open]')
await tick('Field officer')
await tick('Pin to the top')
await dialogClick('Add')
check('Link added', await waitFor(`document.body.innerText.includes('“Safety checklist” was added')`, 6000), short(await body()))
const order = await js(`[...document.querySelectorAll('main ul[aria-label="Library items"] > li')].map(l => l.innerText.split('\\n')[0])`)
check('Pinned link first', /Safety checklist/.test(order[0] ?? ''), short(JSON.stringify(order)))
check('Manager sees who it is for and seen-by', (await body()).includes('for Field officer') && (await body()).includes('Seen by 0 of 2'), short(await body()))
await shot(OUT, 'lb04-library-manager')

// 4. Ravi opens both; opening is recorded.
await signInAs(raviS)
await go(`${B}/library`, 2500)
check('Ravi sees both items, not opened yet', await waitFor(`document.body.innerText.includes('Chiller rate card 2027') && document.body.innerText.includes('Safety checklist') && document.body.innerText.includes('Not opened yet')`, 8000), short(await body()))
check('No add or remove for field staff', !(await body()).includes('Add to library') && !(await js(`!!document.querySelector('main button[aria-label^="Remove"]')`)))
await js(`window.__opened = null; window.open = () => { const t = { location: { set href(v) { window.__opened = v } }, close() {} }; return t }`)
await js(`[...document.querySelectorAll('main li')].find(l => l.innerText.includes('Chiller rate card')).querySelector('button').click()`)
check('The PDF opens from the library', await waitFor(`String(window.__opened).startsWith('blob:')`, 6000), String(await js('window.__opened')))
await js(`document.querySelector('main a[href="https://example.com/safety"]').addEventListener('click', (e) => e.preventDefault()); document.querySelector('main a[href="https://example.com/safety"]').click()`)
await sleep(800)
await js(`document.querySelector('main input[type=search]') && 0`)
const search = await js(`(() => { const el = document.querySelector('main input[type=search]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'rate'); el.dispatchEvent(new Event('input', { bubbles: true })); return true })()`)
await sleep(200)
check('Search narrows the list', search && (await js(`document.querySelectorAll('main ul[aria-label="Library items"] > li').length`)) === 1)
await shot(OUT, 'lb05-library-field')

// 5. The manager sees who opened what, and removes an item with a confirmation.
await signInAs(meera)
await go(`${B}/library`, 2500)
check('Seen by Ravi on both', await waitFor(`document.body.innerText.includes('Seen by 1 of 2') && document.body.innerText.includes('Seen by 1 of 4')`, 8000), short(await body()))
await clickText('Seen by 1 of 4', 'main button')
check('Who opened it, by name', await waitFor(`document.body.innerText.includes('Ravi Tech · last opened')`, 3000), short(await body()))
await js(`document.querySelector('main button[aria-label="Remove Chiller rate card 2027"]').click()`)
check('Removing asks first', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('Remove from the library?')`, 3000), short(await dlg()))
await dialogClick('Remove')
check('Removed', await waitFor(`document.body.innerText.includes('was removed from the library') && ![...document.querySelectorAll('main ul[aria-label="Library items"] > li')].some(l => l.innerText.includes('Chiller rate card'))`, 6000), short(await body()))
check('Team nav has Leaderboard and Library', await js(`(() => { const t = [...document.querySelectorAll('nav a')].map(a => a.textContent.trim()); return t.includes('Leaderboard') && t.includes('Library') })()`))
await viewport(390, 844)
await go(`${B}/library`, 2000)
await shot(OUT, 'lb06-library-phone')
const audit = (await call('GET', '/metadata/audit?limit=30', null, made.token)).json
check('Changes are in the audit log', JSON.stringify(audit).includes('library.removed') && JSON.stringify(audit).includes('people.leaderboard_visibility'), short(JSON.stringify(audit)).slice(0, 200))

check('No console errors', !logs.some((l) => l.type === 'error' && !/429|Failed to load resource/.test(l.text)), short(JSON.stringify(logs.filter((l) => l.type === 'error'))))
summary()
process.exit(0)
