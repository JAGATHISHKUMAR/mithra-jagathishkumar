import { ChevronRight, MapPinOff, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { MapViewControls } from '../../components/map/MapViewControls'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { MapInsight } from '../location/MapInsight'
import { CLIENT_PIN, pinOf, type Client } from './clientsApi'

const BENGALURU = { lat: 12.9716, lng: 77.5946 }

/** Customers on the Mappls World map, coloured by their work. Clicking one shows it in the corner, with a link to open it. */
export function ClientMap({ object, clients, height = 'h-[calc(100dvh-20rem)] min-h-[420px]', single = false }: { object: string; clients: Client[]; height?: string; /** One customer's own page: no legend or panel. */ single?: boolean }) {
  const placed = useMemo(() => clients.filter((c) => c.location), [clients])
  const first = placed[0]?.location
  const { containerRef, map, status } = useMapplsMap({ center: first ?? BENGALURU, zoom: single ? 15 : 11 })
  const [selected, setSelected] = useState<string | null>(null)
  const sel = placed.find((c) => c.id === selected) ?? null
  const used = new Set(placed.map(pinOf))

  useEffect(() => {
    if (!map || single) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('client:')) setSelected(id.slice(7))
    })
  }, [map, single])

  useEffect(() => {
    if (!map) return
    map.clearMarkers('client:')
    for (const c of placed) map.addMarker({ id: `client:${c.id}`, location: c.location!, kind: single ? 'pin' : 'dot', colour: CLIENT_PIN[pinOf(c)].colour, title: c.name, selected: sel?.id === c.id })
  }, [map, placed, sel, single])

  const frameKey = placed.map((c) => c.id).join(',')
  useEffect(() => {
    if (!map) return
    const pts = placed.map((c) => c.location!)
    if (pts.length > 1) map.fitBounds(pts, { padding: 56, maxZoom: 15 })
    else if (pts.length === 1) map.flyTo({ center: pts[0], zoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, frameKey])

  return (
    <div>
    {!single && <MapInsight map={map} ready={status.state === 'ready'} objects={[object]} storageKey={`clients:${object}`} />}
    <div className={`relative ${height} overflow-hidden rounded-2xl border border-line`}>
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label={single ? 'Map of this customer' : 'Map of customers'} />
      </div>
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && !single && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
      {status.state === 'ready' && placed.length === 0 && (
        <p role="status" className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-700 shadow-card">
          <MapPinOff className="size-4" aria-hidden /> {single ? 'No location saved yet.' : 'None of these has a location saved.'}
        </p>
      )}
      {!single && placed.length < clients.length && placed.length > 0 && (
        <p className="absolute bottom-8 left-3 z-10 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs text-ink-700 shadow-card">
          {clients.length - placed.length} of {clients.length} have no location and are not on the map.
        </p>
      )}
      {!single && used.size > 0 && (
        <ul aria-label="Colours" className="absolute bottom-8 right-3 z-10 space-y-1 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-xs shadow-card">
          {(Object.keys(CLIENT_PIN) as (keyof typeof CLIENT_PIN)[]).filter((k) => used.has(k)).map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: CLIENT_PIN[k].colour }} aria-hidden /> {CLIENT_PIN[k].label}
            </li>
          ))}
        </ul>
      )}
      {sel && (
        <div className="absolute left-3 top-3 z-10 w-80 max-w-[calc(100%-1.5rem)] rounded-xl border border-line bg-surface shadow-card">
          <button onClick={() => setSelected(null)} aria-label="Close details" className="absolute right-1.5 top-1.5 rounded-lg p-1 text-ink-500 hover:bg-canvas">
            <X className="size-4" aria-hidden />
          </button>
          <Link to={`/clients/${object}/${sel.id}`} className="flex items-center gap-3 rounded-xl px-4 py-3 pr-9 hover:bg-canvas">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{sel.name}</p>
              <p className="truncate text-xs text-ink-500">{[sel.place?.name, sel.owner?.name].filter(Boolean).join(' · ') || sel.address || '—'}</p>
              <p className="mt-0.5 text-xs text-ink-700">
                {sel.work.open} open{sel.work.overdue > 0 && <span className="font-medium text-red-700"> · {sel.work.overdue} overdue</span>}
              </p>
            </div>
            <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
          </Link>
        </div>
      )}
    </div>
    </div>
  )
}
