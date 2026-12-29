/**
 * Subscriptions as data (Product Bible Ch.36 §36.3): what a plan includes, what is metered, and how a
 * customer organisation's usage compares. Shared by the server (enforcement) and the app (display).
 */

/**
 * What is recorded per customer. Nothing here is billed or limited: the subscription is per user per month.
 * The counts let MITHRA reconcile its own Mappls World and AI bills and spot unusual use.
 */
export const METRICS = {
  'mappls.api': { label: 'Mappls World API calls', hint: 'Search, geocoding, routes, distance matrix, isochrones and route optimisation.' },
  'mappls.map_load': { label: 'Map loads', hint: 'Each time a Mappls World map is opened (style load).' },
  'ai.request': { label: 'AI requests', hint: 'Voice-report extraction and AI briefings.' },
  'mappls.tiles': { label: 'Map tiles, fonts and icons', hint: 'Loaded with each map.' },
  'automation.run': { label: 'Automation runs', hint: 'Automations whose condition held and whose actions ran. Each automation has a daily budget.' },
} as const
export type Metric = keyof typeof METRICS

/** Licence types (Bible Ch.9): admins and managers need a full licence, field officers a field licence. */
export type LicenceType = 'full' | 'field'
export const LICENCE_OF_ROLE: Record<'org_admin' | 'branch_manager' | 'head_office' | 'hr' | 'field_officer', LicenceType> = {
  org_admin: 'full',
  branch_manager: 'full',
  head_office: 'full',
  hr: 'full',
  field_officer: 'field',
}
export const LICENCE_LABEL: Record<LicenceType, string> = { full: 'Full (admins, managers, head office and HR)', field: 'Field (field officers)' }

/**
 * What a plan includes. The subscription is per user per month: each active user is billed at the price of their
 * licence type. API calls, map loads and AI requests are not billed or limited.
 */
export type PlanDefinition = {
  /** Price of one active user for a month, by licence type, in rupees. null = quoted per customer. */
  per_user_inr_month: Record<LicenceType, number | null>
  /** Most active users of each type. null = no cap: every user added is billed. Trials are capped. Always hard. */
  licences: Record<LicenceType, number | null>
  max_modules: number | null
  trial_days?: number
  /** Photo and signature storage in MB. null = unlimited; missing (plans saved before storage was counted) = STORAGE_DEFAULT_MB. Always hard. */
  storage_mb?: number | null
}

/** Storage of a plan saved before storage allowances existed. */
export const STORAGE_DEFAULT_MB = 1_000
export const storageMbOf = (d: PlanDefinition): number | null => (d.storage_mb === undefined ? STORAGE_DEFAULT_MB : d.storage_mb)

export type Plan = { id: string; label: string; definition: PlanDefinition }

export const TENANT_STATUSES = ['trial', 'active', 'suspended', 'closed'] as const
export type TenantStatus = (typeof TENANT_STATUSES)[number]

export type BillLine = { type: LicenceType; users: number; rate: number | null; amount: number | null }
export type MonthlyBill = { lines: BillLine[]; /** null when a price is quoted and someone holds that licence. */ total: number | null }

/** This month's subscription: active users of each licence type × that type's price per user. */
export function monthlyBill(d: PlanDefinition, users: Record<LicenceType, number>): MonthlyBill {
  const lines = (['full', 'field'] as const).map((type): BillLine => {
    const rate = d.per_user_inr_month[type]
    return { type, users: users[type], rate, amount: rate === null ? (users[type] ? null : 0) : rate * users[type] }
  })
  return { lines, total: lines.some((l) => l.amount === null) ? null : lines.reduce((s, l) => s + (l.amount ?? 0), 0) }
}

/** The usage month (IST), e.g. "2026-12". */
export const monthOf = (isoDay: string) => isoDay.slice(0, 7)

/** Example plans for a fresh install. Prices per user are placeholders to be replaced by the real price list. */
export const DEFAULT_PLANS: Plan[] = [
  {
    id: 'trial',
    label: 'Trial',
    definition: { per_user_inr_month: { full: 0, field: 0 }, licences: { full: 2, field: 5 }, max_modules: 1, trial_days: 30, storage_mb: 500 },
  },
  {
    id: 'starter',
    label: 'Starter',
    definition: { per_user_inr_month: { full: 1_200, field: 500 }, licences: { full: null, field: null }, max_modules: 1, storage_mb: 10_000 },
  },
  {
    id: 'growth',
    label: 'Growth',
    definition: { per_user_inr_month: { full: 1_500, field: 650 }, licences: { full: null, field: null }, max_modules: 1, storage_mb: 100_000 },
  },
  {
    id: 'enterprise',
    label: 'Enterprise',
    definition: { per_user_inr_month: { full: null, field: null }, licences: { full: null, field: null }, max_modules: 1, storage_mb: null },
  },
]

/** A plan saved before per-user pricing (flat price, call allowances): the defaults' prices, or quoted; allowances dropped. */
export function upgradePlanDefinition(id: string, d: PlanDefinition & { allowances?: unknown; overage?: unknown }): PlanDefinition | null {
  if (d.per_user_inr_month && !('allowances' in d) && !('overage' in d)) return null
  const def = DEFAULT_PLANS.find((p) => p.id === id)?.definition
  const rest = { ...d } as Partial<typeof d>
  delete rest.allowances
  delete rest.overage
  return { ...(rest as PlanDefinition), per_user_inr_month: d.per_user_inr_month ?? def?.per_user_inr_month ?? { full: null, field: null }, licences: def && !d.per_user_inr_month ? def.licences : d.licences }
}
