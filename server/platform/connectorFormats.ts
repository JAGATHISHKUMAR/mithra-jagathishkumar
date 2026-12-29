/**
 * What other systems send, turned into the plain objects a connector maps: JSON, XML (also SOAP), CSV and Excel
 * (.xlsx) files, and web forms. CSV and Excel rows become objects keyed by their header row, so "Loan No" in a file
 * maps like "loan_no" in JSON. Excel dates become YYYY-MM-DD.
 */
import { inflateRawSync } from 'node:zlib'
import { XMLBuilder, XMLParser } from 'fast-xml-parser'

export const FORMATS = ['auto', 'json', 'xml', 'csv', 'xlsx'] as const
export type Format = (typeof FORMATS)[number]

export class FormatError extends Error {}

// ---------- CSV ----------

/** Rows of cells; comma, semicolon or tab separated, with quotes (as Excel and Google Sheets save it). */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const first = src.split('\n', 1)[0] ?? ''
  const count = (ch: string) => first.split(ch).length - 1
  const sep = count('\t') > 0 ? '\t' : count(';') > count(',') ? ';' : count('|') > count(',') ? '|' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"' && cell === '') quoted = true
    else if (ch === sep) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows.map((r) => r.map((c) => c.trim())).filter((r) => r.some((c) => c !== ''))
}

/** Header row + rows → objects. Empty cells are left out; a repeated header gets " 2", " 3". */
export function tableToRecords(rows: string[][]): Record<string, string>[] {
  if (!rows.length) return []
  const seen = new Map<string, number>()
  const header = rows[0].map((h, i) => {
    const name = h.trim() || `Column ${i + 1}`
    const n = (seen.get(name) ?? 0) + 1
    seen.set(name, n)
    return n > 1 ? `${name} ${n}` : name
  })
  return rows.slice(1).map((r) => Object.fromEntries(header.flatMap((h, i) => (r[i] !== undefined && r[i] !== '' ? [[h, r[i]]] : []))))
}

// ---------- Excel (.xlsx): a zip of XML parts; the first sheet is read ----------

/** An .xlsx is a zip: read the parts that matter. Anything wrong with the container is a FormatError, never a crash. */
function unzip(buf: Buffer): Map<string, Buffer> {
  try {
    return unzipParts(buf)
  } catch (e) {
    if (e instanceof FormatError) throw e
    // Out-of-range reads in a damaged directory, bad compressed data, or a part that unpacks past the cap.
    const tooBig = e instanceof RangeError && (e as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE'
    throw new FormatError(tooBig ? 'That Excel file is too large once unpacked.' : 'The Excel file is damaged or not an .xlsx file.')
  }
}

function unzipParts(buf: Buffer): Map<string, Buffer> {
  // The end of central directory record: signature 0x06054b50, within the last 64 kB.
  let eocd = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new FormatError('That is not an Excel (.xlsx) file.')
  const count = buf.readUInt16LE(eocd + 10)
  let p = buf.readUInt32LE(eocd + 16)
  const out = new Map<string, Buffer>()
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw new FormatError('The Excel file is damaged.')
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const extraLen = buf.readUInt16LE(p + 30)
    const commentLen = buf.readUInt16LE(p + 32)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8')
    p += 46 + nameLen + extraLen + commentLen
    if (!/^xl\/(workbook\.xml|sharedStrings\.xml|styles\.xml|worksheets\/sheet\d+\.xml|_rels\/workbook\.xml\.rels)$/.test(name)) continue
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) out.set(name, data)
    else if (method === 8) out.set(name, inflateRawSync(data, { maxOutputLength: 50_000_000 }))
    else throw new FormatError('The Excel file uses a compression MITHRA cannot read; save it again as .xlsx or CSV.')
  }
  return out
}

const xml = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, trimValues: false, isArray: (name) => ['row', 'c', 'si', 'r', 'xf', 'numFmt', 'sheet', 'Relationship'].includes(name) })
const asArray = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])
const textOf = (v: unknown): string => {
  if (v === undefined || v === null) return ''
  if (typeof v === 'string' || typeof v === 'number') return String(v)
  if (typeof v === 'object' && '#text' in (v as object)) return String((v as { '#text': unknown })['#text'])
  return ''
}
/** "B12" → column index 1. */
const colOf = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1
/** Built-in date formats (14–22, 45–47) and custom formats with day, month or year parts. */
const isDateFormat = (id: number, code?: string) => (id >= 14 && id <= 22) || (id >= 45 && id <= 47) || (!!code && /[dmy]/i.test(code.replace(/"[^"]*"|\[[^\]]*\]/g, '')) && !/^[#0.,%\s]+$/.test(code))
const excelDate = (n: number) => {
  const d = new Date(Date.UTC(1899, 11, 30) + Math.round(n * 86_400_000))
  return n % 1 === 0 ? d.toISOString().slice(0, 10) : d.toISOString().replace('.000Z', 'Z')
}

/** The most rows a spreadsheet may hold before it is read (the file is parsed whole, so this keeps a small file from becoming millions of rows in memory). */
export const MAX_SHEET_ROWS = 200_000
/** Excel's own last column is XFD (16,384th): a cell address further out is not a real cell. */
const MAX_COLUMNS = 16_384

function countRows(b: Buffer, limit: number): number {
  let n = 0
  for (let i = b.indexOf('<row'); i !== -1; i = b.indexOf('<row', i + 4)) if (++n > limit) break
  return n
}

export function readXlsx(buf: Buffer, maxRows = MAX_SHEET_ROWS): Record<string, string>[] {
  const parts = unzip(buf)
  // Counted before anything is parsed: parsing 45 MB of rows from a 50 KB file froze the server for ten seconds.
  for (const [name, part] of parts) if (/worksheets\/sheet\d+\.xml$/.test(name) && countRows(part, maxRows) > maxRows) throw new FormatError(`That sheet has more than ${maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`)
  const get = (name: string) => {
    const b = parts.get(name)
    if (!b) return null
    try {
      return xml.parse(b.toString('utf8')) as Record<string, unknown>
    } catch {
      throw new FormatError('The Excel file has a part that cannot be read: it is damaged.')
    }
  }
  // The first sheet in the workbook's order.
  let sheetPath = 'xl/worksheets/sheet1.xml'
  const wb = get('xl/workbook.xml') as { workbook?: { sheets?: { sheet?: { '@id'?: string }[] } } } | null
  const rels = get('xl/_rels/workbook.xml.rels') as { Relationships?: { Relationship?: { '@Id': string; '@Target': string }[] } } | null
  const firstId = wb?.workbook?.sheets?.sheet?.[0]?.['@id']
  const target = rels?.Relationships?.Relationship?.find((r) => r['@Id'] === firstId)?.['@Target']
  if (target) sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`
  const sheet = get(sheetPath) as { worksheet?: { sheetData?: { row?: { c?: Record<string, unknown>[] }[] } } } | null
  if (!sheet) throw new FormatError('The Excel file has no sheet MITHRA can read.')
  const shared = asArray((get('xl/sharedStrings.xml') as { sst?: { si?: unknown[] } } | null)?.sst?.si).map((si) => {
    const s = si as { t?: unknown; r?: { t?: unknown }[] }
    return s.t !== undefined ? textOf(s.t) : asArray(s.r).map((r) => textOf(r.t)).join('')
  })
  const styles = get('xl/styles.xml') as { styleSheet?: { numFmts?: { numFmt?: { '@numFmtId': string; '@formatCode': string }[] }; cellXfs?: { xf?: { '@numFmtId'?: string }[] } } } | null
  const codes = new Map(asArray(styles?.styleSheet?.numFmts?.numFmt).map((f) => [Number(f['@numFmtId']), f['@formatCode']]))
  const dateStyle = asArray(styles?.styleSheet?.cellXfs?.xf).map((x) => {
    const id = Number(x['@numFmtId'] ?? 0)
    return isDateFormat(id, codes.get(id))
  })
  const rows: string[][] = []
  for (const r of asArray(sheet.worksheet?.sheetData?.row)) {
    const cells: string[] = []
    for (const c of asArray(r.c)) {
      const ref = String(c['@r'] ?? '')
      const i = ref ? colOf(ref) : cells.length
      if (!(i >= 0 && i < MAX_COLUMNS)) continue
      const type = String(c['@t'] ?? 'n')
      const v = textOf(c.v)
      let value = ''
      if (type === 's') value = shared[Number(v)] ?? ''
      else if (type === 'inlineStr') value = textOf((c.is as { t?: unknown } | undefined)?.t)
      else if (type === 'b') value = v === '1' ? 'true' : 'false'
      else if (type === 'str' || type === 'e') value = v
      else if (v !== '' && dateStyle[Number(c['@s'] ?? 0)]) value = excelDate(Number(v))
      else value = v
      cells[i] = value.trim()
    }
    rows.push(Array.from(cells, (x) => x ?? ''))
  }
  return tableToRecords(rows.filter((r) => r.some((c) => c !== '')))
}

// ---------- XML ----------

const xmlIn = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, trimValues: true, processEntities: true, htmlEntities: false })

/** XML (and SOAP: the envelope is kept, so a list path reads Envelope.Body.…) as plain objects. Namespaces are dropped. */
export function parseXml(text: string): unknown {
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) throw new FormatError('XML with a DOCTYPE or ENTITY is not accepted.')
  try {
    const v = xmlIn.parse(text, true) as Record<string, unknown>
    delete v['?xml']
    return v
  } catch (e) {
    throw new FormatError(`That is not valid XML: ${e instanceof Error ? e.message.split('\n')[0] : 'unreadable'}.`)
  }
}

const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@', format: false, suppressEmptyNode: true })
/** An object as XML under one root element. */
export const toXml = (root: string, obj: unknown) => `<?xml version="1.0" encoding="UTF-8"?>${builder.build({ [root]: obj }) as string}`

// ---------- Any payload ----------

const kindOf = (contentType: string, name: string, buf: Buffer): Exclude<Format, 'auto'> | 'form' => {
  const ct = contentType.toLowerCase()
  if (/json/.test(ct)) return 'json'
  if (/xml/.test(ct)) return 'xml'
  if (/csv|tab-separated/.test(ct) || /\.(csv|tsv|txt)$/i.test(name)) return 'csv'
  if (/spreadsheetml|ms-excel/.test(ct) || /\.xlsx$/i.test(name) || (buf[0] === 0x50 && buf[1] === 0x4b)) return 'xlsx'
  if (/x-www-form-urlencoded/.test(ct)) return 'form'
  const head = buf.subarray(0, 200).toString('utf8').trimStart()
  if (head.startsWith('{') || head.startsWith('[')) return 'json'
  if (head.startsWith('<')) return 'xml'
  return 'csv'
}

/** Decode what came in. `format` overrides what the content type or file name says. */
export function decodePayload(buf: Buffer, contentType = '', name = '', format: Format = 'auto', maxRows = MAX_SHEET_ROWS): unknown {
  const kind = format === 'auto' ? kindOf(contentType, name, buf) : format
  if (kind === 'xlsx') {
    if (/\.xls$/i.test(name)) throw new FormatError('Old .xls files cannot be read: save it as .xlsx or CSV.')
    return readXlsx(buf, maxRows)
  }
  const text = buf.toString('utf8').replace(/^\uFEFF/, '')
  if (kind === 'json') {
    try {
      return JSON.parse(text) as unknown
    } catch {
      throw new FormatError('That is not valid JSON.')
    }
  }
  if (kind === 'xml') return parseXml(text)
  if (kind === 'form') return Object.fromEntries(new URLSearchParams(text))
  // Lines are counted before the (slow, character by character) reading starts: a 19 MB file of one-letter lines is millions of rows.
  let lines = 1
  for (let i = buf.indexOf(10); i !== -1 && lines <= maxRows + 2; i = buf.indexOf(10, i + 1)) lines++
  if (lines > maxRows + 2) throw new FormatError(`That file has more than ${maxRows.toLocaleString('en-IN')} rows. Split it into smaller files.`)
  return tableToRecords(parseCsv(text))
}
