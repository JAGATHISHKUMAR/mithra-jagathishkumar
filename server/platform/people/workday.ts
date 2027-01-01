/** The work day: start, location points while on duty, end, the trail, and claims drafted from travel. */
import { checkPlaces, clearPlaces, hasPlaceTriggers } from '../geofence.ts'
import { Router } from 'express'
import { z } from 'zod/v4'
import { isoDay } from '../../../shared/dates.ts'
import { policyFor, cleanTrack, hoursWords, km, stepFrom, travelAmount, VEHICLES, type ClaimKind, type Fix, type Vehicle } from '../../../shared/people.ts'
import { actorStore, currentActor, newId, nowIso, tenantId, tx } from '../db.ts'
import { parse } from '../auth.ts'
import { PlatformError } from '../registry.ts'
import { todayIst } from '../data.ts'
import { can, needScreen } from '../access.ts'
import { roadDistance } from '../roadDistance.ts'
import { covers, forbidden, notFound, payPolicy, userById } from './common.ts'
import { sharesWithIntouch } from './intouch.ts'
import * as store from './store.ts'

export const workdayRouter = Router()

// ---------- Work days ----------

export type DayRow = {
  day_id: string
  tenant_id: string
  user_id: string
  work_date: string
  started_at: string
  ended_at: string | null
  ended_how: string | null
  start_lat: number | null
  start_lng: number | null
  start_acc: number | null
  end_lat: number | null
  end_lng: number | null
  source: string
  gps_m: number
  road_m: number | null
  road_status: string
  road_geometry: string | null
  point_count: number
  kept_t: number | null
  kept_lat: number | null
  kept_lng: number | null
  last_t: number | null
  last_lat: number | null
  last_lng: number | null
  last_acc: number | null
  last_battery: number | null
  vehicle: string | null
}

export type DayView = {
  id: string
  user_id: string
  date: string
  started_at: string
  ended_at: string | null
  ended_how: 'user' | 'auto' | null
  on_duty: boolean
  /** sample: a work day made for the demo organisations (server/seed), not recorded from a device. */
  source: 'phone' | 'browser' | 'sample'
  started_with_location: boolean
  /** Distance so far along the fixes that counted. */
  gps_km: number
  /** Distance along the road once worked out (after the day ends). */
  road_km: number | null
  road_status: 'open' | 'pending' | 'done' | 'unavailable' | 'too_few'
  /** What claims use: the road distance when there is one, else the GPS distance. */
  km: number
  km_basis: 'road' | 'gps'
  points: number
  hours: string
  duty_ms: number
  last: { lat: number; lng: number; at: string; accuracy: number | null; battery: number | null } | null
  vehicle: Vehicle | null
}

export function view(d: DayRow, now = Date.now()): DayView {
  const end = d.ended_at ? Date.parse(d.ended_at) : now
  const duty = Math.max(0, end - Date.parse(d.started_at))
  const road = d.road_m !== null && d.road_status === 'done'
  return {
    id: d.day_id,
    user_id: d.user_id,
    date: d.work_date,
    started_at: d.started_at,
    ended_at: d.ended_at,
    ended_how: (d.ended_how as DayView['ended_how']) ?? null,
    on_duty: !d.ended_at,
    source: d.source as DayView['source'],
    started_with_location: d.start_lat !== null,
    gps_km: km(d.gps_m),
    road_km: road ? km(d.road_m!) : null,
    road_status: d.road_status as DayView['road_status'],
    km: km(road ? d.road_m! : d.gps_m),
    km_basis: road ? 'road' : 'gps',
    points: d.point_count,
    hours: hoursWords(duty),
    duty_ms: duty,
    last: d.last_t !== null ? { lat: d.last_lat!, lng: d.last_lng!, at: new Date(d.last_t).toISOString(), accuracy: d.last_acc, battery: d.last_battery } : null,
    vehicle: (d.vehicle as Vehicle | null) ?? null,
  }
}

export const dayById = store.days.byId
export const dayOf = store.days.of

export function visibleDay(id: string): DayRow {
  const d = dayById(id)
  if (!d || (d.user_id !== currentActor().id && !(can('team_tracking') && covers(d.user_id)))) throw notFound('That work day')
  return d
}

/**
 * A shift that crosses midnight is one work day, dated to the day it began. An open day is kept this long after it
 * began; past it, the phone was off or someone forgot, and the day is closed (below).
 */
export const MAX_OPEN_MS = 16 * 3_600_000
const openCutoff = () => new Date(Date.now() - MAX_OPEN_MS).toISOString()

/** The day this person is on now: one still open that began within MAX_OPEN_MS (a night shift), else today's. */
export function currentDay(userId: string): DayRow | undefined {
  return store.days.openOf(userId, openCutoff()) ?? dayOf(userId, todayIst())
}

/** Everyone's work days on a date; for today this includes shifts that began before midnight and are still going. */
export function daysOn(date: string): DayRow[] {
  const rows = store.days.onDate(date)
  if (date !== todayIst()) return rows
  const have = new Set(rows.map((d) => d.user_id))
  return [...rows, ...store.days.openSince(openCutoff()).filter((d) => d.work_date < date && !have.has(d.user_id))]
}

/**
 * Days still open from long ago were not ended (the phone was off, or someone forgot): they end at their
 * last position, are marked as ended automatically, and their distance is worked out as usual.
 */
export function closeStaleDays() {
  const stale = store.days.openStartedBefore(openCutoff())
  for (const d of stale) {
    const at = new Date(Math.max(Date.parse(d.started_at), d.last_t ?? 0)).toISOString()
    store.days.endAutomatically(d.day_id, at)
    finishDay(d.day_id)
  }
}

export const Position = z.object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).nullish() })

workdayRouter.get('/me/today', (_req, res) => {
  closeStaleDays()
  const d = currentDay(currentActor().id)
  res.json({ today: todayIst(), day: d ? view(d) : null, policy: policyFor(payPolicy(), currentActor().id), intouch: sharesWithIntouch() })
})

workdayRouter.post('/day/start', (req, res) => {
  const body = parse(z.object({ position: Position.nullish(), source: z.enum(['phone', 'browser']) }), req.body)
  const a = currentActor()
  if (a.role === 'super_admin' || a.role === 'billing') throw forbidden('MITHRA staff do not keep work days.')
  if (payPolicy().require_location && !body.position)
    throw new PlatformError(422, 'LOCATION_REQUIRED', 'Starting your day needs your location.', { remediation: 'Allow location for MITHRA, then try again.' })
  closeStaleDays()
  const date = todayIst()
  const existing = currentDay(a.id)
  if (existing && !existing.ended_at) return void res.json({ day: view(existing) })
  if (existing) throw new PlatformError(409, 'DAY_ENDED', 'You already ended today’s work day.', { remediation: 'Use Resume day to carry on.' })
  const id = newId('day')
  const at = nowIso()
  const p = body.position
  const t = Date.parse(at)
  store.days.start({ id, user: a.id, date, at, source: body.source, lat: p?.lat ?? null, lng: p?.lng ?? null, acc: p?.accuracy ?? null, t: p ? t : null })
  if (p) {
    store.points.inserter()(id, { t, lat: p.lat, lng: p.lng, acc: p.accuracy ?? null, speed: null, counts: true })
    store.days.setFirstPoint(id)
  }
  res.status(201).json({ day: view(dayById(id)!) })
})

export const MAX_POINTS_PER_DAY = 20_000

workdayRouter.post('/day/points', (req, res) => {
  const body = parse(
    z.object({
      day_id: z.string().max(60),
      points: z.array(z.object({ t: z.number().int(), lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracy: z.number().min(0).max(100_000).nullish(), speed: z.number().min(0).max(200).nullish() })).max(500),
      battery: z.number().min(0).max(1).nullish(),
    }),
    req.body,
  )
  const d = dayById(body.day_id)
  if (!d || d.user_id !== currentActor().id) throw notFound('That work day')
  // A closed day takes no more positions: the phone stops sending when it hears this.
  if (d.ended_at) throw new PlatformError(409, 'DAY_ENDED', 'This work day has ended; positions are no longer taken.')
  const from = Date.parse(d.started_at) - 5 * 60_000
  const to = Date.now() + 2 * 60_000
  const fixes = body.points.filter((p) => p.t >= from && p.t <= to).sort((a, b) => a.t - b.t)
  let kept: Fix | null = d.kept_t !== null ? { t: d.kept_t, lat: d.kept_lat!, lng: d.kept_lng! } : null
  let gps = d.gps_m
  let added = 0
  let last = d.last_t !== null ? { t: d.last_t, lat: d.last_lat!, lng: d.last_lng!, acc: d.last_acc } : null
  let late = false
  tx(() => {
    const insert = store.points.inserter()
    for (const p of fixes) {
      if (d.point_count + added >= MAX_POINTS_PER_DAY) break
      // Fixes older than the last one that counted (sent late from the phone's queue) mean counting the day again.
      const isLate = !!kept && p.t <= kept.t
      const step = isLate ? { counts: false, metres: 0 } : stepFrom(kept, p)
      if (!insert(d.day_id, { t: p.t, lat: p.lat, lng: p.lng, acc: p.accuracy ?? null, speed: p.speed ?? null, counts: step.counts })) continue
      if (isLate) late = true
      added++
      if (step.counts) {
        gps += step.metres
        kept = p
      }
      if (!last || p.t > last.t) last = { t: p.t, lat: p.lat, lng: p.lng, acc: p.accuracy ?? null }
    }
    if (late) {
      const again = cleanTrack(fixesOf(d.day_id))
      gps = again.metres
      kept = again.kept.at(-1) ?? null
    }
    store.days.saveTrack(d.day_id, { gps, added, kept, last, battery: body.battery ?? null })
  })
  // Location triggers look at the newest fix of the batch (never at simulated positions: this is the phone's track).
  if (added && last && hasPlaceTriggers()) {
    const me = currentActor()
    try {
      checkPlaces({ id: me.id, name: me.name, person: me.person_record_id }, { t: last.t, lat: last.lat, lng: last.lng, acc: last.acc ?? null })
    } catch (err) {
      console.error('location triggers failed', err)
    }
  }
  const after = view(dayById(d.day_id)!)
  res.json({ accepted: added, day: { id: after.id, gps_km: after.gps_km, points: after.points, last: after.last } })
})

workdayRouter.post('/day/end', (req, res) => {
  const body = parse(z.object({ position: Position.nullish(), vehicle: z.enum(VEHICLES).nullish() }), req.body)
  const d = currentDay(currentActor().id)
  if (!d || d.ended_at) throw new PlatformError(409, 'NO_OPEN_DAY', 'You have no work day open.', { remediation: 'Start your day first.' })
  const p = body.position
  if (p) {
    const t = Date.now()
    const step = stepFrom(d.kept_t !== null ? { t: d.kept_t, lat: d.kept_lat!, lng: d.kept_lng! } : null, { t, lat: p.lat, lng: p.lng, accuracy: p.accuracy })
    store.points.inserter()(d.day_id, { t, lat: p.lat, lng: p.lng, acc: p.accuracy ?? null, speed: null, counts: step.counts })
    store.days.addLastPoint(d.day_id, t, p.lat, p.lng, p.accuracy ?? null)
  }
  store.days.end(d.day_id, nowIso(), p?.lat ?? null, p?.lng ?? null, body.vehicle ?? null)
  finishDay(d.day_id)
  clearPlaces(currentActor().id)
  res.json({ day: view(dayById(d.day_id)!) })
})

workdayRouter.post('/day/resume', (_req, res) => {
  const d = dayOf(currentActor().id, todayIst())
  if (!d || !d.ended_at) throw new PlatformError(409, 'NOTHING_TO_RESUME', 'There is no ended work day today to carry on.')
  if (store.claims.countSentForDay(d.day_id)) throw new PlatformError(409, 'CLAIM_SENT', 'You already sent a claim for today, so the day cannot be opened again.', { remediation: 'Ask your manager to reject the claim first.' })
  store.days.reopen(d.day_id)
  store.claims.removeDayDrafts(d.day_id)
  res.json({ day: view(dayById(d.day_id)!) })
})

/** The fixes of a day, as stored. */
export const fixesOf = (id: string) =>
  store.points.ofDay(id).map(
    (r): Fix => ({ t: r.t, lat: r.lat, lng: r.lng, accuracy: r.acc, speed: r.speed }),
  )

/**
 * After a day ends: count the distance again over every fix (late ones included), then along the road with
 * Mappls World, then draft the day's travel and allowance claims. The road part runs after the reply.
 */
export function finishDay(id: string) {
  const { kept, metres } = cleanTrack(fixesOf(id))
  store.days.setGpsDistance(id, metres)
  const actor = currentActor()
  const tenant = tenantId()
  setImmediate(() => {
    void actorStore.run(actor, async () => {
      const r = await roadDistance(tenant, kept)
      if (r.status === 'done') store.days.setRoadDistance(id, r.metres, JSON.stringify(r.geometry))
      else store.days.setRoadStatus(id, r.status)
      try {
        draftDayClaims(id)
      } catch (e) {
        console.error('Drafting day claims failed', e instanceof Error ? e.message : 'unknown error')
      }
    })
  })
}

/** Travel and daily allowance for a finished day, as drafts the person checks and sends. Sent claims are left alone. */
export function draftDayClaims(id: string) {
  const d = dayById(id)
  if (!d || !d.ended_at) return
  const policy = policyFor(payPolicy(), d.user_id)
  const v = view(d)
  const vehicle = (d.vehicle as Vehicle | null) ?? 'two_wheeler'
  const flags: string[] = []
  if (v.km_basis === 'gps') flags.push('gps_distance')
  if (v.km > policy.travel.max_km_per_day) flags.push('over_daily_km')
  if (d.ended_how === 'auto') flags.push('ended_automatically')
  if (!v.started_with_location) flags.push('started_without_location')
  const amount = travelAmount(v.km, vehicle, policy)
  const upsert = (kind: ClaimKind, amt: number, extra: { km?: number; vehicle?: string; rate?: number; basis?: string; flags: string[] }) => {
    const existing = store.claims.ofDayAndKind(id, kind)
    if (existing && existing.status !== 'draft') return
    const at = nowIso()
    const values = { amount: amt, km: extra.km ?? null, vehicle: extra.vehicle ?? null, rate: extra.rate ?? null, basis: extra.basis ?? null, flags: extra.flags, at }
    if (existing) store.claims.redraft(existing.claim_id, values)
    else store.claims.create({ ...values, id: newId('clm'), user: d.user_id, date: d.work_date, kind, day: id, note: null, receipt: null })
  }
  if (amount !== null && v.km >= 0.1) upsert('travel', amount, { km: v.km, vehicle, rate: policy.travel.rate_per_km[vehicle], basis: v.km_basis, flags })
  if (policy.daily_allowance.amount > 0 && v.duty_ms >= policy.daily_allowance.min_hours * 3_600_000) upsert('daily_allowance', policy.daily_allowance.amount, { flags: d.ended_how === 'auto' ? ['ended_automatically'] : [] })
}

workdayRouter.get('/days', (req, res) => {
  closeStaleDays()
  const q = parse(z.object({ user: z.string().max(60).optional(), from: isoDay().optional(), to: isoDay().optional() }), req.query)
  const user = q.user ?? currentActor().id
  if (user !== currentActor().id) {
    needScreen('team_tracking')
    if (!covers(user)) throw notFound('That person')
  }
  const to = q.to ?? todayIst()
  const from = q.from ?? `${to.slice(0, 7)}-01`
  const rows = store.days.ofUserBetween(user, from, to)
  res.json({ from, to, days: rows.map((d) => view(d)) })
})

workdayRouter.get('/days/:id', (req, res) => {
  const d = visibleDay(String(req.params.id))
  const fixes = fixesOf(d.day_id)
  const u = userById(d.user_id)
  res.json({
    day: view(d),
    person: u ? { id: u.user_id, name: u.display_name, role: u.role } : null,
    // The trail as recorded (fixes that counted), and the road it was matched to once worked out.
    trail: cleanTrack(fixes).kept.map((f) => ({ lat: f.lat, lng: f.lng, t: f.t })),
    road: d.road_geometry ? (JSON.parse(d.road_geometry) as string[]) : [],
    start: d.start_lat !== null ? { lat: d.start_lat, lng: d.start_lng } : null,
    end: d.end_lat !== null ? { lat: d.end_lat, lng: d.end_lng } : null,
  })
})
