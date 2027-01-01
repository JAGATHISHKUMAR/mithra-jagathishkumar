/**
 * The guided voice report: one question at a time, in ten languages (see lexicon.ts). Each answer is short and of a known
 * kind (an outcome, an amount, a date), so fixed rules can read it in every language without an AI provider.
 * An answer that cannot be read is asked again; nothing is guessed.
 */
import { findDate, wordsToDigits } from '../ai/visitParser'
import { EMPTY_DRAFT, type VisitReportDraft } from '../ai/visitReport'
import type { PaymentMode, VisitOutcome } from '../../types'
import { isoDay } from '../../utils/date'
import { LEXICON, type GuidedLang } from './lexicon'

export type { GuidedLang }

export type Step = 'outcome' | 'amount' | 'mode' | 'payDate' | 'payAmount' | 'visitDate' | 'notes'
export type Answers = Partial<{
  outcome: VisitOutcome
  amount: number
  mode: PaymentMode
  payDate: string
  payAmount: number
  visitDate: string
  notes: string
}>

const STEPS: Step[] = ['outcome', 'amount', 'mode', 'payDate', 'payAmount', 'visitDate', 'notes']
const OUTCOME_VALUES: VisitOutcome[] = ['Paid', 'Partially paid', 'Promise to pay', 'Not available', 'Dispute', 'Verification done']

export const questionFor = (step: Step, lang: GuidedLang): string => LEXICON[lang].ask[STEPS.indexOf(step)]
export const retryFor = (lang: GuidedLang): string => LEXICON[lang].retry

/** The answers that can be tapped instead of said. */
export function choicesFor(step: Step, lang: GuidedLang): { value: string; label: string }[] {
  const l = LEXICON[lang]
  if (step === 'outcome') return OUTCOME_VALUES.map((value, i) => ({ value, label: l.outcomes[i] }))
  if (step === 'mode') return [{ value: 'Cash', label: l.cashLabel }, { value: 'UPI', label: l.upiLabel }]
  return []
}

// The order of Lexicon.heard. "Not at home" and "part" are tried before the plain words for paying.
const HEARD_ORDER: VisitOutcome[] = ['Not available', 'Dispute', 'Verification done', 'Partially paid', 'Promise to pay', 'Paid']

/** One way of writing a letter, so that what was heard and the word lists compare. */
const norm = (s: string) => s.normalize('NFC').toLowerCase().trim()
/** A word list in the chosen language; English words are understood in every language. */
const words = (lang: GuidedLang, pick: (l: (typeof LEXICON)[GuidedLang]) => string) => new RegExp([pick(LEXICON[lang]), pick(LEXICON['en-IN'])].map(norm).join('|'))

// The decimal digits of the Indian scripts, each a run of ten starting at its zero.
const ZEROS = [0x0966, 0x09e6, 0x0a66, 0x0ae6, 0x0be6, 0x0c66, 0x0ce6, 0x0d66]
const plainDigits = (s: string) =>
  s
    .replace(/[\u0966-\u0d6f]/g, (d) => {
      const code = d.charCodeAt(0)
      const zero = ZEROS.find((z) => code >= z && code <= z + 9)
      return zero === undefined ? d : String(code - zero)
    })
    .replace(/(\d),(?=\d)/g, '$1')

/** True when the answer says that something did not happen. */
const negated = (lang: GuidedLang, s: string) => words(lang, (l) => l.negation).test(s)

// Money words that stand for a whole amount on their own. Anything longer is asked again rather than half read.
const NUMBER_WORDS: [string, number][] = [
  ['डेढ़ सौ|நூற்றைம்பது', 150],
  ['डेढ़ (?:हज़ार|हजार)', 1500],
  ['ढाई (?:हज़ार|हजार)', 2500],
  ['पाँच सौ|पांच सौ|ஐநூறு|ஐந்நூறு', 500],
  ['दो (?:हज़ार|हजार)|இரண்டாயிரம்', 2000],
  ['(?:एक )?(?:हज़ार|हजार)|(?:ஒரு )?ஆயிரம்', 1000],
  ['(?:एक )?सौ|(?:ஒரு )?நூறு', 100],
]
// What may surround such a word: "पाँच सौ रुपये".
const MONEY_FILLER = /(?:rupees?|rs\.?|₹|रुपये|रुपए|रुपया|ரூபாய்|రూపాయలు|ರೂಪಾಯಿ|രൂപ|টাকা|રૂપિયા|ਰੁਪਏ|only|[.!।,])/g

const SCALE_WORDS: [number, string][] = [
  [100_000, 'lakhs?|lacs?|लाख|லட்சம்|లక్షలు?|ಲಕ್ಷ|ലക്ഷം|লাখ|લાખ|ਲੱਖ'],
  [1000, 'thousand|k(?![a-z])|हज़ार|हजार|ஆயிரத்து|ஆயிரம்|వేలు|వెయ్యి|వేల|ಸಾವಿರ|ആയിരം|হাজার|હજાર|ਹਜ਼ਾਰ|ਹਜਾਰ'],
  [100, 'hundred|सौ|शे|நூறு|வந்து|వందలు?|ನೂರು|നൂറ്|শো|সো|સો|ਸੌ'],
]
const TOKEN = new RegExp(`(\\d+(?:\\.\\d+)?)|${SCALE_WORDS.map(([, w]) => `((?<![\\p{L}\\p{M}])(?:${w.normalize('NFC')})(?![\\p{L}\\p{M}]))`).join('|')}`, 'gu')
// Above this an answer is a phone or account number, not a collection.
const MOST = 10_000_000

export function readAmount(text: string, lang: GuidedLang): number | null {
  // A date in the answer is not the amount: "15 तारीख को 500".
  const dated = new RegExp(`\\d{1,2}\\s*(?:st|nd|rd|th|${norm(LEXICON[lang].dayOfMonth)})`, 'g')
  const s = wordsToDigits(plainDigits(norm(text))).replace(dated, ' ')
  const bare = s.replace(MONEY_FILLER, ' ').replace(/\s+/g, ' ').trim()
  const word = NUMBER_WORDS.find(([w]) => new RegExp(`^(?:${norm(w)})$`).test(bare))
  if (word) return word[1]

  let total = 0
  let current: number | null = null
  let scaled = false
  for (const m of s.matchAll(TOKEN)) {
    if (m[1] !== undefined) {
      // After a scale, a smaller number completes it: "2 thousand 500". Otherwise the first number stands.
      if (current === null) current = Number(m[1])
      continue
    }
    const scale = SCALE_WORDS[m.slice(2).findIndex((g) => g !== undefined)][0]
    // A number said in words that cannot be read ("तीन सौ") must not become the bare scale.
    if (current === null) return null
    total += current * scale
    current = null
    scaled = true
  }
  const value = Math.round(scaled ? total + (current ?? 0) : (current ?? 0))
  // "साढ़े तीन", "half a thousand": a fraction word the sums above did not see.
  if (/साढ़े|सवा|पौने|\bhalf\b|\bquarter\b/.test(s)) return null
  return value > 0 && value < MOST ? value : null
}

/** A coming date (today or later) from a short answer. */
export function readDate(text: string, lang: GuidedLang, now = new Date()): string | null {
  const s = plainDigits(norm(text))
  const l = LEXICON[lang]
  // "Not tomorrow, Monday" names two days and "last Monday" is past: ask again.
  if (negated(lang, s) || /\b(?:last|yesterday|ago)\b/.test(s)) return null
  // A day word must start a word (कल is not in निकलने); in these scripts it must end one too (সকাল is not কাল).
  const whole = lang === 'hi-IN' || lang === 'bn-IN' || lang === 'pa-IN' ? '(?![\\p{L}\\p{M}])' : ''
  const says = (pick: (x: (typeof LEXICON)[GuidedLang]) => string) => new RegExp(`(?<![\\p{L}\\p{M}])(?:${[pick(l), pick(LEXICON['en-IN'])].map(norm).join('|')})${whole}`, 'u').test(s)
  const weekday = l.weekdays.findIndex((names) => new RegExp(norm(names)).test(s))
  // The longer phrases first: "the day after tomorrow" holds the word for tomorrow.
  if (says((x) => x.dayAfter)) return isoDay(2, now)
  if (says((x) => x.tomorrow)) return isoDay(1, now)
  if (says((x) => x.today)) return isoDay(0, now)
  // "Next week Monday" means the Monday, not seven days from now.
  if (weekday < 0 && !/\b(?:sun|mon|tues|wednes|thurs|fri|satur)day\b/.test(s) && says((x) => x.nextWeek)) return isoDay(7, now)
  const count = (unit: string) => s.match(new RegExp(`(\\d+)\\s*(?:${norm(unit)})`))?.[1]
  const dom = count(l.dayOfMonth)
  if (!dom) {
    const days = count(l.days)
    if (days) return isoDay(Number(days), now)
    const weeks = count(l.weeks)
    if (weeks) return isoDay(Number(weeks) * 7, now)
  }
  if (weekday >= 0) return isoDay((weekday - now.getDay() + 7) % 7 || 7, now)
  const spoken = /\b(?:sun|mon|tues|wednes|thurs|fri|satur)day\b/.test(s) ? s.replace(/\bnext week\b/, '') : s
  const english = findDate(wordsToDigits(dom ? `on date ${dom}` : /^\d{1,2}$/.test(s) ? `date ${s}` : spoken), now)
  return english && english >= isoDay(0, now) ? english : null
}

/** The value an answer gives for a step, or null when it cannot be read. */
export function readAnswer(step: Step, text: string, lang: GuidedLang, now = new Date()): Answers | null {
  const s = norm(text)
  if (!s) return null
  switch (step) {
    case 'outcome': {
      const picked = OUTCOME_VALUES.find((v) => v.toLowerCase() === s)
      const order = HEARD_ORDER.map((outcome, i) => [outcome, words(lang, (l) => l.heard[i])] as const)
      let outcome = picked ?? order.find(([, re]) => re.test(s))?.[0]
      // Turned round ("not paid", "no dispute"), only these two still mean what they say; the rest is asked again.
      if (!picked && outcome !== 'Not available' && outcome !== 'Promise to pay' && negated(lang, s)) outcome = undefined
      return outcome ? { outcome } : null
    }
    case 'mode': {
      const upi = words(lang, (l) => l.upi).test(s)
      const cash = words(lang, (l) => l.cash).test(s)
      return upi === cash ? null : { mode: upi ? 'UPI' : 'Cash' }
    }
    case 'amount': {
      const amount = readAmount(s, lang)
      return amount ? { amount } : null
    }
    case 'payAmount': {
      const payAmount = readAmount(s, lang)
      return payAmount ? { payAmount } : null
    }
    case 'payDate': {
      const payDate = readDate(s, lang, now)
      return payDate && payDate > isoDay(0, now) ? { payDate } : null
    }
    case 'visitDate': {
      const visitDate = readDate(s, lang, now)
      return visitDate ? { visitDate } : null
    }
    case 'notes': {
      const nothing = new RegExp(`^(?:${norm(LEXICON[lang].none)}|${LEXICON['en-IN'].none})[\\s.!।]*$`)
      return { notes: nothing.test(s) ? '' : text.trim() }
    }
  }
}

/** The next question, decided by what has been answered so far; null when the report is complete. */
export function nextStep(a: Answers, skipped: ReadonlySet<Step> = new Set()): Step | null {
  const o = a.outcome
  const collected = o === 'Paid' || o === 'Partially paid'
  const later = o === 'Partially paid' || o === 'Promise to pay'
  const wanted: [Step, boolean][] = [
    ['outcome', !o],
    ['amount', collected && a.amount === undefined],
    ['mode', collected && !a.mode],
    ['payDate', later && !a.payDate],
    ['payAmount', later && a.payAmount === undefined],
    ['visitDate', (o === 'Not available' || o === 'Dispute') && !a.visitDate],
    ['notes', a.notes === undefined],
  ]
  return wanted.find(([step, missing]) => missing && !skipped.has(step))?.[0] ?? null
}

export function draftFrom(a: Answers, customerId: string, said: string[]): VisitReportDraft {
  const o = a.outcome ?? null
  const promise = a.payDate || a.payAmount !== undefined ? { date: a.payDate ?? null, amount: a.payAmount ?? null } : null
  return {
    ...EMPTY_DRAFT,
    customerId,
    outcome: o,
    paymentStatus: o === 'Paid' ? 'Paid in full' : o === 'Partially paid' ? 'Partly paid' : o === 'Promise to pay' || o === 'Not available' ? 'Not paid' : o ? 'Not applicable' : null,
    amountCollected: a.amount ?? null,
    promiseToPay: promise,
    followUpDate: a.visitDate ?? a.payDate ?? null,
    customerFeedback: a.notes || null,
    // Every answer in the officer's own words.
    remarks: said.join('\n') || null,
  }
}
