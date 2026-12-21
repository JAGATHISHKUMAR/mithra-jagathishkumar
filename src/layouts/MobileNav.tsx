import { MoreHorizontal } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useLocation } from 'react-router'
import { fieldNav, managerNav } from './nav'

const tab = (active: boolean) => `flex h-16 flex-col items-center justify-center gap-0.5 text-[11px] font-medium ${active ? 'text-brand-700' : 'text-ink-500'}`

/** Bottom tab bar for narrow screens: main tabs plus a "More" menu holding every other page. */
export function MobileNav() {
  const primary = fieldNav.filter((i) => i.mobile)
  const more = [...fieldNav.filter((i) => !i.mobile), ...managerNav]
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

  return (
    <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden" aria-label="Primary">
      {open && (
        <div ref={menuRef} id={menuId} className="absolute bottom-full right-2 mb-2 w-60 rounded-2xl border border-line bg-surface p-1.5 shadow-card">
          {more.map((i) => (
            <NavLink
              key={i.to}
              to={i.to}
              onClick={() => setOpen(false)}
              className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium ${isActive ? 'bg-brand-50 text-brand-700' : 'text-ink-700 hover:bg-canvas'}`}
            >
              <i.icon className="size-[18px]" aria-hidden />
              {i.label}
            </NavLink>
          ))}
        </div>
      )}
      <div className="grid grid-cols-5">
        {primary.map((i) => (
          <NavLink key={i.to} to={i.to} end={i.to === '/'} className={({ isActive }) => tab(isActive)}>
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
