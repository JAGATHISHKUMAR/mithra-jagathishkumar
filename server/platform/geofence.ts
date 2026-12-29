/**
 * Location triggers ("geofences"): an automation starts when a tracked person arrives at, or leaves, the map point
 * of a record (a customer, a site, an asset).
 *
 * Positions come only from a tracked work day (the phone app's foreground service, people.ts). Nothing here reads
 * simulated or demo positions, so a trigger never fires on made-up movement.
 *
 * - Arrived: a fix inside radius_m, with an accuracy no worse than the radius (at least 75 m allowed), then a stay
 *   of dwell_min minutes. The stay is confirmed by later fixes, or by the half-minute sweep while the phone keeps
 *   reporting from the same spot.
 * - Left: once a visit was confirmed, a fix beyond the radius plus a margin (a quarter of the radius, at least
 *   30 m), so GPS jitter at the edge does not count as leaving and coming back.
 * - Stepping out and back within 10 minutes is the same visit.
 * - Each automation raises at most 20 events per batch of positions, and each visit fires once.
 */
import { componentKey, type AutomationDef } from '../../shared/metadata.ts'
import type { RecordData } from '../../shared/records.ts'
import { emit } from './automation.ts'
import { platformDb, tenantId } from './db.ts'
import { latestSnapshot } from './registry.ts'

export type Fix = { t: number; lat: number; lng: number; acc: number | null }
type PlaceAuto = AutomationDef & { trigger: Extract<AutomationDef['trigger'], { kind: 'place_arrived' | 'place_left' }> }
type Presence = { record_id: string; entered_t: number; last_in_t: number; confirmed: number; inside: number; left_t: number | null }

const REVISIT_MS = 10 * 60_000
const MAX_EVENTS = 20
/** A phone that has not reported for this long is not "still there" for the sweep. */
const STALE_MS = 15 * 60_000

export const metresBetween = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6_371_000
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLng = (b.lng - a.lng) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

const margin = (r: number) => Math.max(30, Math.round(r / 4))
const accOk = (acc: number | null, r: number) => acc === null || acc <= Math.max(75, r)

function placeAutomations(): PlaceAuto[] {
  const { snap } = latestSnapshot()
  return Object.values(snap.automations ?? {})
    .flat()
    .filter((a): a is PlaceAuto => a.trigger.kind === 'place_arrived' || a.trigger.kind === 'place_left')
}

export const hasPlaceTriggers = () => placeAutomations().length > 0

/** Records of the automation's object whose point lies within `reach` metres of the fix. */
function nearby(a: PlaceAuto, fix: Fix, reach: number, person: string | null) {
  const t = a.trigger
  const dLat = reach / 111_320
  const dLng = reach / (111_320 * Math.max(0.2, Math.cos((fix.lat * Math.PI) / 180)))
  const path = `$.${t.field}`
  const rows = platformDb()
    .prepare(
      `SELECT id, data, json_extract(data, ?) AS lat, json_extract(data, ?) AS lng FROM rec
       WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL
         AND json_extract(data, ?) BETWEEN ? AND ? AND json_extract(data, ?) BETWEEN ? AND ?
         ${t.person_field ? 'AND json_extract(data, ?) = ?' : ''}
       LIMIT 200`,
    )
    .all(
      `${path}.lat`, `${path}.lng`, tenantId(), a.object,
      `${path}.lat`, fix.lat - dLat, fix.lat + dLat, `${path}.lng`, fix.lng - dLng, fix.lng + dLng,
      ...(t.person_field ? [`$.${t.person_field}`, person ?? '\u0000'] : []),
    ) as { id: string; data: string; lat: number; lng: number }[]
  return rows.map((r) => ({ id: r.id, data: JSON.parse(r.data) as RecordData, metres: metresBetween(fix, r) }))
}

function raise(a: PlaceAuto, kind: 'arrived' | 'left', recordId: string, data: RecordData | null, who: { id: string; name: string }, fix: Fix, extra: Record<string, unknown>) {
  let d = data
  if (!d) {
    const r = platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), recordId) as { data: string } | undefined
    if (!r) return
    d = JSON.parse(r.data) as RecordData
  }
  emit({ kind, object: a.object, record_id: recordId, before: d, after: d, only: componentKey(a), by: who.id, meta: { person: who.name, user_id: who.id, at: new Date(fix.t).toISOString(), accuracy_m: fix.acc, ...extra } })
}

/**
 * Look at one person's newest fix for every location trigger. Called after a batch of positions is stored, with
 * the signed-in person. Returns the number of events raised.
 */
export function checkPlaces(who: { id: string; name: string; person: string | null }, fix: Fix, autos = placeAutomations()): number {
  let raised = 0
  const d = platformDb()
  for (const a of autos) {
    const t = a.trigger
    if (t.person_field && !who.person) continue
    const key = componentKey(a)
    const off = d.prepare('SELECT disabled FROM auto_switch WHERE tenant_id = ? AND automation = ?').get(tenantId(), key) as { disabled: number } | undefined
    if (off?.disabled) continue
    const r = t.radius_m
    const rows = d.prepare('SELECT record_id, entered_t, last_in_t, confirmed, inside, left_t FROM geo_presence WHERE tenant_id = ? AND automation = ? AND user_id = ?').all(tenantId(), key, who.id) as Presence[]
    const known = new Map(rows.map((p) => [p.record_id, p]))
    const good = accOk(fix.acc, r)
    const near = nearby(a, fix, r + margin(r), who.person)
    const nearIds = new Map(near.map((n) => [n.id, n]))
    let events = 0

    // Inside: start or continue a visit, and confirm it once the stay is long enough.
    if (good)
      for (const n of near) {
        if (n.metres > r) continue
        const p = known.get(n.id)
        if (!p) {
          d.prepare('INSERT INTO geo_presence (tenant_id, automation, user_id, record_id, entered_t, last_in_t, confirmed, inside) VALUES (?, ?, ?, ?, ?, ?, 0, 1)').run(tenantId(), key, who.id, n.id, fix.t, fix.t)
          known.set(n.id, { record_id: n.id, entered_t: fix.t, last_in_t: fix.t, confirmed: 0, inside: 1, left_t: null })
        } else if (!p.inside) {
          const sameVisit = p.left_t !== null && fix.t - p.left_t < REVISIT_MS
          d.prepare('UPDATE geo_presence SET inside = 1, left_t = NULL, last_in_t = ?, entered_t = ?, confirmed = ? WHERE tenant_id = ? AND automation = ? AND user_id = ? AND record_id = ?')
            .run(fix.t, sameVisit ? p.entered_t : fix.t, sameVisit ? p.confirmed : 0, tenantId(), key, who.id, n.id)
          Object.assign(p, { inside: 1, left_t: null, last_in_t: fix.t, entered_t: sameVisit ? p.entered_t : fix.t, confirmed: sameVisit ? p.confirmed : 0 })
        } else {
          d.prepare('UPDATE geo_presence SET last_in_t = ? WHERE tenant_id = ? AND automation = ? AND user_id = ? AND record_id = ?').run(Math.max(p.last_in_t, fix.t), tenantId(), key, who.id, n.id)
          p.last_in_t = Math.max(p.last_in_t, fix.t)
        }
        const q = known.get(n.id)!
        if (!q.confirmed && fix.t - q.entered_t >= t.dwell_min * 60_000) {
          d.prepare('UPDATE geo_presence SET confirmed = 1 WHERE tenant_id = ? AND automation = ? AND user_id = ? AND record_id = ?').run(tenantId(), key, who.id, n.id)
          q.confirmed = 1
          if (t.kind === 'place_arrived' && events < MAX_EVENTS) {
            raise(a, 'arrived', n.id, n.data, who, fix, { distance_m: Math.round(n.metres), stayed_min: Math.round((fix.t - q.entered_t) / 60_000) })
            events++
          }
        }
      }

    // Outside: a fix clearly beyond the edge ends the visit.
    if (good)
      for (const p of known.values()) {
        if (!p.inside) continue
        const n = nearIds.get(p.record_id)
        if (n && n.metres <= r + margin(r)) continue
        d.prepare('UPDATE geo_presence SET inside = 0, left_t = ? WHERE tenant_id = ? AND automation = ? AND user_id = ? AND record_id = ?').run(fix.t, tenantId(), key, who.id, p.record_id)
        if (t.kind === 'place_left' && p.confirmed && events < MAX_EVENTS) {
          raise(a, 'left', p.record_id, n?.data ?? null, who, fix, { distance_m: n ? Math.round(n.metres) : null, stayed_min: Math.round((p.last_in_t - p.entered_t) / 60_000) })
          events++
          // A new visit has to reach the stay again before it can be left again.
          d.prepare('UPDATE geo_presence SET confirmed = 0 WHERE tenant_id = ? AND automation = ? AND user_id = ? AND record_id = ?').run(tenantId(), key, who.id, p.record_id)
        }
      }

    // Visits that ended long ago are forgotten.
    d.prepare('DELETE FROM geo_presence WHERE tenant_id = ? AND automation = ? AND user_id = ? AND inside = 0 AND left_t < ?').run(tenantId(), key, who.id, fix.t - REVISIT_MS)
    raised += events
  }
  return raised
}

/**
 * The stay of a person who stopped moving (and so sends few fixes) is confirmed here: the newest fix of their open
 * work day must be recent and still inside. Called by the half-minute sweep.
 */
export function sweepPlaces(now = Date.now()) {
  const autos = placeAutomations().filter((a) => a.trigger.kind === 'place_arrived' && a.trigger.dwell_min > 0)
  if (!autos.length) return 0
  const d = platformDb()
  let raised = 0
  for (const a of autos) {
    const key = componentKey(a)
    const waiting = d
      .prepare(
        `SELECT g.user_id, g.record_id, g.entered_t, u.display_name AS name, u.person_record_id AS person, w.last_t, w.last_lat, w.last_lng, w.last_acc
         FROM geo_presence g JOIN app_user u ON u.user_id = g.user_id
         JOIN work_day w ON w.tenant_id = g.tenant_id AND w.user_id = g.user_id AND w.ended_at IS NULL
         WHERE g.tenant_id = ? AND g.automation = ? AND g.inside = 1 AND g.confirmed = 0 AND g.entered_t <= ?`,
      )
      .all(tenantId(), key, now - a.trigger.dwell_min * 60_000) as { user_id: string; record_id: string; entered_t: number; name: string; person: string | null; last_t: number | null; last_lat: number | null; last_lng: number | null; last_acc: number | null }[]
    for (const w of waiting) {
      if (w.last_t === null || now - w.last_t > STALE_MS || w.last_lat === null || w.last_lng === null) continue
      // The newest fix decides; checkPlaces confirms (and raises) when the stay is long enough by now.
      raised += checkPlaces({ id: w.user_id, name: w.name, person: w.person }, { t: Math.max(w.last_t, w.entered_t + a.trigger.dwell_min * 60_000), lat: w.last_lat, lng: w.last_lng, acc: w.last_acc }, [a])
    }
  }
  return raised
}

/** When a work day ends, the person is no longer anywhere; open visits close without an event. */
export function clearPlaces(userId: string) {
  platformDb().prepare('DELETE FROM geo_presence WHERE tenant_id = ? AND user_id = ?').run(tenantId(), userId)
}
