/** Shared by the people screens: who may pay, the pay policy, names for words, and the team list. */
import { visiblePeople } from '../org/scope.ts'
import { DEFAULT_POLICY, PayPolicy, type Names } from '../../../shared/people.ts'
import { fieldsOf } from '../../../shared/metadata.ts'
import { PlatformError, latestSnapshot } from '../registry.ts'
import { workObjects } from '../work.ts'
import { can, needScreen } from '../access.ts'
import * as store from './store.ts'

// Team screens follow the role's access (Admin → Users → Roles & access).
export const isPayer = () => can('pay')
export const forbidden = (message: string) => new PlatformError(403, 'FORBIDDEN', message, { remediation: 'Ask your manager or HR.' })
export const notFound = (what: string) => new PlatformError(404, 'NOT_FOUND', `${what} does not exist.`)
export const needPayer = () => needScreen('pay')

// ---------- Policy ----------

export function payPolicy(): PayPolicy {
  const row = store.policy.get()
  if (!row) return DEFAULT_POLICY
  const r = PayPolicy.safeParse({ ...DEFAULT_POLICY, ...(JSON.parse(row.policy) as object) })
  return r.success ? r.data : DEFAULT_POLICY
}

/** Object and field names, for words like "₹50 for each finished Collection task". */
export function names(): Names & { work: { object: string; label: string; numbers: { api_name: string; label: string }[]; choices: { api_name: string; label: string; values: { value: string; label: string }[] }[] }[]; grades: { id: string; name: string }[] } {
  const { snap } = latestSnapshot()
  const work = workObjects(snap).map(({ object }) => ({
    object,
    label: snap.objects[object].label,
    numbers: fieldsOf(snap, object).filter((f) => f.datatype === 'number' || f.datatype === 'currency').map((f) => ({ api_name: f.api_name, label: f.label })),
    // Fields a rule can be narrowed by: "only where Meeting type is Group meeting".
    choices: fieldsOf(snap, object)
      .filter((f) => f.datatype === 'picklist' || f.datatype === 'multi_picklist' || f.datatype === 'checkbox')
      .map((f) => ({ api_name: f.api_name, label: f.label, values: f.datatype === 'checkbox' ? [{ value: 'true', label: 'Ticked' }] : (f.picklist_values ?? []).map((v) => ({ value: v.value, label: v.label ?? v.value })) })),
  }))
  const objects: Record<string, string> = {}
  const plurals: Record<string, string> = {}
  const fields: Record<string, string> = {}
  for (const w of work) {
    objects[w.object] = w.label
    plurals[w.object] = snap.objects[w.object].plural_label
    for (const f of [...w.numbers, ...w.choices]) fields[`${w.object}.${f.api_name}`] = f.label
  }
  return { objects, plurals, fields, work, grades: payPolicy().grades.map((g) => ({ id: g.id, name: g.name })) }
}

// ---------- The team: live positions and attendance ----------

export type { UserRow } from './store.ts'
export const userById = store.users.byId
/** The team the signed-in person covers: everyone, or the people in their zone, branch or vertical (org/scope.ts). */
export const teamUsers = () => {
  const all = store.users.team()
  const covered = visiblePeople()
  return covered ? all.filter((u) => covered.has(u.user_id)) : all
}
/** Whether the signed-in person covers this person (themselves included). */
export const covers = (userId: string) => {
  const covered = visiblePeople()
  return !covered || covered.has(userId)
}

export const peopleNames = () => new Map(store.users.names().map((u) => [u.user_id, u.display_name]))
