import { Download, UserPlus } from 'lucide-react'
import { Link, NavLink, Outlet } from 'react-router'
import { Logo } from '../components/Logo'
import { SyntheticBadge } from '../components/ui/SyntheticBadge'
import { CURRENT_OFFICER_ID } from '../data/demo'
import { getBranch, getOfficer } from '../data/selectors'
import { useInstallPrompt } from '../platform/useInstallPrompt'
import { MobileNav } from './MobileNav'
import { fieldNav, managerNav, type NavItem } from './nav'

function SideLink({ item }: { item: NavItem }) {
  return (
    <NavLink
      to={item.to}
      end={item.to === '/'}
      className={({ isActive }) =>
        `flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors ${isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-canvas'}`
      }
    >
      <item.icon className="size-[18px]" aria-hidden />
      {item.label}
    </NavLink>
  )
}

export function AppLayout() {
  const officer = getOfficer(CURRENT_OFFICER_ID)!
  const branch = getBranch(officer.branchId)!
  const install = useInstallPrompt()
  const initials = officer.name.split(' ').map((p) => p[0]).join('')

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface px-4 py-5 lg:flex">
        <Logo />
        <p className="mt-1 pl-[46px] text-xs font-medium text-brand-700">Intelligence on the Ground.</p>
        <Link to="/sourcing/new" className="mt-6 flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-700">
          <UserPlus className="size-4" aria-hidden /> Add new customer
        </Link>
        <nav className="mt-8 flex flex-col gap-1" aria-label="Field officer">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-300">Field operations</p>
          {fieldNav.map((i) => <SideLink key={i.to} item={i} />)}
        </nav>
        <nav className="mt-6 flex flex-col gap-1" aria-label="Branch manager">
          <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-300">Branch manager</p>
          {managerNav.map((i) => <SideLink key={i.to} item={i} />)}
        </nav>
        <div className="mt-auto rounded-xl border border-line p-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 place-items-center rounded-full bg-ink-900 text-xs font-semibold text-white">{initials}</span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{officer.name}</p>
              <p className="truncate text-xs text-ink-500">{branch.name}</p>
            </div>
          </div>
          <SyntheticBadge className="mt-3" />
        </div>
        {install && (
          <button onClick={install} className="mt-3 flex items-center justify-center gap-2 rounded-xl border border-line px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas">
            <Download className="size-4" aria-hidden /> Install MITHRA app
          </button>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Mobile top bar */}
        {/* pt: keeps the bar below the phone's status bar when the app draws edge to edge (installed app / Android). */}
        <header className="flex items-center justify-between border-b border-line bg-surface px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] lg:hidden">
          <Logo compact />
          <div className="flex items-center gap-2">
            <SyntheticBadge />
            {install && (
              <button onClick={install} aria-label="Install MITHRA app" title="Install MITHRA app" className="grid size-8 place-items-center rounded-full border border-line text-ink-700 hover:bg-canvas">
                <Download className="size-4" aria-hidden />
              </button>
            )}
            <Link to="/sourcing/new" aria-label="Add new customer" title="Add new customer" className="grid size-8 place-items-center rounded-full bg-brand-600 text-white hover:bg-brand-700">
              <UserPlus className="size-4" aria-hidden />
            </Link>
            <span className="grid size-8 place-items-center rounded-full bg-ink-900 text-[11px] font-semibold text-white" title={officer.name}>{initials}</span>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0">
          <Outlet />
        </main>

        <MobileNav />
      </div>
    </div>
  )
}
