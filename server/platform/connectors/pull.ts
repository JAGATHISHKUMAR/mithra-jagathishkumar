/** Pull: sign in, page through the other system's API, and save what changed since the last pull. */
import { decodePayload, FormatError } from '../connectorFormats.ts'
import { nowIso, platformDb } from '../db.ts'
import { PlatformError } from '../registry.ts'
import { MAX_ROWS, type Pull, pullOf, type Row, SINCE_FORMATS } from './model.ts'
import { applyRows, at, logRun, type Outcome, rowsOf } from './ingest.ts'
import { callPolitely, PullError, signIn, tokens } from './signin.ts'

// ---------- Pull: sign in, page through, save ----------

export const pad = (n: number) => String(n).padStart(2, '0')
/** {since} as the other system wants it. */
export function formatSince(d: Date, f: (typeof SINCE_FORMATS)[number]) {
  if (f === 'epoch_ms') return String(d.getTime())
  if (f === 'epoch_s') return String(Math.floor(d.getTime() / 1000))
  if (f === 'date') return d.toISOString().slice(0, 10)
  if (f === 'iso_no_zone') return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}T${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z')
}
export const SINCE_OVERLAP_MS = 5 * 60_000

/** A value placed in a body: escaped for JSON, XML or a form. */
export const escapeFor = (contentType: string) => (v: string) =>
  contentType === 'application/json' ? JSON.stringify(v).slice(1, -1) : contentType.includes('xml') ? v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;') : encodeURIComponent(v)

/** The address of the page after this one (paging by URL parameter), or null when there is none. */
export function nextPage(paging: Pull['paging'], json: unknown, current: string, pagesDone: number, rowsSoFar = 0): string | null {
  if (paging.kind === 'none') return null
  if (paging.kind === 'next_link') {
    const v = at(json, paging.path)
    return typeof v === 'string' && v ? new URL(v, current).toString() : null
  }
  const u = new URL(current)
  if (paging.kind === 'cursor') {
    const v = at(json, paging.path)
    if (v === undefined || v === null || v === '' || v === false) return null
    u.searchParams.set(paging.param, String(v))
    return u.toString()
  }
  if (paging.kind === 'offset') {
    u.searchParams.set(paging.param, String(rowsSoFar))
    return u.toString()
  }
  u.searchParams.set(paging.param, String(paging.start + pagesDone))
  return u.toString()
}

/** Fetch every page (or, with `check`, the first one) and save it. Failures are logged and thrown as PullError. */
export async function pullNow(c: Row, check: boolean) {
  const p = pullOf(c)
  if (!p) throw new PlatformError(422, 'NO_PULL', 'This connector has no address to pull from.', { remediation: 'Add the other system’s API address, or let it send records to MITHRA instead.' })
  const started = new Date()
  const outcomes: Outcome[] = []
  let pages = 0
  let ok = false
  try {
    const { headers, address } = await signIn(c, p)
    const since = formatSince(c.last_pull_ok_at ? new Date(Date.parse(c.last_pull_ok_at) - SINCE_OVERLAP_MS) : new Date(0), p.since_format)
    const vars = { since, page: String(p.paging.kind === 'page' ? p.paging.start : 1), cursor: '', offset: '0' }
    const inTemplate = (k: string) => p.url.includes(`{${k}}`) || p.body.includes(`{${k}}`)
    const render = (t: string, esc: (v: string) => string) => t.replace(/\{(since|page|cursor|offset)\}/g, (_m, k: keyof typeof vars) => esc(vars[k]))
    const reqHeaders: Record<string, string> = { Accept: 'application/json, application/xml;q=0.9, text/csv;q=0.8, */*;q=0.5', ...headers }
    if (p.method === 'POST') reqHeaders['Content-Type'] = `${p.content_type}${p.content_type.includes('xml') || p.content_type.includes('json') ? '; charset=utf-8' : ''}`
    if (p.soap_action) reqHeaders.SOAPAction = p.soap_action
    let url: string | null = address(render(p.url, encodeURIComponent))
    let body = p.method === 'POST' ? render(p.body, escapeFor(p.content_type)) : undefined
    const origin = new URL(url).origin
    while (url && pages < (check ? 1 : p.max_pages)) {
      const got = await callPolitely(url, { method: p.method, headers: reqHeaders, body, maxBytes: 10_000_000 })
      if (got.status === 401 || got.status === 403) {
        tokens.delete(c.connector_id)
        throw new PullError(`The other system refused the sign-in (${got.status}). Check the key, password or token saved for pulling.`)
      }
      if (got.status < 200 || got.status >= 300) throw new PullError(`The other system answered ${got.status}${got.body.length ? `: ${got.body.toString('utf8').slice(0, 160).replace(/\s+/g, ' ')}` : ''}. Check the address with its team.`)
      // Zoho answers 204 with no body when there are no records.
      let payload: unknown = null
      if (got.body.length && got.body.toString('utf8').trim()) {
        try {
          payload = decodePayload(got.body, String(got.headers['content-type'] ?? ''), '', p.format)
        } catch (e) {
          throw new PullError(e instanceof FormatError ? `Their answer could not be read: ${e.message}` : 'Their answer could not be read.')
        }
      }
      const rows = payload === null ? [] : rowsOf(payload, c.list_path)
      pages++
      if (rows.length > MAX_ROWS) throw new PullError(`A page has ${rows.length} records; ask for at most ${MAX_ROWS} a page (e.g. limit=500).`)
      outcomes.push(...applyRows(c, rows, check, outcomes.length))
      if (!rows.length) break
      // The next page.
      const pg = p.paging
      if (pg.kind === 'none') break
      if (pg.kind === 'offset' && rows.length < pg.size) break
      const usesTemplate = (pg.kind === 'cursor' && inTemplate('cursor')) || (pg.kind === 'page' && inTemplate('page')) || (pg.kind === 'offset' && inTemplate('offset'))
      if (usesTemplate) {
        if (pg.kind === 'cursor') {
          const v = at(payload, pg.path)
          if (v === undefined || v === null || v === '' || v === false) break
          vars.cursor = String(v)
        } else if (pg.kind === 'page') vars.page = String(pg.start + pages)
        else vars.offset = String(outcomes.length)
        url = address(render(p.url, encodeURIComponent))
        body = p.method === 'POST' ? render(p.body, escapeFor(p.content_type)) : undefined
      } else {
        const n = nextPage(pg, payload, url, pages, outcomes.length)
        url = n && pg.kind === 'next_link' ? address(n) : n
      }
      // The next page must be on the same system: its sign-in is never sent anywhere else.
      if (url && new URL(url).origin !== origin) throw new PullError('The next page is on a different address; stopped there.')
    }
    ok = true
  } catch (e) {
    if (!(e instanceof PullError)) throw e
    logRun(c, check ? 'test' : 'pull', check, outcomes, { pages, error: e.message })
    throw new PlatformError(502, 'PULL_FAILED', e.message)
  } finally {
    if (!check) platformDb().prepare('UPDATE connector SET last_pull_at = ?, last_pull_ok_at = COALESCE(?, last_pull_ok_at) WHERE connector_id = ?').run(nowIso(), ok ? started.toISOString() : null, c.connector_id)
  }
  return logRun(c, check ? 'test' : 'pull', check, outcomes, { pages })
}
