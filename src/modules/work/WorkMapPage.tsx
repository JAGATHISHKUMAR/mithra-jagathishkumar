import { useSearchParams } from 'react-router'
import { useAuth } from '../../services/auth/authContext'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { WorkTabs } from './WorkTabs'
import { NoPersonalWork, WorkLoading } from './TodayPage'
import { SampleNote } from './WorkParts'
import { WorkMap } from './WorkMap'
import { useWork, type WorkScope } from './workApi'

/** Open work (and work done today) on the Mappls World map: one's own, or the whole team's for managers. */
export function WorkMapPage() {
  const auth = useAuth()
  const [params, setParams] = useSearchParams()
  // Managers who are not on the field team themselves start on the team's work.
  const fallback: WorkScope = auth.canManage && !auth.user?.person ? 'team' : 'me'
  const asked = params.get('scope')
  const scope: WorkScope = auth.canManage && (asked === 'team' || asked === 'me') ? asked : fallback
  const showDone = params.get('done') === '1'
  const { list, error, reload } = useWork(scope)
  const set = (k: string, v: string | null) => {
    const p = new URLSearchParams(params)
    if (v) p.set(k, v)
    else p.delete(k)
    setParams(p, { replace: true })
  }
  const items = list ? list.items.filter((w) => showDone || !w.done) : []

  return (
    <Page wide>
      <PageTitle
        title={scope === 'team' ? 'Team work map' : 'My work'}
        subtitle={scope === 'team' ? 'Coloured by when the work is due' : 'Everything assigned to you'}
      />
      {scope === 'me' && <WorkTabs />}
      <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {auth.canManage && (
          <div role="group" aria-label="Whose work" className="flex gap-1 rounded-xl border border-line bg-surface p-1">
            {(['me', 'team'] as const).map((s) => (
              <button key={s} type="button" aria-pressed={scope === s} onClick={() => set('scope', s === fallback ? null : s)} className={`rounded-lg px-3 py-1 text-sm font-medium ${scope === s ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                {s === 'me' ? 'Mine' : 'Team'}
              </button>
            ))}
          </div>
        )}
        <label className="flex items-center gap-2 text-sm text-ink-700">
          <input type="checkbox" checked={showDone} onChange={(e) => set('done', e.target.checked ? '1' : null)} className="size-4 accent-brand-600" />
          Show work done today
        </label>
      </div>
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : !list ? <WorkLoading /> : scope === 'me' && !list.person ? <NoPersonalWork list={list} /> : (
        <>
          <SampleNote items={items} />
          <WorkMap items={items} today={list.today} showAssignee={scope === 'team'} focus={params.get('focus')} height="h-[calc(100dvh-16rem)] min-h-[420px]" />
        </>
      )}
    </Page>
  )
}
