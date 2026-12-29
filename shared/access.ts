/**
 * Role-based access: what each role may do with each record type and which team screens it may use.
 * The org admin maps it (Admin → Users → Roles & access); the server enforces it on every read and write.
 *
 * A person has a base role (one of the five sign-in roles: it decides their app, their licence and the workflow
 * steps they take part in) and, optionally, a custom role built on that base. Access comes from the custom role,
 * else from the organisation's settings for the base role, else from the defaults below. Org admins always have
 * full access, so the organisation can never lock itself out.
 */

import { DATA_SCOPES, type DataScope } from './org.ts'

export const BASE_ROLES = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] as const
export type BaseRole = (typeof BASE_ROLES)[number]
/** Roles whose access the admin can change (the org admin's cannot be). */
export const MAPPABLE_ROLES = ['branch_manager', 'head_office', 'hr', 'field_officer'] as const satisfies readonly BaseRole[]
export type MappableRole = (typeof MAPPABLE_ROLES)[number]

/** none: not at all · own: only records assigned to them or that they added · all: every record. */
export const LEVELS = ['none', 'own', 'all'] as const
export type Level = (typeof LEVELS)[number]
export type RecordAccess = { see: Level; add: boolean; edit: Level; remove: Level }

export const SCREENS = [
  { key: 'assign_work', label: 'Assign work', hint: 'Give jobs, tasks and visits to people, one by one or many at once.' },
  { key: 'team_tracking', label: 'Team tracking', hint: 'Other people’s work days, attendance, the live map and the team summary.' },
  { key: 'claims_approve', label: 'Approve claims', hint: 'See the team’s claims and approve or reject them.' },
  { key: 'incentives_team', label: 'Team incentives', hint: 'See everyone’s incentive statements.' },
  { key: 'pay', label: 'Pay', hint: 'Change pay and incentive rules, pay claims, approve and pay incentives.' },
  { key: 'reports', label: 'Reports', hint: 'Run the organisation’s reports (they show only records the person may see).' },
  { key: 'meetings_all', label: 'Every meeting', hint: 'See, change and cancel every meeting, not only their own.' },
] as const
export type ScreenKey = (typeof SCREENS)[number]['key']
export const SCREEN_KEYS = SCREENS.map((s) => s.key) as ScreenKey[]

export type AccessMap = {
  /** Where "all" reaches: the whole organisation, or the person's place and/or verticals (shared/org.ts). */
  data: DataScope
  /** Per record type (api name). A type that is not listed uses `other`. */
  records: Record<string, RecordAccess>
  /** Record types added after the role was set up. */
  other: RecordAccess
  screens: Record<ScreenKey, boolean>
}

export const FULL: RecordAccess = { see: 'all', add: true, edit: 'all', remove: 'all' }
const OWN: RecordAccess = { see: 'own', add: true, edit: 'own', remove: 'own' }
/** Records shared by a whole area (shops, doctors, hubs): a field officer keeps them up to date, but removes only what they added. */
const SHARED: RecordAccess = { see: 'all', add: true, edit: 'all', remove: 'own' }
const READ_ONLY: RecordAccess = { see: 'all', add: false, edit: 'none', remove: 'none' }

/** What a role may do before the admin changes anything: as MITHRA has always worked. */
export function defaultAccess(role: BaseRole, objects: { api_name: string; assignable: boolean; is_team: boolean }[]): AccessMap {
  const field = role === 'field_officer'
  const records: Record<string, RecordAccess> = {}
  for (const o of objects) records[o.api_name] = !field ? FULL : o.is_team ? READ_ONLY : o.assignable ? OWN : SHARED
  const manager = !field
  const payer = role === 'org_admin' || role === 'hr'
  return {
    // Managers on the ground cover their own place; head office and HR the whole organisation. A field officer who
    // belongs to a vertical sees that vertical's shops or doctors in their place; one who belongs to none sees all of them.
    data: role === 'field_officer' ? 'place_vertical' : role === 'branch_manager' ? 'place' : 'all',
    records,
    other: field ? OWN : FULL,
    screens: { assign_work: manager, team_tracking: manager, claims_approve: manager, incentives_team: manager, pay: payer, reports: true, meetings_all: manager },
  }
}

/** The access for one record type. */
export const accessFor = (m: AccessMap, object: string): RecordAccess => m.records[object] ?? m.other

const isLevel = (v: unknown): v is Level => typeof v === 'string' && (LEVELS as readonly string[]).includes(v)

/** Read a stored map over the defaults, keeping only known values; seeing less than you edit is not allowed. */
export function mergeAccess(base: AccessMap, stored: unknown): AccessMap {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<{ data: unknown; records: Record<string, Partial<RecordAccess>>; other: Partial<RecordAccess>; screens: Record<string, unknown> }>
  const one = (b: RecordAccess, x: Partial<RecordAccess> | undefined): RecordAccess => tidy({
    see: isLevel(x?.see) ? x.see : b.see,
    add: typeof x?.add === 'boolean' ? x.add : b.add,
    edit: isLevel(x?.edit) ? x.edit : b.edit,
    remove: isLevel(x?.remove) ? x.remove : b.remove,
  })
  const records: Record<string, RecordAccess> = {}
  for (const [k, v] of Object.entries(base.records)) records[k] = one(v, s.records?.[k])
  const screens = { ...base.screens }
  for (const k of SCREEN_KEYS) if (typeof s.screens?.[k] === 'boolean') screens[k] = s.screens[k] as boolean
  const data = typeof s.data === 'string' && (DATA_SCOPES as readonly string[]).includes(s.data) ? (s.data as DataScope) : base.data
  return { data, records, other: one(base.other, s.other), screens }
}

const RANK: Record<Level, number> = { none: 0, own: 1, all: 2 }
/** Nobody may edit or remove more than they can see, or add what they cannot see. */
export function tidy(a: RecordAccess): RecordAccess {
  const cap = (l: Level): Level => (RANK[l] > RANK[a.see] ? a.see : l)
  return { see: a.see, add: a.see === 'none' ? false : a.add, edit: cap(a.edit), remove: cap(a.remove) }
}

export const LEVEL_LABEL: Record<Level, string> = { none: 'No', own: 'Their own', all: 'All' }

/** A short reading of one record type's access, e.g. "Sees their own · adds · edits their own". */
export function describeAccess(a: RecordAccess): string {
  if (a.see === 'none') return 'No access'
  const see = a.see === 'all' ? 'Sees all' : 'Sees their own'
  const edit = a.edit === 'none' ? 'cannot edit' : a.edit === 'all' ? 'edits all' : 'edits their own'
  const remove = a.remove === 'none' ? null : a.remove === 'all' ? 'removes any' : 'removes their own'
  return [see, a.add ? 'adds' : 'cannot add', edit, remove].filter(Boolean).join(' · ')
}
