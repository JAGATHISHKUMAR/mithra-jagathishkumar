import type { Route } from '@mapplsworld/sdk'
import { CalendarClock, Loader2, MapPin, Navigation, Phone, Users, X } from 'lucide-react'
import { Link } from 'react-router'
import { ApiErrorNotice } from '../../../components/ui/ApiErrorNotice'
import { Button } from '../../../components/ui/Button'
import type { AsyncState } from '../../../hooks/useAsync'
import { StatusPill } from '../../../components/ui/StatusPill'
import { getGroup, getOfficer, isOpen, isOverdue, nextFollowUp, TASK_TYPE_LABEL } from '../../../data/selectors'
import { TaskActions } from '../../tasks/TaskActions'
import { useTasks } from '../../tasks/useTasks'
import type { Customer, GroupMeeting, LatLng, Task, VisitStatus } from '../../../types'
import { relativeDay, today } from '../../../utils/date'
import { formatDuration, formatINR, formatKm } from '../../../utils/format'
import { haversineMeters } from '../../../utils/geo'

export type Selection = { kind: 'customer'; customer: Customer; status: VisitStatus } | { kind: 'group'; group: GroupMeeting }

type Props = {
  selection: Selection
  from: { location: LatLng; simulated: boolean } | null
  onClose: () => void
  /** Road route to this place, once asked for. */
  route: (AsyncState<Route> & { retry: () => void }) | null
  onNavigate: () => void
  onClearRoute: () => void
  /** Narrow screens with a route shown: a one-line bar instead of the full sheet. */
  compact?: boolean
  onExpand?: () => void
}

function Row({ icon: Icon, children }: { icon: typeof MapPin; children: React.ReactNode }) {
  return (
    <p className="flex gap-2 text-sm text-ink-700">
      <Icon className="mt-0.5 size-4 shrink-0 text-ink-300" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  )
}

export function DetailPanel({ selection, from, onClose, route, onNavigate, onClearRoute, compact, onExpand }: Props) {
  const { tasks } = useTasks()
  const name = selection.kind === 'customer' ? selection.customer.name : selection.group.name
  if (compact && route?.status === 'ok') {
    return (
      <section aria-label="Selected location" className="absolute inset-x-3 bottom-3 z-20 flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 shadow-card">
        <Navigation className="size-5 shrink-0 text-brand-700" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{name}</p>
          <p className="truncate text-xs text-ink-700">
            <span className="font-semibold">{formatKm(route.data.distanceM)} · {formatDuration(route.data.durationS)}</span> by road, two-wheeler
          </p>
        </div>
        <button onClick={onExpand} className="rounded-lg border border-line px-2.5 py-1.5 text-xs font-medium hover:bg-canvas">Details</button>
        <button onClick={onClearRoute} className="rounded-lg px-2 py-1.5 text-xs font-medium text-ink-500 hover:bg-canvas">Clear</button>
      </section>
    )
  }
  const loc = selection.kind === 'customer' ? selection.customer.location : selection.group.location
  // The task this visit would act on: the customer's/group's earliest open task, else today's completed one (to allow Reopen).
  const ofSelection = tasks.filter((t) => (selection.kind === 'customer' ? t.customerId === selection.customer.id : t.groupId === selection.group.id))
  const actionable =
    ofSelection.filter(isOpen).sort((a, b) => (a.dueDate + a.dueTime).localeCompare(b.dueDate + b.dueTime))[0] ??
    ofSelection.find((t) => t.status === 'completed' && t.dueDate === today())
  const dist = from ? haversineMeters(from.location, loc) : null

  return (
    <section
      aria-label="Selected location"
      className="absolute inset-x-0 bottom-0 z-20 max-h-[60%] overflow-y-auto rounded-t-2xl border border-line bg-surface p-5 shadow-card lg:inset-x-auto lg:right-4 lg:top-4 lg:bottom-auto lg:max-h-[calc(100%-2rem)] lg:w-96 lg:rounded-card"
    >
      <button onClick={onClose} className="absolute right-3 top-3 rounded-lg p-1.5 text-ink-500 hover:bg-canvas" aria-label="Close details">
        <X className="size-5" />
      </button>

      {selection.kind === 'customer' ? (
        <CustomerBody selection={selection} tasks={tasks} />
      ) : (
        <>
          <p className="text-xs font-medium uppercase tracking-wider text-status-group">Group meeting</p>
          <h2 className="mt-1 pr-8 text-lg font-semibold">{selection.group.name}</h2>
          <p className="text-xs text-ink-500">{selection.group.id}</p>
          <div className="mt-4 space-y-2">
            <Row icon={MapPin}>{selection.group.address}</Row>
            <Row icon={CalendarClock}>Every {selection.group.meetingDay}, {selection.group.meetingTime}</Row>
            <Row icon={Users}>Officer: {getOfficer(selection.group.officerId)?.name}</Row>
          </div>
        </>
      )}

      {actionable && (
        <div className="mt-4 rounded-xl border border-line p-3">
          <p className="text-xs font-medium text-ink-500">
            {TASK_TYPE_LABEL[actionable.type]} · {relativeDay(actionable.dueDate)} {actionable.dueTime}
            {isOverdue(actionable) && <span className="text-status-overdue"> · overdue</span>}
            {actionable.status === 'in-progress' && <span className="text-status-progress"> · in progress</span>}
            {actionable.status === 'completed' && <span className="text-status-completed"> · completed</span>}
          </p>
          <div className="mt-2"><TaskActions task={actionable} /></div>
        </div>
      )}

      <div className="mt-4 rounded-xl bg-canvas p-3 text-sm">
        {route?.status === 'ok' ? (
          <>
            <p>
              <span className="font-semibold">{formatKm(route.data.distanceM)}</span> · <span className="font-semibold">{formatDuration(route.data.durationS)}</span>{' '}
              <span className="text-ink-500">by road, two-wheeler</span>
            </p>
            <p className="text-xs text-ink-500">
              From {from?.simulated ? 'your simulated demo position' : 'your current location'} · Mappls World Routing{route.data.trafficEstimated ? ', typical traffic' : ', live traffic'}
            </p>
          </>
        ) : dist !== null ? (
          <>
            <p><span className="font-semibold">{formatKm(dist)}</span> <span className="text-ink-500">approx. straight-line</span></p>
            <p className="text-xs text-ink-500">From {from!.simulated ? 'your simulated demo position' : 'your current device location'}. Tap Route for the road distance.</p>
          </>
        ) : (
          <p className="text-ink-500">Distance unavailable: no reference location.</p>
        )}
      </div>
      {route?.status === 'error' && <div className="mt-3"><ApiErrorNotice compact error={route.error} onRetry={route.retry} /></div>}

      <div className="mt-4 flex flex-wrap gap-2">
        {route?.status === 'ok' ? (
          <Button variant="secondary" onClick={onClearRoute}>Clear route</Button>
        ) : (
          <Button onClick={onNavigate} disabled={route?.status === 'loading' || !from}>
            {route?.status === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Navigation className="size-4" aria-hidden />}
            {route?.status === 'loading' ? 'Finding road route…' : 'Route by road'}
          </Button>
        )}
      </div>
    </section>
  )
}

function CustomerBody({ selection, tasks }: { selection: Extract<Selection, { kind: 'customer' }>; tasks: Task[] }) {
  const c = selection.customer
  const group = getGroup(c.groupId)
  const next = nextFollowUp(c.id, tasks)
  return (
    <>
      <div className="flex items-center gap-2 pr-8">
        <h2 className="text-lg font-semibold">{c.name}</h2>
        <StatusPill status={selection.status} />
      </div>
      <p className="text-xs text-ink-500">{c.loan.loanId} · {c.locality}</p>
      <div className="mt-4 space-y-2">
        <Row icon={MapPin}>{c.address}</Row>
        <Row icon={Users}>{group?.name ?? c.groupId}</Row>
        <Row icon={Phone}>{c.phone || 'No mobile number'}{c.synthetic && <span className="text-ink-500"> (synthetic)</span>}</Row>
        {next && <Row icon={CalendarClock}>Next: {next.title.split(' – ')[0]}, {relativeDay(next.dueDate)} {next.dueTime}</Row>}
      </div>
      <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div><dt className="text-xs text-ink-500">Outstanding</dt><dd className="font-semibold tabular-nums">{formatINR(c.loan.outstanding)}</dd></div>
        <div><dt className="text-xs text-ink-500">Overdue</dt><dd className={`font-semibold tabular-nums ${c.loan.overdueAmount ? 'text-status-overdue' : ''}`}>{formatINR(c.loan.overdueAmount)}</dd></div>
      </dl>
      <Link to={`/customers/${c.id}`} className="mt-4 inline-block text-sm font-medium text-brand-700 hover:underline">Open Customer 360 →</Link>
    </>
  )
}
