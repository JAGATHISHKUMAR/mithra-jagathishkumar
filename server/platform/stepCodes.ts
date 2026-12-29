/**
 * A step confirmed by the customer: a 6-digit code goes by SMS to the mobile number on the customer's own record, and
 * the step runs only with that code (a job is closed when the customer reads it out). A transition asks for it with
 * `code_check`.
 *
 * - The number always comes from the record the step names (work order, its asset, the asset's customer), never from
 *   the person closing the job, who sees it masked. A number of the organisation's own people does not count, and
 *   neither does one that the same person put on the customer's record.
 * - A code works for one record, one step and one number, once, for ten minutes, with five tries. Only its hash is
 *   kept. A new code replaces the one before.
 * - When no code can be sent (no SMS on the server, no number, a customer who is away) nothing pretends otherwise:
 *   the roles in `waive_roles` can run the step without one, with a reason, and the history says so.
 */
import { createHash, randomInt, timingSafeEqual } from 'node:crypto'
import { fieldOf, TEAM_OBJECT, type WorkflowTransition } from '../../shared/metadata.ts'
import { recordName, type RecordData } from '../../shared/records.ts'
import { dltRequired, providerOf, sendSms } from './channels.ts'
import { isOptedOut } from './customerMessages.ts'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { maskPhone, normalisePhone } from './identity.ts'
import { latestSnapshot, PlatformError } from './registry.ts'

export const CODE_TTL_MS = 10 * 60_000
export const CODE_ATTEMPTS = 5
export const CODE_RESEND_S = 30
const WINDOW_MS = 15 * 60_000
const PER_RECORD = 4
const PER_NUMBER = 12
const PER_SENDER = 30

type Rec = { id: string; data: RecordData }
type Step = Pick<WorkflowTransition, 'api_name' | 'label' | 'code_check'>
type Target = { phone: string; problem: null } | { phone: string | null; problem: string }

/** Codes the `log` provider "sent", for tests in the same process. Never filled by a real SMS provider. */
const testOutbox = new Map<string, string>()
export const lastStepCode = (recordId: string) => testOutbox.get(recordId) ?? null

const hash = (codeId: string, code: string) => createHash('sha256').update(`${codeId}:${code}`).digest('hex')
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)

/** Whether the person may run the step without the customer's code (always with a reason). */
export const mayWaive = (t: Step) => ((t.code_check?.waive_roles ?? []) as string[]).includes(currentActor().role)

/** Who last put a value in a field of a record: from its history, or whoever made the record. */
function setBy(recordId: string, field: string, createdBy: string): string {
  const rows = platformDb().prepare("SELECT action, changes, actor FROM rec_history WHERE tenant_id = ? AND record_id = ? AND action IN ('update', 'transition') ORDER BY history_id DESC LIMIT 500").all(tenantId(), recordId) as { action: string; changes: string | null; actor: string }[]
  // Without field history, the last person who saved the record is the best that is known.
  for (const r of rows) if (r.changes === null || field in (JSON.parse(r.changes) as object)) return r.actor
  return createdBy
}

function isStaffNumber(phone: string): boolean {
  const d = platformDb()
  if (d.prepare('SELECT 1 FROM app_user WHERE tenant_id = ? AND phone = ? LIMIT 1').get(tenantId(), phone)) return true
  const team = d.prepare("SELECT json_extract(data, '$.mw__phone') AS phone FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL").all(tenantId(), TEAM_OBJECT) as { phone: unknown }[]
  return team.some((m) => typeof m.phone === 'string' && normalisePhone(m.phone) === phone)
}

/** The customer's number for this step, or why there is none to use. */
function target(object: string, r: Rec, t: Step): Target {
  const { snap } = latestSnapshot()
  const d = platformDb()
  const path = t.code_check!.phone.split('.')
  let holder = { object, id: r.id, data: r.data, created_by: '' }
  const labelOf = (o: string) => lower(snap.objects[o]?.label ?? 'record')
  for (const hop of path.slice(0, -1)) {
    const f = fieldOf(snap, holder.object, hop)
    const id = holder.data[hop]
    const row = f?.lookup_object && typeof id === 'string'
      ? (d.prepare('SELECT object, id, data, created_by FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), id) as { object: string; id: string; data: string; created_by: string } | undefined)
      : undefined
    if (!row) return { phone: null, problem: `The ${labelOf(holder.object)} has no ${lower(f?.label ?? 'customer')} on it, so there is no number to send the customer’s code to.` }
    holder = { object: row.object, id: row.id, data: JSON.parse(row.data) as RecordData, created_by: row.created_by }
  }
  const field = path.at(-1)!
  const raw = holder.data[field]
  const who = holder.id === r.id ? 'This record' : `The ${labelOf(holder.object)} “${recordName(snap, holder.object, holder)}”`
  if (typeof raw !== 'string' || !raw.trim()) return { phone: null, problem: `${who} has no mobile number, so the customer’s code cannot be sent.` }
  const phone = normalisePhone(raw)
  if (!phone) return { phone: null, problem: `${who} has a number that cannot receive an SMS. Correct it first.` }
  if (isStaffNumber(phone)) return { phone, problem: `${who} has the mobile number of one of your own people, not the customer’s. Correct it first.` }
  const me = currentActor()
  if (!mayWaive(t) && holder.id !== r.id && setBy(holder.id, field, holder.created_by) === me.id) return { phone, problem: `You entered this customer’s mobile number yourself, so a code sent to it proves nothing.` }
  if (d.prepare('SELECT 1 FROM sandbox WHERE tenant_id = ?').get(tenantId())) return { phone, problem: 'This is the sandbox, which never messages customers.' }
  if (!providerOf('sms')) return { phone, problem: 'SMS is not set up on this server, so the customer’s code cannot be sent.' }
  if (dltRequired(phone) && !registeredText()) return { phone, problem: 'The SMS text for customer codes is not registered on this server yet (SMS_JOB_CODE_TEXT), so the code cannot be sent.' }
  if (isOptedOut(phone)) return { phone, problem: 'This customer asked not to receive messages, so the code cannot be sent.' }
  return { phone, problem: null }
}

const ASK_MANAGER = 'Ask your manager: they can do it without the code, with a reason.'

/** What the screen shows for a step that needs the customer's code. */
export function codeCheckView(object: string, r: Rec, t: Step) {
  if (!t.code_check) return null
  const { phone, problem } = target(object, r, t)
  return { phone: phone && maskPhone(phone), problem, can_waive: mayWaive(t) }
}
/** Why the person cannot run the step at all: no code can be sent and they may not go without one. */
export const codeBlocks = (v: ReturnType<typeof codeCheckView>, t: Step) => (v?.problem && !v.can_waive ? `${v.problem}${t.code_check?.waive_roles?.length ? ` ${ASK_MANAGER}` : ''}` : null)

/** A DLT-registered text for these codes, with {code}, {org} and {job} where the values go. */
const registeredText = () => {
  const t = (process.env.SMS_JOB_CODE_TEXT ?? '').trim()
  return t.includes('{code}') ? t : null
}

function textFor(object: string, r: Rec, t: Step, code: string) {
  const { snap } = latestSnapshot()
  const org = (platformDb().prepare('SELECT name FROM tenant WHERE tenant_id = ?').get(tenantId()) as { name: string } | undefined)?.name ?? 'your service company'
  // The title is typed by staff: no links or line breaks in a message that carries a code.
  const title = recordName(snap, object, r).replace(/https?:\S*|www\.\S*/gi, '').replace(/[^\p{L}\p{N} .,()&/-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 50)
  const shape = registeredText() ?? '{code} is the code to confirm "{job}" with {org}. Give it only if you agree the work is done. It expires in 10 minutes.'
  const fill: Record<string, string> = { code, org: org.slice(0, 40), job: title || t.label }
  return shape.replace(/\{(code|org|job)\}/g, (_, k: string) => fill[k])
}

/** Send the customer a new code for this step. */
export async function sendCode(object: string, r: Rec, t: Step) {
  const to = target(object, r, t)
  if (to.problem !== null) throw new PlatformError(409, 'CODE_NOT_POSSIBLE', to.problem, { remediation: mayWaive(t) ? 'You can go on without the code: say why.' : ASK_MANAGER })
  const d = platformDb()
  const me = currentActor()
  const now = Date.now()
  const since = new Date(now - WINDOW_MS).toISOString()
  const last = d.prepare('SELECT created_at FROM wf_code WHERE tenant_id = ? AND record_id = ? ORDER BY created_at DESC LIMIT 1').get(tenantId(), r.id) as { created_at: string } | undefined
  const wait = last ? Math.ceil(CODE_RESEND_S - (now - Date.parse(last.created_at)) / 1000) : 0
  if (wait > 0) throw new PlatformError(429, 'TOO_SOON', `Wait ${wait} seconds before sending another code.`)
  const count = (col: 'record_id' | 'phone' | 'sent_by', v: string) => (d.prepare(`SELECT COUNT(*) AS n FROM wf_code WHERE tenant_id = ? AND ${col} = ? AND created_at > ?`).get(tenantId(), v, since) as { n: number }).n
  if (count('record_id', r.id) >= PER_RECORD || count('phone', to.phone) >= PER_NUMBER || count('sent_by', me.id) >= PER_SENDER)
    throw new PlatformError(429, 'TOO_MANY_CODES', 'Too many codes were sent. Try again in 15 minutes.', { remediation: mayWaive(t) ? 'Or go on without the code: say why.' : undefined })
  const codeId = newId('cod')
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
  const at = new Date(now).toISOString()
  const expires = new Date(now + CODE_TTL_MS).toISOString()
  d.prepare('UPDATE wf_code SET closed_at = ? WHERE tenant_id = ? AND record_id = ? AND transition = ? AND used_at IS NULL AND closed_at IS NULL').run(at, tenantId(), r.id, t.api_name)
  d.prepare('INSERT INTO wf_code (code_id, tenant_id, object, record_id, transition, phone, code_hash, sent_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(codeId, tenantId(), object, r.id, t.api_name, to.phone, hash(codeId, code), me.id, at, expires)
  // Codes that were never used are no use to anyone after a day.
  d.prepare('DELETE FROM wf_code WHERE used_at IS NULL AND expires_at < ?').run(new Date(now - 24 * 3_600_000).toISOString())
  const test = providerOf('sms') === 'log'
  if (test) {
    testOutbox.set(r.id, code)
    console.log(`[customer code, test delivery] ${maskPhone(to.phone)} for ${r.id}: ${code}`)
  } else {
    try {
      await sendSms(to.phone, textFor(object, r, t, code))
    } catch {
      d.prepare('UPDATE wf_code SET closed_at = ? WHERE code_id = ?').run(nowIso(), codeId)
      throw new PlatformError(502, 'SMS_FAILED', 'The code could not be sent.', { remediation: 'Check the customer’s number and try again in a minute.' })
    }
  }
  return { phone: maskPhone(to.phone), expires_at: expires, resend_after_s: CODE_RESEND_S, test_delivery: test }
}

const issue = (status: number, code: string, message: string, remediation?: string) => new PlatformError(status, code, message, { issues: [{ code, message, path: '_code' }], ...(remediation ? { remediation } : {}) })

/**
 * Check the code the customer read out. A wrong one counts at once; a right one is spent by `use`, which runs in the
 * same transaction as the step, so a step that fails for another reason does not cost the customer a new code.
 */
export function checkCode(object: string, r: Rec, t: Step, raw: string | undefined): { phone: string; use: () => void } {
  const code = (raw ?? '').replace(/\s/g, '')
  const to = target(object, r, t)
  if (to.problem !== null) throw issue(409, 'CODE_NOT_POSSIBLE', to.problem, mayWaive(t) ? 'You can go on without the code: say why.' : ASK_MANAGER)
  if (!code) throw issue(422, 'CODE_REQUIRED', `The customer’s code is needed to ${lower(t.label)}. Send it, then ask the customer to read it out.`)
  const d = platformDb()
  const row = d.prepare('SELECT * FROM wf_code WHERE tenant_id = ? AND record_id = ? AND transition = ? ORDER BY created_at DESC LIMIT 1').get(tenantId(), r.id, t.api_name) as
    | { code_id: string; phone: string; code_hash: string; expires_at: string; attempts: number; used_at: string | null; closed_at: string | null }
    | undefined
  if (!row || row.used_at || row.closed_at || row.phone !== to.phone) throw issue(410, 'CODE_USED', 'There is no code waiting for this step. Send a new one.')
  if (Date.parse(row.expires_at) < Date.now()) throw issue(410, 'CODE_EXPIRED', 'This code has expired. Send a new one.')
  if (row.attempts >= CODE_ATTEMPTS) throw issue(429, 'TOO_MANY_ATTEMPTS', 'Too many wrong codes. Send a new one.')
  const ok = /^\d{6}$/.test(code) && timingSafeEqual(Buffer.from(hash(row.code_id, code), 'hex'), Buffer.from(row.code_hash, 'hex'))
  if (!ok) {
    d.prepare('UPDATE wf_code SET attempts = attempts + 1 WHERE code_id = ?').run(row.code_id)
    const left = CODE_ATTEMPTS - row.attempts - 1
    throw issue(422, 'BAD_CODE', left > 0 ? `That code is not right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code is not right. Send a new one.')
  }
  return {
    phone: maskPhone(to.phone),
    use: () => {
      if (!d.prepare('UPDATE wf_code SET used_at = ? WHERE code_id = ? AND used_at IS NULL AND closed_at IS NULL').run(nowIso(), row.code_id).changes) throw issue(410, 'CODE_USED', 'This code was used already. Send a new one.')
    },
  }
}

/** A signature belongs to one record: one drawn for another job does not count again. */
export function assertFreshSignatures(object: string, recordId: string, values: RecordData) {
  const { snap } = latestSnapshot()
  for (const [k, v] of Object.entries(values)) {
    const f = fieldOf(snap, object, k)
    if (f?.datatype !== 'signature' || typeof v !== 'string' || !v) continue
    if (platformDb().prepare('SELECT 1 FROM rec WHERE tenant_id = ? AND object = ? AND id <> ? AND json_extract(data, ?) = ? LIMIT 1').get(tenantId(), object, recordId, `$.${k}`, v))
      throw new PlatformError(422, 'SIGNATURE_REUSED', `${f.label}: this signature belongs to another record. Ask for a new one.`, { issues: [{ code: 'SIGNATURE_REUSED', message: 'This signature belongs to another record. Ask for a new one.', path: k }] })
  }
}
