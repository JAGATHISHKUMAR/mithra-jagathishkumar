// Schema migrations: numbered, run once each, recorded, and never run backwards. In-memory SQLite.
import assert from 'node:assert/strict'
import test from 'node:test'

process.env.PLATFORM_DB = ':memory:'
const { platformDb } = await import('../server/platform/db.ts')
const { MIGRATIONS, LATEST_SCHEMA_VERSION, migrate } = await import('../server/platform/migrations.ts')

test('Migrations are numbered 1, 2, 3 … with no gaps, and each has a name', () => {
  MIGRATIONS.forEach((m, i) => {
    assert.equal(m.version, i + 1)
    assert.ok(m.name.length > 3)
  })
  assert.equal(LATEST_SCHEMA_VERSION, MIGRATIONS.length)
})

test('A new database runs every migration once and records it', () => {
  const d = platformDb()
  const rows = d.prepare('SELECT version FROM schema_migration ORDER BY version').all().map((r) => r.version)
  assert.deepEqual(rows, MIGRATIONS.map((m) => m.version))
  assert.equal(d.prepare('PRAGMA user_version').get().user_version, LATEST_SCHEMA_VERSION)
  // Columns from migration 1 are there.
  const cols = d.prepare('PRAGMA table_info(app_session)').all().map((c) => c.name)
  assert.ok(cols.includes('last_seen_at'))
})

test('Running again does nothing', () => {
  assert.deepEqual(migrate(platformDb()), [])
})

test('A database migrated by a newer server is refused, not silently used', () => {
  const d = platformDb()
  d.prepare('INSERT INTO schema_migration (version, name, applied_at) VALUES (?, ?, ?)').run(LATEST_SCHEMA_VERSION + 1, 'from the future', new Date().toISOString())
  assert.throws(() => migrate(d), /newer than this server knows/)
  d.prepare('DELETE FROM schema_migration WHERE version = ?').run(LATEST_SCHEMA_VERSION + 1)
})
