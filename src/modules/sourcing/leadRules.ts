/** Sourcing and onboarding rules: labels, validation, duplicate detection and eligibility checks. All deterministic. */
import { customers } from '../../data/demo'
import type { IdDocument, Lead, LeadSource, LeadStage, LoanDetails } from '../../types'
import { haversineMeters } from '../../utils/geo'

export const STAGES: LeadStage[] = ['new', 'contacted', 'interested', 'applied', 'dropped']
/** The open pipeline, in order. */
export const PIPELINE: LeadStage[] = ['new', 'contacted', 'interested', 'applied']

export const STAGE_META: Record<LeadStage, { label: string; colour: string; className: string }> = {
  new: { label: 'New lead', colour: '#0284c7', className: 'bg-sky-50 text-sky-800 ring-sky-200' },
  contacted: { label: 'Contacted', colour: '#d97706', className: 'bg-amber-50 text-amber-800 ring-amber-200' },
  // Pink, not violet: violet marks group meeting points on the maps.
  interested: { label: 'Interested', colour: '#db2777', className: 'bg-pink-50 text-pink-800 ring-pink-200' },
  applied: { label: 'Application submitted', colour: '#16a34a', className: 'bg-green-50 text-green-800 ring-green-200' },
  dropped: { label: 'Dropped', colour: '#64748b', className: 'bg-slate-100 text-slate-700 ring-slate-200' },
}

export const SOURCE_LABEL: Record<LeadSource, string> = {
  'customer-referral': 'Referral by a customer',
  'group-referral': 'Referral by a group',
  canvassing: 'Door-to-door canvassing',
  'walk-in': 'Walk-in at branch',
  camp: 'Community camp',
}

export const ID_DOCUMENTS: IdDocument[] = ['Aadhaar', 'Voter ID', 'PAN', 'Ration card', 'Driving licence', 'Passport']
export const LOAN_PRODUCTS = ['JLG Income Generation Loan', 'JLG Livestock Loan', 'JLG Home Improvement Loan'] as const
export const FREQUENCIES: LoanDetails['frequency'][] = ['Weekly', 'Fortnightly', 'Monthly']
export const DROP_REASONS = ['Not interested', 'Moving away', 'Took a loan elsewhere', 'Not eligible', 'Could not be reached', 'Other'] as const

/** Indian mobile number: 10 digits starting 6–9 (optionally +91 / 0). The demo's own 5550 numbers are accepted too. */
export function normalisePhone(raw: string): string | null {
  const d = raw.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '')
  if (d.length !== 10) return null
  if (!/^[6-9]/.test(d) && !d.startsWith('5550')) return null
  return d
}

export const formatPhone = (d: string) => `+91 ${d.slice(0, 5)} ${d.slice(5)}`

const digits = (p: string) => p.replace(/\D/g, '').slice(-10)
const words = (n: string) => n.toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((w) => w.length > 2)

export type Duplicate = { kind: 'customer' | 'lead'; id: string; name: string; why: string; href: string }

/**
 * Possible duplicates among existing customers and other leads: the same mobile number, or a person with a
 * shared name word living within 150 m. Shown as a warning; the officer decides.
 */
export function findDuplicates(p: { name: string; phone: string; location?: { lat: number; lng: number } }, leads: Lead[], selfId?: string): Duplicate[] {
  const phone = normalisePhone(p.phone)
  const nameWords = new Set(words(p.name))
  const out: Duplicate[] = []
  const check = (kind: Duplicate['kind'], id: string, name: string, otherPhone: string, loc: { lat: number; lng: number }, href: string) => {
    if (id === selfId) return
    if (phone && digits(otherPhone) === phone) return out.push({ kind, id, name, why: 'same mobile number', href })
    if (p.location && nameWords.size && words(name).some((w) => nameWords.has(w))) {
      const m = haversineMeters(p.location, loc)
      if (m <= 150) out.push({ kind, id, name, why: `similar name, ${Math.round(m)} m away (straight line)`, href })
    }
  }
  for (const c of customers) check('customer', c.id, c.name, c.phone, c.location, `/customers/${c.id}`)
  for (const l of leads) if (l.stage !== 'dropped') check('lead', l.id, l.name, l.phone, l.location, `/sourcing/${l.id}`)
  return out
}

export function ageOn(dob: string, on = new Date()): number | null {
  const [y, m, d] = dob.split('-').map(Number)
  if (!y || !m || !d) return null
  let age = on.getFullYear() - y
  if (on.getMonth() + 1 < m || (on.getMonth() + 1 === m && on.getDate() < d)) age--
  return age
}

/** Demo pricing assumption for the affordability estimate only; set by the branch in a real deployment. */
export const DEMO_ANNUAL_RATE = 0.24

/** Monthly instalment of a reducing-balance loan (standard EMI formula) at the demo rate. */
export function monthlyInstalment(amount: number, months: number, annualRate = DEMO_ANNUAL_RATE): number {
  if (amount <= 0 || months <= 0) return 0
  const r = annualRate / 12
  return Math.round((amount * r) / (1 - (1 + r) ** -months))
}

export type Check = { id: string; ok: boolean; level: 'block' | 'warn'; title: string; detail: string }

/**
 * Eligibility checks before submission.
 * - Household income and the 50% repayment cap follow the RBI's Master Direction on microfinance loans (2022):
 *   a microfinance loan is to a household with annual income up to ₹3,00,000, and the household's monthly loan
 *   repayments may not exceed 50% of its monthly income.
 * - The age band is a demo branch policy, labelled as such.
 */
export function eligibility(a: { dateOfBirth: string; monthlyHouseholdIncome: number; existingMonthlyRepayments: number; amount: number; tenureMonths: number }): Check[] {
  const age = a.dateOfBirth ? ageOn(a.dateOfBirth) : null
  const annual = a.monthlyHouseholdIncome * 12
  const newEmi = monthlyInstalment(a.amount, a.tenureMonths)
  const total = a.existingMonthlyRepayments + newEmi
  const share = a.monthlyHouseholdIncome > 0 ? total / a.monthlyHouseholdIncome : Infinity
  return [
    {
      id: 'age',
      ok: age !== null && age >= 18 && age <= 59,
      level: 'warn',
      title: 'Age 18–59 (demo branch policy)',
      detail: age === null ? 'Date of birth not entered.' : `Applicant is ${age}.`,
    },
    {
      id: 'income',
      ok: a.monthlyHouseholdIncome > 0 && annual <= 300_000,
      level: 'warn',
      title: 'Household income up to ₹3,00,000 a year (RBI microfinance definition)',
      detail: a.monthlyHouseholdIncome > 0 ? `₹${annual.toLocaleString('en-IN')} a year from the monthly figure entered.` : 'Monthly household income not entered.',
    },
    {
      id: 'foir',
      ok: share <= 0.5,
      level: 'block',
      title: 'Loan repayments at most 50% of monthly household income (RBI cap)',
      detail:
        a.monthlyHouseholdIncome > 0
          ? `Existing ₹${a.existingMonthlyRepayments.toLocaleString('en-IN')} + this loan about ₹${newEmi.toLocaleString('en-IN')}/month (estimate at ${DEMO_ANNUAL_RATE * 100}% a year, demo rate) = ${Math.round(share * 100)}% of income.`
          : 'Needs the monthly household income.',
    },
  ]
}

export function funnel(leads: Lead[]): Record<LeadStage, number> {
  const out = Object.fromEntries(STAGES.map((s) => [s, 0])) as Record<LeadStage, number>
  for (const l of leads) out[l.stage]++
  return out
}

export const nextStage = (s: LeadStage): LeadStage | null => (s === 'new' ? 'contacted' : s === 'contacted' ? 'interested' : null)
