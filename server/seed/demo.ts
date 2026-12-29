/**
 * Demo organisations for testing: one per industry, each with realistic sample data and logins for every role.
 *
 *   npm run seed:demo                       make the ones that are missing
 *   npm run seed:demo -- --only mfi,dlv     only these (keys: mfi, ins, fmcg, svc, pha, sec, dlv)
 *   npm run seed:demo -- --reset            remove the chosen ones and make them again
 *   npm run seed:demo -- --remove           remove the chosen ones
 *   npm run seed:demo -- --list             what exists
 *   npm run seed:demo -- --sheet            only rewrite the login sheet
 *
 * They are ordinary organisations (plan: Enterprise, so they are never invoiced), made by the same code the app uses.
 * Their names end in "(demo)"; their records are created by "system:sample-data" and shown as sample data; their
 * work days come from the "sample" source. Real accounts (yours, the console, finance) are never touched: only
 * organisations whose id starts with tnt_demo_ are changed.
 *
 * One password serves every demo login: MITHRA_DEMO_PASSWORD, else server/data/demo-password.txt (made on first use).
 * The sheet of logins is written to server/data/demo-logins.md. Both are git-ignored. The seed refuses to run in production.
 */
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { TEMPLATES } from '../platform/templates.ts'
import { actorStore, platformDb, type Role } from '../platform/db.ts'
import { myApprovalCount } from '../platform/workflow.ts'
import { buildOrg, removeOrg, tenantIdOf, type OrgSpec } from './core.ts'
import { ORGS } from './orgs.ts'

const dataDir = () => resolve(process.env.PLATFORM_DB && process.env.PLATFORM_DB !== ':memory:' ? dirname(process.env.PLATFORM_DB) : 'server/data')

/** The one password of every demo login. */
export function demoPassword(): string {
  const fromEnv = process.env.MITHRA_DEMO_PASSWORD?.trim()
  if (fromEnv) return fromEnv
  const file = resolve(dataDir(), 'demo-password.txt')
  if (existsSync(file)) {
    const saved = readFileSync(file, 'utf8').trim()
    if (saved.length >= 8) return saved
  }
  const letters = 'abcdefghjkmnpqrstuvwxyz'
  const b = randomBytes(8)
  const fresh = `Mithra-${String(1000 + (b.readUInt16BE(0) % 9000))}-${[...b.subarray(2, 6)].map((x) => letters[x % letters.length]).join('')}`
  if (process.env.PLATFORM_DB !== ':memory:') {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, fresh + '\n', { mode: 0o600 })
  }
  return fresh
}

const BASE_LABEL: Record<string, string> = { org_admin: 'Org admin', branch_manager: 'Manager', head_office: 'Head office', hr: 'HR and finance', field_officer: 'Field officer' }

/** The sheet of logins, read from the database so it is always what exists. */
export function loginSheet(password: string): string {
  const d = platformDb()
  const out: string[] = [
    '# MITHRA demo logins',
    '',
    `Every demo login uses the same password: \`${password}\``,
    '',
    'These are sample organisations (names end in “(demo)”): invented companies, people and records, made for testing. Coordinates are real locality centres; the addresses and the places on them are made up. Work days are sample trails, not a real phone’s.',
    '',
    'Sign in at the usual screen with the username and password. Different roles see different things: try the Org admin, a Manager and a Field officer of one organisation to see the coverage rules.',
    '',
  ]
  for (const spec of ORGS) {
    const id = tenantIdOf(spec.key)
    const t = d.prepare('SELECT name FROM tenant WHERE tenant_id = ?').get(id) as { name: string } | undefined
    if (!t) continue
    const mod = TEMPLATES.find((x) => x.id === spec.module)
    out.push(`## ${t.name}`, '', `${mod?.label ?? spec.module}. ${spec.about}`, '')
    if (spec.try.length) out.push('Things to try:', '', ...spec.try.map((x) => `- ${x}`), '')
    const counts = d.prepare('SELECT object, COUNT(*) AS n FROM rec WHERE tenant_id = ? AND deleted_at IS NULL GROUP BY object ORDER BY n DESC').all(id) as { object: string; n: number }[]
    out.push(`Records: ${counts.map((c) => `${c.n} ${c.object.replace(/^mw__/, '').replace(/_/g, ' ')}`).join(', ')}.`, '')
    const places = new Map((d.prepare('SELECT place_id, name FROM org_place WHERE tenant_id = ?').all(id) as { place_id: string; name: string }[]).map((p) => [p.place_id, p.name]))
    const roles = new Map((d.prepare('SELECT role_id, name FROM access_role WHERE tenant_id = ?').all(id) as { role_id: string; name: string | null }[]).map((r) => [r.role_id, r.name]))
    type Row = { user_id: string; username: string; display_name: string; role: string; access_role: string | null; place_id: string | null; manager_id: string | null; person_object: string | null; person_record_id: string | null }
    const rows = d.prepare('SELECT user_id, username, display_name, role, access_role, place_id, manager_id, person_object, person_record_id FROM app_user WHERE tenant_id = ? AND active = 1 ORDER BY created_at, username').all(id) as Row[]
    // What is waiting for each person, worked out as that person (the same count their Approvals screen shows).
    const waiting = (u: Row) => actorStore.run({ id: u.user_id, name: u.display_name, role: u.role as Role, tenant_id: id, person_object: u.person_object, person_record_id: u.person_record_id, access_role: u.access_role }, () => myApprovalCount().waiting)
    const names = new Map(rows.map((r) => [r.user_id, r.display_name]))
    const live = new Set((d.prepare("SELECT user_id FROM work_day WHERE tenant_id = ? AND source = 'sample' AND ended_at IS NULL").all(id) as { user_id: string }[]).map((x) => x.user_id))
    out.push('| Username | Name | Role | Place | Reports to | Note |', '|---|---|---|---|---|---|')
    for (const u of rows) {
      const notes: string[] = []
      if (live.has(u.user_id)) notes.push('sample work day in progress')
      else if (u.role === 'field_officer') notes.push('no work day today: can start one')
      if (u.role !== 'field_officer') {
        const n = waiting(u)
        if (n) notes.push(`${n} approval${n === 1 ? '' : 's'} waiting`)
      }
      out.push(`| \`${u.username}\` | ${u.display_name} | ${(u.access_role && roles.get(u.access_role)) || BASE_LABEL[u.role] || u.role} | ${u.place_id ? places.get(u.place_id) ?? '' : ''} | ${u.manager_id ? names.get(u.manager_id) ?? '' : ''} | ${notes.join('; ')} |`)
    }
    out.push('')
  }
  return out.join('\n') + '\n'
}

export async function main() {
  if (process.env.NODE_ENV === 'production') {
    console.error('This makes logins with a shared password. It does not run in production.')
    process.exit(2)
  }
  const { values } = parseArgs({ options: { only: { type: 'string' }, reset: { type: 'boolean' }, remove: { type: 'boolean' }, list: { type: 'boolean' }, sheet: { type: 'boolean' } } })
  const keys = ORGS.map((o) => o.key)
  const chosen = values.only ? values.only.split(',').map((s) => s.trim()) : keys
  const unknown = chosen.filter((k) => !keys.includes(k))
  if (unknown.length) {
    console.error(`Unknown: ${unknown.join(', ')}. Choose from ${keys.join(', ')}.`)
    process.exit(2)
  }
  const d = platformDb()
  const exists = (spec: OrgSpec) => !!d.prepare('SELECT 1 FROM tenant WHERE tenant_id = ?').get(tenantIdOf(spec.key))
  const specs = ORGS.filter((o) => chosen.includes(o.key))

  if (values.list) {
    for (const o of ORGS) console.log(`${o.key.padEnd(5)} ${exists(o) ? 'made   ' : 'missing'} ${o.company} (${o.module})`)
    return
  }
  const password = demoPassword()
  if (values.remove || values.reset) {
    for (const o of specs) console.log(removeOrg(o.key) ? `Removed ${o.company}` : `${o.company}: nothing to remove`)
    if (values.remove) return void writeSheet(password)
  }
  if (!values.sheet) {
    for (const o of specs) {
      if (exists(o)) {
        console.log(`${o.company}: already made (use --reset to make it again)`)
        continue
      }
      console.log(`Making ${o.company} …`)
      const started = Date.now()
      try {
        const made = buildOrg(o, { password, log: (s) => console.log(s) })
        console.log(`  done in ${((Date.now() - started) / 1000).toFixed(1)} s: ${made.people.length} logins`)
      } catch (e) {
        console.error(`  failed: ${e instanceof Error ? e.stack ?? e.message : String(e)}`)
        console.error('  Nothing was saved for this organisation.')
        process.exitCode = 1
      }
    }
  }
  writeSheet(password)
}

function writeSheet(password: string) {
  const sheet = loginSheet(password)
  if (process.env.PLATFORM_DB === ':memory:') return
  const file = resolve(dataDir(), 'demo-logins.md')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, sheet, { mode: 0o600 })
  console.log(`\nLogins: ${file}\nPassword for every demo login: ${password}`)
}
