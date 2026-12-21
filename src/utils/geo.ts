import type { LatLng } from '../types'

/**
 * Great-circle (straight-line) distance in metres.
 * Only for "approx." display — never presented as road distance.
 */
export function haversineMeters(a: LatLng, b: LatLng): number {
  const R = 6_371_000
  const rad = (d: number) => (d * Math.PI) / 180
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}

/** Rough Bengaluru urban bounding box, used to decide whether a device fix is usable for the demo. */
export function isInBengaluru(p: LatLng): boolean {
  return p.lat > 12.75 && p.lat < 13.2 && p.lng > 77.35 && p.lng < 77.85
}
