import { SignInLinks } from '../auth/SignInLinks'
import { portalLink } from '../../services/auth/portal'
import { ArrowLeft, Building2, Plus, Save } from 'lucide-react'
import { BillingDetailsCard, type Billing, type TaxInfo } from './TaxPages'
import { useEffect, useId, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { METRICS, TENANT_STATUSES, type Metric, type Plan, type TenantStatus } from '../../../shared/billing.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { AccountStatusPill, BillTable, LicenceLine, StorageMeter, UsageList, type AccountSummary } from './AccountParts'
import { fmtDate, fmtLimit, fmtNumber, fmtPerUser, fmtPlanPrice } from './format'
import { InvoiceTable } from './BillingPages'
import { Loading } from './OperatorConsole'
import { useStaffRole } from './staffRole'

type ModuleInfo = { id: string; label: string; industry: string; pattern: string }
type Overview = { tenants: AccountSummary[]; unattributed: Record<Metric, number>; modules: ModuleInfo[]; plans: Plan[] }

/** Load a GET once (and again on retry). */
function useGet<T>(path: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<T>(path, { signal: ctrl.signal }).then(
      (r) => {
        setData(r)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [path, attempt])
  return { data, setData, error, retry: () => setAttempt((a) => a + 1) }
}

const STATUS_LABEL: Record<TenantStatus, string> = { trial: 'Trial', active: 'Active', suspended: 'Suspended', closed: 'Closed' }

// ---------- List ----------

export function CustomersPage() {
  const { data, error, retry } = useGet<Overview>('/operator/overview')
  const ops = useStaffRole() === 'super_admin'
  return (
    <Page wide>
      <PageTitle
        title="Customers"
        subtitle="Each customer organisation, its plan and what it used this month. Usage is counted at the MITHRA server for each customer."
        actions={ops && <ButtonLink to="/operator/customers/new"><Plus className="size-4" aria-hidden /> New customer</ButtonLink>}
      />
      {error ? <PlatformErrorNotice error={error} onRetry={retry} /> : null}
      <SignInLinks className="mb-4" portals={['admin', 'manager', 'field', 'console']} intro="Give a new customer’s admin the MITHRA Admin link. Their admin hands the Manager and Field links to their own people. The Console link is for MITHRA staff only." />
      {!data && !error && <Loading />}
      {data && data.tenants.length === 0 && <Card><EmptyState icon={Building2} title="No customers yet">Create the first customer account.</EmptyState></Card>}
      {data && data.tenants.length > 0 && (
        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                <tr>
                  <th scope="col" className="px-4 py-2.5">Customer</th>
                  <th scope="col" className="px-4 py-2.5">Status</th>
                  <th scope="col" className="px-4 py-2.5">Plan</th>
                  <th scope="col" className="px-4 py-2.5">Modules</th>
                  <th scope="col" className="px-4 py-2.5 text-right">Users (full · field)</th>
                  <th scope="col" className="px-4 py-2.5 text-right">This month</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {data.tenants.map((t) => (
                  <tr key={t.tenant.id}>
                    <td className="px-4 py-2.5">
                      <Link to={`/operator/customers/${t.tenant.id}`} className="font-medium text-brand-700 hover:underline">{t.tenant.name}</Link>
                      <span className="block text-xs text-ink-500">Since {fmtDate(t.tenant.created_at)}</span>
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">
                      <AccountStatusPill status={t.tenant.effective_status} />
                      {t.tenant.trial_ends_at && t.tenant.status === 'trial' && <span className="block text-xs text-ink-500">Ends {fmtDate(t.tenant.trial_ends_at)}</span>}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5">{t.plan.label}</td>
                    <td className="px-4 py-2.5">{t.modules.filter((m) => m.enabled).map((m) => m.label).join(', ') || '—'}</td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right tabular-nums">
                      {t.licences.map((l) => (l.limit === null ? String(l.used) : `${l.used}/${fmtNumber(l.limit)}`)).join(' · ')}
                    </td>
                    <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums">{t.bill.total === null ? 'Quoted' : `₹${fmtNumber(t.bill.total)}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
      {data && (
        <Card className="mt-4 p-4">
          <h2 className="text-sm font-semibold text-ink-900">Not attributed to a customer this month</h2>
          <p className="mt-0.5 text-xs text-ink-500">Map calls that reached the server without a signed-in customer: the built-in demo, or a session that had ended. They are on the Mappls World bill but on no customer’s.</p>
          <dl className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
            {(Object.keys(METRICS) as Metric[]).map((m) => (
              <div key={m} className="flex gap-1.5">
                <dt className="text-ink-500">{METRICS[m].label}:</dt>
                <dd className="tabular-nums font-medium">{fmtNumber(data.unattributed[m] ?? 0)}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}
    </Page>
  )
}

// ---------- Shared form pieces ----------

/** A customer works in one industry: MITHRA sets the account up with one module; their admin builds the rest. */
function ModulePicker({ modules, chosen, onChange, idPrefix }: { modules: ModuleInfo[]; chosen: string[]; onChange: (ids: string[]) => void; max?: number | null; idPrefix: string }) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-ink-900">Industry</legend>
      <p className="text-xs text-ink-500">A customer works in one industry. Its module brings the forms, workflow and logic; their admin builds anything else as their own.{chosen.length > 1 ? ' This customer has several from before; choosing one replaces them.' : ''}</p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Industry">
        {modules.map((m) => {
          const on = chosen.includes(m.id)
          return (
            <label key={m.id} htmlFor={`${idPrefix}-${m.id}`} className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 ${on ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
              <input id={`${idPrefix}-${m.id}`} type="radio" name={`${idPrefix}-industry`} className="mt-0.5 size-4 accent-brand-600" checked={on && chosen.length === 1} onChange={() => onChange([m.id])} />
              <span>
                <span className="block text-sm font-medium text-ink-900">{m.label}</span>
                <span className="block text-xs text-ink-500">{m.industry} · {m.pattern}</span>
              </span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

function PlanSelect({ id, plans, value, onChange }: { id: string; plans: Plan[]; value: string; onChange: (v: string) => void }) {
  return (
    <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
      {plans.map((p) => (
        <option key={p.id} value={p.id}>{p.label} — {fmtPlanPrice(p.definition)}</option>
      ))}
    </select>
  )
}

function PlanFacts({ plan }: { plan: Plan }) {
  const d = plan.definition
  return (
    <p className="mt-1 text-xs text-ink-500">
      Billed per active user per month: {fmtPerUser(d.per_user_inr_month.full)} for admins and managers, {fmtPerUser(d.per_user_inr_month.field)} for field officers.
      {d.licences.full !== null || d.licences.field !== null ? ` Up to ${fmtLimit(d.licences.full)} admin/manager and ${fmtLimit(d.licences.field)} field users.` : ' No cap on users.'}
      {d.trial_days ? ` Trial: ${d.trial_days} days.` : ''} Maps, routes and AI are included.
    </p>
  )
}

/** Field errors by path from the server envelope; the rest is shown above the form. */
function useIssues() {
  const [fields, setFields] = useState<Record<string, string>>({})
  const [form, setForm] = useState<unknown>(null)
  return {
    fields,
    form,
    clear: () => {
      setFields({})
      setForm(null)
    },
    setFields,
    take: (e: unknown) => {
      if (e instanceof PlatformApiError && e.issues.some((i) => i.path)) setFields(Object.fromEntries(e.issues.filter((i) => i.path).map((i) => [String(i.path), i.message])))
      else setForm(e)
    },
  }
}

// ---------- New customer ----------

export function NewCustomerPage() {
  const uid = useId()
  const navigate = useNavigate()
  const toast = useToast()
  const { data, error, retry } = useGet<Overview>('/operator/overview')
  const [name, setName] = useState('')
  const [planId, setPlanId] = useState('trial')
  const [modules, setModules] = useState<string[]>([])
  const [status, setStatus] = useState<'trial' | 'active'>('trial')
  const [adminName, setAdminName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPhone, setAdminPhone] = useState('')
  const [setupNow, setSetupNow] = useState(true)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useIssues()

  const plan = data?.plans.find((p) => p.id === planId) ?? null
  const max = plan?.definition.max_modules ?? null

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (name.trim().length < 2) missing.name = 'Enter the company name.'
    if (!modules.length) missing.modules = 'Choose the company’s industry.'
    if (!adminName.trim()) missing['admin.name'] = 'Enter the contact person’s name.'
    if (!username.trim()) missing['admin.username'] = 'Choose a username.'
    if (password && password.length < 8) missing['admin.password'] = 'Use at least 8 characters.'
    if (!password && !adminEmail.trim() && !adminPhone.trim()) missing['admin.password'] = 'Give them a password, a Google email or a mobile number.'
    if (reason.trim().length < 3) missing.reason = 'Say why, for example the order or pilot reference.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      const r = await papi<{ account: AccountSummary; industry: { label: string } | null; industry_error: string | null }>('/operator/tenants', {
        body: { name: name.trim(), plan_id: planId, modules, status, admin: { name: adminName.trim(), username: username.trim(), password, email: adminEmail.trim(), phone: adminPhone.trim() }, reason: reason.trim(), setup_industry: setupNow },
      })
      const setUp = r.industry ? ` ${r.industry.label} is set up and live.` : r.industry_error ? ` The industry could not be set up (${r.industry_error}); their admin can do it from Admin → Industry.` : ''
      toast.show(`${r.account.tenant.name} created.${setUp} ${password ? `Give ${adminName.trim()} the username and password` : `${adminName.trim()} signs in with ${adminEmail.trim() ? 'Google' : 'their mobile number'}`} at MITHRA Admin: ${portalLink('admin')}`)
      navigate(`/operator/customers/${r.account.tenant.id}`)
    } catch (x) {
      err.take(x)
      setBusy(false)
    }
  }

  const field = (key: string) => ({ 'aria-invalid': !!err.fields[key] || undefined, 'aria-describedby': err.fields[key] ? `${uid}-${key}-err` : undefined })

  return (
    <Page>
      <Link to="/operator/customers" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> Customers</Link>
      <PageTitle title="New customer" subtitle="The company, its contact person and its industry. The contact person signs in to MITHRA Admin, adds their people and changes forms, names and logic." />
      {error ? <PlatformErrorNotice error={error} onRetry={retry} /> : null}
      {!data && !error && <Loading />}
      {data && (
        <form onSubmit={submit} noValidate>
          <Card className="flex flex-col gap-4 p-5">
            {err.form ? <PlatformErrorNotice error={err.form} /> : null}
            <Labelled label="Company name" htmlFor={`${uid}-name`} error={err.fields.name}>
              <input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} autoComplete="organization" {...field('name')} />
            </Labelled>
            <fieldset className="grid gap-4 border-t border-line pt-4 sm:grid-cols-3">
              <legend className="mb-1 text-sm font-semibold text-ink-900">Contact person</legend>
              <p className="-mt-2 text-xs text-ink-500 sm:col-span-3">They become the company’s org admin and sign in to MITHRA Admin.</p>
              <Labelled label="Name" htmlFor={`${uid}-admin.name`} error={err.fields['admin.name']}>
                <input id={`${uid}-admin.name`} value={adminName} onChange={(e) => setAdminName(e.target.value)} className={inputCls} autoComplete="off" {...field('admin.name')} />
              </Labelled>
              <Labelled label="Mobile number" htmlFor={`${uid}-admin.phone`} error={err.fields['admin.phone']} hint="Optional: also lets them sign in with an SMS code.">
                <input id={`${uid}-admin.phone`} type="tel" value={adminPhone} onChange={(e) => setAdminPhone(e.target.value)} className={inputCls} autoComplete="off" {...field('admin.phone')} />
              </Labelled>
              <Labelled label="Email (Google account)" htmlFor={`${uid}-admin.email`} error={err.fields['admin.email']} hint="Optional: also lets them use “Continue with Google”.">
                <input id={`${uid}-admin.email`} type="email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} className={inputCls} autoComplete="off" spellCheck={false} {...field('admin.email')} />
              </Labelled>
              <Labelled label="Username" htmlFor={`${uid}-admin.username`} error={err.fields['admin.username']} hint="Unique across every customer.">
                <input id={`${uid}-admin.username`} value={username} onChange={(e) => setUsername(e.target.value)} className={inputCls} autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('admin.username')} />
              </Labelled>
              <Labelled label="Password" htmlFor={`${uid}-admin.password`} error={err.fields['admin.password']} hint="At least 8 characters. Optional with Google or mobile.">
                <input id={`${uid}-admin.password`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" {...field('admin.password')} />
              </Labelled>
            </fieldset>
            <div className="border-t border-line pt-4">
              <ModulePicker modules={data.modules} chosen={modules} onChange={setModules} max={max} idPrefix={`${uid}-mod`} />
              {(err.fields.modules) && <p id={`${uid}-modules-err`} className="mt-1 text-xs font-medium text-status-overdue">{err.fields.modules}</p>}
              <label htmlFor={`${uid}-setup`} className="mt-3 flex cursor-pointer items-start gap-2.5">
                <input id={`${uid}-setup`} type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={setupNow} onChange={(e) => setSetupNow(e.target.checked)} />
                <span>
                  <span className="block text-sm font-medium text-ink-900">Set up the industry now</span>
                  <span className="block text-xs text-ink-500">Publishes its forms, workflow, rules and app, so the contact person starts with them ready and renames or changes what they need. Untick to let them review it first.</span>
                </span>
              </label>
            </div>
            <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
              <Labelled label="Plan" htmlFor={`${uid}-plan`}>
                <PlanSelect
                  id={`${uid}-plan`}
                  plans={data.plans}
                  value={planId}
                  onChange={(v) => {
                    setPlanId(v)
                    const m = data.plans.find((p) => p.id === v)?.definition.max_modules ?? null
                    if (m !== null) setModules((ms) => ms.slice(0, m))
                  }}
                />
              </Labelled>
              <Labelled label="Start as" htmlFor={`${uid}-status`} hint={status === 'trial' ? `The trial ends after ${plan?.definition.trial_days ?? 30} days; sign-in stops until you act.` : 'A paying customer.'}>
                <select id={`${uid}-status`} value={status} onChange={(e) => setStatus(e.target.value as 'trial' | 'active')} className={inputCls}>
                  <option value="trial">Trial</option>
                  <option value="active">Active</option>
                </select>
              </Labelled>
            </div>
            {plan && <PlanFacts plan={plan} />}
            <Labelled label="Reason" htmlFor={`${uid}-reason`} error={err.fields.reason} hint="Kept in the operator log and shown in the customer’s own audit log.">
              <input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Pilot agreed on 23 Dec, order PO-1042" {...field('reason')} />
            </Labelled>
            <div className="flex justify-end">
              <Button type="submit" disabled={busy}><Plus className="size-4" aria-hidden /> Create customer</Button>
            </div>
          </Card>
        </form>
      )}
    </Page>
  )
}

// ---------- Detail ----------

type Detail = {
  account: AccountSummary
  usage_by_day: { day: string; metric: Metric; qty: number }[]
  people: { role: string; active: number; n: number }[]
  operator_log: { op_audit_id: number; at: string; actor_name: string; action: string; reason: string | null; detail: Record<string, unknown> }[]
}

export function CustomerDetailPage() {
  const { id = '' } = useParams()
  const { data, setData, error, retry } = useGet<Detail>(`/operator/tenants/${encodeURIComponent(id)}`)
  const overview = useGet<Overview>('/operator/overview')
  const ops = useStaffRole() === 'super_admin'
  if (error) return <Page><PlatformErrorNotice error={error} onRetry={retry} /></Page>
  if (!data || !overview.data) return <Page><Loading /></Page>
  const a = data.account
  const days = [...new Set(data.usage_by_day.map((u) => u.day))].sort().reverse()
  const qty = (day: string, m: Metric) => data.usage_by_day.find((u) => u.day === day && u.metric === m)?.qty ?? 0
  return (
    <Page wide>
      <Link to="/operator/customers" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> Customers</Link>
      <PageTitle
        title={a.tenant.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <AccountStatusPill status={a.tenant.effective_status} /> {a.plan.label} · {a.bill.total === null ? 'quoted' : `₹${fmtNumber(a.bill.total)} this month`} · since {fmtDate(a.tenant.created_at)}
            {a.tenant.status === 'trial' && a.tenant.trial_ends_at && <> · trial ends {fmtDate(a.tenant.trial_ends_at)}</>}
          </span>
        }
      />
      {a.tenant.status_reason && (a.tenant.status === 'suspended' || a.tenant.status === 'closed') && (
        <p role="status" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-900">
          {STATUS_LABEL[a.tenant.status]}: {a.tenant.status_reason}. No one in this organisation can sign in or load maps.
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-[1fr_24rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink-900">Subscription this month ({a.month})</h2>
            <div className="mt-2"><BillTable bill={a.bill} /></div>
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink-900">Use this month</h2>
            <p className="mb-3 text-xs text-ink-500">Recorded to reconcile MITHRA’s own Mappls World and AI bills. Not charged to the customer, not limited.</p>
            <UsageList usage={a.usage} />
          </Card>
          {a.storage && <Card className="p-4"><StorageMeter s={a.storage} /></Card>}
          <Card className="overflow-hidden">
            <h2 className="px-4 pt-4 text-sm font-semibold text-ink-900">Invoices</h2>
            {a.invoices.length === 0 ? <p className="px-4 pb-4 pt-1 text-sm text-ink-500">No invoices yet. Issue them from Billing.</p> : <div className="mt-2"><InvoiceTable invoices={a.invoices} onChanged={retry} /></div>}
          </Card>
          <Card className="overflow-hidden">
            <h2 className="px-4 pt-4 text-sm font-semibold text-ink-900">By day, last 30 days</h2>
            {days.length === 0 ? (
              <p className="px-4 pb-4 pt-1 text-sm text-ink-500">No usage yet.</p>
            ) : (
              <div className="mt-2 max-h-80 overflow-auto">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
                    <tr>
                      <th scope="col" className="px-4 py-2">Day (IST)</th>
                      {(Object.keys(METRICS) as Metric[]).map((m) => <th key={m} scope="col" className="px-4 py-2 text-right">{METRICS[m].label}</th>)}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {days.map((d) => (
                      <tr key={d}>
                        <td className="whitespace-nowrap px-4 py-1.5">{fmtDate(`${d}T00:00:00+05:30`)}</td>
                        {(Object.keys(METRICS) as Metric[]).map((m) => <td key={m} className="px-4 py-1.5 text-right tabular-nums">{fmtNumber(qty(d, m))}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink-900">Operator changes to this account</h2>
            <OpLog entries={data.operator_log} />
          </Card>
        </div>
        <div className="flex min-w-0 flex-col gap-4">
          <Card className="p-4">
            <h2 className="text-sm font-semibold text-ink-900">Users</h2>
            <div className="mt-2 flex flex-col gap-1.5">{a.licences.map((l) => <LicenceLine key={l.type} l={l} />)}</div>
            <p className="mt-2 text-xs text-ink-500">
              People: {data.people.filter((p) => p.active).reduce((s, p) => s + p.n, 0)} active, {data.people.filter((p) => !p.active).reduce((s, p) => s + p.n, 0)} switched off. Their names stay with the customer.
            </p>
          </Card>
          {a.tenant.id !== 'tnt_platform' && <AccountStanding account={a} onSaved={(account) => { setData({ ...data, account }); retry() }} />}
          {a.tenant.id !== 'tnt_platform' && <StaffBillingDetails tenantId={a.tenant.id} onSaved={retry} />}
          {ops && <ChangeAccount account={a} plans={overview.data.plans} modules={overview.data.modules} onSaved={(account) => setData({ ...data, account })} onLogged={retry} />}
          {ops && a.tenant.id !== 'tnt_platform' && <AddAdmin tenantId={a.tenant.id} tenantName={a.tenant.name} onAdded={(account) => { setData({ ...data, account }); retry() }} />}
        </div>
      </div>
    </Page>
  )
}

/** The customer's billing details for tax invoices, which finance and operators can fill in for the customer. */
function StaffBillingDetails({ tenantId, onSaved }: { tenantId: string; onSaved: () => void }) {
  const { data, error, retry } = useGet<{ billing: Billing | null; tax: TaxInfo }>(`/operator/tenants/${encodeURIComponent(tenantId)}/billing`)
  if (error) return <PlatformErrorNotice error={error} onRetry={retry} />
  if (!data) return null
  return <BillingDetailsCard path={`/operator/tenants/${encodeURIComponent(tenantId)}/billing`} initial={data.billing} tax={data.tax} who="staff" onSaved={onSaved} />
}

/** Add an org admin to an existing customer: the way in for an account whose admin left, or the demo organisation. */
/**
 * Suspend a customer that does not pay (everyone there is signed out; data is kept), or restore it once it has.
 * Finance and operators both can; the reason is shown to the customer.
 */
function AccountStanding({ account: a, onSaved }: { account: AccountSummary; onSaved: (a: AccountSummary) => void }) {
  const uid = useId()
  const toast = useToast()
  const suspended = a.tenant.status === 'suspended'
  const unpaid = a.invoices.filter((i) => i.status === 'due')
  const overdue = unpaid.filter((i) => i.overdue_days > 0)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  if (a.tenant.status === 'closed') return null
  const suggested = overdue.length ? `Unpaid invoice${overdue.length > 1 ? 's' : ''} ${overdue.map((i) => i.number).join(', ')}` : ''

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const r = await papi<{ account: AccountSummary }>(`/operator/tenants/${a.tenant.id}/${suspended ? 'restore' : 'suspend'}`, { method: 'POST', body: { reason: reason.trim() } })
      toast.show(suspended ? `${a.tenant.name} restored: they can sign in again.` : `${a.tenant.name} suspended: everyone there is signed out.`)
      setReason('')
      onSaved(r.account)
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4">
      <form onSubmit={submit} noValidate className="flex flex-col gap-3">
        <div>
          <h2 className="text-sm font-semibold text-ink-900">{suspended ? 'Restore access' : 'Payment and access'}</h2>
          <p className="text-xs text-ink-500">
            {unpaid.length === 0 ? 'No unpaid invoices.' : `${unpaid.length} unpaid: ₹${fmtNumber(unpaid.reduce((s, i) => s + i.amount, 0))}${overdue.length ? `, ${overdue.length} overdue (up to ${Math.max(...overdue.map((i) => i.overdue_days))} days)` : ''}.`}{' '}
            {suspended ? 'Restoring lets everyone sign in again.' : 'Suspending signs everyone out and stops sign-in until restored. Their data is kept.'}
          </p>
        </div>
        {error ? <PlatformErrorNotice error={error} /> : null}
        <Labelled label="Reason" htmlFor={`${uid}-reason`} hint="The customer can read this.">
          <input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder={suspended ? 'e.g. Payment received, UTR 4021…' : suggested || 'e.g. Invoice unpaid after reminders'} aria-describedby={`${uid}-reason-hint`} />
        </Labelled>
        {!suspended && suggested && !reason && (
          <button type="button" onClick={() => setReason(`${suggested} past due`)} className="self-start text-xs font-medium text-brand-700 hover:underline">Use “{suggested} past due”</button>
        )}
        <div className="flex justify-end">
          <Button type="submit" disabled={busy || reason.trim().length < 3} variant={suspended ? 'primary' : 'secondary'} className={suspended ? '' : 'text-red-800'}>
            {suspended ? 'Restore access' : `Suspend ${a.tenant.name}`}
          </Button>
        </div>
      </form>
    </Card>
  )
}

function AddAdmin({ tenantId, tenantName, onAdded }: { tenantId: string; tenantName: string; onAdded: (a: AccountSummary) => void }) {
  const uid = useId()
  const toast = useToast()
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useIssues()

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    const missing: Record<string, string> = {}
    if (!password && !email.trim() && !phone.trim()) missing.password = 'Give them a password, a Google email or a mobile number.'
    if (reason.trim().length < 3) missing.reason = 'Say why; the customer can read this.'
    if (Object.keys(missing).length) return err.setFields(missing)
    setBusy(true)
    try {
      const r = await papi<{ admin: { username: string; name: string }; account: AccountSummary }>(`/operator/tenants/${tenantId}/admins`, {
        method: 'POST',
        body: { name: name.trim(), username: username.trim(), password, email: email.trim(), phone: phone.trim(), reason: reason.trim() },
      })
      onAdded(r.account)
      setName('')
      setUsername('')
      setPassword('')
      setEmail('')
      setPhone('')
      setReason('')
      toast.show(`${r.admin.name} can now sign in to ${tenantName} as ${r.admin.username} at MITHRA Admin: ${portalLink('admin')}`)
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(false)
    }
  }

  const field = (k: string) => ({ 'aria-invalid': !!err.fields[k] || undefined, 'aria-describedby': err.fields[k] ? `${uid}-${k}-err` : undefined })

  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold text-ink-900">Add an org admin</h2>
      <p className="mt-1 text-xs text-ink-500">For a customer whose admin has left, or to hand an account over. The admin adds everyone else in Admin → Users.</p>
      <form onSubmit={submit} noValidate className="mt-3 flex flex-col gap-3">
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        <Labelled label="Name" htmlFor={`${uid}-name`} error={err.fields.name}>
          <input id={`${uid}-name`} value={name} onChange={(e) => setName(e.target.value)} className={inputCls} {...field('name')} />
        </Labelled>
        <Labelled label="Username" htmlFor={`${uid}-username`} error={err.fields.username} hint="Unique across every customer.">
          <input id={`${uid}-username`} value={username} onChange={(e) => setUsername(e.target.value)} className={inputCls} autoCapitalize="none" spellCheck={false} autoComplete="off" {...field('username')} />
        </Labelled>
        <Labelled label="Password" htmlFor={`${uid}-password`} error={err.fields.password} hint="At least 8 characters. Optional with Google or mobile.">
          <input id={`${uid}-password`} type="password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputCls} autoComplete="new-password" {...field('password')} />
        </Labelled>
        <Labelled label="Google account email" htmlFor={`${uid}-email`} error={err.fields.email} hint="Optional: “Continue with Google”.">
          <input id={`${uid}-email`} type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} autoComplete="off" spellCheck={false} {...field('email')} />
        </Labelled>
        <Labelled label="Mobile number" htmlFor={`${uid}-phone`} error={err.fields.phone} hint="Optional: a code by SMS.">
          <input id={`${uid}-phone`} type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} className={inputCls} autoComplete="off" {...field('phone')} />
        </Labelled>
        <Labelled label="Reason" htmlFor={`${uid}-reason`} error={err.fields.reason} hint="Required. Shown in the customer’s audit log.">
          <input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} {...field('reason')} />
        </Labelled>
        <Button type="submit" disabled={busy}><Plus className="size-4" aria-hidden /> Add admin</Button>
      </form>
    </Card>
  )
}

function ChangeAccount({ account, plans, modules, onSaved, onLogged }: { account: AccountSummary; plans: Plan[]; modules: ModuleInfo[]; onSaved: (a: AccountSummary) => void; onLogged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const enabled = account.modules.filter((m) => m.enabled).map((m) => m.id)
  const [planId, setPlanId] = useState(account.plan.id)
  const [chosen, setChosen] = useState(enabled)
  const [status, setStatus] = useState<TenantStatus>(account.tenant.status)
  const [extend, setExtend] = useState('')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const err = useIssues()
  const plan = plans.find((p) => p.id === planId) ?? account.plan
  const max = plan.definition.max_modules
  const changed = planId !== account.plan.id || status !== account.tenant.status || !!extend || chosen.length !== enabled.length || chosen.some((m) => !enabled.includes(m))

  async function submit(e: FormEvent) {
    e.preventDefault()
    err.clear()
    if (reason.trim().length < 3) return err.setFields({ reason: 'Say why; the customer can read this.' })
    setBusy(true)
    try {
      const body: Record<string, unknown> = { reason: reason.trim() }
      if (planId !== account.plan.id) body.plan_id = planId
      if (status !== account.tenant.status) body.status = status
      if (extend) body.extend_trial_days = Number(extend)
      body.modules = chosen
      const r = await papi<{ account: AccountSummary }>(`/operator/tenants/${account.tenant.id}`, { method: 'PATCH', body })
      onSaved(r.account)
      onLogged()
      setReason('')
      setExtend('')
      toast.show(`${r.account.tenant.name} updated.`)
    } catch (x) {
      err.take(x)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card className="p-4">
      <h2 className="text-sm font-semibold text-ink-900">Change the subscription</h2>
      <form onSubmit={submit} noValidate className="mt-3 flex flex-col gap-3">
        {err.form ? <PlatformErrorNotice error={err.form} /> : null}
        <Labelled label="Plan" htmlFor={`${uid}-plan`}>
          <PlanSelect
            id={`${uid}-plan`}
            plans={plans}
            value={planId}
            onChange={(v) => {
              setPlanId(v)
              const m = plans.find((p) => p.id === v)?.definition.max_modules ?? null
              if (m !== null) setChosen((ms) => ms.slice(0, m))
            }}
          />
        </Labelled>
        <PlanFacts plan={plan} />
        <ModulePicker modules={modules} chosen={chosen} onChange={setChosen} max={max} idPrefix={`${uid}-mod`} />
        <p className="text-xs text-ink-500">Removing a module stops new installs only: what the customer already published keeps working.</p>
        <Labelled label="Status" htmlFor={`${uid}-status`} hint={status === 'suspended' || status === 'closed' ? 'Everyone is signed out and no one can sign in. Data is kept.' : undefined}>
          <select id={`${uid}-status`} value={status} onChange={(e) => setStatus(e.target.value as TenantStatus)} className={inputCls}>
            {TENANT_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
          </select>
        </Labelled>
        {status === 'trial' && (
          <Labelled label="Extend the trial" htmlFor={`${uid}-extend`} hint="Days from today. Leave empty to keep the end date.">
            <input id={`${uid}-extend`} type="number" inputMode="numeric" min={1} max={365} value={extend} onChange={(e) => setExtend(e.target.value)} className={inputCls} />
          </Labelled>
        )}
        <Labelled label="Reason" htmlFor={`${uid}-reason`} error={err.fields.reason} hint="Required. Shown in the customer’s audit log and, for a suspension, on their sign-in screen.">
          <input id={`${uid}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} aria-invalid={!!err.fields.reason || undefined} aria-describedby={err.fields.reason ? `${uid}-reason-err` : undefined} />
        </Labelled>
        <Button type="submit" disabled={busy || !changed}><Save className="size-4" aria-hidden /> Save changes</Button>
        {!changed && <p className="-mt-1 text-xs text-ink-500">Change the plan, modules or status to save.</p>}
      </form>
    </Card>
  )
}

export function OpLog({ entries, showCustomer = false }: { entries: { op_audit_id: number; at: string; actor_name: string; action: string; reason: string | null; detail: Record<string, unknown>; tenant_name?: string | null; tenant_id?: string | null }[]; showCustomer?: boolean }) {
  if (!entries.length) return <p className="mt-1 text-sm text-ink-500">No operator changes yet.</p>
  return (
    <ol className="mt-2 divide-y divide-line">
      {entries.map((e) => (
        <li key={e.op_audit_id} className="py-2 text-sm">
          <p>
            <span className="font-medium text-ink-900">{ACTION_LABEL[e.action] ?? e.action}</span>
            {showCustomer && e.tenant_id && (
              <> · <Link to={`/operator/customers/${e.tenant_id}`} className="text-brand-700 hover:underline">{e.tenant_name ?? e.tenant_id}</Link></>
            )}
            {showCustomer && !e.tenant_id && typeof e.detail.plan === 'string' && <> · plan {e.detail.plan}</>}
          </p>
          <p className="text-xs text-ink-500">{new Date(e.at).toLocaleString('en-IN')} · {e.actor_name}</p>
          {summarise(e.detail) && <p className="mt-0.5 text-xs text-ink-700">{summarise(e.detail)}</p>}
          {e.reason && <p className="mt-0.5 text-xs text-ink-700">Reason: {e.reason}</p>}
        </li>
      ))}
    </ol>
  )
}

const ACTION_LABEL: Record<string, string> = { 'tenant.created': 'Customer created', 'tenant.changed': 'Subscription changed', 'plan.changed': 'Plan changed', 'invoice.issued': 'Invoice issued', 'invoice.paid': 'Payment recorded', 'invoice.voided': 'Invoice voided', 'staff.added': 'Staff added', 'staff.switched_off': 'Staff switched off', 'staff.switched_on': 'Staff switched on', 'tenant.admin_added': 'Admin added' }

/** "plan trial → starter, status trial → active" from a before/after pair. */
function summarise(detail: Record<string, unknown>): string | null {
  const before = detail.before as Record<string, unknown> | undefined
  const after = detail.after as Record<string, unknown> | undefined
  if (!before || !after) return null
  const out: string[] = []
  for (const k of ['name', 'plan', 'status', 'label']) {
    if (k in after && JSON.stringify(before[k]) !== JSON.stringify(after[k])) out.push(`${k.replace('_inr_month', '')} ${String(before[k] ?? '—')} → ${String(after[k] ?? '—')}`)
  }
  if (Array.isArray(before.modules) && Array.isArray(after.modules)) {
    const added = (after.modules as string[]).filter((m) => !(before.modules as string[]).includes(m))
    const removed = (before.modules as string[]).filter((m) => !(after.modules as string[]).includes(m))
    if (added.length) out.push(`modules added: ${added.join(', ')}`)
    if (removed.length) out.push(`modules removed: ${removed.join(', ')}`)
  }
  if (before.trial_ends_at !== after.trial_ends_at && after.trial_ends_at) out.push(`trial ends ${fmtDate(String(after.trial_ends_at))}`)
  if ('definition' in after && JSON.stringify(before.definition) !== JSON.stringify(after.definition)) out.push('prices or limits changed')
  return out.length ? out.join(', ') : null
}
