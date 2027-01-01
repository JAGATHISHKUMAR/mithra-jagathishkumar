import { Box, Compass, Loader2, Map as MapIcon, Satellite } from 'lucide-react'
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { WorldMap, WorldRefusal, WorldState } from '../../services/mappls/worldMap'

type Base = 'map' | 'satellite'

const PITCH_3D = 60
const BEARING_3D = -20
/** 3D buildings are drawn from about this zoom; below it a tilted map shows only flat streets. */
const ZOOM_3D = 16

const OFF: WorldState = { state: 'off' }
const worldOff = () => OFF
const noSubscribe = () => () => {}

const REFUSED: Record<Exclude<WorldRefusal, 'closed'>, string> = {
  quota: 'The Mappls World quota is used up, so the 3D World cannot load; showing the tilted map.',
  unavailable: 'The Mappls World 3D World could not be reached; showing the tilted map.',
  unsupported: 'This device cannot draw the 3D World; showing the tilted map.',
}

/**
 * Map / Satellite base switch and the Mappls World 3D World (terrain, imagery, buildings, trees, landmarks).
 * Where the 3D World cannot open, 3D tilts the map and raises its buildings instead, and says why.
 * Satellite is an optional Mappls style: where it has no imagery yet the SDK keeps the map as it was and says so.
 */
export function MapViewControls({ map, className = '', children }: { map: WorldMap | null; className?: string; children?: ReactNode }) {
  const [tilted, setTilted] = useState(false)
  const world = useSyncExternalStore(map?.onWorldChange ?? noSubscribe, map?.getWorldState ?? worldOff)
  const inWorld = world.state !== 'off'
  const is3d = tilted || inWorld
  const loading = inWorld && world.state !== 'on'
  const [base, setBase] = useState<Base>('map')
  const [notice, setNotice] = useState<string | null>(null)

  // Track the camera so dragging the map flat (or tilting it by gesture) keeps the button honest.
  useEffect(() => {
    if (!map) return
    return map.on('moveend', () => setTilted(map.getCamera().pitch > 10))
  }, [map])

  useEffect(() => {
    if (!map) return
    return map.on('error', (e) => {
      if (e.code !== 'style_unavailable') return
      setBase('map')
      setNotice('Satellite imagery is not available on Mappls World for this area yet; showing the street map.')
    })
  }, [map])

  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice])

  const toggle3d = () => {
    if (!map) return
    if (inWorld) return map.closeWorld()
    if (tilted) {
      setTilted(false)
      map.setLayerVisible('buildings3d', false)
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 })
      return
    }
    setNotice(null)
    void map.openWorld().then((why) => {
      if (!why || why === 'closed') return
      setNotice(REFUSED[why])
      setTilted(true)
      map.setLayerVisible('buildings3d', true)
      map.easeTo({ pitch: PITCH_3D, bearing: BEARING_3D, zoom: Math.max(map.getCamera().zoom, ZOOM_3D), duration: 800 })
    })
  }

  const resetNorth = () => map?.easeTo({ bearing: 0, duration: 400 })

  const chooseBase = (b: Base) => {
    if (!map || b === base) return
    setBase(b)
    setNotice(null)
    map.setStyle(b === 'satellite' ? 'satellite' : 'auto')
  }

  const message =
    notice ??
    (loading
      ? world.state === 'building'
        ? 'Adding the buildings… The first time on a device takes longer.'
        : 'Loading the 3D World…'
      : world.detail === 'none'
        ? 'Mappls World has no 3D buildings here yet: terrain and imagery only.'
        : null)

  const btn = 'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-50'
  return (
    <div className={`flex flex-col items-end gap-1.5 ${className}`}>
      <div className="flex gap-1.5">
        {/* The 3D World always stands on satellite imagery, so there is no base map to choose in it. */}
        {!inWorld && <div className="flex rounded-xl border border-line bg-surface p-1 shadow-card" role="group" aria-label="Map type">
          <button type="button" disabled={!map} onClick={() => chooseBase('map')} aria-pressed={base === 'map'} className={`${btn} ${base === 'map' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            <MapIcon className="size-3.5" aria-hidden /> Map
          </button>
          <button type="button" disabled={!map} onClick={() => chooseBase('satellite')} aria-pressed={base === 'satellite'} className={`${btn} ${base === 'satellite' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            <Satellite className="size-3.5" aria-hidden /> Satellite
          </button>
        </div>}
        <div className="flex rounded-xl border border-line bg-surface p-1 shadow-card">
          <button type="button" disabled={!map} onClick={toggle3d} aria-pressed={is3d} className={`${btn} ${is3d ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            {loading ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Box className="size-3.5" aria-hidden />} 3D
          </button>
          {is3d && (
            <button type="button" onClick={resetNorth} aria-label="Face north" title="Face north" className={`${btn} text-ink-700 hover:bg-canvas`}>
              <Compass className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {children}
      {message && (
        <p role="status" className="max-w-64 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-700 shadow-card">
          {message}
        </p>
      )}
    </div>
  )
}
