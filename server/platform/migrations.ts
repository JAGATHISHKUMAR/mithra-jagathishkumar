/**
 * Versioned schema migrations.
 *
 * The base schema in db.ts (CREATE TABLE IF NOT EXISTS …) is the shape a new database starts with. Any change to
 * a database that already holds data is a numbered migration here:
 *   - append a new entry with the next version; never edit or reorder one that has shipped;
 *   - each migration runs once, in its own transaction, and is recorded in schema_migration (and PRAGMA user_version);
 *   - migrations must be safe on a new database too (the base schema may already have the column), so check first.
 * A server never opens a database that a newer server has migrated past what it knows (no silent downgrade).
 */
import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'

type Migration = { version: number; name: string; up: (d: DatabaseSync) => void }

const addColumn = (d: DatabaseSync, table: string, column: string, ddl: string) => {
  const cols = d.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (!cols.some((c) => c.name === column)) d.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}`)
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'columns added after the first release',
    up: (d) => {
      // A file sent with an e-mail (a meeting's calendar invite): JSON {filename, type, content (base64)}.
      addColumn(d, 'ntf_outbox', 'attachment', 'TEXT')
      // A registered template to send instead of free text: JSON {sms?: {text, dlt_template_id}, whatsapp?: {content_sid, variables}}.
      addColumn(d, 'ntf_outbox', 'tpl', 'TEXT')
      // A key limited to one value of one field (e.g. its branch): JSON {field, value}.
      addColumn(d, 'api_key', 'row_limit', 'TEXT')
      // How an approval's steps run: sequence (one after another) or together (all at once).
      addColumn(d, 'wf_approval', 'mode', "TEXT NOT NULL DEFAULT 'sequence'")
      // A decision made for someone who is away (their delegate decided): that person's user id.
      addColumn(d, 'wf_decision', 'on_behalf_of', 'TEXT')
      // The custom role (access_role.role_id) a person has; null: their sign-in role's access.
      addColumn(d, 'app_user', 'access_role', 'TEXT')
      // Connector protocols: SFTP files, the other system's signature, write-back, incremental pulls.
      for (const c of ['last_pull_at', 'sftp', 'verify', 'writeback', 'last_pull_ok_at', 'last_sftp_at', 'assign_to']) addColumn(d, 'connector', c, 'TEXT')
      addColumn(d, 'app_user', 'email', 'TEXT')
      addColumn(d, 'app_user', 'phone', 'TEXT')
      // Review before publishing (Bible §37.5): who asked, for which plan (review_hash), and what was decided.
      for (const c of ['review_status', 'review_hash', 'review_requested_by', 'review_requested_at', 'reviewed_by', 'reviewed_at']) addColumn(d, 'md_changeset', c, 'TEXT')
      // GST tax invoices (gst.ts): the tax split and both parties' details, frozen when issued.
      addColumn(d, 'invoice', 'taxable', 'INTEGER')
      for (const c of ['cgst', 'sgst', 'igst']) addColumn(d, 'invoice', c, 'INTEGER NOT NULL DEFAULT 0')
      addColumn(d, 'invoice', 'gst_rate', 'REAL')
      for (const c of ['tax_fy', 'supplier', 'recipient', 'place_of_supply']) addColumn(d, 'invoice', c, 'TEXT')
      // The customer's billing details for tax invoices: legal name, GSTIN, address, state (JSON).
      addColumn(d, 'tenant', 'billing', 'TEXT')
      // When the session was last used, for signing out after a time without use (tenant_security.idle_minutes).
      addColumn(d, 'app_session', 'last_seen_at', 'TEXT')
    },
  },
  {
    version: 2,
    name: 'unique sign-in e-mail and phone; invoices by financial year',
    up: (d) => {
      // Email and phone are sign-in names, so each belongs to one person across every organisation.
      d.exec('CREATE UNIQUE INDEX IF NOT EXISTS app_user_email ON app_user (email) WHERE email IS NOT NULL')
      d.exec('CREATE UNIQUE INDEX IF NOT EXISTS app_user_phone ON app_user (phone) WHERE phone IS NOT NULL')
      d.exec('CREATE INDEX IF NOT EXISTS invoice_by_fy ON invoice (tax_fy)')
    },
  },
  {
    version: 3,
    name: 'module prefix wm__ → mw__ (Mappls World)',
    up: (d) => {
      // Databases that ran the earlier one-off rename have the marker; nothing to do for them.
      if (d.prepare("SELECT 1 FROM server_setting WHERE name = 'namespace_mw'").get()) return
      // Published versions, history and audit are guarded by triggers that refuse any change. This one rename is
      // the only exception: the guards are lifted inside this transaction and put back exactly as they were.
      const guards = d.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql IS NOT NULL").all() as { name: string; sql: string }[]
      for (const g of guards) d.exec(`DROP TRIGGER "${g.name}"`)
      const tables = (d.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[]).map((t) => t.name)
      for (const t of tables) {
        const cols = (d.prepare(`PRAGMA table_info("${t}")`).all() as { name: string; type: string }[]).filter((c) => !c.type || /TEXT|CHAR|CLOB/i.test(c.type))
        for (const c of cols) d.exec(`UPDATE "${t}" SET "${c.name}" = REPLACE("${c.name}", 'wm__', 'mw__') WHERE instr("${c.name}", 'wm__') > 0`)
      }
      d.exec("UPDATE md_component SET namespace = 'mw' WHERE namespace = 'wm'")
      for (const g of guards) d.exec(g.sql)
      // Field indexes on the old names are made again under the new names when the server starts (syncIndexes).
      for (const { name } of d.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'ix_hot_%'").all() as { name: string }[]) d.exec(`DROP INDEX IF EXISTS "${name}"`)
      d.prepare("INSERT INTO server_setting (name, value) VALUES ('namespace_mw', ?)").run(new Date().toISOString())
    },
  },
  {
    version: 4,
    name: 'new fingerprints for renamed snapshots',
    up: (d) => {
      // After the rename, saved snapshots hold new names under old fingerprints, so devices would keep their cached
      // copy (the ETag would still match). Each one gets a fresh fingerprint once.
      if (d.prepare("SELECT 1 FROM server_setting WHERE name = 'namespace_mw_hash'").get()) return
      for (const row of d.prepare('SELECT tenant_id, seq, content FROM md_snapshot').all() as { tenant_id: string; seq: number; content: string }[]) {
        const snap = JSON.parse(row.content) as { hash?: string }
        const hash = `sha256:${createHash('sha256').update(`mw:${row.content}`).digest('hex')}`
        d.prepare('UPDATE md_snapshot SET content = ?, content_hash = ? WHERE tenant_id = ? AND seq = ?').run(JSON.stringify({ ...snap, hash }), hash, row.tenant_id, row.seq)
      }
      d.prepare("INSERT INTO server_setting (name, value) VALUES ('namespace_mw_hash', ?)").run(new Date().toISOString())
    },
  },
  {
    version: 5,
    name: 'organisation structure: places, verticals, reporting managers, two-step claim approval',
    up: (d) => {
      // The account's own levels, vertical name and claim approval (shared/org.ts OrgSettings). No row: the industry's preset.
      d.exec(`CREATE TABLE IF NOT EXISTS org_setting (
        tenant_id  TEXT PRIMARY KEY,
        settings   TEXT NOT NULL,
        changed_by TEXT NOT NULL,
        changed_at TEXT NOT NULL
      )`)
      // Zones, regions, branches, stores…: one tree per account, each place at one of the account's levels.
      d.exec(`CREATE TABLE IF NOT EXISTS org_place (
        place_id   TEXT PRIMARY KEY,
        tenant_id  TEXT NOT NULL,
        level      TEXT NOT NULL,
        name       TEXT NOT NULL,
        code       TEXT NOT NULL,
        parent_id  TEXT REFERENCES org_place (place_id),
        address    TEXT,
        lat        REAL,
        lng        REAL,
        phone      TEXT,
        manager_id TEXT,
        active     INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        UNIQUE (tenant_id, code)
      )`)
      d.exec('CREATE INDEX IF NOT EXISTS org_place_parent ON org_place (tenant_id, parent_id)')
      d.exec(`CREATE TABLE IF NOT EXISTS org_vertical (
        vertical_id TEXT PRIMARY KEY,
        tenant_id   TEXT NOT NULL,
        name        TEXT NOT NULL,
        code        TEXT NOT NULL,
        active      INTEGER NOT NULL DEFAULT 1,
        created_at  TEXT NOT NULL,
        UNIQUE (tenant_id, code)
      )`)
      // Where a person sits, who they report to, their employee code and their verticals (JSON array of ids).
      for (const c of ['place_id', 'manager_id', 'employee_code', 'verticals']) addColumn(d, 'app_user', c, 'TEXT')
      // The place and vertical a record belongs to, for what managers and heads may see.
      addColumn(d, 'rec', 'place_id', 'TEXT')
      addColumn(d, 'rec', 'vertical_id', 'TEXT')
      d.exec('CREATE INDEX IF NOT EXISTS rec_by_place ON rec (tenant_id, object, place_id)')
      // The manager's approval, before finance approves (claim_approval = manager_then_finance).
      addColumn(d, 'expense_claim', 'manager_by', 'TEXT')
      addColumn(d, 'expense_claim', 'manager_at', 'TEXT')
    },
  },
  {
    version: 6,
    name: 'claims approved for another amount than claimed',
    up: (d) => {
      // Null while the approved amount is the claimed one; else what the person asked for, who changed it and why.
      addColumn(d, 'expense_claim', 'claimed_amount', 'REAL')
      for (const c of ['adjusted_by', 'adjusted_at', 'adjust_note']) addColumn(d, 'expense_claim', c, 'TEXT')
    },
  },
  {
    version: 7,
    name: 'sales leads kept on the server',
    up: (d) => {
      d.exec(`CREATE TABLE IF NOT EXISTS lead (
        tenant_id  TEXT NOT NULL,
        lead_id    TEXT NOT NULL,
        owner_user TEXT NOT NULL,
        data       TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (tenant_id, lead_id)
      )`)
    },
  },
]

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

/** Brings the database up to LATEST_SCHEMA_VERSION. Returns the migrations it ran. */
export function migrate(d: DatabaseSync): { version: number; name: string }[] {
  d.exec(`CREATE TABLE IF NOT EXISTS schema_migration (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    applied_at TEXT NOT NULL
  )`)
  const current = (d.prepare('SELECT MAX(version) AS v FROM schema_migration').get() as { v: number | null }).v ?? 0
  if (current > LATEST_SCHEMA_VERSION)
    throw new Error(`This database is at schema version ${current}, newer than this server knows (${LATEST_SCHEMA_VERSION}). Run the newer server, or restore a backup made for this one.`)
  const ran: { version: number; name: string }[] = []
  for (const m of MIGRATIONS) {
    if (m.version <= current) continue
    d.exec('BEGIN IMMEDIATE')
    try {
      m.up(d)
      d.prepare('INSERT INTO schema_migration (version, name, applied_at) VALUES (?, ?, ?)').run(m.version, m.name, new Date().toISOString())
      d.exec(`PRAGMA user_version = ${m.version}`)
      d.exec('COMMIT')
    } catch (e) {
      d.exec('ROLLBACK')
      throw new Error(`Schema migration ${m.version} (${m.name}) failed and was rolled back: ${(e as Error).message}`, { cause: e })
    }
    ran.push({ version: m.version, name: m.name })
  }
  return ran
}
