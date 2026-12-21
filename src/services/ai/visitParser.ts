/**
 * Deterministic, rule-based extraction of a visit report from an English transcript.
 * Used when no AI provider is configured, or when the AI call fails. It only fills a field
 * when the transcript contains a recognisable phrase for it; everything else stays null for
 * the officer to complete. It does not understand Tamil or Hindi.
 */
import { getCustomer } from '../../data/selectors'
import type { PaymentStatus, VisitOutcome } from '../../types'
import { isoDay } from '../../utils/date'
import type { CustomerOption, VisitReportDraft } from './visitReport'

const UNITS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
}
const SCALES: Record<string, number> = { hundred: 100, thousand: 1000, lakh: 100000, lakhs: 100000 }
const NUMBER_WORD = new RegExp(`\\b(?:${[...Object.keys(UNITS), ...Object.keys(SCALES), 'and', 'a'].join('|')})(?:[\\s-]+(?:${[...Object.keys(UNITS), ...Object.keys(SCALES), 'and'].join('|')}))*\\b`, 'gi')

/** "two thousand five hundred" -> "2500"; leaves text without number words alone. */
export function wordsToDigits(text: string): string {
  return text.replace(NUMBER_WORD, (match) => {
    const words = match.toLowerCase().split(/[\s-]+/).filter((w) => w !== 'and')
    if (!words.some((w) => w in UNITS || w in SCALES) || words.every((w) => w === 'a')) return match
    if (words[0] === 'a' && !(words[1] in SCALES)) return match
    let total = 0
    let current = 0
    for (const w of words) {
      if (w === 'a') current = 1
      else if (w in UNITS) current += UNITS[w]
      else if (w === 'hundred') current = (current || 1) * 100
      else {
        total += (current || 1) * SCALES[w]
        current = 0
      }
    }
    return String(total + current)
  })
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
const MONTH_RE = MONTHS.map((m) => `${m.slice(0, 3)}(?:${m.slice(3)})?`).join('|')

const fromParts = (base: Date, y: number, m: number, d: number) => {
  const dt = new Date(y, m, d)
  return dt.getMonth() === m ? isoDay(Math.round((dt.getTime() - new Date(base.getFullYear(), base.getMonth(), base.getDate()).getTime()) / 86_400_000), base) : null
}

/** Next occurrence (today or later) of a day-of-month, possibly in a named month. */
function dayOfMonth(base: Date, d: number, month?: number): string | null {
  const y = base.getFullYear()
  if (month != null) {
    const thisYear = fromParts(base, y, month, d)
    return thisYear && thisYear >= isoDay(0, base) ? thisYear : fromParts(base, y + 1, month, d)
  }
  const thisMonth = fromParts(base, y, base.getMonth(), d)
  return thisMonth && thisMonth >= isoDay(0, base) ? thisMonth : fromParts(base, y, base.getMonth() + 1, d)
}

/** First date expression in a clause, resolved against `base`. */
export function findDate(clause: string, base = new Date()): string | null {
  const s = clause.toLowerCase()
  let m: RegExpMatchArray | null
  if ((m = s.match(/\b(\d{4})-(\d{2})-(\d{2})\b/))) return fromParts(base, +m[1], +m[2] - 1, +m[3])
  if (/\bday after tomorrow\b/.test(s)) return isoDay(2, base)
  if (/\btomorrow\b/.test(s)) return isoDay(1, base)
  if (/\btoday\b|\bthis evening\b/.test(s)) return isoDay(0, base)
  if ((m = s.match(/\b(?:in|after)\s+(\d+)\s+(day|days|week|weeks)\b/))) return isoDay(+m[1] * (m[2].startsWith('week') ? 7 : 1), base)
  if (/\bnext week\b/.test(s)) return isoDay(7, base)
  if (/\bnext month\b/.test(s)) return isoDay(30, base)
  if ((m = s.match(new RegExp(`\\b(next\\s+)?(${WEEKDAYS.join('|')})\\b`)))) {
    const target = WEEKDAYS.indexOf(m[2])
    let diff = (target - base.getDay() + 7) % 7
    if (diff === 0) diff = 7
    return isoDay(diff, base)
  }
  if ((m = s.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_RE})\\b`))))
    return dayOfMonth(base, +m[1], MONTHS.findIndex((x) => m![2].startsWith(x.slice(0, 3))))
  if ((m = s.match(new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`))))
    return dayOfMonth(base, +m[2], MONTHS.findIndex((x) => m![1].startsWith(x.slice(0, 3))))
  if ((m = s.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/))) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : undefined
    return y ? fromParts(base, y, +m[2] - 1, +m[1]) : dayOfMonth(base, +m[1], +m[2] - 1)
  }
  if ((m = s.match(/\b(?:on\s+)?the\s+(\d{1,2})(?:st|nd|rd|th)\b|\bon\s+(\d{1,2})(?:st|nd|rd|th)\b/))) return dayOfMonth(base, +(m[1] ?? m[2]))
  return null
}

/** First money amount in a clause (₹, Rs, rupees, or a bare number of 50 or more next to payment words). */
export function findAmount(clause: string): number | null {
  const s = clause.toLowerCase().replace(/(\d),(?=\d)/g, '$1')
  const patterns = [
    /(?:₹|\brs\.?|\binr)\s*(\d+(?:\.\d+)?)\s*(k\b)?/,
    /(\d+(?:\.\d+)?)\s*(k\b)?\s*(?:rupees|rupee|rs\b|₹|\/-)/,
    /(\d+(?:\.\d+)?)\s*(k)\b/,
    /\b(?:paid|pay|gave|give|collected|received|deposited|amount(?: of)?|balance(?: of)?)\s+(?:me\s+|us\s+|only\s+|around\s+|about\s+)?(\d{2,}(?:\.\d+)?)\b/,
  ]
  for (const re of patterns) {
    const m = s.match(re)
    if (m) {
      const n = Number(m[1]) * (m[2] === 'k' ? 1000 : 1)
      if (Number.isFinite(n) && n >= 1) return Math.round(n)
    }
  }
  return null
}

const NOT_AVAILABLE = /\bnot (?:at )?home\b|\bnot available\b|\bwas(?:n't| not) available\b|\bunavailable\b|\b(?:house|door) (?:was )?locked\b|\bcould(?:n't| not) meet\b|\bnot met\b|\bnobody (?:was )?(?:at )?home\b|\bno one (?:was )?(?:at )?home\b|\bout of (?:town|station)\b/
const VERIFICATION = /\bverif(?:y|ied|ication)\b|\bkyc\b|\bdocuments? (?:were |was )?(?:checked|collected)\b/
const PARTIAL = /\bpartial(?:ly)?\b|\bpart (?:payment|of)\b|\bonly paid\b|\bpaid only\b|\bhalf\b|\bremaining\b|\bbalance\b|\bthe rest\b/
const FULL = /\b(?:paid|cleared)\s+(?:the\s+)?(?:full|entire|complete|whole)\b|\bfull (?:instalment|installment|amount|emi|payment)\b|\bpaid (?:the |her |his |their )?(?:instalment|installment|emi|dues)(?! partly| partially)\b/
const PAID = /\bpaid\b|\bgave\b|\bcollected\b|\breceived\b|\bdeposited\b/
const NO_PAYMENT = /\b(?:did(?:n't| not)|could(?:n't| not)|unable to|not able to|cannot|can't|refused to|won't|will not)\s+(?:make (?:the |any )?)?pay|\bno payment\b|\bnothing (?:was )?(?:paid|collected)\b/
const PROMISE = /\bpromis\w*|\bwill pay\b|\bgoing to pay\b|\bshall pay\b|\bpay (?:the |her |his )?(?:rest|balance|remaining)\b|\bcommit\w*\b|\bassured\b|\bagreed to pay\b|\bpay (?:by|on|before|next|tomorrow|after)\b/
const FOLLOW_UP = /\bfollow[\s-]?up\b|\bvisit again\b|\bcome back\b|\brevisit\b|\bcheck again\b|\bcall again\b|\bgo back\b|\breturn on\b|\bnext visit\b/
const FEEDBACK = /\b(?:she|he|they|customer|borrower|member|her husband|his wife)\s+(?:said|says|told|mentioned|complained|asked|requested|wants|wanted|feels|felt|is happy|was happy|is unhappy|was unhappy|explained)\b|\bfeedback\b|\bcomplain\w*\b|\brequest(?:ed)?\b/

const splitSentences = (t: string) =>
  t
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter(Boolean)

const splitClauses = (s: string) =>
  s
    .split(/,(?!\d{2})|;|\bbut\b|\band (?=she|he|they|will|promised|said)/i)
    .map((c) => c.trim())
    .filter(Boolean)

/** Which of the officer's customers the transcript names, earliest mention first. */
export function findCustomer(text: string, customers: CustomerOption[]): string | null {
  const lower = text.toLowerCase()
  const byId = lower.match(/\bcus[\s-]?0?(\d{1,2})\b/)
  if (byId) {
    const id = `CUS-${byId[1].padStart(2, '0')}`
    if (customers.some((c) => c.id === id)) return id
  }
  let best: { id: string; at: number; len: number } | null = null
  for (const c of customers) {
    const words = c.name.toLowerCase().replace(/\./g, '').split(/\s+/).filter((w) => w.length > 2)
    // Full name first, then the first name on its own.
    for (const probe of [words.join(' '), words[0]]) {
      if (!probe) continue
      const at = lower.search(new RegExp(`\\b${probe.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`))
      if (at >= 0 && (!best || at < best.at || (at === best.at && probe.length > best.len))) best = { id: c.id, at, len: probe.length }
      if (at >= 0) break
    }
  }
  return best?.id ?? null
}

export function parseVisitReport(transcript: string, customers: CustomerOption[], options: { customerId?: string | null; now?: Date } = {}): VisitReportDraft {
  const now = options.now ?? new Date()
  const text = wordsToDigits(transcript.replace(/\s+/g, ' ').trim())
  const lower = text.toLowerCase()

  const customerId = findCustomer(text, customers) ?? options.customerId ?? null

  let collected: number | null = null
  let promiseAmount: number | null = null
  let promiseDate: string | null = null
  let followUpDate: string | null = null
  const feedback: string[] = []
  const remarks: string[] = []

  for (const sentence of splitSentences(text)) {
    const s = sentence.toLowerCase()
    let used = false
    if (FEEDBACK.test(s) && !PROMISE.test(s)) {
      feedback.push(sentence.replace(/^(?:the )?customer (?:said|says|told (?:me|us))(?: that)?\s*/i, '').replace(/^./, (c) => c.toUpperCase()))
      used = true
    }
    for (const clause of splitClauses(sentence)) {
      const c = clause.toLowerCase()
      const amt = findAmount(c)
      const when = findDate(c, now)
      if (FOLLOW_UP.test(c) && when) {
        followUpDate ??= when
        used = true
      } else if (PROMISE.test(c)) {
        if (amt != null) promiseAmount ??= amt
        if (when) promiseDate ??= when
        used = true
      } else if (amt != null && PAID.test(c) && !NO_PAYMENT.test(c)) {
        collected ??= amt
        used = true
      } else if (amt != null && collected == null && !NO_PAYMENT.test(c)) {
        collected = amt
        used = true
      }
    }
    if (!used && !(NOT_AVAILABLE.test(s) || VERIFICATION.test(s) || NO_PAYMENT.test(s) || PAID.test(s))) remarks.push(sentence)
  }

  const promised = promiseDate != null || promiseAmount != null || PROMISE.test(lower)
  const instalment = customerId ? getCustomer(customerId)?.loan.instalment : undefined

  let outcome: VisitOutcome | null = null
  if (NOT_AVAILABLE.test(lower) && collected == null) outcome = 'Not available'
  else if (VERIFICATION.test(lower) && collected == null && !promised) outcome = 'Verification done'
  else if (collected != null && PARTIAL.test(lower)) outcome = 'Partially paid'
  else if (collected != null && promised) outcome = 'Partially paid'
  else if (collected != null && FULL.test(lower)) outcome = 'Paid'
  else if (collected != null) outcome = instalment != null && collected < instalment ? 'Partially paid' : 'Paid'
  else if (promised) outcome = 'Promise to pay'
  else if (FULL.test(lower) || (PAID.test(lower) && !NO_PAYMENT.test(lower))) outcome = 'Paid'

  const paymentStatus: PaymentStatus | null =
    outcome === 'Paid' ? 'Paid in full'
    : outcome === 'Partially paid' ? 'Partly paid'
    : outcome === 'Promise to pay' || outcome === 'Not available' ? 'Not paid'
    : outcome === 'Verification done' ? (collected ? 'Partly paid' : 'Not applicable')
    : null

  // A promise date doubles as the follow-up date unless one was stated.
  followUpDate ??= promiseDate

  return {
    customerId,
    outcome,
    paymentStatus,
    amountCollected: collected,
    promiseToPay: promised && (promiseDate || promiseAmount != null) ? { date: promiseDate, amount: promiseAmount } : null,
    customerFeedback: feedback.length ? feedback.join(' ') : null,
    followUpDate,
    remarks: remarks.length ? remarks.join(' ') : null,
  }
}
