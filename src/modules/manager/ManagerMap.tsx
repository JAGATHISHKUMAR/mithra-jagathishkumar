import { Crosshair, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { MapSearch } from '../../components/map/MapSearch'
import { MapViewControls } from '../../components/map/MapViewControls'
import { branches, customers, officers } from '../../data/demo'
import { customerVisitStatus, getCustomer, getOfficer } from '../../data/selectors'
import { MARKER_COLOURS } from '../../services/mappls/config'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import type { Task, VisitStatus } from '../../types'
import { formatINR } from '../../utils/format'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { STATUS_FILTERS, type OfficerRow } from './teamStats'


const OFFICER_COLOUR = '#2f3fe0'
const initials = (name: string) => name.split(' ').map((w) => w[0]).join('').slice(0, 2)

type Selection = { kind: 'customer' | 'officer'; id: string } | null

export function ManagerMap({
  tasks,
  rows,
  branchId,
  officerId,
  statuses,
  showOfficers,
}: {
  tasks: Task[]
  rows: OfficerRow[]
  branchId: string
  officerId: string
  statuses: Set<VisitStatus>
  showOfficers: boolean
}) {
  const centre = (branches.find((b) => b.id === branchId) ?? branches[0]).location
  const { containerRef, map, status } = useMapplsMap({ center: centre, zoom: 12 })
  const [selection, setSelection] = useState<Selection>(null)

  const visibleCustomers = useMemo(
    () =>
      customers
        .filter((c) => (branchId === 'all' || c.branchId === branchId) && (officerId === 'all' || c.officerId === officerId))
        .map((c) => ({ c, s: customerVisitStatus(c.id, tasks) }))
        .filter(({ s }) => statuses.has(s)),
    [branchId, officerId, statuses, tasks],
  )
  const visibleOfficers = useMemo(
    () => (showOfficers ? officers.filter((o) => (branchId === 'all' || o.branchId === branchId) && (officerId === 'all' || o.id === officerId)) : []),
    [branchId, officerId, showOfficers],
  )
  const visibleBranches = useMemo(() => branches.filter((b) => branchId === 'all' || b.id === branchId), [branchId])

  useEffect(() => {
    if (!map) return
    return map.on('marker-click', ({ id }) => {
      if (id.startsWith('mc:')) setSelection({ kind: 'customer', id: id.slice(3) })
      else if (id.startsWith('mo:')) setSelection({ kind: 'officer', id: id.slice(3) })
    })
  }, [map])

  // Drop a selection that the filters have hidden.
  const sel =
    selection &&
    ((selection.kind === 'customer' && visibleCustomers.some(({ c }) => c.id === selection.id)) || (selection.kind === 'officer' && visibleOfficers.some((o) => o.id === selection.id)))
      ? selection
      : null

  useEffect(() => {
    if (!map) return
    map.clearMarkers('mb:')
    map.clearMarkers('mc:')
    map.clearMarkers('mo:')
    for (const b of visibleBranches) map.addMarker({ id: `mb:${b.id}`, location: b.location, kind: 'pin', colour: MARKER_COLOURS.branch, label: b.name, title: `${b.name} (branch)` })
    for (const { c, s } of visibleCustomers)
      map.addMarker({ id: `mc:${c.id}`, location: c.location, kind: 'dot', colour: MARKER_COLOURS[s], title: `${c.name} – ${STATUS_FILTERS.find((f) => f.id === s)?.label}`, selected: sel?.kind === 'customer' && sel.id === c.id })
    for (const o of visibleOfficers)
      map.addMarker({ id: `mo:${o.id}`, location: o.lastReportedLocation, kind: 'numbered', label: initials(o.name), colour: OFFICER_COLOUR, title: `${o.name} – last reported location (simulated, not live GPS)`, selected: sel?.kind === 'officer' && sel.id === o.id })
  }, [map, visibleBranches, visibleCustomers, visibleOfficers, sel])

  // Re-frame when the filters change what is shown (not on every status change).
  const frameKey = `${branchId}|${officerId}|${showOfficers}`
  const framed = useRef<string | null>(null)
  useEffect(() => {
    if (!map || framed.current === frameKey) return
    const pts = [...visibleCustomers.map(({ c }) => c.location), ...visibleOfficers.map((o) => o.lastReportedLocation), ...visibleBranches.map((b) => b.location)]
    if (pts.length > 1) map.fitBounds(pts, { padding: 56, maxZoom: 15 })
    framed.current = frameKey
  }, [map, frameKey, visibleCustomers, visibleOfficers, visibleBranches])

  return (
    <div className="relative h-[460px] overflow-hidden rounded-xl border border-line lg:h-[520px]">
      <div className="absolute inset-0">
        <div ref={containerRef} className="h-full w-full" aria-label="Branch map" />
      </div>
      <MapStatusOverlay status={status} />
      {status.state === 'ready' && (
        <>
          <MapSearch map={map} near={centre} className="absolute left-3 top-3 z-20 w-[calc(100%-1.5rem)] sm:w-72" />
          <MapViewControls map={map} className="absolute right-3 top-16 z-10 sm:top-3" />
        </>
      )}

      {status.state === 'ready' && visibleCustomers.length === 0 && (
        <p role="status" className="absolute left-1/2 top-1/2 z-10 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink-700 shadow-card">
          No customers match these filters.
        </p>
      )}
      {showOfficers && visibleOfficers.length > 0 && (
        <p className="absolute bottom-8 left-3 z-10 flex items-center gap-1.5 rounded-lg border border-line bg-surface/95 px-2.5 py-1.5 text-[11px] text-ink-700 shadow-card">
          <Crosshair className="size-3.5 text-status-pending" aria-hidden />
          Officer markers show the last reported position from demo data (simulated, not live GPS).
        </p>
      )}

      {sel && (
        <div className="absolute right-3 top-28 z-10 w-72 max-w-[calc(100%-1.5rem)] rounded-xl border border-line bg-surface p-4 shadow-card sm:top-16">
          <button onClick={() => setSelection(null)} aria-label="Close details" className="absolute right-2 top-2 rounded-lg p-1 text-ink-500 hover:bg-canvas">
            <X className="size-4" />
          </button>
          {sel.kind === 'customer' ? <CustomerDetails id={sel.id} tasks={tasks} /> : <OfficerDetails row={rows.find((r) => r.officer.id === sel.id)} id={sel.id} />}
        </div>
      )}
    </div>
  )
}

function CustomerDetails({ id, tasks }: { id: string; tasks: Task[] }) {
  const c = getCustomer(id)
  if (!c) return null
  const s = customerVisitStatus(c.id, tasks)
  return (
    <div className="space-y-1 pr-5 text-sm">
      <p className="font-semibold">{c.name}</p>
      <p className="text-xs text-ink-500">{c.loan.loanId} · {c.locality}</p>
      <p>Status: <span style={{ color: MARKER_COLOURS[s] }} className="font-medium">●</span> {STATUS_FILTERS.find((f) => f.id === s)?.label}</p>
      <p>Officer: {getOfficer(c.officerId)?.name}</p>
      <p>Overdue: {c.loan.overdueAmount ? `${formatINR(c.loan.overdueAmount)} · ${c.loan.daysPastDue} days past due` : 'none'}</p>
      <Link to={`/customers/${c.id}`} className="inline-block pt-1 font-medium text-brand-700 hover:underline">Open Customer 360</Link>
    </div>
  )
}

function OfficerDetails({ row, id }: { row?: OfficerRow; id: string }) {
  const o = getOfficer(id)
  if (!o) return null
  return (
    <div className="space-y-1 pr-5 text-sm">
      <p className="font-semibold">{o.name}</p>
      <p className="text-xs text-ink-500">{o.id} · {o.zone}</p>
      {row && (
        <p>
          Today: {row.breakdown.completed} of {row.assigned} done · {row.open} open{row.breakdown.overdue ? ` (${row.breakdown.overdue} overdue)` : ''}
        </p>
      )}
      <p className="text-xs text-ink-500">Position: last reported (simulated demo data, not live GPS)</p>
    </div>
  )
}
