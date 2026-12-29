import type { ScreenKey } from '../../shared/access.ts'
import {
  Gauge,
  Network,
  Plug,
  ClipboardList,
  Languages,
  Workflow,
  BarChart3,
  Boxes,
  CalendarCheck,
  GitPullRequestArrow,
  Layers3,
  LayoutDashboard,
  LayoutGrid,
  ListChecks,
  Map,
  MapPinned,
  Mic,
  PackageOpen,
  Route,
  ScrollText,
  Smartphone,
  Sparkles,
  Stamp,
  Sun,
  Users,
  UserPlus,
  UsersRound,
  Wand2,
  ShieldCheck,
  LockKeyhole,
  type LucideIcon,
  Zap,
  Bot,
  ReceiptIndianRupee,
  Wallet,
  RadioTower,
  CalendarDays,
  Settings2,
  Rocket,
  CalendarClock, ClipboardCheck, Trophy, BookOpen, Store } from 'lucide-react'
import type { AuthState } from '../services/auth/authContext'

/**
 * `mobile`: in the bottom bar; everything else goes in its "More" menu. Every page is reachable on every screen size.
 * `section`: a heading the item is grouped under in the sidebar. `module`: shown only where that module is installed.
 */
export type NavItem = { to: string; label: string; short?: string; icon: LucideIcon; mobile?: boolean; end?: boolean; allow?: 'platform'; module?: 'bfsi'; section?: string; /** Shown only to roles with this screen (Roles & access). */ screen?: ScreenKey }

/**
 * MITHRA has three workspaces, so the field app, the team view and Admin never share one menu:
 * - field: a person's work today, across every module, plus each module's own field screens
 * - manage ("Team"): the team's work, approvals and every record (branch managers and org admins)
 * - studio ("Admin"): configuration, users and the plan (org admins)
 * Signed in, everything runs on the organisation's own records. The built-in microfinance demo (no sign-in) keeps
 * its own screens.
 */
export type WorkspaceId = 'field' | 'manage' | 'studio'

export type Workspace = { id: WorkspaceId; label: string; icon: LucideIcon; home: string; items: NavItem[]; showApps: boolean }

const MICROFINANCE = 'Microfinance'
const MY_PAY = 'My pay'
const MORE = 'More'
const MONEY = 'Money'
/** Menu groups shown folded until opened (or until one of their pages is open): advanced settings most people never need. */
export const FOLDED_SECTIONS = ['Advanced settings']
const PEOPLE = 'People'

/** BFSI Field Collection's own field screens. */
const BFSI_FIELD: NavItem[] = [
  { to: '/collections', label: 'Collection briefing', short: 'Briefing', icon: LayoutDashboard, module: 'bfsi', section: MICROFINANCE },
  { to: '/map', label: 'Customer Map', icon: MapPinned, module: 'bfsi', section: MICROFINANCE },
  { to: '/planner', label: 'Visit Planner', icon: Route, module: 'bfsi', section: MICROFINANCE },
  { to: '/sourcing', label: 'Sourcing & Onboarding', short: 'Sourcing', icon: UserPlus, module: 'bfsi', section: MICROFINANCE },
  { to: '/voice', label: 'Voice Report', short: 'Voice', icon: Mic, module: 'bfsi', section: MICROFINANCE },
]

const FIELD_SIGNED_IN: NavItem[] = [
  { to: '/today', label: 'Today', icon: Sun, mobile: true, end: true },
  // List, map and week plan are tabs of one page (src/modules/work/WorkTabs.tsx).
  { to: '/work', label: 'My work', short: 'Work', icon: ListChecks, mobile: true },
  // Customers (borrowers, outlets, sites… in the account's own words): the ones this person looks after.
  { to: '/clients', label: 'My customers', short: 'Customers', icon: Store, allow: 'platform' },
  { to: '/meetings', label: 'Meetings', icon: CalendarClock, allow: 'platform' },
  { to: '/approvals', label: 'Approvals', icon: Stamp, mobile: true, allow: 'platform' },
  { to: '/my-month', label: 'My month', short: 'Month', icon: Wallet, mobile: true, allow: 'platform', section: MY_PAY },
  { to: '/claims', label: 'Claims', icon: ReceiptIndianRupee, allow: 'platform', section: MY_PAY },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy, allow: 'platform', section: MY_PAY },
  { to: '/library', label: 'Library', icon: BookOpen, allow: 'platform', section: MORE },
  { to: '/reports', label: 'Reports', icon: BarChart3, allow: 'platform', screen: 'reports', section: MORE },
  ...BFSI_FIELD,
]

const FIELD_DEMO: NavItem[] = [
  { to: '/today', label: 'Dashboard', icon: LayoutDashboard, mobile: true, end: true },
  { to: '/map', label: 'Customer Map', short: 'Map', icon: Map, mobile: true },
  { to: '/planner', label: 'Visit Planner', short: 'Planner', icon: Route, mobile: true },
  { to: '/tasks', label: 'Tasks', icon: CalendarCheck, mobile: true },
  { to: '/customers', label: 'Customers', icon: Users },
  { to: '/sourcing', label: 'Sourcing & Onboarding', short: 'Sourcing', icon: UserPlus },
  { to: '/voice', label: 'Voice Report', short: 'Voice', icon: Mic },
]

const TEAM_SIGNED_IN: NavItem[] = [
  { to: '/team', label: 'Team', icon: UsersRound, mobile: true, end: true },
  // Assigning and planning the week are tabs of one page.
  { to: '/team/assign', label: 'Assign work', short: 'Assign', icon: ClipboardCheck, allow: 'platform', screen: 'assign_work' },
  { to: '/approvals', label: 'Approvals', icon: Stamp, mobile: true, allow: 'platform' },
  { to: '/clients', label: 'Customers', icon: Store, allow: 'platform' },
  { to: '/meetings', label: 'Meetings', icon: CalendarClock, allow: 'platform' },
  { to: '/team/live', label: 'Live map', short: 'Live', icon: RadioTower, mobile: true, allow: 'platform', section: PEOPLE, screen: 'team_tracking' },
  { to: '/team/attendance', label: 'Attendance', icon: CalendarDays, allow: 'platform', section: PEOPLE, screen: 'team_tracking' },
  { to: '/leaderboard', label: 'Leaderboard', icon: Trophy, allow: 'platform', section: PEOPLE },
  { to: '/team/claims', label: 'Claims to approve', short: 'Claims', icon: ReceiptIndianRupee, allow: 'platform', section: MONEY, screen: 'claims_approve' },
  { to: '/team/incentives', label: 'Incentives', icon: Wallet, allow: 'platform', section: MONEY, screen: 'incentives_team' },
  { to: '/team/pay', label: 'Pay rules', icon: Settings2, allow: 'platform', section: MONEY },
  { to: '/o', label: 'All records', short: 'Records', icon: Boxes, mobile: true, end: true, allow: 'platform', section: MORE },
  { to: '/reports', label: 'Reports', icon: BarChart3, allow: 'platform', screen: 'reports', section: MORE },
  { to: '/library', label: 'Library', icon: BookOpen, allow: 'platform', section: MORE },
  { to: '/manager', label: 'Branch Dashboard', short: 'Branch', icon: BarChart3, module: 'bfsi', section: MICROFINANCE },
]

const TEAM_DEMO: NavItem[] = [{ to: '/manager', label: 'Branch Dashboard', short: 'Branch', icon: BarChart3, mobile: true }]

// Grouped by the job an admin is doing, in the words they use (no "objects" or "changesets").
const SET_UP = 'Set up'
const ACCOUNT = 'Account'
// The everyday jobs stay in view; settings most organisations set once (or never) are folded under Advanced settings.
const ADVANCED = 'Advanced settings'
const ADMIN: NavItem[] = [
  { to: '/studio', label: 'Overview', icon: Sparkles, mobile: true, end: true },
  { to: '/studio/setup', label: 'Setup', icon: Rocket, mobile: true },
  { to: '/studio/builder', label: 'AI Builder', icon: Bot },
  { to: '/studio/templates', label: 'Industry', icon: PackageOpen, mobile: true, section: SET_UP },
  { to: '/studio/forms', label: 'Forms', icon: ClipboardList, mobile: true, section: SET_UP },
  { to: '/studio/logic', label: 'Workflows & rules', short: 'Rules', icon: Workflow, mobile: true, section: SET_UP },
  { to: '/studio/maps', label: 'Maps & areas', short: 'Maps', icon: MapPinned, section: SET_UP },
  { to: '/studio/organisation', label: 'Organisation', icon: Network, mobile: true, section: PEOPLE },
  { to: '/studio/users', label: 'Users', icon: UsersRound, section: PEOPLE },
  { to: '/studio/pay', label: 'Pay rules', icon: Wallet, section: PEOPLE },
  { to: '/studio/plan', label: 'Plan & usage', icon: Gauge, section: ACCOUNT },
  { to: '/studio/connections', label: 'Integrations', icon: Plug, section: ADVANCED },
  { to: '/studio/access', label: 'Roles & access', icon: ShieldCheck, section: ADVANCED },
  { to: '/studio/security', label: 'Security', icon: LockKeyhole, section: ADVANCED },
  { to: '/studio/objects', label: 'Record types', icon: Layers3, section: ADVANCED },
  { to: '/studio/terms', label: 'Names & terms', icon: Languages, section: ADVANCED },
  { to: '/studio/apps', label: 'Apps', icon: LayoutGrid, section: ADVANCED },
  { to: '/studio/automations', label: 'Automation activity', short: 'Activity', icon: Zap, section: ADVANCED },
  { to: '/studio/changesets', label: 'Publish history', icon: GitPullRequestArrow, section: ADVANCED },
  { to: '/studio/audit', label: 'Audit log', icon: ScrollText, section: ADVANCED },
]

type Who = Pick<AuthState, 'canManage' | 'canConfigure' | 'canUsePlatform' | 'role' | 'mode'> & { user?: AuthState['user'] }

/**
 * Whether this person has a field day of their own: field officers, and anyone else linked to a field-team member
 * (a branch manager who also visits customers). Others have one home (Team, and Admin for org admins), not a
 * second, empty field app to switch to.
 */
export const doesFieldWork = (auth: Who) => auth.mode === 'demo' || auth.role === 'field_officer' || !auth.canManage || !!(auth.user?.person && !auth.user.person.deleted)
type Modules = { bfsi: boolean }

/** The workspaces this person may open, with the pages their organisation's modules provide. Field officers have only the field app. */
export function workspacesFor(auth: Who, modules: Modules, screens: Record<ScreenKey, boolean> | null = null): Workspace[] {
  const demo = auth.mode === 'demo'
  const keep = (items: NavItem[]) => items.filter((i) => (i.allow !== 'platform' || auth.canUsePlatform) && (!i.module || modules[i.module]) && (!i.screen || !screens || screens[i.screen]))
  const all: Workspace[] = [
    { id: 'field', label: 'Field', icon: Smartphone, home: '/today', showApps: true, items: keep(demo ? FIELD_DEMO : FIELD_SIGNED_IN) },
    { id: 'manage', label: 'Team', icon: UsersRound, home: demo ? '/manager' : '/team', showApps: true, items: keep(demo ? TEAM_DEMO : TEAM_SIGNED_IN) },
    { id: 'studio', label: 'Admin', icon: Wand2, home: '/studio', showApps: false, items: keep(ADMIN) },
  ]
  return all.filter((w) => (w.id === 'studio' ? auth.canConfigure : w.id === 'manage' ? auth.canManage : doesFieldWork(auth)))
}

/** A workspace's pages (already filtered for the person by workspacesFor). */
export const itemsOf = (w: Workspace): NavItem[] => w.items

const under = (pathname: string, p: string) => pathname === p || pathname.startsWith(`${p}/`)
const FIELD_ONLY = ['/work', '/collections', '/map', '/planner', '/customers', '/sourcing', '/tasks', '/voice', '/claims', '/my-month', '/days']

/** The workspace a page belongs to, or null for pages shared between workspaces (apps, records, approvals). */
export function workspaceOfPath(pathname: string): WorkspaceId | null {
  if (under(pathname, '/studio')) return 'studio'
  if (under(pathname, '/manager') || under(pathname, '/team')) return 'manage'
  if (pathname === '/today' || FIELD_ONLY.some((p) => under(pathname, p))) return 'field'
  return null
}

export type Access = 'manage' | 'configure' | 'platform'

/** Page access by role: manage = org admins, branch managers (and the demo); configure = org admins; platform = any signed-in user. */
export function allowed(item: { allow?: Access }, auth: Pick<AuthState, 'canManage' | 'canConfigure' | 'canUsePlatform'>): boolean {
  if (item.allow === 'manage') return auth.canManage
  if (item.allow === 'configure') return auth.canConfigure
  if (item.allow === 'platform') return auth.canUsePlatform
  return true
}

/** Where someone starts when they have not picked a workspace: field officers in the field app, others in the team view. */
export const defaultWorkspace = (auth: Pick<AuthState, 'canManage' | 'role'>): WorkspaceId => (auth.role === 'field_officer' || !auth.canManage ? 'field' : 'manage')
