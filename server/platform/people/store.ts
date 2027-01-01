/**
 * Data access for the people area: every SQL statement for work days, location points, claims, incentive
 * statements and questions, the pay policy, the leaderboard setting and the team list lives here.
 *
 * Rules for this file (and the pattern for other areas):
 *   - every statement is scoped to the signed-in organisation (tenantId()), including updates by id;
 *   - callers get named operations and typed rows, never SQL;
 *   - no business rules here: what is allowed, and why, stays in the route files.
 * track_point has no tenant column: it belongs to a work day, so its operations take a day id that the caller
 * has already looked up through days.byId (which is tenant-scoped).
 */
import type { Role } from '../db.ts'
import { platformDb, tenantId } from '../db.ts'
import type { DayRow } from './workday.ts'
import type { ClaimRow } from './claims.ts'
import type { QueryRow, StatementRow } from './incentives.ts'

const db = () => platformDb()
const monthLike = (month: string) => `${month}-%`

export type UserRow = { user_id: string; display_name: string; role: Role; active: number; person_record_id: string | null }
type StatusAmount = { status: string; amount: number }
type Point = { t: number; lat: number; lng: number; acc: number | null; speed: number | null }

export const users = {
  byId: (id: string) => db().prepare('SELECT user_id, display_name, role, active, person_record_id FROM app_user WHERE tenant_id = ? AND user_id = ?').get(tenantId(), id) as UserRow | undefined,
  /** Everyone who signs in to the field or team apps (not MITHRA staff), by name. */
  team: () => db().prepare("SELECT user_id, display_name, role, active, person_record_id FROM app_user WHERE tenant_id = ? AND active = 1 AND role NOT IN ('super_admin', 'billing') ORDER BY display_name").all(tenantId()) as UserRow[],
  names: () => db().prepare('SELECT user_id, display_name FROM app_user WHERE tenant_id = ?').all(tenantId()) as { user_id: string; display_name: string }[],
}

export const policy = {
  get: () => db().prepare('SELECT policy FROM pay_policy WHERE tenant_id = ?').get(tenantId()) as { policy: string } | undefined,
  save: (json: string, by: string, at: string) =>
    db()
      .prepare('INSERT INTO pay_policy (tenant_id, policy, changed_by, changed_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET policy = excluded.policy, changed_by = excluded.changed_by, changed_at = excluded.changed_at')
      .run(tenantId(), json, by, at),
}

export const days = {
  byId: (id: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND day_id = ?').get(tenantId(), id) as DayRow | undefined,
  of: (user: string, date: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND user_id = ? AND work_date = ?').get(tenantId(), user, date) as DayRow | undefined,
  onDate: (date: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND work_date = ?').all(tenantId(), date) as DayRow[],
  /** Days on a date of people linked to a team record, with that record's id. */
  onDateWithPerson: (date: string) =>
    db().prepare('SELECT d.*, u.person_record_id AS person FROM work_day d JOIN app_user u ON u.user_id = d.user_id WHERE d.tenant_id = ? AND d.work_date = ? AND u.person_record_id IS NOT NULL').all(tenantId(), date) as (DayRow & { person: string })[],
  ofUserInMonth: (user: string, month: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND user_id = ? AND work_date LIKE ?').all(tenantId(), user, monthLike(month)) as DayRow[],
  ofUserBetween: (user: string, from: string, to: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND user_id = ? AND work_date BETWEEN ? AND ? ORDER BY work_date DESC').all(tenantId(), user, from, to) as DayRow[],
  countByUserInMonth: (month: string) => db().prepare('SELECT user_id, COUNT(*) AS n FROM work_day WHERE tenant_id = ? AND work_date LIKE ? GROUP BY user_id').all(tenantId(), monthLike(month)) as { user_id: string; n: number }[],
  /** Days nobody ended that began before `at` (an ISO time): forgotten, not a shift still going. */
  openStartedBefore: (at: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND ended_at IS NULL AND started_at < ?').all(tenantId(), at) as DayRow[],
  /** Days still open that began at or after `since`: shifts in progress, whatever date they began on. */
  openSince: (since: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND ended_at IS NULL AND started_at >= ?').all(tenantId(), since) as DayRow[],
  openOf: (user: string, since: string) => db().prepare('SELECT * FROM work_day WHERE tenant_id = ? AND user_id = ? AND ended_at IS NULL AND started_at >= ? ORDER BY started_at DESC LIMIT 1').get(tenantId(), user, since) as DayRow | undefined,
  countStartedOn: (date: string) => (db().prepare('SELECT COUNT(*) AS n FROM work_day WHERE tenant_id = ? AND work_date = ?').get(tenantId(), date) as { n: number }).n,

  start: (d: { id: string; user: string; date: string; at: string; source: string; lat: number | null; lng: number | null; acc: number | null; t: number | null }) =>
    db()
      .prepare(`INSERT INTO work_day (day_id, tenant_id, user_id, work_date, started_at, start_lat, start_lng, start_acc, source, kept_t, kept_lat, kept_lng, last_t, last_lat, last_lng, last_acc)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(d.id, tenantId(), d.user, d.date, d.at, d.lat, d.lng, d.acc, d.source, d.t, d.lat, d.lng, d.t, d.lat, d.lng, d.acc),
  /** Ended by the server: the day stops at its last position. */
  endAutomatically: (id: string, at: string) => db().prepare("UPDATE work_day SET ended_at = ?, ended_how = 'auto', end_lat = last_lat, end_lng = last_lng WHERE tenant_id = ? AND day_id = ? AND ended_at IS NULL").run(at, tenantId(), id),
  end: (id: string, at: string, lat: number | null, lng: number | null, vehicle: string | null) =>
    db().prepare("UPDATE work_day SET ended_at = ?, ended_how = 'user', end_lat = ?, end_lng = ?, vehicle = COALESCE(?, vehicle) WHERE tenant_id = ? AND day_id = ?").run(at, lat, lng, vehicle, tenantId(), id),
  reopen: (id: string) => db().prepare("UPDATE work_day SET ended_at = NULL, ended_how = NULL, road_m = NULL, road_status = 'open', road_geometry = NULL WHERE tenant_id = ? AND day_id = ?").run(tenantId(), id),
  setFirstPoint: (id: string) => db().prepare('UPDATE work_day SET point_count = 1 WHERE tenant_id = ? AND day_id = ?').run(tenantId(), id),
  addLastPoint: (id: string, t: number, lat: number, lng: number, acc: number | null) =>
    db().prepare('UPDATE work_day SET point_count = point_count + 1, last_t = ?, last_lat = ?, last_lng = ?, last_acc = ? WHERE tenant_id = ? AND day_id = ?').run(t, lat, lng, acc, tenantId(), id),
  saveTrack: (id: string, s: { gps: number; added: number; kept: { t: number; lat: number; lng: number } | null; last: { t: number; lat: number; lng: number; acc: number | null } | null; battery: number | null }) =>
    db()
      .prepare('UPDATE work_day SET gps_m = ?, point_count = point_count + ?, kept_t = ?, kept_lat = ?, kept_lng = ?, last_t = ?, last_lat = ?, last_lng = ?, last_acc = ?, last_battery = COALESCE(?, last_battery) WHERE tenant_id = ? AND day_id = ?')
      .run(s.gps, s.added, s.kept?.t ?? null, s.kept?.lat ?? null, s.kept?.lng ?? null, s.last?.t ?? null, s.last?.lat ?? null, s.last?.lng ?? null, s.last?.acc ?? null, s.battery, tenantId(), id),
  setGpsDistance: (id: string, metres: number) => db().prepare("UPDATE work_day SET gps_m = ?, road_status = 'pending' WHERE tenant_id = ? AND day_id = ?").run(metres, tenantId(), id),
  setRoadDistance: (id: string, metres: number, geometry: string) => db().prepare("UPDATE work_day SET road_m = ?, road_status = 'done', road_geometry = ? WHERE tenant_id = ? AND day_id = ?").run(metres, geometry, tenantId(), id),
  setRoadStatus: (id: string, status: string) => db().prepare('UPDATE work_day SET road_status = ? WHERE tenant_id = ? AND day_id = ?').run(status, tenantId(), id),
}

export const points = {
  /** One prepared insert for a batch; returns whether the point was new. */
  inserter: () => {
    const ins = db().prepare('INSERT OR IGNORE INTO track_point (day_id, t, lat, lng, acc, speed, counts) VALUES (?, ?, ?, ?, ?, ?, ?)')
    return (dayId: string, p: { t: number; lat: number; lng: number; acc: number | null; speed: number | null; counts: boolean }) => ins.run(dayId, p.t, p.lat, p.lng, p.acc, p.speed, p.counts ? 1 : 0).changes > 0
  },
  ofDay: (dayId: string) => db().prepare('SELECT t, lat, lng, acc, speed FROM track_point WHERE day_id = ? ORDER BY t').all(dayId) as Point[],
}

export const claims = {
  byId: (id: string) => db().prepare('SELECT * FROM expense_claim WHERE tenant_id = ? AND claim_id = ?').get(tenantId(), id) as ClaimRow | undefined,
  /** At most 500, newest day first. A team's drafts are left out: they are the person's own until sent. */
  list: (f: { user?: string; team?: boolean; status?: string; open?: boolean; month?: string }) => {
    const where = ['tenant_id = ?']
    const args: string[] = [tenantId()]
    if (f.user) {
      where.push('user_id = ?')
      args.push(f.user)
    }
    if (f.team) where.push("status <> 'draft'")
    if (f.open) where.push("status IN ('submitted', 'manager_approved', 'approved')")
    else if (f.status) {
      where.push('status = ?')
      args.push(f.status)
    }
    if (f.month) {
      where.push('work_date LIKE ?')
      args.push(monthLike(f.month))
    }
    return db().prepare(`SELECT * FROM expense_claim WHERE ${where.join(' AND ')} ORDER BY work_date DESC, created_at DESC LIMIT 500`).all(...args) as ClaimRow[]
  },
  ofDayAndKind: (dayId: string, kind: string) => db().prepare('SELECT claim_id, status FROM expense_claim WHERE tenant_id = ? AND day_id = ? AND kind = ?').get(tenantId(), dayId, kind) as { claim_id: string; status: string } | undefined,
  countSentForDay: (dayId: string) => (db().prepare("SELECT COUNT(*) AS n FROM expense_claim WHERE tenant_id = ? AND day_id = ? AND status <> 'draft'").get(tenantId(), dayId) as { n: number }).n,
  amountsOfUserInMonth: (user: string, month: string) => db().prepare('SELECT status, amount FROM expense_claim WHERE tenant_id = ? AND user_id = ? AND work_date LIKE ?').all(tenantId(), user, monthLike(month)) as StatusAmount[],
  sentAmountsInMonth: (month: string) => db().prepare("SELECT status, amount FROM expense_claim WHERE tenant_id = ? AND status <> 'draft' AND work_date LIKE ?").all(tenantId(), monthLike(month)) as StatusAmount[],
  totalWithStatus: (status: 'submitted' | 'manager_approved' | 'approved') => db().prepare('SELECT COUNT(*) AS n, COALESCE(SUM(amount), 0) AS amount FROM expense_claim WHERE tenant_id = ? AND status = ?').get(tenantId(), status) as { n: number; amount: number },
  receiptExists: (fileId: string) => !!db().prepare('SELECT 1 FROM rec_file WHERE tenant_id = ? AND file_id = ?').get(tenantId(), fileId),

  create: (c: { id: string; user: string; date: string; kind: string; amount: number; km: number | null; vehicle: string | null; rate: number | null; basis: string | null; day: string | null; note: string | null; receipt: string | null; flags: string[]; at: string }) =>
    db()
      .prepare("INSERT INTO expense_claim (claim_id, tenant_id, user_id, work_date, kind, amount, km, vehicle, rate, distance_basis, day_id, note, receipt_file, flags, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?, ?)")
      .run(c.id, tenantId(), c.user, c.date, c.kind, c.amount, c.km, c.vehicle, c.rate, c.basis, c.day, c.note, c.receipt, JSON.stringify(c.flags), c.at, c.at),
  /** A day's drafted travel or allowance claim, worked out again. */
  redraft: (id: string, c: { amount: number; km: number | null; vehicle: string | null; rate: number | null; basis: string | null; flags: string[]; at: string }) =>
    db().prepare('UPDATE expense_claim SET amount = ?, km = ?, vehicle = ?, rate = ?, distance_basis = ?, flags = ?, updated_at = ? WHERE tenant_id = ? AND claim_id = ?').run(c.amount, c.km, c.vehicle, c.rate, c.basis, JSON.stringify(c.flags), c.at, tenantId(), id),
  /** The person's own edit: back to draft. */
  edit: (id: string, c: { date: string; kind: string; amount: number; note: string | null; receipt: string | null; km: number | null; vehicle: string | null; rate: number | null; at: string }) =>
    db()
      .prepare("UPDATE expense_claim SET work_date = ?, kind = ?, amount = ?, note = ?, receipt_file = ?, km = ?, vehicle = ?, rate = ?, status = 'draft', updated_at = ? WHERE tenant_id = ? AND claim_id = ?")
      .run(c.date, c.kind, c.amount, c.note, c.receipt, c.km, c.vehicle, c.rate, c.at, tenantId(), id),
  remove: (id: string) => db().prepare('DELETE FROM expense_claim WHERE tenant_id = ? AND claim_id = ?').run(tenantId(), id),
  removeDayDrafts: (dayId: string) => db().prepare("DELETE FROM expense_claim WHERE tenant_id = ? AND day_id = ? AND status = 'draft' AND kind IN ('travel', 'daily_allowance')").run(tenantId(), dayId),
  /** Another claim of the same person, day, kind and amount that has already been sent. */
  twinSent: (c: { claim_id: string; user_id: string; work_date: string; kind: string; amount: number }) =>
    !!db().prepare("SELECT 1 FROM expense_claim WHERE tenant_id = ? AND user_id = ? AND work_date = ? AND kind = ? AND amount = ? AND claim_id <> ? AND status IN ('submitted', 'manager_approved', 'approved', 'paid') LIMIT 1").get(tenantId(), c.user_id, c.work_date, c.kind, c.amount, c.claim_id),
  setFlags: (id: string, flags: string) => db().prepare('UPDATE expense_claim SET flags = ? WHERE tenant_id = ? AND claim_id = ?').run(flags, tenantId(), id),
  submit: (id: string, at: string) =>
    db().prepare("UPDATE expense_claim SET status = 'submitted', submitted_at = ?, manager_by = NULL, manager_at = NULL, decided_by = NULL, decided_at = NULL, decision_note = NULL, updated_at = ? WHERE tenant_id = ? AND claim_id = ?").run(at, at, tenantId(), id),
  decide: (id: string, status: 'approved' | 'rejected', by: string, note: string | null, at: string) =>
    db().prepare('UPDATE expense_claim SET status = ?, decided_by = ?, decided_at = ?, decision_note = ?, updated_at = ? WHERE tenant_id = ? AND claim_id = ?').run(status, by, at, note, at, tenantId(), id),
  /** An approver sets another amount. `claimed` is what the person asked for; null when the amount is that again. */
  adjust: (id: string, a: { amount: number; claimed: number | null; by: string | null; note: string | null; at: string }) =>
    db().prepare('UPDATE expense_claim SET amount = ?, claimed_amount = ?, adjusted_by = ?, adjusted_at = ?, adjust_note = ?, updated_at = ? WHERE tenant_id = ? AND claim_id = ?').run(a.amount, a.claimed, a.by, a.by && a.at, a.note, a.at, tenantId(), id),
  /** The reporting manager's approval, when finance approves after it. */
  managerApprove: (id: string, by: string, note: string | null, at: string) =>
    db().prepare("UPDATE expense_claim SET status = 'manager_approved', manager_by = ?, manager_at = ?, decision_note = ?, updated_at = ? WHERE tenant_id = ? AND claim_id = ? AND status = 'submitted'").run(by, at, note, at, tenantId(), id),
  markPaid: (id: string, by: string, ref: string, at: string) =>
    db().prepare("UPDATE expense_claim SET status = 'paid', paid_by = ?, paid_at = ?, payment_ref = ?, updated_at = ? WHERE tenant_id = ? AND claim_id = ?").run(by, at, ref, at, tenantId(), id),
}

export const statements = {
  of: (user: string, month: string) => db().prepare('SELECT * FROM incentive_statement WHERE tenant_id = ? AND user_id = ? AND month = ?').get(tenantId(), user, month) as StatementRow | undefined,
  approve: (user: string, month: string, total: number, lines: unknown, by: string, at: string) =>
    db().prepare("INSERT INTO incentive_statement (tenant_id, user_id, month, total, lines, status, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, 'approved', ?, ?)").run(tenantId(), user, month, total, JSON.stringify(lines), by, at),
  /** Returns whether an approved statement was marked paid. */
  markPaid: (user: string, month: string, by: string, ref: string, at: string) =>
    db().prepare("UPDATE incentive_statement SET status = 'paid', paid_by = ?, paid_at = ?, payment_ref = ? WHERE tenant_id = ? AND user_id = ? AND month = ? AND status = 'approved'").run(by, at, ref, tenantId(), user, month).changes > 0,
}

export const queries = {
  byId: (id: string) => db().prepare('SELECT * FROM incentive_query WHERE tenant_id = ? AND query_id = ?').get(tenantId(), id) as QueryRow | undefined,
  ofUser: (user: string) => db().prepare('SELECT * FROM incentive_query WHERE tenant_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 100').all(tenantId(), user) as QueryRow[],
  all: () => db().prepare("SELECT * FROM incentive_query WHERE tenant_id = ? ORDER BY status = 'open' DESC, created_at DESC LIMIT 200").all(tenantId()) as QueryRow[],
  countOpenOf: (user: string) => (db().prepare("SELECT COUNT(*) AS n FROM incentive_query WHERE tenant_id = ? AND user_id = ? AND status = 'open'").get(tenantId(), user) as { n: number }).n,
  ask: (id: string, user: string, month: string, text: string, at: string) =>
    db().prepare('INSERT INTO incentive_query (query_id, tenant_id, user_id, month, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, tenantId(), user, month, text, at),
  answer: (id: string, answer: string, by: string, at: string) =>
    db().prepare("UPDATE incentive_query SET status = 'answered', answer = ?, answered_by = ?, answered_at = ? WHERE tenant_id = ? AND query_id = ?").run(answer, by, at, tenantId(), id),
}

export const board = {
  setting: () => db().prepare('SELECT visibility, updated_by, updated_at FROM leaderboard_setting WHERE tenant_id = ?').get(tenantId()) as { visibility: string; updated_by: string; updated_at: string } | undefined,
  setVisibility: (visibility: string, by: string, at: string) =>
    db()
      .prepare('INSERT INTO leaderboard_setting (tenant_id, visibility, updated_by, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT (tenant_id) DO UPDATE SET visibility = excluded.visibility, updated_by = excluded.updated_by, updated_at = excluded.updated_at')
      .run(tenantId(), visibility, by, at),
}
