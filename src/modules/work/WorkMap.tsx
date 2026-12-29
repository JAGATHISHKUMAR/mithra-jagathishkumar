import { MapPinOff, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { MapViewControls } from '../../components/map/MapViewControls'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { MapInsight } from '../location/MapInsight'
import { WorkRow } from './WorkParts'
import { bucketOf, type Bucket, type WorkItem } from './workApi'

const BENGALURU = { lat: 12.9716, lng: 77.5946 }

const BUCKET_STYLE: Record<Bucket, { label: string; colour: string }> = {
  overdue: { label: 'Overdue', colour: '#dc2626' },
  today: { label: 'Due today', colour: '#d97706' },
  upcoming: { label: 'Coming up', colour: '#2563eb' },
  undated: { label: 'No date', colour: '#64748b' },
  done: { label: 'Done', colour: '#16a34a' },
}

const key = (w: WorkItem) => `${w.object}:${w.id}`

/** Work on the Mappls World map, coloured by when it is due. Clicking a marker shows the work below the map's corner. */
export function WorkMap({ items, today, showAssignee = false, height = 'h-[520px]', focus = null }: { items: WorkItem[]; today: string; showAssignee?: boolean; height?: string; /** object:id of the work to show selected at first. */ focus?: string | null }) {
  const placed = useMemo(() => items.filter((w) => w.location), [items])
  const first = placed[0]?.location
  const { containerRef, map, status } = useMapplsMap({ center: first ? { lat: first.lat, lng: first.lng } : BENGALURU, zoom: 11 })
  const [selected, setSelected] = useState<string | null>(focus)
  const sel = placed.find((w) => key(w) === selected) ?? null
  const used = new Set(placed.map((w) => bucketOf(w, today)))

  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('work:')) setSelected(id.slice(5))
    })
  }, [map])

  useEffect(() => {
    if (!map) return
    map.clearMarkers('work:')
    for (const w of placed)
      map.addMarker({ id: `work:${key(w)}`, location: { lat: w.location!.lat, lng: w.location!.lng }, kind: 'dot', colour: BUCKET_STYLE[bucketOf(w, today)].colour, title: w.title, selected: sel ? key(sel) === key(w) : false })
  }, [map, placed, today, sel])

  // Frame all the work once per set of items.
  const frameKey = placed.map(key).join(',')
  useEffect(() => {
    if (!map) return
    const pts = placed.map((w) => ({ lat: w.location!.lat, lng: w.location!.lng }))
    if (pts.length > 1) map.fitBounds(pts, { padding: 56, maxZoom: 15 })
    else if (pts.length === 1) map.flyTo({ center: pts[0], zoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, frameKey])

  const kinds = [...new Set(items.map((w) => w.object))]
  return (
    <div>
    <MapInsight map={map} ready={status.state === 'ready'} objects={kinds} storageKey="work" />
    <div className={`relative ${height} overflow-hidden rounded-2xl border border-line`}>
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label="Map of work" />
      </div>
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
      {status.state === 'ready' && placed.length === 0 && (
        <p role="status" className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-700 shadow-card">
          <MapPinOff className="size-4" aria-hidden /> No work with a location to show.
        </p>
      )}
      {placed.length < items.length && placed.length > 0 && (
        <p className="absolute bottom-8 left-3 z-10 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs text-ink-700 shadow-card">
          {items.length - placed.length} of {items.length} have no location and are not on the map.
        </p>
      )}
      {used.size > 0 && (
        <ul aria-label="Colours: when the work is due" className="absolute bottom-8 right-3 z-10 space-y-1 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-xs shadow-card">
          {(Object.keys(BUCKET_STYLE) as Bucket[]).filter((b) => used.has(b)).map((b) => (
            <li key={b} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: BUCKET_STYLE[b].colour }} aria-hidden /> {BUCKET_STYLE[b].label}
            </li>
          ))}
        </ul>
      )}
      {sel && (
        <div className="absolute left-3 top-3 z-10 w-80 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-xl border border-line bg-surface shadow-card">
          <button onClick={() => setSelected(null)} aria-label="Close details" className="absolute right-1.5 top-1.5 z-10 rounded-lg bg-surface p-1 text-ink-500 hover:bg-canvas">
            <X className="size-4" aria-hidden />
          </button>
          <ul>
            <WorkRow item={sel} today={today} showAssignee={showAssignee} />
          </ul>
        </div>
      )}
    </div>
    </div>
  )
}
