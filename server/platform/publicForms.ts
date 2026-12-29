/**
 * Public forms: a link anyone can open without signing in (an enquiry form on a website, a QR code at a shop
 * counter) that creates one record of a chosen type. The admin picks the record type, the questions, values set
 * on every answer (Source = Website), the texts, a daily limit and who is told.
 *
 * Spam protection, all on this server (no third-party CAPTCHA, nothing to sign up for):
 * 1. A hidden trap field people never see. Bots that fill it get a normal "thank you", and nothing is saved.
 * 2. A signed, single-use token from the page: an answer sent in under PUBLIC_FORM_MIN_SECONDS (3 s) or after two
 *    hours is refused, and a token cannot be used twice.
 * 3. A small proof of work (shared/proofOfWork.ts) the browser solves while the person types, about a second.
 * 4. Limits: per network per form (5 an hour), per network for anything refused (20 an hour), per form per day
 *    (the admin's limit) and per organisation per day (2,000).
 * 5. At most 2 web links in all the answers.
 * 6. The same answers to the same form within a day are taken once.
 * Every answer, taken or refused, is kept in a log the admin can read (network addresses only as a keyed hash).
 *
 * Only the chosen questions are shown or accepted. Lookups, map points, photos, signatures, line items and
 * calculated fields are never asked, so a stranger cannot read or link the organisation's other records.
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Router, type Request } from 'express'
import { z } from 'zod/v4'
import { fieldsOf, isCalculated, WORKFLOW_ROLES, workflowOf, type FieldDef, type Snapshot } from '../../shared/metadata.ts'
import { powOk } from '../../shared/proofOfWork.ts'
import { coerceValue, isBlank, type RecordData, type RecordIssue } from '../../shared/records.ts'
import { actorStore, currentActor, newId, nowIso, platformDb, SYSTEM_ACTOR, tenantId } from './db.ts'
import { createRecord } from './data.ts'
import { deliver, usersWithRole } from './notifications.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'

export const ASKABLE = new Set(['text', 'long_text', 'number', 'currency', 'percent', 'checkbox', 'date', 'datetime', 'picklist', 'multi_picklist', 'phone', 'email', 'url'])
const MAX_AGE_MS = 2 * 3_600_000
const PER_NETWORK_HOUR = 5
const REFUSED_PER_NETWORK_HOUR = 20
const PER_ORG_DAY = 2000
const MAX_LINKS = 2
export const powBits = () => Math.min(Math.max(Number(process.env.PUBLIC_FORM_POW_BITS ?? 16) || 0, 0), 24)
const minFillMs = () => Math.max(Number(process.env.PUBLIC_FORM_MIN_SECONDS ?? 3) || 0, 0) * 1000

// ---------- Keys and tokens ----------

function serverKey(): Buffer {
  const d = platformDb()
  const row = d.prepare("SELECT value FROM server_setting WHERE name = 'public_form_key'").get() as { value: string } | undefined
  if (row) return Buffer.from(row.value, 'base64url')
  const made = randomBytes(32)
  d.prepare("INSERT OR IGNORE INTO server_setting (name, value) VALUES ('public_form_key', ?)").run(made.toString('base64url'))
  return Buffer.from((d.prepare("SELECT value FROM server_setting WHERE name = 'public_form_key'").get() as { value: string }).value, 'base64url')
}
const mac = (s: string) => createHmac('sha256', serverKey()).update(s).digest().subarray(0, 18).toString('base64url')
const ipHash = (req: Request) => mac(`ip:${req.ip ?? ''}`).slice(0, 22)

/** A challenge for one page view: form, token id, issued time; signed so it cannot be made up or changed. */
export function issueToken(formId: string, now = Date.now()): string {
  const body = `${formId}.${randomBytes(9).toString('base64url')}.${now.toString(36)}`
  return `${body}.${mac(body)}`
}
type Token = { formId: string; tokenId: string; issued: number }
function readToken(token: string): Token | null {
  const parts = token.split('.')
  if (parts.length !== 4) return null
  const body = parts.slice(0, 3).join('.')
  const a = Buffer.from(parts[3])
  const b = Buffer.from(mac(body))
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  const issued = parseInt(parts[2], 36)
  return Number.isFinite(issued) ? { formId: parts[0], tokenId: parts[1], issued } : null
}

// ---------- The admin's settings ----------

const Api = z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}$/)
export const PublicFormBody = z.object({
  label: z.string().trim().min(2, 'Name the form (at least 2 characters).').max(80),
  object: Api,
  fields: z.array(z.object({ field: Api, required: z.boolean().optional() })).min(1, 'Choose at least one question.').max(30, 'At most 30 questions.'),
  defaults: z.record(Api, z.unknown()).default({}),
  title: z.string().trim().min(2, 'Give the page a heading.').max(120),
  intro: z.string().trim().max(1000).optional(),
  thank_you: z.string().trim().max(500).optional(),
  consent_text: z.string().trim().max(500).optional(),
  daily_limit: z.number().int().min(1).max(1000).default(100),
  notify_roles: z.array(z.enum(WORKFLOW_ROLES)).max(5).default(['org_admin']),
})
type Body = z.infer<typeof PublicFormBody>

type Row = {
  form_id: string; tenant_id: string; label: string; object: string; fields: string; defaults: string; title: string; intro: string | null
  thank_you: string | null; consent_text: string | null; daily_limit: number; notify_roles: string; status: 'live' | 'paused' | 'closed'
  created_by: string; created_at: string; updated_at: string
}
type FieldPick = { field: string; required?: boolean }

type Issue = { path: string; code: string; message: string }
const issue = (path: string, message: string, code = 'INVALID'): Issue => ({ path, code, message })
const fromRecord = (i: RecordIssue, path: string): Issue => ({ path, code: i.code, message: i.message })

/** Check the settings against the published record type. Throws 422 with every problem. Returns the defaults as stored. */
function checkSettings(snap: Snapshot, b: Body): RecordData {
  const issues: Issue[] = []
  const o = snap.objects[b.object]
  if (!o) throw new PlatformError(422, 'VALIDATION_FAILED', `There is no published record type ${b.object}.`, { issues: [issue('object', 'Choose a published record type.')] })
  const fields = fieldsOf(snap, b.object)
  const byName = new Map(fields.map((f) => [f.api_name, f]))
  const wf = workflowOf(snap, b.object)
  const asked = new Set<string>()
  b.fields.forEach((p, i) => {
    const f = byName.get(p.field)
    if (!f) return issues.push(issue(`fields.${i}`, `${p.field} is not a field of ${o.label}.`))
    if (asked.has(p.field)) return issues.push(issue(`fields.${i}`, `${f.label} is asked twice.`))
    asked.add(p.field)
    if (!ASKABLE.has(f.datatype) || f.fill_from) issues.push(issue(`fields.${i}`, `${f.label} cannot be asked on a public form (${f.fill_from ? 'it is copied from a linked record' : f.datatype.replace('_', ' ')}).`, 'NOT_ASKABLE'))
    if (wf && f.api_name === wf.state_field) issues.push(issue(`fields.${i}`, `${f.label} is the workflow’s status; new answers start at “${wf.initial_state}”.`, 'NOT_ASKABLE'))
  })
  const defaults: RecordData = {}
  for (const [k, v] of Object.entries(b.defaults)) {
    const f = byName.get(k)
    if (!f) { issues.push(issue(`defaults.${k}`, `${k} is not a field of ${o.label}.`)); continue }
    if (asked.has(k)) { issues.push(issue(`defaults.${k}`, `${f.label} is asked on the form, so it cannot also be fixed.`)); continue }
    if (isCalculated(f) || f.fill_from || (wf && k === wf.state_field)) { issues.push(issue(`defaults.${k}`, `${f.label} is worked out by MITHRA and cannot be fixed here.`)); continue }
    if (isBlank(v)) continue
    const c = coerceValue(f, v)
    if ('issue' in c) issues.push(fromRecord(c.issue, `defaults.${k}`))
    else defaults[k] = c.value
  }
  // Everything the record type needs must be asked or fixed, or no answer could ever be saved.
  for (const f of fields) {
    if (!f.required || f.default !== undefined || isCalculated(f) || f.fill_from || (wf && f.api_name === wf.state_field)) continue
    if (!asked.has(f.api_name) && isBlank(defaults[f.api_name])) issues.push(issue('fields', `${f.label} is needed for every ${o.label.toLowerCase()}: ask it, or set a value every answer gets.`, 'REQUIRED_NOT_ON_FORM'))
  }
  if (issues.length) throw new PlatformError(422, 'VALIDATION_FAILED', issues[0].message, { issues })
  return defaults
}

const linkFor = (id: string) => `${(process.env.PUBLIC_URL ?? '').replace(/\/+$/, '')}/f/${id}`

function view(r: Row) {
  const d = platformDb()
  const since = new Date(Date.now() - 86_400_000).toISOString()
  const counts = d.prepare("SELECT SUM(outcome = 'accepted') AS taken, SUM(outcome = 'blocked') AS blocked, MAX(CASE WHEN outcome = 'accepted' THEN created_at END) AS last FROM public_form_answer WHERE form_id = ? AND created_at >= ?").get(r.form_id, since) as { taken: number | null; blocked: number | null; last: string | null }
  const total = (d.prepare("SELECT COUNT(*) AS n FROM public_form_answer WHERE form_id = ? AND outcome = 'accepted'").get(r.form_id) as { n: number }).n
  return {
    id: r.form_id, label: r.label, object: r.object, fields: JSON.parse(r.fields) as FieldPick[], defaults: JSON.parse(r.defaults) as RecordData,
    title: r.title, intro: r.intro, thank_you: r.thank_you, consent_text: r.consent_text, daily_limit: r.daily_limit,
    notify_roles: JSON.parse(r.notify_roles) as string[], status: r.status, created_at: r.created_at, updated_at: r.updated_at,
    link: linkFor(r.form_id), link_is_relative: !process.env.PUBLIC_URL,
    last_day: { taken: counts.taken ?? 0, blocked: counts.blocked ?? 0 }, taken_in_all: total, last_taken_at: counts.last,
  }
}

const rowOf = (id: string) => {
  const r = platformDb().prepare("SELECT * FROM public_form WHERE form_id = ? AND tenant_id = ? AND status <> 'closed'").get(id, tenantId()) as Row | undefined
  if (!r) throw new PlatformError(404, 'FORM_NOT_FOUND', 'No such public form, or it was closed.')
  return r
}

export function listPublicForms() {
  const rows = platformDb().prepare("SELECT * FROM public_form WHERE tenant_id = ? AND status <> 'closed' ORDER BY created_at DESC").all(tenantId()) as Row[]
  return { forms: rows.map(view), protection: { proof_of_work_bits: powBits(), min_seconds: minFillMs() / 1000, per_network_hour: PER_NETWORK_HOUR, max_links: MAX_LINKS }, public_url_set: !!process.env.PUBLIC_URL }
}

export function createPublicForm(raw: unknown) {
  const b = parseBody(raw)
  const defaults = checkSettings(latestSnapshot().snap, b)
  // The id is the link: long and random, so forms cannot be found by guessing.
  const id = `pf_${randomBytes(12).toString('base64url')}`
  const now = nowIso()
  platformDb()
    .prepare('INSERT INTO public_form (form_id, tenant_id, label, object, fields, defaults, title, intro, thank_you, consent_text, daily_limit, notify_roles, status, created_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(id, tenantId(), b.label, b.object, JSON.stringify(b.fields), JSON.stringify(defaults), b.title, b.intro || null, b.thank_you || null, b.consent_text || null, b.daily_limit, JSON.stringify(b.notify_roles), 'live', currentActor().id, now, now)
  recordAudit('public_form.created', { id, label: b.label, object: b.object, fields: b.fields.map((f) => f.field) })
  return { form: view(rowOf(id)) }
}

export function updatePublicForm(id: string, raw: unknown) {
  const cur = rowOf(id)
  const patch = z.object({ status: z.enum(['live', 'paused']).optional() }).passthrough().parse(raw ?? {})
  let next: Row = cur
  if (Object.keys(patch).some((k) => k !== 'status')) {
    const merged = { ...view(cur), ...(raw as object) }
    const b = parseBody({ label: merged.label, object: cur.object, fields: merged.fields, defaults: merged.defaults, title: merged.title, intro: merged.intro ?? undefined, thank_you: merged.thank_you ?? undefined, consent_text: merged.consent_text ?? undefined, daily_limit: merged.daily_limit, notify_roles: merged.notify_roles })
    const defaults = checkSettings(latestSnapshot().snap, b)
    next = { ...cur, label: b.label, fields: JSON.stringify(b.fields), defaults: JSON.stringify(defaults), title: b.title, intro: b.intro || null, thank_you: b.thank_you || null, consent_text: b.consent_text || null, daily_limit: b.daily_limit, notify_roles: JSON.stringify(b.notify_roles) }
  }
  if (patch.status) next = { ...next, status: patch.status }
  platformDb()
    .prepare('UPDATE public_form SET label = ?, fields = ?, defaults = ?, title = ?, intro = ?, thank_you = ?, consent_text = ?, daily_limit = ?, notify_roles = ?, status = ?, updated_at = ? WHERE form_id = ?')
    .run(next.label, next.fields, next.defaults, next.title, next.intro, next.thank_you, next.consent_text, next.daily_limit, next.notify_roles, next.status, nowIso(), id)
  recordAudit(patch.status && patch.status !== cur.status ? (patch.status === 'paused' ? 'public_form.paused' : 'public_form.resumed') : 'public_form.changed', { id, label: next.label })
  return { form: view(rowOf(id)) }
}

/** Close for good: the link stops working. The answers already taken stay as records. */
export function closePublicForm(id: string) {
  const cur = rowOf(id)
  platformDb().prepare("UPDATE public_form SET status = 'closed', updated_at = ? WHERE form_id = ?").run(nowIso(), id)
  recordAudit('public_form.closed', { id, label: cur.label })
}

export function publicFormAnswers(id: string) {
  rowOf(id)
  const rows = platformDb().prepare('SELECT outcome, reason, record_id, created_at FROM public_form_answer WHERE form_id = ? ORDER BY created_at DESC LIMIT 100').all(id) as { outcome: string; reason: string | null; record_id: string | null; created_at: string }[]
  return { answers: rows }
}

function parseBody(raw: unknown): Body {
  const r = PublicFormBody.safeParse(raw)
  if (!r.success) throw new PlatformError(422, 'VALIDATION_FAILED', r.error.issues[0]?.message ?? 'Check the form.', { issues: r.error.issues.map((i) => issue(i.path.join('.'), i.message)) })
  return r.data
}

// ---------- The public side ----------

/** The form as a stranger sees it: only what they are asked, nothing else about the organisation's data. */
function liveForm(id: string): { r: Row; org: string } {
  const r = /^pf_[A-Za-z0-9_-]{16}$/.test(id) ? (platformDb().prepare('SELECT * FROM public_form WHERE form_id = ?').get(id) as Row | undefined) : undefined
  if (!r || r.status === 'closed') throw new PlatformError(404, 'FORM_NOT_FOUND', 'This form does not exist or is closed.')
  const t = platformDb().prepare('SELECT name, status FROM tenant WHERE tenant_id = ?').get(r.tenant_id) as { name: string; status: string } | undefined
  if (r.status === 'paused' || (t && t.status !== 'active' && t.status !== 'trial')) throw new PlatformError(410, 'FORM_PAUSED', 'This form is not taking answers just now.', { remediation: 'Please try again later.' })
  return { r, org: t?.name ?? '' }
}

const asTenantForm = <T>(r: Row, fn: () => T): T => actorStore.run({ ...SYSTEM_ACTOR, id: `form:${r.form_id}`, name: `Web form: ${r.label}`, tenant_id: r.tenant_id }, fn)

function questions(r: Row): { f: FieldDef; required: boolean }[] {
  const byName = new Map(asTenantForm(r, () => fieldsOf(latestSnapshot().snap, r.object)).map((f) => [f.api_name, f]))
  return (JSON.parse(r.fields) as FieldPick[]).flatMap((p) => {
    const f = byName.get(p.field)
    return f && ASKABLE.has(f.datatype) && !f.fill_from ? [{ f, required: !!(p.required || f.required) }] : []
  })
}

export function publicFormPage(id: string) {
  const { r, org } = liveForm(id)
  return {
    form: {
      title: r.title, intro: r.intro, consent_text: r.consent_text, organisation: org,
      fields: questions(r).map(({ f, required }) => ({
        api_name: f.api_name, label: f.label, datatype: f.datatype, required, help_text: f.help_text ?? null,
        picklist_values: f.picklist_values?.map((v) => ({ value: v.value, label: v.label })) ?? null,
        constraints: f.constraints ?? {},
      })),
    },
    challenge: { token: issueToken(r.form_id), bits: powBits() },
  }
}

const SubmitBody = z.object({
  token: z.string().max(200),
  nonce: z.number().int().min(0).max(2 ** 40),
  answers: z.record(z.string(), z.unknown()),
  consent: z.boolean().optional(),
  website: z.string().max(500).optional(), // the trap
})

const LINK = /\b(?:https?:\/\/|www\.)/gi
const countLinks = (data: RecordData) => Object.values(data).reduce<number>((n, v) => n + (typeof v === 'string' ? (v.match(LINK)?.length ?? 0) : 0), 0)
const contentHash = (formId: string, data: RecordData) => mac(`${formId}:${JSON.stringify(Object.keys(data).sort().map((k) => [k, typeof data[k] === 'string' ? (data[k] as string).trim().toLowerCase() : data[k]]))}`)

type Outcome = 'accepted' | 'blocked' | 'duplicate'
function log(r: Row, outcome: Outcome, reason: string | null, req: Request, extra: { token_id?: string; record_id?: string | null; content?: string } = {}) {
  platformDb()
    .prepare('INSERT INTO public_form_answer (answer_id, tenant_id, form_id, token_id, outcome, reason, record_id, ip_hash, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(newId('pfa'), r.tenant_id, r.form_id, extra.token_id ?? null, outcome, reason, extra.record_id ?? null, ipHash(req), extra.content ?? null, nowIso())
}
const count = (sql: string, ...args: unknown[]) => (platformDb().prepare(sql).get(...(args as never[])) as { n: number }).n
const tooMany = (msg: string) => new PlatformError(429, 'TOO_MANY_ANSWERS', msg, { remediation: 'Please try again later.' })

export function submitPublicForm(id: string, raw: unknown, req: Request) {
  const { r } = liveForm(id)
  const thanks = r.thank_you || 'Thank you. We have your details and will be in touch.'
  const body = SubmitBody.safeParse(raw)
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'The form could not be read. Reload the page and try again.')
  const b = body.data
  const hour = new Date(Date.now() - 3_600_000).toISOString()
  const day = new Date(Date.now() - 86_400_000).toISOString()
  const ip = ipHash(req)
  if (count("SELECT COUNT(*) AS n FROM public_form_answer WHERE ip_hash = ? AND outcome = 'blocked' AND created_at >= ?", ip, hour) >= REFUSED_PER_NETWORK_HOUR) throw tooMany('Too many answers from this network.')

  // 1. The trap: a person never sees it. Look as if it worked, save nothing.
  if (b.website?.trim()) {
    log(r, 'blocked', 'trap field filled', req)
    return { ok: true, message: thanks, reference: null }
  }
  // 2. The signed token: this form, not too fast, not too old, never twice.
  const t = readToken(b.token)
  if (!t || t.formId !== r.form_id) {
    log(r, 'blocked', 'token not valid', req)
    throw new PlatformError(400, 'CHALLENGE_EXPIRED', 'This page needs reloading. Your answers are kept: press Send again.')
  }
  const age = Date.now() - t.issued
  if (age > MAX_AGE_MS) throw new PlatformError(400, 'CHALLENGE_EXPIRED', 'This page was open a long time. Your answers are kept: press Send again.')
  if (age < minFillMs()) {
    log(r, 'blocked', 'sent too fast', req, { token_id: t.tokenId })
    throw new PlatformError(400, 'CHALLENGE_TOO_FAST', 'That was very quick. Check your answers, then press Send again.')
  }
  if (count('SELECT COUNT(*) AS n FROM public_form_answer WHERE token_id = ?', t.tokenId) > 0) throw new PlatformError(400, 'CHALLENGE_USED', 'This page was already sent. Reload it to send another answer.')
  // 3. The proof of work.
  if (!powOk(b.token, b.nonce, powBits())) {
    log(r, 'blocked', 'proof of work missing', req, { token_id: t.tokenId })
    throw new PlatformError(400, 'CHALLENGE_UNSOLVED', 'The page’s check did not finish. Wait a moment, then press Send again.')
  }
  // 4. Limits.
  if (count("SELECT COUNT(*) AS n FROM public_form_answer WHERE form_id = ? AND ip_hash = ? AND outcome IN ('accepted', 'duplicate') AND created_at >= ?", r.form_id, ip, hour) >= PER_NETWORK_HOUR) throw tooMany('You have sent this form several times in the last hour.')
  if (count("SELECT COUNT(*) AS n FROM public_form_answer WHERE form_id = ? AND outcome = 'accepted' AND created_at >= ?", r.form_id, day) >= r.daily_limit) throw tooMany('This form has had all the answers it takes today.')
  if (count("SELECT COUNT(*) AS n FROM public_form_answer WHERE tenant_id = ? AND outcome = 'accepted' AND created_at >= ?", r.tenant_id, day) >= PER_ORG_DAY) throw tooMany('This organisation’s forms have had all the answers they take today.')

  // 5. The answers: only the questions asked, checked like any record.
  const qs = questions(r)
  const issues: Issue[] = []
  const answers: RecordData = {}
  for (const { f, required } of qs) {
    const v = b.answers[f.api_name]
    if (isBlank(v)) {
      if (required) issues.push(issue(f.api_name, `${f.label} is needed.`, 'REQUIRED'))
      continue
    }
    const c = coerceValue(f, v)
    if ('issue' in c) issues.push(fromRecord(c.issue, f.api_name))
    else answers[f.api_name] = c.value
  }
  if (r.consent_text && b.consent !== true) issues.push(issue('consent', 'Tick the box to agree before sending.', 'REQUIRED'))
  if (issues.length) throw new PlatformError(422, 'VALIDATION_FAILED', issues[0].message, { issues })
  if (countLinks(answers) > MAX_LINKS) {
    log(r, 'blocked', 'too many web links', req, { token_id: t.tokenId })
    throw new PlatformError(422, 'TOO_MANY_LINKS', `Please keep web links out of your answers (at most ${MAX_LINKS}).`)
  }
  // 6. The same answers again within a day: taken once.
  const hash = contentHash(r.form_id, answers)
  const dup = platformDb().prepare("SELECT record_id FROM public_form_answer WHERE form_id = ? AND content_hash = ? AND outcome = 'accepted' AND created_at >= ?").get(r.form_id, hash, day) as { record_id: string } | undefined
  if (dup) {
    log(r, 'duplicate', 'same answers again', req, { token_id: t.tokenId, record_id: dup.record_id, content: hash })
    return { ok: true, message: thanks, reference: dup.record_id }
  }

  const data = { ...(JSON.parse(r.defaults) as RecordData), ...answers }
  let recordId: string
  try {
    recordId = asTenantForm(r, () => createRecord(r.object, data)).id
  } catch (e) {
    if (e instanceof PlatformError && e.status === 422) {
      // A rule of the record type, or a question the form does not ask: say what is wrong where we can.
      const own = (e.issues ?? []).filter((i) => qs.some((q) => q.f.api_name === i.path))
      if (own.length) throw new PlatformError(422, 'VALIDATION_FAILED', own[0].message, { issues: own })
      log(r, 'blocked', `form needs updating: ${e.message}`.slice(0, 300), req, { token_id: t.tokenId })
      throw new PlatformError(422, 'FORM_NEEDS_UPDATE', 'This form cannot take answers until its owner updates it. Please try again later.')
    }
    throw e
  }
  log(r, 'accepted', null, req, { token_id: t.tokenId, record_id: recordId, content: hash })
  asTenantForm(r, () => {
    const roles = (JSON.parse(r.notify_roles) as (typeof WORKFLOW_ROLES)[number][]).filter((x) => (WORKFLOW_ROLES as readonly string[]).includes(x))
    const name = qs.map((q) => answers[q.f.api_name]).find((v) => typeof v === 'string' && v.trim())
    if (roles.length) deliver(usersWithRole(roles, ''), { title: `New answer: ${r.label}`, body: `${name ? `${String(name).slice(0, 80)} sent` : 'Someone sent'} the web form “${r.label}”.`, urgency: 'normal', source: 'system:public_form', object: r.object, record_id: recordId })
  })
  return { ok: true, message: thanks, reference: recordId }
}

// Per network, a few page views and sends a minute: enough for a person, little use to a script.
const window = new Map<string, { minute: number; n: number }>()
function slowDown(req: Request) {
  const key = req.ip ?? ''
  const minute = Math.floor(Date.now() / 60_000)
  const w = window.get(key)
  const n = w && w.minute === minute ? w.n + 1 : 1
  window.set(key, { minute, n })
  if (window.size > 10_000) window.clear()
  if (n > 30) throw tooMany('Too many requests from this network. Wait a minute.')
}
export const resetPublicFormRate = () => window.clear()

/** Open routes (no sign-in): GET the form and a challenge; POST the answers. */
export const publicFormRouter = Router()
publicFormRouter.get('/:id', (req, res) => {
  slowDown(req)
  res.set('Cache-Control', 'no-store')
  res.json(publicFormPage(String(req.params.id)))
})
publicFormRouter.post('/:id', (req, res) => {
  slowDown(req)
  res.status(201).json(submitPublicForm(String(req.params.id), req.body, req))
})
