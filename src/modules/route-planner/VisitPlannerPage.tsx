import type { Route } from '@mapplsworld/sdk'
import { ArrowDown, CheckCircle2, ArrowUp, Clock, Loader2, MapPin, Navigation, Route as RouteIcon, Sparkles, View } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { ImmersiveRoute } from '../../components/map/ImmersiveRoute'
import { MapSearch } from '../../components/map/MapSearch'
import { MapViewControls } from '../../components/map/MapViewControls'
import { ApiErrorNotice } from '../../components/ui/ApiErrorNotice'
import { Button } from '../../components/ui/Button'
import { EmptyState } from '../../components/ui/EmptyState'
import { Card } from '../../components/ui/Card'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID } from '../../data/demo'
import { getBranch, getOfficer } from '../../data/selectors'
import { useAsync } from '../../hooks/useAsync'
import { useOfficerPosition } from '../../services/location/useOfficerPosition'
import { MARKER_COLOURS } from '../../services/mappls/config'
import { describePlace, reverseGeocode } from '../../services/mappls/geocoding'
import { optimiseVisits, PROFILE_LABEL, routeThrough, travelFrom, type TravelProfile } from '../../services/mappls/routing'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import type { LatLng } from '../../types'
import { formatClock, formatDuration, formatKm } from '../../utils/format'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { useTasks } from '../tasks/useTasks'
import { candidatesFor, type Candidate } from './candidates'

const MAX_STOPS = 25 // Mappls route optimisation limit
type PlanInput = { ids: string[]; profile: TravelProfile; endAtBranch: boolean; start: LatLng }
const SELECTED_COLOUR = '#2f3fe0'

export function VisitPlannerPage() {
  const officer = getOfficer(CURRENT_OFFICER_ID)!
  const branch = getBranch(officer.branchId)!
  const { tasks } = useTasks()
  const pos = useOfficerPosition(officer)
  const candidates = useMemo(() => candidatesFor(officer.id, tasks), [officer.id, tasks])
  const byId = useMemo(() => new Map(candidates.map((c) => [c.id, c])), [candidates])

  const [profile, setProfile] = useState<TravelProfile>('bike')
  const [endAtBranch, setEndAtBranch] = useState(false)
  const [visitMin, setVisitMin] = useState(15)
  const [selected, setSelected] = useState<Set<string>>(() => new Set(candidatesFor(CURRENT_OFFICER_ID, tasks).filter((c) => c.task).map((c) => c.id)))
  const [planInput, setPlanInput] = useState<PlanInput | null>(null)
  const [plannedAt, setPlannedAt] = useState<number>(0)
  const [manualOrder, setManualOrder] = useState<string[] | null>(null)

  const selectedIds = candidates.filter((c) => selected.has(c.id)).map((c) => c.id)
  const currentInput: PlanInput = { ids: selectedIds, profile, endAtBranch, start: pos.location }
  const stale = planInput !== null && JSON.stringify(planInput) !== JSON.stringify(currentInput)
  const locOf = (id: string) => byId.get(id)!.location
  const end = (p: PlanInput) => (p.endAtBranch ? [branch.location] : [])

  // ---- Mappls requests ---------------------------------------------------------------------------
  const startPlace = useAsync(`rev:${pos.location.lat},${pos.location.lng}`, () => reverseGeocode(pos.location))
  const matrix = useAsync(candidates.length ? `mx:${JSON.stringify([pos.location, profile, candidates.map((c) => c.id)])}` : null, () =>
    travelFrom(pos.location, candidates.map((c) => c.location), profile),
  )
  const opt = useAsync(planInput ? `opt:${JSON.stringify(planInput)}` : null, () =>
    optimiseVisits(planInput!.start, planInput!.ids.map(locOf), planInput!.profile, planInput!.endAtBranch ? branch.location : undefined),
  )
  // The same stops in list order, to explain what optimisation saved.
  const baseline = useAsync(planInput && planInput.ids.length >= 2 ? `base:${JSON.stringify(planInput)}` : null, () =>
    routeThrough([planInput!.start, ...planInput!.ids.map(locOf), ...end(planInput!)], planInput!.profile),
  )
  const manual = useAsync(planInput && manualOrder ? `man:${JSON.stringify([planInput, manualOrder])}` : null, () =>
    routeThrough([planInput!.start, ...manualOrder!.map(locOf), ...end(planInput!)], planInput!.profile),
  )

  const optimisedIds = opt.status === 'ok' && planInput ? opt.data.order.map((i) => planInput.ids[i]) : null
  const order = manualOrder ?? optimisedIds
  const active = manualOrder ? manual : opt.status === 'ok' ? { ...opt, status: 'ok' as const, data: opt.data.route } : opt
  const route: Route | null = active.status === 'ok' ? active.data : null

  const plan = () => {
    setPlanInput(currentInput)
    setPlannedAt(Date.now())
    setManualOrder(null)
  }
  const move = (i: number, d: -1 | 1) => {
    if (!order) return
    const next = [...order]
    ;[next[i], next[i + d]] = [next[i + d], next[i]]
    setManualOrder(next)
  }
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  // ---- Map ----------------------------------------------------------------------------------------
  const { containerRef, map, status } = useMapplsMap({ center: branch.location, zoom: 13 })
  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('pl:c:')) toggle(id.slice(5))
    })
  }, [map])

  const showOrder = order && !stale ? order : null
  useEffect(() => {
    if (!map) return
    map.clearMarkers('pl:')
    map.addMarker({ id: 'pl:start', location: pos.location, kind: 'you', label: pos.simulated ? 'Start (demo position)' : 'Start', title: pos.simulated ? 'Simulated start position – not live GPS' : 'Your location' })
    if (endAtBranch) map.addMarker({ id: 'pl:branch', location: branch.location, kind: 'pin', colour: MARKER_COLOURS.branch, label: `End: ${branch.name}`, title: branch.name })
    const idx = new Map(showOrder?.map((id, i) => [id, i]))
    for (const c of candidates) {
      const i = idx.get(c.id)
      if (i !== undefined) map.addMarker({ id: `pl:c:${c.id}`, location: c.location, kind: 'numbered', label: String(i + 1), colour: SELECTED_COLOUR, title: `${i + 1}. ${c.name}` })
      else if (selected.has(c.id)) map.addMarker({ id: `pl:c:${c.id}`, location: c.location, kind: 'pin', colour: SELECTED_COLOUR, title: `${c.name} – selected (tap to remove)` })
      else map.addMarker({ id: `pl:c:${c.id}`, location: c.location, kind: 'dot', colour: '#94a3b8', title: `${c.name} – not selected (tap to add)` })
    }
  }, [map, candidates, selected, showOrder, pos, endAtBranch, branch])

  // Immersive preview of the planned route among the 3D buildings.
  const [immersiveOn, setImmersive] = useState(false)
  const immersive = immersiveOn && !!route && !stale && !!map

  useEffect(() => {
    if (!map || immersive) return
    if (route && !stale) {
      map.showRoutes([route], { fit: true, endpoints: false, animate: false, padding: 56 })
    } else {
      map.clearRoutes()
      map.fitBounds([pos.location, ...candidates.map((c) => c.location)], { padding: 56, maxZoom: 15 })
    }
  }, [map, route, stale, pos.location, candidates, immersive])

  // ---- Itinerary ----------------------------------------------------------------------------------
  const itinerary = useMemo(() => {
    if (!route || !order) return null
    let t = plannedAt
    const stops = order.map((id, i) => {
      const leg = route.legs[i]
      t += (leg?.durationS ?? 0) * 1000
      const arrive = t
      t += visitMin * 60_000
      return { c: byId.get(id)!, leg, arrive }
    })
    const back = endAtBranch ? route.legs[order.length] : undefined
    const finish = back ? t + back.durationS * 1000 : t
    return { stops, back, finish }
  }, [route, order, plannedAt, visitMin, byId, endAtBranch])

  return (
    <div className="lg:flex lg:h-full">
      <div className={`relative shrink-0 lg:order-2 lg:h-auto lg:flex-1 ${immersive ? 'h-[75vh]' : 'h-72 sm:h-96'}`}>
        <div className="absolute inset-0">
          <div ref={containerRef} className="h-full w-full" aria-label="Visit plan map" />
        </div>
        <MapStatusOverlay status={status} />
        {status.state === 'ready' && (
          <>
            <MapSearch map={map} near={pos.location} className="absolute left-3 top-3 z-20 w-[calc(100%-1.5rem)] sm:w-72" />
            <MapViewControls map={map} className={`absolute bottom-3 right-3 z-10 sm:bottom-auto sm:top-3 ${immersive ? 'max-sm:hidden' : ''}`}>
              {route && !stale && !immersive && (
                <button type="button" onClick={() => setImmersive(true)} className="flex items-center gap-1.5 rounded-xl border border-brand-500 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700 shadow-card hover:bg-brand-100">
                  <View className="size-3.5" aria-hidden /> Immersive 3D route view
                </button>
              )}
            </MapViewControls>
            {immersive && route && map && <ImmersiveRoute map={map} route={route} mode={profile} onExit={() => setImmersive(false)} insets={() => ({ bottom: 210, top: 70 })} />}
          </>
        )}
      </div>

      <section className="space-y-4 p-4 lg:order-1 lg:w-[460px] lg:shrink-0 lg:overflow-y-auto lg:border-r lg:border-line lg:bg-surface lg:p-5" aria-label="Visit planner">
        <header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">Smart Visit Planner</h1>
            <SyntheticBadge />
          </div>
          <p className="mt-1 flex items-start gap-1.5 text-sm text-ink-500">
            <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              Start: {startPlace.status === 'ok' ? describePlace(startPlace.data) : startPlace.status === 'error' ? 'address unavailable' : 'finding address…'}
              {pos.simulated && <span className="text-amber-800"> · simulated demo position, not live GPS</span>}
            </span>
          </p>
        </header>

        <div className="flex flex-wrap items-center gap-3">
          <div role="group" aria-label="Travel mode" className="flex rounded-xl border border-line bg-surface p-1">
            {(Object.keys(PROFILE_LABEL) as TravelProfile[]).map((p) => (
              <button key={p} aria-pressed={profile === p} onClick={() => setProfile(p)} className={`rounded-lg px-3 py-1.5 text-xs font-medium ${profile === p ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                {PROFILE_LABEL[p]}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={endAtBranch} onChange={(e) => setEndAtBranch(e.target.checked)} className="accent-brand-600" /> End at branch
          </label>
          <label className="flex items-center gap-2 text-sm">
            Time per visit
            <select value={visitMin} onChange={(e) => setVisitMin(Number(e.target.value))} className="rounded-lg border border-line bg-surface px-2 py-1 text-sm">
              {[0, 10, 15, 20, 30].map((m) => <option key={m} value={m}>{m} min</option>)}
            </select>
          </label>
        </div>

        <Card>
          <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Stops <span className="font-normal text-ink-500">· {selected.size} selected</span></h2>
            <div className="flex gap-1 text-xs">
              <button className="rounded-md px-2 py-1 font-medium text-brand-700 hover:bg-brand-50" onClick={() => setSelected(new Set(candidates.filter((c) => c.task).map((c) => c.id)))}>Due today</button>
              <button className="rounded-md px-2 py-1 font-medium text-brand-700 hover:bg-brand-50" onClick={() => setSelected(new Set(candidates.map((c) => c.id)))}>All</button>
              <button className="rounded-md px-2 py-1 font-medium text-ink-500 hover:bg-canvas" onClick={() => setSelected(new Set())}>Clear</button>
            </div>
          </div>
          {!candidates.some((c) => c.task) && (
            <p className="flex items-start gap-2 border-b border-line bg-green-50 px-4 py-3 text-sm text-ink-700">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-status-completed" aria-hidden />
              Nothing is due today and nothing is overdue. Tick customers below to plan a route anyway.
            </p>
          )}
          {candidates.length === 0 && <EmptyState icon={CheckCircle2} title="No customers assigned">There is nobody to plan a route to.</EmptyState>}
          {matrix.status === 'error' && <div className="p-3"><ApiErrorNotice compact error={matrix.error} onRetry={matrix.retry} /></div>}
          <ul className="divide-y divide-line">
            {candidates.map((c, i) => (
              <CandidateRow key={c.id} c={c} checked={selected.has(c.id)} onToggle={() => toggle(c.id)}
                travel={matrix.status === 'ok' ? { s: matrix.data.durationS[i], m: matrix.data.distanceM[i] } : matrix.status === 'loading' ? 'loading' : null} />
            ))}
          </ul>
          <p className="border-t border-line px-4 py-2 text-[11px] text-ink-500">Time and distance by road from your start ({PROFILE_LABEL[profile].toLowerCase()}), from the Mappls World Matrix API.</p>
        </Card>

        <div>
          <Button className="w-full" onClick={plan} disabled={selected.size === 0 || selected.size > MAX_STOPS || opt.status === 'loading'}>
            {opt.status === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Sparkles className="size-4" aria-hidden />}
            {planInput && stale ? 'Re-optimise with these stops' : 'Optimise visit order'}
          </Button>
          {selected.size === 0 && candidates.length > 0 && <p className="mt-1 text-xs text-ink-500">Select at least one stop to plan a route.</p>}
          {selected.size > MAX_STOPS && <p className="mt-1 text-xs text-status-overdue">Mappls optimises up to {MAX_STOPS} stops at a time.</p>}
          {stale && <p className="mt-1 text-xs text-amber-800">Stops or options changed since this plan was made.</p>}
        </div>

        {planInput && !stale && (
          <PlanResult
            loading={active.status === 'loading'}
            error={active.status === 'error' ? { error: active.error, retry: active.retry } : null}
            route={route}
            itinerary={itinerary}
            manual={manualOrder !== null}
            onMove={move}
            onResetOrder={() => setManualOrder(null)}
            visitMin={visitMin}
            endName={endAtBranch ? branch.name : null}
            explanation={explain({ manual: manualOrder !== null, optimised: opt.status === 'ok' ? opt.data.route : null, baseline: baseline.status === 'ok' ? baseline.data : null, manualRoute: manual.status === 'ok' ? manual.data : null, sameAsList: !!optimisedIds && optimisedIds.join() === planInput.ids.join() })}
          />
        )}
      </section>
    </div>
  )
}

function CandidateRow({ c, checked, onToggle, travel }: { c: Candidate; checked: boolean; onToggle: () => void; travel: { s: number | null; m: number | null } | 'loading' | null }) {
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-3 px-4 py-2.5 hover:bg-canvas">
        <input type="checkbox" checked={checked} onChange={onToggle} className="mt-1 accent-brand-600" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{c.name}</span>
          <span className="block truncate text-xs text-ink-500">
            {c.kind === 'group' ? 'Group meeting · ' : ''}{c.place}
            {c.taskLabel && <> · <span className={c.overdue ? 'font-medium text-status-overdue' : ''}>{c.taskLabel}{c.overdue ? ' · overdue' : ''}</span></>}
          </span>
        </span>
        <span className="shrink-0 text-right text-xs tabular-nums text-ink-700">
          {travel === 'loading' ? <span className="inline-block h-3 w-14 animate-pulse rounded bg-line" aria-label="Loading travel time" /> : travel && travel.s !== null && travel.m !== null ? (
            <>
              <span className="block font-medium">{formatDuration(travel.s)}</span>
              <span className="block text-ink-500">{formatKm(travel.m)}</span>
            </>
          ) : travel ? 'no route' : null}
        </span>
      </label>
    </li>
  )
}

function explain(p: { manual: boolean; optimised: Route | null; baseline: Route | null; manualRoute: Route | null; sameAsList: boolean }): string | null {
  const diff = (a: Route, b: Route) => ({ m: a.distanceM - b.distanceM, s: a.durationS - b.durationS })
  if (p.manual) {
    if (!p.optimised || !p.manualRoute) return null
    const d = diff(p.manualRoute, p.optimised)
    if (Math.abs(d.m) < 200 && Math.abs(d.s) < 120) return 'Your order is about the same as the optimised one.'
    return d.m > 0
      ? `Your order adds ${formatKm(d.m)} and about ${formatDuration(Math.max(0, d.s))} compared with the optimised order.`
      : `Your order is ${formatKm(-d.m)} shorter than the suggested one: keep it if it suits you.`
  }
  if (p.sameAsList) return 'Your list order was already the most efficient sequence.'
  if (!p.optimised || !p.baseline) return null
  const d = diff(p.baseline, p.optimised)
  if (d.m <= 100 && d.s <= 60) return 'This order is about the same as visiting in list order.'
  return `Visiting in this order saves ${formatKm(Math.max(0, d.m))}${d.s > 60 ? ` and about ${formatDuration(d.s)}` : ''} compared with the list order.`
}

type Itinerary = { stops: { c: Candidate; leg?: { distanceM: number; durationS: number }; arrive: number }[]; back?: { distanceM: number; durationS: number }; finish: number }

function PlanResult(p: {
  loading: boolean
  error: { error: unknown; retry: () => void } | null
  route: Route | null
  itinerary: Itinerary | null
  manual: boolean
  onMove: (i: number, d: -1 | 1) => void
  onResetOrder: () => void
  visitMin: number
  endName: string | null
  explanation: string | null
}) {
  if (p.error) return <ApiErrorNotice error={p.error.error} onRetry={p.error.retry} />
  if (p.loading || !p.route || !p.itinerary) {
    return (
      <Card className="flex items-center gap-2 p-4 text-sm text-ink-700" role="status">
        <Loader2 className="size-4 animate-spin text-brand-600" aria-hidden /> Calculating road route with Mappls…
      </Card>
    )
  }
  const { route, itinerary } = p
  const n = itinerary.stops.length
  return (
    <Card className="overflow-hidden" aria-live="polite">
      <div className="grid grid-cols-3 divide-x divide-line border-b border-line bg-brand-50/50 text-center">
        <div className="p-3"><p className="text-lg font-semibold tabular-nums">{formatKm(route.distanceM)}</p><p className="text-xs text-ink-500">by road</p></div>
        <div className="p-3"><p className="text-lg font-semibold tabular-nums">{formatDuration(route.durationS)}</p><p className="text-xs text-ink-500">travel</p></div>
        <div className="p-3"><p className="text-lg font-semibold tabular-nums">{formatClock(new Date(itinerary.finish))}</p><p className="text-xs text-ink-500">finish (est.)</p></div>
      </div>
      <div className="space-y-1 px-4 pt-3 text-sm">
        <p className="flex items-center gap-1.5 font-medium">
          <RouteIcon className="size-4 text-brand-700" aria-hidden /> {p.manual ? 'Your order' : 'Recommended order'}
          {p.manual && <button onClick={p.onResetOrder} className="ml-auto text-xs font-medium text-brand-700 hover:underline">Use optimised order</button>}
        </p>
        {p.explanation && <p className="text-ink-700">{p.explanation}</p>}
      </div>
      <ol className="mt-2 divide-y divide-line">
        {itinerary.stops.map(({ c, leg, arrive }, i) => (
          <li key={c.id} className="flex items-center gap-3 px-4 py-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-white">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-medium">{c.name}</p>
              <p className="truncate text-xs text-ink-500">
                <Clock className="mr-0.5 inline size-3" aria-hidden />Arrive {formatClock(new Date(arrive))}
                {leg && <> · {formatKm(leg.distanceM)}, {formatDuration(leg.durationS)} from {i === 0 ? 'start' : 'previous'}</>}
              </p>
            </div>
            <div className="flex shrink-0 gap-0.5">
              <Link to={`/map?focus=${c.id}`} className="rounded-md p-1.5 text-ink-500 hover:bg-canvas" aria-label={`Show ${c.name} on map`}><Navigation className="size-4" /></Link>
              <button disabled={i === 0} onClick={() => p.onMove(i, -1)} className="rounded-md p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${c.name} earlier`}><ArrowUp className="size-4" /></button>
              <button disabled={i === n - 1} onClick={() => p.onMove(i, 1)} className="rounded-md p-1.5 text-ink-500 hover:bg-canvas disabled:opacity-30" aria-label={`Move ${c.name} later`}><ArrowDown className="size-4" /></button>
            </div>
          </li>
        ))}
        {p.endName && itinerary.back && (
          <li className="flex items-center gap-3 px-4 py-2.5 text-sm">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-ink-950 text-xs font-semibold text-white">B</span>
            <span className="min-w-0 flex-1"><span className="block font-medium">{p.endName}</span><span className="block text-xs text-ink-500">{formatKm(itinerary.back.distanceM)}, {formatDuration(itinerary.back.durationS)} back</span></span>
          </li>
        )}
      </ol>
      <p className="border-t border-line px-4 py-2 text-[11px] text-ink-500">
        Road distances and times from Mappls World Routing (traffic-aware where known). Order from Mappls Route Optimisation, which minimises typical travel time. Arrival times assume {p.visitMin} min at each stop.
      </p>
    </Card>
  )
}
