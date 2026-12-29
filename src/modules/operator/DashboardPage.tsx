import { AlertTriangle, ArrowRight, Bot, Info, OctagonAlert, Send, Sparkles } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import type { Metric } from '../../../shared/billing.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { papi } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { fmtNumber } from './format'
import { Loading } from './OperatorConsole'

type Insight = { id: string; severity: 'high' | 'medium' | 'low'; tenant_id: string | null; tenant_name: string | null; title: string; why: string; action: { label: string; to: string } }

type Dashboard = {
  month: string
  customers: { total: number; active: number; trial: number; trial_ended: number; suspended: number; closed: number }
  users: { full: number; field: number }
  revenue: { monthly: number; quoted: number; paying: number }
  invoices: { due: { count: number; amount: number }; overdue: { count: number; amount: number }; paid_this_month: { count: number; amount: number } }
  trials: { id: string; name: string; ends_on: string; days_left: number }[]
  top: { id: string; name: string; plan: string; users: { full: number; field: number }; bill: number }[]
  usage: { metric: Metric; label: string; used: number }[]
  insights: Insight[]
  suspend_after_days: number
}

const inr = (n: number) => `₹${fmtNumber(n)}`
const plural = (n: number, one: string, many: string) => `${fmtNumber(n)} ${n === 1 ? one : many}`

/** The Console home: the business at a glance, what needs a decision, and an assistant to ask. */
export function DashboardPage() {
  const [d, setD] = useState<Dashboard | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Dashboard>('/operator/dashboard', { signal: ctrl.signal }).then(
      (r) => {
        setD(r)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  return (
    <Page wide>
      <PageTitle title="Dashboard" subtitle={d ? `${d.month} · subscriptions are billed per active user per month` : 'Subscriptions are billed per active user per month'} />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!d && !error && <Loading />}
      {d && (
        <div className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Tile label="Revenue this month" value={inr(d.revenue.monthly)} note={`${d.revenue.paying} paying customer${d.revenue.paying === 1 ? '' : 's'}${d.revenue.quoted ? ` · ${d.revenue.quoted} on quoted prices` : ''}`} />
            <Tile label="Customers" value={fmtNumber(d.customers.active)} unit="active" note={`${d.customers.trial} on trial${d.customers.trial_ended ? ` · ${d.customers.trial_ended} trial ended` : ''} · ${d.customers.suspended} suspended`} to="/operator/customers" />
            <Tile label="Users" value={fmtNumber(d.users.full + d.users.field)} note={`${plural(d.users.full, 'admin or manager', 'admins and managers')} · ${fmtNumber(d.users.field)} field`} />
            <Tile
              label="Unpaid invoices"
              value={inr(d.invoices.due.amount)}
              note={d.invoices.overdue.count ? `${d.invoices.overdue.count} overdue: ${inr(d.invoices.overdue.amount)}` : `${d.invoices.due.count} unpaid, none overdue`}
              tone={d.invoices.overdue.count ? 'bad' : 'ok'}
              to={d.invoices.overdue.count ? '/operator/billing?status=overdue' : '/operator/billing?status=due'}
            />
          </div>

          <div className="grid gap-4 lg:grid-cols-[1fr_26rem]">
            <div className="flex min-w-0 flex-col gap-4">
              <Card className="p-4">
                <h2 className="text-sm font-semibold text-ink-900">Needs attention</h2>
                <p className="text-xs text-ink-500">Suggestions from fixed rules, each with the facts behind it. Nothing happens until someone acts on the customer’s page or in Billing. Suspension is suggested after {d.suspend_after_days} days past due.</p>
                {d.insights.length === 0 ? (
                  <p className="mt-3 text-sm text-ink-500">Nothing needs attention: no overdue invoices, ending trials or idle customers.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-line">
                    {d.insights.map((i) => <InsightItem key={i.id} i={i} />)}
                  </ul>
                )}
              </Card>
              <div className="grid gap-4 md:grid-cols-2">
                <Card className="p-4">
                  <h2 className="text-sm font-semibold text-ink-900">Biggest customers this month</h2>
                  {d.top.length === 0 ? <p className="mt-2 text-sm text-ink-500">No paying customers yet.</p> : (
                    <ol className="mt-2 flex flex-col gap-1.5 text-sm">
                      {d.top.map((t) => (
                        <li key={t.id} className="flex items-baseline justify-between gap-2">
                          <Link to={`/operator/customers/${t.id}`} className="truncate font-medium text-brand-700 hover:underline">{t.name}</Link>
                          <span className="shrink-0 tabular-nums">{inr(t.bill)} <span className="text-xs text-ink-500">· {plural(t.users.full + t.users.field, 'user', 'users')}</span></span>
                        </li>
                      ))}
                    </ol>
                  )}
                </Card>
                <Card className="p-4">
                  <h2 className="text-sm font-semibold text-ink-900">Trials</h2>
                  {d.trials.length === 0 ? <p className="mt-2 text-sm text-ink-500">No customer is on a trial.</p> : (
                    <ul className="mt-2 flex flex-col gap-1.5 text-sm">
                      {d.trials.map((t) => (
                        <li key={t.id} className="flex items-baseline justify-between gap-2">
                          <Link to={`/operator/customers/${t.id}`} className="truncate font-medium text-brand-700 hover:underline">{t.name}</Link>
                          <span className={`shrink-0 text-xs ${t.days_left <= 7 ? 'font-semibold text-amber-800' : 'text-ink-500'}`}>{t.days_left <= 0 ? 'ends today' : `${t.days_left} days left`}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              </div>
              <Card className="p-4">
                <h2 className="text-sm font-semibold text-ink-900">Use this month, all customers</h2>
                <p className="text-xs text-ink-500">Recorded to reconcile MITHRA’s own Mappls World and AI bills. Included in the subscription: never charged to customers.</p>
                <dl className="mt-2 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                  {d.usage.map((u) => (
                    <div key={u.metric} className="flex justify-between gap-2"><dt className="text-ink-500">{u.label}</dt><dd className="tabular-nums font-medium">{fmtNumber(u.used)}</dd></div>
                  ))}
                </dl>
                <p className="mt-2 text-xs text-ink-500">Paid this month: {d.invoices.paid_this_month.count} invoice{d.invoices.paid_this_month.count === 1 ? '' : 's'}, {inr(d.invoices.paid_this_month.amount)}.</p>
              </Card>
            </div>
            <Assistant />
          </div>
        </div>
      )}
    </Page>
  )
}

function Tile({ label, value, unit, note, tone, to }: { label: string; value: string; unit?: string; note: string; tone?: 'ok' | 'bad'; to?: string }) {
  const inner = (
    <>
      <p className="text-xs font-medium text-ink-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums text-ink-900">{value}{unit && <span className="ml-1 text-sm font-normal text-ink-500">{unit}</span>}</p>
      <p className={`mt-0.5 text-xs ${tone === 'bad' ? 'font-medium text-red-800' : 'text-ink-500'}`}>{tone === 'bad' && <AlertTriangle className="mr-1 inline size-3.5" aria-hidden />}{note}</p>
    </>
  )
  return to ? <Link to={to} className="block rounded-card border border-line bg-surface p-4 shadow-card hover:border-brand-600">{inner}</Link> : <Card className="p-4">{inner}</Card>
}

const SEVERITY = {
  high: { label: 'Act now', Icon: OctagonAlert, cls: 'text-red-800' },
  medium: { label: 'This week', Icon: AlertTriangle, cls: 'text-amber-800' },
  low: { label: 'Worth a look', Icon: Info, cls: 'text-ink-500' },
} as const

function InsightItem({ i }: { i: Insight }) {
  const s = SEVERITY[i.severity]
  return (
    <li className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5">
      <span className={`inline-flex w-24 shrink-0 items-center gap-1 text-xs font-semibold ${s.cls}`}><s.Icon className="size-3.5" aria-hidden /> {s.label}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-ink-900">{i.title}</p>
        <p className="text-xs text-ink-500"><span className="font-medium">Why: </span>{i.why}</p>
      </div>
      <Link to={i.action.to} className="inline-flex shrink-0 items-center gap-1 text-sm font-medium text-brand-700 hover:underline">{i.action.label} <ArrowRight className="size-3.5" aria-hidden /></Link>
    </li>
  )
}

type Answer = { lines: string[]; customers: { id: string; name: string }[]; source: 'rules' | 'ai'; model: string | null; basis: string; note: string | null }

const SUGGESTED = ['Who has not paid?', 'Whom should we suspend?', 'Which trials end soon?', 'What is this month’s revenue?', 'Which customers are idle?']

/** Ask about customers, billing and usage. It answers from account-level facts only and never acts. */
function Assistant() {
  const uid = useId()
  const [q, setQ] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const [answer, setAnswer] = useState<Answer | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  async function ask(question: string) {
    if (question.trim().length < 2) return
    setBusy(true)
    setError(null)
    setAsked(question.trim())
    try {
      const r = await papi<{ answer: Answer }>('/operator/assistant/ask', { method: 'POST', body: { question: question.trim() } })
      setAnswer(r.answer)
      setQ('')
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="flex flex-col p-4 lg:self-start">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Sparkles className="size-4 text-brand-600" aria-hidden /> Assistant</h2>
      <p className="text-xs text-ink-500">Ask about customers, payments, trials, revenue or usage. It reads account-level facts (no customer records), shows what it used, and never changes anything.</p>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {SUGGESTED.map((s) => (
          <button key={s} type="button" disabled={busy} onClick={() => void ask(s)} className="rounded-full bg-brand-50 px-2.5 py-1 text-xs font-medium text-brand-700 hover:bg-brand-100 disabled:opacity-50">{s}</button>
        ))}
      </div>
      <form onSubmit={(e: FormEvent) => { e.preventDefault(); void ask(q) }} className="mt-3 flex gap-2">
        <label htmlFor={`${uid}-q`} className="sr-only">Question for the assistant</label>
        <input id={`${uid}-q`} value={q} onChange={(e) => setQ(e.target.value)} className={`${inputCls} mt-0`} placeholder="e.g. How is Acme Logistics doing?" maxLength={500} />
        <Button type="submit" disabled={busy || q.trim().length < 2} aria-label="Ask"><Send className="size-4" aria-hidden /></Button>
      </form>
      <div aria-live="polite" className="mt-3">
        {busy && <Loading />}
        {error ? <PlatformErrorNotice error={error} /> : null}
        {answer && !busy && (
          <div className="rounded-xl border border-line bg-canvas p-3">
            {asked && <p className="mb-2 text-xs font-medium text-ink-500">“{asked}”</p>}
            <ul className="flex flex-col gap-1.5 text-sm text-ink-900">
              {answer.lines.map((l, n) => <li key={n}>{l}</li>)}
            </ul>
            {answer.customers.length > 0 && (
              <p className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {answer.customers.map((c) => <Link key={c.id} to={`/operator/customers/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link>)}
              </p>
            )}
            <p className="mt-2 flex items-start gap-1 border-t border-line pt-2 text-[11px] text-ink-500">
              <Bot className="mt-px size-3.5 shrink-0" aria-hidden />
              <span>
                {answer.source === 'ai' ? `AI (${answer.model})` : 'Rule-based'} · Based on: {answer.basis}
                {answer.note && <span className="block">{answer.note}</span>}
              </span>
            </p>
          </div>
        )}
      </div>
    </Card>
  )
}
