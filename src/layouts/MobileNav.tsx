import { LayoutGrid, MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { AccountPanel } from '../components/AccountPanel'
import { useAuth } from '../services/auth/authContext'
import { useMetadata } from '../services/platform/metadataContext'
import { useModules } from '../services/platform/useModules'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { itemsOf, type NavItem, type Workspace } from './nav'

const tab = (active: boolean) => `flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${active ? 'text-brand-700' : 'text-ink-500'}`

/** Bottom tab bar for narrow screens: the workspace's main pages, plus "More" with the rest, its apps and the workspace switch. */
export function MobileNav({ current, available }: { current: Workspace; available: Workspace[] }) {
  const { snap } = useMetadata()
  const auth = useAuth()
  const items = itemsOf(current)
  const { bfsi } = useModules()
  const primary = items.filter((i) => i.mobile).slice(0, 4)
  const appNav: NavItem[] = current.showApps && auth.canUsePlatform ? (snap?.apps ?? []).map((a) => ({ to: `/apps/${a.api_name}`, label: a.label, icon: LayoutGrid })) : []
  const more = [...items.filter((i) => !primary.includes(i)), ...appNav]
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const menuId = useId()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const moreActive = more.some((i) => pathname === i.to || pathname.startsWith(`${i.to}/`))

  // Close on Escape (returning focus to the button) and on a click outside.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        buttonRef.current?.focus()
      }
    }
    const onDown = (e: PointerEvent) => {
      if (!menuRef.current?.contains(e.target as Node) && !buttonRef.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown)
    menuRef.current?.querySelector('a')?.focus()
    return () => {
      document.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown)
    }
  }, [open])

  // A new page closes the menu (also when the workspace switch is used).
  const [lastPath, setLastPath] = useState(pathname)
  if (lastPath !== pathname) {
    setLastPath(pathname)
    setOpen(false)
  }

  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Primary">
      {open && (
        <div ref={menuRef} id={menuId} className="absolute bottom-full right-2 mb-2 max-h-[75dvh] w-72 overflow-y-auto rounded-2xl border border-line bg-surface p-1.5 shadow-card">
          <WorkspaceSwitcher available={available} current={current} className="mb-1.5" />
          {more.map((i, n) => (
            <div key={i.to}>
            {i.section && i.section !== more[n - 1]?.section && <p className="px-3 pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-wider text-ink-500">{i.section}</p>}
            <NavLink
              to={i.to}
              end={i.end}
              onClick={() => setOpen(false)}
              className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-canvas'}`}
            >
              <i.icon className="size-[18px]" aria-hidden />
              {i.label}
            </NavLink>
            </div>
          ))}
          <div className="mt-1.5 border-t border-line p-2">
            <AccountPanel compact showOfficer={current.id === 'field' && bfsi} />
          </div>
        </div>
      )}
      <div className="grid" style={{ gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))` }}>
        {primary.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => tab(isActive)}>
            <i.icon className="size-5" aria-hidden />
            {i.short ?? i.label}
          </NavLink>
        ))}
        <button ref={buttonRef} onClick={() => setOpen((v) => !v)} aria-expanded={open} aria-controls={menuId} className={tab(moreActive || open)}>
          <MoreHorizontal className="size-5" aria-hidden />
          More
        </button>
      </div>
    </nav>
  )
}
