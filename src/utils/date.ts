/** Local YYYY-MM-DD for a day offset from today. */
export function isoDay(offsetDays = 0, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offsetDays)
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${d.getFullYear()}-${m}-${day}`
}

export const today = () => isoDay(0)

export function formatDay(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  return new Date(y, m - 1, d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
}

export function relativeDay(iso: string): string {
  const t = today()
  if (iso === t) return 'Today'
  if (iso === isoDay(1)) return 'Tomorrow'
  if (iso === isoDay(-1)) return 'Yesterday'
  return formatDay(iso)
}

/** relativeDay for use mid-sentence: "updated today", but "updated 19 Dec 2026". */
export function relativeDayInline(iso: string): string {
  const r = relativeDay(iso)
  return /^[A-Z][a-z]+$/.test(r) ? r.toLowerCase() : r
}

export function greeting(now = new Date()): string {
  const h = now.getHours()
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'
}
