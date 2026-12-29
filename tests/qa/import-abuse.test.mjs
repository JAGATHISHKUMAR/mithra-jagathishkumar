// QA 8: spreadsheets and CSV that are broken or hostile. An upload may be wrong in any way; it may not take the server
// down, hang it, or come back as "unexpected server error". Each case runs against its own fresh server, so one
// crash cannot hide the next.
import assert from 'node:assert/strict'
import { deflateRawSync } from 'node:zlib'
import { test } from 'node:test'
import { client, login, rawHttp, startServer } from './harness.mjs'

/** A minimal .xlsx container (zip) holding the given parts. */
function zip(entries) {
  const locals = []
  const centrals = []
  let offset = 0
  for (const e of entries) {
    const name = Buffer.from(e.name)
    const stored = e.deflate ? deflateRawSync(e.data) : e.data
    const method = e.deflate ? 8 : 0
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0)
    lh.writeUInt16LE(20, 4)
    lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(stored.length, 18)
    lh.writeUInt32LE(e.data.length, 22)
    lh.writeUInt16LE(name.length, 26)
    locals.push(lh, name, stored)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0)
    ch.writeUInt16LE(20, 4)
    ch.writeUInt16LE(20, 6)
    ch.writeUInt16LE(method, 10)
    ch.writeUInt32LE(stored.length, 20)
    ch.writeUInt32LE(e.data.length, 24)
    ch.writeUInt16LE(name.length, 28)
    ch.writeUInt32LE(offset, 42)
    centrals.push(ch, name)
    offset += 30 + name.length + stored.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}
const sheet = (rows) => `<?xml version="1.0"?><worksheet><sheetData>${rows}</sheetData></worksheet>`
const cell = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${text}</t></is></c>`
const xlsx = (sheetXml, deflate = false) => zip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from(sheetXml), deflate }])

/** Run `fn(c, post)` against a fresh server with an admin session; `post(bytes, query)` uploads a people file. */
async function onFreshServer(fn) {
  const s = await startServer()
  try {
    const c = client(s.api)
    const token = (await login(c, 'mfi.admin')).token
    const branch = (await c.get('/org', { token })).json.places.find((p) => p.level === 'branch')
    const post = (bytes, q = '?check=true&name=people.xlsx', type = 'application/octet-stream') => c.call('POST', `/org/uploads/users/file${q}`, { token, raw: bytes, contentType: type, timeout: 120_000 })
    await fn({ c, s, token, post, branch })
  } finally {
    await s.stop()
  }
}
const refused = (r, what) => assert.ok(r.status >= 400 && r.status < 500, `${what}: expected a 4xx, got ${r.status} ${r.text.slice(0, 160)}`)

test('a small, correct spreadsheet is read', () =>
  onFreshServer(async ({ post, branch }) => {
    const rows = `<row r="1">${cell('A1', 'Name')}${cell('B1', 'Role')}${cell('C1', 'Employee code')}${cell('D1', 'Place code')}${cell('E1', 'Mobile')}</row><row r="2">${cell('A2', 'Sheet Person')}${cell('B2', 'Field officer')}${cell('C2', 'SP-1')}${cell('D2', branch.code)}${cell('E2', '9876543210')}</row>`
    const r = await post(xlsx(sheet(rows)))
    assert.equal(r.status, 200, r.text.slice(0, 200))
    assert.equal(r.json.failed, 0, JSON.stringify(r.json.results))
  }))

test('a damaged spreadsheet is refused with a message, not a server error', () =>
  onFreshServer(async ({ post, s }) => {
    const good = xlsx(sheet(`<row r="1">${cell('A1', 'Name')}</row>`))
    const cases = {
      'cut in half': good.subarray(0, Math.floor(good.length / 2)),
      'only the zip signature': Buffer.from('PK\x03\x04'),
      'zip with a wild directory offset': Buffer.concat([good.subarray(0, good.length - 6), Buffer.from([0xff, 0xff, 0xff, 0x7f, 0, 0])]),
      'zip claiming 65535 entries': (() => {
        const b = Buffer.from(good)
        b.writeUInt16LE(65535, b.length - 12)
        return b
      })(),
      'bad deflate data': (() => {
        const b = zip([{ name: 'xl/worksheets/sheet1.xml', data: Buffer.from('<x/>'), deflate: false }])
        const i = b.indexOf(Buffer.from('<x/>'))
        // flag as deflate, then break the stream
        b.writeUInt16LE(8, 8)
        const cd = b.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]))
        b.writeUInt16LE(8, cd + 10)
        b.fill(0xff, i, i + 4)
        return b
      })(),
      'random bytes': Buffer.from(Array.from({ length: 5000 }, (_, i) => (i * 7919) % 256)),
      'PK then random': Buffer.concat([Buffer.from('PK'), Buffer.from(Array.from({ length: 2000 }, (_, i) => (i * 31) % 256))]),
      'a sheet that is not XML': xlsx('this is not xml <<<<'),
      'empty file': Buffer.alloc(0),
    }
    for (const [what, bytes] of Object.entries(cases)) {
      const r = await post(bytes)
      refused(r, what)
      assert.ok(s.alive(), `the server died on: ${what}`)
    }
  }))

test('a cell address that points a billion columns away does not build a billion-column row', () =>
  onFreshServer(async ({ post, s }) => {
    for (const far of ['ZZZZZ1', 'ZZZZZZ1', 'ZZZZZZZZ1', 'XFE1']) {
      const rows = `<row r="1">${cell('A1', 'Name')}${cell(far, 'far away')}</row><row r="2">${cell('A2', 'x')}</row>`
      const t = Date.now()
      const r = await post(xlsx(sheet(rows)))
      assert.ok(s.alive(), `the server died on a cell at ${far}`)
      assert.ok(r.status === 200 || (r.status >= 400 && r.status < 500), `${far}: ${r.status} ${r.text.slice(0, 160)}`)
      assert.ok(Date.now() - t < 5_000, `${far} took ${Date.now() - t} ms`)
    }
  }))

test('a spreadsheet that unpacks to a huge size is refused before it is parsed', () =>
  onFreshServer(async ({ post, s }) => {
    // about 45 MB of rows from about 50 KB of file: under the unzip cap, far over anything a people sheet needs.
    const row = '<row><c t="inlineStr"><is><t>x</t></is></c></row>'
    const body = Buffer.from(`<?xml version="1.0"?><worksheet><sheetData>${row.repeat(Math.floor(45_000_000 / row.length))}</sheetData></worksheet>`)
    const bomb = xlsx(body.toString(), true)
    assert.ok(bomb.length < 200_000, `the bomb is ${bomb.length} bytes`)
    const t = Date.now()
    const r = await post(bomb)
    assert.ok(s.alive(), 'the server died unpacking a 45 MB sheet from a 50 KB file')
    refused(r, 'unpack bomb')
    assert.ok(Date.now() - t < 3_000, `took ${Date.now() - t} ms: the file must be refused before it is parsed`)
    // and it is still serving
    assert.equal((await client(s.api).get('/auth/status')).status, 200)
  }))

test('a zip with a part that claims more than the unzip cap is refused', () =>
  onFreshServer(async ({ post, s }) => {
    const huge = Buffer.alloc(60_000_000, 0x20)
    const bomb = xlsx(`<worksheet><sheetData>${huge.toString()}</sheetData></worksheet>`, true)
    const r = await post(bomb)
    assert.ok(s.alive())
    refused(r, 'over the cap')
  }))

test('a huge CSV is refused by its size or its row count, not read into memory first', () =>
  onFreshServer(async ({ post, s }) => {
    const line = 'a,b,c\n'
    const csv = Buffer.from('Name,Role,Employee code\n' + line.repeat(Math.floor(19_000_000 / line.length)))
    const t = Date.now()
    const r = await post(csv, '?check=true&name=big.csv', 'text/csv')
    assert.ok(s.alive(), 'the server died on a 19 MB CSV')
    refused(r, '3 million rows')
    assert.ok(Date.now() - t < 3_000, `took ${Date.now() - t} ms: the lines must be counted before they are read`)
    const r2 = await post(Buffer.concat([Buffer.from('Name\n"'), Buffer.alloc(19_000_000, 0x41)]), '?check=true&name=quote.csv', 'text/csv')
    assert.ok(s.alive())
    assert.ok(r2.status < 500, `an unterminated quote 19 MB long → ${r2.status}`)
    assert.ok(Date.now() - t < 40_000)
  }))

test('odd CSV: byte-order mark, old Mac line ends, NUL bytes, bad UTF-8, a thousand columns, duplicate headings', () =>
  onFreshServer(async ({ post, s, branch }) => {
    const head = `Name,Role,Employee code,Place code`
    const row = (n) => `Odd ${n},Field officer,OD-${n},${branch.code}`
    const cases = {
      bom: '\uFEFF' + head + '\n' + row(1),
      'cr only': head + '\r' + row(2),
      'crlf': head + '\r\n' + row(3) + '\r\n',
      nul: head + '\n' + row(4).replace('Odd', 'Odd\u0000'),
      'bad utf8': Buffer.concat([Buffer.from(head + '\n'), Buffer.from([0xff, 0xfe, 0xfd]), Buffer.from(',Field officer,OD-5,' + branch.code)]),
      'thousand columns': Array.from({ length: 1000 }, (_, i) => `c${i}`).join(',') + '\n' + Array.from({ length: 1000 }, (_, i) => i).join(','),
      'duplicate headings': 'Name,Name,Name,Role\na,b,c,Field officer',
      'only headings': head,
      'blank lines': '\n\n\n' + head + '\n\n' + row(6) + '\n\n',
      'formula cells': head + '\n' + '=HYPERLINK("http://evil","x"),Field officer,@SUM(1+1),' + branch.code,
      'tabs': head.replaceAll(',', '\t') + '\n' + row(7).replaceAll(',', '\t'),
      'quotes inside': head + '\n' + '"Quote ""Q"" Person","Field officer","OD-8","' + branch.code + '"',
    }
    for (const [what, text] of Object.entries(cases)) {
      const r = await post(typeof text === 'string' ? Buffer.from(text) : text, '?check=true&name=odd.csv', 'text/csv')
      assert.ok(r.status === 200 || (r.status >= 400 && r.status < 500), `${what}: ${r.status} ${r.text.slice(0, 160)}`)
      assert.ok(s.alive(), `the server died on: ${what}`)
    }
  }))

test('text that is not a file at all, sent as a file', () =>
  onFreshServer(async ({ post, s }) => {
    for (const [what, bytes, type] of [['json', Buffer.from('{"a":'.repeat(1000)), 'application/json'], ['xml bomb', Buffer.from('<?xml version="1.0"?><!DOCTYPE l [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><l>&b;</l>'), 'application/xml'], ['deep xml', Buffer.from('<a>'.repeat(50_000)), 'application/xml'], ['html', Buffer.from('<html><body>hi</body></html>'), 'text/html'], ['binary', Buffer.from(Array.from({ length: 4000 }, (_, i) => i % 256)), 'application/octet-stream']]) {
      const r = await post(bytes, '?check=true&name=what.dat', type)
      assert.ok(r.status === 200 || (r.status >= 400 && r.status < 500), `${what}: ${r.status} ${r.text.slice(0, 160)}`)
      assert.ok(s.alive(), `the server died on: ${what}`)
    }
    const garbage = await rawHttp(s.port, 'POST /api/v1/org/uploads/users/file HTTP/1.1\r\nHost: x\r\nContent-Length: 5\r\n\r\nabc', { timeout: 1500 })
    assert.ok(garbage.status === 0 || garbage.status >= 400, 'a body shorter than promised')
    assert.ok(s.alive())
  }))
