import type { PlanDefinition } from '../../../shared/billing.ts'

/** Number, price, date and limit formatting for the account screens (Indian grouping, IST-friendly dates). */
export const fmtNumber = (n: number) => n.toLocaleString('en-IN')
export const fmtDate = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
export const fmtLimit = (n: number | null) => (n === null ? 'Unlimited' : fmtNumber(n))

/** "₹1,200 per user / month", "Free" or "Quoted". */
export const fmtPerUser = (rate: number | null) => (rate === null ? 'Quoted' : rate === 0 ? 'Free' : `₹${fmtNumber(rate)} per user / month`)

/** Both licence types' prices on one line, for plan pickers and summaries. */
export const fmtPlanPrice = (d: PlanDefinition) =>
  d.per_user_inr_month.full === null && d.per_user_inr_month.field === null
    ? 'Quoted'
    : d.per_user_inr_month.full === 0 && d.per_user_inr_month.field === 0
      ? 'Free'
      : `₹${fmtNumber(d.per_user_inr_month.full ?? 0)} admin/manager · ₹${fmtNumber(d.per_user_inr_month.field ?? 0)} field, per user / month`
