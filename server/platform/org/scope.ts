/**
 * What the signed-in person covers, from their role's rule (AccessMap.data) and where they sit:
 *   all             no limit;
 *   place           records and people at their place or anywhere under it;
 *   vertical        records of their verticals (records with no vertical are shared by all), everywhere;
 *   place_vertical  both at once.
 * An account that has not set up places yet is not limited by place (and likewise for verticals), so turning the
 * structure on is a step the admin takes, not a surprise. A person the rule needs a place for but who has none
 * covers only their own work until they are placed.
 */
import { currentActor, type Actor } from '../db.ts'
import { myAccess } from '../access.ts'
import * as store from './store.ts'

export type DataLimit = { places: Set<string> | null; verticals: Set<string> | null }

/** Every place under (and including) each of `roots`. */
export function subtree(roots: Iterable<string>): Set<string> {
  const children = new Map<string, string[]>()
  for (const p of store.places.all()) if (p.parent_id) children.set(p.parent_id, [...(children.get(p.parent_id) ?? []), p.id])
  const out = new Set<string>()
  const walk = (id: string) => {
    if (out.has(id)) return
    out.add(id)
    for (const c of children.get(id) ?? []) walk(c)
  }
  for (const r of roots) walk(r)
  return out
}

export const verticalsOf = (json: string | null): string[] => {
  try {
    const v = json ? (JSON.parse(json) as unknown) : []
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

const cache = new WeakMap<Actor, { limit: DataLimit | null }>()

/** null: the whole organisation. */
export function myDataLimit(): DataLimit | null {
  const a = currentActor()
  if (a.role === 'system' || a.role === 'org_admin' || a.role === 'super_admin' || a.role === 'billing' || a.id.startsWith('key:')) return null
  const hit = cache.get(a)
  if (hit) return hit.limit
  const rule = myAccess().data
  let limit: DataLimit | null = null
  if (rule !== 'all') {
    const me = store.people.byId(a.id)
    const byPlace = (rule === 'place' || rule === 'place_vertical') && store.places.count() > 0
    const mine = verticalsOf(me?.verticals ?? null)
    // A field officer in no vertical works for all of them.
    const byVertical = (rule === 'vertical' || rule === 'place_vertical') && store.verticals.all().some((v) => v.active) && !(a.role === 'field_officer' && !mine.length)
    if (byPlace || byVertical)
      limit = {
        places: byPlace ? (me?.place_id ? subtree([me.place_id]) : new Set()) : null,
        verticals: byVertical ? new Set(mine) : null,
      }
  }
  cache.set(a, { limit })
  return limit
}

/**
 * The same limit, reaching up as well: the places above theirs too. For customers only: one filed at the city is
 * served by every hub under it, so those hubs see it (data.ts keeps changing it to the people who cover the city).
 */
export function withPlacesAbove(limit: DataLimit): DataLimit {
  if (!limit.places) return limit
  const parent = new Map(store.places.all().map((p) => [p.id, p.parent_id]))
  const places = new Set(limit.places)
  for (const id of limit.places) for (let up = parent.get(id); up && !places.has(up); up = parent.get(up)) places.add(up)
  return { ...limit, places }
}

/** Whether a record's place and vertical are within `limit`. */
export function recordWithin(limit: DataLimit | null, placeId: string | null | undefined, verticalId: string | null | undefined): boolean {
  if (!limit) return true
  if (limit.places && !(placeId && limit.places.has(placeId))) return false
  if (limit.verticals && verticalId && !limit.verticals.has(verticalId)) return false
  return true
}

/** The same test in SQL, on the rec table's place_id and vertical_id. */
export function recordWithinSql(limit: DataLimit | null): [string, string[]] {
  if (!limit) return ['', []]
  let sql = ''
  const args: string[] = []
  if (limit.places) {
    const ids = [...limit.places]
    sql += ids.length ? ` AND place_id IN (${ids.map(() => '?').join(', ')})` : ' AND 0'
    args.push(...ids)
  }
  if (limit.verticals) {
    const ids = [...limit.verticals]
    sql += ids.length ? ` AND (vertical_id IS NULL OR vertical_id IN (${ids.map(() => '?').join(', ')}))` : ' AND vertical_id IS NULL'
    args.push(...ids)
  }
  return [sql, args]
}

/** Whether a person is within what the signed-in person covers (team lists, claims, attendance, the live map). */
export function personWithin(limit: DataLimit | null, p: { place_id: string | null; verticals: string | null }): boolean {
  if (!limit) return true
  if (limit.places && !(p.place_id && limit.places.has(p.place_id))) return false
  if (limit.verticals) {
    const theirs = verticalsOf(p.verticals)
    if (theirs.length && !theirs.some((v) => limit.verticals!.has(v))) return false
  }
  return true
}

/** The people the signed-in person covers, by user id; null: everyone. */
export function visiblePeople(): Set<string> | null {
  const limit = myDataLimit()
  if (!limit) return null
  return new Set(store.people.all().filter((p) => p.user_id === currentActor().id || personWithin(limit, p)).map((p) => p.user_id))
}
