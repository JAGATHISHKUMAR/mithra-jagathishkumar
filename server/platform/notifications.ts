/**
 * Notification platform (Product Bible Ch.19): the one place outbound messages to people go through, so repeats,
 * rate limits and read receipts are enforced in one place. Templates (notification components) are sent by
 * automations; the platform sends its own messages (changeset reviews) the same way.
 *
 * Every message lands in the MITHRA inbox. A template may also allow e-mail, SMS, WhatsApp and push; each person's
 * preferences then decide, and channels.ts queues and sends them (only where this server has a provider).
 */
import { type Channel, componentKey, fieldsOf, NOTIFY_HOURLY_LIMIT, TEAM_OBJECT, WORKFLOW_ROLES, type NotificationDef, type Snapshot } from '../../shared/metadata.ts'
import { isBlank, type RecordData } from '../../shared/records.ts'
import { currentActor, newId, nowIso, platformDb, tenantId } from './db.ts'
import { recordNames } from './data.ts'
import { PlatformError } from './registry.ts'
import { queueExternal, type OutTpl } from './channels.ts'
import { queueCustomer } from './customerMessages.ts'

/** The same message to the same person about the same record is not repeated within this window. */
export const DEDUP_MINUTES = 10

export type Message = { title: string; body: string; urgency: 'urgent' | 'normal'; source: string; object?: string | null; record_id?: string | null; link?: string | null; channels?: Channel[]; tpl?: OutTpl }
/** queued: sends by e-mail, SMS, WhatsApp or push queued besides the inbox (now, after quiet hours, or in a digest). */
export type Delivery = { sent: number; repeats: number; limited: number; recipients: number; queued: number; customer?: { queued: number; skipped: string | null } }

/** Put a message in each person's inbox, minus repeats and anyone over their hourly limit (urgent ones always go). */
export function deliver(userIds: string[], m: Message): Delivery {
  const d = platformDb()
  const now = Date.now()
  const out: Delivery = { sent: 0, repeats: 0, limited: 0, recipients: 0, queued: 0 }
  const link = m.object && m.record_id ? `/o/${m.object}/${m.record_id}` : (m.link ?? null)
  const since = new Date(now - DEDUP_MINUTES * 60_000).toISOString()
  const hourAgo = new Date(now - 3_600_000).toISOString()
  for (const user of [...new Set(userIds)]) {
    out.recipients++
    const repeat = d.prepare('SELECT 1 FROM ntf_message WHERE tenant_id = ? AND user_id = ? AND source = ? AND COALESCE(record_id, \'\') = ? AND title = ? AND created_at >= ? LIMIT 1')
      .get(tenantId(), user, m.source, m.record_id ?? '', m.title, since)
    if (repeat) { out.repeats++; continue }
    if (m.urgency === 'normal') {
      const n = (d.prepare("SELECT COUNT(*) AS n FROM ntf_message WHERE tenant_id = ? AND user_id = ? AND urgency = 'normal' AND created_at >= ?").get(tenantId(), user, hourAgo) as { n: number }).n
      if (n >= NOTIFY_HOURLY_LIMIT) { out.limited++; continue }
    }
    const messageId = newId('msg')
    d.prepare('INSERT INTO ntf_message (message_id, tenant_id, user_id, source, object, record_id, link, title, body, urgency, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(messageId, tenantId(), user, m.source, m.object ?? null, m.record_id ?? null, m.link ?? null, m.title.slice(0, 200), m.body.slice(0, 2000), m.urgency, nowIso())
    out.sent++
    out.queued += queueExternal(user, m.channels, { messageId, title: m.title, body: m.body, urgency: m.urgency, source: m.source, link, tpl: m.tpl })
  }
  return out
}

type UserRow = { user_id: string; role: string; person_record_id: string | null }
const activeUsers = () => platformDb().prepare('SELECT user_id, role, person_record_id FROM app_user WHERE tenant_id = ? AND active = 1').all(tenantId()) as UserRow[]

/** The lookup to the field team that says whose a record is (the work assignee first). */
function teamField(snap: Snapshot, object: string): string | null {
  const assignee = snap.objects[object]?.work?.assignee_field
  if (assignee) return assignee
  return fieldsOf(snap, object).find((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT)?.api_name ?? null
}

/**
 * Who a template reaches for this record. Field officers only ever hear about records they may see (their own),
 * so a role-wide message never discloses someone else's work.
 */
export function recipientsFor(snap: Snapshot, def: NotificationDef, record: { data: RecordData; created_by: string }): string[] {
  const users = activeUsers()
  const tf = teamField(snap, def.object)
  const owner = tf && typeof record.data[tf] === 'string' ? (record.data[tf] as string) : null
  const mayHear = (u: UserRow) => u.role !== 'field_officer' || !tf || (!!owner && u.person_record_id === owner)
  const out = new Set<string>()
  const roles = (def.recipients.roles ?? []) as string[]
  for (const u of users) if (roles.includes(u.role) && mayHear(u)) out.add(u.user_id)
  if (def.recipients.assignee && owner) for (const u of users) if (u.person_record_id === owner) out.add(u.user_id)
  if (def.recipients.creator) for (const u of users) if (u.user_id === record.created_by && mayHear(u)) out.add(u.user_id)
  return [...out]
}

/** {field} placeholders → the record's values as people read them; {id} is the record id. */
export function fillPlaceholders(snap: Snapshot, object: string, text: string, id: string, data: RecordData): string {
  const fields = new Map(fieldsOf(snap, object).map((f) => [f.api_name, f]))
  const lookups = fieldsOf(snap, object).filter((f) => f.datatype === 'lookup').map((f) => data[f.api_name]).filter((v): v is string => typeof v === 'string')
  const names = lookups.length ? recordNames(lookups) : {}
  return text.replace(/\{([a-z0-9_]+)\}/g, (_m, k: string) => {
    if (k === 'id') return id
    // Filled per customer when their copy is queued (customerMessages.ts).
    if (k === 'stop_link' && !fields.has(k)) return '{stop_link}'
    const f = fields.get(k)
    const v = data[k]
    if (!f || isBlank(v)) return '—'
    switch (f.datatype) {
      case 'picklist': return f.picklist_values?.find((p) => p.value === v)?.label ?? String(v)
      case 'multi_picklist': return (v as string[]).map((x) => f.picklist_values?.find((p) => p.value === x)?.label ?? x).join(', ')
      case 'lookup': return names[String(v)] ?? String(v)
      case 'checkbox': return v ? 'Yes' : 'No'
      case 'currency': return `₹${Number(v).toLocaleString('en-IN')}`
      case 'geo_point': return (v as { label?: string }).label ?? 'a map point'
      case 'photo': return `${(v as string[]).length} photo${(v as string[]).length === 1 ? '' : 's'}`
      case 'signature': return 'signed'
      case 'line_items': return `${(v as unknown[]).length} item${(v as unknown[]).length === 1 ? '' : 's'}`
      case 'score': return typeof v === 'number' ? `${v}%` : v === 'fail' ? 'Fail' : 'Pass'
      default: return String(v)
    }
  })
}

/** Send a template about one record (the automation "Send a notification" step). */
export function sendTemplate(snap: Snapshot, def: NotificationDef, record: { id: string; data: RecordData; created_by: string }): Delivery {
  const title = fillPlaceholders(snap, def.object, def.title, record.id, record.data)
  const body = fillPlaceholders(snap, def.object, def.body, record.id, record.data)
  const fill = (t: string) => fillPlaceholders(snap, def.object, t, record.id, record.data)
  const tpl: OutTpl = {
    ...(def.sms_template ? { sms: { text: fill(def.sms_template.text), dlt_template_id: def.sms_template.dlt_template_id } } : {}),
    ...(def.whatsapp_template ? { whatsapp: { content_sid: def.whatsapp_template.content_sid, variables: def.whatsapp_template.variables.map(fill) } } : {}),
  }
  // The team's copy never carries a customer's stop link.
  const team: OutTpl = tpl.sms?.text.includes('{stop_link}') ? { ...tpl, sms: undefined } : tpl
  const out = deliver(recipientsFor(snap, def, record), {
    tpl: team,
    title,
    body,
    urgency: def.urgency,
    source: componentKey(def),
    object: def.object,
    record_id: record.id,
    channels: def.channels,
  })
  return def.recipients.contact ? { ...out, customer: queueCustomer(def, record, title, body, Date.now(), tpl) } : out
}

/** Everyone with one of these roles, except the current person. */
export function usersWithRole(roles: (typeof WORKFLOW_ROLES)[number][], except = currentActor().id): string[] {
  return activeUsers().filter((u) => (roles as string[]).includes(u.role) && u.user_id !== except).map((u) => u.user_id)
}

// ---------- The inbox of the signed-in person ----------

type MessageRow = { message_id: string; source: string; object: string | null; record_id: string | null; link: string | null; title: string; body: string; urgency: string; created_at: string; read_at: string | null }

export function inbox(q: { unread?: string; limit?: string }) {
  const limit = Math.min(Math.max(Number(q.limit ?? 50) || 50, 1), 200)
  const rows = platformDb()
    .prepare(`SELECT message_id, source, object, record_id, link, title, body, urgency, created_at, read_at FROM ntf_message WHERE tenant_id = ? AND user_id = ? ${q.unread === 'true' ? 'AND read_at IS NULL' : ''} ORDER BY (urgency = 'urgent' AND read_at IS NULL) DESC, created_at DESC, message_id DESC LIMIT ?`)
    .all(tenantId(), currentActor().id, limit) as MessageRow[]
  return { messages: rows, ...inboxCount() }
}

export function inboxCount() {
  const r = platformDb().prepare("SELECT COUNT(*) AS unread, COALESCE(SUM(urgency = 'urgent'), 0) AS urgent FROM ntf_message WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL").get(tenantId(), currentActor().id) as { unread: number; urgent: number }
  return { unread: r.unread, urgent: r.urgent }
}

export function markRead(id: string) {
  const d = platformDb()
  const r = d.prepare('SELECT read_at FROM ntf_message WHERE tenant_id = ? AND user_id = ? AND message_id = ?').get(tenantId(), currentActor().id, id) as { read_at: string | null } | undefined
  if (!r) throw new PlatformError(404, 'MESSAGE_NOT_FOUND', 'No such message in your inbox.')
  if (!r.read_at) d.prepare('UPDATE ntf_message SET read_at = ? WHERE message_id = ?').run(nowIso(), id)
  return inboxCount()
}

export function markAllRead() {
  platformDb().prepare('UPDATE ntf_message SET read_at = ? WHERE tenant_id = ? AND user_id = ? AND read_at IS NULL').run(nowIso(), tenantId(), currentActor().id)
  return inboxCount()
}

/** Delivery figures for a template, for the Studio (today, all people). */
export function templateStats(key: string) {
  const from = new Date(Date.now() - 7 * 86_400_000).toISOString()
  const r = platformDb().prepare('SELECT COUNT(*) AS sent, COALESCE(SUM(read_at IS NOT NULL), 0) AS read FROM ntf_message WHERE tenant_id = ? AND source = ? AND created_at >= ?').get(tenantId(), key, from) as { sent: number; read: number }
  const out = platformDb().prepare('SELECT channel, status, COUNT(*) AS n FROM ntf_outbox WHERE tenant_id = ? AND source = ? AND created_at >= ? GROUP BY channel, status').all(tenantId(), key, from) as { channel: string; status: string; n: number }[]
  return { sent_7d: r.sent, read_7d: r.read, channels_7d: out }
}
