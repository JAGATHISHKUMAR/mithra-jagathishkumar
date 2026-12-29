import { AlertTriangle, CalendarCheck, CheckCircle2, ClipboardList, Info, Lightbulb, ListTodo, Users, UsersRound } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { StatCard } from '../../components/ui/StatCard'
import { SyntheticBadge } from '../../components/ui/SyntheticBadge'
import { branches, dataSource, officers } from '../../data/demo'
import { getCustomer, getOfficer } from '../../data/selectors'
import type { VisitStatus } from '../../types'
import { today } from '../../utils/date'
import { formatINR } from '../../utils/format'
import { SourcingPipelineCard } from '../sourcing/SourcingPipelineCard'
import { useTasks } from '../tasks/useTasks'
import { ManagerMap } from './ManagerMap'
import { TeamChart } from './TeamChart'
import { branchRows, managerInsights, officerRows, overview, STATUS_FILTERS, type Insight } from './teamStats'

const TONE: Record<Insight['tone'], string> = {
  overdue: 'bg-red-50 text-status-overdue',
  pending: 'bg-amber-50 text-status-pending',
  brand: 'bg-brand-50 text-brand-700',
}

export function ManagerDashboardPage() {
  const { tasks, visits } = useTasks()
  const [params, setParams] = useSearchParams()
  const [now] = useState(() => new Date())
  const day = today()

  // Filters live in the URL so a filtered view can be reloaded or shared.
  const branchId = branches.some((b) => b.id === params.get('branch')) ? params.get('branch')! : 'all'
  const officerId = officers.some((o) => o.id === params.get('officer') && (branchId === 'all' || o.branchId === branchId)) ? params.get('officer')! : 'all'
  // No `status` param = every status; an empty value = none (the user switched them all off).
  const statusParam = params.get('status')
  const statuses = useMemo(
    () => new Set<VisitStatus>(statusParam === null ? STATUS_FILTERS.map((f) => f.id) : (statusParam.split(',').filter((s) => STATUS_FILTERS.some((f) => f.id === s)) as VisitStatus[])),
    [statusParam],
  )
  const showOfficers = params.get('officers') !== '0'
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params)
    if (value === null) next.delete(key)
    else next.set(key, value)
    if (key === 'branch') next.delete('officer')
    setParams(next, { replace: true })
  }
  const toggleStatus = (s: VisitStatus) => {
    const next = new Set(statuses)
    if (next.has(s)) next.delete(s)
    else next.add(s)
    setParam('status', next.size === STATUS_FILTERS.length ? null : [...next].join(','))
  }

  const rows = useMemo(() => officerRows(branchId, tasks, visits, day), [branchId, tasks, visits, day])
  const o = overview(rows)
  const insights = useMemo(() => managerInsights(rows, tasks, day), [rows, tasks, day])
  const perBranch = useMemo(() => branchRows(tasks, visits, day), [tasks, visits, day])
  const reportsToday = visits
    .filter((v) => v.date === day && rows.some((r) => r.officer.id === v.officerId))
    .slice(0, 8)

  return (
    <div className="page-left max-w-7xl space-y-6 p-4 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-ink-500">{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })} · today’s work</p>
          <h1 className="text-2xl font-semibold tracking-tight lg:text-3xl">Branch dashboard</h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SyntheticBadge />
          <label className="flex items-center gap-2 text-sm text-ink-700">
            Branch
            <select value={branchId} onChange={(e) => setParam('branch', e.target.value === 'all' ? null : e.target.value)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm">
              <option value="all">All branches ({branches.length})</option>
              {branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
        </div>
      </header>

      {/* Operational overview */}
      <section aria-labelledby="overview-h">
        <h2 id="overview-h" className="sr-only">Operational overview</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
          <StatCard label="Field officers" value={o.officers} icon={Users} />
          <StatCard label="Visits assigned today" value={o.assigned} icon={ListTodo} />
          <StatCard label="Completed" value={o.completed} icon={CheckCircle2} tone="completed" hint={o.assigned ? `${Math.round((o.completed / o.assigned) * 100)}% of today` : undefined} />
          <StatCard label="Pending" value={o.pending} icon={AlertTriangle} tone={o.overdue ? 'overdue' : 'pending'} hint={`not done yet${o.overdue ? ` · ${o.overdue} overdue` : ''}`} />
          <StatCard label="Group meetings" value={o.groupMeetings} icon={UsersRound} tone="group" />
          <StatCard label="Follow-ups" value={o.followUps} icon={CalendarCheck} />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Team activity */}
        <Card className="min-w-0 p-5 lg:col-span-2">
          <SectionHeader title="Team activity" subtitle="Today’s tasks per officer (due today plus overdue). Select an officer to show them on the map." />
          <TeamChart rows={rows} selected={officerId === 'all' ? null : officerId} onSelect={(id) => setParam('officer', officerId === id ? null : id)} />

          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <caption className="sr-only">Officer-wise performance today</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs font-medium text-ink-500">
                  <th scope="col" className="py-2 pr-3 font-medium">Officer</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Assigned</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Completed</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Not started</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">In progress</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Overdue</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Upcoming</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Reports</th>
                  <th scope="col" className="py-2 pl-2 text-right font-medium">Collected</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {rows.map((r) => (
                  <tr key={r.officer.id} className="border-b border-line last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">
                      {r.officer.name}
                      <span className="block text-xs font-normal text-ink-500">{r.officer.zone}</span>
                    </th>
                    <td className="px-2 text-right">{r.assigned}</td>
                    <td className="px-2 text-right">{r.breakdown.completed}</td>
                    <td className="px-2 text-right">{r.breakdown.pending}</td>
                    <td className="px-2 text-right">{r.breakdown.inProgress}</td>
                    <td className={`px-2 text-right ${r.breakdown.overdue ? 'font-semibold text-status-overdue' : ''}`}>{r.breakdown.overdue}</td>
                    <td className="px-2 text-right">{r.upcoming}</td>
                    <td className="px-2 text-right">{r.reportsToday}</td>
                    <td className="pl-2 text-right">{r.collectedToday ? formatINR(r.collectedToday) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-2 text-xs text-ink-500">Upcoming: open tasks after today. Reports and amounts collected come from today’s visit records.</p>
        </Card>

        {/* Insights */}
        <Card className="min-w-0 p-5">
          <SectionHeader title="Operational insights" subtitle="Rule-based; each shows the rule behind it" />
          <ul className="space-y-3">
            {insights.map((i) => (
              <li key={i.id} className="flex gap-3">
                <span className={`mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg ${TONE[i.tone]}`}>
                  {i.tone === 'brand' ? <Lightbulb className="size-4" aria-hidden /> : <AlertTriangle className="size-4" aria-hidden />}
                </span>
                <div className="min-w-0 text-sm">
                  <p className="text-ink-900">{i.text}</p>
                  <p className="mt-0.5 flex items-start gap-1 text-xs text-ink-500"><Info className="mt-0.5 size-3 shrink-0" aria-hidden /> {i.basis}</p>
                  {i.officerId && (
                    <button onClick={() => setParam('officer', i.officerId!)} className="mt-1 text-xs font-medium text-brand-700 hover:underline">
                      Show {getOfficer(i.officerId)?.name.split(' ')[0]} on the map
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      {/* Geospatial monitoring */}
      <Card className="p-5" role="region" aria-labelledby="map-h">
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="map-h" className="text-base font-semibold text-ink-900">Field map</h2>
            <p className="text-sm text-ink-500">Customers by visit status, officers’ last reported positions and the branch · Mappls World</p>
          </div>
        </div>
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-ink-700">
            Officer
            <select value={officerId} onChange={(e) => setParam('officer', e.target.value === 'all' ? null : e.target.value)} className="rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm">
              <option value="all">All officers</option>
              {officers.filter((x) => branchId === 'all' || x.branchId === branchId).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <div className="flex flex-wrap gap-1 rounded-xl border border-line bg-surface p-1" role="group" aria-label="Filter by visit status">
            {STATUS_FILTERS.map((f) => (
              <button key={f.id} onClick={() => toggleStatus(f.id)} aria-pressed={statuses.has(f.id)} className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium hover:bg-canvas ${statuses.has(f.id) ? 'text-ink-900' : 'text-ink-300 line-through'}`}>
                <span className="size-2.5 rounded-full" style={{ background: f.colour, opacity: statuses.has(f.id) ? 1 : 0.35 }} aria-hidden />
                {f.label}
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-xs font-medium text-ink-700">
            <input type="checkbox" checked={showOfficers} onChange={(e) => setParam('officers', e.target.checked ? null : '0')} className="size-4 accent-brand-600" />
            Officer positions
          </label>
          {(officerId !== 'all' || statusParam !== null || !showOfficers) && (
            <button onClick={() => setParams(branchId === 'all' ? {} : { branch: branchId }, { replace: true })} className="text-xs font-medium text-brand-700 hover:underline">
              Clear map filters
            </button>
          )}
        </div>
        <ManagerMap tasks={tasks} rows={rows} branchId={branchId} officerId={officerId} statuses={statuses} showOfficers={showOfficers} />
      </Card>

      <SourcingPipelineCard officerId={officerId === 'all' ? null : officerId} />

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Branch-wise activity */}
        <Card className="min-w-0 p-5 lg:col-span-2">
          <SectionHeader title="Branch-wise activity" subtitle={branches.length === 1 ? 'The demo data has one branch.' : undefined} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <caption className="sr-only">Activity per branch today</caption>
              <thead>
                <tr className="border-b border-line text-left text-xs text-ink-500">
                  <th scope="col" className="py-2 pr-3 font-medium">Branch</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Officers</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Customers</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Assigned</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Completed</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Pending</th>
                  <th scope="col" className="px-2 py-2 text-right font-medium">Overdue</th>
                  <th scope="col" className="py-2 pl-2 text-right font-medium">Collected</th>
                </tr>
              </thead>
              <tbody className="tabular-nums">
                {perBranch.map((b) => (
                  <tr key={b.branch.id} className="border-b border-line last:border-0">
                    <th scope="row" className="py-2 pr-3 text-left font-medium">{b.branch.name}<span className="block text-xs font-normal text-ink-500">{b.branch.code}</span></th>
                    <td className="px-2 text-right">{b.officers}</td>
                    <td className="px-2 text-right">{b.customers}</td>
                    <td className="px-2 text-right">{b.assigned}</td>
                    <td className="px-2 text-right">{b.completed}</td>
                    <td className="px-2 text-right">{b.pending}</td>
                    <td className="px-2 text-right">{b.overdue}</td>
                    <td className="pl-2 text-right">{b.collected ? formatINR(b.collected) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Today's visit reports */}
        <Card className="min-w-0 p-5">
          <SectionHeader title="Today’s visit reports" subtitle={`${o.reports} recorded${o.collected ? ` · ${formatINR(o.collected)} collected` : ''}`} />
          {reportsToday.length === 0 ? (
            <p className="flex items-center gap-2 text-sm text-ink-500"><ClipboardList className="size-4" aria-hidden /> No visit reports recorded today yet.</p>
          ) : (
            <ul className="space-y-3">
              {reportsToday.map((v) => (
                <li key={v.id} className="text-sm">
                  <p className="font-medium">
                    <Link to={`/customers/${v.customerId}`} className="hover:underline">{getCustomer(v.customerId)?.name ?? v.customerId}</Link>
                    <span className="font-normal text-ink-500"> · {v.outcome}{v.amountCollected ? ` · ${formatINR(v.amountCollected)}` : ''}</span>
                  </p>
                  <p className="text-xs text-ink-500">
                    {getOfficer(v.officerId)?.name}
                    {!v.synthetic && (dataSource === 'platform' ? ' · officer report' : ' · recorded on this device')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  )
}
