import { Crosshair, Loader2, LocateFixed, Navigation, Timer, UserPlus, View } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { branches, customers, CURRENT_OFFICER_ID, groups } from '../../../data/demo'
import { customerVisitStatus, getOfficer } from '../../../data/selectors'
import { ImmersiveRoute } from '../../../components/map/ImmersiveRoute'
import { MapSearch, type LocalMatch } from '../../../components/map/MapSearch'
import { MapViewControls } from '../../../components/map/MapViewControls'
import { ApiErrorNotice } from '../../../components/ui/ApiErrorNotice'
import { useAsync } from '../../../hooks/useAsync'
import { useMediaQuery } from '../../../hooks/useMediaQuery'
import { useOfficerPosition } from '../../../services/location/useOfficerPosition'
import { describePlace, reverseGeocode } from '../../../services/mappls/geocoding'
import { reachableWithin, routeThrough } from '../../../services/mappls/routing'
import type { FoundPlace } from '../../../services/mappls/search'
import { formatDuration, formatKm } from '../../../utils/format'
import { MARKER_COLOURS } from '../../../services/mappls/config'
import { useMapplsMap } from '../../../services/mappls/useMapplsMap'
import type { LatLng, VisitStatus } from '../../../types'
import { useTasks } from '../../tasks/useTasks'
import { DetailPanel, type Selection } from './DetailPanel'
import { MapStatusOverlay } from './MapStatusOverlay'

type Layer = 'pending' | 'completed' | 'overdue' | 'groups'
const LAYERS: { id: Layer; label: string; colour: string }[] = [
  { id: 'pending', label: 'Pending', colour: MARKER_COLOURS.pending },
  { id: 'completed', label: 'Completed', colour: MARKER_COLOURS.completed },
  { id: 'overdue', label: 'Overdue', colour: MARKER_COLOURS.overdue },
  { id: 'groups', label: 'Group meetings', colour: MARKER_COLOURS.group },
]

const layerOf = (s: VisitStatus): Layer | null => (s === 'none' ? null : s)

export function CustomerMapPage() {
  const officer = getOfficer(CURRENT_OFFICER_ID)!
  const branch = branches[0]
  const { tasks } = useTasks()
  const [params, setParams] = useSearchParams()
  const [scope, setScope] = useState<'mine' | 'branch'>('mine')
  const [active, setActive] = useState<Set<Layer>>(() => new Set(LAYERS.map((l) => l.id)))
  const [selectedId, setSelectedId] = useState<string | null>(params.get('focus'))

  const { containerRef, map, status } = useMapplsMap({ center: branch.location, zoom: 12.5 })
  const reference = useOfficerPosition(officer)
  const geo = reference.geo
  const here = useAsync(`rev:${reference.location.lat},${reference.location.lng}`, () => reverseGeocode(reference.location))

  // Road route to the selected place (Mappls Routing), on request.
  const [navTo, setNavTo] = useState<string | null>(null)
  const navTarget = navTo ? (customers.find((c) => c.id === navTo) ?? groups.find((g) => g.id === navTo)) : undefined
  const nav = useAsync(navTarget ? `nav:${JSON.stringify([reference.location, navTarget.id])}` : null, () => routeThrough([reference.location, navTarget!.location], 'bike'))

  // A place found with search, and a road route to it on request.
  const [searchPlace, setSearchPlace] = useState<FoundPlace | null>(null)
  const [routeToPlace, setRouteToPlace] = useState(false)
  const placeNav = useAsync(searchPlace && routeToPlace ? `pnav:${JSON.stringify([reference.location, searchPlace.id])}` : null, () => routeThrough([reference.location, searchPlace!.location], 'bike'))

  // On narrow screens the details sheet shrinks to a bar while a route is shown, so the route stays visible.
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  const [sheetExpanded, setSheetExpanded] = useState(false)
  const compactSheet = !isDesktop && nav.status === 'ok' && !sheetExpanded

  // Areas reachable within 10 and 20 minutes (Mappls Isochrone), on request.
  const [showReach, setShowReach] = useState(false)
  const reach = useAsync(showReach ? `iso:${JSON.stringify(reference.location)}` : null, () => reachableWithin(reference.location, [10, 20], 'bike'))

  const visibleCustomers = useMemo(
    () =>
      customers
        .filter((c) => scope === 'branch' || c.officerId === officer.id)
        .map((c) => ({ customer: c, status: customerVisitStatus(c.id, tasks) }))
        .filter(({ status: s }) => {
          const l = layerOf(s)
          return l ? active.has(l) : true
        }),
    [scope, active, officer.id, tasks],
  )
  const visibleGroups = useMemo(
    () => (active.has('groups') ? groups.filter((g) => scope === 'branch' || g.officerId === officer.id) : []),
    [scope, active, officer.id],
  )

  const selection: Selection | null = useMemo(() => {
    if (!selectedId) return null
    const c = customers.find((x) => x.id === selectedId)
    if (c) return { kind: 'customer', customer: c, status: customerVisitStatus(c.id, tasks) }
    const g = groups.find((x) => x.id === selectedId)
    return g ? { kind: 'group', group: g } : null
  }, [selectedId, tasks])

  // Long-press on the map: offer to add a new customer at that spot.
  const [addAt, setAddAt] = useState<LatLng | null>(null)
  useEffect(() => {
    if (!map) return
    return map.on('longpress', ({ location }) => setAddAt(location))
  }, [map])

  // Marker clicks → selection
  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('cus:') || id.startsWith('grp:')) {
        setSelectedId(id.slice(4))
        setNavTo(null)
        setRouteToPlace(false)
        setSheetExpanded(false)
      }
    })
  }, [map])

  // Draw customer, group and branch markers
  useEffect(() => {
    if (!map) return
    map.clearMarkers('cus:')
    map.clearMarkers('grp:')
    map.clearMarkers('brn:')
    map.addMarker({ id: `brn:${branch.id}`, location: branch.location, kind: 'pin', colour: MARKER_COLOURS.branch, label: branch.name, title: `${branch.name} (branch)` })
    for (const g of visibleGroups) {
      map.addMarker({ id: `grp:${g.id}`, location: g.location, kind: 'pin', colour: MARKER_COLOURS.group, title: `${g.name} – group meeting`, label: g.id === selectedId ? g.name : undefined, selected: g.id === selectedId })
    }
    for (const { customer: c, status: s } of visibleCustomers) {
      map.addMarker({ id: `cus:${c.id}`, location: c.location, kind: 'pin', colour: MARKER_COLOURS[s], title: `${c.name} – ${s}`, label: c.id === selectedId ? c.name : undefined, selected: c.id === selectedId })
    }
  }, [map, visibleCustomers, visibleGroups, selectedId, branch])

  // Officer position
  useEffect(() => {
    if (!map) return
    map.removeMarker('me')
    map.hideUserLocation()
    if (reference.simulated) {
      map.addMarker({ id: 'me', location: reference.location, kind: 'you', label: 'You (demo position)', title: 'Simulated demo position – not live GPS' })
    } else if (geo.state === 'ok') {
      map.showUserLocation({ location: geo.location, accuracyM: geo.accuracyM })
    }
  }, [map, reference, geo])

  // Road route
  const navRoute = nav.status === 'ok' ? nav.data : placeNav.status === 'ok' ? placeNav.data : null
  // Immersive preview: a simulated drive along the route among the 3D buildings.
  const [immersive, setImmersive] = useState(false)
  const showImmersive = immersive && !!navRoute && !!map
  useEffect(() => {
    if (!map || showImmersive) return
    if (!navRoute) {
      map.clearRoutes()
      return
    }
    // Keep the route clear of the overlays: the side panel on desktop, the top controls and bottom bar on narrow screens.
    const el = map.getContainer()
    const w = el.clientWidth
    const h = el.clientHeight
    const padding = isDesktop
      ? { top: 110, bottom: 64, left: 48, right: Math.min(440, Math.round(w * 0.45)) }
      : { top: Math.min(130, Math.round(h * 0.25)), bottom: Math.min(150, Math.round(h * 0.3)), left: 32, right: 32 }
    map.showRoutes([navRoute], { fit: true, endpoints: false, padding })
  }, [map, navRoute, isDesktop, showImmersive])

  // Reachable areas: largest first so the 10-minute area sits on top.
  const reachData = reach.status === 'ok' ? reach.data : null
  useEffect(() => {
    if (!map) return
    map.removeGeoJSON('iso-10')
    map.removeGeoJSON('iso-20')
    if (!reachData) return
    const features = [...reachData.features].sort((a, b) => Number(b.properties?.minutes) - Number(a.properties?.minutes))
    for (const f of features) {
      const min = Number(f.properties?.minutes)
      map.addGeoJSON(`iso-${min}`, { type: 'FeatureCollection', features: [f] } as { type: string }, {
        fill: '#5060ee',
        fillOpacity: min <= 10 ? 0.22 : 0.1,
        stroke: '#2f3fe0',
        strokeWidth: 1.5,
        interactive: false,
      })
    }
    // Frame the largest area so its edge is visible.
    const pts: LatLng[] = []
    const walk = (c: unknown): void => {
      if (Array.isArray(c) && typeof c[0] === 'number') pts.push({ lng: c[0] as number, lat: c[1] as number })
      else if (Array.isArray(c)) c.forEach(walk)
    }
    if (features[0]) walk(features[0].geometry.coordinates)
    if (pts.length) map.fitBounds(pts, { padding: 48 })
  }, [map, reachData])

  // Fit to what is visible once the map is ready / when the scope changes
  const fittedFor = useRef<string | null>(null)
  useEffect(() => {
    if (!map) return
    const key = scope
    if (fittedFor.current === key && !params.get('focus')) return
    fittedFor.current = key
    const focus = params.get('focus')
    const target = focus ? (customers.find((c) => c.id === focus) ?? groups.find((g) => g.id === focus)) : undefined
    if (target) {
      map.flyTo({ center: target.location, zoom: 15 })
      setParams({}, { replace: true })
      return
    }
    const pts: LatLng[] = [branch.location, reference.location, ...visibleCustomers.map((v) => v.customer.location), ...visibleGroups.map((g) => g.location)]
    map.fitBounds(pts, { padding: 64, maxZoom: 15 })
  }, [map, scope, params, setParams, branch, reference, visibleCustomers, visibleGroups])

  const toggle = (l: Layer) =>
    setActive((prev) => {
      const next = new Set(prev)
      if (next.has(l)) next.delete(l)
      else next.add(l)
      return next
    })

  const counts = useMemo(() => {
    const all = customers.filter((c) => scope === 'branch' || c.officerId === officer.id).map((c) => layerOf(customerVisitStatus(c.id, tasks)))
    return {
      pending: all.filter((x) => x === 'pending').length,
      completed: all.filter((x) => x === 'completed').length,
      overdue: all.filter((x) => x === 'overdue').length,
      groups: groups.filter((g) => scope === 'branch' || g.officerId === officer.id).length,
    }
  }, [scope, officer.id, tasks])

  const matchPeople = (q: string): LocalMatch[] => {
    const t = q.toLowerCase()
    return [
      ...customers.filter((c) => c.name.toLowerCase().includes(t) || c.id.toLowerCase() === t).map((c) => ({ id: c.id, label: c.name, sub: `Customer · ${c.address}` })),
      ...groups.filter((g) => g.name.toLowerCase().includes(t)).map((g) => ({ id: g.id, label: g.name, sub: 'Group meeting' })),
    ]
  }

  return (
    <div className="relative h-full min-h-0">
      <h1 className="sr-only">Customer map</h1>
      {/* The SDK styles its container `position: relative`, so size it from a positioned wrapper. */}
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label="Customer map" />
      </div>
      <MapStatusOverlay status={status} />

      {/* Controls */}
      <div className={`absolute left-3 right-3 top-3 z-20 flex flex-wrap items-start gap-2 lg:left-4 lg:right-auto lg:max-w-[calc(100%-26rem)] ${showImmersive ? '[&>*:not(:first-child)]:hidden' : ''}`}>
        <MapSearch
          map={map}
          near={reference.location}
          placeholder="Search customers or places"
          localMatches={matchPeople}
          onPickLocal={(id) => {
            setSelectedId(id)
            setNavTo(null)
            setRouteToPlace(false)
            const t = customers.find((c) => c.id === id) ?? groups.find((g) => g.id === id)
            if (t && map) map.flyTo({ center: t.location, zoom: 16 })
          }}
          onPick={(p) => {
            setSearchPlace(p)
            setRouteToPlace(false)
          }}
          actions={() => (
            <div className="space-y-2">
              {placeNav.status === 'ok' ? (
                <p className="text-xs text-ink-700">
                  <span className="font-semibold">{formatKm(placeNav.data.distanceM)} · {formatDuration(placeNav.data.durationS)}</span> by road, two-wheeler, from {reference.simulated ? 'your simulated demo position' : 'your location'} · Mappls World Routing
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setNavTo(null)
                    setRouteToPlace(true)
                  }}
                  disabled={placeNav.status === 'loading'}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover disabled:opacity-60"
                >
                  {placeNav.status === 'loading' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Navigation className="size-3.5" aria-hidden />}
                  Route by road
                </button>
              )}
              {placeNav.status === 'error' && <ApiErrorNotice compact error={placeNav.error} onRetry={placeNav.retry} />}
            </div>
          )}
          className="w-full sm:w-80"
        />
        <div className="flex rounded-xl border border-line bg-surface p-1 shadow-card" role="group" aria-label="Scope">
          {(['mine', 'branch'] as const).map((s) => (
            <button key={s} onClick={() => setScope(s)} aria-pressed={scope === s} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${scope === s ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
              {s === 'mine' ? 'My customers' : 'Whole branch'}
            </button>
          ))}
        </div>
        <Link to="/sourcing/new" className="flex items-center gap-1.5 rounded-xl bg-brand-600 px-3 py-2 text-xs font-semibold text-white shadow-card hover:bg-brand-hover" title="Add a new customer (long-press the map to add one at a spot)">
          <UserPlus className="size-3.5" aria-hidden /> Add customer
        </Link>
        <button
          onClick={() => setShowReach((v) => !v)}
          aria-pressed={showReach}
          className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium shadow-card ${showReach ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-line bg-surface text-ink-700 hover:bg-canvas'}`}
        >
          {reach.status === 'loading' ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Timer className="size-3.5" aria-hidden />}
          Reachable in 10 / 20 min
        </button>
        <div className="flex flex-wrap gap-1.5 rounded-xl border border-line bg-surface p-1 shadow-card" role="group" aria-label="Filter by status">
          {LAYERS.map((l) => (
            <button key={l.id} onClick={() => toggle(l.id)} aria-pressed={active.has(l.id)} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition-opacity ${active.has(l.id) ? 'text-ink-900' : 'text-ink-300 line-through'} hover:bg-canvas`}>
              <span className="size-2.5 rounded-full" style={{ background: l.colour, opacity: active.has(l.id) ? 1 : 0.35 }} aria-hidden />
              {l.label} <span className="tabular-nums text-ink-500">{counts[l.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {showImmersive && navRoute && map && <ImmersiveRoute map={map} route={navRoute} onExit={() => setImmersive(false)} insets={() => ({ bottom: isDesktop ? 200 : 230, top: 70 })} />}
      <MapViewControls map={map} className={`absolute right-3 z-10 max-lg:bottom-28 lg:top-3 ${selection && !showImmersive ? 'lg:right-[26rem]' : 'lg:right-4'} ${(selection && !compactSheet) || showImmersive ? 'max-lg:hidden' : ''}`}>
        {navRoute && !showImmersive && (
          <button type="button" onClick={() => setImmersive(true)} className="flex items-center gap-1.5 rounded-xl border border-brand-500 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700 shadow-card hover:bg-brand-100">
            <View className="size-3.5" aria-hidden /> Immersive 3D route view
          </button>
        )}
      </MapViewControls>

      {addAt && !showImmersive && (
        <div role="dialog" aria-label="Add a new customer here" className="absolute left-1/2 top-1/2 z-30 w-72 -translate-x-1/2 -translate-y-1/2 rounded-xl border border-line bg-surface p-4 shadow-card">
          <p className="text-sm font-semibold">Add a new customer at this spot?</p>
          <p className="mt-0.5 text-xs text-ink-500">{addAt.lat.toFixed(5)}, {addAt.lng.toFixed(5)} · the address is filled in from Mappls.</p>
          <div className="mt-3 flex gap-2">
            <Link to={`/sourcing/new?lat=${addAt.lat.toFixed(6)}&lng=${addAt.lng.toFixed(6)}`} className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-hover">
              <UserPlus className="size-3.5" aria-hidden /> Add new customer
            </Link>
            <button type="button" onClick={() => setAddAt(null)} className="rounded-lg px-3 py-1.5 text-xs font-medium text-ink-700 hover:bg-canvas">Cancel</button>
          </div>
        </div>
      )}

      {status.state === 'ready' && visibleCustomers.length === 0 && visibleGroups.length === 0 && (
        <p role="status" className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-700 shadow-card">
          Nothing to show: turn a status filter back on.
        </p>
      )}
      {reach.status === 'error' && (
        <div className="absolute left-3 top-28 z-10 w-80 max-w-[calc(100%-1.5rem)] lg:left-4 lg:top-16">
          <ApiErrorNotice compact error={reach.error} onRetry={reach.retry} />
        </div>
      )}
      {showReach && reach.status === 'ok' && (
        <p className="absolute left-3 top-28 z-10 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-700 shadow-card lg:left-4 lg:top-16">
          Shaded: reachable by two-wheeler in 10 min (darker) and 20 min, at typical traffic · Mappls Isochrone
        </p>
      )}

      {/* Location note */}
      {!showImmersive && (
      <div className={`absolute left-3 z-10 flex items-center gap-1.5 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-700 shadow-card lg:left-4 ${selection ? 'bottom-8 max-lg:hidden' : 'bottom-8'}`}>
        {reference.simulated ? <Crosshair className="size-3.5 text-status-pending" aria-hidden /> : <LocateFixed className="size-3.5 text-brand-600" aria-hidden />}
        {reference.simulated
          ? `Your position: simulated demo location (not live GPS)${geo.state === 'unavailable' ? ` · ${geo.reason}` : geo.state === 'ok' ? ' · device is outside Bengaluru' : ''}`
          : 'Your position: device location'}
        {here.status === 'ok' && <span className="text-ink-500">· near {describePlace(here.data)}</span>}
      </div>
      )}

      {selection && !showImmersive && (
        <DetailPanel
          selection={selection}
          from={reference}
          onClose={() => {
            setSelectedId(null)
            setNavTo(null)
          }}
          route={navTo === selectedId ? nav : null}
          onNavigate={() => {
            setNavTo(selectedId)
            setRouteToPlace(false)
            setSheetExpanded(false)
          }}
          onClearRoute={() => setNavTo(null)}
          compact={compactSheet && navTo === selectedId}
          onExpand={() => setSheetExpanded(true)}
        />
      )}
    </div>
  )
}
