import { Lightbulb, MapPin, UserRoundCheck, UserRoundX, Zap } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { haversineMeters } from '../../utils/geo'
import { formatKm } from '../../utils/format'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { WorkTabs } from './WorkTabs'
import { SampleNote } from './WorkParts'
import { dueText, workLink, type WorkItem } from './workApi'
import { AutoAssignDialog } from './AutoAssignDialog'

type Position = { lat: number; lng: number; at: string | null; source: 'phone' | 'record' | 'sample'; on_duty: boolean }
type Member = { id: string; name: string; code: string | null; zone: string | null; signs_in: boolean; position: Position | null; open: number; due_today: number; overdue: number }
type Board = { today: string; items: WorkItem[]; team: Member[]; objects: { object: string; noun: string; label: string }[] }
type Result = { assigned: number; person: { id: string; name: string } | null; results: { object: string; id: string; ok: boolean; error?: string; moved?: string | null }[] }

const SOURCE: Record<Position['source'], string> = { phone: 'phone, today', record: 'last recorded place', sample: 'simulated place (sample data)' }
type Show = 'unassigned' | 'overdue' | 'all'
const key = (w: Pick<WorkItem, 'object' | 'id'>) => `${w.object}:${w.id}`

/**
 * Rule-based suggestion, worked out here from the board: for the chosen work, rank people by average
 * straight-line distance to it, then by how much open work they already have. Every suggestion says why.
 */
function suggest(team: Member[], chosen: WorkItem[]) {
  const placed = chosen.filter((w) => w.location)
  return team
    .map((m) => {
      const km = m.position && placed.length ? placed.reduce((s, w) => s + haversineMeters(m.position!, w.location!), 0) / placed.length : null
      // One open item weighs as much as 2 km of extra travel: a simple, stated rule.
      const score = (km === null ? 50_000 : km) / 1000 + m.open * 2 + m.overdue * 2
      const why = [km !== null ? `≈ ${formatKm(km)} away (straight line, ${SOURCE[m.position!.source]})` : m.position ? 'chosen work has no place' : 'no known place', `${m.open} open${m.overdue ? `, ${m.overdue} overdue` : ''}`].join(' · ')
      return { m, km, score, why }
    })
    .sort((a, b) => a.score - b.score || a.m.name.localeCompare(b.m.name))
}

/** Assign work: open work from every module on one board, given to the right person one item or many at a time. */
export function AssignPage() {
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [show, setShow] = useState<Show | null>(null)
  const [type, setType] = useState('')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [failed, setFailed] = useState<Result['results']>([])
  const [auto, setAuto] = useState(false)
  const toast = useToast()
  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Board>('/work/assign/board', { signal: ctrl.signal }).then(
      (b) => {
        setBoard(b)
        // Open on the work that needs a decision; an empty first list says nothing.
        setShow((s) => s ?? (b.items.some((w) => !w.assignee) ? 'unassigned' : b.items.some((w) => w.overdue) ? 'overdue' : 'all'))
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  const items = useMemo(
    () => (board?.items ?? []).filter((w) => (show === 'unassigned' ? !w.assignee : show === 'overdue' ? w.overdue : true) && (!type || w.object === type)),
    [board, show, type],
  )
  const chosen = (board?.items ?? []).filter((w) => picked.has(key(w)))
  const ranked = useMemo(() => suggest(board?.team ?? [], chosen), [board, chosen])
  const best = chosen.length && ranked[0]?.km !== null ? ranked[0] : null

  const toggle = (w: WorkItem) =>
    setPicked((p) => {
      const n = new Set(p)
      if (n.has(key(w))) n.delete(key(w))
      else n.add(key(w))
      return n
    })
  const allShown = items.length > 0 && items.every((w) => picked.has(key(w)))

  async function assign(person: Member | null) {
    setBusy(person?.id ?? 'none')
    setFailed([])
    try {
      const r = await papi<Result>('/work/assign', { body: { items: chosen.map((w) => ({ object: w.object, id: w.id })), person_id: person?.id ?? null } })
      const moved = r.results.filter((x) => x.moved).length
      toast.show(`${r.assigned} item${r.assigned === 1 ? '' : 's'} ${person ? `given to ${person.name}` : 'unassigned'}${moved ? ` · ${moved} moved to the next stage` : ''}`)
      setFailed(r.results.filter((x) => !x.ok))
      setPicked(new Set(r.results.filter((x) => !x.ok).map(key)))
      reload()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  return (
    <Page wide>
      <PageTitle
        title="Assign work"
        subtitle="Give out open work and plan each person’s week"
      />
      <WorkTabs team />
      <AutoAssignDialog open={auto} onClose={() => setAuto(false)} onChanged={reload} />
      {error ? <PlatformErrorNotice error={error} onRetry={reload} /> : null}
      {!board && !error && <p className="text-sm text-ink-500" role="status">Loading the board…</p>}
      {board && (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <section aria-labelledby="work-h" className="min-w-0">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <h2 id="work-h" className="sr-only">Open work</h2>
              <div role="group" aria-label="Show" className="flex gap-1 rounded-xl border border-line bg-surface p-1">
                {(
                  [
                    ['unassigned', `Not assigned (${board.items.filter((w) => !w.assignee).length})`],
                    ['overdue', `Overdue (${board.items.filter((w) => w.overdue).length})`],
                    ['all', `All open (${board.items.length})`],
                  ] as const
                ).map(([id, label]) => (
                  <button key={id} aria-pressed={show === id} onClick={() => setShow(id)} className={`rounded-lg px-3 py-1.5 text-sm font-medium ${show === id ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 hover:bg-canvas'}`}>
                    {label}
                  </button>
                ))}
              </div>
              {board.objects.length > 1 && (
                <label className="flex items-center gap-2 text-sm">
                  <span className="text-ink-500">Type</span>
                  <select value={type} onChange={(e) => setType(e.target.value)} className="rounded-lg border border-line bg-surface px-2 py-1.5">
                    <option value="">All types</option>
                    {board.objects.map((o) => <option key={o.object} value={o.object}>{o.label}</option>)}
                  </select>
                </label>
              )}
              <Button variant="secondary" className="ml-auto !py-2" onClick={() => setAuto(true)}><Zap className="size-4" aria-hidden /> Auto-assign</Button>
            </div>
            <Card className="overflow-hidden p-0">
              {items.length === 0 ? (
                <div className="p-6"><EmptyState icon={UserRoundCheck} title={show === 'unassigned' ? 'Everything open has someone on it' : 'Nothing to show'}>Change the filter to see other work.</EmptyState></div>
              ) : (
                <table className="w-full text-sm">
                  <thead className="bg-canvas text-left text-xs text-ink-500">
                    <tr>
                      <th className="w-10 px-3 py-2"><input type="checkbox" aria-label="Choose all shown" checked={allShown} onChange={() => setPicked((p) => { const n = new Set(p); for (const w of items) { if (allShown) n.delete(key(w)); else n.add(key(w)) } return n })} /></th>
                      <th className="px-2 py-2 font-medium">Work</th>
                      <th className="px-2 py-2 font-medium">Due</th>
                      <th className="hidden px-2 py-2 font-medium sm:table-cell">With</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((w) => (
                      <tr key={key(w)} className={`border-t border-line ${picked.has(key(w)) ? 'bg-brand-50/60' : ''}`}>
                        <td className="px-3 py-2"><input type="checkbox" aria-label={`Choose ${w.title}`} checked={picked.has(key(w))} onChange={() => toggle(w)} /></td>
                        <td className="px-2 py-2">
                          <Link to={workLink(w)} className="font-medium text-ink-900 hover:underline">{w.title}</Link>
                          <p className="text-xs text-ink-500">{w.noun}{w.state ? ` · ${w.state.label}` : ''}{w.location ? '' : ' · no place'}</p>
                        </td>
                        <td className={`px-2 py-2 tabular-nums sm:whitespace-nowrap ${w.overdue ? 'font-medium text-status-overdue' : 'text-ink-700'}`}>{dueText(w, board.today)}</td>
                        <td className="hidden whitespace-nowrap px-2 py-2 text-ink-700 sm:table-cell">{w.assignee?.name ?? <span className="text-ink-500">Nobody</span>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <div className="mt-2"><SampleNote items={items} /></div>
          </section>

          <aside aria-labelledby="team-h" className="lg:sticky lg:top-4 lg:self-start">
            <Card className="p-4">
              <h2 id="team-h" className="!font-sans text-base font-semibold">{chosen.length ? `Give ${chosen.length} item${chosen.length === 1 ? '' : 's'} to` : 'Team'}</h2>
              {!chosen.length && <p className="mt-1 text-sm text-ink-500">Choose work from the list, then pick a person.</p>}
              {best && (
                <p className="mt-2 flex gap-2 rounded-lg bg-brand-50 p-2 text-xs text-brand-700">
                  <Lightbulb className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span><strong>Suggested: {best.m.name}</strong> — nearest to the chosen work and lightest load. Rule-based: straight-line distance plus 2 km for each open item; road travel is worked out in the Planner.</span>
                </p>
              )}
              {failed.length > 0 && (
                <ul className="mt-2 rounded-lg bg-accent-50 p-2 text-xs text-accent-700" role="alert">
                  {failed.map((f) => <li key={key(f)}>{f.id}: {f.error}</li>)}
                </ul>
              )}
              {board.team.length === 0 ? (
                <p className="mt-3 text-sm text-ink-500">No one on the team yet. Add people in Admin → Users.</p>
              ) : (
                <ul className="mt-3 divide-y divide-line">
                  {(chosen.length ? ranked : ranked.slice().sort((a, b) => a.m.name.localeCompare(b.m.name))).map(({ m, why }) => (
                    <li key={m.id} className="flex items-center gap-2 py-2">
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{m.name}{m.code ? <span className="text-ink-500"> · {m.code}</span> : null}</p>
                        <p className="text-xs text-ink-500">{chosen.length ? why : [`${m.open} open`, m.due_today > 0 && `${m.due_today} today`, m.overdue > 0 && `${m.overdue} overdue`, m.zone].filter(Boolean).join(' · ')}</p>
                        {!chosen.length && m.position && <p className="flex items-center gap-1 text-xs text-ink-500"><MapPin className="size-3" aria-hidden />{SOURCE[m.position.source]}{m.position.source === 'phone' && !m.position.on_duty ? ' · off duty' : ''}</p>}
                      </div>
                      {chosen.length > 0 && <Button variant="secondary" className="!px-3 !py-1.5 text-sm" disabled={!!busy} onClick={() => assign(m)} aria-label={`Give to ${m.name}`}>{busy === m.id ? 'Saving…' : 'Give'}</Button>}
                    </li>
                  ))}
                </ul>
              )}
              {chosen.some((w) => w.assignee) && (
                <Button variant="ghost" className="mt-2 w-full text-sm" disabled={!!busy} onClick={() => assign(null)}>
                  <UserRoundX className="size-4" aria-hidden /> {busy === 'none' ? 'Saving…' : 'Take off whoever has it'}
                </Button>
              )}
            </Card>
          </aside>
        </div>
      )}
    </Page>
  )
}
