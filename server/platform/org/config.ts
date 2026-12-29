/**
 * The organisation's whole configuration as one file (format mithra.org-config/1): levels, the vertical label,
 * claim approval, verticals, places and roles with what they cover. An implementation engineer prepares it, checks
 * it against an account (nothing saved, every problem listed), then applies it, signed in as that account's admin;
 * or exports one account's setup to start another. People are not in it: they are uploaded (upload.ts).
 */
import { OrgConfigFile } from '../../../shared/org.ts'
import { PlatformError, recordAudit } from '../registry.ts'
import { upsertRole } from '../access.ts'
import { platformDb, tenantId, tx } from '../db.ts'
import { addPlace, addVertical, changePlace, changeVertical, orgSettings, saveSettings } from './structure.ts'
import * as store from './store.ts'

export function exportConfig(): OrgConfigFile {
  const s = orgSettings()
  const places = store.places.all().filter((p) => p.active)
  const byId = new Map(places.map((p) => [p.id, p]))
  const idx = new Map(s.levels.map((l, i) => [l.key, i]))
  const roles = platformDb().prepare("SELECT name, base, access, description FROM access_role WHERE tenant_id = ? AND role_id NOT LIKE 'base:%' ORDER BY name").all(tenantId()) as { name: string | null; base: string; access: string; description: string | null }[]
  return {
    format: 'mithra.org-config/1',
    settings: { levels: s.levels, vertical_label: s.vertical_label, claim_approval: s.claim_approval },
    verticals: store.verticals.all().filter((v) => v.active).map((v) => ({ name: v.name, code: v.code })),
    // Parents before children.
    places: [...places]
      .sort((a, b) => (idx.get(a.level) ?? 0) - (idx.get(b.level) ?? 0) || a.name.localeCompare(b.name))
      .map((p) => ({ level: p.level, name: p.name, code: p.code, parent: p.parent_id ? (byId.get(p.parent_id)?.code ?? null) : null, address: p.address, lat: p.lat, lng: p.lng, phone: p.phone })),
    roles: roles
      .filter((r) => r.name && r.base !== 'org_admin')
      .map((r) => ({ name: r.name!, base: r.base as OrgConfigFile['roles'][number]['base'], data: (JSON.parse(r.access) as { data?: OrgConfigFile['roles'][number]['data'] }).data ?? 'all', description: r.description })),
  }
}

class CheckOnly extends Error {}

type Problem = { where: string; message: string }

/** Apply a configuration file; `check` runs it all and rolls back. Places and verticals are matched by code. */
export function importConfig(input: unknown, check: boolean) {
  const parsed = OrgConfigFile.safeParse(input)
  if (!parsed.success)
    throw new PlatformError(422, 'VALIDATION_FAILED', 'This is not a MITHRA organisation configuration file.', { issues: parsed.error.issues.slice(0, 50).map((i) => ({ code: 'INVALID', message: i.message, path: i.path.join('.') })) })
  const file = parsed.data
  const problems: Problem[] = []
  const counts = { verticals: 0, places: 0, roles: 0 }
  const attempt = (where: string, fn: () => void) => {
    try {
      tx(fn)
    } catch (e) {
      if (!(e instanceof PlatformError)) throw e
      problems.push(...(e.issues?.length ? e.issues.map((i) => ({ where, message: i.message })) : [{ where, message: e.message }]))
    }
  }
  const run = () => {
    attempt('settings', () => void saveSettings(file.settings))
    for (const v of file.verticals)
      attempt(`${file.settings.vertical_label} ${v.code}`, () => {
        const cur = store.verticals.byCodeOrName(v.code)
        if (cur) changeVertical(cur.id, { name: v.name, active: true })
        else addVertical(v)
        counts.verticals++
      })
    for (const p of file.places)
      attempt(`Place ${p.code}`, () => {
        const parent = p.parent ? store.places.byCode(p.parent) : null
        if (p.parent && !parent) throw new PlatformError(422, 'VALIDATION_FAILED', `Its parent ${p.parent} is not in the file above it, nor in the account.`)
        const body = { level: p.level, name: p.name, code: p.code, parent_id: parent?.id ?? null, address: p.address ?? null, lat: p.lat ?? null, lng: p.lng ?? null, phone: p.phone ?? null, active: true }
        const cur = store.places.byCode(p.code)
        if (cur) changePlace(cur.id, { ...body, code: cur.code })
        else addPlace(body)
        counts.places++
      })
    for (const r of file.roles)
      attempt(`Role ${r.name}`, () => {
        upsertRole(r.name, r.base, r.data, r.description ?? null)
        counts.roles++
      })
    if (check || problems.length) throw new CheckOnly()
  }
  try {
    tx(run)
  } catch (e) {
    if (!(e instanceof CheckOnly)) throw e
  }
  // All or nothing: one problem and nothing is applied.
  const applied = !check && !problems.length
  if (applied) recordAudit('org.config_applied', counts)
  return { checked_only: check, applied, ...counts, problems }
}
