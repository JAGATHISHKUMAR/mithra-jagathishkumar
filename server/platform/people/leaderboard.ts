/** Leaderboard: recognition, not pay. Ranks with reasons; the org chooses who sees the board. */
import { Router } from 'express'
import { z } from 'zod/v4'
import { MONTH } from '../../../shared/people.ts'
import { currentActor, nowIso, tx } from '../db.ts'
import { parse } from '../auth.ts'
import { recordAudit } from '../registry.ts'
import { todayIst } from '../data.ts'
import { can } from '../access.ts'
import { forbidden, isPayer, names, teamUsers } from './common.ts'
import { finishedTally } from './incentives.ts'
import * as store from './store.ts'

export const leaderboardRouter = Router()

// ---------- Leaderboard: recognition, not pay ----------
// Ranked by work finished in the month, then by the share finished by its due date. Badges are fixed rules with
// their reason in words. Managers always see the whole board; the org admin or HR choose what field staff see.

export const LEADERBOARD_VISIBILITY = { full: 'The whole board', own_rank: 'Only their own rank', off: 'Nothing (managers only)' } as const
export type Visibility = keyof typeof LEADERBOARD_VISIBILITY

export function boardVisibility(): { visibility: Visibility; updated_by: string | null; updated_at: string | null } {
  const r = store.board.setting()
  return r && r.visibility in LEADERBOARD_VISIBILITY ? { ...r, visibility: r.visibility as Visibility } : { visibility: 'full', updated_by: null, updated_at: null }
}
export const seesWholeBoard = () => can('team_tracking') || can('incentives_team') || isPayer()
export const canSetBoard = () => currentActor().role === 'org_admin' || isPayer()

export type Badge = { key: string; label: string; why: string }

export function prevMonth(month: string) {
  const [y, m] = month.split('-').map(Number)
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}

export function leaderboard(month: string) {
  const n = names()
  const unit = Object.keys(n.objects).length === 1 ? (n.plurals?.[Object.keys(n.objects)[0]] ?? 'pieces of work').toLowerCase() : 'pieces of work'
  const days = new Map(store.days.countByUserInMonth(month).map((r) => [r.user_id, r.n]))
  const last = prevMonth(month)
  // One pass over the records for the whole team and both months, not two scans per person.
  const finished = finishedTally([month, last])
  const rows = teamUsers()
    .filter((u) => u.person_record_id)
    .map((u) => {
      const mine = finished.get(u.person_record_id!)
      const { done, withDue, ontime } = mine?.get(month) ?? { done: 0, withDue: 0, ontime: 0 }
      const before = mine?.get(last)?.done ?? 0
      const pct = withDue ? Math.round((ontime / withDue) * 100) : null
      const d = days.get(u.user_id) ?? 0
      const badges: Badge[] = []
      const milestone = [50, 25, 10].find((m) => done >= m)
      if (milestone) badges.push({ key: `finished_${milestone}`, label: `${milestone} finished`, why: `Finished ${done} ${unit} this month (${milestone} or more).` })
      if (pct !== null && withDue >= 5 && pct >= 90) badges.push({ key: 'on_time', label: 'On time', why: `${ontime} of ${withDue} finished by their due date (${pct}%; 90% or more of at least 5).` })
      if (d >= 10) badges.push({ key: 'steady', label: 'Steady', why: `Started the work day on ${d} days this month (10 or more).` })
      if (done - before >= 5 && before > 0) badges.push({ key: 'rising', label: 'Rising', why: `${done - before} more finished than last month (${before} → ${done}).` })
      return { user: { id: u.user_id, name: u.display_name }, finished: done, last_month: before, on_time: ontime, with_due: withDue, on_time_pct: pct, days: d, badges }
    })
    .sort((a, b) => b.finished - a.finished || (b.on_time_pct ?? -1) - (a.on_time_pct ?? -1) || a.user.name.localeCompare(b.user.name))
  // People with the same numbers share a rank (1, 2, 2, 4).
  let rank = 0
  const ranked = rows.map((r, i) => {
    const prev = rows[i - 1]
    if (!prev || prev.finished !== r.finished || prev.on_time_pct !== r.on_time_pct) rank = i + 1
    return { ...r, rank }
  })
  return { unit, rows: ranked }
}

/** The board as the signed-in person may see it. */
export function leaderboardView(asked?: string) {
  const month = asked ?? todayIst().slice(0, 7)
  const setting = boardVisibility()
  const whole = seesWholeBoard()
  const me = currentActor().id
  const base = { month, current: todayIst().slice(0, 7), visibility: setting.visibility, visibility_label: LEADERBOARD_VISIBILITY[setting.visibility], options: LEADERBOARD_VISIBILITY, can_set: canSetBoard(), ranked_by: 'Work finished this month, then the share finished by its due date. Same numbers share a rank.' }
  if (!whole && setting.visibility === 'off') return { ...base, shown: 'off' as const, unit: '', rows: [], mine: null, people: 0 }
  const board = leaderboard(month)
  const mine = board.rows.find((r) => r.user.id === me) ?? null
  const shown: 'full' | 'own_rank' = whole || setting.visibility === 'full' ? 'full' : 'own_rank'
  return { ...base, shown, unit: board.unit, people: board.rows.length, mine, rows: shown === 'full' ? board.rows : mine ? [mine] : [] }
}

leaderboardRouter.get('/leaderboard', (req, res) => {
  const q = parse(z.object({ month: z.string().regex(MONTH).optional() }), req.query)
  res.json(leaderboardView(q.month))
})

export function setLeaderboardVisibility(raw: unknown) {
  if (!canSetBoard()) throw forbidden('Only the org admin or HR choose who sees the leaderboard.')
  const b = parse(z.object({ visibility: z.enum(['full', 'own_rank', 'off']) }), raw)
  const at = nowIso()
  tx(() => {
    store.board.setVisibility(b.visibility, currentActor().id, at)
    recordAudit('people.leaderboard_visibility', { visibility: b.visibility })
  })
  return { visibility: b.visibility }
}
leaderboardRouter.put('/leaderboard/settings', (req, res) => res.json(setLeaderboardVisibility(req.body)))
