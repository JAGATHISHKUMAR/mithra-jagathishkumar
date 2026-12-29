/** Reading the other system's records: paths into its payload, mapping rows onto a record type, logging each run. */
import { z } from 'zod/v4'
import { fieldsOf, workflowOf, type FieldDef } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { decodePayload, FormatError, type Format } from '../connectorFormats.ts'
import { createRecord, updateRecord } from '../data.ts'
import { actorStore, newId, nowIso, platformDb, SYSTEM_ACTOR, tenantId, tx } from '../db.ts'
import { makeResolver } from '../onboarding.ts'
import { latestSnapshot, PlatformError } from '../registry.ts'
import { workObjects } from '../work.ts'
import { runTransition } from '../workflow.ts'
import { CHUNK, Mapping, MAX_ROWS, type Row } from './model.ts'

// ---------- Reading the other system's records ----------

/** A value at a path like `customer.mobile` or `loans[0].id` (also `loans.0.id`). */
export function at(obj: unknown, path: string): unknown {
  if (!path) return obj
  if (obj && typeof obj === 'object' && path in obj) return (obj as Record<string, unknown>)[path]
  let cur: unknown = obj
  for (const part of path.replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean)) {
    if (cur === null || cur === undefined || typeof cur !== 'object') return undefined
    cur = (cur as Record<string, unknown>)[part]
  }
  return cur
}

/** The list of records in a payload: the list at `list_path`, a bare list, or one record. */
export function rowsOf(payload: unknown, listPath: string): unknown[] {
  const v = listPath ? at(payload, listPath) : payload
  // A CSV or Excel file is already a list: the list path is for JSON and XML.
  if (v === undefined && Array.isArray(payload)) return payload
  if (Array.isArray(v)) return v
  if (v && typeof v === 'object') {
    // A common shape without a list path: { data: [...] } / { items: [...] } / { records: [...] } / OData { d: { results } }.
    if (!listPath) {
      for (const k of ['data', 'items', 'records', 'results', 'loans', 'value']) if (Array.isArray((v as Record<string, unknown>)[k])) return (v as Record<string, unknown>)[k] as unknown[]
      const d = (v as Record<string, unknown>).d as Record<string, unknown> | undefined
      if (d && Array.isArray(d.results)) return d.results
    }
    return [v]
  }
  return []
}

export type Outcome = { row: number; key: string | null; action: 'created' | 'updated' | 'failed'; id?: string; errors?: string[] }
export class CheckOnly extends Error {}

/** OData v2 writes dates as /Date(1700000000000)/; everyone else understands ISO. */
export const ODATA_DATE = /^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/
export const connectorActor = (c: Row) => ({ ...SYSTEM_ACTOR, id: `system:connector:${c.connector_id}`, name: c.name, tenant_id: c.tenant_id })

/** Map and save the rows (or, with `check`, map and test them without saving anything), 500 at a time. */
export function applyRows(c: Row, rows: unknown[], check: boolean, offset = 0): Outcome[] {
  const { snap } = latestSnapshot()
  const mapping = JSON.parse(c.mapping) as z.infer<typeof Mapping>
  const fields = new Map(fieldsOf(snap, c.object).map((f) => [f.api_name, f]))
  const resolve = makeResolver(snap)
  const actor = connectorActor(c)
  const outcomes: Outcome[] = []
  // Field work: who it goes to, and the workflow's "assign" step when it gets a person.
  const work = workObjects(snap).find((w) => w.object === c.object)?.work
  const wf = work ? workflowOf(snap, c.object) : null
  const assignStep = wf?.transitions.find((t) => t.api_name === 'assign')
  const takeAssign = (id: string) => {
    if (!wf || !assignStep) return
    const cur = (JSON.parse((platformDb().prepare('SELECT data FROM rec WHERE tenant_id = ? AND id = ?').get(tenantId(), id) as { data: string }).data) as RecordData)[wf.state_field]
    if (typeof cur !== 'string' || !assignStep.from.includes(cur)) return
    try {
      runTransition(c.object, id, 'assign', {})
    } catch {
      // The person stands; the stage stays where it was (the workflow said no).
    }
  }
  const value = (f: FieldDef, raw: unknown): { value: unknown } | { error: string } => {
    if (typeof raw === 'string') {
      const od = ODATA_DATE.exec(raw)
      if (od) raw = new Date(Number(od[1])).toISOString()
      if (f.datatype === 'date' && typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(raw)) raw = raw.slice(0, 10)
      return resolve(f, raw as string)
    }
    if (typeof raw === 'number' && (f.datatype === 'text' || f.datatype === 'phone' || f.datatype === 'lookup' || f.datatype === 'picklist')) return resolve(f, String(raw))
    if (typeof raw === 'boolean' && f.datatype !== 'checkbox') return resolve(f, String(raw))
    // Numbers, ticks and { lat, lng } go as they are; the record's own checks still apply.
    return { value: raw }
  }
  const run = (part: unknown[], base: number) =>
    part.forEach((item, i) => {
      const row = base + i
      const data: RecordData = {}
      const errors: string[] = []
      for (const m of mapping) {
        const f = fields.get(m.to)
        if (!f) continue
        const raw = at(item, m.from)
        if (raw === undefined || raw === null || raw === '') continue
        const r = value(f, raw)
        if ('error' in r) errors.push(r.error)
        else data[m.to] = r.value as RecordData[string]
      }
      const key = data[c.match_field] === undefined ? null : String(data[c.match_field])
      if (key === null) errors.push(`No ${fields.get(c.match_field)?.label ?? c.match_field}: it is needed to match the record.`)
      if (errors.length) return void outcomes.push({ row, key, action: 'failed', errors })
      try {
        const found = platformDb().prepare('SELECT id, data FROM rec WHERE tenant_id = ? AND object = ? AND deleted_at IS NULL AND json_extract(data, ?) = ?').get(tenantId(), c.object, `$.${c.match_field}`, data[c.match_field] as string | number) as { id: string; data: string } | undefined
        const af = work?.assignee_field
        if (found) {
          const before = af ? (JSON.parse(found.data) as RecordData)[af] : undefined
          const id = updateRecord(c.object, found.id, data, null).id
          if (af && data[af] && data[af] !== before) takeAssign(id)
          outcomes.push({ row, key, action: 'updated', id })
        } else {
          if (af && !data[af] && c.assign_to) data[af] = c.assign_to
          const id = createRecord(c.object, data, undefined, actor.id).id
          if (af && data[af]) takeAssign(id)
          outcomes.push({ row, key, action: 'created', id })
        }
      } catch (e) {
        if (!(e instanceof PlatformError)) throw e
        outcomes.push({ row, key, action: 'failed', errors: e.issues?.length ? e.issues.map((x) => x.message) : [e.message] })
      }
    })
  // Changes are made as the connector, so its own records are never written back to it.
  actorStore.run(actor, () => {
    for (let s = 0; s < rows.length; s += CHUNK) {
      try {
        tx(() => {
          run(rows.slice(s, s + CHUNK), offset + s)
          if (check) throw new CheckOnly()
        })
      } catch (e) {
        if (!(e instanceof CheckOnly)) throw e
      }
    }
  })
  return outcomes
}

export type Source = 'push' | 'pull' | 'test' | 'file' | 'upload'
/** Log a run and say what happened. A run that could not start (no answer, a refused sign-in) logs its reason. */
export function logRun(c: Row, source: Source, check: boolean, outcomes: Outcome[], extra: { pages?: number; error?: string; file?: string } = {}) {
  const count = (a: Outcome['action']) => outcomes.filter((o) => o.action === a).length
  const summary = { received: outcomes.length, created: count('created'), updated: count('updated'), failed: count('failed') }
  const problems = [
    ...(extra.file ? [{ row: -2, key: extra.file, errors: [] as string[] }] : []),
    ...(extra.error ? [{ row: -1, key: null, errors: [extra.error] }] : []),
    ...outcomes.filter((o) => o.action === 'failed').slice(0, 20).map((o) => ({ row: o.row, key: o.key, errors: o.errors })),
  ]
  platformDb()
    .prepare('INSERT INTO connector_log (tenant_id, log_id, connector_id, source, test, received, created, updated, failed, problems, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(c.tenant_id, newId('clg'), c.connector_id, source, check ? 1 : 0, summary.received, summary.created, summary.updated, summary.failed, JSON.stringify(problems), nowIso())
  if (!check && outcomes.length) platformDb().prepare('UPDATE connector SET last_received_at = ? WHERE connector_id = ?').run(nowIso(), c.connector_id)
  // In a test nothing was saved: say what would have happened, without record ids.
  return { ...summary, test: check, pages: extra.pages, file: extra.file, results: outcomes.slice(0, 100).map((o) => (check ? { ...o, id: undefined } : o)) }
}

export function apply(c: Row, payload: unknown, source: Source, check: boolean, file?: string) {
  const rows = rowsOf(payload, c.list_path)
  if (rows.length > MAX_ROWS) throw new PlatformError(413, 'TOO_MANY_ROWS', `At most ${MAX_ROWS} records at a time; this has ${rows.length}.`, { remediation: 'Send them in smaller batches.' })
  return logRun(c, source, check, applyRows(c, rows, check), { file })
}

/** Decode raw bytes as the connector expects (JSON, XML, CSV, Excel); format problems are 422s. */
export function decode(buf: Buffer, contentType: string, name: string, format: Format) {
  try {
    return decodePayload(buf, contentType, name, format)
  } catch (e) {
    if (e instanceof FormatError) throw new PlatformError(422, 'UNREADABLE', e.message)
    throw e
  }
}
