import { Bell, ChevronRight, Download, UserPlus } from 'lucide-react'
import { useInboxCount } from '../modules/inbox/useInboxCount'
import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { AccountPanel } from '../components/AccountPanel'
import { FieldDataBanner } from '../components/FieldDataBanner'
import { Logo } from '../components/Logo'
import { SyntheticBadge } from '../components/ui/SyntheticBadge'
import { useFieldData } from '../data/fieldDataContext'
import { useInstallPrompt } from '../platform/useInstallPrompt'
import { CachedBanner } from '../modules/records/PlatformNotice'
import { EvidenceSync } from '../modules/records/EvidenceSync'
import { SandboxBanner } from '../modules/studio/Sandbox'
import { ObjectIcon } from '../modules/records/ObjectIcon'
import { TODAY_PATH } from '../services/auth/portal'
import { useAuth } from '../services/auth/authContext'
import { useMetadata } from '../services/platform/metadataContext'
import { useModules } from '../services/platform/useModules'
import { MobileNav } from './MobileNav'
import { FOLDED_SECTIONS, itemsOf, type NavItem } from './nav'
import { useWorkspace } from './useWorkspace'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'

const linkCls = (active: boolean) => `flex items-center gap-3 rounded-xl px-3 py-1.5 text-sm font-medium transition-colors ${active ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-canvas'}`

function SideLink({ item }: { item: NavItem }) {
  return (
    <NavLink to={item.to} end={item.end} className={({ isActive }) => linkCls(isActive)}>
      <item.icon className="size-[18px]" aria-hidden />
      {item.label}
    </NavLink>
  )
}

const PLATFORM_AREAS = ['/o', '/apps', '/studio', '/work', '/team', '/inbox', '/reports']

/** The inbox bell with its unread count (urgent messages turn the count red). */
function InboxLink({ count, wide = false, className = '' }: { count: { unread: number; urgent: number }; wide?: boolean; className?: string }) {
  const label = count.unread ? `Inbox, ${count.unread} unread${count.urgent ? `, ${count.urgent} urgent` : ''}` : 'Inbox, nothing unread'
  const badge = count.unread > 0 && (
    <span className={`grid h-5 min-w-5 place-items-center rounded-full px-1 text-[11px] font-semibold text-white ${count.urgent ? 'bg-status-overdue' : 'bg-brand-600'}`} aria-hidden>{count.unread > 99 ? '99+' : count.unread}</span>
  )
  if (wide)
    return (
      <Link to="/inbox" aria-label={label} className={`flex items-center gap-3 rounded-xl border border-line px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas ${className}`}>
        <Bell className="size-[18px]" aria-hidden /> <span className="flex-1">Inbox</span> {badge}
      </Link>
    )
  return (
    <Link to="/inbox" aria-label={label} title={label} className={`relative grid size-8 place-items-center rounded-full border border-line text-ink-700 hover:bg-canvas ${className}`}>
      <Bell className="size-4" aria-hidden />
      {badge && <span className="absolute -right-1.5 -top-1.5">{badge}</span>}
    </Link>
  )
}
const LANDED_KEY = 'mithra.landed.v1'

export function AppLayout() {
  const { version } = useFieldData()
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const inPlatform = PLATFORM_AREAS.some((a) => pathname === a || pathname.startsWith(`${a}/`))
  const auth = useAuth()
  const install = useInstallPrompt()
  const { snap } = useMetadata()
  const { current, available } = useWorkspace()
  const apps = current.showApps && auth.canUsePlatform ? (snap?.apps ?? []) : []
  const items = itemsOf(current)
  const { bfsi } = useModules()
  const sections = [...new Set(items.map((i) => i.section ?? ''))]
  const personName = auth.user?.name ?? 'Demo'
  const initials = personName.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]?.toUpperCase()).join('')
  const inField = current.id === 'field'
  const inbox = useInboxCount(auth.canUsePlatform && auth.mode !== 'demo')

  // Managers and admins start in the team view, not in one person's day; field officers start on Today.
  useEffect(() => {
    let landed = false
    try {
      landed = sessionStorage.getItem(LANDED_KEY) === '1'
      sessionStorage.setItem(LANDED_KEY, '1')
    } catch {
      // ignore
    }
    if (!landed && pathname === TODAY_PATH && auth.canManage) navigate(auth.mode === 'demo' ? '/manager' : '/team', { replace: true })
    // Only the first page of a session decides; later visits to Today are deliberate.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // People without a field day of their own have no Today page: the start page is their team (or Admin).
  const hasField = available.some((w) => w.id === 'field')
  useEffect(() => {
    if (!hasField && pathname === TODAY_PATH) navigate(available[0]?.home ?? '/team', { replace: true })
  }, [hasField, pathname, available, navigate])

  return (
    <div className="flex h-full">
      {/* Desktop sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-line bg-surface pt-5 lg:flex">
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
        <Logo />
        <WorkspaceSwitcher available={available} current={current} className="mt-4" />
        {inbox && <InboxLink count={inbox} className="mt-3" wide />}
        {inField && bfsi && (
          <Link to="/sourcing/new" className="mt-5 flex items-center justify-center gap-2 rounded-xl bg-brand-600 px-3 py-2.5 text-sm font-semibold text-white hover:bg-brand-hover">
            <UserPlus className="size-4" aria-hidden /> Add new customer
          </Link>
        )}
        {sections.map((section) => {
          const list = items.filter((i) => (i.section ?? '') === section)
          if (FOLDED_SECTIONS.includes(section)) {
            // Folded until opened, or while one of its pages is open.
            const here = list.some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`))
            return (
              <details key={section} className="group mt-4" open={here || undefined}>
                <summary className="flex cursor-pointer list-none items-center gap-1 rounded-lg px-3 py-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500 hover:bg-canvas [&::-webkit-details-marker]:hidden">
                  <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden /> {section}
                </summary>
                <nav className="mt-1 flex flex-col gap-0.5" aria-label={section}>
                  {list.map((i) => <SideLink key={i.to} item={i} />)}
                </nav>
              </details>
            )
          }
          return (
            <nav key={section || 'main'} className={`${section ? 'mt-4' : 'mt-5'} flex flex-col gap-0.5`} aria-label={section || current.label}>
              {section && <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{section}</p>}
              {list.map((i) => <SideLink key={i.to} item={i} />)}
            </nav>
          )
        })}
        {apps.length > 0 && (
          <nav className="mt-6 flex flex-col gap-1" aria-label="Apps">
            <p className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-500">Apps</p>
            {apps.map((a) => (
              <NavLink key={a.api_name} to={`/apps/${a.api_name}`} className={({ isActive }) => `${linkCls(isActive)} !py-1.5`}>
                <ObjectIcon icon={a.icon ?? 'box'} color={a.color} size="sm" />
                <span className="truncate">{a.label}</span>
              </NavLink>
            ))}
          </nav>
        )}
        </div>
        {/* Always in view: who is signed in, and the way out. */}
        <div className="border-t border-line px-4 py-3">
          <AccountPanel showOfficer={inField && bfsi} />
        </div>
        {install && (
          <button onClick={install} className="mx-4 mb-3 flex items-center justify-center gap-2 rounded-xl border border-line px-3 py-2 text-sm font-medium text-ink-700 hover:bg-canvas">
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
            {available.length > 1 && <span className="hidden rounded-full bg-brand-50 min-[420px]:inline px-2 py-0.5 text-[11px] font-semibold text-brand-700">{current.label}</span>}
            <SyntheticBadge short />
            {inbox && <InboxLink count={inbox} />}
            {install && (
              <button onClick={install} aria-label="Install MITHRA app" title="Install MITHRA app" className="grid size-8 place-items-center rounded-full border border-line text-ink-700 hover:bg-canvas">
                <Download className="size-4" aria-hidden />
              </button>
            )}
            {inField && bfsi && (
              <Link to="/sourcing/new" aria-label="Add new customer" title="Add new customer" className="grid size-8 place-items-center rounded-full bg-brand-600 text-white hover:bg-brand-hover">
                <UserPlus className="size-4" aria-hidden />
              </Link>
            )}
            <span className="grid size-8 place-items-center rounded-full bg-ink-950 text-[11px] font-semibold text-white" title={personName} aria-hidden>{initials}</span>
          </div>
        </header>

        <SandboxBanner />
        <main className="app-main relative min-h-0 flex-1 overflow-y-auto pb-[calc(4rem+env(safe-area-inset-bottom))] lg:pb-0">
          {inPlatform ? <CachedBanner /> : <FieldDataBanner />}
          {auth.mode === 'signed-in' && <EvidenceSync />}
          {/* New field data (loaded, or re-read after Studio changes): the page starts again from it. */}
          <Outlet key={inPlatform ? 'platform' : version} />
        </main>

        <MobileNav current={current} available={available} />
      </div>
    </div>
  )
}
