/** Reading spreadsheets for Admin → Setup: CSV (as Excel and Google Sheets save it) or rows pasted from a sheet. */

/** Rows of cells. Tab-separated when pasted from a spreadsheet, otherwise comma (or semicolon) separated, with quotes. */
export function parseSheet(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const first = src.split('\n', 1)[0] ?? ''
  const sep = first.includes('\t') ? '\t' : (first.match(/;/g)?.length ?? 0) > (first.match(/,/g)?.length ?? 0) ? ';' : ','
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

const squash = (s: string) => s.toLowerCase().replace(/^mw__/, '').replace(/[^a-z0-9]/g, '')

/** Words people use in their sheets for the same thing. */
const ALIASES: Record<string, string[]> = {
  name: ['name', 'fullname', 'customername', 'clientname', 'title'],
  phone: ['phone', 'mobile', 'mobileno', 'mobilenumber', 'phonenumber', 'contact', 'contactnumber'],
  email: ['email', 'emailid', 'mail'],
  address: ['address', 'fulladdress', 'addr'],
  latitude: ['latitude', 'lat'],
  longitude: ['longitude', 'lng', 'long', 'lon'],
}

export type Target = { key: string; label: string }

/**
 * Suggest a target for each column: the same name as a field's label or API name, then a known synonym. A column is
 * never matched twice. The admin sees every match and can change it.
 */
export function suggestMapping(headers: string[], targets: Target[]): string[] {
  const used = new Set<string>()
  const pick = (h: string) => {
    const s = squash(h)
    let t = targets.find((x) => !used.has(x.key) && (squash(x.label) === s || squash(x.key) === s))
    if (!t) {
      const group = Object.values(ALIASES).find((g) => g.includes(s))
      if (group) t = targets.find((x) => !used.has(x.key) && group.some((g) => squash(x.label).endsWith(g) || squash(x.key).endsWith(g)))
    }
    if (!t) return ''
    used.add(t.key)
    return t.key
  }
  return headers.map(pick)
}

/** A CSV file of the given headers and rows, with quotes where needed. */
export function toCsv(rows: string[][]): string {
  const q = (v: string) => {
    // A spreadsheet runs a cell that starts like a formula; a leading quote mark keeps it as text. Numbers and phones stay.
    const c = /^[=+\-@\t\r]/.test(v) && !/^[+-]?[\d\s.,]+$/.test(v) ? `'${v}` : v
    return /[",\n\r]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c
  }
  return `\uFEFF${rows.map((r) => r.map(q).join(',')).join('\r\n')}\r\n`
}

export function downloadText(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
