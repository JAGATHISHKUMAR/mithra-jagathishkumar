import type { FieldDef } from '../../../shared/metadata.ts'
import { isBlank, type GeoValue } from '../../../shared/records.ts'

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const num = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const day = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const dayTime = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })

export const formatDate = (iso: string) => day.format(new Date(`${iso.slice(0, 10)}T00:00:00`))
export const formatDateTime = (iso: string) => dayTime.format(new Date(iso))

/** Plain-text value, for maps, titles and history. */
export function valueText(f: FieldDef | undefined, v: unknown, names: Record<string, string> = {}): string {
  if (isBlank(v)) return '—'
  if (!f) return typeof v === 'object' ? JSON.stringify(v) : String(v)
  switch (f.datatype) {
    case 'currency': return inr.format(Number(v))
    case 'percent': return `${num.format(Number(v))}%`
    case 'number': return num.format(Number(v))
    case 'checkbox': return v ? 'Yes' : 'No'
    case 'date': return formatDate(String(v))
    case 'datetime': return formatDateTime(String(v))
    case 'multi_picklist': return (v as string[]).join(', ')
    case 'photo': return `${(v as string[]).length} photo${(v as string[]).length === 1 ? '' : 's'}`
    case 'signature': return 'Signed'
    case 'line_items': return Array.isArray(v) ? `${v.length} row${v.length === 1 ? '' : 's'}` : '—'
    case 'formula':
      if (f.formula_type === 'checkbox') return v ? 'Yes' : 'No'
      if (f.formula_type === 'date') return formatDate(String(v))
      if (f.formula_type === 'number') return num.format(Number(v))
      return String(v)
    case 'score': return typeof v === 'number' ? `${num.format(v)}%` : v === 'fail' ? 'Fail' : 'Pass'
    case 'lookup': return names[String(v)] ?? String(v)
    case 'geo_point': {
      const g = v as GeoValue
      return g.label ?? `${g.lat.toFixed(5)}, ${g.lng.toFixed(5)}`
    }
    default: return String(v)
  }
}
