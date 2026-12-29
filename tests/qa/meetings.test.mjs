// QA 11: meetings and calendar invites. A name or a title typed by one person ends up inside a file that another
// person's calendar reads; the file's own structure must not be changeable from inside a name.
import assert from 'node:assert/strict'
import test from 'node:test'
import { buildIcs, istToIso, providerOfLink } from '../../shared/meetings.ts'

const KNOWN = new Set(['BEGIN', 'END', 'VERSION', 'PRODID', 'CALSCALE', 'METHOD', 'UID', 'SEQUENCE', 'DTSTAMP', 'DTSTART', 'DTEND', 'SUMMARY', 'DESCRIPTION', 'LOCATION', 'URL', 'ORGANIZER', 'ATTENDEE', 'STATUS', 'ACTION', 'TRIGGER'])
const BREAKS = ['\r\n', '\n', '\r', '\u0085', '\u2028', '\u2029', '\v', '\f']

const input = (over = {}) => ({
  method: 'REQUEST',
  uid: 'qa-1@mithra',
  sequence: 0,
  start: '2026-12-30T09:30:00.000Z',
  end: '2026-12-30T10:00:00.000Z',
  title: 'Loan review',
  description: 'Bring the passbook',
  location: 'Branch office',
  url: 'https://meet.example.com/abc',
  organiser: { name: 'Asha Rao', email: 'asha@example.com' },
  attendees: [{ name: 'Client One', email: 'client@example.com' }],
  remindMin: 15,
  ...over,
})

/** Every logical line of an .ics (folded lines joined back) must be a property we write. */
function strangeLines(ics) {
  const logical = ics.replace(/\r\n[ \t]/g, '').split('\r\n').filter(Boolean)
  return logical.filter((l) => !KNOWN.has(l.split(/[:;]/, 1)[0]))
}

test('a line break inside a title, a place or a name cannot start a new calendar line', () => {
  for (const br of BREAKS) {
    const evil = `x${br}ATTENDEE:mailto:evil@example.com${br}BEGIN:VALARM${br}ACTION:AUDIO`
    for (const field of ['title', 'description', 'location']) {
      const ics = buildIcs(input({ [field]: evil }))
      assert.deepEqual(strangeLines(ics), [], `${field} with ${JSON.stringify(br)} injected a line`)
      assert.ok(!ics.includes('evil@example.com\r\n') || !/^ATTENDEE:mailto:evil/m.test(ics), `${field} ${JSON.stringify(br)}`)
    }
    const named = buildIcs(input({ organiser: { name: evil, email: 'a@example.com' }, attendees: [{ name: evil, email: 'b@example.com' }] }))
    assert.deepEqual(strangeLines(named), [], `a name with ${JSON.stringify(br)} injected a line`)
    assert.ok(!/^ATTENDEE:mailto:evil/m.test(named), `${JSON.stringify(br)}: an attendee line was injected through a name`)
  }
})

test('a calendar file stays well formed: begins and ends right, every line within 75 bytes, CRLF only', () => {
  const nasty = 'é'.repeat(200) + '😀'.repeat(100) + ';,\\"\' '
  const ics = buildIcs(input({ title: nasty, description: nasty, location: nasty, organiser: { name: nasty, email: 'a@example.com' } }))
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n'))
  for (const line of ics.split('\r\n')) assert.ok(new TextEncoder().encode(line).length <= 75, `a ${new TextEncoder().encode(line).length}-byte line`)
  assert.ok(!/(?<!\r)\n/.test(ics), 'a bare LF')
  assert.equal(ics.match(/BEGIN:VEVENT/g)?.length, 1)
  assert.equal(ics.match(/END:VEVENT/g)?.length, 1)
})

test('dates and times that do not exist are not turned into other ones', () => {
  assert.equal(istToIso('2026-02-31', '10:00'), null)
  assert.equal(istToIso('2025-02-29', '10:00'), null)
  assert.equal(istToIso('2026-13-01', '10:00'), null)
  assert.equal(istToIso('2026-12-30', '25:00'), null)
  assert.equal(istToIso('2026-12-30', '10:61'), null)
  assert.equal(istToIso('0000-00-00', '00:00'), null)
  assert.equal(istToIso('2026-12-30', '15:00'), '2026-12-30T09:30:00.000Z', '15:00 India time is 09:30 UTC')
  assert.equal(istToIso('2026-12-31', '23:59'), '2026-12-31T18:29:00.000Z')
  assert.equal(istToIso('2027-01-01', '00:00'), '2026-12-31T18:30:00.000Z', 'midnight India time is the evening before in UTC')
})

test('only real meeting links are recognised; no script, file or look-alike address', () => {
  for (const bad of ['javascript:alert(1)', 'data:text/html,<script>', 'file:///etc/passwd', 'http://meet.google.com/abc-defg-hij', 'https://meet.google.com.evil.example/abc', 'https://evil.example/?u=https://meet.google.com/abc', 'meet.google.com/abc', '', ' ', 'ftp://zoom.us/j/1']) {
    const p = providerOfLink(bad)
    assert.ok(p === null || p === 'other', `${JSON.stringify(bad)} was taken for ${p}`)
  }
  assert.equal(providerOfLink('https://meet.google.com/abc-defg-hij'), 'google_meet')
  assert.equal(providerOfLink('https://us02web.zoom.us/j/123456789'), 'zoom')
})
