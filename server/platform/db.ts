/**
 * Platform storage: SQLite (Node's built-in node:sqlite), one file on the server.
 * The schema follows the Product Bible's registry DDL (Ch.7 §7.6.1) adapted to SQLite:
 * components, immutable versions, dependency edges, changesets, snapshots and an append-only audit log,
 * plus record storage (Ch.8 §8.9): one JSON document per record, with real indexes on "hot" fields.
 */
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { randomBytes } from 'node:crypto'
import { AsyncLocalStorage } from 'node:async_hooks'
import { migrate } from './migrations.ts'
import { SCHEMA } from './schema.ts'


let db: DatabaseSync | null = null

/** The platform database. Path: PLATFORM_DB, default server/data/mithra.db (git-ignored). */
export function platformDb(): DatabaseSync {
  if (db) return db
  const path = resolve(process.env.PLATFORM_DB ?? 'server/data/mithra.db')
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true })
  db = new DatabaseSync(process.env.PLATFORM_DB === ':memory:' ? ':memory:' : path)
  // SQLite keeps only 2 MB of the file in memory by default, so every look through a big record type read it from the disk again:
  // 780 ms for 30,000 records, 150 ms with 32 MB (more gains little).
  db.exec('PRAGMA cache_size = -32768')
  db.exec(SCHEMA)
  // Changes to databases that already hold data: numbered, run once each (server/platform/migrations.ts).
  migrate(db)
  return db
}

let txDepth = 0
type TxHooks = { begin?: () => void; commit?: () => void; rollback?: () => void }
let txHooks: TxHooks = {}
/** Told when the outermost transaction begins, commits or rolls back (the automation engine queues events by it). */
export const setTxHooks = (h: TxHooks) => { txHooks = h }
export const inTransaction = () => txDepth > 0

/** Run `fn` in one transaction; any throw rolls everything back. Nested calls use savepoints. */
export function tx<T>(fn: () => T): T {
  const d = platformDb()
  if (txDepth > 0) {
    const sp = `sp${txDepth}`
    d.exec(`SAVEPOINT ${sp}`)
    txDepth++
    try {
      const out = fn()
      d.exec(`RELEASE ${sp}`)
      return out
    } catch (e) {
      d.exec(`ROLLBACK TO ${sp}`)
      d.exec(`RELEASE ${sp}`)
      throw e
    } finally {
      txDepth--
    }
  }
  d.exec('BEGIN IMMEDIATE')
  txDepth = 1
  txHooks.begin?.()
  let out: T
  try {
    out = fn()
    d.exec('COMMIT')
  } catch (e) {
    d.exec('ROLLBACK')
    txDepth = 0
    txHooks.rollback?.()
    throw e
  }
  txDepth = 0
  txHooks.commit?.()
  return out
}

export const nowIso = () => new Date().toISOString()

// ---------- IDs ----------

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'
let lastTime = 0
let lastRandom: number[] = []

/** Monotonic ULID: time-sortable, collision-free within a process (Bible §8.3). */
export function ulid(): string {
  let time = Date.now()
  if (time <= lastTime) {
    time = lastTime
    // Same millisecond: increment the random part so IDs stay strictly increasing.
    let i = lastRandom.length - 1
    while (i >= 0 && lastRandom[i] === 31) lastRandom[i--] = 0
    if (i >= 0) lastRandom[i]++
  } else {
    lastTime = time
    const bytes = randomBytes(16)
    lastRandom = Array.from({ length: 16 }, (_, k) => bytes[k] % 32)
  }
  let t = ''
  for (let i = 0, n = time; i < 10; i++, n = Math.floor(n / 32)) t = CROCKFORD[n % 32] + t
  return t + lastRandom.map((d) => CROCKFORD[d]).join('')
}

export const newId = (prefix: string) => `${prefix}_${ulid().toLowerCase()}`

// ---------- Tenancy and actors ----------

/**
 * Every row belongs to a customer organisation (tenant). The signed-in user of each request is held in
 * AsyncLocalStorage (see auth.ts), so every query reads the right tenant, and every write stamps the real
 * person, without threading parameters through every call.
 */
export const DEFAULT_TENANT = 'tnt_demo'
/** The vendor's own account: Super Admin operators belong to it. It holds no customer data. */
export const PLATFORM_TENANT = 'tnt_platform'

export type Role = 'org_admin' | 'branch_manager' | 'head_office' | 'hr' | 'field_officer' | 'super_admin' | 'billing'
export type Actor = {
  id: string
  name: string
  role: Role | 'system'
  tenant_id: string
  /** For field officers: the object and record that stand for them (mw__officer / OFF-…). Their data access is scoped by it. */
  person_object: string | null
  person_record_id: string | null
  /** The custom role they have (Roles & access), if any. */
  access_role?: string | null
  /** A key for another system limited to one value of one field (its branch), on these record types. */
  key_limit?: { field: string; value: string; objects: string[] } | null
}

export const SYSTEM_ACTOR: Actor = { id: 'system', name: 'System', role: 'system', tenant_id: DEFAULT_TENANT, person_object: null, person_record_id: null }
export const actorStore = new AsyncLocalStorage<Actor>()
/** The user the current request runs as; the system actor for server-internal work and tests. */
export const currentActor = (): Actor => actorStore.getStore() ?? SYSTEM_ACTOR
/** The customer organisation the current request works in. */
export const tenantId = (): string => currentActor().tenant_id
/** Run `fn` as the system actor of another tenant (provisioning, sample data, metering). */
export const asTenant = <T>(tenant: string, fn: () => T): T => actorStore.run({ ...SYSTEM_ACTOR, tenant_id: tenant }, fn)
