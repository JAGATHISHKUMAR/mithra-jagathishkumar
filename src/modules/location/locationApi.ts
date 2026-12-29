/** Location insight in every module: the heatmap and area check API (server/platform/location.ts). */
import { useEffect, useState } from 'react'
import type { Grade, Verdict } from '../../../shared/location.ts'
import { papi } from '../../services/platform/api'

export type LensInfo = { object: string; label: string; plural_label: string; ranked: boolean; heat: { id: string; label: string; money: boolean }[] }
export type Lenses = { radius_m: number; radii: number[]; places: string[]; lenses: LensInfo[] }

export type Heat = {
  object: string
  measure: { id: string; label: string }
  points: { lat: number; lng: number; weight: number }[]
  total: number
  shown: number
  placed: number
  records: number
  capped: boolean
  sample: boolean
}

export type AreaType = {
  object: string
  label: string
  plural_label: string
  ranked: boolean
  count: number
  grades: Record<Grade, number>
  totals: { label: string; value: number; money: boolean }[]
  nearest: { id: string; name: string; distance_m: number; location: { lat: number; lng: number }; grade: Grade | null; reasons: string[]; link: string; sample: boolean }[]
}
export type PlaceItem = { q: string; label: string; effect: 'good' | 'bad'; count: number; nearest_m: number | null }
export type Area = {
  center: { lat: number; lng: number }
  radius_m: number
  verdict: Verdict
  types: AreaType[]
  places: { status: 'done'; items: PlaceItem[] } | { status: 'unavailable'; reason: string; items: PlaceItem[] } | { status: 'none'; items: PlaceItem[] }
  sample: boolean
  estimate: string
}

let lensesOnce: Promise<Lenses> | null = null
/** The lenses change only when an admin saves the parameters: asked once per page load. */
export const loadLenses = (fresh = false) => {
  if (!lensesOnce || fresh) lensesOnce = papi<Lenses>('/location').catch((e) => { lensesOnce = null; throw e })
  return lensesOnce
}

export function useLenses(): Lenses | null {
  const [l, setL] = useState<Lenses | null>(null)
  useEffect(() => {
    let live = true
    loadLenses().then((x) => live && setL(x)).catch(() => {})
    return () => { live = false }
  }, [])
  return l
}

export const loadHeat = (object: string, measure: string, signal?: AbortSignal) => papi<Heat>(`/location/heat?object=${encodeURIComponent(object)}&measure=${encodeURIComponent(measure)}`, { signal })
export const checkArea = (lat: number, lng: number, radius_m?: number, signal?: AbortSignal) => papi<Area>('/location/area', { method: 'POST', body: { lat, lng, radius_m }, signal })

export const GRADE_TONE: Record<Grade, string> = {
  A: 'bg-emerald-600 text-white',
  B: 'bg-emerald-100 text-emerald-900',
  C: 'bg-amber-100 text-amber-900',
  D: 'bg-orange-200 text-orange-950',
  E: 'bg-red-600 text-white',
}
export const VERDICT_STYLE: Record<Verdict['level'], { label: string; cls: string }> = {
  good: { label: 'Good area', cls: 'bg-emerald-50 text-emerald-900 ring-emerald-200' },
  mixed: { label: 'Mixed area', cls: 'bg-amber-50 text-amber-900 ring-amber-200' },
  risky: { label: 'Risky area', cls: 'bg-red-50 text-red-900 ring-red-200' },
  unknown: { label: 'Not enough to judge', cls: 'bg-canvas text-ink-700 ring-line' },
}

export const distance = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} km`)
export const amount = (v: number, money: boolean) => (money ? `₹${Math.round(v).toLocaleString('en-IN')}` : v.toLocaleString('en-IN', { maximumFractionDigits: 1 }))

/** A circle on the map, as points (the map draws polygons, not circles). */
export function circle(c: { lat: number; lng: number }, radiusM: number, steps = 64): { lat: number; lng: number }[] {
  const out: { lat: number; lng: number }[] = []
  const dLat = radiusM / 111_320
  const dLng = radiusM / (111_320 * Math.cos((c.lat * Math.PI) / 180))
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI
    out.push({ lat: c.lat + dLat * Math.sin(a), lng: c.lng + dLng * Math.cos(a) })
  }
  return out
}
