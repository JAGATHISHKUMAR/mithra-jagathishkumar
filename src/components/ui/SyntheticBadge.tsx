import { FlaskConical } from 'lucide-react'
import { customers, dataSource } from '../../data/demo'

/**
 * Labels synthetic demo data. Hidden on live platform records that are not synthetic (none of the template's
 * sample records are loaded); pass `always` where the page's own records are synthetic (for example demo leads).
 */
export function SyntheticBadge({ className = '', always = false, short = false }: { className?: string; always?: boolean; short?: boolean }) {
  if (!always && dataSource === 'platform' && !customers.some((c) => c.synthetic)) return null
  return (
    <span title="All people, loans and tasks shown are invented for demonstration." className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200 ${className}`}>
      <FlaskConical className="size-3" aria-hidden />
      {short ? <><span className="sr-only">Synthetic demo data</span><span aria-hidden>Synthetic</span></> : 'Synthetic demo data'}
    </span>
  )
}
