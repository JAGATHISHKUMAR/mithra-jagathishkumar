import { AlarmClock, CalendarClock, CheckCircle2, ChevronRight, ListChecks, Loader2, Map as MapIcon, MapPin, PackageOpen, UsersRound } from 'lucide-react'
import { Link } from 'react-router'
import { ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { StatCard } from '../../components/ui/StatCard'
import { useAuth } from '../../services/auth/authContext'
import { useModules } from '../../services/platform/useModules'
import { ObjectIcon } from '../records/ObjectIcon'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { SampleNote, WorkListCard } from './WorkParts'
import { bucketOf, dueText, useWork, workLink, type WorkList } from './workApi'
import { WorkDayCard } from '../people/WorkDayCard'
import { NudgesCard } from './NudgesCard'

const greeting = () => {
  const h = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(new Date()))
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}

const longDate = (iso: string) => new Intl.DateTimeFormat('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

export function WorkLoading() {
  return (
    <p role="status" className="flex items-center gap-2 py-10 text-sm text-ink-500">
      <Loader2 className="size-4 animate-spin" aria-hidden /> Loading work…
    </p>
  )
}

/** For admins and managers who are not on the field team themselves, and for organisations with no field module yet. */
export function NoPersonalWork({ list }: { list: WorkList }) {
  const auth = useAuth()
  if (list.objects.length === 0)
    return (
      <Card>
        <EmptyState icon={PackageOpen} title="No field work set up yet">
          <p>Field work comes from your organisation’s modules: tasks, orders, deliveries, inspections and more. {auth.canConfigure ? 'Install a module to start.' : 'Your org admin installs them.'}</p>
          {auth.canConfigure && <ButtonLink to="/studio/templates" className="mt-4">Open modules</ButtonLink>}
        </EmptyState>
      </Card>
    )
  return (
    <Card>
      <EmptyState icon={UsersRound} title="You are not on the field team">
        <p>Work here is assigned to field-team members. Your account is not linked to one, so you have no work of your own.</p>
        {auth.canManage && <ButtonLink to="/team" className="mt-4">See your team’s work</ButtonLink>}
      </EmptyState>
    </Card>
  )
}

/** The field app's home: what to do today, across every module the organisation runs. */
export function TodayPage() {
  const { user, mode } = useAuth()
  const { bfsi } = useModules()
  const { list, error, reload } = useWork('me')
  const first = (user?.name ?? '').split(/\s+/)[0]

  return (
    <Page>
      <PageTitle
        title={`${greeting()}${first ? `, ${first}` : ''}`}
        subtitle={list ? longDate(list.today) : user?.org?.name}
        // On a phone the bottom bar already has My work and Map.
        actions={list?.person ? (
          <div className="hidden gap-2 lg:flex">
            <ButtonLink to="/work" variant="secondary"><ListChecks className="size-4" aria-hidden /> All my work</ButtonLink>
            <ButtonLink to="/work/map" variant="secondary"><MapIcon className="size-4" aria-hidden /> Map</ButtonLink>
          </div>
        ) : undefined}
      />
      {mode === 'signed-in' && <WorkDayCard />}
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : !list ? <WorkLoading /> : !list.person ? <NoPersonalWork list={list} /> : <Today list={list} />}
      {bfsi && (
        <Card className="mt-6 p-4">
          <h2 className="text-sm font-semibold">Microfinance tools</h2>
          <p className="mt-0.5 text-xs text-ink-500">From the BFSI Field Collection module.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[
              ['/customers', 'Customers'],
              ['/planner', 'Visit planner'],
              ['/sourcing', 'Sourcing'],
              ['/voice', 'Voice report'],
            ].map(([to, label]) => (
              <Link key={to} to={to} className="rounded-lg border border-line px-3 py-1.5 text-sm font-medium text-ink-700 hover:bg-canvas">{label}</Link>
            ))}
          </div>
        </Card>
      )}
    </Page>
  )
}

function Today({ list }: { list: WorkList }) {
  const { items, today } = list
  const by = (b: ReturnType<typeof bucketOf>) => items.filter((w) => bucketOf(w, today) === b)
  const overdue = by('overdue')
  const dueToday = by('today')
  const done = by('done')
  const upcoming = by('upcoming')
  const next = overdue[0] ?? dueToday[0]
  const planned = dueToday.length + done.length

  return (
    <>
      <SampleNote items={items} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Overdue" value={overdue.length} icon={AlarmClock} tone="overdue" />
        <StatCard label="Due today" value={dueToday.length} icon={CalendarClock} tone="pending" />
        <StatCard label="Done today" value={done.length} icon={CheckCircle2} tone="completed" hint={planned ? `${done.length} of ${planned} planned` : undefined} />
        <StatCard label="Coming up" value={upcoming.length} icon={ListChecks} hint={upcoming.length ? 'later this week and after' : undefined} />
      </div>

      {next ? (
        <Card className="mt-4 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-ink-500">Next up</p>
          <div className="mt-2 flex items-start gap-3">
            <ObjectIcon icon={next.app?.icon} color={next.app?.color} />
            <div className="min-w-0 flex-1">
              <p className="font-semibold">{next.title}</p>
              <p className="text-sm text-ink-500">
                <span className="capitalize">{next.noun}</span> · <span className={next.overdue ? 'font-medium text-red-700' : ''}>{dueText(next, today)}</span>
                {next.state && ` · ${next.state.label}`}
              </p>
              <p className="mt-1 text-xs text-ink-500">{next.overdue ? 'Picked first because it is the most overdue.' : 'Picked first because it is due earliest today.'}</p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <ButtonLink to={workLink(next)}>Open <ChevronRight className="size-4" aria-hidden /></ButtonLink>
            {next.location && <ButtonLink to={`/work/map?focus=${next.object}:${next.id}`} variant="secondary"><MapPin className="size-4" aria-hidden /> On the map</ButtonLink>}
          </div>
        </Card>
      ) : (
        <Card className="mt-4">
          <EmptyState icon={CheckCircle2} title={done.length ? 'All done for today' : 'Nothing due today'}>
            <p>{upcoming.length ? `${upcoming.length} coming up later.` : 'No open work is assigned to you.'}</p>
          </EmptyState>
        </Card>
      )}

      <NudgesCard scope="me" className="mt-4" />

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {overdue.length > 0 && <WorkListCard title="Overdue" items={overdue} today={today} />}
        <WorkListCard title="Due today" items={dueToday} today={today} empty="Nothing else due today." />
        {done.length > 0 && <WorkListCard title="Done today" items={done} today={today} />}
      </div>
    </>
  )
}
