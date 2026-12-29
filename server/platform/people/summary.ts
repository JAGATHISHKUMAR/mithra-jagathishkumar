/** The people dashboard numbers for the signed-in person or the team. */
import { canDecide, deciders } from './claims.ts'
import { Router } from 'express'
import { z } from 'zod/v4'
import { MONTH } from '../../../shared/people.ts'
import { currentActor } from '../db.ts'
import { parse } from '../auth.ts'
import { todayIst } from '../data.ts'
import { can } from '../access.ts'
import { names, peopleNames, teamUsers, userById } from './common.ts'
import { closeStaleDays, daysOn, view } from './workday.ts'
import { statementFor } from './incentives.ts'
import * as store from './store.ts'

export const summaryRouter = Router()

// ---------- Dashboard ----------

summaryRouter.get('/summary', (req, res) => {
  closeStaleDays()
  const q = parse(z.object({ month: z.string().regex(MONTH).optional() }), req.query)
  const month = q.month ?? todayIst().slice(0, 7)
  const me = currentActor().id
  const myDays = store.days.ofUserInMonth(me, month).map((d) => view(d))
  const sumClaims = (rows: { status: string; amount: number }[]) => {
    const by: Record<string, { count: number; amount: number }> = {}
    for (const r of rows) {
      by[r.status] ??= { count: 0, amount: 0 }
      by[r.status].count++
      by[r.status].amount = Math.round((by[r.status].amount + r.amount) * 100) / 100
    }
    return by
  }
  const myClaims = store.claims.amountsOfUserInMonth(me, month)
  const u = userById(me)
  const n = names()
  const mine = u ? statementFor(u, month, peopleNames(), n) : null
  const out: Record<string, unknown> = {
    month,
    today: todayIst(),
    me: {
      days_worked: myDays.length,
      duty_hours: Math.round((myDays.reduce((s, d) => s + d.duty_ms, 0) / 3_600_000) * 10) / 10,
      km: Math.round(myDays.reduce((s, d) => s + d.km, 0) * 10) / 10,
      claims: sumClaims(myClaims),
      incentive: mine ? { status: mine.status, total: mine.total, linked: mine.linked } : null,
    },
  }
  if (can('team_tracking')) {
    const date = todayIst()
    const team = teamUsers().filter((x) => x.role !== 'org_admin')
    // Only the people this person covers (their zone, branch or vertical; everyone for the whole organisation).
    const ids = new Set(teamUsers().map((x) => x.user_id))
    const today = daysOn(date).filter((d) => ids.has(d.user_id)).map((d) => view(d))
    const teamClaims = store.claims.sentAmountsInMonth(month)
    // Claims waiting for this person's decision, at whichever step is theirs.
    const dec = deciders()
    const mine = store.claims.list({ open: true }).filter((c) => canDecide(c, dec))
    const waiting = { n: mine.length, amount: mine.reduce((s, c) => s + c.amount, 0) }
    const unpaid = store.claims.totalWithStatus('approved')
    out.team = {
      people: team.length,
      started_today: today.length,
      on_duty_now: today.filter((d) => d.on_duty).length,
      km_today: Math.round(today.reduce((s, d) => s + d.km, 0) * 10) / 10,
      claims_waiting: { count: waiting.n, amount: Math.round(waiting.amount * 100) / 100 },
      claims_to_pay: { count: unpaid.n, amount: Math.round(unpaid.amount * 100) / 100 },
      claims_month: sumClaims(teamClaims),
    }
  }
  res.json(out)
})
