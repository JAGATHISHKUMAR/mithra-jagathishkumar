import { ArrowLeft, Map, UserX, UserPlus } from 'lucide-react'
import type { ReactNode } from 'react'
import { Link, useParams } from 'react-router'
import { ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { StatusPill } from '../../components/ui/StatusPill'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { dataSource } from '../../data/demo'
import { customerVisitStatus, getBranch, getCustomer, getGroup, getOfficer, nextFollowUp, tasksForCustomer, visitsForCustomer } from '../../data/selectors'
import { TaskCard } from '../tasks/TaskCard'
import { AddressCheck } from './AddressCheck'
import { useTasks } from '../tasks/useTasks'
import { formatDay, relativeDay } from '../../utils/date'
import { formatINR } from '../../utils/format'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className="mt-0.5 text-sm font-medium">{children}</dd>
    </div>
  )
}

export function Customer360Page() {
  const { id = '' } = useParams()
  const { tasks, visits: allVisits } = useTasks()
  const c = getCustomer(id)
  if (!c) {
    return (
      <div className="page-left max-w-3xl p-4 lg:p-8">
        <Card><EmptyState as="h1" icon={UserX} title="Customer not found">No customer with ID “{id}”. <Link className="text-brand-700 underline" to="/customers">Back to customers</Link></EmptyState></Card>
      </div>
    )
  }
  const visits = visitsForCustomer(c.id, allVisits)
  const next = nextFollowUp(c.id, tasks)
  const customerTasks = tasksForCustomer(c.id, tasks)
  const l = c.loan

  return (
    <div className="page-left max-w-5xl space-y-6 p-4 lg:p-8">
      <Link to="/customers" className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-900"><ArrowLeft className="size-4" /> Customers</Link>
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight">{c.name}</h1>
            <StatusPill status={customerVisitStatus(c.id, tasks)} />
          </div>
          <p className="text-sm text-ink-500">{c.loan.loanId} · {c.locality}</p>
          <SyntheticBadge className="mt-2" />
        </div>
        <div className="flex flex-wrap gap-2">
          <ButtonLink variant="secondary" to={`/sourcing/new?ref=${c.id}`}><UserPlus className="size-4" aria-hidden /> Add a referral</ButtonLink>
          <ButtonLink variant="secondary" to={`/map?focus=${c.id}`}><Map className="size-4" /> Show on map</ButtonLink>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <SectionHeader title="Profile" />
          <dl className="grid grid-cols-2 gap-4">
            <Field label="Phone">{c.phone}</Field>
            <Field label="Branch">{getBranch(c.branchId)?.name}</Field>
            <Field label="Group">{getGroup(c.groupId)?.name}</Field>
            <Field label="Field officer">{getOfficer(c.officerId)?.name}</Field>
            <div className="col-span-2"><Field label="Address">{c.address}</Field></div>
            <Field label="Latitude, longitude"><span className="tabular-nums">{c.location.lat.toFixed(4)}, {c.location.lng.toFixed(4)}</span></Field>
            <Field label="Next follow-up">{next ? `${relativeDay(next.dueDate)} ${next.dueTime}` : 'None scheduled'}</Field>
          </dl>
          <div className="mt-4 border-t border-line pt-4"><AddressCheck customer={c} /></div>
        </Card>
        <Card className="p-5">
          <SectionHeader title="Loan" subtitle={`${l.loanId} · ${l.product}`} />
          <dl className="grid grid-cols-2 gap-4">
            <Field label="Disbursed">{formatINR(l.disbursedAmount)}</Field>
            <Field label="Disbursed on">{l.disbursedOn ? formatDay(l.disbursedOn) : 'Not recorded'}</Field>
            <Field label="Instalment">{formatINR(l.instalment)} · {l.frequency}</Field>
            <Field label="Outstanding">{formatINR(l.outstanding)}</Field>
            <Field label="Overdue amount"><span className={l.overdueAmount ? 'text-status-overdue' : ''}>{formatINR(l.overdueAmount)}</span></Field>
            <Field label="Days past due">{l.daysPastDue}</Field>
          </dl>
        </Card>
      </div>

      <Card className="p-5">
        <SectionHeader title="Tasks" subtitle="Newest first" />
        {customerTasks.length === 0 ? (
          <p className="text-sm text-ink-500">No tasks for this customer.</p>
        ) : (
          <div className="-my-4 divide-y divide-line">{customerTasks.map((t) => <TaskCard key={t.id} task={t} showSubject={false} />)}</div>
        )}
      </Card>

      <Card className="p-5">
        <SectionHeader title="Visit history" action={<Link to={`/voice?customer=${c.id}`} className="text-sm font-medium text-brand-700 hover:underline">Record visit</Link>} />
        {visits.length === 0 ? (
          <p className="text-sm text-ink-500">No visits recorded yet.</p>
        ) : (
          <ol className="space-y-4">
            {visits.map((v) => (
              <li key={v.id} className="border-l-2 border-brand-100 pl-4">
                <p className="text-sm font-medium">{v.outcome}{v.amountCollected > 0 && ` · ${formatINR(v.amountCollected)}`}</p>
                <p className="text-xs text-ink-500">
                  {relativeDay(v.date)} · {getOfficer(v.officerId)?.name}
                  {!v.synthetic && <span className="ml-1 rounded bg-brand-50 px-1.5 py-0.5 font-medium text-brand-700">{dataSource === 'platform' ? 'Officer report' : 'Recorded on this device'}</span>}
                </p>
                {v.promiseToPay && (
                  <p className="mt-1 text-sm text-ink-700">Promised {v.promiseToPay.amount != null ? formatINR(v.promiseToPay.amount) : 'payment'} by {formatDay(v.promiseToPay.date)}</p>
                )}
                {v.customerFeedback && <p className="mt-1 text-sm text-ink-700">Customer said: {v.customerFeedback}</p>}
                {v.remarks && <p className="mt-1 text-sm text-ink-700">{v.remarks}</p>}
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  )
}
