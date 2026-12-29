/**
 * MITHRA's four ways in, each with its own address and sign-in page (shared by the server, which checks that a
 * person signs in at a portal meant for them, and the app, which shows the portal's own sign-in and home).
 *
 * - console: MITHRA's own staff at Mappls World (operators): customer accounts, plans and usage. Never customer data.
 * - admin:   a customer's own admin (org admin), who sets the organisation up: modules, users, plan.
 * - manager: managers, head office and HR, who run the field team: the team's work, people, claims, approvals.
 *            On the web and in the phone app.
 * - field:   the people in the field: today's work, the work day, claims, visits, the map. Also the Android app.
 * The console and the admin portal are web only; the phone app does not offer them.
 */
export type PortalId = 'console' | 'admin' | 'manager' | 'field'
/** The website is at /, so the app's general sign-in and the field home have their own addresses. */
export const SIGN_IN_PATH = '/signin'
export const TODAY_PATH = '/today'

export type PortalRole = 'super_admin' | 'billing' | 'org_admin' | 'branch_manager' | 'head_office' | 'hr' | 'field_officer'

/** MITHRA's own staff (in the platform account): operators run accounts and plans; finance runs invoices and suspensions. */
export const STAFF_ROLES = ['super_admin', 'billing'] as const
export const isStaff = (role: string | null | undefined) => role === 'super_admin' || role === 'billing'

export type Portal = {
  id: PortalId
  /** The link people are given. */
  path: string
  /** Where a signed-in person starts. */
  home: string
  title: string
  /** Who it is for, completing "For …". */
  audience: string
  roles: readonly PortalRole[]
}

export const PORTALS: Record<PortalId, Portal> = {
  console: { id: 'console', path: '/console', home: '/operator/dashboard', title: 'MITHRA Console', audience: 'MITHRA staff at Mappls World: customer accounts, plans, billing and usage', roles: ['super_admin', 'billing'] },
  admin: { id: 'admin', path: '/admin', home: '/studio', title: 'MITHRA Admin', audience: 'your organisation’s admin: set up modules, people and the account', roles: ['org_admin'] },
  manager: { id: 'manager', path: '/manage', home: '/team', title: 'MITHRA Manager', audience: 'managers, head office and HR: your team’s work, people, claims and approvals', roles: ['org_admin', 'branch_manager', 'head_office', 'hr'] },
  field: { id: 'field', path: '/field', home: TODAY_PATH, title: 'MITHRA Field', audience: 'field teams: today’s work, visits and the map', roles: ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] },
}

export const PORTAL_IDS = Object.keys(PORTALS) as PortalId[]

/** The portal someone with this role is given (their own link). */
export function homePortalOf(role: PortalRole): PortalId {
  return isStaff(role) ? 'console' : role === 'org_admin' ? 'admin' : role === 'field_officer' ? 'field' : 'manager'
}

export const portalAllows = (portal: PortalId, role: string) => (PORTALS[portal].roles as readonly string[]).includes(role)
