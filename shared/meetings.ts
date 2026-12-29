/**
 * Meetings: the calendar invite (iCalendar, RFC 5545, with the iTIP methods of RFC 5546) and recognising meeting
 * links. An .ics invite is the easy integration: Gmail, Google Calendar, Outlook, Teams, Apple Calendar and phone
 * calendars all read it, with no account to connect. Shared by the server (which sends it) and the app (downloads).
 */
import { isRealDay } from './calendar.ts'

export const MEETING_MODES = ['in_person', 'video', 'phone'] as const
export type MeetingMode = (typeof MEETING_MODES)[number]
export const MODE_LABEL: Record<MeetingMode, string> = { in_person: 'In person', video: 'Video call', phone: 'Phone call' }

export const PROVIDERS = ['google_meet', 'teams', 'zoom', 'webex', 'jitsi', 'whatsapp', 'other'] as const
export type Provider = (typeof PROVIDERS)[number]
export const PROVIDER_LABEL: Record<Provider, string> = {
  google_meet: 'Google Meet',
  teams: 'Microsoft Teams',
  zoom: 'Zoom',
  webex: 'Webex',
  jitsi: 'Jitsi Meet',
  whatsapp: 'WhatsApp',
  other: 'Video link',
}

/** Which service a meeting link belongs to, from its address. Only https links are meeting links. */
export function providerOfLink(link: string): Provider | null {
  let u: URL
  try {
    u = new URL(link.trim())
  } catch {
    return null
  }
  if (u.protocol !== 'https:') return null
  const h = u.hostname.toLowerCase()
  const is = (d: string) => h === d || h.endsWith(`.${d}`)
  if (is('meet.google.com')) return 'google_meet'
  if (is('teams.microsoft.com') || is('teams.live.com')) return 'teams'
  if (is('zoom.us') || is('zoom.com')) return 'zoom'
  if (is('webex.com')) return 'webex'
  if (is('meet.jit.si') || is('8x8.vc')) return 'jitsi'
  if (is('wa.me') || is('whatsapp.com')) return 'whatsapp'
  return 'other'
}

// ---------- India time ----------

const IST_MS = 5.5 * 3_600_000
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** "Tue 30 Dec 2026, 3:00 pm IST" */
export function whenText(iso: string, withZone = true): string {
  const d = new Date(Date.parse(iso) + IST_MS)
  const h = d.getUTCHours()
  const m = String(d.getUTCMinutes()).padStart(2, '0')
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${h % 12 || 12}:${m} ${h < 12 ? 'am' : 'pm'}${withZone ? ' IST' : ''}`
}

/** A date (yyyy-mm-dd) and time (hh:mm) in India time, as an ISO instant. */
export function istToIso(date: string, time: string): string | null {
  if (!isRealDay(date) || !/^\d{2}:\d{2}$/.test(time)) return null
  const ms = Date.parse(`${date}T${time}:00Z`) - IST_MS
  return Number.isNaN(ms) ? null : new Date(ms).toISOString()
}

/** The India-time date and time of an instant, for a form: ["2026-12-30", "15:00"]. */
export function isoToIst(iso: string): [string, string] {
  const s = new Date(Date.parse(iso) + IST_MS).toISOString()
  return [s.slice(0, 10), s.slice(11, 16)]
}

// ---------- iCalendar ----------

export type IcsPerson = { name: string; email?: string | null }
export type IcsInput = {
  uid: string
  sequence: number
  method: 'REQUEST' | 'CANCEL' | 'PUBLISH'
  start: string
  end: string
  title: string
  description: string
  location?: string | null
  url?: string | null
  organiser: IcsPerson
  attendees: IcsPerson[]
  stamp?: string
  remindMin?: number | null
}

// Every kind of line end: a lone CR, or the Unicode separators, starts a new line in some calendar programs, so a name
// or title containing one could add lines of its own (an extra attendee, an alarm) to the file.
const LINE_ENDS = /\r\n|[\r\n\u0085\u2028\u2029\v\f]/g
const OTHER_CONTROLS = /[^\P{Cc}\t]/gu
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(LINE_ENDS, '\\n').replace(OTHER_CONTROLS, '')
const stampOf = (iso: string) => iso.replace(/[-:]/g, '').replace(/\.\d{3}/, '')
const param = (s: string) => `"${s.replace(LINE_ENDS, ' ').replace(OTHER_CONTROLS, '').replace(/"/g, "'")}"`

/** Lines longer than 75 octets are folded with CRLF and a space (RFC 5545 §3.1), without splitting a character. */
function fold(line: string): string {
  const bytes = new TextEncoder()
  if (bytes.encode(line).length <= 75) return line
  const out: string[] = []
  let cur = ''
  for (const ch of line) {
    if (bytes.encode(cur + ch).length > (out.length ? 74 : 75)) {
      out.push(cur)
      cur = ''
    }
    cur += ch
  }
  out.push(cur)
  return out.join('\r\n ')
}

/** A one-event calendar file: an invite (REQUEST), its cancellation (CANCEL) or a plain copy (PUBLISH). */
export function buildIcs(m: IcsInput): string {
  const who = (p: IcsPerson) => (p.email ? `mailto:${p.email}` : `mailto:noreply@invalid`)
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//MITHRA//Meetings//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${m.method}`,
    'BEGIN:VEVENT',
    `UID:${m.uid}`,
    `SEQUENCE:${m.sequence}`,
    `DTSTAMP:${stampOf(m.stamp ?? new Date().toISOString())}`,
    `DTSTART:${stampOf(m.start)}`,
    `DTEND:${stampOf(m.end)}`,
    `SUMMARY:${esc(m.title)}`,
    `DESCRIPTION:${esc(m.description)}`,
    ...(m.location ? [`LOCATION:${esc(m.location)}`] : []),
    ...(m.url ? [`URL:${m.url}`] : []),
    `ORGANIZER;CN=${param(m.organiser.name)}:${who(m.organiser)}`,
    ...m.attendees.filter((a) => a.email).map((a) => `ATTENDEE;CN=${param(a.name)};ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${a.email}`),
    `STATUS:${m.method === 'CANCEL' ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(m.remindMin && m.method !== 'CANCEL' ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(m.title)}`, `TRIGGER:-PT${m.remindMin}M`, 'END:VALARM'] : []),
    'END:VEVENT',
    'END:VCALENDAR',
  ]
  return `${lines.map(fold).join('\r\n')}\r\n`
}
