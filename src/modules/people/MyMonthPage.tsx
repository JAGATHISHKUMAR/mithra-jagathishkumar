import { CalendarDays, Clock, Loader2, ReceiptIndianRupee, Route, Wallet } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Card } from '../../components/ui/Card'
import { StatCard } from '../../components/ui/StatCard'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { papi } from '../../services/platform/api'
import type { DayView, Incentives, Summary } from '../../services/people/peopleApi'
import { istTime, rupees } from '../../../shared/people'
import { monthName, shortDate } from './format'
import { MonthPicker, StatementBadge, StatementLines } from './IncentiveParts'
import { MyQuestions, WhatIf } from './IncentiveExtras'

/** The field person's month: days on duty, distance, claims and incentives. */
export function MyMonthPage() {
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<{ month: string; summary: Summary; incentives: Incentives; days: DayView[] } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const asked = params.get('month')
  // No month in the address: the server's current month.
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : null

  useEffect(() => {
    const ctrl = new AbortController()
    const q = month ? `?month=${month}` : ''
    Promise.all([
      papi<Summary>(`/people/summary${q}`, { signal: ctrl.signal }),
      papi<Incentives>(`/people/incentives${q}`, { signal: ctrl.signal }),
    ])
      .then(async ([summary, incentives]) => {
        const m = incentives.month
        const last = m === incentives.current ? summary.today : new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).toISOString().slice(0, 10)
        const days = await papi<{ days: DayView[] }>(`/people/days?from=${m}-01&to=${last}`, { signal: ctrl.signal })
        setData({ month: m, summary, incentives, days: days.days })
        setError(null)
      })
      .catch((e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [month])

  const s = data?.summary.me
  const claim = (k: string) => s?.claims[k]?.amount ?? 0
  const st = data?.incentives.statements[0]

  return (
    <Page>
      <PageTitle
        title="My month"
        subtitle="Your days on duty, travel, claims and incentives"
        actions={data && <MonthPicker month={data.month} current={data.incentives.current} onChange={(m) => setParams({ month: m }, { replace: true })} />}
      />
      {error ? <PlatformErrorNotice error={error} /> : !data || !s ? (
        <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading your month…</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Days on duty" value={s.days_worked} icon={CalendarDays} />
            <StatCard label="Hours on duty" value={s.duty_hours} icon={Clock} />
            <StatCard label="Km travelled" value={s.km} icon={Route} />
            <StatCard label="Incentive" value={s.incentive ? rupees(s.incentive.total) : '–'} icon={Wallet} tone="completed" hint={s.incentive?.status === 'estimate' ? 'estimate so far' : s.incentive?.status === 'approved' ? 'approved' : s.incentive?.status === 'paid' ? 'paid' : undefined} />
          </div>
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Card className="p-4">
              <SectionHeader title="Incentive" subtitle={monthName(data.month)} action={st && <StatementBadge status={st.status} />} />
              {st ? <StatementLines s={st} /> : <p className="text-sm text-ink-500">No incentive for this month.</p>}
            </Card>
            <Card className="p-4">
              <SectionHeader title="Claims" subtitle={monthName(data.month)} action={<Link to="/claims" className="text-sm font-medium text-brand-700 hover:underline">Open claims</Link>} />
              <dl className="grid grid-cols-2 gap-y-2 text-sm">
                <dt className="text-ink-500">Drafts to send</dt><dd className="text-right tabular-nums">{rupees(claim('draft') + claim('rejected'))}</dd>
                <dt className="text-ink-500">Waiting for approval</dt><dd className="text-right tabular-nums">{rupees(claim('submitted') + claim('manager_approved'))}</dd>
                <dt className="text-ink-500">Approved, to be paid</dt><dd className="text-right tabular-nums">{rupees(claim('approved'))}</dd>
                <dt className="font-medium">Paid</dt><dd className="text-right font-semibold tabular-nums">{rupees(claim('paid'))}</dd>
              </dl>
            </Card>
          </div>
          {st?.linked && (
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
              <WhatIf key={data.month} statement={st} objects={data.incentives.objects} plurals={data.incentives.plurals} />
              <MyQuestions month={data.month} />
            </div>
          )}
          <Card className="mt-4 p-4">
            <SectionHeader title="Days" subtitle="Each day from start to end, with the distance used for travel" />
            {data.days.length === 0 ? <p className="text-sm text-ink-500">No work days this month.</p> : (
              <ul className="divide-y divide-line">
                {data.days.map((d) => (
                  <li key={d.id}>
                    <Link to={`/days/${d.id}`} className="flex items-center justify-between gap-3 py-2 hover:bg-canvas">
                      <span className="text-sm"><span className="font-medium">{shortDate(d.date)}</span> <span className="text-ink-500">· {istTime(d.started_at)}–{d.ended_at ? istTime(d.ended_at) : 'on duty'} · {d.hours}</span></span>
                      <span className="text-sm tabular-nums">{d.km} km <span className="text-xs text-ink-500">{d.km_basis === 'road' ? 'road' : 'GPS'}</span></span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <p className="mt-3 flex items-center gap-1.5 text-xs text-ink-500"><ReceiptIndianRupee className="size-3.5" aria-hidden /> Travel is paid on the road distance when it could be worked out, otherwise on the GPS distance.</p>
        </>
      )}
    </Page>
  )
}
