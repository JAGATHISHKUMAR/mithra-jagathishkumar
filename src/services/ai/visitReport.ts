/**
 * The structured visit report shared by the rule-based parser, the AI backend and the review form.
 * Every field is null until the report states it: nothing is filled in by guesswork.
 */
import { getCustomer } from '../../data/selectors'
import type { PaymentStatus, VisitOutcome } from '../../types'
import { formatDay } from '../../utils/date'
import { formatINR } from '../../utils/format'

export const OUTCOMES: VisitOutcome[] = ['Paid', 'Partially paid', 'Promise to pay', 'Not available', 'Verification done', 'Dispute']
export const PAYMENT_STATUSES: PaymentStatus[] = ['Paid in full', 'Partly paid', 'Not paid', 'Not applicable']

export type VisitReportDraft = {
  customerId: string | null
  outcome: VisitOutcome | null
  paymentStatus: PaymentStatus | null
  amountCollected: number | null
  promiseToPay: { date: string | null; amount: number | null } | null
  customerFeedback: string | null
  followUpDate: string | null
  remarks: string | null
}

export const EMPTY_DRAFT: VisitReportDraft = {
  customerId: null,
  outcome: null,
  paymentStatus: null,
  amountCollected: null,
  promiseToPay: null,
  customerFeedback: null,
  followUpDate: null,
  remarks: null,
}

/** Customers the extractor may choose from (the officer's list). */
export type CustomerOption = { id: string; name: string; locality: string }

export type ExtractionSource = 'ai' | 'rules'

export type Extraction = {
  draft: VisitReportDraft
  source: ExtractionSource
  /** How the money was paid, when the officer was asked. */
  paymentMode?: 'Cash' | 'UPI'
  /** Model id when source is 'ai'. */
  model?: string
  /** Why the rule-based path was used, when an AI provider was expected. */
  notice?: string
}

const ISO = /^\d{4}-\d{2}-\d{2}$/

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 4000) : null)
const amount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : null)
const date = (v: unknown) => (typeof v === 'string' && ISO.test(v) && !Number.isNaN(Date.parse(v)) ? v : null)

/** Defensive copy of a draft from outside (the backend): unknown values become null. */
export function sanitizeDraft(raw: unknown, customers: CustomerOption[]): VisitReportDraft {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const ptp = r.promiseToPay && typeof r.promiseToPay === 'object' ? (r.promiseToPay as Record<string, unknown>) : null
  const promise = ptp ? { date: date(ptp.date), amount: amount(ptp.amount) } : null
  return {
    customerId: typeof r.customerId === 'string' && customers.some((c) => c.id === r.customerId) ? r.customerId : null,
    outcome: OUTCOMES.includes(r.outcome as VisitOutcome) ? (r.outcome as VisitOutcome) : null,
    paymentStatus: PAYMENT_STATUSES.includes(r.paymentStatus as PaymentStatus) ? (r.paymentStatus as PaymentStatus) : null,
    amountCollected: amount(r.amountCollected),
    promiseToPay: promise && (promise.date || promise.amount != null) ? promise : null,
    customerFeedback: str(r.customerFeedback),
    followUpDate: date(r.followUpDate),
    remarks: str(r.remarks),
  }
}

export type Issue = { field: keyof VisitReportDraft; message: string; blocking: boolean }

/** What still needs the officer's attention before the report can be saved. */
export function reviewIssues(d: VisitReportDraft, day: string): Issue[] {
  const issues: Issue[] = []
  const block = (field: keyof VisitReportDraft, message: string) => issues.push({ field, message, blocking: true })
  const warn = (field: keyof VisitReportDraft, message: string) => issues.push({ field, message, blocking: false })

  if (!d.customerId) block('customerId', 'Choose the customer you visited.')
  if (!d.outcome) block('outcome', 'Choose the visit outcome.')
  const collecting = d.outcome === 'Paid' || d.outcome === 'Partially paid'
  if (collecting && !d.amountCollected) block('amountCollected', 'Enter the amount collected.')
  if (d.outcome === 'Promise to pay' && !d.promiseToPay?.date) block('promiseToPay', 'Enter the date the customer promised to pay.')
  if (d.promiseToPay?.date && d.promiseToPay.date <= day) block('promiseToPay', 'The promise-to-pay date must be after today.')
  if (d.outcome === 'Dispute' && !d.remarks?.trim()) block('remarks', 'Describe what the customer disputes in the remarks.')
  if (d.followUpDate && d.followUpDate < day) block('followUpDate', 'The follow-up date is in the past.')
  if (!d.paymentStatus) warn('paymentStatus', 'Payment status is not set.')

  if (d.outcome === 'Not available' && !d.followUpDate) warn('followUpDate', 'No follow-up date: the customer was not met.')
  if (d.outcome === 'Partially paid' && !d.followUpDate && !d.promiseToPay?.date) warn('followUpDate', 'No follow-up or promise date for the remaining amount.')
  if (d.paymentStatus === 'Paid in full' && d.outcome === 'Partially paid') warn('paymentStatus', 'Payment status says paid in full but the outcome is partial.')
  if (d.paymentStatus === 'Not paid' && (d.amountCollected ?? 0) > 0) warn('paymentStatus', 'Payment status says not paid but an amount was collected.')

  const c = d.customerId ? getCustomer(d.customerId) : undefined
  if (c && d.amountCollected) {
    if (d.amountCollected > c.loan.outstanding) warn('amountCollected', `More than the outstanding balance (${formatINR(c.loan.outstanding)}). Check the amount.`)
    else if (d.outcome === 'Paid' && d.amountCollected < c.loan.instalment)
      warn('amountCollected', `Less than the instalment (${formatINR(c.loan.instalment)}) but the outcome is Paid.`)
  }
  return issues
}

/** One-paragraph summary built only from the confirmed fields. */
export function summarise(d: VisitReportDraft): string {
  const c = d.customerId ? getCustomer(d.customerId) : undefined
  const parts: string[] = []
  const who = c ? `${c.name} (${c.id})` : 'The customer'
  switch (d.outcome) {
    case 'Paid':
      parts.push(`${who} paid ${d.amountCollected ? formatINR(d.amountCollected) : 'the instalment'}.`)
      break
    case 'Partially paid':
      parts.push(`${who} paid part of the instalment${d.amountCollected ? ` (${formatINR(d.amountCollected)})` : ''}.`)
      break
    case 'Promise to pay':
      parts.push(`${who} did not pay today and promised to pay.`)
      break
    case 'Not available':
      parts.push(`${who} was not available.`)
      break
    case 'Verification done':
      parts.push(`Verification completed for ${who}.`)
      break
    default:
      parts.push(`Visit to ${c ? who : 'an unspecified customer'}; outcome not recorded.`)
  }
  if (d.promiseToPay?.date || d.promiseToPay?.amount != null) {
    const amt = d.promiseToPay.amount != null ? formatINR(d.promiseToPay.amount) : 'payment'
    parts.push(`Promised ${amt}${d.promiseToPay.date ? ` by ${formatDay(d.promiseToPay.date)}` : ''}.`)
  }
  if (d.customerFeedback) parts.push(`Customer feedback: ${d.customerFeedback.replace(/\.?$/, '.')}`)
  if (d.followUpDate) parts.push(`Follow up on ${formatDay(d.followUpDate)}.`)
  return parts.join(' ')
}
