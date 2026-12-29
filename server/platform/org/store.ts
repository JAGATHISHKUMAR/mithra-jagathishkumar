/**
 * Data access for the organisation structure: settings, places, verticals and where each person sits.
 * Every statement is scoped to the signed-in organisation. No business rules here (see structure.ts).
 */
import { platformDb, tenantId } from '../db.ts'
import type { Place, Vertical } from '../../../shared/org.ts'

const db = () => platformDb()

type PlaceRow = { place_id: string; level: string; name: string; code: string; parent_id: string | null; address: string | null; lat: number | null; lng: number | null; phone: string | null; manager_id: string | null; active: number }
type VerticalRow = { vertical_id: string; name: string; code: string; active: number }
const place = (r: PlaceRow): Place => ({ id: r.place_id, level: r.level, name: r.name, code: r.code, parent_id: r.parent_id, address: r.address, lat: r.lat, lng: r.lng, phone: r.phone, manager_id: r.manager_id, active: !!r.active })
const vertical = (r: VerticalRow): Vertical => ({ id: r.vertical_id, name: r.name, code: r.code, active: !!r.active })

export const settings = {
  get: () => db().prepare('SELECT settings FROM org_setting WHERE tenant_id = ?').get(tenantId()) as { settings: string } | undefined,
  save: (json: string, by: string, at: string) =>
    db()
      .prepare('INSERT INTO org_setting (tenant_id, settings, changed_by, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET settings = excluded.settings, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
      .run(tenantId(), json, by, at),
}

export const places = {
  all: () => (db().prepare('SELECT * FROM org_place WHERE tenant_id = ? ORDER BY name').all(tenantId()) as PlaceRow[]).map(place),
  byId: (id: string) => {
    const r = db().prepare('SELECT * FROM org_place WHERE tenant_id = ? AND place_id = ?').get(tenantId(), id) as PlaceRow | undefined
    return r ? place(r) : undefined
  },
  byCode: (code: string) => {
    const r = db().prepare('SELECT * FROM org_place WHERE tenant_id = ? AND lower(code) = lower(?)').get(tenantId(), code) as PlaceRow | undefined
    return r ? place(r) : undefined
  },
  count: () => (db().prepare('SELECT COUNT(*) AS n FROM org_place WHERE tenant_id = ? AND active = 1').get(tenantId()) as { n: number }).n,
  countAtLevel: (level: string) => (db().prepare('SELECT COUNT(*) AS n FROM org_place WHERE tenant_id = ? AND level = ?').get(tenantId(), level) as { n: number }).n,
  countChildren: (id: string) => (db().prepare('SELECT COUNT(*) AS n FROM org_place WHERE tenant_id = ? AND parent_id = ? AND active = 1').get(tenantId(), id) as { n: number }).n,
  insert: (p: Omit<Place, 'active'>, at: string) =>
    db()
      .prepare('INSERT INTO org_place (place_id, tenant_id, level, name, code, parent_id, address, lat, lng, phone, manager_id, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)')
      .run(p.id, tenantId(), p.level, p.name, p.code, p.parent_id, p.address, p.lat, p.lng, p.phone, p.manager_id, at, at),
  update: (p: Place, at: string) =>
    db()
      .prepare('UPDATE org_place SET level = ?, name = ?, code = ?, parent_id = ?, address = ?, lat = ?, lng = ?, phone = ?, manager_id = ?, active = ?, updated_at = ? WHERE tenant_id = ? AND place_id = ?')
      .run(p.level, p.name, p.code, p.parent_id, p.address, p.lat, p.lng, p.phone, p.manager_id, p.active ? 1 : 0, at, tenantId(), p.id),
}

export const verticals = {
  all: () => (db().prepare('SELECT * FROM org_vertical WHERE tenant_id = ? ORDER BY name').all(tenantId()) as VerticalRow[]).map(vertical),
  byId: (id: string) => {
    const r = db().prepare('SELECT * FROM org_vertical WHERE tenant_id = ? AND vertical_id = ?').get(tenantId(), id) as VerticalRow | undefined
    return r ? vertical(r) : undefined
  },
  byCodeOrName: (s: string) => {
    const r = db().prepare('SELECT * FROM org_vertical WHERE tenant_id = ? AND (lower(code) = lower(?) OR lower(name) = lower(?))').get(tenantId(), s, s) as VerticalRow | undefined
    return r ? vertical(r) : undefined
  },
  insert: (v: Vertical, at: string) => db().prepare('INSERT INTO org_vertical (vertical_id, tenant_id, name, code, active, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(v.id, tenantId(), v.name, v.code, v.active ? 1 : 0, at),
  update: (v: Vertical) => db().prepare('UPDATE org_vertical SET name = ?, code = ?, active = ? WHERE tenant_id = ? AND vertical_id = ?').run(v.name, v.code, v.active ? 1 : 0, tenantId(), v.id),
}

export type Placement = { user_id: string; display_name: string; role: string; access_role: string | null; person_record_id: string | null; place_id: string | null; manager_id: string | null; employee_code: string | null; verticals: string | null; active: number; phone: string | null; email: string | null }

export const people = {
  all: () => db().prepare("SELECT user_id, display_name, role, access_role, person_record_id, place_id, manager_id, employee_code, verticals, active, phone, email FROM app_user WHERE tenant_id = ? AND role NOT IN ('super_admin', 'billing') ORDER BY display_name").all(tenantId()) as Placement[],
  byId: (id: string) => db().prepare('SELECT user_id, display_name, role, access_role, person_record_id, place_id, manager_id, employee_code, verticals, active, phone, email FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenantId(), id) as Placement | undefined,
  /** The signed-in person behind a team record (who work is assigned to). */
  placeOfPerson: (personId: string) => db().prepare('SELECT place_id FROM app_user WHERE tenant_id = ? AND person_record_id = ? AND active = 1 AND place_id IS NOT NULL LIMIT 1').get(tenantId(), personId) as { place_id: string } | undefined,
  byEmployeeCode: (code: string) => db().prepare('SELECT user_id FROM app_user WHERE tenant_id = ? AND lower(employee_code) = lower(?)').get(tenantId(), code) as { user_id: string } | undefined,
  countAtPlace: () => db().prepare('SELECT place_id, COUNT(*) AS n FROM app_user WHERE tenant_id = ? AND active = 1 AND place_id IS NOT NULL GROUP BY place_id').all(tenantId()) as { place_id: string; n: number }[],
  place: (userId: string, p: { place_id: string | null; manager_id: string | null; employee_code: string | null; verticals: string[] }, at: string) =>
    db().prepare('UPDATE app_user SET place_id = ?, manager_id = ?, employee_code = ?, verticals = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ?').run(p.place_id, p.manager_id, p.employee_code, JSON.stringify(p.verticals), at, tenantId(), userId),
  setAccessRole: (userId: string, roleId: string | null, at: string) => db().prepare('UPDATE app_user SET access_role = ?, updated_at = ? WHERE tenant_id = ? AND user_id = ?').run(roleId, at, tenantId(), userId),
}

export const records = {
  /** Work this person holds or added that has no place yet follows them to their place. */
  adoptUnplaced: (placeId: string, userId: string, personId: string | null, assigneeFields: { object: string; field: string }[]) => {
    let n = Number(db().prepare('UPDATE rec SET place_id = ? WHERE tenant_id = ? AND place_id IS NULL AND created_by = ?').run(placeId, tenantId(), userId).changes)
    if (personId)
      for (const a of assigneeFields)
        n += Number(db().prepare(`UPDATE rec SET place_id = ? WHERE tenant_id = ? AND object = ? AND place_id IS NULL AND json_extract(data, '$.${a.field}') = ?`).run(placeId, tenantId(), a.object, personId).changes)
    return n
  },
  setPlace: (id: string, placeId: string | null, verticalId: string | null | undefined) =>
    verticalId === undefined
      ? db().prepare('UPDATE rec SET place_id = ? WHERE tenant_id = ? AND id = ?').run(placeId, tenantId(), id)
      : db().prepare('UPDATE rec SET place_id = ?, vertical_id = ? WHERE tenant_id = ? AND id = ?').run(placeId, verticalId, tenantId(), id),
  placeOf: (id: string) => db().prepare('SELECT place_id, vertical_id FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), id) as { place_id: string | null; vertical_id: string | null } | undefined,
}
