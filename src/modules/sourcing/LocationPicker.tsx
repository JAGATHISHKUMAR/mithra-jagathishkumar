import { Crosshair, Hand, Loader2, LocateFixed } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { MapSearch } from '../../components/map/MapSearch'
import { ApiErrorNotice } from '../../components/ui/ApiErrorNotice'
import { CURRENT_OFFICER_ID } from '../../data/demo'
import { getOfficer } from '../../data/selectors'
import { useAsync } from '../../hooks/useAsync'
import { useOfficerPosition } from '../../services/location/useOfficerPosition'
import { MARKER_COLOURS } from '../../services/mappls/config'
import { describePlace, reverseGeocode } from '../../services/mappls/geocoding'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import type { LatLng, LocationMethod } from '../../types'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'

export type PickedLocation = { location: LatLng; method: LocationMethod }
export type AddressFromMap = { address: string; locality: string; digipin?: string }

const PIN = 'lead-pin'

/**
 * Where the prospect lives: tap the map, drag the pin, search a place (Mappls Autosuggest), or use the officer's
 * position. Each pick is reverse geocoded (Mappls Reverse Geocoding) to suggest an address and its DIGIPIN.
 */
type Wording = { ariaLabel?: string; tapHint?: string; pinTitle?: string }

export function LocationPicker({
  value,
  onChange,
  onAddress,
  ariaLabel = "Pick the prospect's location",
  tapHint = 'Tap the map where the prospect lives',
  pinTitle = 'Prospect’s home (drag to adjust)',
}: { value: PickedLocation | null; onChange: (v: PickedLocation) => void; onAddress: (a: AddressFromMap) => void } & Wording) {
  // The demo microfinance officer, if this organisation has one; any organisation uses the device's fix wherever it is.
  const officer = getOfficer(CURRENT_OFFICER_ID)
  const pos = useOfficerPosition(officer, true)
  const { containerRef, map, status } = useMapplsMap({ center: value?.location ?? pos.location, zoom: 15 })
  // A new pick asks for its address once; a re-render of the same pick does not overwrite the officer's edits.
  // A location that was already saved when the form opened is not a new pick: its typed address stays as it is.
  const filledFor = useRef<string | null>(value ? `${value.location.lat.toFixed(5)},${value.location.lng.toFixed(5)}` : null)

  // Tap or drag to place the pin.
  useEffect(() => {
    if (!map) return
    const offClick = map.on('click', ({ location }) => {
      onChange({ location, method: 'map' })
    })
    const offDrag = map.on('marker-dragend', ({ id, location }) => {
      if (id !== PIN) return
      onChange({ location, method: 'map' })
    })
    return () => {
      offClick()
      offDrag()
    }
  }, [map, onChange])

  // The draggable pin at the chosen location.
  useEffect(() => {
    if (!map) return
    map.removeMarker(PIN)
    if (value) {
      map.addMarker({ id: PIN, location: value.location, kind: 'destination', draggable: true, colour: MARKER_COLOURS.branch, title: pinTitle })
      map.easeTo({ center: value.location, duration: 400 })
    }
  }, [map, value, pinTitle])

  const key = value ? `${value.location.lat.toFixed(5)},${value.location.lng.toFixed(5)}` : null
  const rev = useAsync(key ? `lead-rev:${key}` : null, () => reverseGeocode(value!.location))

  // Suggest the address once per new pick; the officer can still edit it.
  useEffect(() => {
    if (!key || rev.status !== 'ok' || filledFor.current === key) return
    filledFor.current = key
    const r = rev.data
    onAddress({ address: r.place.address.formatted || describePlace(r), locality: r.locality ?? r.place.address.locality ?? describePlace(r), digipin: r.place.digipin })
  }, [key, rev, onAddress])

  const useMine = () => {
    onChange({ location: pos.location, method: pos.simulated ? 'demo' : 'device' })
  }

  return (
    <div className="space-y-2">
      <div className="relative h-72 overflow-hidden rounded-xl border border-line sm:h-80">
        <div className="absolute inset-0">
          <div ref={containerRef} className="h-full w-full" aria-label={ariaLabel} />
        </div>
        <MapStatusOverlay status={status} />
        {status.state === 'ready' && (
          <MapSearch
            map={map}
            near={pos.location}
            placeholder="Search a landmark or street"
            onPick={(p) => {
              if (!p) return
              onChange({ location: p.location, method: 'search' })
                    }}
            className="absolute left-2 right-2 top-2 z-20 sm:right-auto sm:w-72"
          />
        )}
        {status.state === 'ready' && !value && (
          <p className="pointer-events-none absolute inset-x-0 bottom-3 z-10 mx-auto flex w-fit items-center gap-1.5 rounded-lg bg-ink-950/85 px-3 py-1.5 text-xs text-white">
            <Hand className="size-3.5" aria-hidden /> {tapHint}
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <button type="button" onClick={useMine} className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 py-1.5 font-medium text-ink-700 hover:bg-canvas">
          {pos.simulated ? <Crosshair className="size-3.5 text-status-pending" aria-hidden /> : <LocateFixed className="size-3.5 text-brand-600" aria-hidden />}
          {pos.simulated ? 'Use my position (simulated demo position)' : 'Use my current position'}
        </button>
        {value && (
          <span className="text-ink-500">
            {value.location.lat.toFixed(5)}, {value.location.lng.toFixed(5)}
            {rev.status === 'loading' && <Loader2 className="ml-1 inline size-3 animate-spin" aria-label="Finding address" />}
            {rev.status === 'ok' && rev.data.place.digipin && <> · DIGIPIN <span className="font-medium text-ink-700">{rev.data.place.digipin}</span></>}
            {' · '}
            {value.method === 'device' ? 'device location' : value.method === 'demo' ? 'simulated demo position, not live GPS' : value.method === 'search' ? 'from search' : 'placed on map'}
          </span>
        )}
      </div>
      {rev.status === 'error' && <ApiErrorNotice compact error={rev.error} onRetry={rev.retry} />}
    </div>
  )
}
