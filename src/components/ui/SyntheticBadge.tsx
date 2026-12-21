import { FlaskConical } from 'lucide-react'

export function SyntheticBadge({ className = '' }: { className?: string }) {
  return (
    <span title="All people, loans and tasks shown are invented for demonstration." className={`inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200 ${className}`}>
      <FlaskConical className="size-3" aria-hidden />
      Synthetic demo data
    </span>
  )
}
