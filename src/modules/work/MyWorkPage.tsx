import { useSearchParams } from 'react-router'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { WorkTabs } from './WorkTabs'
import { NoPersonalWork, WorkLoading } from './TodayPage'
import { SampleNote, WorkListCard } from './WorkParts'
import { inTab, useWork, type Tab } from './workApi'

const TABS: { id: Tab; label: string; empty: string }[] = [
  { id: 'open', label: 'All open', empty: 'No open work is assigned to you.' },
  { id: 'overdue', label: 'Overdue', empty: 'Nothing overdue.' },
  { id: 'today', label: 'Today', empty: 'Nothing due today.' },
  { id: 'upcoming', label: 'Coming up', empty: 'Nothing planned for later.' },
  { id: 'undated', label: 'No date', empty: 'All your work has a date.' },
  { id: 'done', label: 'Done today', empty: 'Nothing finished yet today.' },
]

/** Everything assigned to the signed-in person, from every module, filtered by when it is due and by kind. */
export function MyWorkPage() {
  const { list, error, reload } = useWork('me')
  const [params, setParams] = useSearchParams()
  const tab = (TABS.some((t) => t.id === params.get('show')) ? params.get('show') : 'open') as Tab
  const kind = params.get('kind')
  const set = (next: { show?: Tab; kind?: string | null }) => {
    const p = new URLSearchParams(params)
    if (next.show === 'open') p.delete('show')
    else if (next.show) p.set('show', next.show)
    if (next.kind) p.set('kind', next.kind)
    else if (next.kind === null) p.delete('kind')
    setParams(p, { replace: true })
  }

  const kindsPresent = list ? list.objects.filter((o) => list.items.some((w) => w.object === o.object)) : []
  const ofKind = list ? list.items.filter((w) => !kind || w.object === kind) : []
  const shown = list ? ofKind.filter((w) => inTab(w, tab, list.today)) : []
  const meta = TABS.find((t) => t.id === tab)!

  return (
    <Page>
      <PageTitle
        title="My work"
        subtitle="Everything assigned to you"
      />
      <WorkTabs />
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : !list ? <WorkLoading /> : !list.person ? <NoPersonalWork list={list} /> : (
        <>
          <SampleNote items={list.items} />
          <div role="tablist" aria-label="When it is due" className="mb-3 flex flex-wrap gap-1 rounded-xl border border-line bg-surface p-1">
            {TABS.map((t) => {
              const n = ofKind.filter((w) => inTab(w, t.id, list.today)).length
              return (
                <button key={t.id} role="tab" type="button" aria-selected={t.id === tab} onClick={() => set({ show: t.id })} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${t.id === tab ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                  {t.label} <span className={`ml-0.5 text-xs ${t.id === tab ? 'text-brand-700' : 'text-ink-500'}`}>{n}</span>
                </button>
              )
            })}
          </div>
          {kindsPresent.length > 1 && (
            <div className="mb-4 flex flex-wrap items-center gap-1.5" role="group" aria-label="Kind of work">
              <span className="mr-1 text-xs font-medium text-ink-500">Kind</span>
              {[{ object: '', label: 'All' }, ...kindsPresent].map((o) => {
                const active = (kind ?? '') === o.object
                return (
                  <button key={o.object || 'all'} type="button" aria-pressed={active} onClick={() => set({ kind: o.object || null })} className={`rounded-full border px-2.5 py-1 text-xs font-medium ${active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-line text-ink-700 hover:bg-canvas'}`}>
                    {o.label}
                  </button>
                )
              })}
            </div>
          )}
          <WorkListCard items={shown} today={list.today} empty={meta.empty} />
        </>
      )}
    </Page>
  )
}
