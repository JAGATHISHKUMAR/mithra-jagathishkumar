/**
 * GST rules for MITHRA's tax invoices (India): state codes, GSTIN checks, the tax split, invoice numbers and
 * amounts in words. Shared by the server (invoices, PDF) and the screens (forms, totals).
 *
 *   intra-state  supplier and place of supply in the same state: CGST + SGST, half the rate each
 *   inter-state  different states: IGST at the full rate
 *   rounding     each tax amount is rounded to the nearest rupee (CGST Act s.170)
 *   numbering    consecutive within a financial year (April–March), at most 16 characters (CGST Rules r.46(b))
 */

/** GST state and union territory codes (the first two digits of a GSTIN). */
export const GST_STATES: Record<string, string> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
  '97': 'Other Territory',
}

export const stateLabel = (code: string | null | undefined) => (code && GST_STATES[code] ? `${GST_STATES[code]} (${code})` : '—')

const GSTIN_SHAPE = /^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ'

/** The check character of the first 14 characters of a GSTIN (the GSTN's mod-36 scheme). */
export function gstinCheckChar(first14: string): string {
  let sum = 0
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(first14[i]) * (i % 2 === 0 ? 1 : 2)
    sum += Math.floor(p / 36) + (p % 36)
  }
  return CHARS[(36 - (sum % 36)) % 36]
}

/** Why a GSTIN is not valid, or null when it is: shape, state code and check character. */
export function gstinProblem(raw: string): string | null {
  const g = raw.trim().toUpperCase()
  if (!GSTIN_SHAPE.test(g)) return 'A GSTIN has 15 characters: 2-digit state code, 10-character PAN, entity number, Z, check character.'
  if (!GST_STATES[g.slice(0, 2)]) return `${g.slice(0, 2)} is not a GST state code.`
  if (gstinCheckChar(g.slice(0, 14)) !== g[14]) return 'The last character does not match: check the GSTIN for a typing mistake.'
  return null
}

export type TaxSplit = { taxable: number; cgst: number; sgst: number; igst: number; total: number; rate: number; intra: boolean }

/** GST on a taxable value (whole rupees) at `rate` percent: CGST + SGST within a state, IGST across states. */
export function taxSplit(taxable: number, rate: number, supplierState: string, placeOfSupply: string): TaxSplit {
  const intra = supplierState === placeOfSupply
  const half = Math.round((taxable * rate) / 200)
  const cgst = intra ? half : 0
  const sgst = intra ? half : 0
  const igst = intra ? 0 : Math.round((taxable * rate) / 100)
  return { taxable, cgst, sgst, igst, total: taxable + cgst + sgst + igst, rate, intra }
}

/** The financial year (April–March) of an IST day, as on invoice numbers: 2026-12-24 → "26-27". */
export function financialYear(day: string): string {
  const y = Number(day.slice(0, 4))
  const start = Number(day.slice(5, 7)) >= 4 ? y : y - 1
  return `${String(start % 100).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`
}

/** A tax invoice number: PREFIX/26-27/0001 (at most 16 characters for a prefix of up to 4). */
export const taxInvoiceNumber = (prefix: string, fy: string, seq: number) => `${prefix}/${fy}/${String(seq).padStart(4, '0')}`

export const INVOICE_PREFIX = /^[A-Z0-9]{1,4}$/

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen']
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety']
const upTo99 = (n: number) => (n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ''}`)
const upTo999 = (n: number) => [n >= 100 ? `${ONES[Math.floor(n / 100)]} Hundred` : '', n % 100 ? upTo99(n % 100) : ''].filter(Boolean).join(' ')

/** Whole rupees in words, Indian style: 1416 → "Rupees One Thousand Four Hundred Sixteen Only". */
export function rupeesInWords(amount: number): string {
  let n = Math.round(amount)
  if (n === 0) return 'Rupees Zero Only'
  const parts: string[] = []
  const crore = Math.floor(n / 10_000_000)
  n %= 10_000_000
  const lakh = Math.floor(n / 100_000)
  n %= 100_000
  const thousand = Math.floor(n / 1000)
  n %= 1000
  if (crore) parts.push(`${crore >= 1000 ? rupeesInWords(crore).replace(/^Rupees | Only$/g, '') : crore >= 100 ? upTo999(crore) : upTo99(crore)} Crore`)
  if (lakh) parts.push(`${upTo99(lakh)} Lakh`)
  if (thousand) parts.push(`${upTo99(thousand)} Thousand`)
  if (n) parts.push(upTo999(n))
  return `Rupees ${parts.join(' ')} Only`
}
