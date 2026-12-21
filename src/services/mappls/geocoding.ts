/** Mappls World geocoding (GET /v1/geocode) and reverse geocoding (GET /v1/reverse). */
import type { PlaceSummary, ReverseResult } from '@mapplsworld/sdk'
import type { LatLng } from '../../types'
import { cached, mappls } from './client'

export function geocodeAddress(q: string, near?: LatLng): Promise<PlaceSummary | null> {
  return cached(JSON.stringify(['geocode', q, near]), async () => {
    const { items } = await mappls().search.geocode({ q, near, limit: 1 })
    return items[0] ?? null
  })
}

/** Rounded to ~10 m so a jittering GPS fix does not trigger a new request. */
export function reverseGeocode(p: LatLng): Promise<ReverseResult> {
  const q = { lat: +p.lat.toFixed(4), lng: +p.lng.toFixed(4) }
  return cached(JSON.stringify(['reverse', q]), () => mappls().search.reverse(q))
}

/** Short human label for a reverse-geocoded point, e.g. "9th Cross Road, Jayanagar". */
export function describePlace(r: ReverseResult): string {
  const parts = [r.road?.name, r.locality ?? r.place.address.locality, r.city ?? r.place.address.city].filter(Boolean)
  return [...new Set(parts)].slice(0, 2).join(', ') || r.place.address.formatted || r.place.name
}
