import { CheckCircle2, CreditCard, Lock } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { openCheckout, type CheckoutOrder } from '../../services/payments/razorpayCheckout'
import { papi } from '../../services/platform/api'
import { AccountStatusPill, BillTable, LicenceLine, StorageMeter, UsageList, type AccountSummary, type Invoice } from '../operator/AccountParts'
import { fmtDate, fmtLimit, fmtPlanPrice } from '../operator/format'
import { InvoiceTable } from '../operator/BillingPages'
import { BillingDetailsCard } from '../operator/TaxPages'
import { Loading } from '../operator/OperatorConsole'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'

/** The organisation's per-user subscription and this month's bill (Bible §36.3): read-only for the customer. */
export function PlanPage() {
  const [a, setA] = useState<AccountSummary | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  const [payError, setPayError] = useState<unknown>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<AccountSummary>('/account', { signal: ctrl.signal }).then(
      (r) => {
        setA(r)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  return (
    <Page wide>
      <PageTitle
        title="Plan & usage"
        subtitle="Your subscription is billed per active user per month. Maps, routes and AI are included."
      />
      {error ? <PlatformErrorNotice error={error} onRetry={() => setAttempt((n) => n + 1)} /> : null}
      {!a && !error && <Loading />}
      {a && (
        <div className="grid gap-4 lg:grid-cols-[1fr_22rem]">
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-ink-900">Subscription this month ({a.month})</h2>
              <div className="mt-2"><BillTable bill={a.bill} /></div>
              {a.tax?.gst && a.bill.total !== null && a.bill.total > 0 && (
                <p className="mt-2 text-xs text-ink-500">Prices are before GST. The invoice adds GST at {a.tax.rate}%.</p>
              )}
            </Card>
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-ink-900">Use this month</h2>
              <p className="mb-3 text-xs text-ink-500">For your information only: none of this is charged or limited.</p>
              <UsageList usage={a.usage} />
            </Card>
            <Card className="overflow-hidden">
              <h2 className="px-4 pt-4 text-sm font-semibold text-ink-900">Invoices</h2>
              <p className="px-4 text-xs text-ink-500">
                From MITHRA, due 15 days after issue.{' '}
                {a.payments?.online ? 'Pay online by card, UPI or net banking through Razorpay, or by bank transfer.' : 'Pay by bank transfer and send MITHRA the reference.'}{' '}
                If an invoice stays unpaid, MITHRA may suspend the account until it is paid; your data is kept.
              </p>
              {a.payments?.online && a.payments.mode === 'test' && <p className="px-4 pt-1 text-xs font-medium text-amber-800">Test mode: no real money is taken.</p>}
              {payError ? <div className="px-4 pt-2"><PlatformErrorNotice error={payError} /></div> : null}
              {a.invoices.length === 0 ? (
                <p className="px-4 pb-4 pt-2 text-sm text-ink-500">No invoices yet.</p>
              ) : (
                <div className="mt-2">
                  <InvoiceTable
                    invoices={a.invoices}
                    readOnly
                    pdfBase="/account/invoices"
                    action={a.payments?.online ? (i) => (i.status === 'due' ? <PayOnline i={i} onError={setPayError} onPaid={() => setAttempt((n) => n + 1)} /> : null) : undefined}
                  />
                </div>
              )}
            </Card>
            {a.storage && <Card className="p-4"><StorageMeter s={a.storage} /></Card>}
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-ink-900">Modules</h2>
              <p className="text-xs text-ink-500">Industry templates your plan lets you install ({fmtLimit(a.plan.definition.max_modules)} on {a.plan.label}).</p>
              <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                {a.modules.map((m) => (
                  <li key={m.id} className={`flex items-center gap-2 text-sm ${m.enabled ? 'text-ink-900' : 'text-ink-500'}`}>
                    {m.enabled ? <CheckCircle2 className="size-4 text-green-700" aria-hidden /> : <Lock className="size-4" aria-hidden />}
                    {m.label}
                    <span className="sr-only">{m.enabled ? '(included)' : '(not included)'}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-4">
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-ink-900">Subscription</h2>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm">
                <dt className="text-ink-500">Organisation</dt>
                <dd>{a.tenant.name}</dd>
                <dt className="text-ink-500">Plan</dt>
                <dd>{a.plan.label} · {fmtPlanPrice(a.plan.definition)}</dd>
                <dt className="text-ink-500">Status</dt>
                <dd><AccountStatusPill status={a.tenant.effective_status} /></dd>
                {a.tenant.status === 'trial' && (
                  <>
                    <dt className="text-ink-500">Trial ends</dt>
                    <dd>{fmtDate(a.tenant.trial_ends_at)}</dd>
                  </>
                )}
                <dt className="text-ink-500">Customer since</dt>
                <dd>{fmtDate(a.tenant.created_at)}</dd>
              </dl>
            </Card>
            <BillingDetailsCard path="/account/billing" initial={a.billing ?? null} tax={a.tax ?? null} who="customer" />
            <Card className="p-4">
              <h2 className="text-sm font-semibold text-ink-900">Users</h2>
              <p className="text-xs text-ink-500">Each active person is billed for the month. Switch someone off in Users to stop paying for them.</p>
              <div className="mt-2 flex flex-col gap-1.5">{a.licences.map((l) => <LicenceLine key={l.type} l={l} />)}</div>
            </Card>
          </div>
        </div>
      )}
    </Page>
  )
}

/**
 * Pay one invoice online: the server makes a Razorpay order, Checkout takes the payment, and the server checks
 * Razorpay's signature before the invoice shows as paid.
 */
function PayOnline({ i, onPaid, onError }: { i: Invoice; onPaid: () => void; onError: (e: unknown) => void }) {
  const toast = useToast()
  const [busy, setBusy] = useState<'opening' | 'checking' | null>(null)
  async function pay() {
    setBusy('opening')
    onError(null)
    try {
      const { checkout } = await papi<{ checkout: CheckoutOrder }>(`/account/invoices/${i.invoice_id}/checkout`, { method: 'POST', body: {} })
      const out = await openCheckout(checkout)
      if (out.kind === 'closed') return
      if (out.kind === 'failed') {
        onError(new Error(`${out.message} Nothing was charged for ${i.number}; you can try again.`))
        return
      }
      setBusy('checking')
      await papi(`/account/invoices/${i.invoice_id}/checkout/verify`, { method: 'POST', body: out.result })
      toast.show(`Thank you: ${i.number} is paid.`)
      onPaid()
    } catch (e) {
      onError(e)
    } finally {
      setBusy(null)
    }
  }
  return (
    <Button className="px-2.5 py-1.5" disabled={busy !== null} onClick={() => void pay()}>
      <CreditCard className="size-4" aria-hidden /> {busy === 'opening' ? 'Opening…' : busy === 'checking' ? 'Confirming…' : `Pay ₹${i.amount.toLocaleString('en-IN')}`}
    </Button>
  )
}
