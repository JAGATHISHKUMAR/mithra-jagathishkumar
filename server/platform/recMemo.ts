/**
 * Remembering what was worked out from many records, until the record types it read change.
 *
 * Some answers need every record of a type (how many overdue jobs each customer has, the points of a heatmap) and are asked
 * again and again while the records stay as they are. The database keeps a counter per record type that moves on any
 * insert, update or delete (rec_version, in schema.ts), so an answer is reused exactly while the counters of the types it
 * read are the ones it was made with, and worked out again after any change to them, from whatever route.
 *
 * What goes in the key is the caller's job: whoever the answer is for (their scope), and anything else it depends on.
 * Only compact answers belong here: the total held is bounded, and one too big for it is simply not kept.
 */
import { inTransaction, platformDb, tenantId } from './db.ts'

type Entry = { sig: string; value: unknown; weight: number }
const store = new Map<string, Entry>()
let held = 0
const MAX_ENTRIES = 300
/** In "items" (customers, points…): a few hundred thousand is a few tens of megabytes. */
const MAX_WEIGHT = 400_000

const versionOf = (object: string): number => (platformDb().prepare('SELECT v FROM rec_version WHERE tenant_id = ? AND object = ?').get(tenantId(), object) as { v: number } | undefined)?.v ?? 0

function drop(key: string) {
  const e = store.get(key)
  if (!e) return
  held -= e.weight
  store.delete(key)
}

/**
 * `compute()` unless the same `key` was answered while `objects` were as they are now. `extra` is whatever else the answer
 * depends on (today's date, the published configuration). `weight` says how big an answer is, in items. Inside a
 * transaction nothing is remembered: it might roll back.
 */
export function memoForTypes<T>(objects: string[], key: string, extra: string, compute: () => T, weight: (v: T) => number = () => 1): T {
  if (inTransaction()) return compute()
  const sig = `${objects.map(versionOf).join('.')}|${extra}`
  const k = `${tenantId()}|${key}`
  const hit = store.get(k)
  if (hit && hit.sig === sig) {
    store.delete(k)
    store.set(k, hit)
    return hit.value as T
  }
  const value = compute()
  const w = Math.max(1, weight(value))
  drop(k)
  if (w > MAX_WEIGHT / 2) return value
  store.set(k, { sig, value, weight: w })
  held += w
  while (store.size > MAX_ENTRIES || held > MAX_WEIGHT) drop(store.keys().next().value as string)
  return value
}

/** For tests: forget everything. */
export function forgetAll() {
  store.clear()
  held = 0
}
