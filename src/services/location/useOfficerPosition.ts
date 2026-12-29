import { useMemo } from 'react'
import { DEMO_BRANCH } from '../../../shared/demoData'
import type { LatLng, Officer } from '../../types'
import { isInBengaluru } from '../../utils/geo'
import { useGeolocation, type GeoState } from './useGeolocation'

export type OfficerPosition = { location: LatLng; simulated: boolean; geo: GeoState }

/**
 * Where distances and routes start from: the device's own fix (inside the demo city, unless `anywhere`), otherwise
 * the officer's simulated last reported position, or the demo branch when there is no demo officer (an organisation
 * outside microfinance). The fallback is always labelled as simulated in the UI.
 */
export function useOfficerPosition(officer: Officer | undefined, anywhere = false): OfficerPosition {
  const geo = useGeolocation()
  const real = geo.state === 'ok' && (anywhere || isInBengaluru(geo.location)) ? geo.location : null
  // Round the live fix so small GPS jitter does not re-trigger routing requests.
  const lat = real ? +real.lat.toFixed(4) : null
  const lng = real ? +real.lng.toFixed(4) : null
  const fallback = officer?.lastReportedLocation ?? DEMO_BRANCH.location
  return useMemo(
    () => (lat !== null && lng !== null ? { location: { lat, lng }, simulated: false, geo } : { location: fallback, simulated: true, geo }),
    [lat, lng, fallback, geo],
  )
}
