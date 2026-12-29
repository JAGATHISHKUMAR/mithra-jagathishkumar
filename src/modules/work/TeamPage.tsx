import { AlarmClock, CalendarClock, CheckCircle2, ListChecks, Map as MapIcon, UserRoundX, UsersRound } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router'
import { ButtonLink } from '../../components/ui/Button'
import { StatCard } from '../../components/ui/StatCard'
import { papi, type RecordList } from '../../services/platform/api'
import { useMetadata } from '../../services/platform/metadataContext'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { NoPersonalWork, WorkLoading } from './TodayPage'
import { SampleNote, WorkListCard } from './WorkParts'
import { WorkMap } from './WorkMap'
import { bucketOf, inTab, useWork, type WorkItem } from './workApi'
import { PeopleTodayStrip } from '../people/PeopleTodayStrip'
import { NudgesCard } from './NudgesCard'

const TEAM_OBJECT = 'mw__officer'
const UNASSIGNED = 'none'

type Member = { id: string; name: string; code: string }
type Row = Member & { open: number; overdue: number; today: number; done: number }

/** Everyone on the field team, including those with nothing assigned (read from the team records). */
function useMembers(enabled: boolean) {
  const [members, setMembers] = useState<Member[] | null>(null)
  useEffect(() => {
    if (!enabled) return
    const ctrl = new AbortController()
    papi<RecordList>(`/data/${TEAM_OBJECT}?limit=500&sort=mw__code:asc`, { signal: ctrl.signal }).then(
      (r) => setMembers(r.records.map((x) => ({ id: x.id, name: String(x.data.mw__name ?? x.id), code: String(x.data.mw__code ?? '') }))),
      () => !ctrl.signal.aborted && setMembers([]),
    )
    return () => ctrl.abort()
  }, [enabled])
  return members
}

/**
 * A manager's view of the field team's work across every module: who has what, what is overdue and what is
 * not assigned to anyone, as a table or on the map.
 */
export function TeamPage() {
  const { snap } = useMetadata()
  const { list, error, reload } = useWork('team')
  const members = useMembers(!!snap?.objects[TEAM_OBJECT])
  const [params, setParams] = useSearchParams()
  const view = params.get('view') === 'map' ? 'map' : 'people'
  const who = params.get('who')
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    setParams(p, { replace: true })
  }

  const items = list?.items ?? []
  const today = list?.today ?? ''
  const count = (ws: WorkItem[]) => ({
    open: ws.filter((w) => !w.done).length,
    overdue: ws.filter((w) => bucketOf(w, today) === 'overdue').length,
    today: ws.filter((w) => bucketOf(w, today) === 'today').length,
    done: ws.filter((w) => w.done).length,
  })
  const known = new Map<string, Member>((members ?? []).map((m) => [m.id, m]))
  // People who have work but whose team record could not be read still get a row.
  for (const w of items) if (w.assignee && !known.has(w.assignee.id)) known.set(w.assignee.id, { id: w.assignee.id, name: w.assignee.name, code: '' })
  const rows: Row[] = [...known.values()].map((m) => ({ ...m, ...count(items.filter((w) => w.assignee?.id === m.id)) }))
  rows.sort((a, b) => b.overdue - a.overdue || b.open - a.open || a.code.localeCompare(b.code))
  const unassigned = items.filter((w) => !w.assignee && !w.done)
  const totals = count(items)
  const selected = who === UNASSIGNED ? null : rows.find((r) => r.id === who)
  const theirs = who === UNASSIGNED ? unassigned : selected ? items.filter((w) => w.assignee?.id === selected.id) : []

  return (
    <Page wide>
      <PageTitle
        title="Team"
        subtitle="The field team’s work across every module"
        actions={
          <div role="group" aria-label="View" className="flex gap-1 rounded-xl border border-line bg-surface p-1">
            {(['people', 'map'] as const).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} onClick={() => set('view', v === 'map' ? 'map' : null)} className={`flex items-center gap-1.5 rounded-lg px-3 py-1 text-sm font-medium ${view === v ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                {v === 'people' ? <UsersRound className="size-4" aria-hidden /> : <MapIcon className="size-4" aria-hidden />}
                {v === 'people' ? 'People' : 'Map'}
              </button>
            ))}
          </div>
        }
      />
      <PeopleTodayStrip />
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : !list ? <WorkLoading /> : list.objects.length === 0 ? <NoPersonalWork list={list} /> : (
        <>
          <SampleNote items={items} />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="Open" value={totals.open} icon={ListChecks} hint={`${rows.length} people on the team`} />
            <StatCard label="Overdue" value={totals.overdue} icon={AlarmClock} tone="overdue" />
            <StatCard label="Due today" value={totals.today} icon={CalendarClock} tone="pending" />
            <StatCard label="Done today" value={totals.done} icon={CheckCircle2} tone="completed" />
          </div>
          <NudgesCard scope="team" className="mt-4" />

          {view === 'map' ? (
            <div className="mt-4">
              <WorkMap items={items.filter((w) => !w.done)} today={today} showAssignee height="h-[calc(100dvh-20rem)] min-h-[420px]" />
            </div>
          ) : (
            <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <section className="min-w-0 overflow-hidden rounded-2xl border border-line bg-surface">
                <table className="w-full text-sm">
                  <caption className="sr-only">Work per person. Choose a person to see their work.</caption>
                  <thead className="border-b border-line bg-canvas text-left text-xs text-ink-500">
                    <tr>
                      <th scope="col" className="px-4 py-2 font-medium">Person</th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">Open</th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">Overdue</th>
                      <th scope="col" className="px-2 py-2 text-right font-medium">Today</th>
                      <th scope="col" className="px-4 py-2 text-right font-medium">Done</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {rows.map((r) => (
                      <tr key={r.id} className={who === r.id ? 'bg-brand-50' : 'hover:bg-canvas'}>
                        <th scope="row" className="px-4 py-2 text-left font-normal">
                          <button type="button" onClick={() => set('who', who === r.id ? null : r.id)} aria-pressed={who === r.id} className="text-left font-medium text-brand-700 hover:underline">
                            {r.name}
                          </button>
                          {r.code && <span className="ml-1.5 text-xs text-ink-500">{r.code}</span>}
                        </th>
                        <td className="px-2 py-2 text-right tabular-nums">{r.open}</td>
                        <td className={`px-2 py-2 text-right tabular-nums ${r.overdue ? 'font-semibold text-red-700' : ''}`}>{r.overdue}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{r.today}</td>
                        <td className="px-4 py-2 text-right tabular-nums">{r.done}</td>
                      </tr>
                    ))}
                    {unassigned.length > 0 && (
                      <tr className={who === UNASSIGNED ? 'bg-brand-50' : 'hover:bg-canvas'}>
                        <th scope="row" className="px-4 py-2 text-left font-normal">
                          <button type="button" onClick={() => set('who', who === UNASSIGNED ? null : UNASSIGNED)} aria-pressed={who === UNASSIGNED} className="inline-flex items-center gap-1.5 font-medium text-amber-800 hover:underline">
                            <UserRoundX className="size-4" aria-hidden /> Not assigned
                          </button>
                        </th>
                        <td className="px-2 py-2 text-right tabular-nums">{unassigned.length}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{unassigned.filter((w) => w.overdue).length}</td>
                        <td className="px-2 py-2 text-right tabular-nums">{unassigned.filter((w) => inTab(w, 'today', today)).length}</td>
                        <td className="px-4 py-2 text-right tabular-nums">–</td>
                      </tr>
                    )}
                    {rows.length === 0 && unassigned.length === 0 && (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-ink-500">No one is on the field team yet. Add team members in the records, then link them to users in Admin → Users.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </section>
              <div className="min-w-0">
                {who ? (
                  <WorkListCard
                    title={who === UNASSIGNED ? 'Not assigned' : `${selected?.name ?? 'Person'}’s work`}
                    items={theirs}
                    today={today}
                    showAssignee={false}
                    empty="Nothing open, and nothing finished today."
                  />
                ) : (
                  <WorkListCard title="Overdue across the team" items={items.filter((w) => w.overdue)} today={today} showAssignee empty="Nothing is overdue." />
                )}
                {who && who !== UNASSIGNED && (
                  <ButtonLink to={`/o/${TEAM_OBJECT}/${who}`} variant="secondary" className="mt-3">Open team member record</ButtonLink>
                )}
              </div>
            </div>
          )}
        </>
      )}
    </Page>
  )
}
