/**
 * Guided setup for a new organisation's admin (Admin → Setup), mounted at /api/v1/setup, org admins only.
 *
 *   GET  /setup                   where the organisation is: industry, team, sign-ins, clients, automations, work,
 *                                 and the next step with the reason it is next (rules, so it is explainable)
 *   POST /setup/team              add several team members at once; each can get a sign-in with a first password
 *                                 shown once
 *   POST /setup/import/:object    import clients (borrowers, outlets, sites…) from a spreadsheet's rows, already
 *                                 mapped to fields in the browser; `check: true` validates without saving
 *
 * Imports write as "system:import", like template sample data: the workflow may start in any of its states and no
 * automation runs for imported records (a thousand "new outlet" messages is never what an admin wants). The audit
 * log records who imported what.
 */
import { clientObjects } from './clients.ts'
import { randomBytes } from 'node:crypto'
import { Router } from 'express'
import { z } from 'zod/v4'
import { componentKey, fieldsOf, TEAM_OBJECT, type FieldDef, type Snapshot } from '../../shared/metadata.ts'
import { isBlank, recordName, type RecordData } from '../../shared/records.ts'
import { checkContact, finishPasswords, insertUser, parse, userByName } from './auth.ts'
import { assertLicence, licenceUse, planById, tenantById } from './billing.ts'
import { createRecord, recordCounts } from './data.ts'
import { currentActor, platformDb, tenantId, tx } from './db.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'
import { orgIndustry, suggestions } from './suggestions.ts'

export const setupRouter = Router()

// ---------- Where the organisation is ----------

export { clientObjects }

type StepId = 'industry' | 'team' | 'people' | 'clients' | 'automations' | 'go_live'

export function setupStatus() {
  const { snap } = latestSnapshot()
  const counts = recordCounts()
  const industry = orgIndustry()
  const installed = industry?.source === 'installed'
  const people = platformDb().prepare("SELECT role, COUNT(*) AS n, SUM(CASE WHEN person_record_id IS NOT NULL THEN 1 ELSE 0 END) AS linked FROM app_user WHERE tenant_id = ? AND active = 1 GROUP BY role").all(tenantId()) as { role: string; n: number; linked: number }[]
  const byRole = Object.fromEntries(people.map((p) => [p.role, p.n]))
  const team = counts[TEAM_OBJECT] ?? 0
  const clients = installed ? clientObjects(snap).map((o) => ({ object: o.api_name, label: o.label, plural_label: o.plural_label, count: counts[o.api_name] ?? 0 })) : []
  const workObjects = Object.values(snap.objects).filter((o) => o.work)
  const work = workObjects.reduce((s, o) => s + (counts[o.api_name] ?? 0), 0)
  const off = new Set((platformDb().prepare('SELECT automation FROM auto_switch WHERE tenant_id = ? AND disabled = 1').all(tenantId()) as { automation: string }[]).map((r) => r.automation))
  const automations = Object.values(snap.automations ?? {}).flat().filter((a) => !off.has(componentKey(a))).length
  // Steps the admin marked as reviewed (the industry ships automations, so "some exist" does not mean "reviewed").
  const marked = new Set((platformDb().prepare("SELECT detail FROM md_audit WHERE tenant_id = ? AND action = 'setup.step_done'").all(tenantId()) as { detail: string }[]).map((r) => String(JSON.parse(r.detail).step)))
  const s = installed ? suggestions() : { suggestions: [], ai_ideas: [] }
  const t = tenantById(tenantId())
  const plan = planById(t.plan_id)
  const use = licenceUse(t.tenant_id)

  const done: Record<StepId, boolean> = {
    industry: installed,
    team: team > 0,
    people: (byRole.field_officer ?? 0) > 0,
    clients: clients.length === 0 ? installed : clients.some((c) => c.count > 0),
    automations: marked.has('automations') || (installed && s.suggestions.length === 0),
    go_live: work > 0,
  }
  // The next step, and why: the first one not done, in the order the field app needs them.
  const reasons: Record<StepId, string> = {
    industry: 'Nothing works until your industry’s forms, workflow and app are published.',
    team: 'Work is assigned to members of your field team, so they come before anything is planned.',
    people: 'Your field team needs sign-ins to see their work in the field app.',
    clients: clients.length ? `Your ${clients.map((c) => c.plural_label.toLowerCase()).join(' and ')} are where the field work happens; import them so work can be planned at them.` : '',
    automations: `Automations do the routine follow-ups for you. ${automations} came with your industry; ${s.suggestions.length} more are suggested for it. Review them, then mark this step done.`,
    go_live: `Plan the first ${workObjects[0]?.work?.noun ?? 'piece of work'} and send your team their sign-in link.`,
  }
  const order: StepId[] = ['industry', 'team', 'people', 'clients', 'automations', 'go_live']
  const next = order.find((id) => !done[id]) ?? null
  return {
    company: t.name,
    industry: industry ? { id: industry.id, label: industry.label, installed } : null,
    team: { members: team, object: TEAM_OBJECT },
    people: { by_role: byRole, linked_officers: people.find((p) => p.role === 'field_officer')?.linked ?? 0 },
    licences: { plan: plan.label, limits: plan.definition.licences, used: use },
    clients,
    work: { count: work, objects: workObjects.map((o) => ({ object: o.api_name, label: o.label, plural_label: o.plural_label, noun: o.work!.noun, count: counts[o.api_name] ?? 0 })) },
    automations: { active: automations, suggested: s.suggestions.length },
    done,
    next: next ? { step: next, reason: reasons[next] } : null,
  }
}

setupRouter.get('/', (_req, res) => res.json(setupStatus()))

/** The admin has reviewed a step that has no count to show it (automations). */
setupRouter.post('/steps/:step/done', (req, res) => {
  const step = String(req.params.step)
  if (step !== 'automations') throw new PlatformError(422, 'NOT_MARKABLE', 'That step finishes by itself.')
  recordAudit('setup.step_done', { step })
  res.json(setupStatus())
})

// ---------- The field team, several at once ----------

const SIGN_IN_ROLES = ['field_officer', 'branch_manager', 'head_office', 'hr'] as const
const TeamRow = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(80),
  phone: z.string().trim().max(24).optional().default(''),
  zone: z.string().trim().max(80).optional().default(''),
  /** none: a team member work is assigned to, without a sign-in (yet). */
  role: z.enum([...SIGN_IN_ROLES, 'none']).default('field_officer'),
})
const TeamBody = z.object({ rows: z.array(TeamRow).min(1, 'Add at least one person.').max(200, 'Add at most 200 people at a time.') })

/** A first password people can read out and type: shown once, and they change it after signing in. */
export const firstPassword = () => {
  const a = 'abcdefghjkmnpqrstuvwxyz23456789'
  const b = randomBytes(10)
  const s = [...b].map((x) => a[x % a.length]).join('')
  return `${s.slice(0, 5)}-${s.slice(5)}`
}

/** A username from the name: "Priya Sharma" → priya.sharma, then priya.sharma2… (unique on the whole server). */
export function usernameFor(name: string) {
  const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '.').replace(/^\.+|\.+$/g, '').slice(0, 30) || 'member'
  const stem = base.length < 3 ? `${base}.team` : base
  for (let i = 1; i < 1000; i++) {
    const u = i === 1 ? stem : `${stem}${i}`
    if (!userByName(u)) return u
  }
  return `${stem}.${randomBytes(3).toString('hex')}`
}

/** The next free team code: T-01, T-02… (codes are unique; templates' sample team uses FO-01…). */
export function nextCode(taken: Set<string>) {
  for (let i = 1; ; i++) {
    const c = `T-${String(i).padStart(2, '0')}`
    if (!taken.has(c)) return c
  }
}

setupRouter.post('/team', async (req, res) => {
  const { snap } = latestSnapshot()
  if (!snap.objects[TEAM_OBJECT]) throw new PlatformError(409, 'INDUSTRY_FIRST', 'Set up your industry first: it brings the field team.', { remediation: 'Open Admin → Industry.' })
  const body = parse(TeamBody, req.body)
  const codes = new Set(
    (platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND object = ?').all(tenantId(), TEAM_OBJECT) as { data: string }[]).map((r) => String(JSON.parse(r.data).mw__code ?? '')),
  )
  // Accounts are added with a placeholder password; the real hashes are made on worker threads after the rows commit.
  const pending: { id: string; password: string }[] = []
  const results = body.rows.map((row, i) => {
    try {
      const made = tx(() => {
        let loginId: string | null = null
        let memberId: string | null = null
        let code: string | null = null
        const phone = row.phone ? checkContact({ phone: row.phone }, null, '').phone ?? null : null
        if (row.role === 'none' || row.role === 'field_officer') {
          code = nextCode(codes)
          const rec = createRecord(TEAM_OBJECT, { mw__name: row.name, mw__code: code, mw__phone: phone, mw__zone: row.zone || null })
          codes.add(code)
          memberId = rec.id
        }
        let signIn: { username: string; password: string; role: string } | null = null
        if (row.role !== 'none') {
          assertLicence(row.role)
          const username = usernameFor(row.name)
          const password = firstPassword()
          loginId = insertUser({ tenant: tenantId(), username, name: row.name, role: row.role, password, deferHash: true, phone, person: memberId })
          signIn = { username, password, role: row.role }
        }
        return { loginId, result: { row: i, ok: true as const, name: row.name, code, member_id: memberId, sign_in: signIn } }
      })
      if (made.loginId && made.result.sign_in) pending.push({ id: made.loginId, password: made.result.sign_in.password })
      return made.result
    } catch (e) {
      if (e instanceof PlatformError) {
        const issue = e.issues?.[0]?.message
        return { row: i, ok: false as const, name: row.name, error: issue ?? e.message, code: e.code }
      }
      throw e
    }
  })
  await finishPasswords(pending)
  const added = results.filter((r) => r.ok)
  recordAudit('setup.team_added', { members: added.map((r) => ({ name: r.name, code: r.code, username: r.sign_in?.username ?? null, role: r.sign_in?.role ?? null })), failed: results.length - added.length })
  res.status(added.length ? 201 : 200).json({ results, added: added.length, failed: results.length - added.length })
})

// ---------- Clients from a spreadsheet ----------

const ImportBody = z.object({
  /** Each row's values by field api_name, as text from the spreadsheet. A location is "lat, lng". */
  rows: z.array(z.record(z.string(), z.string().max(2000))).min(1, 'The file has no rows.').max(2000, 'Import at most 2,000 rows at a time.'),
  check: z.boolean().optional(),
})

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ')

/** dd/mm/yyyy, dd-mm-yyyy, yyyy-mm-dd and "12 Jan 2026" to yyyy-mm-dd (India writes the day first). */
export function importDate(s: string): string | null {
  const t = s.trim()
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t)
  if (m) return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`
  m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t)
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
  const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
  m = /^(\d{1,2})[\s-]([a-z]{3})[a-z]*[\s-,]+(\d{4})$/i.exec(t)
  if (m && months.includes(m[2].toLowerCase())) return `${m[3]}-${String(months.indexOf(m[2].toLowerCase()) + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`
  return null
}

export type Resolver = (f: FieldDef, raw: string) => { value: unknown } | { error: string }

/** Turn a spreadsheet cell into the value a field stores; what cannot be read is reported by name. */
export function makeResolver(snap: Snapshot): Resolver {
  const lookupCache = new Map<string, Map<string, string[]>>()
  const namesOf = (object: string) => {
    let m = lookupCache.get(object)
    if (!m) {
      m = new Map()
      const rows = platformDb().prepare('SELECT id, data FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL').all(tenantId(), object) as { id: string; data: string }[]
      for (const r of rows) {
        const data = JSON.parse(r.data) as RecordData
        // People are also found by mobile (last 10 digits) and e-mail, as other systems name them.
        const phone = typeof data.mw__phone === 'string' ? data.mw__phone.replace(/\D/g, '').slice(-10) : ''
        const email = typeof data.mw__email === 'string' ? data.mw__email : ''
        for (const k of [recordName(snap, object, { id: r.id, data }), typeof data.mw__code === 'string' ? data.mw__code : '', r.id, phone.length === 10 ? `tel${phone}` : '', email]) {
          if (!k) continue
          const key = norm(k)
          m.set(key, [...(m.get(key) ?? []), r.id])
        }
      }
      lookupCache.set(object, m)
    }
    return m
  }
  return (f, raw) => {
    const s = raw.trim()
    switch (f.datatype) {
      case 'checkbox':
        if (/^(yes|y|true|1|✓)$/i.test(s)) return { value: true }
        if (/^(no|n|false|0)$/i.test(s)) return { value: false }
        return { error: `${f.label}: “${s}” is not yes or no.` }
      case 'date': {
        const d = importDate(s)
        return d ? { value: d } : { error: `${f.label}: “${s}” is not a date (use 31/12/2026 or 2026-12-31).` }
      }
      case 'picklist': {
        const p = (f.picklist_values ?? []).find((x) => norm(x.value) === norm(s) || norm(x.label) === norm(s))
        return p ? { value: p.value } : { error: `${f.label}: “${s}” is not one of ${(f.picklist_values ?? []).map((x) => x.label).join(', ')}.` }
      }
      case 'multi_picklist': {
        const parts = s.split(/[;,]/).map((x) => x.trim()).filter(Boolean)
        const vals = parts.map((x) => (f.picklist_values ?? []).find((p) => norm(p.value) === norm(x) || norm(p.label) === norm(x))?.value)
        const bad = parts.filter((_, i) => !vals[i])
        return bad.length ? { error: `${f.label}: “${bad.join(', ')}” is not in its list.` } : { value: vals }
      }
      case 'lookup': {
        const target = f.lookup_object ?? ''
        const digits = s.replace(/\D/g, '')
        const ids = namesOf(target).get(norm(s)) ?? (/^[+\d\s()-]{10,}$/.test(s) && digits.length >= 10 ? namesOf(target).get(norm(`tel${digits.slice(-10)}`)) : undefined) ?? []
        const label = snap.objects[target]?.label.toLowerCase() ?? 'record'
        if (ids.length === 1) return { value: ids[0] }
        return { error: ids.length ? `${f.label}: more than one ${label} is called “${s}”; use its code or ID.` : `${f.label}: no ${label} called “${s}”. Add it first.` }
      }
      case 'geo_point': {
        const m = /^\s*(-?\d+(?:\.\d+)?)\s*[,;\s]\s*(-?\d+(?:\.\d+)?)\s*$/.exec(s)
        return m ? { value: { lat: Number(m[1]), lng: Number(m[2]) } } : { error: `${f.label}: “${s}” is not a latitude, longitude pair like 12.9716, 77.5946.` }
      }
      default:
        return { value: s }
    }
  }
}

class CheckOnly extends Error {}

setupRouter.post('/import/:object', (req, res) => {
  const object = String(req.params.object)
  const { snap } = latestSnapshot()
  const o = snap.objects[object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', 'No such record type.')
  const body = parse(ImportBody, req.body)
  const fields = new Map(fieldsOf(snap, object).map((f) => [f.api_name, f]))
  const resolve = makeResolver(snap)
  const actor = `system:import:${currentActor().id}`
  type Result = { row: number; ok: boolean; id?: string; errors?: string[] }
  const results: Result[] = []
  const run = () => {
    body.rows.forEach((cells, i) => {
      const data: RecordData = {}
      const errors: string[] = []
      for (const [api, raw] of Object.entries(cells)) {
        const f = fields.get(api)
        if (!f) {
          errors.push(`“${api}” is not a field of ${o.label}.`)
          continue
        }
        if (isBlank(raw)) continue
        const r = resolve(f, raw)
        if ('error' in r) errors.push(r.error)
        else data[api] = r.value as RecordData[string]
      }
      if (errors.length) return void results.push({ row: i, ok: false, errors })
      try {
        results.push({ row: i, ok: true, id: createRecord(object, data, undefined, actor).id })
      } catch (e) {
        if (!(e instanceof PlatformError)) throw e
        const issues = e.issues
        results.push({ row: i, ok: false, errors: issues?.length ? issues.map((x) => x.message) : [e.message] })
      }
    })
    if (body.check) throw new CheckOnly()
  }
  try {
    tx(run)
  } catch (e) {
    if (!(e instanceof CheckOnly)) throw e
  }
  const saved = results.filter((r) => r.ok).length
  if (!body.check) recordAudit('setup.records_imported', { object, imported: saved, failed: results.length - saved })
  res.json({ object, checked_only: !!body.check, ok: saved, failed: results.length - saved, results: results.map((r) => (body.check && r.ok ? { row: r.row, ok: true } : r)) })
})
