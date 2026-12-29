import { Calculator, MessageCircleQuestion, Send } from 'lucide-react'
import { useCallback, useEffect, useId, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { SectionHeader } from '../../components/ui/SectionHeader'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import type { Statement } from '../../services/people/peopleApi'
import { rupees, simulateIncentive } from '../../../shared/people'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { monthName, whenAt } from './format'

/**
 * "What if": how this month's estimate changes with more finished work of each kind. Worked out in the app with
 * the same rules the server uses; an estimate, never a promise.
 */
export function WhatIf({ statement, objects, plurals = {} }: { statement: Statement; objects: Record<string, string>; plurals?: Record<string, string> }) {
  const uid = useId()
  const rules = statement.rules ?? []
  const kinds = [...new Set(rules.map((r) => r.object).filter((o): o is string => !!o))]
  // Rules about any kind of work still need one kind to count against.
  if (!kinds.length && rules.some((r) => r.object === null)) kinds.push(...Object.keys(objects).slice(0, 3))
  const [extra, setExtra] = useState<Record<string, number>>({})
  if (statement.status !== 'estimate' || !rules.length || !kinds.length) return null
  const sim = simulateIncentive(rules, statement.lines, extra)
  const more = Object.values(extra).reduce((s, n) => s + n, 0)
  return (
    <Card className="p-4">
      <SectionHeader title="What if" subtitle="Try finishing more this month" action={<Calculator className="size-4 text-ink-500" aria-hidden />} />
      <div className="grid gap-3 sm:grid-cols-2">
        {kinds.map((k) => (
          <div key={k}>
            <label htmlFor={`${uid}-${k}`} className="text-xs font-medium text-ink-700">More finished {(plurals[k] ?? objects[k] ?? k).toLowerCase()}</label>
            <input id={`${uid}-${k}`} type="number" inputMode="numeric" min={0} max={200} value={extra[k] ?? 0} onChange={(e) => setExtra({ ...extra, [k]: Math.max(0, Math.min(200, Math.floor(Number(e.target.value) || 0))) })} className={inputCls} />
          </div>
        ))}
      </div>
      <div className="mt-3 rounded-xl bg-canvas p-3" aria-live="polite">
        <p className="flex items-baseline justify-between gap-3">
          <span className="text-sm text-ink-700">{more ? `With ${more} more` : 'As it stands'}</span>
          <span className="text-lg font-semibold tabular-nums">{rupees(sim.then)}</span>
        </p>
        {more > 0 && <p className="text-right text-xs font-medium text-green-800">+{rupees(Math.max(0, sim.then - sim.now))} on {rupees(sim.now)}</p>}
        <ul className="mt-2 space-y-1 text-xs text-ink-500">
          {sim.lines.filter((l) => l.note || l.then !== l.now).map((l) => (
            <li key={l.rule}>{l.label}: {rupees(l.then)}{l.note ? ` · ${l.note}` : ''}</li>
          ))}
        </ul>
      </div>
      <p className="mt-2 text-xs text-ink-500">Assumes the extra work meets each rule’s condition; shares use your average so far. HR approves the final amount.</p>
    </Card>
  )
}

export type Query = { id: string; user: { id: string; name: string }; month: string; text: string; status: 'open' | 'answered'; answer: string | null; answered_by: string | null; created_at: string; answered_at: string | null }

/** Your questions about incentive statements, and asking a new one about the month shown. */
export function MyQuestions({ month }: { month: string }) {
  const uid = useId()
  const toast = useToast()
  const [list, setList] = useState<Query[] | null>(null)
  const [text, setText] = useState('')
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<unknown>(null)

  const load = useCallback(async () => {
    try {
      setList((await papi<{ queries: Query[] }>('/people/incentives/queries')).queries)
    } catch (e) {
      setError(e)
    }
  }, [])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  async function send() {
    setBusy(true)
    setError(null)
    try {
      await papi('/people/incentives/queries', { body: { month, text } })
      toast.show('Sent to HR. You will get the answer in your inbox.')
      setText('')
      setAsking(false)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const mine = (list ?? []).filter((q) => q.month === month)
  return (
    <Card className="p-4">
      <SectionHeader
        title="Questions"
        subtitle={`About ${monthName(month)}’s incentive`}
        action={!asking && <Button variant="secondary" onClick={() => setAsking(true)}><MessageCircleQuestion className="size-4" aria-hidden /> Ask about this month</Button>}
      />
      {asking && (
        <div className="mb-3">
          <label htmlFor={`${uid}-t`} className="text-sm font-medium">What looks wrong?</label>
          <textarea id={`${uid}-t`} rows={3} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} className={inputCls} placeholder="e.g. Two visits I finished on the 12th are not counted." />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => { setAsking(false); setText('') }}>Cancel</Button>
            <Button disabled={busy || text.trim().length < 10} onClick={() => void send()}><Send className="size-4" aria-hidden /> Send to HR</Button>
          </div>
        </div>
      )}
      {error ? <PlatformErrorNotice error={error} /> : null}
      {list && mine.length === 0 && !asking && <p className="text-sm text-ink-500">No questions about this month. If an amount looks wrong, ask: HR answers here and in your inbox.</p>}
      <ul className="divide-y divide-line">
        {mine.map((q) => (
          <li key={q.id} className="py-2 text-sm">
            <p>{q.text}</p>
            <p className="text-xs text-ink-500">Asked {whenAt(q.created_at)} · {q.status === 'open' ? 'waiting for an answer' : `answered by ${q.answered_by}`}</p>
            {q.answer && <p className="mt-1 rounded-lg bg-canvas p-2">{q.answer}</p>}
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** For HR and others who pay incentives: everyone's questions, open ones first, answered here. */
export function QuestionsPanel({ onCount }: { onCount?: (open: number) => void }) {
  const toast = useToast()
  const [list, setList] = useState<Query[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const q = (await papi<{ queries: Query[] }>('/people/incentives/queries?scope=team')).queries
      setList(q)
      onCount?.(q.filter((x) => x.status === 'open').length)
    } catch (e) {
      setError(e)
    }
  }, [onCount])
  useEffect(() => {
    const t = window.setTimeout(() => void load(), 0)
    return () => window.clearTimeout(t)
  }, [load])

  async function answer(q: Query) {
    setBusy(q.id)
    try {
      await papi(`/people/incentives/queries/${q.id}/answer`, { body: { answer: draft[q.id] ?? '' } })
      toast.show(`Answered. ${q.user.name} gets it in their inbox.`)
      await load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }

  if (error) return <PlatformErrorNotice error={error} />
  if (!list) return <p role="status" className="text-sm text-ink-500">Loading questions…</p>
  if (!list.length) return <p className="text-sm text-ink-500">Nobody has asked about an incentive yet.</p>
  return (
    <ul className="divide-y divide-line">
      {list.map((q) => (
        <li key={q.id} className="py-3 text-sm">
          <p><span className="font-medium">{q.user.name}</span> <span className="text-ink-500">· {monthName(q.month)} · {whenAt(q.created_at)}</span></p>
          <p className="mt-0.5">{q.text}</p>
          {q.status === 'answered' ? (
            <p className="mt-1 rounded-lg bg-canvas p-2"><span className="text-xs text-ink-500">{q.answered_by}: </span>{q.answer}</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2 sm:flex-row">
              <label className="sr-only" htmlFor={`ans-${q.id}`}>Answer to {q.user.name}</label>
              <input id={`ans-${q.id}`} value={draft[q.id] ?? ''} onChange={(e) => setDraft({ ...draft, [q.id]: e.target.value })} maxLength={1000} placeholder="Your answer" className={`${inputCls} !mt-0`} />
              <Button disabled={busy === q.id || (draft[q.id] ?? '').trim().length < 3} onClick={() => void answer(q)}>Answer</Button>
            </div>
          )}
        </li>
      ))}
    </ul>
  )
}
