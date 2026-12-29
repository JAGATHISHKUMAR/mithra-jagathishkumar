/**
 * Location insight, at /api/v1/location: the heatmap and the area check every map in every module offers, and the
 * account's parameters for them (shared/location.ts).
 *
 *   GET  /location                 the lenses this person can use: per record type, its heatmap choices
 *   GET  /location/heat            points for one heatmap (?object, ?measure), within this person's data
 *   POST /location/area            judge an area { lat, lng, radius_m? }: records inside it with their rank, places
 *                                  nearby from Mappls World, and a verdict with its reasons
 *   GET  /location/settings        (org admin) the parameters, the industry's preset, and the fields to choose from
 *   PUT  /location/settings        (org admin) save them
 *   DELETE /location/settings      (org admin) back to the industry's preset
 *
 * Row access and organisation coverage apply: a branch manager's heatmap and area check use their branches' records
 * only. Mappls World is asked by the server with its own key (never sent to an app), metered like any other call,
 * and a used-up quota is said plainly; the records part works without it.
 */
import { mapplsKeys, withMapplsKey } from '../../api/mappls.ts'
import { Router } from 'express'
import { MapplsClient, MapplsError } from '@mapplsworld/sdk'
import { z } from 'zod/v4'
import { defaultSettings, effectiveLenses, geoFieldOf, judgeArea, LocationSettings, mappable, metresBetween, RADII, rankRecords, signalValue, type Lens, type PlaceCheck, type PlaceCount } from '../../shared/location.ts'
import { fieldsOf, type Snapshot } from '../../shared/metadata.ts'
import { recordName, type GeoValue } from '../../shared/records.ts'
import { recordAccess } from './access.ts'
import { parse } from './auth.ts'
import { meter } from './billing.ts'
import { readSlim, scopeKey, type SlimRecord } from './data.ts'
import { memoForTypes } from './recMemo.ts'
import { currentActor, nowIso, platformDb, tenantId } from './db.ts'
import { adminOnly } from './http/util.ts'
import { clientObjects } from './onboarding.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { orgIndustry } from './suggestions.ts'

export const locationRouter = Router()

// ---------- The account's parameters ----------

const saved = (): LocationSettings | null => {
  const r = platformDb().prepare('SELECT settings FROM location_setting WHERE tenant_id = ?').get(tenantId()) as { settings: string } | undefined
  if (!r) return null
  const p = LocationSettings.safeParse(JSON.parse(r.settings))
  return p.success ? p.data : null
}
const industry = () => orgIndustry()?.id ?? null
export const locationSettings = (): LocationSettings => saved() ?? defaultSettings(industry())

/** The lenses this person may use: record types with a location that their role can see. */
function myLenses(snap: Snapshot): Lens[] {
  return effectiveLenses(snap, locationSettings()).filter((l) => recordAccess(l.object).see !== 'none')
}

function lensOrThrow(snap: Snapshot, object: string): Lens {
  const l = myLenses(snap).find((x) => x.object === object)
  if (!l) throw new PlatformError(404, 'NO_MAP_FOR_TYPE', `${snap.objects[object]?.plural_label ?? object} cannot be shown on the map for you.`, { remediation: 'Only record types with a location field that your role can see have a heatmap.' })
  return l
}

type Placed = { r: SlimRecord; at: { lat: number; lng: number } }
/**
 * This person's records of the lens's type that have a location, reading only what the lens looks at: the location, the
 * name, the fields its heat measures add up and the fields its rank uses (not every field of every record).
 */
function placed(snap: Snapshot, lens: Lens): { rows: Placed[]; records: number } {
  const geo = geoFieldOf(snap, lens.object)!
  const wanted = [geo.api_name, snap.objects[lens.object].name_field, ...lens.heat.flatMap((m) => (m.signal.kind === 'count' ? [] : [m.signal.field])), ...lens.rank.map((p) => p.field)]
  const slim = readSlim(lens.object, wanted.filter((f): f is string => !!f))
  const rows: Placed[] = []
  for (const r of slim) {
    const g = r.data[geo.api_name] as GeoValue | null | undefined
    if (g && typeof g.lat === 'number' && typeof g.lng === 'number') rows.push({ r, at: { lat: g.lat, lng: g.lng } })
  }
  return { rows, records: slim.length }
}

locationRouter.get('/', (_req, res) => {
  const { snap } = latestSnapshot()
  const s = locationSettings()
  res.json({
    radius_m: s.radius_m,
    radii: RADII,
    places: s.places.map((p) => p.label),
    lenses: myLenses(snap).map((l) => ({
      object: l.object,
      label: snap.objects[l.object].label,
      plural_label: snap.objects[l.object].plural_label,
      ranked: l.rank.length > 0,
      heat: l.heat.map((m) => ({ id: m.id, label: m.label, money: m.signal.kind === 'sum' && fieldsOf(snap, l.object).find((f) => f.api_name === (m.signal as { field: string }).field)?.datatype === 'currency' })),
    })),
  })
})

const MAX_POINTS = 5000

locationRouter.get('/heat', (req, res) => {
  const { snap } = latestSnapshot()
  const object = String(req.query.object ?? '')
  const lens = lensOrThrow(snap, object)
  const m = lens.heat.find((x) => x.id === String(req.query.measure ?? 'count')) ?? lens.heat[0]
  // The same answer for everyone who sees the same records, until a record of the type changes.
  const body = memoForTypes([object], `heat|${object}|${m.id}`, `${snap.seq}|${scopeKey(object)}|${JSON.stringify(lens)}|${JSON.stringify(m)}`, () => {
    const { rows, records } = placed(snap, lens)
    const points: { lat: number; lng: number; weight: number }[] = []
    let total = 0
    for (const p of rows) {
      const w = signalValue(m.signal, p.r.data)
      if (w <= 0) continue
      total += w
      if (points.length < MAX_POINTS) points.push({ ...p.at, weight: w })
    }
    // Sums can be large (₹): the map wants weights near 1, so each point is scaled by the biggest.
    const max = points.reduce((a, p) => Math.max(a, p.weight), 0)
    return {
      object,
      measure: { id: m.id, label: m.label },
      points: max > 1 ? points.map((p) => ({ ...p, weight: Math.round((p.weight / max) * 1000) / 1000 })) : points,
      total,
      shown: points.length,
      placed: rows.length,
      records,
      capped: points.length >= MAX_POINTS,
      sample: rows.some((p) => p.r.created_by === 'system:sample-data'),
    }
  }, (b) => Math.ceil(b.points.length * 0.6))
  res.json(body)
})

// ---------- Places nearby, from Mappls World (server key; one search per kind of place) ----------

let client: MapplsClient | null = null
let clientKey = ''
function mappls(): MapplsClient | null {
  const keys = mapplsKeys()
  if (!keys.length) return null
  if (client && clientKey === keys.join()) return client
  const origin = process.env.MAPPLS_SERVER_ORIGIN?.trim() || 'http://localhost:5173'
  // A publishable key is restricted to an origin; a secret key must be sent without one.
  const send: typeof fetch = (input, init) => withMapplsKey((key) => {
    const headers = new Headers(init?.headers)
    headers.set('X-Mappls-Key', key)
    if (key.startsWith('mpk_')) {
      headers.set('Origin', origin)
      headers.set('Referer', `${origin}/`)
    }
    return fetch(input, { ...init, headers })
  })
  clientKey = keys.join()
  client = new MapplsClient({ apiKey: keys[0], lang: 'en', fetch: send, timeoutMs: 8000 })
  return client
}

const HOUR = 3_600_000
const placeCache = new Map<string, { at: number; count: number; nearest_m: number | null }>()
/** A used-up quota is not asked again every time: remembered until the time Mappls World gave (at most a day). */
let quotaUntil = 0
let quotaReason = ''

type PlacesResult = { status: 'done'; items: PlaceCount[] } | { status: 'unavailable'; reason: string; items: PlaceCount[] } | { status: 'none' }

async function placesAround(center: { lat: number; lng: number }, radius: number, checks: PlaceCheck[]): Promise<PlacesResult> {
  if (!checks.length) return { status: 'none' }
  const c = mappls()
  if (!c) return { status: 'unavailable', reason: 'The server’s Mappls World key is not set, so nearby places were not checked.', items: [] }
  if (Date.now() < quotaUntil) return { status: 'unavailable', reason: quotaReason, items: [] }
  const items: PlaceCount[] = []
  for (const p of checks) {
    const k = `${tenantId()}|${p.q.toLowerCase()}|${center.lat.toFixed(3)},${center.lng.toFixed(3)}|${radius}`
    const hit = placeCache.get(k)
    if (hit && Date.now() - hit.at < HOUR) {
      items.push({ ...p, count: hit.count, nearest_m: hit.nearest_m })
      continue
    }
    try {
      meter(tenantId(), 'mappls.api')
      const r = await c.search.text({ q: p.q, near: center, sort: 'distance', limit: 50 })
      const d = r.items.map((x) => x.distanceM ?? metresBetween(center, x.location)).filter((m) => m <= radius)
      const got = { count: d.length, nearest_m: d.length ? Math.round(Math.min(...d)) : null }
      placeCache.set(k, { at: Date.now(), ...got })
      items.push({ ...p, ...got })
    } catch (e) {
      const used = e instanceof MapplsError && e.status === 429 && (e.retryAfterS ?? 0) > 3600
      if (used) {
        quotaUntil = Date.now() + Math.min(e.retryAfterS! * 1000, 24 * HOUR)
        const renew = new Date(Date.now() + e.retryAfterS! * 1000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
        quotaReason = `Mappls World’s monthly quota for this account is used up (renews about ${renew}), so nearby places were not checked. The verdict uses your own records only.`
      }
      console.error('Place search failed', e instanceof MapplsError ? `${e.code} ${e.status}` : 'unknown error')
      return { status: 'unavailable', reason: used ? quotaReason : 'Mappls World could not be reached, so nearby places were not checked. The verdict uses your own records only.', items }
    }
  }
  return { status: 'done', items }
}

// ---------- Is this area good? ----------

const AreaBody = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  radius_m: z.number().int().min(200).max(20_000).optional(),
  /** Leave Mappls World out (a quick re-check of the records alone). */
  places: z.boolean().optional(),
})

const NEAREST = 12

locationRouter.post('/area', async (req, res, next) => {
  try {
    const { snap } = latestSnapshot()
    const body = parse(AreaBody, req.body)
    const s = locationSettings()
    const radius = body.radius_m ?? s.radius_m
    const center = { lat: body.lat, lng: body.lng }
    const clients = new Set(clientObjects(snap).map((o) => o.api_name))

    const types = myLenses(snap).map((lens) => {
      const fields = fieldsOf(snap, lens.object)
      const { rows } = placed(snap, lens)
      // Ranks are relative to all of this person's records of the type, then the ones inside the circle are kept.
      const ranks = rankRecords(lens, fields, rows.map((p) => p.r.data))
      const inside = rows.map((p, i) => ({ p, rank: ranks[i], m: metresBetween(center, p.at) })).filter((x) => x.m <= radius)
      inside.sort((a, b) => a.m - b.m)
      const grades = { A: 0, B: 0, C: 0, D: 0, E: 0 }
      if (lens.rank.length) for (const x of inside) grades[x.rank.grade]++
      const o = snap.objects[lens.object]
      return {
        object: lens.object,
        label: o.label,
        plural_label: o.plural_label,
        ranked: lens.rank.length > 0,
        count: inside.length,
        grades,
        totals: lens.heat.filter((m) => m.signal.kind !== 'count').map((m) => ({
          label: m.label,
          value: inside.reduce((a, x) => a + signalValue(m.signal, x.p.r.data), 0),
          money: m.signal.kind === 'sum' && fields.find((f) => f.api_name === (m.signal as { field: string }).field)?.datatype === 'currency',
        })),
        nearest: inside.slice(0, NEAREST).map((x) => ({
          id: x.p.r.id,
          name: recordName(snap, lens.object, x.p.r),
          distance_m: Math.round(x.m),
          location: x.p.at,
          grade: lens.rank.length ? x.rank.grade : null,
          reasons: x.rank.reasons,
          link: clients.has(lens.object) ? `/clients/${lens.object}/${x.p.r.id}` : `/o/${lens.object}/${x.p.r.id}`,
          sample: x.p.r.created_by === 'system:sample-data',
        })),
        badness: lens.rank.length ? inside.map((x) => x.rank.badness) : [],
      }
    })

    const places = body.places === false ? ({ status: 'none' } as PlacesResult) : await placesAround(center, radius, s.places)
    const verdict = judgeArea({
      ranked: types.filter((t) => t.ranked).map((t) => ({ label: t.plural_label, badness: t.badness })),
      places: places.status === 'done' ? places.items : null,
    })
    res.json({
      center,
      radius_m: radius,
      verdict,
      types: types.map(({ badness: _b, ...t }) => t),
      places: places.status === 'none' ? { status: 'none' as const, items: [] } : places,
      sample: types.some((t) => t.nearest.some((n) => n.sample)),
      estimate: 'An estimate from your own records and places Mappls World lists nearby. Mappls World has no population or income data.',
    })
  } catch (e) {
    next(e)
  }
})

// ---------- The parameters (org admins) ----------

locationRouter.get('/settings', adminOnly, (_req, res) => {
  const { snap } = latestSnapshot()
  const own = saved()
  res.json({
    settings: locationSettings(),
    customised: !!own,
    industry: orgIndustry(),
    preset: defaultSettings(industry()),
    effective: effectiveLenses(snap, locationSettings()),
    objects: mappable(snap).map((o) => ({
      object: o,
      label: snap.objects[o].label,
      plural_label: snap.objects[o].plural_label,
      fields: fieldsOf(snap, o)
        .filter((f) => ['number', 'currency', 'percent', 'score', 'picklist', 'multi_picklist'].includes(f.datatype))
        .map((f) => ({ api_name: f.api_name, label: f.label, datatype: f.datatype, values: f.picklist_values?.map((p) => ({ value: p.value, label: p.label })) ?? [] })),
    })),
  })
})

locationRouter.put('/settings', adminOnly, (req, res) => {
  const { snap } = latestSnapshot()
  const s = parse(LocationSettings, req.body)
  // Every lens names a mappable type, and every field it uses is one of that type's own fields.
  const objs = new Set(mappable(snap))
  const issues: { path: string; message: string }[] = []
  s.lenses.forEach((l, i) => {
    if (!objs.has(l.object)) return issues.push({ path: `lenses.${i}.object`, message: `${l.object} has no location field.` })
    const has = new Set(fieldsOf(snap, l.object).map((f) => f.api_name))
    for (const m of l.heat) if (m.signal.kind !== 'count' && !has.has(m.signal.field)) issues.push({ path: `lenses.${i}.heat`, message: `“${m.label}” uses a field ${snap.objects[l.object].label} does not have.` })
    for (const p of l.rank) if (!has.has(p.field)) issues.push({ path: `lenses.${i}.rank`, message: `A rank part uses a field ${snap.objects[l.object].label} does not have.` })
    if (new Set(l.heat.map((m) => m.id)).size !== l.heat.length) issues.push({ path: `lenses.${i}.heat`, message: 'Two heatmap choices have the same id.' })
  })
  if (new Set(s.lenses.map((l) => l.object)).size !== s.lenses.length) issues.push({ path: 'lenses', message: 'A record type is listed twice.' })
  if (issues.length) throw new PlatformError(422, 'VALIDATION_FAILED', issues[0].message, { issues: issues.map((x) => ({ code: 'INVALID', path: x.path, message: x.message })) })
  const a = currentActor()
  platformDb()
    .prepare('INSERT INTO location_setting (tenant_id, settings, changed_by, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET settings = excluded.settings, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
    .run(tenantId(), JSON.stringify(s), a.id, nowIso())
  recordAudit('location.settings_changed', { radius_m: s.radius_m, lenses: s.lenses.length, places: s.places.length })
  res.json({ settings: s, customised: true })
})

locationRouter.delete('/settings', adminOnly, (_req, res) => {
  platformDb().prepare('DELETE FROM location_setting WHERE tenant_id = ?').run(tenantId())
  recordAudit('location.settings_reset', { industry: industry() })
  res.json({ settings: locationSettings(), customised: false })
})
