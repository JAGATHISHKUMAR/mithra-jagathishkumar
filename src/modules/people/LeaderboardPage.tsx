import { Award, Loader2, Trophy } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { MonthPicker } from './IncentiveParts'
import { monthName } from './format'

type Visibility = 'full' | 'own_rank' | 'off'
type Badge = { key: string; label: string; why: string }
type Row = { rank: number; user: { id: string; name: string }; finished: number; last_month: number; on_time: number; with_due: number; on_time_pct: number | null; days: number; badges: Badge[] }
type Board = {
  month: string
  current: string
  visibility: Visibility
  visibility_label: string
  options: Record<Visibility, string>
  can_set: boolean
  ranked_by: string
  shown: 'full' | 'own_rank' | 'off'
  unit?: string
  people: number
  mine: Row | null
  rows: Row[]
}

const BADGE_CLS: Record<string, string> = {
  on_time: 'bg-green-50 text-green-800 ring-green-200',
  steady: 'bg-brand-50 text-brand-700 ring-brand-100',
  rising: 'bg-violet-50 text-violet-800 ring-violet-200',
}

function Badges({ badges }: { badges: Badge[] }) {
  if (!badges.length) return null
  return (
    <ul className="flex flex-wrap gap-1.5" aria-label="Badges">
      {badges.map((b) => (
        <li key={b.key} title={b.why} className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${BADGE_CLS[b.key] ?? 'bg-amber-50 text-amber-800 ring-amber-200'}`}>
          <Award className="size-3" aria-hidden /> {b.label}
          <span className="sr-only">: {b.why}</span>
        </li>
      ))}
    </ul>
  )
}

const pct = (r: Row) => (r.on_time_pct === null ? '—' : `${r.on_time_pct}%`)

/** The month's leaderboard: recognition for finished work, separate from pay. */
export function LeaderboardPage() {
  const uid = useId()
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const asked = params.get('month')
  const month = asked && /^\d{4}-\d{2}$/.test(asked) ? asked : null
  const [board, setBoard] = useState<Board | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Board>(`/people/leaderboard${month ? `?month=${month}` : ''}`, { signal: ctrl.signal }).then(
      (b) => {
        setBoard(b)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [month, reload])

  async function setVisibility(v: Visibility) {
    setSaving(true)
    try {
      await papi('/people/leaderboard/settings', { method: 'PUT', body: { visibility: v } })
      toast.show('Saved. Field staff see the change the next time they open the leaderboard.')
      setReload((n) => n + 1)
    } catch (e) {
      setError(e)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Page>
      <PageTitle
        icon={<span className="grid size-10 place-items-center rounded-xl bg-amber-50 text-amber-700"><Trophy className="size-5" aria-hidden /></span>}
        title="Leaderboard"
        subtitle={board ? `${monthName(board.month)} · recognition only, separate from pay` : 'Recognition only, separate from pay'}
        actions={board && <MonthPicker month={board.month} current={board.current} onChange={(m) => setParams(m === board.current ? {} : { month: m })} />}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}
      {!board ? (
        !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading the leaderboard…</p>
      ) : (
        <div className="space-y-4">
          {board.can_set && (
            <Card className="p-4">
              <label htmlFor={`${uid}-vis`} className="text-sm font-medium text-ink-900">What field staff see</label>
              <div className="mt-1.5 flex flex-wrap items-center gap-3">
                <select id={`${uid}-vis`} className={`${inputCls} max-w-xs`} value={board.visibility} disabled={saving} onChange={(e) => void setVisibility(e.target.value as Visibility)}>
                  {(Object.keys(board.options) as Visibility[]).map((v) => <option key={v} value={v}>{board.options[v]}</option>)}
                </select>
                <p className="text-xs text-ink-500">Managers always see the whole board.</p>
              </div>
            </Card>
          )}

          {board.shown === 'off' ? (
            <Card className="p-6"><EmptyState icon={Trophy} title="The leaderboard is not shown to field staff">Your organisation keeps it for managers. Your own numbers are on My month.</EmptyState></Card>
          ) : (
            <>
              {board.mine && (
                <Card className="p-4" aria-label="Your place">
                  <p className="text-sm text-ink-600">Your place</p>
                  <p className="mt-0.5 text-2xl font-semibold text-ink-900 tabular-nums">#{board.mine.rank} <span className="text-base font-normal text-ink-500">of {board.people}</span></p>
                  <p className="mt-1 text-sm text-ink-700">{board.mine.finished} {board.unit} finished · on time {pct(board.mine)} · {board.mine.days} days on duty</p>
                  <div className="mt-2"><Badges badges={board.mine.badges} /></div>
                </Card>
              )}
              {board.shown === 'full' && (
                <Card className="overflow-hidden">
                  {board.rows.length === 0 ? (
                    <div className="p-6"><EmptyState icon={Trophy} title="Nobody on the board yet">People appear once their account is linked to the field team and they have work assigned.</EmptyState></div>
                  ) : (
                    <table className="w-full text-sm">
                      <caption className="sr-only">Leaderboard for {monthName(board.month)}</caption>
                      <thead className="bg-canvas text-left text-xs text-ink-600">
                        <tr>
                          <th scope="col" className="w-14 px-4 py-2 font-medium">Rank</th>
                          <th scope="col" className="px-2 py-2 font-medium">Person</th>
                          <th scope="col" className="px-2 py-2 text-right font-medium">Finished</th>
                          <th scope="col" className="hidden px-2 py-2 text-right font-medium sm:table-cell">On time</th>
                          <th scope="col" className="hidden px-4 py-2 text-right font-medium sm:table-cell">Days on duty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {board.rows.map((r) => (
                          <tr key={r.user.id} className={board.mine?.user.id === r.user.id ? 'bg-brand-50/50' : undefined}>
                            <td className="px-4 py-2.5 align-top font-semibold tabular-nums text-ink-900"><span className={`inline-flex size-7 items-center justify-center rounded-full text-sm ${r.rank === 1 ? 'bg-brand-600 text-white' : r.rank <= 3 ? 'bg-brand-50 text-brand-700 ring-1 ring-brand-100' : 'text-ink-600'}`}>{r.rank}</span></td>
                            <td className="px-2 py-2.5 align-top">
                              <button type="button" className="text-left font-medium text-ink-900 hover:underline" aria-expanded={open === r.user.id} onClick={() => setOpen(open === r.user.id ? null : r.user.id)}>
                                {r.user.name}{board.mine?.user.id === r.user.id ? ' (you)' : ''}
                              </button>
                              <div className="mt-1"><Badges badges={r.badges} /></div>
                              {open === r.user.id && (
                                <ul className="mt-2 space-y-0.5 text-xs text-ink-600">
                                  <li>{r.finished} finished this month, {r.last_month} last month.</li>
                                  <li>{r.with_due ? `${r.on_time} of ${r.with_due} with a due date were finished by it.` : 'None had a due date.'}</li>
                                  {r.badges.map((b) => <li key={b.key}>{b.label}: {b.why}</li>)}
                                </ul>
                              )}
                            </td>
                            <td className="px-2 py-2.5 text-right align-top tabular-nums">{r.finished}</td>
                            <td className="hidden px-2 py-2.5 text-right align-top tabular-nums sm:table-cell">{pct(r)}</td>
                            <td className="hidden px-4 py-2.5 text-right align-top tabular-nums sm:table-cell">{r.days}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </Card>
              )}
              {board.shown === 'own_rank' && !board.mine && (
                <Card className="p-6"><EmptyState icon={Trophy} title="You are not on the board">The board counts work assigned to field-team members. Your account is not linked to one.</EmptyState></Card>
              )}
              <p className="text-xs text-ink-500">How it is ranked: {board.ranked_by} Badges are fixed rules{board.shown === 'full' ? '; select a name to see why' : '; point at one to see why'}.</p>
            </>
          )}
        </div>
      )}
    </Page>
  )
}
