import type { MapplsMap } from '@mapplsworld/maps-gl'
import { Flame, LocateFixed, Loader2, MapPinned, X } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { AreaSheet } from './AreaSheet'
import { amount, circle, loadHeat, useLenses, type Area, type Heat } from './locationApi'

const HEAT_ID = 'insight:heat'
const SHAPE_ID = 'insight:circle'
const PIN_ID = 'insight:at'

/**
 * The location tools every map carries, in every module and on the phone: a heatmap of any measure the account's
 * industry cares about (overdue borrowers, red outlets, failed deliveries…), and "is this area good?" for a tapped
 * spot or where you stand. Which measures and how areas are judged are the account's own (Admin → Maps & areas).
 */
export function MapInsight({ map, ready, objects, storageKey }: {
  map: MapplsMap | null
  ready: boolean
  /** The record types this map is about (their heatmaps come first); empty: every type with a location. */
  objects?: string[]
  /** Remembers the heatmap chosen on this screen. */
  storageKey: string
}) {
  const uid = useId()
  const lenses = useLenses()
  const own = lenses?.lenses.filter((l) => !objects?.length || objects.includes(l.object)) ?? []
  const others = lenses?.lenses.filter((l) => objects?.length && !objects.includes(l.object)) ?? []
  const [heat, setHeat] = useState(() => localStorage.getItem(`mithra.heat.${storageKey}`) ?? '')
  const [info, setInfo] = useState<{ key: string; heat?: Heat; error?: string } | null>(null)
  const [picking, setPicking] = useState(false)
  const [at, setAt] = useState<{ lat: number; lng: number } | null>(null)
  const [locating, setLocating] = useState<string | null>(null)

  const choose = (v: string) => {
    setHeat(v)
    if (v) localStorage.setItem(`mithra.heat.${storageKey}`, v)
    else localStorage.removeItem(`mithra.heat.${storageKey}`)
  }

  // A remembered choice the account no longer offers is dropped.
  const valid = !heat || [...own, ...others].some((l) => l.heat.some((m) => `${l.object}:${m.id}` === heat))
  const active = lenses && valid ? heat : ''

  useEffect(() => {
    if (!active) return
    const [object, measure] = active.split(':')
    const ctl = new AbortController()
    loadHeat(object, measure, ctl.signal)
      .then((h) => setInfo({ key: active, heat: h }))
      .catch((e: unknown) => { if (!ctl.signal.aborted) setInfo({ key: active, error: e instanceof Error ? e.message : 'The heatmap could not be loaded.' }) })
    return () => ctl.abort()
  }, [active])

  const shown = info?.key === active ? info.heat : undefined
  useEffect(() => {
    if (!map || !ready || !shown) return
    map.addHeat(HEAT_ID, shown.points, { radius: 28, opacity: 0.85 })
    return () => { try { map.removeHeat(HEAT_ID) } catch { /* the map is gone */ } }
  }, [map, ready, shown])

  // Picking a spot: the next tap on the map is the place to check.
  useEffect(() => {
    if (!map || !picking) return
    return map.on('click', ({ location }) => { setPicking(false); setAt(location) })
  }, [map, picking])

  const draw = (a: Area | null) => {
    if (!map || !ready) return
    try {
      map.removeShape(SHAPE_ID)
      map.removeMarker(PIN_ID)
    } catch { /* nothing drawn yet */ }
    if (!a) return
    const ring = circle(a.center, a.radius_m)
    map.drawPolygon(SHAPE_ID, ring, { fill: '#2f3fe0', fillOpacity: 0.08, stroke: '#2f3fe0', strokeWidth: 2 })
    map.addMarker({ id: PIN_ID, location: a.center, kind: 'pin', colour: '#2f3fe0', title: 'The area checked', selected: true })
    map.fitBounds(ring, { padding: 48, maxZoom: 16 })
  }

  const aroundMe = () => {
    if (!('geolocation' in navigator)) return setLocating('This device cannot tell where you are.')
    setLocating('')
    navigator.geolocation.getCurrentPosition(
      (p) => { setLocating(null); setAt({ lat: p.coords.latitude, lng: p.coords.longitude }) },
      (e) => setLocating(e.code === e.PERMISSION_DENIED ? 'Allow location for MITHRA to check the area around you.' : 'Your location could not be found. Try again outside, or tap the map.'),
      { enableHighAccuracy: true, timeout: 15_000, maximumAge: 60_000 },
    )
  }

  if (!lenses || (!own.length && !others.length)) return null
  const group = (ls: typeof own) =>
    ls.map((l) => (
      <optgroup key={l.object} label={l.plural_label}>
        {l.heat.map((m) => <option key={m.id} value={`${l.object}:${m.id}`}>{m.label}</option>)}
      </optgroup>
    ))

  return (
    <div className="mb-2 space-y-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={`${uid}-h`} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface py-1 pl-2.5 pr-1 text-sm">
          <Flame className={`size-4 ${active ? 'text-red-600' : 'text-ink-500'}`} aria-hidden />
          <span className="font-medium">Heatmap</span>
          <select id={`${uid}-h`} value={active} onChange={(e) => choose(e.target.value)} className="max-w-[13rem] rounded-md bg-transparent py-0.5 pr-1 text-sm focus:outline-none">
            <option value="">Off</option>
            {group(own)}
            {others.length > 0 && group(others)}
          </select>
        </label>
        <button
          type="button"
          aria-pressed={picking}
          disabled={!ready}
          onClick={() => setPicking((x) => !x)}
          title={ready ? undefined : 'The map is not showing, so a spot cannot be tapped. Use “Around me”, or check from a record.'}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-sm font-medium disabled:opacity-50 ${picking ? 'border-brand-600 bg-brand-tint text-brand-700' : 'border-line bg-surface text-ink-900 hover:bg-canvas'}`}
        >
          <MapPinned className="size-4" aria-hidden /> {picking ? 'Tap the map…' : 'Check an area'}
        </button>
        <button type="button" onClick={aroundMe} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-2.5 py-1 text-sm font-medium hover:bg-canvas">
          {locating === '' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <LocateFixed className="size-4" aria-hidden />} Around me
        </button>
        {picking && (
          <button type="button" onClick={() => setPicking(false)} className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-900">
            <X className="size-3.5" aria-hidden /> Cancel
          </button>
        )}
      </div>
      {active && info?.key === active && (
        <p role="status" className="text-xs text-ink-700">
          {info.error ? (
            <span className="text-status-overdue">{info.error}</span>
          ) : shown ? (
            shown.points.length === 0 ? (
              `Nothing to show: none of the ${shown.placed} on the map has ${shown.measure.label.toLowerCase()}.`
            ) : (
              <>
                <span className="mr-1.5 inline-block h-2 w-16 rounded-full bg-gradient-to-r from-transparent via-blue-400 to-blue-800 align-middle ring-1 ring-line" aria-hidden />
                Darker is more. {shown.measure.label}: {amount(shown.total, !!lenses.lenses.find((l) => l.object === shown.object)?.heat.find((m) => m.id === shown.measure.id)?.money)} across {shown.points.length} place{shown.points.length === 1 ? '' : 's'}
                {shown.placed < shown.records && ` (${shown.records - shown.placed} have no location)`}{shown.capped && ', the first 5,000 shown'}{shown.sample && '. Includes sample data'}
                {!ready && '. The map is not showing right now, so the heatmap cannot be drawn.'}
              </>
            )
          ) : null}
        </p>
      )}
      {locating && <p role="alert" className="text-xs text-status-overdue">{locating}</p>}
      <AreaSheet at={at} lenses={lenses} onClose={() => setAt(null)} onResult={draw} />
    </div>
  )
}
