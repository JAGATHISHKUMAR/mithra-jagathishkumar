/** Real calendar days, with no dependencies (the formula language and the meeting code use it; dates.ts adds the schema helper). */

const SHAPE = /^(\d{4})-(\d{2})-(\d{2})$/

/**
 * Whether `s` is a real calendar day written YYYY-MM-DD. A shape check alone lets 2026-02-31 and 2025-02-29 through, and
 * JavaScript's own Date quietly moves them to 3 March and 1 March, so a claim, meeting or "days between" would land on
 * the wrong day without any error. Years 1900–2199 only: anything else is a typing slip.
 */
export function isRealDay(s: unknown): s is string {
  const m = typeof s === 'string' ? SHAPE.exec(s) : null
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < 1900 || y > 2199 || mo < 1 || mo > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}
