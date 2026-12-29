import { AlertTriangle, CalendarCheck, CheckCircle2, ChevronRight, Clock, ListTodo, Map, MapPin, Mic, Navigation, Route, Sparkles, UserPlus, Users } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Card } from '../../components/ui/Card'
import { ButtonLink } from '../../components/ui/Button'
import { ProgressBar } from '../../components/ui/ProgressBar'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { StatCard } from '../../components/ui/StatCard'
import { StatusPill } from '../../components/ui/StatusPill'
import { CURRENT_OFFICER_ID, officers } from '../../data/demo'
import { useFieldData } from '../../data/fieldDataContext'
import { useAuth } from '../../services/auth/authContext'
import { getBranch, getOfficer, isOverdue, summarise, TASK_TYPE_LABEL as TYPE_LABEL, taskSubject as subjectOf, todaysTasks } from '../../data/selectors'
import { useTasks } from '../tasks/useTasks'
import { BRIEFING_SOURCE, dailyBriefing, nextBestVisit } from '../../services/ai/briefing'
import { BriefingCard } from './BriefingCard'
import { relativeDay, today } from '../../utils/date'

export function FieldDashboard() {
  const [now] = useState(() => new Date())
  const { tasks } = useTasks()
  const officer = getOfficer(CURRENT_OFFICER_ID)!
  const branch = getBranch(officer.branchId)!
  const list = todaysTasks(officer.id, tasks)
  const s = summarise(list)
  // Reference point for distances: the officer's last *simulated* reported position.
  const rec = nextBestVisit(officer.id, officer.lastReportedLocation, tasks)
  const briefing = dailyBriefing(officer.id, tasks)
  const recSubject = rec ? subjectOf(rec.task) : null
  // A manager or admin is not this officer: say whose day it is instead of greeting them by the officer's name.
  const { role } = useAuth()
  const { canChooseOfficer, setViewAs } = useFieldData()
  const viewingOther = canChooseOfficer && (role === 'org_admin' || role === 'branch_manager')

  return (
    <div className="page-left max-w-6xl space-y-6 p-4 lg:p-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-ink-500">{now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}</p>
          <h1 className="text-2xl font-semibold tracking-tight lg:text-3xl">
            {viewingOther ? `${officer.name}’s collections` : 'Collections'}
          </h1>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-ink-500">
            <MapPin className="size-4" aria-hidden /> {branch.name} · {officer.zone}
          </p>
          {viewingOther && (
            <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="dash-officer" className="text-ink-500">You are viewing the field app as</label>
              <select id="dash-officer" value={officer.id} onChange={(e) => setViewAs(e.target.value)} className="rounded-lg border border-line bg-surface px-2 py-1 text-sm font-medium">
                {officers.map((o) => (
                  <option key={o.id} value={o.id}>{o.name} ({o.id})</option>
                ))}
              </select>
            </div>
          )}
        </div>
        <ButtonLink to="/map">
          <Map className="size-4" aria-hidden /> Open customer map
        </ButtonLink>
      </header>

      <section aria-label="Today at a glance" className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <StatCard label="Assigned today" value={s.assigned} icon={ListTodo} />
        <StatCard label="Completed" value={s.completed} icon={CheckCircle2} tone="completed" />
        <StatCard label="Pending" value={s.pending} icon={Clock} tone="pending" />
        <StatCard label="Overdue" value={s.overdue} icon={AlertTriangle} tone="overdue" />
        <StatCard label="Group meetings" value={s.groupMeetings} icon={Users} tone="group" />
        <StatCard label="Follow-ups" value={s.followUps} icon={CalendarCheck} />
      </section>

      <div className="grid gap-6 lg:grid-cols-5">
        <div className="min-w-0 space-y-6 lg:col-span-3">
          <Card className="p-5">
            <ProgressBar value={s.progress} label={`Daily progress · ${s.completed} of ${s.assigned} tasks`} />
          </Card>

          <Card className="p-5">
            <SectionHeader
              title="Next recommended visit"
              subtitle={<span className="inline-flex items-center gap-1"><Sparkles className="size-3.5" aria-hidden />{BRIEFING_SOURCE}</span>}
            />
            {rec && recSubject ? (
              <div className="rounded-xl border border-brand-100 bg-brand-50/60 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-lg font-semibold">{recSubject.name}</p>
                    <p className="text-sm text-ink-500">{TYPE_LABEL[rec.task.type]} · {recSubject.place} · {relativeDay(rec.task.dueDate)} {rec.task.dueTime}</p>
                  </div>
                  <StatusPill status={isOverdue(rec.task) ? 'overdue' : rec.task.status} />
                </div>
                <p className="mt-3 text-sm text-ink-700">
                  <span className="font-medium">Why: </span>
                  {rec.reasons.join('; ')}.
                </p>
                <p className="mt-1 text-xs text-ink-500">Distance measured from your last reported position (simulated), not by road.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <ButtonLink to={`/map?focus=${rec.task.customerId ?? rec.task.groupId}`}>
                    <Navigation className="size-4" aria-hidden /> Start visit
                  </ButtonLink>
                  {recSubject.href && <ButtonLink variant="secondary" to={recSubject.href}>Customer 360</ButtonLink>}
                </div>
              </div>
            ) : (
              <p className="text-sm text-ink-500">All of today's tasks are done. Nothing to recommend.</p>
            )}
          </Card>

          <Card className="p-5">
            <SectionHeader title="Today's schedule" subtitle={`${list.length} tasks, including overdue items`} action={<Link to="/tasks" className="text-sm font-medium text-brand-700 hover:underline">All tasks</Link>} />
            <ul className="divide-y divide-line">
              {list.map((t) => {
                const sub = subjectOf(t)
                const content = (
                  <>
                    <span className="w-12 shrink-0 text-sm font-medium tabular-nums text-ink-500">{t.dueTime}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{sub.name}</p>
                      <p className="truncate text-xs text-ink-500">{TYPE_LABEL[t.type]}{sub.place && ` · ${sub.place}`}{t.dueDate !== today() ? ` · due ${relativeDay(t.dueDate)}` : ''}</p>
                    </div>
                    <StatusPill status={isOverdue(t) ? 'overdue' : t.status} />
                    {sub.href && <ChevronRight className="size-4 text-ink-300" aria-hidden />}
                  </>
                )
                return (
                  <li key={t.id}>
                    {sub.href ? (
                      <Link to={sub.href} className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-canvas">{content}</Link>
                    ) : (
                      <div className="flex items-center gap-3 py-3">{content}</div>
                    )}
                  </li>
                )
              })}
            </ul>
          </Card>
        </div>

        <div className="min-w-0 space-y-6 lg:col-span-2">
          <BriefingCard officerName={officer.name} facts={briefing} next={rec && recSubject ? { subject: recSubject.name, rec } : null} />

          <Card className="p-5">
            <SectionHeader title="Quick actions" />
            <div className="grid grid-cols-2 gap-3">
              {[
                { to: rec ? `/map?focus=${rec.task.customerId ?? rec.task.groupId}` : '/map', label: 'Start visit', icon: Navigation },
                { to: '/planner', label: 'Plan route', icon: Route },
                { to: rec?.task.customerId ? `/voice?customer=${rec.task.customerId}` : '/voice', label: 'Record visit', icon: Mic },
                { to: '/tasks', label: 'View tasks', icon: ListTodo },
                { to: '/sourcing/new', label: 'Add new customer', icon: UserPlus },
                { to: '/sourcing', label: 'Sourcing pipeline', icon: Users },
              ].map((a) => (
                <Link key={a.label} to={a.to} className="flex flex-col items-start gap-2 rounded-xl border border-line p-3 text-sm font-medium transition-colors hover:border-brand-500 hover:bg-brand-50">
                  <a.icon className="size-5 text-brand-700" aria-hidden />
                  {a.label}
                </Link>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  )
}
