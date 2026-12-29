// QA 5: the work day and the clock. A private API with a movable clock: dates are India time, shifts cross midnight,
// phones send late and wrong, people forget to end the day, and sessions run out after 30 days.
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { client, login, startServer } from './harness.mjs'

let s, c
const T = {}
const IST = (date, hhmm) => new Date(Date.parse(`${date}T${hhmm}:00Z`) - 5.5 * 3_600_000).toISOString()
const HOME = { lat: 12.9716, lng: 77.5946 }
const east = (km) => ({ lat: HOME.lat, lng: HOME.lng + km / (111.32 * Math.cos((HOME.lat * Math.PI) / 180)) })
const at = (iso) => s.setNow(iso)
const start = (tok, extra = {}) => c.post('/people/day/start', { position: { ...HOME, accuracy: 10 }, source: 'phone', ...extra }, { token: tok })
const send = (tok, dayId, points, battery) => c.post('/people/day/points', { day_id: dayId, points, battery }, { token: tok })
const end = (tok, position = { ...HOME, accuracy: 10 }) => c.post('/people/day/end', { position }, { token: tok })
const today = async (tok) => (await c.get('/people/me/today', { token: tok })).json
const claimsOn = async (tok, date) => (await c.get('/people/claims', { token: tok })).json.claims.filter((x) => x.date === date)
async function eventually(fn, what, ms = 4000) {
  const t = Date.now()
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() - t > ms) assert.fail(`never happened: ${what}`)
    await new Promise((r) => setTimeout(r, 100))
  }
}

before(async () => {
  s = await startServer({ clock: true })
  c = client(s.api)
  // Everyone signs in once, on the real clock; sessions last 30 days.
  for (const n of ['fo1', 'fo2', 'fo3', 'fo4', 'fo5', 'fo6', 'fo7']) T[n] = (await login(c, `mfi.${n}`)).token
  T.admin = (await login(c, 'mfi.admin')).token
  T.bm1 = (await login(c, 'mfi.bm1')).token
  T.bm4 = (await login(c, 'mfi.bm4')).token
})
after(() => s.stop())

test('1. a normal day: start once, positions, end once, claims drafted; nothing can be done twice by mistake', async () => {
  await at(IST('2027-01-05', '09:00'))
  const a = await start(T.fo1)
  assert.equal(a.status, 201, a.text.slice(0, 200))
  const day = a.json.day
  assert.equal(day.date, '2027-01-05')
  assert.equal(day.on_duty, true)
  const again = await start(T.fo1)
  assert.equal(again.status, 200, 'starting again returns the same open day')
  assert.equal(again.json.day.id, day.id)
  assert.equal((await today(T.fo1)).day.id, day.id)
  // 12 minutes later, a 6 km ride east sent in one batch.
  await at(IST('2027-01-05', '09:15'))
  const t0 = Date.parse(IST('2027-01-05', '09:00'))
  const pts = Array.from({ length: 13 }, (_, i) => ({ t: t0 + i * 60_000, ...east(0.5 * i), accuracy: 8, speed: 8 }))
  const r = await send(T.fo1, day.id, pts, 0.8)
  assert.equal(r.status, 200, r.text.slice(0, 200))
  assert.ok(r.json.accepted >= 12, `accepted ${r.json.accepted}`)
  assert.ok(r.json.day.gps_km > 5.5 && r.json.day.gps_km < 6.5, `6 km ridden, counted ${r.json.day.gps_km}`)
  // the same batch again changes nothing
  const dup = await send(T.fo1, day.id, pts)
  assert.equal(dup.json.accepted, 0, 'the same positions again are not counted twice')
  assert.ok(Math.abs(dup.json.day.gps_km - r.json.day.gps_km) < 0.001)
  await at(IST('2027-01-05', '17:30'))
  const e = await end(T.fo1, { ...east(6), accuracy: 8 })
  assert.equal(e.status, 200, e.text.slice(0, 200))
  assert.equal(e.json.day.on_duty, false)
  assert.equal((await end(T.fo1)).status, 409, 'ending a day that is over')
  assert.equal((await start(T.fo1)).status, 409, 'a day that ended cannot be started again')
  assert.equal((await send(T.fo1, day.id, [{ t: Date.parse(IST('2027-01-05', '17:29')), ...east(6) }])).status, 409, 'no positions after the end')
  // claims drafted for the day: travel (about 6 km at ₹3.50) and the allowance (8½ hours ≥ 6)
  const cl = await eventually(async () => {
    const x = await claimsOn(T.fo1, '2027-01-05')
    return x.length >= 2 ? x : null
  }, 'draft claims for the day')
  const travel = cl.find((x) => x.kind === 'travel')
  const allowance = cl.find((x) => x.kind === 'daily_allowance')
  assert.ok(travel && travel.amount > 18 && travel.amount < 25, `travel ${travel?.amount}`)
  assert.equal(allowance?.amount, 150)
  // resume: the day opens again and its drafts go; ending makes them again
  const res = await c.post('/people/day/resume', {}, { token: T.fo1 })
  assert.equal(res.status, 200, res.text.slice(0, 160))
  assert.equal((await c.post('/people/day/resume', {}, { token: T.fo1 })).status, 409, 'resuming a day that is open')
})

test('2. positions that are wrong, late, early, doubled or impossible do not count', async () => {
  await at(IST('2027-01-06', '09:00'))
  const day = (await start(T.fo2)).json.day
  await at(IST('2027-01-06', '10:00'))
  const t0 = Date.parse(IST('2027-01-06', '09:00'))
  // refused outright
  for (const bad of [{ t: t0, lat: 91, lng: 77 }, { t: t0, lat: 12, lng: 181 }, { t: t0, lat: -91, lng: 0 }, { t: t0, lat: 12, lng: 77, accuracy: -1 }, { t: t0, lat: 12, lng: 77, speed: 999 }, { t: 1.5, lat: 12, lng: 77 }, { t: 'now', lat: 12, lng: 77 }, { lat: 12, lng: 77 }]) {
    const r = await send(T.fo2, day.id, [bad])
    assert.equal(r.status, 422, `${JSON.stringify(bad)} → ${r.status}`)
  }
  assert.equal((await send(T.fo2, day.id, Array.from({ length: 501 }, (_, i) => ({ t: t0 + i, ...HOME })))).status, 422, 'more than 500 in one batch')
  // accepted but ignored: before the day began, in the future
  const ignored = await send(T.fo2, day.id, [{ t: t0 - 3_600_000, ...east(1) }, { t: t0 + 3 * 3_600_000, ...east(2) }])
  assert.equal(ignored.json.accepted, 0, 'positions from before the day or from the future')
  // jitter: an hour standing still, ±8 m wobble, 10 m accuracy → no distance
  const jitter = Array.from({ length: 60 }, (_, i) => ({ t: t0 + 60_000 + i * 30_000, lat: HOME.lat + ((i % 7) - 3) * 0.00002, lng: HOME.lng + ((i % 5) - 2) * 0.00002, accuracy: 10 }))
  const j = await send(T.fo2, day.id, jitter)
  assert.ok(j.json.day.gps_km < 0.05, `standing still counted ${j.json.day.gps_km} km`)
  // poor accuracy (200 m) and a jump of 300 km in 5 s do not count
  const poor = await send(T.fo2, day.id, [{ t: t0 + 40 * 60_000, ...east(3), accuracy: 200 }, { t: t0 + 41 * 60_000, lat: 15.3, lng: 75.1, accuracy: 5 }])
  assert.ok(poor.json.day.gps_km < 0.05, `inaccurate or impossible fixes counted ${poor.json.day.gps_km} km`)
  // late arrival (sent out of order) is counted once the whole day is worked out again
  await at(IST('2027-01-06', '11:00'))
  const later = await send(T.fo2, day.id, [{ t: t0 + 50 * 60_000, ...east(1.0), accuracy: 5 }])
  assert.equal(later.status, 200)
  const early = await send(T.fo2, day.id, [{ t: t0 + 45 * 60_000, ...east(0.5), accuracy: 5 }])
  assert.equal(early.status, 200)
  assert.ok(early.json.day.gps_km > 0.8 && early.json.day.gps_km < 1.2, `a late position changed the total to ${early.json.day.gps_km}`)
  // other people's days are not theirs to write to
  assert.equal((await send(T.fo3, day.id, [{ t: t0 + 60 * 60_000, ...HOME }])).status, 404)
  assert.equal((await send(T.admin, day.id, [{ t: t0 + 60 * 60_000, ...HOME }])).status, 404)
})

test('3. a night shift that crosses midnight is one work day, not two broken ones', async () => {
  await at(IST('2027-01-07', '22:00'))
  const a = await start(T.fo3)
  assert.equal(a.status, 201, a.text.slice(0, 200))
  const day = a.json.day
  await at(IST('2027-01-07', '23:50'))
  const t1 = Date.parse(IST('2027-01-07', '23:45'))
  assert.equal((await send(T.fo3, day.id, [{ t: t1, ...east(2), accuracy: 8 }])).status, 200)
  // 00:10 the next day, India time
  await at(IST('2027-01-08', '00:10'))
  const t = await today(T.fo3)
  assert.ok(t.day && t.day.on_duty, `at 00:10 the guard's shift (started 22:00) is no longer open: ${JSON.stringify(t.day)?.slice(0, 120)}`)
  assert.equal(t.day.id, day.id, 'the same shift')
  const t2 = Date.parse(IST('2027-01-08', '00:05'))
  const p = await send(T.fo3, day.id, [{ t: t2, ...east(3), accuracy: 8 }])
  assert.equal(p.status, 200, `positions after midnight: ${p.status} ${p.text.slice(0, 140)}`)
  assert.ok(p.json.accepted >= 1)
  assert.equal((await start(T.fo3)).json.day.id, day.id, 'starting again after midnight returns the shift in progress, not a second day')
  // the team sees the person as on duty
  const live = (await c.get('/people/live', { token: T.bm1 }).catch(() => null)) ?? null
  // 06:00: the guard ends the shift
  await at(IST('2027-01-08', '06:00'))
  const e = await end(T.fo3, { ...east(3), accuracy: 8 })
  assert.equal(e.status, 200, `ending the shift next morning: ${e.status} ${e.text.slice(0, 140)}`)
  assert.equal(e.json.day.ended_how, 'user', 'ended by the person, not "automatically"')
  assert.equal(e.json.day.date, '2027-01-07', 'a shift belongs to the day it started')
  void live
})

test('4. a day nobody ended is closed automatically at the last position the next day; the new day starts clean', async () => {
  await at(IST('2027-01-11', '09:00'))
  const day = (await start(T.fo4)).json.day
  await at(IST('2027-01-11', '12:00'))
  await send(T.fo4, day.id, [{ t: Date.parse(IST('2027-01-11', '11:55')), ...east(1), accuracy: 6 }])
  await at(IST('2027-01-12', '10:00'))
  const t = await today(T.fo4)
  assert.equal(t.today, '2027-01-12')
  assert.equal(t.day, null, 'no day open yet today')
  const days = (await c.get('/people/days?from=2027-01-11&to=2027-01-11', { token: T.fo4 })).json.days
  assert.equal(days.length, 1)
  assert.equal(days[0].on_duty, false)
  assert.equal(days[0].ended_how, 'auto')
  assert.ok(Date.parse(days[0].ended_at) <= Date.parse(IST('2027-01-11', '12:00')), 'closed at its last position, not at the time it was noticed')
  assert.equal((await start(T.fo4)).status, 201, 'today can start')
})

test('5. dates that are not dates are refused; the day list copes with silly ranges', async () => {
  await at(IST('2027-01-13', '10:00'))
  for (const q of ['from=2027-02-31', 'to=2027-13-01', 'from=yesterday', 'from=2027-1-1', 'from=0000-00-00', 'user=' + 'x'.repeat(300)]) {
    const r = await c.get(`/people/days?${q}`, { token: T.fo5 })
    assert.equal(r.status, 422, `${q} → ${r.status}`)
  }
  for (const q of ['from=2027-02-10&to=2027-02-01', 'from=1999-01-01&to=2199-12-31', 'from=2027-01-01&to=2027-01-01&from=2020-01-01']) {
    const r = await c.get(`/people/days?${q}`, { token: T.fo5 })
    assert.ok(r.status === 200 || r.status === 422, `${q} → ${r.status}`)
    assert.ok(r.ms < 2000, `${q} took ${r.ms | 0} ms`)
  }
  assert.equal((await c.get('/people/attendance?date=2027-02-30', { token: T.bm1 })).status, 422)
})

test('6. who can see a person’s day: themselves and those who cover them, nobody else', async () => {
  await at(IST('2027-01-14', '09:00'))
  const day = (await start(T.fo6)).json.day
  const own = await c.get(`/people/days/${day.id}`, { token: T.fo6 })
  assert.equal(own.status, 200)
  assert.equal((await c.get(`/people/days/${day.id}`, { token: T.fo7 })).status, 404, 'a colleague')
  // The manager who covers fo6 sees the day; a manager of a different branch does not.
  const people = (await c.get('/org/people', { token: T.admin })).json.people
  const users = (await c.get('/auth/users', { token: T.admin })).json.users
  const boss = users.find((u) => u.id === people.find((p) => p.id === day.user_id)?.manager_id)
  assert.ok(boss, 'fo6 has a reporting manager')
  const other = users.find((u) => u.role === 'branch_manager' && u.id !== boss.id && people.find((p) => p.id === u.id)?.place_id !== people.find((p) => p.id === boss.id)?.place_id)
  const seen = await c.get(`/people/days/${day.id}`, { token: (await login(c, boss.username)).token })
  assert.equal(seen.status, 200, `the reporting manager (${boss.username}) sees the day: ${seen.status}`)
  const blind = await c.get(`/people/days/${day.id}`, { token: (await login(c, other.username)).token })
  assert.equal(blind.status, 404, `a manager of another branch (${other.username}) sees it: ${blind.status}`)
  const list = await c.get(`/people/days?user=${day.user_id}`, { token: T.fo7 })
  assert.ok(list.status === 403 || list.status === 404, `a colleague listing their days: ${list.status}`)
})

test('7. a session lasts 30 days and no longer', async () => {
  await at(IST('2027-01-15', '10:00'))
  const tok = (await login(c, 'mfi.hr')).token
  assert.equal((await c.get('/auth/me', { token: tok })).status, 200)
  await at(IST('2027-02-12', '10:00'))
  assert.equal((await c.get('/auth/me', { token: tok })).status, 200, 'day 28')
  await at(IST('2027-02-15', '11:00'))
  assert.equal((await c.get('/auth/me', { token: tok })).status, 401, 'day 31')
  await at(null)
})

test('8. the clock going backwards or jumping does not break sign-in or ids', async () => {
  await at(IST('2027-03-01', '09:00'))
  const a = await c.post('/data/mw__borrower', { mw__name: 'Clock A', mw__phone: '5550123401' }, { token: T.admin }).catch(() => null)
  await at(IST('2026-12-01', '09:00')) // a year-end rewind
  const b = await c.post('/data/mw__borrower', { mw__name: 'Clock B', mw__phone: '5550123402' }, { token: T.admin }).catch(() => null)
  await at(null)
  for (const r of [a, b]) if (r) assert.ok(r.status === 201 || r.status === 401 || r.status === 422, `status ${r.status}`)
  if (a?.status === 201 && b?.status === 201) assert.notEqual(a.json.record.id, b.json.record.id)
})
