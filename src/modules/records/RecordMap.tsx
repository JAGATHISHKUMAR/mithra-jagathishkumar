import { MapPinOff, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import type { FieldDef, ObjectDef } from '../../../shared/metadata.ts'
import type { GeoValue } from '../../../shared/records.ts'
import { MapViewControls } from '../../components/map/MapViewControls'
import type { StoredRecord } from '../../services/platform/api'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { MapInsight } from '../location/MapInsight'
import { FieldValue } from './format'

const BENGALURU = { lat: 12.9716, lng: 77.5946 }

/** Colour per picklist value, so a map can be read by status (falls back to the object's colour). */
function markerColour(r: StoredRecord, colourBy: FieldDef | undefined, fallback: string): string {
  if (!colourBy) return fallback
  return colourBy.picklist_values?.find((p) => p.value === r.data[colourBy.api_name])?.color ?? '#64748b'
}

/**
 * Records on the Mappls World map, by the object's location field. Clicking a marker shows a summary card.
 */
export function RecordMap({
  object,
  records,
  geoField,
  summaryFields,
  names,
  height = 'h-[480px]',
  single = false,
}: {
  object: ObjectDef
  records: StoredRecord[]
  geoField: FieldDef
  summaryFields: FieldDef[]
  names: Record<string, string>
  height?: string
  /** One record (detail page): no selection card, fixed zoom. */
  single?: boolean
}) {
  const placed = useMemo(() => records.filter((r) => r.data[geoField.api_name]), [records, geoField])
  const first = placed[0]?.data[geoField.api_name] as GeoValue | undefined
  const { containerRef, map, status } = useMapplsMap({ center: first ? { lat: first.lat, lng: first.lng } : BENGALURU, zoom: single ? 15 : 11 })
  const [selected, setSelected] = useState<string | null>(null)
  const colourBy = summaryFields.find((f) => f.datatype === 'picklist' && f.picklist_values?.some((p) => p.color))
  const colour = object.color ?? '#2f3fe0'

  useEffect(() => {
    if (!map || single) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('rec:')) setSelected(id.slice(4))
    })
  }, [map, single])

  const sel = placed.find((r) => r.id === selected) ?? null

  useEffect(() => {
    if (!map) return
    map.clearMarkers('rec:')
    for (const r of placed) {
      const g = r.data[geoField.api_name] as GeoValue
      const name = String(r.data[object.name_field] ?? r.id)
      map.addMarker({ id: `rec:${r.id}`, location: { lat: g.lat, lng: g.lng }, kind: single ? 'pin' : 'dot', colour: markerColour(r, colourBy, colour), title: name, label: single ? name : undefined, selected: sel?.id === r.id })
    }
  }, [map, placed, geoField, object.name_field, colourBy, colour, single, sel])

  // Frame all points once per set of records.
  const frameKey = placed.map((r) => r.id).join(',')
  useEffect(() => {
    if (!map || single) return
    const pts = placed.map((r) => r.data[geoField.api_name] as GeoValue).map((g) => ({ lat: g.lat, lng: g.lng }))
    if (pts.length > 1) map.fitBounds(pts, { padding: 56, maxZoom: 15 })
    else if (pts.length === 1) map.flyTo({ center: pts[0], zoom: 15 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, frameKey, single])

  return (
    <div>
    {!single && <MapInsight map={map} ready={status.state === 'ready'} objects={[object.api_name]} storageKey={`o:${object.api_name}`} />}
    <div className={`relative ${height} overflow-hidden rounded-xl border border-line`}>
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label={`Map of ${object.plural_label.toLowerCase()}`} />
      </div>
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && !single && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
      {status.state === 'ready' && placed.length === 0 && (
        <p role="status" className="absolute left-1/2 top-1/2 z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-700 shadow-card">
          <MapPinOff className="size-4" aria-hidden /> None of these {object.plural_label.toLowerCase()} has a location yet.
        </p>
      )}
      {!single && placed.length < records.length && placed.length > 0 && (
        <p className="absolute bottom-8 left-3 z-10 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-xs text-ink-700 shadow-card">
          {records.length - placed.length} of {records.length} have no location and are not on the map.
        </p>
      )}
      {colourBy && !single && (
        <ul aria-label={`Colours: ${colourBy.label}`} className="absolute bottom-8 right-3 z-10 hidden space-y-1 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-xs shadow-card sm:block">
          {colourBy.picklist_values!.map((p) => (
            <li key={p.value} className="flex items-center gap-1.5">
              <span className="size-2.5 rounded-full" style={{ backgroundColor: p.color ?? '#64748b' }} aria-hidden /> {p.label}
            </li>
          ))}
        </ul>
      )}
      {sel && (
        <div className="absolute left-3 top-3 z-10 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-line bg-surface p-4 shadow-card">
          <button onClick={() => setSelected(null)} aria-label="Close details" className="absolute right-2 top-2 rounded-lg p-1 text-ink-500 hover:bg-canvas">
            <X className="size-4" aria-hidden />
          </button>
          <p className="pr-6 font-semibold">{String(sel.data[object.name_field] ?? sel.id)}</p>
          <p className="text-xs text-ink-500">{sel.id}</p>
          <dl className="mt-2 space-y-1 text-sm">
            {summaryFields.filter((f) => f.api_name !== object.name_field && f.datatype !== 'geo_point').slice(0, 4).map((f) => (
              <div key={f.api_name} className="flex justify-between gap-3">
                <dt className="text-ink-500">{f.label}</dt>
                <dd className="text-right"><FieldValue field={f} value={sel.data[f.api_name]} names={names} /></dd>
              </div>
            ))}
          </dl>
          <Link to={`/o/${object.api_name}/${sel.id}`} className="mt-2 inline-block text-sm font-medium text-brand-700 hover:underline">Open record</Link>
        </div>
      )}
    </div>
    </div>
  )
}
