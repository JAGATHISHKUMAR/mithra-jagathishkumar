/** Live positions while on duty, and attendance, for managers. */
import { Router } from 'express'
import { z } from 'zod/v4'
import { isoDay } from '../../../shared/dates.ts'
import { parse } from '../auth.ts'
import { todayIst } from '../data.ts'
import { needScreen } from '../access.ts'
import { teamUsers, userById } from './common.ts'
import { closeStaleDays, daysOn, view } from './workday.ts'

export const teamRouter = Router()

/** A position older than this is shown as not recent: the phone may be off, out of signal, or not sending. */
export const STALE_MS = 15 * 60_000

/** Today's latest phone position per team record (people who started their day and are linked to the team). */
export function todayPositions(): Map<string, { lat: number; lng: number; at: string; on_duty: boolean }> {
  closeStaleDays()
  const out = new Map<string, { lat: number; lng: number; at: string; on_duty: boolean }>()
  const ids = new Set(teamUsers().map((u) => u.user_id))
  const rows = daysOn(todayIst())
    .map((d) => ({ ...d, person: userById(d.user_id)?.person_record_id ?? null }))
    .filter((d): d is typeof d & { person: string } => !!d.person && ids.has(d.user_id))
  const now = Date.now()
  for (const d of rows) {
    const v = view(d, now)
    if (v.last) out.set(d.person, { lat: v.last.lat, lng: v.last.lng, at: v.last.at, on_duty: v.on_duty })
  }
  return out
}

teamRouter.get('/live', (_req, res) => {
  needScreen('team_tracking')
  closeStaleDays()
  const date = todayIst()
  const days = new Map(daysOn(date).map((d) => [d.user_id, d]))
  const now = Date.now()
  const people = teamUsers()
    .filter((u) => u.role !== 'org_admin' || days.has(u.user_id))
    .map((u) => {
      const d = days.get(u.user_id)
      const v = d ? view(d, now) : null
      const status = !v ? 'not_started' : v.on_duty ? (v.last && now - Date.parse(v.last.at) <= STALE_MS ? 'on_duty' : 'on_duty_quiet') : 'ended'
      return { user: { id: u.user_id, name: u.display_name, role: u.role }, status, day: v }
    })
  res.json({ date, now: new Date(now).toISOString(), stale_after_min: STALE_MS / 60_000, people })
})

teamRouter.get('/attendance', (req, res) => {
  needScreen('team_tracking')
  closeStaleDays()
  const q = parse(z.object({ date: isoDay().optional() }), req.query)
  const date = q.date ?? todayIst()
  const days = new Map(daysOn(date).map((d) => [d.user_id, d]))
  const rows = teamUsers()
    .filter((u) => u.role !== 'org_admin' || days.has(u.user_id))
    .map((u) => ({ user: { id: u.user_id, name: u.display_name, role: u.role }, day: days.has(u.user_id) ? view(days.get(u.user_id)!) : null }))
  res.json({ date, today: todayIst(), rows })
})
