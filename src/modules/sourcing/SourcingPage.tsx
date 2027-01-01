import { ChevronRight, Lightbulb, MapPin, UserPlus, Users } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { MapViewControls } from '../../components/map/MapViewControls'
import { ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID, customers, groups } from '../../data/demo'
import { getCustomer, getOfficer } from '../../data/selectors'
import { MARKER_COLOURS } from '../../services/mappls/config'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import type { LatLng, LeadStage } from '../../types'
import { isoDay, relativeDayInline } from '../../utils/date'
import { formatINR } from '../../utils/format'
import { haversineMeters } from '../../utils/geo'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { StagePill } from './form'
import { funnel, SOURCE_LABEL, STAGE_META, STAGES } from './leadRules'
import { useLeads } from './useLeads'

const NEAR_GROUP_M = 2000

export function SourcingPage() {
  const { leads } = useLeads()
  const [params, setParams] = useSearchParams()
  const scope = params.get('scope') === 'branch' ? 'branch' : 'mine'
  const stage = (params.get('stage') ?? 'open') as LeadStage | 'open' | 'all'
  const [selected, setSelected] = useState<string | null>(null)

  const inScope = useMemo(() => leads.filter((l) => scope === 'branch' || l.officerId === CURRENT_OFFICER_ID), [leads, scope])
  const counts = funnel(inScope)
  const list = useMemo(
    () =>
      inScope
        .filter((l) => (stage === 'all' ? true : stage === 'open' ? l.stage !== 'dropped' && l.stage !== 'applied' : l.stage === stage))
        .sort((a, b) => STAGES.indexOf(b.stage) - STAGES.indexOf(a.stage) || b.updatedOn.localeCompare(a.updatedOn)),
    [inScope, stage],
  )

  // Rule-based pointers, each with its reason.
  const ready = inScope.filter((l) => l.stage === 'interested')
  const stale = inScope.filter((l) => l.stage === 'new' && l.createdOn < isoDay(-2))
  const nearGroup = inScope.filter((l) => l.stage !== 'dropped' && l.stage !== 'applied' && groups.some((g) => haversineMeters(l.location, g.location) <= NEAR_GROUP_M))
  const referrals = inScope.filter((l) => l.source === 'customer-referral' || l.source === 'group-referral').length

  const set = (k: string, v: string | null) => {
    const next = new URLSearchParams(params)
    if (v === null) next.delete(k)
    else next.set(k, v)
    setParams(next, { replace: true })
  }

  const { containerRef, map, status } = useMapplsMap({ center: { lat: 12.92, lng: 77.585 }, zoom: 12 })

  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('ld:')) {
        setSelected(id.slice(3))
        document.getElementById(`lead-${id.slice(3)}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
      }
    })
  }, [map])

  // Existing customers (grey dots) and group meeting points give the context: where the branch already works.
  useEffect(() => {
    if (!map) return
    map.clearMarkers('cu:')
    map.clearMarkers('gp:')
    for (const c of customers) map.addMarker({ id: `cu:${c.id}`, location: c.location, kind: 'dot', colour: '#94a3b8', title: `${c.name} – existing customer` })
    for (const g of groups) map.addMarker({ id: `gp:${g.id}`, location: g.location, kind: 'pin', colour: MARKER_COLOURS.group, title: `${g.name} – group meeting point` })
  }, [map])

  useEffect(() => {
    if (!map) return
    map.clearMarkers('ld:')
    for (const l of list) {
      map.addMarker({ id: `ld:${l.id}`, location: l.location, kind: 'pin', colour: STAGE_META[l.stage].colour, title: `${l.name} – ${STAGE_META[l.stage].label}`, label: l.id === selected ? l.name : undefined, selected: l.id === selected })
    }
  }, [map, list, selected])

  const framed = useRef<string | null>(null)
  useEffect(() => {
    if (!map) return
    const key = `${scope}|${stage}`
    if (framed.current === key) return
    framed.current = key
    const pts: LatLng[] = list.length ? list.map((l) => l.location) : inScope.map((l) => l.location)
    if (pts.length) map.fitBounds(pts, { padding: 56, maxZoom: 15 })
  }, [map, list, inScope, scope, stage])

  const chip = (active: boolean) => `rounded-lg px-2.5 py-1.5 text-xs font-medium ${active ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`

  return (
    <div className="page-left max-w-7xl space-y-5 p-4 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Sourcing</h1>
          <p className="text-sm text-ink-500">Prospective customers, from first contact to onboarding application.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {leads.some((l) => l.synthetic) && <SyntheticBadge always />}
          <ButtonLink to="/sourcing/new"><UserPlus className="size-4" aria-hidden /> New lead</ButtonLink>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="flex rounded-xl border border-line bg-surface p-1" role="group" aria-label="Scope">
          <button onClick={() => set('scope', null)} aria-pressed={scope === 'mine'} className={chip(scope === 'mine')}>My leads</button>
          <button onClick={() => set('scope', 'branch')} aria-pressed={scope === 'branch'} className={chip(scope === 'branch')}>Whole branch</button>
        </div>
      </div>

      {/* Funnel: each tile filters the list. */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5" role="group" aria-label="Pipeline stage">
        {STAGES.map((s) => (
          <button key={s} onClick={() => set('stage', stage === s ? null : s)} aria-pressed={stage === s} className={`rounded-card border bg-surface p-3 text-left shadow-card transition-colors ${stage === s ? 'border-brand-500 ring-2 ring-brand-500/20' : 'border-line hover:border-ink-300'}`}>
            <span className="flex items-center gap-1.5 text-xs font-medium text-ink-500">
              <span className="size-2.5 rounded-full" style={{ background: STAGE_META[s].colour }} aria-hidden /> {STAGE_META[s].label}
            </span>
            <span className="mt-1 block text-2xl font-semibold tabular-nums">{counts[s]}</span>
          </button>
        ))}
      </div>

      {(ready.length > 0 || stale.length > 0 || nearGroup.length > 0) && (
        <Card className="p-4">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold"><Lightbulb className="size-4 text-brand-600" aria-hidden /> Next steps</h2>
          <ul className="mt-2 space-y-1.5 text-sm text-ink-700">
            {ready.length > 0 && (
              <li>
                <span className="font-medium">{ready.map((l) => l.name).join(', ')}</span> {ready.length === 1 ? 'is' : 'are'} interested: start onboarding. <span className="text-ink-500">(Rule: stage “Interested”.)</span>
              </li>
            )}
            {stale.length > 0 && (
              <li>
                <span className="font-medium">{stale.map((l) => l.name).join(', ')}</span> {stale.length === 1 ? 'has' : 'have'} not been contacted for over 2 days. <span className="text-ink-500">(Rule: “New lead” older than 2 days.)</span>
              </li>
            )}
            {nearGroup.length > 0 && (
              <li>
                {nearGroup.length} open lead{nearGroup.length === 1 ? '' : 's'} live within {NEAR_GROUP_M / 1000} km of a group meeting point, so joining an existing group is easy. <span className="text-ink-500">(Straight-line distance; onboarding ranks groups by road time with Mappls.)</span>
              </li>
            )}
            <li className="text-ink-500">{referrals} of {inScope.length} leads came by referral.</li>
          </ul>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
        <Card className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">
              {stage === 'open' ? 'Open leads' : stage === 'all' ? 'All leads' : STAGE_META[stage].label} <span className="font-normal text-ink-500">({list.length})</span>
            </h2>
            <div className="flex gap-1">
              <button onClick={() => set('stage', null)} aria-pressed={stage === 'open'} className={chip(stage === 'open')}>Open</button>
              <button onClick={() => set('stage', 'all')} aria-pressed={stage === 'all'} className={chip(stage === 'all')}>All</button>
            </div>
          </div>
          {list.length === 0 ? (
            <EmptyState icon={Users} title="No leads here">
              {stage === 'open' ? 'Every lead is either onboarded or dropped. Add a new lead to keep the pipeline going.' : 'No lead is at this stage.'}
            </EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {list.map((l) => (
                <li key={l.id} id={`lead-${l.id}`}>
                  <Link to={`/sourcing/${l.id}`} onMouseEnter={() => setSelected(l.id)} onFocus={() => setSelected(l.id)} className={`flex items-center gap-3 px-4 py-3 hover:bg-canvas ${selected === l.id ? 'bg-brand-50/60' : ''}`}>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        {l.name} <StagePill stage={l.stage} />
                        {!l.synthetic && <span className="rounded bg-brand-50 px-1.5 py-0.5 text-[11px] font-medium text-brand-700">Added on this device</span>}
                      </p>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-xs text-ink-500">
                        <MapPin className="size-3 shrink-0" aria-hidden />
                        {l.locality} · {SOURCE_LABEL[l.source]}
                        {l.referredBy && ` (${getCustomer(l.referredBy)?.name ?? l.referredBy})`}
                        {scope === 'branch' && getOfficer(l.officerId) && ` · ${getOfficer(l.officerId)!.name}`}
                      </p>
                    </div>
                    <div className="hidden shrink-0 text-right text-xs text-ink-500 sm:block">
                      {l.loanInterest && <p className="tabular-nums text-ink-700">{formatINR(l.application?.loan.amount ?? l.loanInterest)}</p>}
                      <p>Updated {relativeDayInline(l.updatedOn)}</p>
                    </div>
                    <ChevronRight className="size-4 shrink-0 text-ink-300" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="relative h-[420px] overflow-hidden rounded-card border border-line lg:sticky lg:top-4 lg:h-[560px]">
          <div className="absolute inset-0">
            <div ref={containerRef} className="h-full w-full" aria-label="Leads map" />
          </div>
          <MapStatusOverlay status={status} />
          {status.state === 'ready' && <MapViewControls map={map} className="absolute right-3 top-3 z-10" />}
          <div className="absolute bottom-3 left-3 z-10 rounded-lg border border-line bg-surface/95 px-2.5 py-2 text-[11px] text-ink-700 shadow-card">
            <p className="mb-1 font-semibold">Map</p>
            <ul className="space-y-0.5">
              {STAGES.filter((s) => s !== 'dropped').map((s) => (
                <li key={s} className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: STAGE_META[s].colour }} aria-hidden /> {STAGE_META[s].label}</li>
              ))}
              <li className="flex items-center gap-1.5"><span className="size-2.5 rounded-full" style={{ background: MARKER_COLOURS.group }} aria-hidden /> Group meeting point</li>
              <li className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-slate-400" aria-hidden /> Existing customer</li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  )
}
