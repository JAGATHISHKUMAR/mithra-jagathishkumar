import { CheckCircle2, Copy, CreditCard, FilePlus2, Link2, Receipt, Undo2, UserPlus } from 'lucide-react'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { papi } from '../../services/platform/api'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'
import { InvoiceStatus, type Invoice, type PaymentsInfo } from './AccountParts'
import { fmtDate, fmtNumber } from './format'
import { Loading } from './OperatorConsole'
import { InvoicePdfButton } from './TaxPages'

const todayIst = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)
const inr = (n: number) => `₹${fmtNumber(n)}`

const FILTERS = [
  { id: 'overdue', label: 'Overdue' },
  { id: 'due', label: 'Unpaid' },
  { id: 'paid', label: 'Paid' },
  { id: 'void', label: 'Void' },
  { id: '', label: 'All' },
] as const

type ToRefund = { id: string; tenant_id: string; tenant_name: string; number: string; amount: number; gateway_payment: string | null; paid_at: string | null; note: string | null }
type InvoiceList = { month: string; due_days: number; invoices: Invoice[]; payments: PaymentsInfo; to_refund: ToRefund[] }

type IssueResult = { month: string; issued: { tenant_id: string; name: string; number: string; amount: number }[]; skipped: { tenant_id: string; name: string; why: string }[] }

/** MITHRA finance: monthly invoices from each customer's per-user bill, payments, and who has not paid. */
export function BillingPage() {
  const [params, setParams] = useSearchParams()
  const status = params.get('status') ?? 'due'
  const [data, setData] = useState<InvoiceList | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [issuing, setIssuing] = useState(false)
  const [issued, setIssued] = useState<IssueResult | null>(null)
  const toast = useToast()
  useEffect(() => {
    const ctrl = new AbortController()
    papi<InvoiceList>(`/operator/invoices${status ? `?status=${status}` : ''}`, { signal: ctrl.signal }).then(
      (r) => {
        setData(r)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [status, attempt])

  async function issue() {
    setIssuing(true)
    setError(null)
    try {
      const r = await papi<IssueResult>('/operator/invoices/issue', { method: 'POST', body: {} })
      setIssued(r)
      toast.show(r.issued.length ? `${r.issued.length} invoice${r.issued.length > 1 ? 's' : ''} issued for ${r.month}.` : `No new invoices for ${r.month}.`)
      setAttempt((a) => a + 1)
    } catch (e) {
      setError(e)
    } finally {
      setIssuing(false)
    }
  }

  const total = data?.invoices.reduce((s, i) => s + i.amount, 0) ?? 0
  return (
    <Page wide>
      <PageTitle
        title="Billing"
        subtitle={`Invoices for the per-user subscription: active users × price per user, due ${data?.due_days ?? 15} days after issue. Record each payment with its reference; suspend a customer that does not pay from its page.`}
        actions={
          <Button onClick={() => void issue()} disabled={issuing}>
            <FilePlus2 className="size-4" aria-hidden /> {issuing ? 'Issuing…' : `Issue invoices for ${data?.month ?? 'this month'}`}
          </Button>
        }
      />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {data && <OnlinePaymentsNote p={data.payments} />}
      {data && data.to_refund.length > 0 && <RefundList items={data.to_refund} onChanged={() => setAttempt((a) => a + 1)} />}
      {issued && (
        <Card className="mb-4 p-4" role="status">
          <h2 className="text-sm font-semibold text-ink-900">Invoices for {issued.month}</h2>
          {issued.issued.length > 0 && (
            <ul className="mt-2 flex flex-col gap-1 text-sm">
              {issued.issued.map((i) => (
                <li key={i.number} className="flex items-center gap-2"><CheckCircle2 className="size-4 text-green-700" aria-hidden /> {i.number} · {i.name} · {inr(i.amount)}</li>
              ))}
            </ul>
          )}
          {issued.skipped.length > 0 && (
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer text-ink-500">{issued.skipped.length} customer{issued.skipped.length > 1 ? 's' : ''} not invoiced</summary>
              <ul className="mt-1 flex flex-col gap-0.5 text-ink-500">
                {issued.skipped.map((s) => <li key={s.tenant_id}>{s.name}: {s.why}</li>)}
              </ul>
            </details>
          )}
        </Card>
      )}
      <div className="mb-3 flex flex-wrap gap-1.5" role="group" aria-label="Show invoices">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={status === f.id}
            onClick={() => setParams(f.id ? { status: f.id } : { status: '' })}
            className={`rounded-full px-3 py-1 text-sm font-medium ring-1 ring-inset ${status === f.id ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'bg-surface text-ink-900 ring-line hover:bg-canvas'}`}
          >
            {f.label}
          </button>
        ))}
      </div>
      {!data && !error && <Loading />}
      {data && data.invoices.length === 0 && (
        <Card><EmptyState icon={Receipt} title={status === 'overdue' ? 'Nothing overdue' : status === 'due' ? 'Nothing unpaid' : 'No invoices here'}>{status === 'due' || status === 'overdue' ? 'Every invoice is paid or voided.' : 'Issue this month’s invoices with the button above.'}</EmptyState></Card>
      )}
      {data && data.invoices.length > 0 && (
        <Card className="overflow-hidden">
          <InvoiceTable invoices={data.invoices} showCustomer online={data.payments.online} onChanged={() => setAttempt((a) => a + 1)} />
          <p className="border-t border-line px-4 py-2.5 text-sm text-ink-500">{data.invoices.length} invoice{data.invoices.length > 1 ? 's' : ''} · {inr(total)}</p>
        </Card>
      )}
    </Page>
  )
}

/**
 * Invoices with their actions. MITHRA staff record a payment, send a Razorpay payment link (when online payment is
 * set up) or void an unpaid one; customers see the list read-only, with `action` for their own button (Pay online).
 */
export function InvoiceTable({ invoices, showCustomer = false, onChanged, readOnly = false, online = false, action, pdfBase = '/operator/invoices' }: { invoices: Invoice[]; showCustomer?: boolean; onChanged?: () => void; readOnly?: boolean; online?: boolean; action?: (i: Invoice) => ReactNode; pdfBase?: string }) {
  const [open, setOpen] = useState<{ id: string; kind: 'paid' | 'void' } | null>(null)
  return (
    <div className="relative overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
          <tr>
            <th scope="col" className="px-4 py-2">Invoice</th>
            {showCustomer && <th scope="col" className="px-4 py-2">Customer</th>}
            <th scope="col" className="px-4 py-2">Month</th>
            <th scope="col" className="px-4 py-2 text-right">Users</th>
            <th scope="col" className="px-4 py-2 text-right">Amount</th>
            <th scope="col" className="px-4 py-2">Status</th>
            <th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {invoices.map((i) => (
            <InvoiceRow key={i.invoice_id} i={i} showCustomer={showCustomer} readOnly={readOnly} online={online} action={action} pdfBase={pdfBase} open={open?.id === i.invoice_id ? open.kind : null} setOpen={(k) => setOpen(k ? { id: i.invoice_id, kind: k } : null)} onChanged={() => { setOpen(null); onChanged?.() }} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function InvoiceRow({ i, showCustomer, readOnly, online, action, pdfBase, open, setOpen, onChanged }: { i: Invoice; showCustomer: boolean; readOnly: boolean; online: boolean; action?: (i: Invoice) => ReactNode; pdfBase: string; open: 'paid' | 'void' | null; setOpen: (k: 'paid' | 'void' | null) => void; onChanged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [paidOn, setPaidOn] = useState(todayIst())
  const [ref, setRef] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  const cols = 6 + (showCustomer ? 1 : 0)
  const tax = i.cgst + i.sgst + i.igst
  const [linking, setLinking] = useState(false)
  const [linkError, setLinkError] = useState<unknown>(null)

  async function sendLink() {
    setLinking(true)
    setLinkError(null)
    try {
      const r = await papi<{ short_url: string; created: boolean; notified: { email: boolean; sms: boolean } | null }>(`/operator/invoices/${i.invoice_id}/payment-link`, { method: 'POST', body: { notify: true } })
      const to = r.notified ? [r.notified.email && 'e-mail', r.notified.sms && 'SMS'].filter(Boolean).join(' and ') : ''
      toast.show(r.created ? (to ? `Payment link sent by ${to} for ${i.number}.` : `Payment link made for ${i.number}; the admin has no e-mail or phone, so copy it to them.`) : `${i.number} already has a payment link.`)
      onChanged()
    } catch (x) {
      setLinkError(x)
    } finally {
      setLinking(false)
    }
  }
  const users = i.lines.reduce((s, l) => s + l.users, 0)

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      if (open === 'paid') await papi(`/operator/invoices/${i.invoice_id}/paid`, { method: 'POST', body: { paid_on: paidOn, reference: ref } })
      else await papi(`/operator/invoices/${i.invoice_id}/void`, { method: 'POST', body: { reason } })
      toast.show(open === 'paid' ? `Payment recorded for ${i.number}.` : `${i.number} voided.`)
      onChanged()
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <tr>
        <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">{i.number}</td>
        {showCustomer && <td className="px-4 py-2"><Link to={`/operator/customers/${i.tenant_id}`} className="font-medium text-brand-700 hover:underline">{i.tenant_name ?? i.tenant_id}</Link></td>}
        <td className="whitespace-nowrap px-4 py-2">{i.month}</td>
        <td className="px-4 py-2 text-right tabular-nums" title={i.lines.map((l) => `${l.users} ${l.type} × ₹${fmtNumber(l.rate ?? 0)}`).join(', ')}>{users}</td>
        <td className="whitespace-nowrap px-4 py-2 text-right font-medium tabular-nums">
          {inr(i.amount)}
          {tax > 0 && <span className="block text-xs font-normal text-ink-500">incl. GST {inr(tax)}</span>}
        </td>
        <td className="px-4 py-2">
          <InvoiceStatus i={i} />
          {i.payment_ref && <span className="block text-xs text-ink-500">Ref {i.payment_ref}</span>}
          {i.payment_link && !readOnly && <PaymentLinkLine link={i.payment_link} />}
          {i.status === 'void' && i.note && <span className="block text-xs text-ink-500">{i.note}</span>}
        </td>
        {readOnly && (
          <td className="whitespace-nowrap px-4 py-2 text-right">
            <span className="inline-flex items-center gap-1">
              <InvoicePdfButton path={`${pdfBase}/${i.invoice_id}/pdf`} number={i.number} />
              {action?.(i)}
            </span>
          </td>
        )}
        {!readOnly && (
          <td className="whitespace-nowrap px-4 py-2 text-right">
            <span className="inline-flex items-center gap-1">
            <InvoicePdfButton path={`${pdfBase}/${i.invoice_id}/pdf`} number={i.number} />
            {i.status === 'due' && (
              <span className="inline-flex gap-1">
                {online && !i.payment_link && (
                  <Button variant="secondary" className="px-2.5 py-1.5" disabled={linking} onClick={() => void sendLink()}>
                    <Link2 className="size-4" aria-hidden /> {linking ? 'Sending…' : 'Send payment link'}
                  </Button>
                )}
                <Button variant="secondary" className="px-2.5 py-1.5" aria-expanded={open === 'paid'} onClick={() => setOpen(open === 'paid' ? null : 'paid')}>Record payment</Button>
                <Button variant="ghost" className="px-2.5 py-1.5" aria-expanded={open === 'void'} onClick={() => setOpen(open === 'void' ? null : 'void')}>Void</Button>
              </span>
            )}
            </span>
          </td>
        )}
      </tr>
      {linkError ? (
        <tr><td colSpan={cols} className="px-4 py-2"><PlatformErrorNotice error={linkError} /></td></tr>
      ) : null}
      {open && (
        <tr className="bg-canvas">
          <td colSpan={cols} className="px-4 py-3">
            <form onSubmit={save} className="flex flex-wrap items-end gap-3" aria-label={open === 'paid' ? `Record payment for ${i.number}` : `Void ${i.number}`}>
              {open === 'paid' ? (
                <>
                  <Labelled label="Paid on" htmlFor={`${uid}-on`}><input id={`${uid}-on`} type="date" max={todayIst()} value={paidOn} onChange={(e) => setPaidOn(e.target.value)} className={inputCls} /></Labelled>
                  <Labelled label="Payment reference" htmlFor={`${uid}-ref`} hint="UTR, cheque or receipt number"><input id={`${uid}-ref`} value={ref} onChange={(e) => setRef(e.target.value)} className={inputCls} placeholder="e.g. UTR 4021…" aria-describedby={`${uid}-ref-hint`} /></Labelled>
                  <Button type="submit" disabled={busy}>Save payment of {inr(i.amount)}</Button>
                </>
              ) : (
                <>
                  <div className="min-w-64 flex-1"><Labelled label="Why void it" htmlFor={`${uid}-why`} hint="The customer can read this."><input id={`${uid}-why`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Raised in error, reissued" aria-describedby={`${uid}-why-hint`} /></Labelled></div>
                  <Button type="submit" disabled={busy}>Void {i.number}</Button>
                </>
              )}
              <Button type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
            </form>
            {error ? <div className="mt-2"><PlatformErrorNotice error={error} /></div> : null}
          </td>
        </tr>
      )}
    </>
  )
}

/** The open payment link of an invoice, to copy into an e-mail or chat. */
function PaymentLinkLine({ link }: { link: { short_url: string; created_at: string } }) {
  const toast = useToast()
  async function copy() {
    try {
      await navigator.clipboard.writeText(link.short_url)
      toast.show('Payment link copied.')
    } catch {
      toast.show(`Copy it from here: ${link.short_url}`)
    }
  }
  return (
    <span className="mt-0.5 flex items-center gap-1 text-xs text-ink-500">
      Link sent {fmtDate(link.created_at)}
      <button type="button" onClick={() => void copy()} className="inline-flex items-center gap-0.5 rounded font-medium text-brand-700 hover:underline focus-visible:outline-2 focus-visible:outline-brand-600" aria-label={`Copy payment link ${link.short_url}`}>
        <Copy className="size-3" aria-hidden /> Copy
      </button>
    </span>
  )
}

/** Whether customers can pay online, and what is missing when they cannot. */
function OnlinePaymentsNote({ p }: { p: PaymentsInfo }) {
  if (p.online && p.webhook && p.mode === 'live') return null
  return (
    <Card className="mb-4 flex items-start gap-3 p-4 text-sm" role="note">
      <CreditCard className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />
      <div>
        {!p.online ? (
          <>
            <p className="font-medium text-ink-900">Online payment is off</p>
            <p className="text-ink-500">Customers pay by bank transfer and you record each payment here. To let them pay by card, UPI or net banking through Razorpay, set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server.</p>
          </>
        ) : (
          <>
            <p className="font-medium text-ink-900">Online payment through Razorpay is on{p.mode === 'test' ? ' in test mode' : ''}</p>
            <p className="text-ink-500">
              {p.mode === 'test' ? 'Test keys take no real money: use Razorpay’s test cards and UPI ids. ' : ''}
              {p.webhook ? 'Paid links and checkouts are recorded as they happen.' : 'Set RAZORPAY_WEBHOOK_SECRET and add the webhook in Razorpay, or paid payment links will not be recorded here (in-app payments still are).'}
            </p>
          </>
        )}
      </div>
    </Card>
  )
}

/** Online payments that came in for an invoice already paid or voided: refund or credit them in Razorpay, then mark them done. */
function RefundList({ items, onChanged }: { items: ToRefund[]; onChanged: () => void }) {
  const uid = useId()
  const toast = useToast()
  const [open, setOpen] = useState<string | null>(null)
  const [reason, setReason] = useState('')
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  async function resolve(e: FormEvent, x: ToRefund) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await papi(`/operator/payments/${x.id}/resolve`, { method: 'POST', body: { reason } })
      toast.show(`${x.gateway_payment ?? 'Payment'} marked as dealt with.`)
      setOpen(null)
      setReason('')
      onChanged()
    } catch (x) {
      setError(x)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card className="mb-4 p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900"><Undo2 className="size-4" aria-hidden /> Payments to refund or credit</h2>
      <p className="text-xs text-ink-500">These came in online after the invoice was already paid or voided. Refund them in the Razorpay Dashboard, or credit them against the next invoice, then mark them done.</p>
      <ul className="mt-2 divide-y divide-line">
        {items.map((x) => (
          <li key={x.id} className="py-2 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span><Link to={`/operator/customers/${x.tenant_id}`} className="font-medium text-brand-700 hover:underline">{x.tenant_name}</Link> · {inr(x.amount)} · <span className="font-mono text-xs">{x.gateway_payment}</span> · {x.note}</span>
              <Button variant="secondary" className="px-2.5 py-1.5" aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? null : x.id)}>Mark done</Button>
            </div>
            {open === x.id && (
              <form onSubmit={(e) => void resolve(e, x)} className="mt-2 flex flex-wrap items-end gap-3" aria-label={`Mark ${x.gateway_payment} done`}>
                <div className="min-w-64 flex-1"><Labelled label="What was done" htmlFor={`${uid}-${x.id}`} hint="The customer can read this."><input id={`${uid}-${x.id}`} value={reason} onChange={(e) => setReason(e.target.value)} className={inputCls} placeholder="e.g. Refunded in Razorpay, rfnd_…" aria-describedby={`${uid}-${x.id}-hint`} /></Labelled></div>
                <Button type="submit" disabled={busy}>Save</Button>
                <Button type="button" variant="ghost" onClick={() => setOpen(null)}>Cancel</Button>
              </form>
            )}
          </li>
        ))}
      </ul>
      {error ? <div className="mt-2"><PlatformErrorNotice error={error} /></div> : null}
    </Card>
  )
}

// ---------- MITHRA staff ----------

type Staff = { id: string; username: string; name: string; role: 'super_admin' | 'billing'; active: boolean; email: string | null; created_at: string }
const STAFF_ROLE = { super_admin: 'Operator', billing: 'Finance' } as const

/** Operators add other operators and the finance team, and switch them off when they leave. */
export function StaffPage() {
  const uid = useId()
  const toast = useToast()
  const [staff, setStaff] = useState<Staff[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [form, setForm] = useState({ name: '', username: '', password: '', role: 'billing' as Staff['role'] })
  const [formError, setFormError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ staff: Staff[] }>('/operator/staff', { signal: ctrl.signal }).then(
      (r) => {
        setStaff(r.staff)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  async function add(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setFormError(null)
    try {
      await papi('/operator/staff', { method: 'POST', body: form })
      toast.show(`${form.name} can now sign in to the Console as ${STAFF_ROLE[form.role].toLowerCase()}.`)
      setForm({ name: '', username: '', password: '', role: 'billing' })
      setAttempt((a) => a + 1)
    } catch (x) {
      setFormError(x)
    } finally {
      setBusy(false)
    }
  }

  async function toggle(s: Staff) {
    try {
      await papi(`/operator/staff/${s.id}`, { method: 'PATCH', body: { active: !s.active } })
      toast.show(`${s.name} ${s.active ? 'switched off' : 'switched on'}.`)
      setAttempt((a) => a + 1)
    } catch (x) {
      setError(x)
    }
  }

  return (
    <Page>
      <PageTitle title="MITHRA staff" subtitle="Who can use this Console. Operators run customer accounts, plans and staff. Finance issues invoices, records payments and suspends or restores customers; they cannot change plans or industries." />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((a) => a + 1)} /> : null}
      {!staff && !error && <Loading />}
      {staff && (
        <Card className="relative mb-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-canvas text-left text-xs font-semibold uppercase tracking-wide text-ink-500">
              <tr><th scope="col" className="px-4 py-2">Name</th><th scope="col" className="px-4 py-2">Username</th><th scope="col" className="px-4 py-2">Role</th><th scope="col" className="px-4 py-2">Since</th><th scope="col" className="px-4 py-2"><span className="sr-only">Actions</span></th></tr>
            </thead>
            <tbody className="divide-y divide-line">
              {staff.map((s) => (
                <tr key={s.id} className={s.active ? '' : 'text-ink-500'}>
                  <td className="px-4 py-2 font-medium">{s.name}{!s.active && <span className="ml-1 text-xs font-normal">(switched off)</span>}</td>
                  <td className="px-4 py-2 font-mono text-xs">{s.username}</td>
                  <td className="px-4 py-2">{STAFF_ROLE[s.role]}</td>
                  <td className="whitespace-nowrap px-4 py-2">{fmtDate(s.created_at)}</td>
                  <td className="px-4 py-2 text-right"><Button variant="ghost" className="px-2.5 py-1.5" onClick={() => void toggle(s)}>{s.active ? 'Switch off' : 'Switch on'}</Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      <Card className="p-4">
        <form onSubmit={add} noValidate className="flex flex-col gap-3">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-ink-900"><UserPlus className="size-4" aria-hidden /> Add staff</h2>
          {formError ? <PlatformErrorNotice error={formError} /> : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Labelled label="Name" htmlFor={`${uid}-name`}><input id={`${uid}-name`} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputCls} /></Labelled>
            <Labelled label="Role" htmlFor={`${uid}-role`}>
              <select id={`${uid}-role`} value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Staff['role'] })} className={inputCls}>
                <option value="billing">Finance: billing and suspensions</option>
                <option value="super_admin">Operator: everything</option>
              </select>
            </Labelled>
            <Labelled label="Username" htmlFor={`${uid}-user`}><input id={`${uid}-user`} value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} className={inputCls} autoComplete="off" /></Labelled>
            <Labelled label="Password" htmlFor={`${uid}-pass`} hint="At least 8 characters. Pass it on privately."><input id={`${uid}-pass`} type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className={inputCls} autoComplete="new-password" aria-describedby={`${uid}-pass-hint`} /></Labelled>
          </div>
          <div className="flex justify-end"><Button type="submit" disabled={busy}><UserPlus className="size-4" aria-hidden /> Add {STAFF_ROLE[form.role].toLowerCase()}</Button></div>
        </form>
      </Card>
    </Page>
  )
}
