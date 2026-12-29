/**
 * People on the move: the work day (start to end, with the phone's location in between), travel and other
 * expense claims, and incentives earned from finished work. Shared by the server (which decides) and the app
 * (which shows the same sums before it asks). Everything here is pure, so it is unit-tested directly.
 *
 * Location is recorded only while someone is on duty, from Start day to End day, and the person can see that it is.
 */
import { z } from 'zod/v4'

// ---------- Distance ----------

export type LatLng = { lat: number; lng: number }
/** A position fix: `t` in epoch milliseconds, accuracy in metres, speed in m/s, as the device reports them. */
export type Fix = LatLng & { t: number; accuracy?: number | null; speed?: number | null }

const R = 6_371_008.8
const rad = (d: number) => (d * Math.PI) / 180

/** Great-circle distance in metres. */
export function haversineM(a: LatLng, b: LatLng): number {
  const dLat = rad(b.lat - a.lat)
  const dLng = rad(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A fix this inaccurate says little about where someone went; it is kept for the trail's record but not counted. */
export const MAX_ACCURACY_M = 75
/** Faster than this between two fixes is a jump of the receiver, not travel (about 160 km/h). */
export const MAX_SPEED_MS = 45
/** Moves shorter than this (or than the fix's own accuracy) are the receiver wandering while someone stands still. */
export const MIN_STEP_M = 15

/**
 * Whether `next` counts as travel from `last` (the last fix that counted), and how far.
 * Rules: accurate enough, a real step (not jitter) and not an impossible jump.
 */
export function stepFrom(last: Fix | null, next: Fix): { counts: boolean; metres: number } {
  if (next.accuracy != null && next.accuracy > MAX_ACCURACY_M) return { counts: false, metres: 0 }
  if (!last) return { counts: true, metres: 0 }
  const m = haversineM(last, next)
  if (m < Math.max(MIN_STEP_M, next.accuracy ?? 0)) return { counts: false, metres: 0 }
  const s = (next.t - last.t) / 1000
  if (s <= 0 || m / s > MAX_SPEED_MS) return { counts: false, metres: 0 }
  return { counts: true, metres: m }
}

/** The fixes that count as travel, in time order, and the distance along them. */
export function cleanTrack(fixes: Fix[]): { kept: Fix[]; metres: number } {
  const sorted = [...fixes].sort((a, b) => a.t - b.t)
  const kept: Fix[] = []
  let metres = 0
  for (const f of sorted) {
    const step = stepFrom(kept.at(-1) ?? null, f)
    if (!step.counts) continue
    kept.push(f)
    metres += step.metres
  }
  return { kept, metres }
}

/** Decode a polyline6 string (the encoding Mappls World uses for geometry). */
export function decodePolyline6(s: string): LatLng[] {
  const out: LatLng[] = []
  let i = 0
  let lat = 0
  let lng = 0
  const next = () => {
    let shift = 0
    let result = 0
    let b: number
    do {
      if (i >= s.length) throw new Error('Truncated polyline')
      b = s.charCodeAt(i++) - 63
      result |= (b & 0x1f) << shift
      shift += 5
    } while (b >= 0x20)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (i < s.length) {
    lat += next()
    lng += next()
    out.push({ lat: lat / 1e6, lng: lng / 1e6 })
  }
  return out
}

/** Encode points as polyline6 (to draw a trail with the map's drawLine). */
export function encodePolyline6(points: LatLng[]): string {
  let out = ''
  let pLat = 0
  let pLng = 0
  const put = (v: number) => {
    let n = v < 0 ? ~(v << 1) : v << 1
    while (n >= 0x20) {
      out += String.fromCharCode((0x20 | (n & 0x1f)) + 63)
      n >>= 5
    }
    out += String.fromCharCode(n + 63)
  }
  for (const p of points) {
    const lat = Math.round(p.lat * 1e6)
    const lng = Math.round(p.lng * 1e6)
    put(lat - pLat)
    put(lng - pLng)
    pLat = lat
    pLng = lng
  }
  return out
}

export function lineLengthM(points: LatLng[]): number {
  let m = 0
  for (let k = 1; k < points.length; k++) m += haversineM(points[k - 1], points[k])
  return m
}

/** Points per call to Mappls World snap to road; consecutive batches share their boundary point. */
export const SNAP_BATCH = 100
export function snapBatches<T>(points: T[], size = SNAP_BATCH): T[][] {
  if (points.length < 2) return []
  const out: T[][] = []
  for (let start = 0; start < points.length - 1; start += size - 1) out.push(points.slice(start, start + size))
  return out
}

// ---------- Policy: travel rates, allowances, incentives ----------

export const VEHICLES = ['two_wheeler', 'four_wheeler', 'public_transport'] as const
export type Vehicle = (typeof VEHICLES)[number]
export const VEHICLE_LABEL: Record<Vehicle, string> = { two_wheeler: 'Two-wheeler', four_wheeler: 'Car', public_transport: 'Bus, train or auto' }

export const CLAIM_KINDS = ['travel', 'daily_allowance', 'food', 'lodging', 'fuel', 'phone', 'other'] as const
export type ClaimKind = (typeof CLAIM_KINDS)[number]
export const CLAIM_KIND_LABEL: Record<ClaimKind, string> = {
  travel: 'Travel',
  daily_allowance: 'Daily allowance',
  food: 'Food',
  lodging: 'Stay',
  fuel: 'Fuel',
  phone: 'Phone and data',
  other: 'Other',
}

export const CLAIM_STATUSES = ['draft', 'submitted', 'manager_approved', 'approved', 'rejected', 'paid'] as const
export type ClaimStatus = (typeof CLAIM_STATUSES)[number]
export const CLAIM_STATUS_LABEL: Record<ClaimStatus, string> = { draft: 'Draft', submitted: 'Waiting for manager', manager_approved: 'Manager approved · with finance', approved: 'Approved · to be paid', rejected: 'Rejected', paid: 'Paid' }

const Money = z.number().min(0).max(10_000_000)
const ApiName = z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,60}$/)

/** Narrows a rule: only work where a field has a value (e.g. Meeting type is Group meeting), and only some grades. */
const RuleScope = {
  when: z.object({ field: ApiName, value: z.string().min(1).max(120) }).nullish(),
  /** Grade ids this rule is for; empty or missing = everyone. */
  grades: z.array(z.string().min(1).max(40)).max(10).optional(),
}

export const IncentiveRule = z.discriminatedUnion('kind', [
  /** A fixed amount for each finished piece of work of one kind. */
  z.object({ kind: z.literal('per_item'), object: ApiName, amount: Money.max(100_000), ...RuleScope }),
  /** A share of a number on each finished piece of work (e.g. 1% of the amount collected). */
  z.object({ kind: z.literal('share_of_field'), object: ApiName, field: ApiName, percent: z.number().min(0).max(100), ...RuleScope }),
  /** A bonus once someone finishes this many in the month (`object` null: work of every kind). */
  z.object({ kind: z.literal('target'), object: ApiName.nullable(), count: z.number().int().min(1).max(100_000), bonus: Money.max(1_000_000), ...RuleScope }),
  /**
   * Levels: the amount for each one rises with how many are finished in the month. Every finished one is paid at
   * the highest level reached (e.g. from 1: ₹40 each, from 30: ₹60 each, from 50: ₹80 each).
   */
  z.object({
    kind: z.literal('levels'),
    object: ApiName.nullable(),
    levels: z
      .array(z.object({ from: z.number().int().min(1).max(100_000), amount: Money.max(100_000) }))
      .min(1)
      .max(6)
      .refine((ls) => ls.every((l, i) => i === 0 || l.from > ls[i - 1].from), 'Each level starts above the one before it.'),
    ...RuleScope,
  }),
])
export type IncentiveRule = z.infer<typeof IncentiveRule>

export const PayPolicy = z.object({
  /** Starting a day needs the device's location (recommended: travel is worked out from it). */
  require_location: z.boolean(),
  travel: z.object({
    /** Rupees per km by how someone travels; 0 = paid on actual tickets (a receipt each time). */
    rate_per_km: z.object({ two_wheeler: Money.max(1000), four_wheeler: Money.max(1000), public_transport: Money.max(1000) }),
    /** Claims above this many km in a day are flagged for the approver. */
    max_km_per_day: z.number().min(1).max(2000),
  }),
  daily_allowance: z.object({ amount: Money.max(100_000), min_hours: z.number().min(0).max(24) }),
  /** Most that can be claimed per item, by kind (none = no limit). */
  limits: z.object({ food: Money.optional(), lodging: Money.optional(), fuel: Money.optional(), phone: Money.optional(), other: Money.optional() }),
  /** Claims above this amount need a photo of the receipt. */
  receipt_above: Money,
  incentives: z.object({ rules: z.array(IncentiveRule).max(20) }),
  /**
   * Grades (levels of the team, e.g. Executive, Senior executive, Manager): each can pay its own travel rates,
   * daily allowance and claim limits. Anything a grade leaves empty follows the rates above.
   */
  grades: z
    .array(
      z.object({
        id: z.string().regex(/^[a-z0-9_-]{1,40}$/),
        name: z.string().trim().min(1, 'Name the grade.').max(60),
        rate_per_km: z.object({ two_wheeler: Money.max(1000).optional(), four_wheeler: Money.max(1000).optional(), public_transport: Money.max(1000).optional() }).optional(),
        daily_allowance: Money.max(100_000).optional(),
        limits: z.object({ food: Money.optional(), lodging: Money.optional(), fuel: Money.optional(), phone: Money.optional(), other: Money.optional() }).optional(),
      }),
    )
    .max(10)
    .default([]),
  /** Who is in which grade: sign-in user id → grade id. People not listed follow the rates above. */
  grade_of: z.record(z.string().max(60), z.string().max(40)).default({}),
})
export type PayPolicy = z.infer<typeof PayPolicy>
export type PayGrade = PayPolicy['grades'][number]

/**
 * The policy as it applies to one person: their grade's rates over the organisation's, and only the incentive
 * rules meant for their grade.
 */
export function policyFor(policy: PayPolicy, userId: string): PayPolicy & { grade: { id: string; name: string } | null } {
  const g = policy.grades.find((x) => x.id === policy.grade_of[userId]) ?? null
  const defined = <T extends object>(o: T | undefined) => Object.fromEntries(Object.entries(o ?? {}).filter(([, v]) => v !== undefined)) as Partial<T>
  return {
    ...policy,
    travel: { ...policy.travel, rate_per_km: { ...policy.travel.rate_per_km, ...defined(g?.rate_per_km) } },
    daily_allowance: { ...policy.daily_allowance, amount: g?.daily_allowance ?? policy.daily_allowance.amount },
    limits: { ...policy.limits, ...defined(g?.limits) },
    incentives: { rules: policy.incentives.rules.filter((r) => !r.grades?.length || (g && r.grades.includes(g.id))) },
    grade: g ? { id: g.id, name: g.name } : null,
  }
}

export const DEFAULT_POLICY: PayPolicy = {
  require_location: true,
  travel: { rate_per_km: { two_wheeler: 3.5, four_wheeler: 9, public_transport: 0 }, max_km_per_day: 150 },
  daily_allowance: { amount: 150, min_hours: 6 },
  limits: { food: 300, lodging: 2500, fuel: 1000, phone: 500, other: 1000 },
  receipt_above: 200,
  incentives: { rules: [] },
  grades: [],
  grade_of: {},
}

/** Rupees to the paise. The epsilon makes 10.005 round to 10.01, not 10.00 (it is 10.00499999… in binary). */
export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Travel pay for a distance; null when the rate is 0 (paid on tickets instead). */
export function travelAmount(km: number, vehicle: Vehicle, policy: PayPolicy): number | null {
  const rate = policy.travel.rate_per_km[vehicle]
  return rate > 0 ? round2(km * rate) : null
}

/** Problems with one claim before it can be sent; empty when it can go. */
export function claimProblems(c: { kind: ClaimKind; amount: number; receipt: string | null; km?: number | null; vehicle?: Vehicle | null }, policy: PayPolicy): string[] {
  const out: string[] = []
  if (!(c.amount >= 0.01)) out.push('Enter an amount of at least ₹0.01.')
  const limit = c.kind in policy.limits ? policy.limits[c.kind as keyof PayPolicy['limits']] : undefined
  if (limit !== undefined && c.amount > limit) out.push(`${CLAIM_KIND_LABEL[c.kind]} claims can be at most ${rupees(limit)} each.`)
  const needsReceipt = c.kind !== 'daily_allowance' && !(c.kind === 'travel' && c.km != null) && c.amount > policy.receipt_above
  if (needsReceipt && !c.receipt) out.push(`Add a photo of the receipt: it is needed above ${rupees(policy.receipt_above)}.`)
  // A distance-based travel claim needs no receipt because the policy prices it: it cannot ask for more than the policy pays.
  if (c.kind === 'travel' && c.km != null && !c.receipt) {
    const rates = policy.travel.rate_per_km
    const rate = c.vehicle ? rates[c.vehicle] : Math.max(...Object.values(rates))
    if (rate <= 0) out.push('Add a photo of the ticket: this way of travelling is paid on tickets, not on distance.')
    else if (c.amount > round2(c.km * rate) + 0.01) out.push(`Travel for ${c.km} km is paid at most ${rupees(round2(c.km * rate))} at the travel rates. Correct the amount, or add the receipt.`)
  }
  // The allowance is a fixed amount a day, not something claimed at will.
  if (c.kind === 'daily_allowance' && c.amount > policy.daily_allowance.amount + 0.001) out.push(`The daily allowance is ${rupees(policy.daily_allowance.amount)}.`)
  return out
}

export const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

// ---------- Incentives ----------

/** A finished piece of work, as incentives see it. */
export type DoneWork = { object: string; id: string; title: string; values: Record<string, unknown>; done_on: string }
export type IncentiveLine = { rule: number; kind: IncentiveRule['kind']; label: string; count: number; base: number | null; amount: number; met?: boolean; progress?: { done: number; of: number } }
export type Names = { objects: Record<string, string>; fields: Record<string, string>; /** Plural labels ("Work orders"), where known. */ plurals?: Record<string, string> }

/** Words for a rule, e.g. "₹50 for each Collection visit". */
export function describeRule(r: IncentiveRule, names: Names & { grades?: { id: string; name: string }[] }): string {
  const obj = (o: string | null) => (o ? names.objects[o] ?? o : 'piece of work')
  let words: string
  if (r.kind === 'per_item') words = `${rupees(r.amount)} for each finished ${obj(r.object)}`
  else if (r.kind === 'share_of_field') words = `${r.percent}% of ${names.fields[`${r.object}.${r.field}`] ?? r.field} on each finished ${obj(r.object)}`
  else if (r.kind === 'levels') words = `For each finished ${obj(r.object)}: ${r.levels.map((l) => `${rupees(l.amount)} from ${l.from}`).join(', ')} in the month`
  else words = `${rupees(r.bonus)} bonus for ${r.count} finished ${r.object ? obj(r.object) : 'pieces of work'} in the month`
  if (r.when) words += `, only where ${names.fields[`${r.object}.${r.when.field}`] ?? r.when.field} is ${r.when.value === 'true' ? 'ticked' : r.when.value}`
  if (r.grades?.length) words += ` · ${r.grades.map((id) => names.grades?.find((g) => g.id === id)?.name ?? id).join(', ')} only`
  return words
}

const matches = (v: unknown, want: string) => (Array.isArray(v) ? v.map(String).includes(want) : v !== null && v !== undefined && String(v) === want)

/** What someone earned from the work they finished in one month, rule by rule. */
export function computeIncentive(rules: IncentiveRule[], done: DoneWork[], names: Names & { grades?: { id: string; name: string }[] }): { lines: IncentiveLine[]; total: number } {
  const lines = rules.map((r, rule): IncentiveLine => {
    const label = describeRule(r, names)
    const mine = (r.object ? done.filter((d) => d.object === r.object) : done).filter((d) => !r.when || matches(d.values[r.when.field], r.when.value))
    if (r.kind === 'per_item') return { rule, kind: r.kind, label, count: mine.length, base: null, amount: round2(mine.length * r.amount) }
    if (r.kind === 'share_of_field') {
      const base = round2(mine.reduce((s, d) => s + (typeof d.values[r.field] === 'number' ? (d.values[r.field] as number) : 0), 0))
      return { rule, kind: r.kind, label, count: mine.length, base, amount: round2((base * r.percent) / 100) }
    }
    if (r.kind === 'levels') {
      const reached = [...r.levels].reverse().find((l) => mine.length >= l.from) ?? null
      const next = r.levels.find((l) => mine.length < l.from)
      return { rule, kind: r.kind, label, count: mine.length, base: reached?.amount ?? null, amount: reached ? round2(mine.length * reached.amount) : 0, met: !!reached, progress: next ? { done: mine.length, of: next.from } : undefined }
    }
    const met = mine.length >= r.count
    return { rule, kind: r.kind, label, count: mine.length, base: null, amount: met ? r.bonus : 0, met, progress: { done: Math.min(mine.length, r.count), of: r.count } }
  })
  return { lines, total: round2(lines.reduce((s, l) => s + l.amount, 0)) }
}

/**
 * "What if": what a month would pay with more finished work, line by line. `extra` is how many more of each kind
 * (record type api name); rules about any kind of work count them all. It assumes the extra work meets each rule's
 * condition, and a share-of-field rule uses the average value so far. An estimate, never a promise.
 */
export function simulateIncentive(rules: IncentiveRule[], lines: IncentiveLine[], extra: Record<string, number>): { lines: { rule: number; label: string; now: number; then: number; note: string | null }[]; now: number; then: number } {
  const all = Object.values(extra).reduce((s, n) => s + Math.max(0, n), 0)
  const out = lines.map((l) => {
    const r = rules[l.rule]
    if (!r) return { rule: l.rule, label: l.label, now: l.amount, then: l.amount, note: null }
    const more = r.object ? Math.max(0, extra[r.object] ?? 0) : all
    const n = l.count + more
    let then = l.amount
    let note: string | null = null
    if (r.kind === 'per_item') then = n * r.amount
    else if (r.kind === 'share_of_field') {
      const avg = l.count ? (l.base ?? 0) / l.count : 0
      then = (((l.base ?? 0) + more * avg) * r.percent) / 100
      if (more && !l.count) note = 'No finished work yet to take an average from.'
    } else if (r.kind === 'levels') {
      const reached = [...r.levels].reverse().find((x) => n >= x.from)
      then = reached ? n * reached.amount : 0
      const next = r.levels.find((x) => n < x.from)
      if (next) note = `${next.from - n} more for ${rupees(next.amount)} each.`
    } else {
      then = n >= r.count ? r.bonus : 0
      if (n < r.count) note = `${r.count - n} more for the ${rupees(r.bonus)} bonus.`
    }
    return { rule: l.rule, label: l.label, now: l.amount, then: round2(then), note }
  })
  return { lines: out, now: round2(lines.reduce((s, l) => s + l.amount, 0)), then: round2(out.reduce((s, l) => s + l.then, 0)) }
}

/**
 * The nearest step up in a month's incentives: a level or bonus that a few more finished pieces of work reach,
 * with what it adds. Null when no rule has a step within `within` pieces.
 */
export function nextIncentiveStep(rules: IncentiveRule[], lines: IncentiveLine[], names: Names, within = 5): { need: number; object: string | null; gain: number; words: string } | null {
  let best: { need: number; object: string | null; gain: number; words: string } | null = null
  for (const l of lines) {
    const r = rules[l.rule]
    if (!r || (r.kind !== 'levels' && r.kind !== 'target') || !l.progress) continue
    const need = l.progress.of - l.progress.done
    if (need < 1 || need > within) continue
    const extra: Record<string, number> = r.object ? { [r.object]: need } : { '': need }
    const sim = simulateIncentive(rules, [l], extra)
    const gain = round2(sim.then - sim.now)
    if (gain <= 0) continue
    const one = r.object ? (names.objects[r.object] ?? r.object) : 'piece of work'
    const many = r.object ? (names.plurals?.[r.object] ?? one) : 'pieces of work'
    const noun = (need === 1 ? one : many).toLowerCase()
    const words = r.kind === 'target' ? `Finish ${need} more ${noun} to earn the ${rupees(r.bonus)} bonus` : `Finish ${need} more ${noun} to move every one this month to the next level (+${rupees(gain)})`
    if (!best || need < best.need || (need === best.need && gain > best.gain)) best = { need, object: r.object, gain, words }
  }
  return best
}

// ---------- Days and months (India time) ----------

const IST_MS = 5.5 * 3_600_000
export const istDate = (ms: number) => new Date(ms + IST_MS).toISOString().slice(0, 10)
export const istTime = (iso: string) => new Date(Date.parse(iso) + IST_MS).toISOString().slice(11, 16)
export const monthOfDate = (date: string) => date.slice(0, 7)
export const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/

/** "3 h 25 min" */
export function hoursWords(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000))
  const h = Math.floor(min / 60)
  return h ? `${h} h ${min % 60} min` : `${min} min`
}

export const km = (m: number) => Math.round(m / 100) / 10
