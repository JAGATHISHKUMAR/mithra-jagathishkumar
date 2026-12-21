import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

/** `as` sets the heading level; use h1 when the empty state is the whole page. */
export function EmptyState({ icon: Icon, title, children, as: Heading = 'h3' }: { icon: LucideIcon; title: string; children?: ReactNode; as?: 'h1' | 'h2' | 'h3' }) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      <span className="mb-3 grid size-12 place-items-center rounded-2xl bg-brand-50 text-brand-700">
        <Icon className="size-6" aria-hidden />
      </span>
      <Heading className="font-semibold">{title}</Heading>
      {children && <div className="mt-1 max-w-md text-sm text-ink-500">{children}</div>}
    </div>
  )
}
