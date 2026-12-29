/**
 * Meetings with clients and the team, mounted at /api/v1/meetings (every signed-in person of a customer).
 *
 * The invite goes where people already are, with nothing to connect:
 * - the client by e-mail, as a calendar invite (.ics) that Gmail, Outlook/Teams and phone calendars accept, and by
 *   WhatsApp or SMS with the time, the join link and an "add to calendar" link;
 * - the team in their MITHRA inbox (and their own e-mail / push, by their preferences).
 * A changed time or place sends an update (the same UID, a higher SEQUENCE), and cancelling sends a cancellation, so
 * the client's calendar follows. A reminder goes to the client before the meeting. The video link is any Google Meet,
 * Teams, Zoom, Webex or WhatsApp link the organiser pastes, or a free Jitsi Meet room made here (no account needed).
 *
 * Who sees what: managers, head office, HR and admins see every meeting; a field user sees the ones they organise
 * or attend. The organiser or a manager may change or cancel one.
 *
 * Customers are never messaged from a sandbox, never at an address that asked to stop, and only by channels the
 * server has set up (the e-mail, SMS and WhatsApp providers of channels.ts).
 */
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import { z } from 'zod/v4'
import { can } from './access.ts'
import { buildIcs, MEETING_MODES, providerOfLink, whenText, type Provider } from '../../shared/meetings.ts'
import { fieldsOf } from '../../shared/metadata.ts'
import { recordName } from '../../shared/records.ts'
import { parse } from './auth.ts'
import { providerOf } from './channels.ts'
import { isOptedOut, optoutToken } from './customerMessages.ts'
import { readSlim } from './data.ts'
import { lowersTheSame } from './welSql.ts'
import { asTenant, currentActor, newId, nowIso, platformDb, tenantId, tx } from './db.ts'
import { deliver } from './notifications.ts'
import { clientObjects } from './onboarding.ts'
import { latestSnapshot, PlatformError, recordAudit } from './registry.ts'

const env = (k: string) => (process.env[k] ?? '').trim()
/** Who sees and changes every meeting: roles with "Every meeting" (Roles & access). */
const seesAll = () => can('meetings_all')

type Client = { object?: string | null; id?: string | null; name: string; email?: string | null; phone?: string | null }
type Place = { label: string; lat?: number | null; lng?: number | null }
type Invite = { email: boolean; whatsapp: boolean; sms: boolean }
type Row = {
  meeting_id: string; tenant_id: string; title: string; starts_at: string; ends_at: string; mode: string; provider: string | null; link: string | null
  place: string | null; client: string | null; attendees: string; notes: string | null; invite: string; remind_min: number | null; status: string
  sequence: number; organiser: string; cancel_reason: string | null; created_at: string; updated_at: string
}

const userName = (id: string) => (platformDb().prepare('SELECT display_name FROM app_user WHERE user_id = ?').get(id) as { display_name: string } | undefined)?.display_name ?? 'Someone'
const orgName = () => (platformDb().prepare('SELECT name FROM tenant WHERE tenant_id = ?').get(tenantId()) as { name: string } | undefined)?.name ?? 'MITHRA'
const inSandbox = () => !!platformDb().prepare('SELECT 1 FROM sandbox WHERE tenant_id = ?').get(tenantId())

// ---------- Signed calendar links (no sign-in: the client opens them from WhatsApp or SMS) ----------

let key: Buffer | null = null
function linkKey(): Buffer {
  if (key) return key
  const d = platformDb()
  const row = d.prepare("SELECT value FROM server_setting WHERE name = 'meeting_link_key'").get() as { value: string } | undefined
  if (row) return (key = Buffer.from(row.value, 'base64url'))
  const made = randomBytes(32)
  d.prepare("INSERT OR IGNORE INTO server_setting (name, value) VALUES ('meeting_link_key', ?)").run(made.toString('base64url'))
  return (key = Buffer.from((d.prepare("SELECT value FROM server_setting WHERE name = 'meeting_link_key'").get() as { value: string }).value, 'base64url'))
}
const sign = (id: string) => createHmac('sha256', linkKey()).update(`meeting:${id}`).digest('base64url').slice(0, 32)
export const calendarToken = (id: string) => `${id}.${sign(id)}`
const publicUrl = () => env('PUBLIC_URL').replace(/\/$/, '')
const calendarLink = (id: string) => (publicUrl() ? `${publicUrl()}/api/v1/meetings/ics/${calendarToken(id)}` : null)

// ---------- Reading ----------

function toMeeting(r: Row) {
  const attendees = JSON.parse(r.attendees) as string[]
  return {
    id: r.meeting_id,
    title: r.title,
    starts_at: r.starts_at,
    ends_at: r.ends_at,
    mode: r.mode,
    provider: r.provider,
    link: r.link,
    place: r.place ? (JSON.parse(r.place) as Place) : null,
    client: r.client ? (JSON.parse(r.client) as Client) : null,
    attendees: attendees.map((id) => ({ id, name: userName(id) })),
    notes: r.notes,
    invite: JSON.parse(r.invite) as Invite,
    remind_min: r.remind_min,
    status: r.status,
    cancel_reason: r.cancel_reason,
    organiser: { id: r.organiser, name: userName(r.organiser) },
    updated: r.sequence > 0,
    created_at: r.created_at,
  }
}

function canSee(r: Row) {
  const a = currentActor()
  return seesAll() || r.organiser === a.id || (JSON.parse(r.attendees) as string[]).includes(a.id)
}
const canChange = (r: Row) => seesAll() || r.organiser === currentActor().id

function rowOf(id: string): Row {
  const r = platformDb().prepare('SELECT * FROM meeting WHERE tenant_id = ? AND meeting_id = ?').get(tenantId(), id) as Row | undefined
  if (!r || !canSee(r)) throw new PlatformError(404, 'MEETING_NOT_FOUND', 'No such meeting.')
  return r
}

// ---------- The invite and the messages ----------

function icsOf(r: Row, method: 'REQUEST' | 'CANCEL' | 'PUBLISH') {
  const client = r.client ? (JSON.parse(r.client) as Client) : null
  const place = r.place ? (JSON.parse(r.place) as Place) : null
  const attendees = (JSON.parse(r.attendees) as string[]).map((id) => platformDb().prepare('SELECT display_name AS name, email FROM app_user WHERE user_id = ?').get(id) as { name: string; email: string | null } | undefined).filter((x): x is { name: string; email: string | null } => !!x)
  return buildIcs({
    uid: `${r.meeting_id}@mithra`,
    sequence: r.sequence,
    method,
    start: r.starts_at,
    end: r.ends_at,
    title: r.title,
    description: [r.link ? `Join: ${r.link}` : null, r.notes, `Organised by ${userName(r.organiser)}, ${orgName()}.`].filter(Boolean).join('\n\n'),
    location: r.link ?? (place ? place.label : null),
    url: r.link,
    organiser: { name: `${userName(r.organiser)} (${orgName()})`, email: env('EMAIL_FROM') || null },
    attendees: [...(client?.email ? [{ name: client.name, email: client.email }] : []), ...attendees],
    remindMin: r.remind_min,
    stamp: r.updated_at,
  })
}

/** What the client reads in WhatsApp / SMS and above the e-mail invite. */
function clientText(r: Row, kind: 'new' | 'update' | 'cancel' | 'reminder') {
  const place = r.place ? (JSON.parse(r.place) as Place) : null
  const how = r.link ? `Join: ${r.link}` : r.mode === 'in_person' && place ? `Where: ${place.label}${place.lat != null && place.lng != null ? ` (https://maps.google.com/?q=${place.lat},${place.lng})` : ''}` : r.mode === 'phone' ? `${userName(r.organiser)} will call you.` : null
  const head = {
    new: `${orgName()} has invited you to “${r.title}”.`,
    update: `“${r.title}” with ${orgName()} has changed.`,
    cancel: `“${r.title}” with ${orgName()} is cancelled.${r.cancel_reason ? ` ${r.cancel_reason}` : ''}`,
    reminder: `Reminder: “${r.title}” with ${orgName()} starts soon.`,
  }[kind]
  const cal = kind !== 'cancel' ? calendarLink(r.meeting_id) : null
  return [head, kind === 'cancel' ? `It was on ${whenText(r.starts_at)}.` : `When: ${whenText(r.starts_at)}`, kind === 'cancel' ? null : how, cal ? `Add to your calendar: ${cal}` : null].filter(Boolean).join('\n')
}

type Sent = { to: 'client' | 'team'; channel: string; address: string; status: 'queued' | 'skipped'; why?: string }
const mask = (s: string) => (s.includes('@') ? s.replace(/^(.).*(@.*)$/, '$1•••$2') : s.length > 6 ? `${s.slice(0, 3)}•••${s.slice(-2)}` : '•••')

function queue(r: Row, channel: 'email' | 'sms' | 'whatsapp', to: string, subject: string, body: string, due: number, source: string, attachment: string | null) {
  platformDb()
    .prepare("INSERT INTO ntf_outbox (out_id, tenant_id, user_id, message_id, source, channel, to_addr, subject, body, link, urgency, status, attempts, created_at, due_at, attachment) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, 'urgent', 'queued', 0, ?, ?, ?)")
    .run(newId('out'), tenantId(), `contact:meeting:${r.meeting_id}`, source, channel, to, subject.slice(0, 200), body.slice(0, 2000), nowIso(), new Date(due).toISOString(), attachment)
}

const normPhone = (s: string) => {
  const t = s.replace(/[\s()-]/g, '')
  return /^\d{10}$/.test(t) ? `+91${t}` : t
}

/** Send the client and the team the invite, its update or its cancellation; plan the client's reminder again. */
function sendAll(r: Row, kind: 'new' | 'update' | 'cancel'): Sent[] {
  const out: Sent[] = []
  const source = `meeting:${r.meeting_id}`
  const d = platformDb()
  // A new time replaces the reminders not yet sent.
  d.prepare("UPDATE ntf_outbox SET status = 'cancelled' WHERE tenant_id = ? AND source = ? AND status = 'queued'").run(tenantId(), `${source}:reminder`)
  const client = r.client ? (JSON.parse(r.client) as Client) : null
  const invite = JSON.parse(r.invite) as Invite
  const now = Date.now()
  if (client) {
    const skip = (channel: string, address: string, why: string) => out.push({ to: 'client', channel, address: mask(address), status: 'skipped', why })
    const sandbox = inSandbox()
    const stop = (addr: string) => (publicUrl() ? `\n\nTo stop messages from ${orgName()}: ${publicUrl()}/optout/${optoutToken(tenantId(), addr)}` : '')
    if (invite.email && client.email) {
      const to = client.email.trim().toLowerCase()
      if (sandbox) skip('email', to, 'this is the sandbox, which never messages clients')
      else if (isOptedOut(to)) skip('email', to, 'the client asked to stop messages')
      else if (!providerOf('email')) skip('email', to, 'e-mail is not set up on this server')
      else {
        const ics = icsOf(r, kind === 'cancel' ? 'CANCEL' : 'REQUEST')
        const attachment = JSON.stringify({ filename: 'invite.ics', type: `text/calendar; charset=utf-8; method=${kind === 'cancel' ? 'CANCEL' : 'REQUEST'}`, content: Buffer.from(ics).toString('base64') })
        const subject = kind === 'new' ? `Invitation: ${r.title} · ${whenText(r.starts_at, false)}` : kind === 'update' ? `Updated: ${r.title} · ${whenText(r.starts_at, false)}` : `Cancelled: ${r.title}`
        queue(r, 'email', to, subject, clientText(r, kind) + stop(to), now, source, attachment)
        out.push({ to: 'client', channel: 'email', address: mask(to), status: 'queued' })
      }
    }
    if (client.phone) {
      const to = normPhone(client.phone)
      for (const ch of ['whatsapp', 'sms'] as const) {
        if (!invite[ch]) continue
        if (sandbox) skip(ch, to, 'this is the sandbox, which never messages clients')
        else if (isOptedOut(to)) skip(ch, to, 'the client asked to stop messages')
        else if (!providerOf(ch)) skip(ch, to, `${ch === 'sms' ? 'SMS' : 'WhatsApp'} is not set up on this server`)
        else {
          queue(r, ch, to, r.title, clientText(r, kind) + stop(to), now, source, null)
          out.push({ to: 'client', channel: ch, address: mask(to), status: 'queued' })
          // The reminder, by the same channel, if its time is still ahead.
          const due = Date.parse(r.starts_at) - (r.remind_min ?? 0) * 60_000
          if (kind !== 'cancel' && r.remind_min && due > now) queue(r, ch, to, r.title, clientText(r, 'reminder') + stop(to), due, `${source}:reminder`, null)
        }
      }
    }
  }
  // The team: their inbox, and their own channels by their preferences.
  const team = (JSON.parse(r.attendees) as string[]).filter((id) => id !== currentActor().id)
  if (team.length) {
    const verb = kind === 'new' ? 'invited you to' : kind === 'update' ? 'changed' : 'cancelled'
    deliver(team, { title: `${userName(r.organiser)} ${verb} “${r.title}”`, body: `${whenText(r.starts_at)}${r.client ? ` with ${(JSON.parse(r.client) as Client).name}` : ''}.`, urgency: kind === 'cancel' ? 'urgent' : 'normal', source, link: `/meetings/${r.meeting_id}`, channels: ['push', 'email'] })
    out.push({ to: 'team', channel: 'inbox', address: `${team.length} ${team.length === 1 ? 'person' : 'people'}`, status: 'queued' })
  }
  return out
}

// ---------- Routes ----------

export const meetingsRouter = Router()

/** The calendar file, for the client's "add to calendar" link (signed; no sign-in). Mounted before sign-in. */
export function publicCalendar(req: Request, res: Response) {
  const [id, sig] = String(req.params.token ?? '').replace(/\.ics$/, '').split('.')
  const want = id ? sign(id) : ''
  if (!id || !sig || sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) throw new PlatformError(404, 'MEETING_NOT_FOUND', 'This calendar link is not valid.')
  const r = platformDb().prepare('SELECT * FROM meeting WHERE meeting_id = ?').get(id) as Row | undefined
  if (!r) throw new PlatformError(404, 'MEETING_NOT_FOUND', 'This meeting no longer exists.')
  res.type('text/calendar; charset=utf-8').setHeader('Content-Disposition', 'attachment; filename="meeting.ics"')
  res.send(asTenant(r.tenant_id, () => icsOf(r, r.status === 'cancelled' ? 'CANCEL' : 'PUBLISH')))
}

const Body = z.object({
  title: z.string().trim().min(2, 'Give the meeting a title.').max(160),
  starts_at: z.iso.datetime({ message: 'Choose the date and time.' }),
  duration_min: z.number().int().min(5, 'At least 5 minutes.').max(24 * 60),
  mode: z.enum(MEETING_MODES),
  link: z.union([z.literal(''), z.url({ protocol: /^https$/, message: 'Paste the full https:// meeting link.' }).max(1000)]).optional(),
  make_link: z.boolean().optional(),
  place: z.object({ label: z.string().trim().min(1).max(300), lat: z.number().min(-90).max(90).nullish(), lng: z.number().min(-180).max(180).nullish() }).nullish(),
  client: z.object({ object: z.string().max(80).nullish(), id: z.string().max(80).nullish(), name: z.string().trim().min(1, 'Enter the client’s name.').max(120), email: z.union([z.literal(''), z.email('Enter an e-mail address.')]).nullish(), phone: z.string().trim().max(24).nullish() }).nullish(),
  attendees: z.array(z.string().max(80)).max(50).default([]),
  notes: z.string().trim().max(2000).nullish(),
  invite: z.object({ email: z.boolean(), whatsapp: z.boolean(), sms: z.boolean() }).default({ email: true, whatsapp: false, sms: false }),
  remind_min: z.number().int().min(0).max(7 * 24 * 60).nullish(),
})

function checked(body: z.infer<typeof Body>) {
  const issue = (path: string, message: string) => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code: 'INVALID', message, path }] })
  let link = body.link?.trim() || null
  let provider: Provider | null = null
  if (body.mode === 'video') {
    if (!link && body.make_link) link = `https://meet.jit.si/MITHRA-${randomBytes(9).toString('base64url').replace(/[-_]/g, 'x')}`
    if (!link) throw issue('link', 'Paste the meeting link (Google Meet, Teams, Zoom, WhatsApp…), or make a free video link.')
    provider = providerOfLink(link)
    if (!provider) throw issue('link', 'Paste the full https:// meeting link.')
  } else link = null
  if (body.mode === 'in_person' && !body.place?.label) throw issue('place.label', 'Say where you will meet.')
  const phone = body.client?.phone?.trim() ? normPhone(body.client.phone) : null
  if (phone && !/^\+\d{10,15}$/.test(phone)) throw issue('client.phone', 'Enter a 10-digit mobile number, or an international number starting with +.')
  if (body.client && (body.invite.whatsapp || body.invite.sms) && !phone) throw issue('client.phone', 'Add the client’s mobile number to send it by WhatsApp or SMS.')
  if (body.client && body.invite.email && !body.client.email) throw issue('client.email', 'Add the client’s e-mail address to send a calendar invite.')
  const valid = new Set((platformDb().prepare("SELECT user_id FROM app_user WHERE tenant_id = ? AND active = 1").all(tenantId()) as { user_id: string }[]).map((x) => x.user_id))
  const bad = body.attendees.find((a) => !valid.has(a))
  if (bad) throw issue('attendees', 'Someone in the list is not in your organisation.')
  const start = Date.parse(body.starts_at)
  return {
    link,
    provider,
    ends_at: new Date(start + body.duration_min * 60_000).toISOString(),
    client: body.client ? JSON.stringify({ object: body.client.object ?? null, id: body.client.id ?? null, name: body.client.name, email: body.client.email ? body.client.email.trim().toLowerCase() : null, phone }) : null,
    place: body.mode === 'in_person' && body.place ? JSON.stringify(body.place) : null,
  }
}

meetingsRouter.get('/', (req, res) => {
  const from = typeof req.query.from === 'string' ? req.query.from : new Date(Date.now() - 86_400_000).toISOString()
  const to = typeof req.query.to === 'string' ? req.query.to : new Date(Date.now() + 90 * 86_400_000).toISOString()
  const rows = (platformDb().prepare('SELECT * FROM meeting WHERE tenant_id = ? AND starts_at >= ? AND starts_at < ? ORDER BY starts_at LIMIT 500').all(tenantId(), from, to) as Row[]).filter(canSee)
  res.json({ meetings: rows.map(toMeeting), channels: { email: !!providerOf('email'), whatsapp: !!providerOf('whatsapp'), sms: !!providerOf('sms') }, public_url: !!publicUrl() })
})

/** Clients to meet: records of the organisation's client lists (borrowers, outlets, sites…) whose name matches. */
meetingsRouter.get('/clients', (req, res) => {
  const q = String(req.query.q ?? '').trim().toLowerCase()
  const { snap } = latestSnapshot()
  const out: { object: string; object_label: string; id: string; name: string; email: string | null; phone: string | null; place: Place | null }[] = []
  for (const o of clientObjects(snap)) {
    const fs = fieldsOf(snap, o.api_name)
    const email = fs.find((f) => f.datatype === 'email')?.api_name
    const phone = fs.find((f) => f.datatype === 'phone')?.api_name
    const geo = fs.find((f) => f.datatype === 'geo_point')?.api_name
    const nameField = snap.objects[o.api_name].name_field
    const wanted = [nameField, email, phone, geo].filter((f): f is string => !!f)
    // The name is the name field, or the id when that is blank: the database does the matching, and stops at twenty.
    const nameSql = nameField && /^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(nameField) ? `CASE WHEN json_type(data, '$.${nameField}') = 'text' AND trim(json_extract(data, '$.${nameField}')) <> '' THEN json_extract(data, '$.${nameField}') ELSE id END` : 'id'
    const inDb = !q || lowersTheSame(q)
    const found = readSlim(o.api_name, wanted, {}, q && inDb ? [` AND instr(lower(${nameSql}), ?) > 0`, [q]] : ['', []], { order: ' ORDER BY rowid', limit: inDb ? 20 - out.length : undefined })
    for (const r of found) {
      const name = recordName(snap, o.api_name, r)
      if (q && !name.toLowerCase().includes(q)) continue
      const g = geo ? (r.data[geo] as { lat: number; lng: number; label?: string } | null) : null
      out.push({ object: o.api_name, object_label: o.label, id: r.id, name, email: email ? ((r.data[email] as string) ?? null) : null, phone: phone ? ((r.data[phone] as string) ?? null) : null, place: g ? { label: g.label ?? name, lat: g.lat, lng: g.lng } : null })
      if (out.length >= 20) break
    }
    if (out.length >= 20) break
  }
  res.json({ clients: out })
})

/** People who can be invited: everyone active in the organisation. */
meetingsRouter.get('/people', (_req, res) => {
  res.json({ people: platformDb().prepare("SELECT user_id AS id, display_name AS name, role FROM app_user WHERE tenant_id = ? AND active = 1 ORDER BY display_name").all(tenantId()) })
})

meetingsRouter.post('/', (req, res) => {
  const body = parse(Body, req.body)
  const c = checked(body)
  const id = newId('mtg')
  const at = nowIso()
  const me = currentActor().id
  const attendees = [...new Set([me, ...body.attendees])]
  tx(() => {
    platformDb()
      .prepare('INSERT INTO meeting (meeting_id, tenant_id, title, starts_at, ends_at, mode, provider, link, place, client, attendees, notes, invite, remind_min, status, sequence, organiser, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)')
      .run(id, tenantId(), body.title, new Date(body.starts_at).toISOString(), c.ends_at, body.mode, c.provider, c.link, c.place, c.client, JSON.stringify(attendees), body.notes ?? null, JSON.stringify(body.invite), body.remind_min ?? null, 'scheduled', me, at, at)
    recordAudit('meeting.scheduled', { meeting: id, title: body.title, starts_at: body.starts_at, client: body.client?.name ?? null, provider: c.provider })
  })
  const r = rowOf(id)
  const sent = sendAll(r, 'new')
  res.status(201).json({ meeting: toMeeting(r), sent })
})

meetingsRouter.get('/:id', (req, res) => {
  const r = rowOf(String(req.params.id))
  const deliveries = platformDb()
    .prepare("SELECT channel, to_addr, subject, status, error, due_at, sent_at, source FROM ntf_outbox WHERE tenant_id = ? AND source IN (?, ?) ORDER BY created_at DESC LIMIT 50")
    .all(tenantId(), `meeting:${r.meeting_id}`, `meeting:${r.meeting_id}:reminder`) as { channel: string; to_addr: string; subject: string; status: string; error: string | null; due_at: string; sent_at: string | null; source: string }[]
  res.json({
    meeting: toMeeting(r),
    can_change: canChange(r),
    calendar_link: calendarLink(r.meeting_id),
    deliveries: deliveries.map((x) => ({ channel: x.channel, to: mask(x.to_addr), status: x.status, error: x.error, due_at: x.due_at, sent_at: x.sent_at, reminder: x.source.endsWith(':reminder') })),
  })
})

/** The invite as a file, for the organiser's or a team member's own calendar. */
meetingsRouter.get('/:id/ics', (req, res) => {
  const r = rowOf(String(req.params.id))
  res.type('text/calendar; charset=utf-8').setHeader('Content-Disposition', 'attachment; filename="meeting.ics"')
  res.send(icsOf(r, r.status === 'cancelled' ? 'CANCEL' : 'PUBLISH'))
})

meetingsRouter.patch('/:id', (req, res) => {
  const before = rowOf(String(req.params.id))
  if (!canChange(before)) throw new PlatformError(403, 'FORBIDDEN', 'Only the organiser or a manager can change this meeting.')
  if (before.status === 'cancelled') throw new PlatformError(409, 'MEETING_CANCELLED', 'This meeting is cancelled.')
  const body = parse(Body, req.body)
  const c = checked(body)
  const attendees = [...new Set([before.organiser, ...body.attendees])]
  platformDb()
    .prepare('UPDATE meeting SET title = ?, starts_at = ?, ends_at = ?, mode = ?, provider = ?, link = ?, place = ?, client = ?, attendees = ?, notes = ?, invite = ?, remind_min = ?, sequence = sequence + 1, updated_at = ? WHERE meeting_id = ?')
    .run(body.title, new Date(body.starts_at).toISOString(), c.ends_at, body.mode, c.provider, c.link, c.place, c.client, JSON.stringify(attendees), body.notes ?? null, JSON.stringify(body.invite), body.remind_min ?? null, nowIso(), before.meeting_id)
  recordAudit('meeting.changed', { meeting: before.meeting_id, before: { starts_at: before.starts_at, link: before.link }, after: { starts_at: body.starts_at, link: c.link } })
  const r = rowOf(before.meeting_id)
  res.json({ meeting: toMeeting(r), sent: sendAll(r, 'update') })
})

meetingsRouter.post('/:id/cancel', (req, res) => {
  const before = rowOf(String(req.params.id))
  if (!canChange(before)) throw new PlatformError(403, 'FORBIDDEN', 'Only the organiser or a manager can cancel this meeting.')
  if (before.status === 'cancelled') throw new PlatformError(409, 'MEETING_CANCELLED', 'This meeting is already cancelled.')
  const body = parse(z.object({ reason: z.string().trim().max(300).optional() }), req.body)
  platformDb().prepare("UPDATE meeting SET status = 'cancelled', cancel_reason = ?, sequence = sequence + 1, updated_at = ? WHERE meeting_id = ?").run(body.reason || null, nowIso(), before.meeting_id)
  recordAudit('meeting.cancelled', { meeting: before.meeting_id, reason: body.reason ?? null })
  const r = rowOf(before.meeting_id)
  res.json({ meeting: toMeeting(r), sent: sendAll(r, 'cancel') })
})

