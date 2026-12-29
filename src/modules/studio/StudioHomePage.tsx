import { AlarmClock, ArrowRight, CheckCircle2, GitPullRequestArrow, ListChecks, Rocket, UserX, UsersRound } from 'lucide-react'
import { Link } from 'react-router'
import { useEffect, useState } from 'react'
import { ButtonLink } from '../../components/ui/Button'
import { useSetupStatus } from './setupStatus'
import { Card } from '../../components/ui/Card'
import { StatCard } from '../../components/ui/StatCard'
import { papi } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { formatDateTime } from '../records/formatText'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'

type Business = { field_team: number; started_today: number; open_work: number; overdue: number; unassigned: number; done_this_month: number }
type Stats = { snapshot_seq: number; published_at: string; objects: number; fields: number; apps: number; records: number; open_changesets: number; team_members?: number; people?: number; actor: { id: string; name: string }; business?: Business }

export function StudioHomePage() {
  const { snap } = useMetadata()
  const [stats, setStats] = useState<Stats | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Stats>('/platform/stats', { signal: ctrl.signal }).then((s) => { setStats(s); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [attempt, snap?.seq])

  const b = stats?.business
  const v = (n: number | undefined) => (n === undefined ? '–' : n)
  return (
    <Page wide>
      <PageTitle title="Overview" subtitle="How your field team is doing, and what to set up next." />
      {error ? <div className="mb-5"><PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /></div> : null}
      <SetupCard />
      <h2 className="mb-2 mt-6 text-sm font-semibold text-ink-700">Today</h2>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Started their day" value={b ? `${b.started_today} of ${b.field_team}` : '–'} icon={UsersRound} />
        <StatCard label="Open work" value={v(b?.open_work)} icon={ListChecks} />
        <StatCard label="Overdue" value={v(b?.overdue)} icon={AlarmClock} tone={b?.overdue ? 'overdue' : 'brand'} />
        <StatCard label="Nobody assigned" value={v(b?.unassigned)} icon={UserX} tone={b?.unassigned ? 'pending' : 'brand'} />
        <StatCard label="Done this month" value={v(b?.done_this_month)} icon={CheckCircle2} tone="completed" />
      </div>
      <p className="mt-2 text-sm">
        <Link to="/team" className="font-medium text-brand-700 hover:underline">Open the team view</Link>
        {b?.unassigned ? <> · <Link to="/team/assign" className="font-medium text-brand-700 hover:underline">Assign waiting work</Link></> : null}
      </p>
      {stats && stats.open_changesets > 0 && (
        <Card className="mt-6 flex flex-wrap items-center gap-3 p-4">
          <GitPullRequestArrow className="size-5 shrink-0 text-status-pending" aria-hidden />
          <p className="min-w-56 flex-1 text-sm text-ink-900">{stats.open_changesets === 1 ? '1 change is' : `${stats.open_changesets} changes are`} saved but not published yet. Your team sees them only after you publish.</p>
          <ButtonLink to="/studio/changesets" variant="secondary">Review and publish</ButtonLink>
        </Card>
      )}
      <p className="mt-8 text-xs text-ink-500">
        {stats ? (stats.snapshot_seq > 0 ? <>Your setup: {stats.objects} record types, {stats.fields} fields, {stats.records} records. Last published {formatDateTime(stats.published_at)}.</> : 'Nothing published yet.') : null}
      </p>
    </Page>
  )
}

/** Where setup stands, and the next step with its reason; the steps themselves are on Admin → Setup. */
function SetupCard() {
  const { status } = useSetupStatus()
  // Once setup is done the card goes away: Setup stays in the menu.
  if (!status || !status.next) return null
  const steps = [status.done.industry, status.done.team && status.done.people, status.done.clients, status.done.automations, status.done.go_live]
  const done = steps.filter(Boolean).length
  return (
    <Card className="flex flex-wrap items-center gap-4 p-5">
      <Rocket className="size-8 shrink-0 text-brand-700" aria-hidden />
      <div className="min-w-56 flex-1">
        <h2 className="font-semibold text-ink-900">{status.next ? 'Continue setup' : 'Setup is done'} <span className="font-normal text-ink-500">· {done} of {steps.length} steps</span></h2>
        <p className="mt-0.5 text-sm text-ink-700">{status.next ? `Next: ${status.next.reason}` : 'Your team can start work. Add people or import clients from Setup at any time.'}</p>
      </div>
      <ButtonLink to="/studio/setup" variant={status.next ? 'primary' : 'secondary'}>{status.next ? 'Continue setup' : 'Open Setup'} <ArrowRight className="size-4" aria-hidden /></ButtonLink>
    </Card>
  )
}
