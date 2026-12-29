/**
 * Location insight, inside every module: what a heatmap can show for each record type, how a record is ranked
 * (A best … E worst) and how an area is judged (good, mixed, risky). The parameters are per account: each industry
 * module brings a starting set, and the account's admin changes it (Admin → Maps & areas). Nothing is hard-coded per
 * screen: any record type with a location field gets a lens, worked out from its fields when no preset names it.
 *
 * The scoring is deterministic and explained: every grade and verdict comes with the reasons that made it.
 * Mappls World has no population, income or footfall counts, so an area is judged from the account's own records
 * and from the places Mappls World finds nearby, and is always called an estimate.
 */
import { z } from 'zod/v4'
import { fieldsOf, TEAM_OBJECT, type FieldDef, type Snapshot } from './metadata.ts'

const Api = z.string().trim().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}$/, 'Choose a field.')
const Label = z.string().trim().min(1, 'Give it a name.').max(60, 'At most 60 characters.')
const Values = z.array(z.string().trim().min(1).max(60)).min(1, 'Pick at least one value.').max(20)

/** What a heatmap point weighs, or what an area total counts. */
export const Signal = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('count') }),
  z.object({ kind: z.literal('sum'), field: Api }),
  z.object({ kind: z.literal('match'), field: Api, values: Values }),
])
export type Signal = z.infer<typeof Signal>

export const Measure = z.object({
  id: z.string().trim().regex(/^[a-z0-9_]{1,40}$/),
  label: Label,
  signal: Signal,
})
export type Measure = z.infer<typeof Measure>

/** One part of a record's rank. `worse`: whether a higher number is worse (days past due) or better (a score). */
export const RankPart = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('number'), field: Api, worse: z.enum(['high', 'low']), weight: z.number().int().min(1).max(3) }),
  z.object({ kind: z.literal('match'), field: Api, values: Values, weight: z.number().int().min(1).max(3) }),
])
export type RankPart = z.infer<typeof RankPart>

export const Lens = z.object({
  object: Api,
  /** Heatmap choices; "how many" is always offered first. */
  heat: z.array(Measure).max(8),
  /** How each record is ranked; empty: records of this type are not ranked. */
  rank: z.array(RankPart).max(6),
})
export type Lens = z.infer<typeof Lens>

/** Places Mappls World is searched for around an area: good ones raise the area's score, bad ones lower it. */
export const PlaceCheck = z.object({
  q: z.string().trim().min(2, 'Type what to look for.').max(40, 'At most 40 characters.'),
  label: Label,
  effect: z.enum(['good', 'bad']),
})
export type PlaceCheck = z.infer<typeof PlaceCheck>

export const LocationSettings = z.object({
  radius_m: z.number().int().min(200).max(20_000),
  lenses: z.array(Lens).max(20),
  places: z.array(PlaceCheck).max(8),
})
export type LocationSettings = z.infer<typeof LocationSettings>

export const RADII = [500, 1000, 2000, 5000, 10_000] as const
export const GRADES = ['A', 'B', 'C', 'D', 'E'] as const
export type Grade = (typeof GRADES)[number]
export const GRADE_LABEL: Record<Grade, string> = { A: 'Very good', B: 'Good', C: 'Watch', D: 'Poor', E: 'Very poor' }

const count = (label = 'How many'): Measure => ({ id: 'count', label, signal: { kind: 'count' } })
const sum = (id: string, label: string, field: string): Measure => ({ id, label, signal: { kind: 'sum', field } })
const match = (id: string, label: string, field: string, values: string[]): Measure => ({ id, label, signal: { kind: 'match', field, values } })
const isBad = (field: string, values: string[], weight = 3): RankPart => ({ kind: 'match', field, values, weight })
const num = (field: string, worse: 'high' | 'low', weight = 2): RankPart => ({ kind: 'number', field, worse, weight })

/** Each industry module's starting parameters: the account's admin changes them freely. */
export const LOCATION_PRESETS: Record<string, Pick<LocationSettings, 'lenses' | 'places' | 'radius_m'>> = {
  'bfsi-field-collection': {
    radius_m: 2000,
    lenses: [
      {
        object: 'mw__borrower',
        heat: [count('Borrowers'), match('overdue', 'Overdue borrowers', 'mw__status', ['Overdue']), sum('overdue_amount', 'Overdue amount', 'mw__overdue'), sum('outstanding', 'Outstanding', 'mw__outstanding')],
        rank: [isBad('mw__status', ['Overdue']), num('mw__dpd', 'high', 3), num('mw__overdue', 'high', 2)],
      },
      {
        object: 'mw__collection_visit',
        heat: [count('Visits'), sum('collected', 'Amount collected', 'mw__amount'), match('not_met', 'Not met or disputed', 'mw__outcome', ['Not met', 'Dispute']), match('ptp', 'Promises to pay', 'mw__outcome', ['Promise to pay'])],
        rank: [isBad('mw__outcome', ['Not met', 'Dispute']), isBad('mw__outcome', ['Promise to pay'], 1)],
      },
      { object: 'mw__jlg_group', heat: [count('Groups')], rank: [] },
    ],
    places: [
      { q: 'market', label: 'Markets', effect: 'good' },
      { q: 'school', label: 'Schools', effect: 'good' },
      { q: 'hospital', label: 'Hospitals and clinics', effect: 'good' },
      { q: 'bank', label: 'Other banks', effect: 'bad' },
      { q: 'microfinance', label: 'Other microfinance lenders', effect: 'bad' },
    ],
  },
  'fmcg-distribution': {
    radius_m: 2000,
    lenses: [
      {
        object: 'mw__outlet',
        heat: [count('Outlets'), match('red', 'Red outlets', 'mw__health', ['Red']), sum('credit', 'Credit limit', 'mw__credit_limit')],
        rank: [isBad('mw__health', ['Red']), isBad('mw__health', ['Amber'], 1)],
      },
    ],
    places: [
      { q: 'kirana store', label: 'Kirana stores to win', effect: 'good' },
      { q: 'school', label: 'Schools and colleges', effect: 'good' },
      { q: 'bus stop', label: 'Bus stops', effect: 'good' },
      { q: 'supermarket', label: 'Supermarkets', effect: 'bad' },
    ],
  },
  'field-service': {
    radius_m: 5000,
    lenses: [
      { object: 'mw__asset', heat: [count('Assets'), match('faulty', 'Faulty or under repair', 'mw__condition', ['Faulty', 'Under repair'])], rank: [isBad('mw__condition', ['Faulty']), isBad('mw__condition', ['Under repair'], 2)] },
      { object: 'mw__work_order', heat: [count('Work orders'), match('p1', 'P1 breakdowns', 'mw__priority', ['P1']), sum('parts', 'Parts cost', 'mw__parts_cost')], rank: [isBad('mw__priority', ['P1'], 2)] },
      { object: 'mw__customer', heat: [count('Customers'), match('lapsed', 'On hold or inactive', 'mw__status', ['On hold', 'Inactive'])], rank: [isBad('mw__status', ['Inactive']), isBad('mw__status', ['On hold'], 2)] },
    ],
    places: [
      { q: 'hospital', label: 'Hospitals', effect: 'good' },
      { q: 'mall', label: 'Malls', effect: 'good' },
      { q: 'office', label: 'Office buildings', effect: 'good' },
    ],
  },
  'pharma-field-force': {
    radius_m: 2000,
    lenses: [{ object: 'mw__hcp', heat: [count('Doctors and chemists'), match('class_a', 'Class A', 'mw__class', ['A'])], rank: [isBad('mw__class', ['C'], 2), isBad('mw__class', ['B'], 1)] }],
    places: [
      { q: 'hospital', label: 'Hospitals', effect: 'good' },
      { q: 'clinic', label: 'Clinics', effect: 'good' },
      { q: 'pharmacy', label: 'Pharmacies', effect: 'good' },
    ],
  },
  'security-services': {
    radius_m: 2000,
    lenses: [
      { object: 'mw__incident', heat: [count('Incidents'), match('serious', 'High or critical', 'mw__severity', ['High', 'Critical'])], rank: [isBad('mw__severity', ['Critical']), isBad('mw__severity', ['High'], 2)] },
      { object: 'mw__guard_post', heat: [count('Posts'), sum('guards', 'Guards per shift', 'mw__guards_required')], rank: [] },
      { object: 'mw__customer', heat: [count('Customers')], rank: [isBad('mw__status', ['Inactive']), isBad('mw__status', ['On hold'], 2)] },
    ],
    places: [
      { q: 'police station', label: 'Police stations', effect: 'good' },
      { q: 'fire station', label: 'Fire stations', effect: 'good' },
      { q: 'hospital', label: 'Hospitals', effect: 'good' },
    ],
  },
  'last-mile-delivery': {
    radius_m: 2000,
    lenses: [
      {
        object: 'mw__delivery',
        heat: [count('Deliveries'), match('failed', 'Failed or returned', 'mw__status', ['Failed attempt', 'Return requested', 'Returned to hub']), sum('cod', 'Cash on delivery', 'mw__cod')],
        rank: [isBad('mw__status', ['Failed attempt', 'Returned to hub']), isBad('mw__status', ['Return requested'], 2)],
      },
      { object: 'mw__hub', heat: [count('Hubs')], rank: [] },
      { object: 'mw__customer', heat: [count('Customers')], rank: [isBad('mw__status', ['Inactive']), isBad('mw__status', ['On hold'], 2)] },
    ],
    places: [
      { q: 'apartment', label: 'Apartments', effect: 'good' },
      { q: 'office', label: 'Offices', effect: 'good' },
      { q: 'courier', label: 'Other couriers', effect: 'bad' },
    ],
  },
  'inspection-audit': {
    radius_m: 5000,
    lenses: [
      { object: 'mw__inspection', heat: [count('Inspections'), match('failed', 'Failed', 'mw__result', ['Fail']), match('reinspect', 'Re-inspect', 'mw__result', ['Re-inspect'])], rank: [isBad('mw__result', ['Fail']), isBad('mw__result', ['Re-inspect'], 1), num('mw__score', 'low', 2)] },
      { object: 'mw__site', heat: [count('Sites')], rank: [] },
      { object: 'mw__customer', heat: [count('Customers')], rank: [isBad('mw__status', ['Inactive']), isBad('mw__status', ['On hold'], 2)] },
    ],
    places: [],
  },
}

/** Record types a lens can be about: those with a location field of their own (the team's last position is not one). */
export function mappable(snap: Snapshot): string[] {
  return Object.keys(snap.objects).filter((o) => o !== TEAM_OBJECT && fieldsOf(snap, o).some((f) => f.datatype === 'geo_point'))
}

export const geoFieldOf = (snap: Snapshot, object: string): FieldDef | undefined => fieldsOf(snap, object).find((f) => f.datatype === 'geo_point')

const BAD_WORDS = /overdue|fail|faulty|lost|default|npa|inactive|rejected|cancel|dispute|critical|red\b|missed|not met|returned/i

/** A lens for a record type nobody configured: how many, totals of its amounts, and its bad-sounding statuses. */
export function genericLens(snap: Snapshot, object: string): Lens {
  const fs = fieldsOf(snap, object)
  const heat: Measure[] = [count(`${snap.objects[object]?.plural_label ?? 'Records'}`)]
  const rank: RankPart[] = []
  for (const f of fs) {
    if (heat.length >= 6) break
    if (f.datatype === 'currency' || (f.datatype === 'number' && !/phone|pin|code/i.test(f.api_name))) heat.push(sum(f.api_name.replace(/^(mw|c)__/, '').slice(0, 40), `Total ${f.label.toLowerCase()}`, f.api_name))
  }
  for (const f of fs) {
    if (f.datatype !== 'picklist' || !f.picklist_values) continue
    const bad = f.picklist_values.filter((p) => BAD_WORDS.test(p.value) || BAD_WORDS.test(p.label)).map((p) => p.value)
    if (!bad.length) continue
    if (heat.length < 8) heat.push(match(`bad_${f.api_name.replace(/^(mw|c)__/, '')}`.slice(0, 40), `${f.label}: ${bad.join(' or ')}`.slice(0, 60), f.api_name, bad))
    if (rank.length < 6) rank.push(isBad(f.api_name, bad))
  }
  for (const f of fs) if (f.datatype === 'score' && rank.length < 6) rank.push(num(f.api_name, 'low', 2))
  return { object, heat, rank }
}

/** The account's lenses as they apply now: saved or preset ones for types that still exist, a generic one for the rest. */
export function effectiveLenses(snap: Snapshot, s: Pick<LocationSettings, 'lenses'>): Lens[] {
  const objs = mappable(snap)
  return objs.map((o) => {
    const own = s.lenses.find((l) => l.object === o)
    if (!own) return genericLens(snap, o)
    const has = (f: string) => fieldsOf(snap, o).some((x) => x.api_name === f)
    // A field deleted since: its measures and rank parts drop out rather than break the lens.
    const heat = own.heat.filter((m) => m.signal.kind === 'count' || has(m.signal.field))
    return { object: o, heat: heat.some((m) => m.signal.kind === 'count') ? heat : [count(), ...heat], rank: own.rank.filter((p) => has(p.field)) }
  })
}

export function defaultSettings(industry: string | null | undefined): LocationSettings {
  const p = (industry && LOCATION_PRESETS[industry]) || null
  return { radius_m: p?.radius_m ?? 2000, lenses: p ? structuredClone(p.lenses) : [], places: p ? structuredClone(p.places) : [] }
}

// ---------------------------------------------------------------------------------------------------------------
// Scoring (pure, the same on server and in tests)

type Data = Record<string, unknown>
const valuesOf = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : v == null || v === '' ? [] : [String(v)])
const numberOf = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

/** A record's weight on the heatmap, or its share of an area total: 0 leaves it off. */
export function signalValue(s: Signal, d: Data): number {
  if (s.kind === 'count') return 1
  if (s.kind === 'sum') return Math.max(0, numberOf(d[s.field]) ?? 0)
  return valuesOf(d[s.field]).some((v) => s.values.includes(v)) ? 1 : 0
}

export type Ranked = { grade: Grade; badness: number; reasons: string[] }

/**
 * Rank every record of one type. A number counts by where it stands among this person's records of the type
 * (days past due higher than 80% of borrowers is bad), so no thresholds have to be guessed; a listed value counts
 * fully. Parts are weighted; the result is a badness from 0 (best) to 1 (worst), shown as a grade.
 */
export function rankRecords(lens: Lens, fields: FieldDef[], rows: Data[]): Ranked[] {
  const label = (f: string) => fields.find((x) => x.api_name === f)?.label ?? f
  const sorted = new Map<string, number[]>()
  for (const p of lens.rank)
    if (p.kind === 'number') sorted.set(p.field, rows.map((d) => numberOf(d[p.field])).filter((n): n is number => n !== null).sort((a, b) => a - b))
  const share = (field: string, n: number) => {
    const xs = sorted.get(field)!
    if (xs.length < 2 || xs[0] === xs[xs.length - 1]) return n > xs[0] ? 1 : 0
    let below = 0
    while (below < xs.length && xs[below] < n) below++
    return below / (xs.length - 1)
  }
  const total = lens.rank.reduce((a, p) => a + p.weight, 0)
  return rows.map((d) => {
    if (!total) return { grade: 'A', badness: 0, reasons: [] }
    let bad = 0
    const reasons: { w: number; text: string }[] = []
    for (const p of lens.rank) {
      if (p.kind === 'match') {
        const hit = valuesOf(d[p.field]).find((v) => p.values.includes(v))
        if (hit) {
          bad += p.weight
          reasons.push({ w: p.weight, text: `${label(p.field)}: ${hit}` })
        }
      } else {
        const n = numberOf(d[p.field])
        if (n === null) continue
        const pos = share(p.field, n)
        const b = p.worse === 'high' ? pos : 1 - pos
        bad += b * p.weight
        if (b >= 0.5) reasons.push({ w: b * p.weight, text: `${label(p.field)} ${n.toLocaleString('en-IN')}: ${p.worse === 'high' ? 'higher' : 'lower'} than ${Math.round(b * 100)}% of the others` })
      }
    }
    const badness = Math.min(1, bad / total)
    return { grade: gradeOf(badness), badness, reasons: reasons.sort((a, b) => b.w - a.w).map((r) => r.text).slice(0, 3) }
  })
}

export const gradeOf = (badness: number): Grade => (badness < 0.2 ? 'A' : badness < 0.4 ? 'B' : badness < 0.6 ? 'C' : badness < 0.8 ? 'D' : 'E')

export type PlaceCount = PlaceCheck & { count: number; nearest_m: number | null }
export type Verdict = { level: 'good' | 'mixed' | 'risky' | 'unknown'; score: number | null; reasons: string[] }

/** Places of one kind count fully from this many inside the circle. */
export const PLACES_SATURATE = 5

/** A record ranked at or above this badness is rank D or E. */
export const POOR_FROM = 0.6

/**
 * Judge an area from the ranked records inside it and the places nearby. What counts most is how many of the records
 * inside rank D or E (a few bad ones among many good ones is normal; a fifth of them is not), then how bad they are on
 * average. Records weigh 60%, places 40%; with fewer than three ranked records the records weigh less (and the verdict
 * says so). Without either, no verdict.
 */
export function judgeArea(input: { ranked: { label: string; badness: number[] }[]; places: PlaceCount[] | null }): Verdict {
  const reasons: string[] = []
  const all = input.ranked.flatMap((r) => r.badness)
  let recScore: number | null = null
  let recWeight = 0
  if (all.length) {
    const avg = all.reduce((a, b) => a + b, 0) / all.length
    const poorShare = all.filter((b) => b >= POOR_FROM).length / all.length
    recScore = Math.max(0, Math.min(100, Math.round(100 - 400 * poorShare - 40 * avg)))
    recWeight = all.length >= 3 ? 0.6 : 0.3
    for (const r of input.ranked) {
      if (!r.badness.length) continue
      const poor = r.badness.filter((b) => b >= POOR_FROM).length
      reasons.push(`${r.badness.length} ${r.label.toLowerCase()} nearby: ${poor ? `${poor} rank D or E (${Math.round((poor / r.badness.length) * 100)}%)` : 'none rank D or E'}.`)
    }
    if (all.length < 3) reasons.push('Few of your records are here, so this is less certain.')
  }
  let placeScore: number | null = null
  let placeWeight = 0
  if (input.places && input.places.length) {
    const parts = input.places.map((p) => {
      const f = Math.min(1, p.count / PLACES_SATURATE)
      return p.effect === 'good' ? f : 1 - f
    })
    placeScore = Math.round((parts.reduce((a, b) => a + b, 0) / parts.length) * 100)
    placeWeight = 0.4
    for (const p of input.places) if (p.count > 0) reasons.push(`${p.count}${p.count >= 50 ? '+' : ''} ${p.label.toLowerCase()} within reach (${p.effect === 'good' ? 'helps' : 'competes'}).`)
    const none = input.places.filter((p) => p.count === 0 && p.effect === 'good')
    if (none.length) reasons.push(`No ${none.map((p) => p.label.toLowerCase()).join(', ')} found nearby.`)
  }
  if (recScore === null && placeScore === null) return { level: 'unknown', score: null, reasons: ['None of your records are in this area, and no nearby places could be checked.'] }
  const w = recWeight + placeWeight
  const score = Math.round(((recScore ?? 0) * recWeight + (placeScore ?? 0) * placeWeight) / w)
  return { level: score >= 65 ? 'good' : score >= 45 ? 'mixed' : 'risky', score, reasons }
}

/** Metres between two points on the earth (haversine). */
export function metresBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6_371_000
  const r = (x: number) => (x * Math.PI) / 180
  const dLat = r(b.lat - a.lat)
  const dLng = r(b.lng - a.lng)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(h))
}
