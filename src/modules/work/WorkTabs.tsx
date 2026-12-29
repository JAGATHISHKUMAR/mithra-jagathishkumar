import { CalendarRange, ClipboardCheck, List, Map } from 'lucide-react'
import { NavLink } from 'react-router'

/**
 * One "My work" (and one "Assign work") with views as tabs, instead of separate menu items for the list, the map and
 * the planner. Each view keeps its own address, so links and the back button work as before.
 */
const FIELD = [
  { to: '/work', label: 'List', icon: List, end: true },
  { to: '/work/map', label: 'Map', icon: Map, end: false },
  { to: '/work/plan', label: 'Plan the week', icon: CalendarRange, end: false },
]
const TEAM = [
  { to: '/team/assign', label: 'Assign', icon: ClipboardCheck, end: false },
  { to: '/team/plan', label: 'Plan the week', icon: CalendarRange, end: false },
]

export function WorkTabs({ team = false }: { team?: boolean }) {
  const tabs = team ? TEAM : FIELD
  return (
    <nav aria-label={team ? 'Assign work views' : 'My work views'} className="mb-4 flex gap-1 overflow-x-auto [scrollbar-width:none] border-b border-line">
      {tabs.map((t) => (
        <NavLink
          key={t.to}
          to={t.to}
          end={t.end}
          className={({ isActive }) => `flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium ${isActive ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900'}`}
        >
          <t.icon className="size-4" aria-hidden /> {t.label}
        </NavLink>
      ))}
    </nav>
  )
}
