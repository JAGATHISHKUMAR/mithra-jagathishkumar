import { useMemo } from 'react'
import type { LatLng, Officer } from '../../types'
import { isInBengaluru } from '../../utils/geo'
import { useGeolocation, type GeoState } from './useGeolocation'

export type OfficerPosition = { location: LatLng; simulated: boolean; geo: GeoState }

/**
 * Where distances and routes start from: the device's own fix when it is inside the demo city,
 * otherwise the officer's simulated last reported position (always labelled as simulated in the UI).
 */
export function useOfficerPosition(officer: Officer): OfficerPosition {
  const geo = useGeolocation()
  const real = geo.state === 'ok' && isInBengaluru(geo.location) ? geo.location : null
  // Round the live fix so small GPS jitter does not re-trigger routing requests.
  const lat = real ? +real.lat.toFixed(4) : null
  const lng = real ? +real.lng.toFixed(4) : null
  return useMemo(
    () => (lat !== null && lng !== null ? { location: { lat, lng }, simulated: false, geo } : { location: officer.lastReportedLocation, simulated: true, geo }),
    [lat, lng, officer, geo],
  )
}
