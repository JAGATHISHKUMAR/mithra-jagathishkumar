import type { Billing, TaxInfo } from './TaxPages'
import { fmtLimit, fmtNumber } from './format'
import { LICENCE_LABEL, METRICS, type BillLine, type LicenceType, type Metric, type MonthlyBill, type Plan, type TenantStatus } from '../../../shared/billing.ts'

/** GET /api/v1/account (org admins) and each entry of GET /api/v1/operator/overview. */
export type AccountSummary = {
  tenant: { id: string; name: string; status: TenantStatus; effective_status: TenantStatus | 'trial_ended'; status_reason: string | null; trial_ends_at: string | null; created_at: string }
  plan: Plan
  month: string
  modules: { id: string; label: string; pattern: string; enabled: boolean }[]
  licences: { type: LicenceType; used: number; limit: number | null }[]
  /** Active users × price per user. */
  bill: MonthlyBill
  /** Recorded this month; not billed or limited. */
  usage: { metric: Metric; label: string; used: number }[]
  /** Photos and signatures kept for the organisation's records (not monthly: it is what is stored now). */
  storage?: { files: number; used_bytes: number; limit_bytes: number | null }
  /** The latest 12 invoices, newest first. */
  invoices: Invoice[]
  /** Whether invoices can be paid online (Razorpay); only on the customer's own /account. */
  payments?: PaymentsInfo
  /** Whether invoices carry GST, and the customer's billing details; only on the customer's own /account. */
  tax?: TaxInfo
  billing?: Billing | null
}

export type PaymentsInfo = { online: boolean; gateway: string; mode: 'test' | 'live' | null; webhook: boolean }

export type Invoice = {
  invoice_id: string
  number: string
  tenant_id: string
  tenant_name?: string
  month: string
  plan_id: string
  lines: BillLine[]
  amount: number
  issued_at: string
  issued_by: string
  due_on: string
  status: 'due' | 'paid' | 'void'
  paid_on: string | null
  payment_ref: string | null
  closed_by: string | null
  note: string | null
  /** Days past the due date while unpaid; 0 otherwise. */
  overdue_days: number
  /** GST, when the invoice was issued with MITHRA's GST details: taxable value (null on older invoices) and tax amounts. */
  taxable: number | null
  cgst: number
  sgst: number
  igst: number
  gst_rate: number | null
  /** The open Razorpay payment link finance sent, if any. */
  payment_link: { short_url: string; created_at: string } | null
}

/** Status written out, never colour alone. */
export function InvoiceStatus({ i }: { i: Invoice }) {
  const [label, cls] =
    i.status === 'paid' ? [`Paid ${i.paid_on ?? ''}`, 'bg-green-50 text-green-800 ring-green-200']
    : i.status === 'void' ? ['Void', 'bg-slate-100 text-slate-700 ring-slate-300']
    : i.overdue_days > 0 ? [`Overdue ${i.overdue_days} day${i.overdue_days === 1 ? '' : 's'}`, 'bg-red-50 text-red-800 ring-red-200']
    : [`Due ${i.due_on}`, 'bg-amber-50 text-amber-900 ring-amber-200']
  return <span className={`inline-flex whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${cls}`}>{label}</span>
}

const MB = 1024 * 1024
const fmtBytes = (b: number) => (b >= 1024 * MB ? `${(b / (1024 * MB)).toFixed(1)} GB` : b >= MB ? `${(b / MB).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`)

/** Photo storage: what is kept now against the plan's allowance. Uploads stop when it is full; nothing is deleted. */
export function StorageMeter({ s }: { s: NonNullable<AccountSummary['storage']> }) {
  const ratio = s.limit_bytes ? s.used_bytes / s.limit_bytes : null
  const bar = ratio === null ? '' : ratio >= 1 ? 'bg-status-overdue' : ratio >= 0.8 ? 'bg-status-pending' : 'bg-brand-600'
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium text-ink-900">Photo storage</span>
        <span className="tabular-nums text-ink-900">{fmtBytes(s.used_bytes)} <span className="text-ink-500">/ {s.limit_bytes === null ? 'unlimited' : fmtBytes(s.limit_bytes)}</span></span>
      </div>
      {s.limit_bytes !== null && (
        <div className="mt-1.5 h-2 rounded-full bg-brand-100" role="meter" aria-label="Photo storage" aria-valuemin={0} aria-valuemax={s.limit_bytes} aria-valuenow={Math.min(s.used_bytes, s.limit_bytes)} aria-valuetext={`${fmtBytes(s.used_bytes)} of ${fmtBytes(s.limit_bytes)}`}>
          <div className={`h-full rounded-full ${bar}`} style={{ width: `${Math.min(1, ratio!) * 100}%` }} />
        </div>
      )}
      <p className="mt-1 text-xs text-ink-500">
        {s.files} {s.files === 1 ? 'file' : 'files'}.{' '}
        {ratio !== null && ratio >= 1 ? 'Full: new photos and signatures are refused until you free space or change plan.' : 'Photos on deleted records stay while they are in the recycle bin. Uploads never attached to a record are removed after a day.'}
      </p>
    </div>
  )
}

const STATUS: Record<AccountSummary['tenant']['effective_status'], { label: string; cls: string }> = {
  trial: { label: 'Trial', cls: 'bg-blue-50 text-blue-800 ring-blue-200' },
  active: { label: 'Active', cls: 'bg-green-50 text-green-800 ring-green-200' },
  suspended: { label: 'Suspended', cls: 'bg-red-50 text-red-800 ring-red-200' },
  closed: { label: 'Closed', cls: 'bg-slate-100 text-slate-700 ring-slate-300' },
  trial_ended: { label: 'Trial ended', cls: 'bg-amber-50 text-amber-900 ring-amber-200' },
}

export function AccountStatusPill({ status }: { status: AccountSummary['tenant']['effective_status'] }) {
  const s = STATUS[status]
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset ${s.cls}`}>{s.label}</span>
}


/** What was used this month: recorded for MITHRA's own Mappls World and AI bills, never billed or limited. */
export function UsageList({ usage }: { usage: AccountSummary['usage'] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-2">
      {usage.map((u) => (
        <div key={u.metric}>
          <div className="flex items-baseline justify-between gap-2 text-sm">
            <dt className="text-ink-900">{u.label}</dt>
            <dd className="tabular-nums font-medium text-ink-900">{fmtNumber(u.used)}</dd>
          </div>
          <p className="text-[11px] text-ink-500">{METRICS[u.metric].hint}</p>
        </div>
      ))}
    </dl>
  )
}

/** This month's subscription: active users × price per user, by licence type. */
export function BillTable({ bill }: { bill: MonthlyBill }) {
  return (
    <div>
      <table className="w-full text-sm">
        <thead className="text-left text-xs text-ink-500">
          <tr>
            <th scope="col" className="py-1 font-medium">Users</th>
            <th scope="col" className="py-1 text-right font-medium">Active</th>
            <th scope="col" className="py-1 text-right font-medium">Price per user</th>
            <th scope="col" className="py-1 text-right font-medium">Amount</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {bill.lines.map((l) => (
            <tr key={l.type}>
              <td className="py-1.5 text-ink-900">{LICENCE_LABEL[l.type]}</td>
              <td className="py-1.5 text-right tabular-nums">{l.users}</td>
              <td className="py-1.5 text-right tabular-nums">{l.rate === null ? 'Quoted' : `₹${fmtNumber(l.rate)}`}</td>
              <td className="py-1.5 text-right tabular-nums">{l.amount === null ? 'Quoted' : `₹${fmtNumber(l.amount)}`}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-line font-semibold text-ink-900">
            <td className="pt-2" colSpan={3}>This month</td>
            <td className="pt-2 text-right tabular-nums">{bill.total === null ? 'Quoted' : `₹${fmtNumber(bill.total)}`}</td>
          </tr>
        </tfoot>
      </table>
      <p className="mt-1.5 text-xs text-ink-500">Billed per active user per month. API calls, map loads and AI requests are included, not charged.</p>
    </div>
  )
}

export function LicenceLine({ l }: { l: AccountSummary['licences'][number] }) {
  const full = l.limit !== null && l.used >= l.limit
  return (
    <div className="flex items-baseline justify-between gap-2 text-sm">
      <span className="text-ink-900">{LICENCE_LABEL[l.type]}</span>
      <span className={`tabular-nums ${full ? 'font-semibold text-amber-800' : 'text-ink-900'}`}>
        {l.used} <span className="font-normal text-ink-500">/ {fmtLimit(l.limit)}</span>
        {full && <span className="ml-1 text-xs font-medium">(plan limit reached)</span>}
      </span>
    </div>
  )
}
