import { ArrowLeft, Loader2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Card } from '../../components/ui/Card'
import { MapViewControls } from '../../components/map/MapViewControls'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import { papi } from '../../services/platform/api'
import { useRoleLabels } from '../../services/platform/roleLabels'
import { useAuth } from '../../services/auth/authContext'
import type { DayDetail } from '../../services/people/peopleApi'
import { istTime, VEHICLE_LABEL } from '../../../shared/people'
import { shortDate } from './format'

const BENGALURU = { lat: 12.9716, lng: 77.5946 }

/** One work day: when, how far, and the route on the Mappls World map (the road it was matched to, and the GPS trail). */
export function DayPage() {
  const { id = '' } = useParams()
  const auth = useAuth()
  const roles = useRoleLabels()
  const [data, setData] = useState<DayDetail | null>(null)
  const [error, setError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<DayDetail>(`/people/days/${encodeURIComponent(id)}`, { signal: ctrl.signal }).then(setData, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [id])

  const mine = data?.person?.id === auth.user?.id
  const d = data?.day
  return (
    <Page wide>
      <Link to={mine ? '/my-month' : '/team/attendance'} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> {mine ? 'My month' : 'Attendance'}</Link>
      {error ? <PlatformErrorNotice error={error} /> : !data || !d ? <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading the day…</p> : (
        <>
          <PageTitle
            title={`${mine ? 'Your day' : data.person?.name ?? 'Work day'} · ${shortDate(d.date)}`}
            subtitle={`${istTime(d.started_at)}–${d.ended_at ? istTime(d.ended_at) : 'on duty now'} · ${d.hours}${data.person && !mine ? ` · ${roles[data.person.role]}` : ''}`}
          />
          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
            <DayMap data={data} />
            <Card className="p-4">
              <dl className="space-y-3 text-sm">
                <div><dt className="text-ink-500">Distance used for travel</dt><dd className="text-lg font-semibold">{d.km} km <span className="text-sm font-normal text-ink-500">{d.km_basis === 'road' ? 'along the road' : 'by GPS'}</span></dd></div>
                <div><dt className="text-ink-500">GPS distance</dt><dd>{d.gps_km} km</dd></div>
                <div>
                  <dt className="text-ink-500">Road distance (Mappls World)</dt>
                  <dd>{d.road_status === 'done' ? `${d.road_km} km` : d.road_status === 'pending' ? 'Being worked out…' : d.road_status === 'open' ? 'Worked out when the day ends' : d.road_status === 'too_few' ? 'Too few positions to match to the road' : 'Could not be worked out'}</dd>
                </div>
                <div><dt className="text-ink-500">Positions recorded</dt><dd>{d.points} · {d.source === 'sample' ? 'sample data, not recorded from a real device' : `from the ${d.source === 'phone' ? 'phone app' : 'browser'}`}</dd></div>
                {d.vehicle && <div><dt className="text-ink-500">Travelled by</dt><dd>{VEHICLE_LABEL[d.vehicle]}</dd></div>}
                {d.ended_how === 'auto' && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">This day was not ended; it closed at the last position.</p>}
                {!d.started_with_location && <p className="rounded-lg bg-amber-50 px-3 py-2 text-amber-900">Started without a location.</p>}
              </dl>
            </Card>
          </div>
        </>
      )}
    </Page>
  )
}

function DayMap({ data }: { data: DayDetail }) {
  const first = data.trail[0] ?? data.start ?? BENGALURU
  const { containerRef, map, status } = useMapplsMap({ center: first, zoom: 13 })
  useEffect(() => {
    if (!map) return
    map.clearShapes('day:')
    map.clearMarkers('day:')
    if (data.trail.length > 1) map.drawLine('day:gps', data.trail.map((p) => ({ lat: p.lat, lng: p.lng })), { colour: '#64748b', width: 3, dashed: data.road.length > 0, opacity: 0.8 })
    data.road.forEach((g, k) => map.drawLine(`day:road:${k}`, g, { colour: '#2F3FE0', width: 5, above: true }))
    if (data.start) map.addMarker({ id: 'day:start', location: data.start, kind: 'pin', colour: '#16a34a', title: 'Start of the day', label: 'Start' })
    const end = data.end ?? (data.day.on_duty ? data.day.last : null)
    if (end) map.addMarker({ id: 'day:end', location: { lat: end.lat, lng: end.lng }, kind: data.day.on_duty ? 'you' : 'destination', title: data.day.on_duty ? 'Last position' : 'End of the day', label: data.day.on_duty ? 'Now' : 'End' })
    const pts = [...data.trail, ...(data.start ? [data.start] : []), ...(end ? [end] : [])]
    if (pts.length > 1) map.fitBounds(pts.map((p) => ({ lat: p.lat, lng: p.lng })), { padding: 56, maxZoom: 16 })
  }, [map, data])
  return (
    <div className="relative h-[min(60dvh,560px)] min-h-[360px] overflow-hidden rounded-2xl border border-line">
      <div ref={containerRef} className="h-full w-full" aria-label="Map of the day’s route" />
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
      <ul aria-label="Lines on the map" className="absolute bottom-8 left-3 z-10 space-y-1 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-xs shadow-card">
        {data.road.length > 0 && <li className="flex items-center gap-1.5"><span className="h-1 w-5 rounded bg-[#2F3FE0]" aria-hidden /> Road travelled (matched by Mappls World)</li>}
        <li className="flex items-center gap-1.5"><span className="h-0.5 w-5 rounded bg-ink-500" aria-hidden /> GPS positions recorded</li>
      </ul>
    </div>
  )
}
