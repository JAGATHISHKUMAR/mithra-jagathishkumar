import { ArrowLeft, CalendarPlus, Check, ClipboardList, Loader2, MapPin, Navigation, Phone, RotateCcw, UserX, View } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link, useParams } from 'react-router'
import { ImmersiveRoute } from '../../components/map/ImmersiveRoute'
import { MapViewControls } from '../../components/map/MapViewControls'
import { ApiErrorNotice } from '../../components/ui/ApiErrorNotice'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { useToast } from '../../components/ui/useToast'
import { CURRENT_OFFICER_ID, groups } from '../../data/demo'
import { getCustomer, getGroup, getOfficer } from '../../data/selectors'
import { useAsync } from '../../hooks/useAsync'
import { useOfficerPosition } from '../../services/location/useOfficerPosition'
import { MARKER_COLOURS } from '../../services/mappls/config'
import { routeThrough } from '../../services/mappls/routing'
import { useMapplsMap } from '../../services/mappls/useMapplsMap'
import type { Lead, LeadStage, Task } from '../../types'
import { formatDay, isoDay, relativeDayInline } from '../../utils/date'
import { formatDuration, formatINR, formatKm } from '../../utils/format'
import { MapStatusOverlay } from '../customers/map/MapStatusOverlay'
import { TaskCard } from '../tasks/TaskCard'
import { useTasks } from '../tasks/useTasks'
import { StagePill } from './form'
import { inputCls } from './formStyles'
import { DROP_REASONS, monthlyInstalment, nextStage, PIPELINE, SOURCE_LABEL, STAGE_META } from './leadRules'
import { useLeads } from './useLeads'

export function LeadDetailPage() {
  const { id } = useParams()
  const { leads } = useLeads()
  const lead = leads.find((l) => l.id === id)
  if (!lead) {
    return (
      <div className="page-left max-w-3xl p-4 lg:p-8">
        <EmptyState as="h1" icon={UserX} title="Lead not found">
          <Link to="/sourcing" className="text-brand-700 underline">Back to sourcing</Link>
        </EmptyState>
      </div>
    )
  }
  return <LeadDetail lead={lead} />
}

function LeadDetail({ lead }: { lead: Lead }) {
  const { updateLead, restoreLead } = useLeads()
  const { tasks, addTask, removeTask } = useTasks()
  const toast = useToast()
  const uid = useId()
  const [dropping, setDropping] = useState(false)
  const [reason, setReason] = useState<string>(DROP_REASONS[0])
  const [otherReason, setOtherReason] = useState('')

  const officer = getOfficer(lead.officerId)
  const leadTasks = tasks.filter((t) => t.leadId === lead.id)
  const open = lead.stage !== 'dropped' && lead.stage !== 'applied'
  const advance = nextStage(lead.stage)

  const move = (stage: LeadStage, patch: Partial<Lead> = {}) => {
    const before = lead
    updateLead(lead.id, { stage, ...patch })
    toast.show(`${lead.name}: ${STAGE_META[stage].label.toLowerCase()}.`, () => restoreLead(before))
  }

  const addFollowUp = () => {
    const task: Task = {
      synthetic: true,
      id: `TSK-L-${lead.id}-${Date.now().toString(36)}`,
      type: 'follow-up',
      status: 'pending',
      officerId: CURRENT_OFFICER_ID,
      leadId: lead.id,
      dueDate: isoDay(1),
      dueTime: '11:00',
      title: `Prospect follow-up – ${lead.name}`,
    }
    addTask(task)
    toast.show('Follow-up added for tomorrow, 11:00.', () => removeTask(task.id))
  }

  return (
    <div className="page-left max-w-6xl space-y-4 p-4 lg:p-8">
      <Link to="/sourcing" className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="size-4" aria-hidden /> Sourcing
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
            {lead.name} <StagePill stage={lead.stage} />
          </h1>
          <p className="mt-1 text-sm text-ink-500">
            {lead.id} · {lead.locality} · lead since {formatDay(lead.createdOn)} · {officer?.name}
          </p>
        </div>
        {lead.synthetic ? <SyntheticBadge always /> : <span className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700">Added on this device</span>}
      </div>

      {/* Pipeline */}
      <ol className="flex flex-wrap items-center gap-1 text-xs" aria-label="Pipeline progress">
        {PIPELINE.map((s, i) => {
          const done = lead.stage !== 'dropped' && PIPELINE.indexOf(lead.stage) >= i
          return (
            <li key={s} className="flex items-center gap-1" aria-current={lead.stage === s ? 'step' : undefined}>
              {i > 0 && <span className={`h-px w-5 ${done ? 'bg-brand-600' : 'bg-line'}`} aria-hidden />}
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 font-medium ${done ? 'bg-brand-600 text-white' : 'bg-canvas text-ink-500 ring-1 ring-inset ring-line'}`}>
                {done && <Check className="size-3" aria-hidden />} {STAGE_META[s].label}
              </span>
            </li>
          )
        })}
      </ol>

      {/* Actions */}
      <Card className="flex flex-wrap items-center gap-2 p-4">
        <a href={`tel:${lead.phone.replace(/\s/g, '')}`} className="inline-flex items-center gap-1.5 rounded-xl border border-line px-3 py-2 text-sm font-medium text-ink-900 hover:bg-canvas">
          <Phone className="size-4" aria-hidden /> Call {lead.phone}
        </a>
        {advance && (
          <Button variant={lead.stage === 'new' ? 'primary' : 'secondary'} onClick={() => move(advance)}>
            <Check className="size-4" aria-hidden /> Mark as {STAGE_META[advance].label.toLowerCase()}
          </Button>
        )}
        {(lead.stage === 'contacted' || lead.stage === 'interested') && (
          <ButtonLink to={`/sourcing/${lead.id}/onboard`} variant={lead.stage === 'interested' ? 'primary' : 'secondary'}>
            <ClipboardList className="size-4" aria-hidden /> Start onboarding
          </ButtonLink>
        )}
        {open && (
          <Button variant="ghost" onClick={addFollowUp}>
            <CalendarPlus className="size-4" aria-hidden /> Follow-up tomorrow
          </Button>
        )}
        {open && !dropping && (
          <Button variant="ghost" className="text-red-700 hover:bg-red-50" onClick={() => setDropping(true)}>
            <UserX className="size-4" aria-hidden /> Drop lead
          </Button>
        )}
        {lead.stage === 'dropped' && (
          <Button variant="secondary" onClick={() => move('contacted', { dropReason: undefined })}>
            <RotateCcw className="size-4" aria-hidden /> Reopen lead
          </Button>
        )}
        {dropping && (
          <div className="flex w-full flex-wrap items-end gap-2 rounded-xl bg-canvas p-3">
            <div>
              <label htmlFor={`${uid}-reason`} className="text-sm font-medium">Why is this lead dropped?</label>
              <select id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls}>
                {DROP_REASONS.map((r) => <option key={r}>{r}</option>)}
              </select>
            </div>
            {reason === 'Other' && (
              <div className="min-w-48 flex-1">
                <label htmlFor={`${uid}-other`} className="text-sm font-medium">Reason</label>
                <input id={`${uid}-other`} value={otherReason} onChange={(e) => setOtherReason(e.target.value)} className={inputCls} />
              </div>
            )}
            <Button
              onClick={() => {
                move('dropped', { dropReason: reason === 'Other' ? otherReason.trim() || 'Other' : reason })
                setDropping(false)
              }}
              className="bg-status-overdue hover:bg-status-overdue-hover"
            >
              Drop lead
            </Button>
            <Button variant="ghost" onClick={() => setDropping(false)}>Cancel</Button>
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-base font-semibold">Details</h2>
            <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
              <dt className="text-ink-500">Source</dt>
              <dd>
                {SOURCE_LABEL[lead.source]}
                {lead.referredBy && <> · <Link className="text-brand-700 underline" to={`/customers/${lead.referredBy}`}>{getCustomer(lead.referredBy)?.name ?? lead.referredBy}</Link></>}
              </dd>
              {lead.occupation && <><dt className="text-ink-500">Livelihood</dt><dd>{lead.occupation}</dd></>}
              {lead.loanInterest && <><dt className="text-ink-500">Loan mentioned</dt><dd>{formatINR(lead.loanInterest)}</dd></>}
              <dt className="text-ink-500">Address</dt>
              <dd>{lead.address}</dd>
              {lead.digipin && <><dt className="text-ink-500">DIGIPIN</dt><dd className="font-mono">{lead.digipin}</dd></>}
              <dt className="text-ink-500">Location</dt>
              <dd>{lead.locationMethod === 'device' ? 'Device location' : lead.locationMethod === 'search' ? 'Mappls search' : lead.locationMethod === 'map' ? 'Placed on the map' : 'Demo data (synthetic)'}</dd>
              {lead.notes && <><dt className="text-ink-500">Notes</dt><dd>{lead.notes}</dd></>}
              {lead.dropReason && <><dt className="text-ink-500">Dropped</dt><dd>{lead.dropReason}</dd></>}
            </dl>
          </Card>

          {lead.application && <ApplicationSummary lead={lead} />}

          <Card className="p-5">
            <h2 className="text-base font-semibold">Tasks</h2>
            {leadTasks.length === 0 ? (
              <p className="mt-2 text-sm text-ink-500">No tasks for this lead.</p>
            ) : (
              <div className="divide-y divide-line">{leadTasks.map((t) => <TaskCard key={t.id} task={t} showSubject={false} />)}</div>
            )}
          </Card>
        </div>

        <LeadMap lead={lead} />
      </div>
    </div>
  )
}

function ApplicationSummary({ lead }: { lead: Lead }) {
  const a = lead.application!
  const g = getGroup(a.groupId)
  return (
    <Card className="p-5">
      <h2 className="text-base font-semibold">Onboarding application</h2>
      <p className="text-xs text-ink-500">Submitted {relativeDayInline(a.submittedOn)} · awaiting home verification and branch approval</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-ink-500">Loan</dt>
        <dd>{formatINR(a.loan.amount)} · {a.loan.product} · {a.loan.tenureMonths} months, {a.loan.frequency.toLowerCase()}</dd>
        <dt className="text-ink-500">Purpose</dt>
        <dd>{a.loan.purpose}</dd>
        <dt className="text-ink-500">Indicative instalment</dt>
        <dd>about {formatINR(monthlyInstalment(a.loan.amount, a.loan.tenureMonths))}/month (demo rate)</dd>
        <dt className="text-ink-500">Group</dt>
        <dd>{g?.name}{a.groupTravel && ` · ${formatDuration(a.groupTravel.durationS)} by road`}</dd>
        <dt className="text-ink-500">KYC seen</dt>
        <dd>ID: {a.kyc.idProof} · Address: {a.kyc.addressProof}{a.kyc.originalsSeen ? ' · originals seen' : ''}</dd>
        <dt className="text-ink-500">Household income</dt>
        <dd>{formatINR(a.monthlyHouseholdIncome)}/month</dd>
        {a.acknowledged.length > 0 && <><dt className="text-ink-500">Noted</dt><dd>{a.acknowledged.join('; ')}</dd></>}
      </dl>
    </Card>
  )
}

/** The prospect's home, the group meeting points, and the road route from the officer (Mappls Routing). */
function LeadMap({ lead }: { lead: Lead }) {
  const officer = getOfficer(CURRENT_OFFICER_ID)!
  const pos = useOfficerPosition(officer)
  const { containerRef, map, status } = useMapplsMap({ center: lead.location, zoom: 14 })
  const [wantRoute, setWantRoute] = useState(false)
  const [immersive, setImmersive] = useState(false)
  const route = useAsync(wantRoute ? `lead-route:${JSON.stringify([pos.location, lead.location])}` : null, () => routeThrough([pos.location, lead.location], 'bike'))
  const r = route.status === 'ok' ? route.data : null

  useEffect(() => {
    if (!map) return
    map.clearMarkers('lm:')
    for (const g of groups) map.addMarker({ id: `lm:g:${g.id}`, location: g.location, kind: 'pin', colour: MARKER_COLOURS.group, title: `${g.name} – group meeting point` })
    map.addMarker({ id: 'lm:lead', location: lead.location, kind: 'pin', colour: STAGE_META[lead.stage].colour, label: lead.name, title: `${lead.name} – prospect's home`, selected: true })
    map.addMarker({ id: 'lm:me', location: pos.location, kind: 'you', title: pos.simulated ? 'Your simulated demo position – not live GPS' : 'You' })
  }, [map, lead, pos])

  useEffect(() => {
    if (!map || immersive) return
    if (r) map.showRoutes([r], { fit: true, endpoints: false, padding: 48 })
    else {
      map.clearRoutes()
      map.flyTo({ center: lead.location, zoom: 14 })
    }
  }, [map, r, immersive, lead.location])

  return (
    <div className="space-y-2">
      <div className="relative h-[380px] overflow-hidden rounded-card border border-line lg:h-[520px]">
        <div className="absolute inset-0">
          <div ref={containerRef} className="h-full w-full" aria-label="Prospect location map" />
        </div>
        <MapStatusOverlay status={status} />
        {status.state === 'ready' && !immersive && (
          <MapViewControls map={map} className="absolute right-3 top-3 z-10">
            {r && (
              <button type="button" onClick={() => setImmersive(true)} className="flex items-center gap-1.5 rounded-xl border border-brand-500 bg-brand-50 px-3 py-2 text-xs font-semibold text-brand-700 shadow-card hover:bg-brand-100">
                <View className="size-3.5" aria-hidden /> Immersive 3D route view
              </button>
            )}
          </MapViewControls>
        )}
        {immersive && r && map && <ImmersiveRoute map={map} route={r} onExit={() => setImmersive(false)} insets={() => ({ bottom: 200, top: 40 })} />}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {r ? (
          <p>
            <Navigation className="mr-1 inline size-4 text-brand-600" aria-hidden />
            <span className="font-semibold">{formatKm(r.distanceM)} · {formatDuration(r.durationS)}</span> by road on a two-wheeler from {pos.simulated ? 'your simulated demo position' : 'your location'} · Mappls World Routing
          </p>
        ) : (
          <Button variant="secondary" onClick={() => setWantRoute(true)} disabled={route.status === 'loading'}>
            {route.status === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Navigation className="size-4" aria-hidden />} Route by road
          </Button>
        )}
        <Link to={`/map`} className="inline-flex items-center gap-1 text-brand-700 hover:underline"><MapPin className="size-4" aria-hidden /> Customer map</Link>
      </div>
      {route.status === 'error' && <ApiErrorNotice compact error={route.error} onRetry={route.retry} />}
    </div>
  )
}
