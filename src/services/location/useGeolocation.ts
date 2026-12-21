import { useEffect, useState } from 'react'
import type { LatLng } from '../../types'

export type GeoState =
  | { state: 'idle' | 'locating' }
  | { state: 'ok'; location: LatLng; accuracyM: number; at: number }
  | { state: 'unavailable'; reason: string }

/** One-shot-then-watch browser geolocation. Never fabricates a position. */
export function useGeolocation(enabled = true): GeoState {
  const supported = 'geolocation' in navigator
  const [geo, setGeo] = useState<GeoState>(() =>
    !supported ? { state: 'unavailable', reason: 'Geolocation is not supported by this browser.' } : enabled ? { state: 'locating' } : { state: 'idle' },
  )

  useEffect(() => {
    if (!enabled || !supported) return
    const id = navigator.geolocation.watchPosition(
      (p) => setGeo({ state: 'ok', location: { lat: p.coords.latitude, lng: p.coords.longitude }, accuracyM: p.coords.accuracy, at: p.timestamp }),
      (err) => setGeo({ state: 'unavailable', reason: err.code === err.PERMISSION_DENIED ? 'Location permission denied.' : err.message || 'Location unavailable.' }),
      { enableHighAccuracy: true, maximumAge: 30_000, timeout: 15_000 },
    )
    return () => navigator.geolocation.clearWatch(id)
  }, [enabled, supported])

  return geo
}
