import type { MapplsMap } from '@mapplsworld/maps-gl'
import { Box, Compass, Map as MapIcon, Satellite } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'

type Base = 'map' | 'satellite'

const PITCH_3D = 60
const BEARING_3D = -20
/** 3D buildings are drawn from about this zoom; below it a tilted map shows only flat streets. */
const ZOOM_3D = 16

/**
 * Map / Satellite base switch and a 3D view (tilted camera + Mappls World 3D buildings).
 * Satellite is an optional Mappls style: where it has no imagery yet the SDK keeps the map as it was and says so.
 */
export function MapViewControls({ map, className = '', children }: { map: MapplsMap | null; className?: string; children?: ReactNode }) {
  const [is3d, setIs3d] = useState(false)
  const [base, setBase] = useState<Base>('map')
  const [notice, setNotice] = useState<string | null>(null)

  // Track the camera so dragging the map flat (or tilting it by gesture) keeps the button honest.
  useEffect(() => {
    if (!map) return
    return map.on('moveend', () => setIs3d(map.getCamera().pitch > 10))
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
    const next = !is3d
    setIs3d(next)
    map.setLayerVisible('buildings3d', next)
    const cam = map.getCamera()
    if (next) {
      map.easeTo({ pitch: PITCH_3D, bearing: BEARING_3D, zoom: Math.max(cam.zoom, ZOOM_3D), duration: 800 })
      if (map.getLayerStatus('buildings3d') === 'unavailable') setNotice('3D buildings are not available for this area; the view is tilted only.')
    } else {
      map.easeTo({ pitch: 0, bearing: 0, duration: 600 })
    }
  }

  const resetNorth = () => map?.easeTo({ bearing: 0, duration: 400 })

  const chooseBase = (b: Base) => {
    if (!map || b === base) return
    setBase(b)
    setNotice(null)
    map.setStyle(b === 'satellite' ? 'satellite' : 'auto')
  }

  const btn = 'flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-50'
  return (
    <div className={`flex flex-col items-end gap-1.5 ${className}`}>
      <div className="flex gap-1.5">
        <div className="flex rounded-xl border border-line bg-surface p-1 shadow-card" role="group" aria-label="Map type">
          <button type="button" disabled={!map} onClick={() => chooseBase('map')} aria-pressed={base === 'map'} className={`${btn} ${base === 'map' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            <MapIcon className="size-3.5" aria-hidden /> Map
          </button>
          <button type="button" disabled={!map} onClick={() => chooseBase('satellite')} aria-pressed={base === 'satellite'} className={`${btn} ${base === 'satellite' ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            <Satellite className="size-3.5" aria-hidden /> Satellite
          </button>
        </div>
        <div className="flex rounded-xl border border-line bg-surface p-1 shadow-card">
          <button type="button" disabled={!map} onClick={toggle3d} aria-pressed={is3d} className={`${btn} ${is3d ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
            <Box className="size-3.5" aria-hidden /> 3D
          </button>
          {is3d && (
            <button type="button" onClick={resetNorth} aria-label="Face north" title="Face north" className={`${btn} text-ink-700 hover:bg-canvas`}>
              <Compass className="size-3.5" aria-hidden />
            </button>
          )}
        </div>
      </div>
      {children}
      {notice && (
        <p role="status" className="max-w-64 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-700 shadow-card">
          {notice}
        </p>
      )}
    </div>
  )
}
