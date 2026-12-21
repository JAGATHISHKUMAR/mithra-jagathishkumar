/**
 * Road routing through Mappls World (POST /v1/routes, /v1/routes/optimize, /v1/matrix, /v1/isochrone).
 * Every distance and duration here comes from the API: nothing is estimated locally.
 */
import type { GeoJSONFeatureCollection, MatrixResponse, Profile, Route } from '@mapplsworld/sdk'
import type { LatLng } from '../../types'
import { cached, mappls } from './client'

export type TravelProfile = Extract<Profile, 'bike' | 'car' | 'walk'>

export const PROFILE_LABEL: Record<TravelProfile, string> = { bike: 'Two-wheeler', car: 'Car', walk: 'Walking' }

const pt = (p: LatLng): LatLng => ({ lat: +p.lat.toFixed(6), lng: +p.lng.toFixed(6) })
const keyOf = (...parts: unknown[]) => JSON.stringify(parts)

/** Road route through the stops in the order given (first = start, last = end). */
export function routeThrough(stops: LatLng[], profile: TravelProfile): Promise<Route> {
  if (stops.length < 2) return Promise.reject(new Error('A route needs at least two points.'))
  const [origin, ...rest] = stops.map(pt)
  const destination = rest.pop()!
  return cached(keyOf('route', stops.map(pt), profile), async () => {
    const res = await mappls().routes.directions({ origin, destination, waypoints: rest.length ? rest : undefined, profile, alternatives: 0 })
    return res.routes[0]
  })
}

export type OptimisedPlan = { order: number[]; route: Route }

/**
 * Best visiting order for up to 25 stops (exact up to 10, heuristic above).
 * `order` holds indices into `stops`; `route` has one leg per stop (plus the leg to `end`, if given).
 */
export function optimiseVisits(start: LatLng, stops: LatLng[], profile: TravelProfile, end?: LatLng): Promise<OptimisedPlan> {
  return cached(keyOf('optimize', pt(start), stops.map(pt), profile, end && pt(end)), () =>
    mappls().routes.optimize({ origin: pt(start), stops: stops.map(pt), destination: end && pt(end), profile }),
  )
}

/** Road travel time/distance from one point to many. Cells with no route are `null`. */
export function travelFrom(origin: LatLng, destinations: LatLng[], profile: TravelProfile): Promise<{ durationS: (number | null)[]; distanceM: (number | null)[] }> {
  return cached(keyOf('matrix', pt(origin), destinations.map(pt), profile), async () => {
    const m: MatrixResponse = await mappls().routes.matrix({ origins: [pt(origin)], destinations: destinations.map(pt), profile })
    return { durationS: m.durationsS[0], distanceM: m.distancesM[0] }
  })
}

/** Areas reachable within the given minutes (typical, free-flow times). Smallest area first. */
export function reachableWithin(origin: LatLng, minutes: number[], profile: TravelProfile): Promise<GeoJSONFeatureCollection> {
  return cached(keyOf('isochrone', pt(origin), minutes, profile), () => mappls().routes.isochrone({ origin: pt(origin), minutes, profile }))
}
