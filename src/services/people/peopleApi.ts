import type { ClaimKind, ClaimStatus, IncentiveLine, IncentiveRule, PayPolicy, Vehicle } from '../../../shared/people'
import type { Role } from '../auth/session'

/** One person's work day, as the server reports it (server/platform/people.ts). */
export type DayView = {
  id: string
  user_id: string
  date: string
  started_at: string
  ended_at: string | null
  ended_how: 'user' | 'auto' | null
  on_duty: boolean
  /** sample: a work day made for the demo organisations, not recorded from a device. */
  source: 'phone' | 'browser' | 'sample'
  started_with_location: boolean
  gps_km: number
  road_km: number | null
  road_status: 'open' | 'pending' | 'done' | 'unavailable' | 'too_few'
  km: number
  km_basis: 'road' | 'gps'
  points: number
  hours: string
  duty_ms: number
  last: { lat: number; lng: number; at: string; accuracy: number | null; battery: number | null } | null
  vehicle: Vehicle | null
}

export type Person = { id: string; name: string; role: Role }

export type LivePerson = { user: Person; status: 'not_started' | 'on_duty' | 'on_duty_quiet' | 'ended'; day: DayView | null }
export type Live = { date: string; now: string; stale_after_min: number; people: LivePerson[] }

export type DayDetail = {
  day: DayView
  person: Person | null
  trail: { lat: number; lng: number; t: number }[]
  road: string[]
  start: { lat: number; lng: number } | null
  end: { lat: number; lng: number } | null
}

export type Claim = {
  id: string
  user: { id: string; name: string }
  date: string
  kind: ClaimKind
  /** What is approved and paid. */
  amount: number
  /** Set once an approver changed the amount: what the person claimed, who changed it and why. */
  adjusted: { claimed: number; by: string; at: string | null; note: string | null } | null
  km: number | null
  vehicle: Vehicle | null
  rate: number | null
  distance_basis: 'road' | 'gps' | 'stated' | null
  day_id: string | null
  note: string | null
  receipt: string | null
  flags: string[]
  status: ClaimStatus
  problems: string[]
  created_at: string
  submitted_at: string | null
  /** Whose step it is: the reporting manager, finance, or payment. */
  waiting_for: 'manager' | 'finance' | 'payment' | null
  /** The signed-in person decides it at its current step. */
  can_decide: boolean
  manager_approved: { by: string; at: string } | null
  decided: { by: string; at: string; note: string | null } | null
  paid: { by: string; at: string; ref: string | null } | null
}

export type ClaimList = { claims: Claim[]; policy: PayPolicy; can_pay: boolean; two_step?: boolean; me: string }

export type Statement = {
  user: Person
  month: string
  linked: boolean
  status: 'estimate' | 'approved' | 'paid' | 'not_linked'
  total: number
  lines: IncentiveLine[]
  work_count: number | null
  approved: { by: string; at: string } | null
  paid: { by: string; at: string; ref: string | null } | null
  /** For this month's estimate: the rules it used (for "what if"). */
  rules?: IncentiveRule[]
}
export type Incentives = { month: string; current: string; rules: IncentiveRule[]; objects: Record<string, string>; plurals?: Record<string, string>; fields: Record<string, string>; can_pay: boolean; statements: Statement[] }

export type PolicyView = {
  policy: PayPolicy
  can_edit: boolean
  objects: Record<string, string>
  fields: Record<string, string>
  work: { object: string; label: string; numbers: { api_name: string; label: string }[]; choices: { api_name: string; label: string; values: { value: string; label: string }[] }[] }[]
  grades: { id: string; name: string }[]
  /** The signed-in person's grade, if they are in one. */
  mine: { id: string; name: string } | null
  /** For payers: the people who can be put in a grade. */
  people: { id: string; name: string; role: string }[]
}

type Totals = Record<string, { count: number; amount: number }>
export type Summary = {
  month: string
  today: string
  me: { days_worked: number; duty_hours: number; km: number; claims: Totals; incentive: { status: Statement['status']; total: number; linked: boolean } | null }
  team?: {
    people: number
    started_today: number
    on_duty_now: number
    km_today: number
    claims_waiting: { count: number; amount: number }
    claims_to_pay: { count: number; amount: number }
    claims_month: Totals
  }
}

/** Words for the flags a claim carries, for the person approving it. */
export const FLAG_WORDS: Record<string, string> = {
  gps_distance: 'Distance from GPS: the road distance could not be worked out',
  over_daily_km: 'More km than the daily limit',
  ended_automatically: 'The day was not ended: it closed at the last position',
  started_without_location: 'The day started without a location',
  distance_stated: 'Distance typed in, not tracked',
  possible_duplicate: 'Possible duplicate: same day, kind and amount as another claim',
}

export const ROLE_TRACKS = (role: string) => role !== 'super_admin' && role !== 'billing' && role !== 'demo'
