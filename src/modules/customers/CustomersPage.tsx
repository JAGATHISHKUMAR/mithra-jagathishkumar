import { ChevronRight, Search, UserPlus, Users } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Lead } from '../../types'
import { Link } from 'react-router'
import { ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { StatusPill } from '../../components/ui/StatusPill'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID, customers } from '../../data/demo'
import { customerVisitStatus, getGroup } from '../../data/selectors'
import { formatINR } from '../../utils/format'
import { StagePill } from '../sourcing/form'
import { useLeads } from '../sourcing/useLeads'
import { useTasks } from '../tasks/useTasks'

export function CustomersPage() {
  const { tasks } = useTasks()
  const { leads } = useLeads()
  const [q, setQ] = useState('')
  const [mineOnly, setMineOnly] = useState(true)
  const list = useMemo(() => {
    const term = q.trim().toLowerCase()
    return customers
      .filter((c) => !mineOnly || c.officerId === CURRENT_OFFICER_ID)
      .filter((c) => !term || [c.name, c.id, c.locality, c.loan.loanId].some((v) => v.toLowerCase().includes(term)))
  }, [q, mineOnly])

  return (
    <div className="page-left max-w-5xl space-y-4 p-4 lg:p-8">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">Customers</h1>
        <div className="flex flex-wrap items-center gap-2">
          <SyntheticBadge />
          <ButtonLink to="/sourcing/new"><UserPlus className="size-4" aria-hidden /> New customer</ButtonLink>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="relative min-w-60 flex-1">
          <span className="sr-only">Search customers</span>
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-300" aria-hidden />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, ID, locality or loan ID" className="w-full rounded-xl border border-line bg-surface py-2.5 pl-9 pr-3 text-sm" />
        </label>
        <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 text-sm">
          <input type="checkbox" checked={mineOnly} onChange={(e) => setMineOnly(e.target.checked)} className="accent-brand-600" />
          Only my customers
        </label>
      </div>
      <NewCustomers leads={leads.filter((l) => (!mineOnly || l.officerId === CURRENT_OFFICER_ID) && l.stage !== 'dropped')} />
      <Card>
        {list.length === 0 ? (
          <EmptyState icon={Users} title="No customers match">Try a different name, ID or locality.</EmptyState>
        ) : (
          <ul className="divide-y divide-line">
            {list.map((c) => (
              <li key={c.id}>
                <Link to={`/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3 hover:bg-canvas">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{c.name} <span className="text-xs font-normal text-ink-500">{c.loan.loanId}</span></p>
                    <p className="truncate text-xs text-ink-500">{c.locality} · {getGroup(c.groupId)?.name}</p>
                  </div>
                  <span className="hidden text-sm tabular-nums text-ink-700 sm:block">{formatINR(c.loan.outstanding)}</span>
                  <StatusPill status={customerVisitStatus(c.id, tasks)} />
                  <ChevronRight className="size-4 text-ink-300" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}

/** Prospects and applications: customers being added, shown above the existing ones. */
function NewCustomers({ leads }: { leads: Lead[] }) {
  const applied = leads.filter((l) => l.stage === 'applied')
  const open = leads.filter((l) => l.stage !== 'applied')
  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3">
        <h2 className="text-sm font-semibold">
          New customers being added <span className="font-normal text-ink-500">({applied.length} application{applied.length === 1 ? '' : 's'} submitted · {open.length} open lead{open.length === 1 ? '' : 's'})</span>
        </h2>
        <div className="flex gap-3 text-sm">
          <Link to="/sourcing" className="font-medium text-brand-700 hover:underline">Sourcing pipeline</Link>
          <Link to="/sourcing/new" className="inline-flex items-center gap-1 font-medium text-brand-700 hover:underline"><UserPlus className="size-4" aria-hidden /> Add</Link>
        </div>
      </div>
      {leads.length === 0 ? (
        <p className="px-4 py-3 text-sm text-ink-500">No new customers in progress. Use “New customer” to add one.</p>
      ) : (
        <ul className="divide-y divide-line">
          {[...applied, ...open].slice(0, 6).map((l) => (
            <li key={l.id}>
              <Link to={`/sourcing/${l.id}`} className="flex items-center gap-3 px-4 py-2.5 hover:bg-canvas">
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-medium">{l.name} <StagePill stage={l.stage} /></p>
                  <p className="truncate text-xs text-ink-500">{l.locality}{l.application ? ` · ${formatINR(l.application.loan.amount)} requested` : ''}</p>
                </div>
                <ChevronRight className="size-4 text-ink-300" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  )
}
