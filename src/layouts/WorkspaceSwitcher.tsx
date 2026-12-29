import { Link } from 'react-router'
import type { Workspace } from './nav'

/** Field app · Manager · Studio. Only shown to people who can use more than one. */
export function WorkspaceSwitcher({ available, current, className = '' }: { available: Workspace[]; current: Workspace; className?: string }) {
  if (available.length < 2) return null
  return (
    <nav aria-label="Workspace" className={`grid gap-1 rounded-xl bg-canvas p-1 ${className}`} style={{ gridTemplateColumns: `repeat(${available.length}, minmax(0, 1fr))` }}>
      {available.map((w) => {
        const active = w.id === current.id
        return (
          <Link
            key={w.id}
            to={w.home}
            aria-current={active ? 'page' : undefined}
            className={`flex flex-col items-center gap-0.5 rounded-lg px-1 py-1.5 text-[11px] font-semibold ${active ? 'bg-surface text-brand-700 shadow-sm' : 'text-ink-500 hover:text-ink-900'}`}
          >
            <w.icon className="size-4" aria-hidden />
            {w.label}
          </Link>
        )
      })}
    </nav>
  )
}
