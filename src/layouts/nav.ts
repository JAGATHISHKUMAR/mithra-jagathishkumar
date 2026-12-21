import { CalendarCheck, LayoutDashboard, Map, Mic, Route, Users, UserPlus, BarChart3, type LucideIcon } from 'lucide-react'

/** `mobile`: shown in the bottom bar; everything else goes in its "More" menu. Every page must be reachable on every screen size. */
export type NavItem = { to: string; label: string; short?: string; icon: LucideIcon; mobile?: boolean }

export const fieldNav: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, mobile: true },
  { to: '/map', label: 'Customer Map', short: 'Map', icon: Map, mobile: true },
  { to: '/planner', label: 'Visit Planner', short: 'Planner', icon: Route, mobile: true },
  { to: '/customers', label: 'Customers', icon: Users },
  { to: '/sourcing', label: 'Sourcing & Onboarding', short: 'Sourcing', icon: UserPlus },
  { to: '/tasks', label: 'Tasks', icon: CalendarCheck, mobile: true },
  { to: '/voice', label: 'Voice Report', short: 'Voice', icon: Mic },
]

export const managerNav: NavItem[] = [{ to: '/manager', label: 'Branch Dashboard', icon: BarChart3 }]
