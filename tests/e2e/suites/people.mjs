// Work day, travel claim, approval, payment, live map, attendance and incentives, end to end in the browser.
import { connect, customerSession, sleep } from '../lib.mjs'
const OUT = process.argv[2] ?? '.'
const B = 'http://localhost:5176'
const API = 'http://localhost:8788/api/v1'
const c = await connect(9334)
const { js, send, waitFor, shot, viewport, go, clickText, body, check, summary, logs, http: httpLog } = c
const short = (s) => String(s ?? '').replace(/\s+/g, ' ').slice(0, 260)

const admin = await customerSession(API, 'field-service', 'people')
const call = async (path, init = {}, token = admin.token) => {
  const r = await fetch(API + path, { method: init.method ?? (init.body ? 'POST' : 'GET'), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: init.body ? JSON.stringify(init.body) : undefined })
  const text = await r.text()
  return { status: r.status, json: text ? JSON.parse(text) : {} }
}
const login = async (username, password) => (await call('/auth/login', { body: { username, password } }, '')).json
const as = async (session, path, wait = 2500) => {
  await go(`${B}/signin`, 600)
  await js(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('mithra.session.v1', ${JSON.stringify(JSON.stringify(session))})`)
  await go(`${B}${path}`, wait)
}
const dlg = () => js(`document.querySelector('dialog[open]')?.innerText ?? ''`)

const inst = (await call('/templates/field-service/install', { method: 'POST' })).json
const ap = (await call(`/metadata/changesets/${inst.changeset_id}/apply`, { body: { plan_hash: inst.plan.plan_hash, acknowledge_warnings: inst.plan.warnings.map((w) => w.id) } })).json
check('Field service installed', !!ap.snapshot_seq, short(JSON.stringify(ap)))
const sample = await call('/templates/field-service/sample-data', { method: 'POST' })
check('Sample team added', sample.status < 300, short(JSON.stringify(sample.json)))
const officers = (await call('/data/mw__officer')).json.records ?? []
const mk = async (username, name, role) => {
  const r = await call('/auth/users', { body: { username, name, role, password: 'people-pass-1', person_record_id: role === 'field_officer' ? officers[0]?.id : null } })
  if (r.status !== 201) console.log('add user', username, r.status, short(JSON.stringify(r.json)))
  return r.status
}
check('A field officer, an HR person and a head-office person are added', (await mk('fo-people', 'Asha Field', 'field_officer')) === 201 && (await mk('hr-people', 'Ravi HR', 'hr')) === 201 && (await mk('ho-people', 'Meena HO', 'head_office')) === 201)
const fo = await login('fo-people', 'people-pass-1')
const hr = await login('hr-people', 'people-pass-1')
const ho = await login('ho-people', 'people-pass-1')
check('All three can sign in', !!fo.token && !!hr.token && !!ho.token)

// 1. The field officer starts the day in the browser at a (emulated) position in Bengaluru.
const START = { lat: 12.9250, lng: 77.5938 }
await send('Browser.grantPermissions', { origin: B, permissions: ['geolocation'] })
await send('Emulation.setGeolocationOverride', { latitude: START.lat, longitude: START.lng, accuracy: 10 })
await viewport(1440, 900)
await as(fo, '/today', 3500)
check('Today shows the work-day card', await waitFor(`document.body.innerText.includes('Your work day') && document.body.innerText.includes('Start day')`, 10000), short(await body()))
await shot(OUT, 'p01-before-start')
await clickText('Start day')
check('Start day puts the officer on duty', await waitFor(`document.body.innerText.includes('On duty') && document.body.innerText.includes('End day')`, 10000), short(await body()))
check('The browser says it records only while the page is open', await waitFor(`document.body.innerText.includes('Recording in this browser while this page is open')`, 5000))
// The 2 km trip that led to where the day was started, sent the way the phone sends it (the server takes fixes
// from up to 5 minutes before the start).
const today = (await call('/people/me/today', {}, fo.token)).json
const dayId = today.day?.id
check('The server has the open day', !!dayId && today.day.on_duty, short(JSON.stringify(today)))
const t0 = Date.parse(today.day.started_at)
const pts = Array.from({ length: 21 }, (_, i) => ({ t: t0 - 280_000 + i * 13_000, lat: START.lat - (20 - i) * 0.0009, lng: START.lng, accuracy: 8, speed: 7 }))
const sent = await call('/people/day/points', { body: { day_id: dayId, points: pts, battery: 0.8 } }, fo.token)
check('The trip is accepted', sent.status === 200, short(JSON.stringify(sent.json)))
await go(`${B}/signin`, 3000)
const onDuty = await body()
check('The card shows the km so far', /On duty[\s\S]*\b(1\.\d+|2(\.\d+)?) km so far/.test(onDuty), short(onDuty))

// 2. A manager sees the officer on the live map.
const live = (await call('/people/live', {}, hr.token)).json
const me = live.people?.find((p) => p.user.username === 'fo-people' || p.user.name === 'Asha Field')
check('HR sees the officer on duty on the live map', me?.status === 'on_duty', short(JSON.stringify(live).slice(0, 400)))

// 3. The officer ends the day by two-wheeler; a travel claim is drafted.
await clickText('End day')
check('End day asks how they travelled', await waitFor(`(document.querySelector('dialog[open]')?.innerText ?? '').includes('How did you travel today?')`, 5000), short(await dlg()))
check('It shows an estimate before ending', /about ₹/.test(await dlg()), short(await dlg()))
await shot(OUT, 'p02-end-dialog')
await clickText('End day', 'dialog[open] button')
check('The day is ended', await waitFor(`document.body.innerText.includes('Day ended') && document.body.innerText.includes('Resume day')`, 10000), short(await body()))
check('The distance basis is said', await waitFor(`/km (along the road|by GPS)/.test(document.body.innerText)`, 30000), short(await body()))
await shot(OUT, 'p03-day-ended')
const ended = (await call('/people/me/today', {}, fo.token)).json.day
check('Road distance from Mappls World is worked out, or the GPS one is used and said', ['done', 'unavailable'].includes(ended.road_status), short(JSON.stringify(ended)))

await go(`${B}/claims`, 3000)
check('My claims show the drafted travel claim', await waitFor(`document.body.innerText.includes('To send') && /Travel/.test(document.body.innerText)`, 8000), short(await body()))
await shot(OUT, 'p04-claims-draft')
check('Send all ready', await clickText('Send all'), short(await body()))
check('Sent claims move to Sent', await waitFor(`!/Send all/.test(document.body.innerText)`, 8000), short(await body()))
await clickText('Sent', '[role=tab]')
await sleep(800)
check('The sent claim is listed as waiting', /Waiting|Sent|Submitted/i.test(await body()), short(await body()))

// 4. The trail of the day.
await go(`${B}/days/${dayId}`, 4000)
check('The day page shows the trip and how its distance was measured', await waitFor(`document.body.innerText.includes('Positions recorded') && /km (along the road|by GPS)/.test(document.body.innerText)`, 8000), short(await body()))
check('The map draws', await waitFor(`!!document.querySelector('canvas') && document.querySelector('canvas').width > 0`, 15000))
await sleep(5000)
await shot(OUT, 'p05-day-trail')

// 5. Head office cannot pay but can approve; HR pays.
await as(ho, '/team/claims', 3500)
check('Head office sees the claim to approve', await waitFor(`document.body.innerText.includes('To approve') && document.body.innerText.includes('Asha Field')`, 8000), short(await body()))
await js(`document.querySelector('input[aria-label="Choose all"]')?.click()`)
await sleep(300)
await clickText('Approve')
// Claims go to the manager first, then finance (the organisation's claim approval rule).
check('Approved and sent on to finance', await waitFor(`document.body.innerText.includes('approved.') && document.body.innerText.includes('to finance')`, 8000), short(await body()))
await clickText('To pay', '[role=tab]')
await sleep(800)
check('Head office cannot mark claims as paid', !(await body()).includes('Mark as paid'), short(await body()))
await shot(OUT, 'p06-ho-to-pay')

// Finance (HR) approves its step, then pays.
await as(hr, '/team/claims', 3500)
check('HR sees the claim approved by the manager', await waitFor(`document.body.innerText.includes('Manager approved by') && document.body.innerText.includes('Asha Field')`, 8000), short(await body()))
await js(`document.querySelector('input[aria-label="Choose all"]')?.click()`)
await sleep(300)
await clickText('Approve')
check('HR approves the finance step', await waitFor(`document.body.innerText.includes('approved.') && !document.body.innerText.includes('to finance')`, 8000), short(await body()))
await go(`${B}/team/claims?tab=to_pay`, 3500)
await clickText('To pay', '[role=tab]')
await sleep(800)
await js(`document.querySelector('input[aria-label="Choose all"]')?.click()`)
await sleep(300)
check('HR can mark claims as paid', await clickText('Mark as paid'), short(await body()))
await waitFor(`!!document.querySelector('dialog[open] input')`, 4000)
await js(`(() => { const el = document.querySelector('dialog[open] input'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, 'NEFT-2026-001'); el.dispatchEvent(new Event('input', { bubbles: true })) })()`)
await clickText('Mark as paid', 'dialog[open] button')
check('Paid with a reference', await waitFor(`!document.querySelector('dialog[open]')`, 6000))
const mine = (await call('/people/claims', {}, fo.token)).json
check('The officer sees the claim as paid', mine.claims?.some((x) => x.status === 'paid' && x.paid?.ref === 'NEFT-2026-001'), short(JSON.stringify(mine).slice(0, 400)))

// 6. Live map, attendance, incentives, pay settings for HR.
await go(`${B}/team/live`, 4500)
check('Live map counts the ended day', await waitFor(`document.body.innerText.includes('Asha Field')`, 8000), short(await body()))
await shot(OUT, 'p07-live')
await go(`${B}/team/attendance`, 3500)
check('Attendance lists the day with its hours and km', await waitFor(`document.body.innerText.includes('Asha Field') && /km/.test(document.body.innerText)`, 8000), short(await body()))
await shot(OUT, 'p08-attendance')
await go(`${B}/team/incentives`, 3500)
check('Incentives page loads for HR', await waitFor(`/Incentives/.test(document.body.innerText) && !/Something went wrong/.test(document.body.innerText)`, 8000), short(await body()))
await shot(OUT, 'p09-incentives')
await go(`${B}/team/pay`, 3500)
check('HR can change pay settings', await waitFor(`document.body.innerText.includes('Two-wheeler') && document.body.innerText.includes('Daily allowance')`, 8000), short(await body()))
await go(`${B}/team`, 3500)
check('The team page shows today at a glance', /on duty|ended|not started/i.test(await body()), short(await body()))

// 7. Phone width for the field officer.
await viewport(390, 844)
await as(fo, '/today', 3500)
check('Phone: the day card shows the ended day', await waitFor(`document.body.innerText.includes('Day ended')`, 8000), short(await body()))
await shot(OUT, 'p10-phone-today')
await go(`${B}/my-month`, 3500)
check('Phone: My month shows days, km and claims', await waitFor(`/km/.test(document.body.innerText)`, 8000), short(await body()))
await shot(OUT, 'p11-phone-month')
const over = await js(`document.documentElement.scrollWidth > window.innerWidth + 1`)
check('Phone: no sideways scrolling', !over)

const bad = httpLog.filter((h) => !/\/notifications\/count|push/.test(h))
console.log(bad.length ? 'HTTP>=400\n' + bad.join('\n') : 'no http errors')
console.log(logs.filter((l) => !/Failed to load resource/.test(l)).join('\n') || 'no console errors')
summary()
process.exit(0)
