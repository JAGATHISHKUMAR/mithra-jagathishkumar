import { Save } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { LICENCE_LABEL, storageMbOf, type Plan, type PlanDefinition } from '../../../shared/billing.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { OpLog } from './CustomerPages'
import { Loading } from './OperatorConsole'

// ---------- Plans ----------

export function PlansPage() {
  const [plans, setPlans] = useState<Plan[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ plans: Plan[] }>('/operator/plans', { signal: ctrl.signal }).then(
      (r) => {
        setPlans(r.plans)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])
  return (
    <Page wide>
      <PageTitle
        title="Plans"
        subtitle="Customers pay per active user per month. A change applies at once to every customer on that plan. Maps, routes and AI are included, never charged per call. The starting prices are placeholders: replace them with your price list."
      />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!plans && !error && <Loading />}
      <SelfSignupCard />
      {plans && (
        <div className="grid gap-4 xl:grid-cols-2">
          {plans.map((p) => (
            <PlanEditor key={p.id} plan={p} onSaved={(np) => setPlans((ps) => ps?.map((x) => (x.id === np.id ? np : x)) ?? null)} />
          ))}
        </div>
      )}
    </Page>
  )
}

/**
 * Whether a company may create its own trial account from the MITHRA Admin sign-in page. New accounts start on the
 * Trial plan with one industry set up; they appear under Customers and in the operator log.
 */
function SelfSignupCard() {
  const uid = useId()
  const toast = useToast()
  const [state, setState] = useState<{ open: boolean; locked_by_server: boolean } | null>(null)
  const [reason, setReason] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ open: boolean; locked_by_server: boolean }>('/operator/settings/signup', { signal: ctrl.signal }).then(setState, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [])
  if (!state) return error ? <PlatformErrorNotice error={error} /> : null

  async function change(e: FormEvent) {
    e.preventDefault()
    if (!state) return
    if (reason.trim().length < 3) return setFieldError('Say why (at least 3 characters).')
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ open: boolean; locked_by_server: boolean }>('/operator/settings/signup', { method: 'PUT', body: { open: !state.open, reason: reason.trim() } })
      setState(r)
      setReason('')
      toast.show(r.open ? 'Companies can now create their own trial account.' : 'Self sign-up is off. Only operators create customers.')
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="mb-4 p-5">
      <h2 className="text-base font-semibold text-ink-900">Self sign-up</h2>
      <p className="mt-1 text-sm text-ink-700">
        {state.open
          ? 'On. A company without an account can create one from the MITHRA Admin sign-in page. It starts on the Trial plan with its industry set up, and appears under Customers.'
          : 'Off. Only operators create customers (Customers → New customer).'}
      </p>
      {state.locked_by_server ? (
        <p className="mt-2 text-xs text-ink-500">This server runs with SELF_SIGNUP=off, so it stays off until that setting is removed.</p>
      ) : (
        <form onSubmit={change} noValidate className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-56 flex-1">
            <Labelled label="Reason" htmlFor={`${uid}-reason`} error={fieldError ?? undefined}>
              <input id={`${uid}-reason`} value={reason} onChange={(e) => { setReason(e.target.value); setFieldError(null) }} className={inputCls} placeholder="Kept in the operator log" aria-invalid={!!fieldError || undefined} />
            </Labelled>
          </div>
          <Button type="submit" variant="secondary" disabled={busy}>{state.open ? 'Turn self sign-up off' : 'Turn self sign-up on'}</Button>
        </form>
      )}
      {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}
    </Card>
  )
}

/** A limit as text: empty means unlimited. */
const toText = (n: number | null) => (n === null ? '' : String(n))
const fromText = (s: string): number | null | 'bad' => {
  if (!s.trim()) return null
  const n = Number(s)
  return Number.isInteger(n) && n >= 0 ? n : 'bad'
}

function PlanEditor({ plan, onSaved }: { plan: Plan; onSaved: (p: Plan) => void }) {
  const uid = useId()
  const toast = useToast()
  const d = plan.definition
  const [label, setLabel] = useState(plan.label)
  const [prices, setPrices] = useState({ full: toText(d.per_user_inr_month.full), field: toText(d.per_user_inr_month.field) })
  const [limits, setLimits] = useState<Record<string, string>>(() => ({
    'licences.full': toText(d.licences.full),
    'licences.field': toText(d.licences.field),
    max_modules: toText(d.max_modules),
    storage_mb: toText(storageMbOf(d)),
  }))
  const [trialDays, setTrialDays] = useState(d.trial_days ? String(d.trial_days) : '')
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const bad: Record<string, string> = {}
    const parsed = Object.fromEntries(Object.entries(limits).map(([k, v]) => [k, fromText(v)]))
    for (const [k, v] of Object.entries(parsed)) if (v === 'bad') bad[k] = 'A whole number, or empty for unlimited.'
    const pf = fromText(prices.full)
    const pd = fromText(prices.field)
    if (pf === 'bad') bad['price.full'] = 'A whole number of rupees, or empty for a quoted price.'
    if (pd === 'bad') bad['price.field'] = 'A whole number of rupees, or empty for a quoted price.'
    if (!label.trim()) bad.label = 'Enter a name.'
    if (trialDays && !(Number.isInteger(Number(trialDays)) && Number(trialDays) >= 1 && Number(trialDays) <= 365)) bad.trial = '1 to 365 days, or empty.'
    if (reason.trim().length < 3) bad.reason = 'Say why; it goes in the operator log.'
    setErrors(bad)
    if (Object.keys(bad).length) return
    const n = (k: string) => parsed[k] as number | null
    const definition: PlanDefinition = {
      per_user_inr_month: { full: pf as number | null, field: pd as number | null },
      licences: { full: n('licences.full'), field: n('licences.field') },
      max_modules: n('max_modules'),
      ...(trialDays ? { trial_days: Number(trialDays) } : {}),
      storage_mb: n('storage_mb'),
    }
    setBusy(true)
    try {
      const r = await papi<{ plan: Plan }>(`/operator/plans/${plan.id}`, { method: 'PATCH', body: { label: label.trim(), definition, reason: reason.trim() } })
      onSaved(r.plan)
      setReason('')
      toast.show(`${r.plan.label} saved.`)
    } catch (x) {
      setFormError(x)
    } finally {
      setBusy(false)
    }
  }

  const limitInput = (key: string, label: string, hint?: string) => (
    <Labelled key={key} label={label} htmlFor={`${uid}-${key}`} error={errors[key]} hint={hint ?? 'Empty = unlimited'}>
      <input
        id={`${uid}-${key}`}
        inputMode="numeric"
        value={limits[key]}
        onChange={(e) => setLimits((l) => ({ ...l, [key]: e.target.value }))}
        className={inputCls}
        placeholder="Unlimited"
        aria-invalid={!!errors[key] || undefined}
        aria-describedby={errors[key] ? `${uid}-${key}-err` : `${uid}-${key}-hint`}
      />
    </Labelled>
  )

  return (
    <Card className="p-4">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold text-ink-900">{plan.label}</h2>
          <span className="font-mono text-xs text-ink-500">{plan.id}</span>
        </div>
        {formError ? <PlatformErrorNotice error={formError} /> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <Labelled label="Name" htmlFor={`${uid}-label`} error={errors.label}>
            <input id={`${uid}-label`} value={label} onChange={(e) => setLabel(e.target.value)} className={inputCls} />
          </Labelled>
          <span className="hidden sm:block" aria-hidden />
          {(['full', 'field'] as const).map((t) => (
            <Labelled key={t} label={`₹ per user / month: ${t === 'full' ? 'admins and managers' : 'field officers'}`} htmlFor={`${uid}-price-${t}`} error={errors[`price.${t}`]} hint="Empty = quoted per customer; 0 = free">
              <input id={`${uid}-price-${t}`} inputMode="numeric" value={prices[t]} onChange={(e) => setPrices((x) => ({ ...x, [t]: e.target.value }))} className={inputCls} placeholder="Quoted" aria-invalid={!!errors[`price.${t}`] || undefined} aria-describedby={errors[`price.${t}`] ? `${uid}-price-${t}-err` : `${uid}-price-${t}-hint`} />
            </Labelled>
          ))}
          {limitInput('licences.full', `Most users: ${LICENCE_LABEL.full}`, 'Empty = no cap (each one is billed)')}
          {limitInput('licences.field', `Most users: ${LICENCE_LABEL.field}`, 'Empty = no cap (each one is billed)')}
          {limitInput('max_modules', 'Modules')}
          {limitInput('storage_mb', 'Photo storage (MB)', 'Photos and signatures. Empty = unlimited; always a hard stop.')}
          <Labelled label="Trial length (days)" htmlFor={`${uid}-trial`} error={errors.trial} hint="Used when a customer starts as a trial.">
            <input id={`${uid}-trial`} inputMode="numeric" value={trialDays} onChange={(e) => setTrialDays(e.target.value)} className={inputCls} placeholder="30" aria-describedby={`${uid}-trial-hint`} />
          </Labelled>
        </div>
        <Labelled label="Reason" htmlFor={`${uid}-reason`} error={errors.reason}>
          <input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. 2027 price list" />
        </Labelled>
        <div className="flex justify-end">
          <Button type="submit" disabled={busy}><Save className="size-4" aria-hidden /> Save {plan.label}</Button>
        </div>
      </form>
    </Card>
  )
}

// ---------- Operator log ----------

type LogEntry = { op_audit_id: number; at: string; actor_name: string; action: string; reason: string | null; detail: Record<string, unknown>; tenant_id: string | null; tenant_name: string | null }

export function OperatorLogPage() {
  const [entries, setEntries] = useState<LogEntry[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ entries: LogEntry[] }>('/operator/audit', { signal: ctrl.signal }).then(
      (r) => {
        setEntries(r.entries)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])
  return (
    <Page>
      <PageTitle title="Operator log" subtitle="Every change an operator made to a customer account or plan, with the reason. Entries cannot be edited or deleted." />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!entries && !error && <Loading />}
      {entries && <Card className="px-4 py-2"><OpLog entries={entries} showCustomer /></Card>}
    </Page>
  )
}
