import { ArrowDown, ArrowUp, CalendarRange, ChevronLeft, ChevronRight, Loader2, Route as RouteIcon, Save } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { optimiseVisits, PROFILE_LABEL, routeThrough, type TravelProfile } from '../../services/mappls/routing'
import { useAuth } from '../../services/auth/authContext'
import { papi, PlatformApiError, type RecordList } from '../../services/platform/api'
import { formatDuration, formatKm } from '../../utils/format'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { WorkTabs } from './WorkTabs'
import { WorkMap } from './WorkMap'
import { SampleNote } from './WorkParts'
import { dueText, workLink, type WorkItem } from './workApi'

type Start = { lat: number; lng: number; at: string | null; source: 'phone' | 'record' | 'sample' }
type SavedRoute = { metres: number; seconds: number; profile: TravelProfile; source: 'mappls' | 'straight_line' }
type Plan = {
  today: string
  days: string[]
  person: { id: string; name: string }
  start: Start | null
  items: WorkItem[]
  plans: Record<string, { order: string[]; route: SavedRoute | null; planned_by: string; planned_at: string }>
  objects: { object: string; noun: string; due_field: string; due_datatype: string }[]
  can_plan_others: boolean
}

const START_LABEL: Record<Start['source'], string> = { phone: 'where the phone was last seen today', record: 'the last recorded place', sample: 'a simulated place (sample data)' }
const DAY_MS = 86_400_000
const shift = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10)
const dayLabel = (iso: string, today: string) =>
  iso === today ? 'Today' : new Intl.DateTimeFormat('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))

/** Order the day's work: the saved plan first (what is still in it), then the rest by due time. */
function ordered(items: WorkItem[], saved: string[] | undefined) {
  const pos = new Map((saved ?? []).map((id, i) => [id, i]))
  return items.slice().sort((a, b) => (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999) || (a.due_time ?? '99').localeCompare(b.due_time ?? '99') || a.title.localeCompare(b.title))
}

/**
 * The planner: a person's week of work, day by day, and the order to do one day's work in. "Best order" asks
 * Mappls World for the shortest road route from where they start; the saved order is their plan for the day.
 * Work moves between days by changing its due date. Managers plan anyone's week; field users plan their own.
 */
export function PlannerPage({ team = false }: { team?: boolean }) {
  const [params, setParams] = useSearchParams()
  const person = params.get('person') ?? ''
  const from = params.get('from') ?? ''
  const [plan, setPlan] = useState<Plan | null>(null)
  const [people, setPeople] = useState<{ id: string; name: string }[]>([])
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [day, setDay] = useState<string | null>(null)
  const [draft, setDraft] = useState<{ at: string; ids: string[] } | null>(null)
  const [profile, setProfile] = useState<TravelProfile>('bike')
  const [routeAt, setRouteAt] = useState<{ at: string; status: 'idle' | 'loading' | 'error'; data?: SavedRoute; error?: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const toast = useToast()
  const { canManage } = useAuth()
  // Managers and office staff who are not on the field team have no work of their own to plan.
  const noOwnWork = !team && error instanceof PlatformApiError && error.code === 'CHOOSE_PERSON'
  const reload = useCallback(() => setAttempt((n) => n + 1), [])
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    setParams(p, { replace: true })
  }

  useEffect(() => {
    if (!team) return
    const ctrl = new AbortController()
    papi<RecordList>('/data/mw__officer?limit=500&sort=mw__name:asc', { signal: ctrl.signal }).then(
      (r) => setPeople(r.records.map((x) => ({ id: x.id, name: String(x.data.mw__name ?? x.id) }))),
      () => undefined,
    )
    return () => ctrl.abort()
  }, [team])

  const who = team ? person || people[0]?.id || '' : ''
  useEffect(() => {
    if (team && !who) return
    const ctrl = new AbortController()
    const q = new URLSearchParams()
    if (who) q.set('person', who)
    if (from) q.set('from', from)
    papi<Plan>(`/work/plan?${q}`, { signal: ctrl.signal }).then(
      (p) => {
        setPlan(p)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [team, who, from, attempt])

  const today = plan?.today ?? ''
  const open = useMemo(() => (plan?.items ?? []).filter((w) => !w.done), [plan])
  // Overdue and undated work waits in its own column until it is given a day.
  const waiting = open.filter((w) => !w.due || w.due < (plan?.days[0] ?? ''))
  const onDay = (d: string) => open.filter((w) => w.due === d)
  const selected = day && plan?.days.includes(day) ? day : (plan?.days.find((d) => onDay(d).length) ?? plan?.days[0] ?? null)
  // The unsaved order and the measured route belong to one person's day: another day starts from its saved plan.
  const here = `${plan?.person.id ?? ''}|${selected ?? ''}`
  const order = draft?.at === here ? draft.ids : null
  const setOrder = (ids: string[] | null) => setDraft(ids ? { at: here, ids } : null)
  const route = routeAt?.at === here ? routeAt : { status: 'idle' as const, data: undefined, error: undefined }
  const setRoute = (r: { status: 'idle' | 'loading' | 'error'; data?: SavedRoute; error?: string }) => setRouteAt({ at: here, ...r })
  const dayItems = selected ? ordered(onDay(selected), order ?? plan?.plans[selected]?.order) : []
  const located = dayItems.filter((w) => w.location)
  const savedRoute = selected ? plan?.plans[selected]?.route : null
  const dirty = order !== null

  async function bestOrder() {
    if (!plan?.start || located.length < 2) return
    setRoute({ status: 'loading' })
    try {
      const r = await optimiseVisits(plan.start, located.map((w) => w.location!), profile)
      const best = r.order.map((i) => located[i].id)
      setOrder([...best, ...dayItems.filter((w) => !w.location).map((w) => w.id)])
      setRoute({ status: 'idle', data: { metres: r.route.distanceM, seconds: r.route.durationS, profile, source: 'mappls' } })
    } catch (e) {
      setRoute({ status: 'error', error: e instanceof Error ? e.message : 'Mappls World could not plan the route.' })
    }
  }

  async function measure(ids: string[]) {
    const pts = ids.map((id) => dayItems.find((w) => w.id === id)?.location).filter((p): p is NonNullable<typeof p> => !!p)
    if (!plan?.start || pts.length < 1) return setRoute({ status: 'idle' })
    setRoute({ status: 'loading' })
    try {
      const r = await routeThrough([plan.start, ...pts], profile)
      setRoute({ status: 'idle', data: { metres: r.distanceM, seconds: r.durationS, profile, source: 'mappls' } })
    } catch (e) {
      setRoute({ status: 'error', error: e instanceof Error ? e.message : 'Mappls World could not measure the route.' })
    }
  }

  function move(i: number, by: -1 | 1) {
    const ids = dayItems.map((w) => w.id)
    const j = i + by
    if (j < 0 || j >= ids.length) return
    ;[ids[i], ids[j]] = [ids[j], ids[i]]
    setOrder(ids)
    void measure(ids)
  }

  async function save() {
    if (!plan || !selected) return
    setSaving(true)
    try {
      await papi('/work/plan', { method: 'PUT', body: { person: plan.person.id, date: selected, order: dayItems.map((w) => w.id), route: route.data ?? savedRoute ?? null } })
      toast.show(`Plan for ${dayLabel(selected, today)} saved for ${plan.person.name}`)
      setOrder(null)
      reload()
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  async function reschedule(w: WorkItem, to: string) {
    const o = plan?.objects.find((x) => x.object === w.object)
    if (!o || !to) return
    // A date-and-time keeps its time of day; a date is just the day.
    const value = o.due_datatype === 'datetime' ? new Date(`${to}T${w.due_time ?? '10:00'}:00+05:30`).toISOString() : to
    try {
      await papi(`/data/${w.object}/${w.id}`, { method: 'PATCH', body: { [o.due_field]: value } })
      toast.show(`${w.title} moved to ${dayLabel(to, today)}`)
      reload()
    } catch (e) {
      setError(e)
    }
  }

  const shown = route.data ?? (dirty ? null : savedRoute)
  return (
    <Page wide>
      <PageTitle
        title={team ? 'Assign work' : 'My work'}
        subtitle={team ? 'Give out open work and plan each person’s week' : 'Everything assigned to you'}
      />
      <WorkTabs team={team} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        {team && (
          <label className="flex items-center gap-2 text-sm">
            <span className="text-ink-500">Person</span>
            <select value={who} onChange={(e) => set('person', e.target.value)} className="rounded-lg border border-line bg-surface px-2 py-1.5">
              {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
        )}
        <div role="group" aria-label="Week" className="flex items-center gap-1">
          <Button variant="secondary" className="!px-2 !py-1.5" aria-label="Previous week" disabled={!plan} onClick={() => set('from', shift(plan!.days[0], -7))}><ChevronLeft className="size-4" aria-hidden /></Button>
          <Button variant="secondary" className="!px-3 !py-1.5 text-sm" disabled={!plan || plan.days[0] === today} onClick={() => set('from', null)}>This week</Button>
          <Button variant="secondary" className="!px-2 !py-1.5" aria-label="Next week" disabled={!plan} onClick={() => set('from', shift(plan!.days[0], 7))}><ChevronRight className="size-4" aria-hidden /></Button>
        </div>
      </div>
      {noOwnWork ? (
        <Card>
          <EmptyState icon={CalendarRange} title="No field work of your own" as="h2">
            {canManage ? <>You are not on the field team, so there is no week to plan here. <Link to="/team/plan" className="font-medium text-brand-700 hover:underline">Plan your team&apos;s week</Link></> : 'You are not on the field team, so there is no week to plan here.'}
          </EmptyState>
        </Card>
      ) : error ? <PlatformErrorNotice error={error} onRetry={reload} /> : null}
      {team && people.length === 0 && !error && <p className="text-sm text-ink-500">No one on the team yet. Add people in Admin → Users.</p>}
      {!plan && !error && (!team || people.length > 0) && <p className="text-sm text-ink-500" role="status">Loading the plan…</p>}
      {plan && (
        <>
          <div className="mb-4 grid grid-cols-4 gap-1.5 sm:gap-2 lg:grid-cols-8" role="list" aria-label="Days">
            <div role="listitem" className={`rounded-xl border p-2 text-left ${waiting.length ? 'border-status-overdue/40 bg-accent-50' : 'border-line bg-surface'}`}>
              <p className="text-xs font-semibold text-ink-700">Needs a day</p>
              <p className="text-2xl font-semibold tabular-nums">{waiting.length}</p>
              <p className="hidden text-xs text-ink-500 sm:block">overdue or no date</p>
            </div>
            {plan.days.map((d) => {
              const n = onDay(d).length
              const saved = !!plan.plans[d]
              return (
                <button key={d} role="listitem" aria-pressed={selected === d} onClick={() => setDay(d)} className={`rounded-xl border p-2 text-left transition-colors ${selected === d ? 'border-brand-600 bg-brand-50' : 'border-line bg-surface hover:bg-canvas'}`}>
                  <p className="text-xs font-semibold text-ink-700">{dayLabel(d, today)}</p>
                  <p className="text-2xl font-semibold tabular-nums">{n}</p>
                  <p className="hidden text-xs text-ink-500 sm:block">{saved ? 'planned' : n ? 'not planned yet' : 'free'}</p>
                </button>
              )
            })}
          </div>

          <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
            <section aria-labelledby="day-h">
              <Card className="p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 id="day-h" className="!font-sans flex-1 text-base font-semibold">{selected ? `${dayLabel(selected, today)} · ${plan.person.name}` : 'Day'}</h2>
                  <label className="flex items-center gap-1 text-sm">
                    <span className="sr-only">Travel by</span>
                    <select value={profile} onChange={(e) => { setProfile(e.target.value as TravelProfile); setRoute({ status: 'idle' }) }} className="rounded-lg border border-line bg-surface px-2 py-1.5">
                      {(Object.keys(PROFILE_LABEL) as TravelProfile[]).map((p) => <option key={p} value={p}>{PROFILE_LABEL[p]}</option>)}
                    </select>
                  </label>
                  <Button variant="secondary" className="!py-1.5 text-sm" disabled={!plan.start || located.length < 2 || route.status === 'loading'} onClick={bestOrder} title={!plan.start ? 'We don’t know where they start from' : located.length < 2 ? 'Needs two or more places on this day' : undefined}>
                    {route.status === 'loading' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RouteIcon className="size-4" aria-hidden />} Best order
                  </Button>
                </div>
                <p className="mt-1 text-xs text-ink-500">
                  {plan.start ? `Starts from ${START_LABEL[plan.start.source]}.` : 'No starting place known yet: their phone shares it once they start their day.'}
                  {' '}Road distance and time come from Mappls World.
                </p>
                {shown && (
                  <p className="mt-2 rounded-lg bg-canvas p-2 text-sm" aria-live="polite">
                    <strong className="tabular-nums">{formatKm(shown.metres)}</strong> by road · <strong className="tabular-nums">{formatDuration(shown.seconds)}</strong> travel ({PROFILE_LABEL[shown.profile]}){!route.data && savedRoute ? ' · saved plan' : ''}
                  </p>
                )}
                {route.status === 'error' && <p className="mt-2 text-sm text-status-overdue" role="alert">{route.error}</p>}
                {dayItems.length === 0 ? (
                  <div className="py-6"><EmptyState icon={CalendarRange} title="Nothing on this day">Move work here from another day, or from “Needs a day”.</EmptyState></div>
                ) : (
                  <ol className="mt-3 divide-y divide-line">
                    {dayItems.map((w, i) => (
                      <li key={w.id} className="flex flex-wrap items-center justify-end gap-2 py-2 sm:flex-nowrap">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-600 text-xs font-semibold text-white">{i + 1}</span>
                        <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
                          <Link to={workLink(w)} className="line-clamp-2 sm:line-clamp-1 text-sm font-medium hover:underline">{w.title}</Link>
                          <p className="text-xs text-ink-500">{w.noun}{w.due_time ? ` · ${w.due_time}` : ''}{w.location ? '' : ' · no place, not in the route'}</p>
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          <Button variant="ghost" className="!p-1.5" aria-label={`Earlier: ${w.title}`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="size-4" aria-hidden /></Button>
                          <Button variant="ghost" className="!p-1.5" aria-label={`Later: ${w.title}`} disabled={i === dayItems.length - 1} onClick={() => move(i, 1)}><ArrowDown className="size-4" aria-hidden /></Button>
                          <MoveTo item={w} days={plan.days} today={today} current={selected} onMove={reschedule} />
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {dayItems.length > 0 && (
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button onClick={save} disabled={saving}><Save className="size-4" aria-hidden />{saving ? 'Saving…' : 'Save plan'}</Button>
                    {dirty && <Button variant="secondary" onClick={() => { setOrder(null); setRoute({ status: 'idle' }) }}>Discard</Button>}
                    {selected && plan.plans[selected] && !dirty && <span className="text-xs text-ink-500">Saved by {plan.plans[selected].planned_by}</span>}
                  </div>
                )}
              </Card>

              {waiting.length > 0 && (
                <Card className="mt-4 p-4">
                  <h2 className="!font-sans text-base font-semibold">Needs a day</h2>
                  <ul className="mt-2 divide-y divide-line">
                    {waiting.map((w) => (
                      <li key={w.id} className="flex flex-wrap items-center justify-end gap-2 py-2 sm:flex-nowrap">
                        <div className="min-w-0 flex-1 basis-3/4 sm:basis-0">
                          <Link to={workLink(w)} className="line-clamp-2 sm:line-clamp-1 text-sm font-medium hover:underline">{w.title}</Link>
                          <p className={`text-xs ${w.overdue ? 'text-status-overdue' : 'text-ink-500'}`}>{w.noun} · {dueText(w, today)}</p>
                        </div>
                        <MoveTo item={w} days={plan.days} today={today} current={null} onMove={reschedule} />
                      </li>
                    ))}
                  </ul>
                </Card>
              )}
            </section>
            <section aria-label="Map of the day">
              <WorkMap items={dayItems} today={today} height="h-[460px]" />
              <div className="mt-2"><SampleNote items={dayItems} /></div>
            </section>
          </div>
        </>
      )}
    </Page>
  )
}

function MoveTo({ item, days, today, current, onMove }: { item: WorkItem; days: string[]; today: string; current: string | null; onMove: (w: WorkItem, to: string) => void }) {
  return (
    <label className="shrink-0">
      <span className="sr-only">Move {item.title} to</span>
      <select value="" onChange={(e) => onMove(item, e.target.value)} className="w-24 rounded-lg border border-line bg-surface px-1.5 py-1 text-xs">
        <option value="">Move to…</option>
        {days.filter((d) => d !== current).map((d) => <option key={d} value={d}>{dayLabel(d, today)}</option>)}
      </select>
    </label>
  )
}
