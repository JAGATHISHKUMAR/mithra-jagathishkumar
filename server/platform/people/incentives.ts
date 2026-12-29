/** Monthly incentives from finished work, statements, and questions about a statement. */
import { Router } from 'express'
import { z } from 'zod/v4'
import { policyFor, computeIncentive, nextIncentiveStep, istDate, MONTH, monthOfDate, type DoneWork, type Names } from '../../../shared/people.ts'
import { fieldsOf, workflowOf, type Snapshot, type WorkDef } from '../../../shared/metadata.ts'
import { compileWel, evaluateWel } from '../../../shared/wel.ts'
import { recordName } from '../../../shared/records.ts'
import { currentActor, newId, nowIso, tx } from '../db.ts'
import { parse } from '../auth.ts'
import { PlatformError, latestSnapshot, recordAudit } from '../registry.ts'
import { readSlim, readWhole, scopeKey, todayIst, type SlimRecord, type StoredRecord } from '../data.ts'
import { memoForTypes } from '../recMemo.ts'
import { workObjects } from '../work.ts'
import { needScreen } from '../access.ts'
import { deliver, usersWithRole } from '../notifications.ts'
import { isPayer, names, needPayer, notFound, payPolicy, peopleNames, teamUsers, userById, type UserRow } from './common.ts'
import * as store from './store.ts'

export const incentivesRouter = Router()

// ---------- Incentives ----------

/**
 * Every piece of work finished in `months` (India time), one at a time, with who did it and the day it was finished.
 * Done means the activity's "done when" rule holds, or else the record sits in a Finished stage; it counts in the month it
 * was last changed. Only records last changed in those months can count, and the database finds them by date (in India
 * time) without reading the rest: a year of finished work is not read to total this month's. `whole` reads whole records
 * (pay's rules look at their values); otherwise only the few fields that say who did it, whether it is done and when it was
 * due. Pay and the leaderboard read every record, never a first page.
 */
function eachFinished(snap: Snapshot, months: readonly string[], whole: boolean, personId: string | undefined, visit: (object: string, work: WorkDef, r: StoredRecord | SlimRecord, who: string, on: string) => void): void {
  if (!months.length) return
  const wanted = new Set(months)
  const today = todayIst()
  const startOf = (m: string) => Date.parse(`${m}-01T00:00:00+05:30`)
  const nextOf = (m: string) => {
    const [y, mo] = m.split('-').map(Number)
    return Date.parse(`${mo === 12 ? y + 1 : y}-${String(mo === 12 ? 1 : mo + 1).padStart(2, '0')}-01T00:00:00+05:30`)
  }
  const from = new Date(Math.min(...months.map(startOf))).toISOString()
  const until = new Date(Math.max(...months.map(nextOf))).toISOString()
  for (const { object, work } of workObjects(snap)) {
    const wf = workflowOf(snap, object)
    const fieldSet = new Set([...fieldsOf(snap, object).map((f) => f.api_name), 'id', 'created_at', 'updated_at'])
    const doneWhen = work.done_when ? compileWel(work.done_when, fieldSet) : null
    const closed = new Set(wf ? wf.states.filter((s) => s.category === 'closed').map((s) => s.value) : [])
    const query = personId ? { where: `${work.assignee_field}:${personId}` } : {}
    const window: [string, (string | number)[]] = [' AND updated_at >= ? AND updated_at < ?', [from, until]]
    const records: (StoredRecord | SlimRecord)[] = whole
      ? readWhole(object, query, window)
      : readSlim(object, [work.assignee_field, work.due_field, wf?.state_field, ...(doneWhen && doneWhen.ok ? doneWhen.refs : [])].filter((f): f is string => !!f), query, window)
    for (const r of records) {
      const d = r.data
      const who = d[work.assignee_field]
      if (typeof who !== 'string' || !who) continue
      const done = doneWhen && doneWhen.ok ? evaluateWel(doneWhen, { record: { ...d, id: r.id, created_at: r.created_at, updated_at: r.updated_at }, today }) === true : wf ? closed.has(d[wf.state_field] as string) : false
      if (!done) continue
      const on = istDate(Date.parse(r.updated_at))
      if (wanted.has(monthOfDate(on))) visit(object, work, r, who, on)
    }
  }
}

/** Finished work, grouped by person and month, as whole pieces of work (what pay is worked out from). */
export function finishedWorkBy(months: readonly string[], personId?: string): Map<string, Map<string, DoneWork[]>> {
  const { snap } = latestSnapshot()
  const out = new Map<string, Map<string, DoneWork[]>>()
  eachFinished(snap, months, true, personId, (object, _work, r, who, on) => {
    let byMonth = out.get(who)
    if (!byMonth) out.set(who, (byMonth = new Map()))
    const month = monthOfDate(on)
    const list = byMonth.get(month) ?? []
    list.push({ object, id: r.id, title: recordName(snap, object, r), values: r.data, done_on: on })
    byMonth.set(month, list)
  })
  return out
}

/** How much a person finished in a month, and how much of it by its due date. */
export type FinishedTally = { done: number; withDue: number; ontime: number }
const DUE_DATE = /^\d{4}-\d{2}-\d{2}/

/**
 * What the leaderboard counts, per person and month: the work finished, and how much of it was finished by its due date.
 * Counted from the few fields that decide it, with no whole record or name looked at, and remembered until a record of a
 * work type changes.
 */
export function finishedTally(months: readonly string[]): Map<string, Map<string, FinishedTally>> {
  const { snap } = latestSnapshot()
  const objects = workObjects(snap).map((w) => w.object)
  return memoForTypes(
    objects,
    `finished-tally|${months.join(',')}`,
    `${snap.seq}|${todayIst()}|${objects.map(scopeKey).join('~')}`,
    () => {
      const out = new Map<string, Map<string, FinishedTally>>()
      eachFinished(snap, months, false, undefined, (_object, work, r, who, on) => {
        let byMonth = out.get(who)
        if (!byMonth) out.set(who, (byMonth = new Map()))
        const month = monthOfDate(on)
        let t = byMonth.get(month)
        if (!t) byMonth.set(month, (t = { done: 0, withDue: 0, ontime: 0 }))
        t.done++
        const due = r.data[work.due_field]
        if (typeof due === 'string' && DUE_DATE.test(due)) {
          t.withDue++
          if (on <= due.slice(0, 10)) t.ontime++
        }
      })
      return out
    },
    (m) => [...m.values()].reduce((n, by) => n + by.size, 0) * 2 + 1,
  )
}

/** Work assigned to this team member and finished in the month. */
export function finishedWork(personId: string, month: string): DoneWork[] {
  return finishedWorkBy([month], personId).get(personId)?.get(month) ?? []
}

export type StatementRow = { user_id: string; month: string; total: number; lines: string; status: 'approved' | 'paid'; approved_by: string; approved_at: string; paid_by: string | null; paid_at: string | null; payment_ref: string | null }

/**
 * One person's statement for a month. For a whole team, pass `finished` (finishedWorkBy([month]) worked out once):
 * asking for each person's month on their own reads the records once per person.
 */
export function statementFor(u: UserRow, month: string, people: Map<string, string>, n: Names, finished?: Map<string, Map<string, DoneWork[]>>) {
  const saved = store.statements.of(u.user_id, month)
  const base = { user: { id: u.user_id, name: u.display_name, role: u.role }, month }
  if (saved)
    return {
      ...base,
      linked: true,
      status: saved.status,
      total: saved.total,
      lines: JSON.parse(saved.lines) as ReturnType<typeof computeIncentive>['lines'],
      work_count: null as number | null,
      approved: { by: people.get(saved.approved_by) ?? 'Someone', at: saved.approved_at },
      paid: saved.paid_at ? { by: people.get(saved.paid_by ?? '') ?? 'Someone', at: saved.paid_at, ref: saved.payment_ref } : null,
    }
  if (!u.person_record_id) return { ...base, linked: false, status: 'not_linked' as const, total: 0, lines: [], work_count: 0, approved: null, paid: null }
  const done = finished ? (finished.get(u.person_record_id)?.get(month) ?? []) : finishedWork(u.person_record_id, month)
  const rules = policyFor(payPolicy(), u.user_id).incentives.rules
  const r = computeIncentive(rules, done, n)
  // The rules this estimate used, so the app can show "what if" on the same lines.
  return { ...base, linked: true, status: 'estimate' as const, total: r.total, lines: r.lines, rules, work_count: done.length, approved: null, paid: null }
}

/** The nearest incentive step up for someone this month, for nudges ("2 more visits earns the ₹500 bonus"). */
export function incentiveStepFor(userId: string) {
  const u = userById(userId)
  if (!u?.person_record_id) return null
  const month = todayIst().slice(0, 7)
  const n = names()
  const rules = policyFor(payPolicy(), u.user_id).incentives.rules
  if (!rules.length) return null
  return nextIncentiveStep(rules, computeIncentive(rules, finishedWork(u.person_record_id, month), n).lines, n)
}

incentivesRouter.get('/incentives', (req, res) => {
  const q = parse(z.object({ month: z.string().regex(MONTH).optional(), scope: z.enum(['me', 'team']).default('me') }), req.query)
  const month = q.month ?? todayIst().slice(0, 7)
  if (q.scope === 'team') needScreen('incentives_team')
  const n = names()
  const people = peopleNames()
  const users = q.scope === 'me' ? [userById(currentActor().id)].filter((u): u is UserRow => !!u) : teamUsers().filter((u) => u.person_record_id)
  // A team is worked out in one pass over the finished work, not one pass per person.
  const finished = users.length > 1 ? finishedWorkBy([month]) : undefined
  res.json({ month, current: todayIst().slice(0, 7), rules: payPolicy().incentives.rules, objects: n.objects, plurals: n.plurals, fields: n.fields, can_pay: isPayer(), statements: users.map((u) => statementFor(u, month, people, n, finished)) })
})

incentivesRouter.post('/incentives/approve', (req, res) => {
  needPayer()
  const b = parse(z.object({ month: z.string().regex(MONTH), users: z.array(z.string().max(60)).min(1).max(500) }), req.body)
  if (b.month > todayIst().slice(0, 7)) throw new PlatformError(422, 'VALIDATION_FAILED', 'A month that has not started cannot be approved.')
  const n = names()
  const people = peopleNames()
  const at = nowIso()
  const approved: string[] = []
  const finished = new Set(b.users).size > 1 ? finishedWorkBy([b.month]) : undefined
  tx(() => {
    // Each person once, however many times they are named.
    for (const id of new Set(b.users)) {
      const u = userById(id)
      if (!u) throw notFound('That person')
      const s = statementFor(u, b.month, people, n, finished)
      if (s.status !== 'estimate') continue
      store.statements.approve(id, b.month, s.total, s.lines, currentActor().id, at)
      approved.push(id)
    }
    // The log says who was approved, not who was asked about.
    if (approved.length) recordAudit('people.incentives_approved', { month: b.month, users: approved })
  })
  res.json({ approved: approved.length })
})

incentivesRouter.post('/incentives/pay', (req, res) => {
  needPayer()
  const b = parse(z.object({ month: z.string().regex(MONTH), users: z.array(z.string().max(60)).min(1).max(500), payment_ref: z.string().trim().min(1, 'Enter the payment reference.').max(80) }), req.body)
  const at = nowIso()
  const paid: string[] = []
  tx(() => {
    for (const id of new Set(b.users)) if (store.statements.markPaid(id, b.month, currentActor().id, b.payment_ref, at)) paid.push(id)
    if (paid.length) recordAudit('people.incentives_paid', { month: b.month, users: paid, payment_ref: b.payment_ref })
  })
  // Saying "paid" when nothing was would send finance away believing the money had gone.
  if (!paid.length) throw new PlatformError(409, 'NOTHING_TO_PAY', 'None of these statements is approved and waiting to be paid.', { remediation: 'Approve the statements first, or they were paid already.' })
  res.json({ paid: paid.length })
})

// ---------- Questions about a statement ----------

export type QueryRow = { query_id: string; user_id: string; month: string; text: string; status: 'open' | 'answered'; answer: string | null; answered_by: string | null; created_at: string; answered_at: string | null }

export const queryView = (q: QueryRow, people: Map<string, string>) => ({
  id: q.query_id,
  user: { id: q.user_id, name: people.get(q.user_id) ?? 'Someone' },
  month: q.month,
  text: q.text,
  status: q.status,
  answer: q.answer,
  answered_by: q.answered_by ? (people.get(q.answered_by) ?? 'Someone') : null,
  created_at: q.created_at,
  answered_at: q.answered_at,
})

/** Questions: your own, or (for those who pay incentives) everyone's, open ones first. */
incentivesRouter.get('/incentives/queries', (req, res) => {
  const q = parse(z.object({ scope: z.enum(['me', 'team']).default('me') }), req.query)
  if (q.scope === 'team') needPayer()
  const rows = q.scope === 'me' ? store.queries.ofUser(currentActor().id) : store.queries.all()
  const people = peopleNames()
  res.json({ queries: rows.map((r) => queryView(r, people)), can_answer: isPayer() })
})

incentivesRouter.post('/incentives/queries', (req, res) => {
  const b = parse(z.object({ month: z.string().regex(MONTH, 'Choose a month.'), text: z.string().trim().min(10, 'Say what looks wrong (at least 10 characters).').max(1000) }), req.body)
  const me = currentActor()
  if (b.month > todayIst().slice(0, 7)) throw new PlatformError(422, 'VALIDATION_FAILED', 'That month has not started yet.')
  const open = store.queries.countOpenOf(me.id)
  if (open >= 5) throw new PlatformError(429, 'TOO_MANY_OPEN', 'You already have 5 open questions.', { remediation: 'Wait for an answer to one of them first.' })
  const id = newId('iq')
  store.queries.ask(id, me.id, b.month, b.text, nowIso())
  recordAudit('people.incentive_query', { query: id, month: b.month })
  deliver(usersWithRole(['hr', 'org_admin'], me.id), { title: `Incentive question from ${me.name}`, body: b.text.slice(0, 200), urgency: 'normal', source: 'system:incentives', link: '/team/incentives?queries=1' })
  const people = peopleNames()
  res.status(201).json({ query: queryView(store.queries.byId(id)!, people) })
})

incentivesRouter.post('/incentives/queries/:id/answer', (req, res) => {
  needPayer()
  const b = parse(z.object({ answer: z.string().trim().min(3, 'Write an answer.').max(1000) }), req.body)
  const row = store.queries.byId(String(req.params.id))
  if (!row) throw new PlatformError(404, 'NOT_FOUND', 'No such question.')
  if (row.status === 'answered') throw new PlatformError(409, 'ALREADY_ANSWERED', 'Someone has answered this already.')
  store.queries.answer(row.query_id, b.answer, currentActor().id, nowIso())
  recordAudit('people.incentive_query_answered', { query: row.query_id })
  deliver([row.user_id], { title: 'Your incentive question was answered', body: b.answer.slice(0, 200), urgency: 'normal', source: 'system:incentives', link: '/my-month' })
  res.json({ query: queryView(store.queries.byId(row.query_id)!, peopleNames()) })
})
