/**
 * Work across modules: every object that declares `work` (an assignee, a due date and where it happens) is field
 * work, whatever the industry. This turns those records into one list for the field app's Today, My work and map,
 * and for a manager's team view, without any module-specific code.
 */
import { fieldOf, fieldsOf, TEAM_OBJECT, workflowOf, type Snapshot, type WorkDef } from '../../shared/metadata.ts'
import { recordName, type GeoValue, type RecordData } from '../../shared/records.ts'
import { compileWel, evaluateWel } from '../../shared/wel.ts'
import { currentActor, platformDb, tenantId } from './db.ts'
import { eachSlim, namesOfIds, todayIst, type SlimRecord } from './data.ts'
import { conjuncts, welToSql, type SqlPart } from './welSql.ts'
import { latestSnapshot, PlatformError } from './registry.ts'

export type WorkItem = {
  object: string
  object_label: string
  noun: string
  id: string
  title: string
  /** YYYY-MM-DD (India time). Null when the record has no due date yet. */
  due: string | null
  /** HH:mm, when the work has a time. */
  due_time: string | null
  overdue: boolean
  done: boolean
  state: { value: string; label: string; category: 'open' | 'in_progress' | 'closed' } | null
  assignee: { id: string; name: string } | null
  location: { lat: number; lng: number; from: string } | null
  subjects: { field: string; label: string; datatype: string; value: unknown; display: string }[]
  app: { api_name: string; label: string; color?: string; icon?: string } | null
  updated_at: string
  /** Added as labelled synthetic sample data, not real work. */
  synthetic: boolean
}

export type WorkScope = 'me' | 'team'

const order = new Intl.Collator()
const IST_MS = 5.5 * 3_600_000
const istParts = (iso: string) => {
  const d = new Date(Date.parse(iso) + IST_MS).toISOString()
  return { date: d.slice(0, 10), time: d.slice(11, 16) }
}

function rawRecord(id: string): { object: string; data: RecordData } | null {
  const r = platformDb().prepare('SELECT object, data FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL').get(tenantId(), id) as { object: string; data: string } | undefined
  return r ? { object: r.object, data: JSON.parse(r.data) as RecordData } : null
}

const isGeo = (v: unknown): v is GeoValue => !!v && typeof v === 'object' && typeof (v as GeoValue).lat === 'number' && typeof (v as GeoValue).lng === 'number'

/** The objects that declare field work, in the order they were published. */
export function workObjects(snap: Snapshot): { object: string; work: WorkDef }[] {
  return Object.values(snap.objects)
    .filter((o) => o.work)
    .map((o) => ({ object: o.api_name, work: o.work! }))
}

/**
 * How one work type reads its records: done (its "done when" rule, else a closed workflow state), the state, and the
 * due date in India time. My work, Team and Customers all count work through this, so they always agree.
 */
export function workReader(snap: Snapshot, object: string, work: WorkDef) {
  const wf = workflowOf(snap, object)
  const fieldSet = new Set([...fieldsOf(snap, object).map((f) => f.api_name), 'id', 'created_at', 'updated_at'])
  const doneWhen = work.done_when ? compileWel(work.done_when, fieldSet) : null
  if (doneWhen && !doneWhen.ok) throw new PlatformError(500, 'WORK_DONE_WHEN', `${object}: ${doneWhen.error.message}`)
  const dueField = fieldOf(snap, object, work.due_field)
  const stateOf = (d: RecordData) => {
    const v = wf ? (d[wf.state_field] as string | undefined) : undefined
    return wf && v ? (wf.states.find((s) => s.value === v) ?? null) : null
  }
  const waiting = new Set((wf?.transitions ?? []).flatMap((t) => (t.approval ? [t.approval.pending_state] : [])))
  return {
    /** Past its date and still theirs to do: work that waits for someone's approval is not late on the person who sent it. */
    overdue: (d: RecordData, done: boolean, due: string | null, today: string) => !done && !!due && due < today && !(wf && waiting.has(String(d[wf.state_field] ?? ''))),
    /** The fields of a record these read: a big type can be read by those alone (data.ts readSlim). */
    fields: [...new Set([work.due_field, work.due_time_field, wf?.state_field, ...(doneWhen && doneWhen.ok ? doneWhen.refs : [])].filter((x): x is string => !!x))],
    stateOf,
    done: (r: { id: string; data: RecordData; created_at: string; updated_at: string }, today: string) =>
      doneWhen && doneWhen.ok ? evaluateWel(doneWhen, { record: { ...r.data, id: r.id, created_at: r.created_at, updated_at: r.updated_at }, today }) === true : stateOf(r.data)?.category === 'closed',
    due: (d: RecordData): { date: string | null; time: string | null } => {
      const raw = d[work.due_field]
      let date: string | null = null
      let time: string | null = null
      if (typeof raw === 'string' && raw) {
        if (dueField?.datatype === 'datetime') ({ date, time } = istParts(raw))
        else date = raw.slice(0, 10)
      }
      if (work.due_time_field && typeof d[work.due_time_field] === 'string' && d[work.due_time_field]) time = d[work.due_time_field] as string
      return { date, time }
    },
  }
}

/**
 * The records that stay on the list, as SQL: open work, or finished work due today or finished today (the rest, a long
 * history, is never read). Only when the database can tell finished from open exactly (a "done when" it can run, or the
 * workflow's closed stages), else null and every record is looked at.
 */
function staysOnList(snap: Snapshot, object: string, work: WorkDef, today: string): SqlPart | null {
  const fields = new Map(fieldsOf(snap, object).map((f) => [f.api_name, f]))
  const wf = workflowOf(snap, object)
  let done: SqlPart | null = null
  if (work.done_when) {
    const c = compileWel(work.done_when, new Set([...fields.keys(), 'id', 'created_at', 'updated_at']))
    const parts = c.ok ? conjuncts(c.node).map((n) => welToSql(n, fields)) : [null]
    if (parts.every((p): p is SqlPart => !!p)) done = { sql: parts.map((p) => `(${p.sql})`).join(' AND '), args: parts.flatMap((p) => p.args) }
  } else if (wf) {
    const closed = wf.states.filter((s) => s.category === 'closed').map((s) => s.value)
    if (/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(wf.state_field)) done = closed.length ? { sql: `COALESCE(json_extract(data, '$.${wf.state_field}') IN (${closed.map(() => '?').join(',')}), 0)`, args: closed } : { sql: '0', args: [] }
  }
  const dueField = fields.get(work.due_field)
  if (!done || !dueField || !/^[A-Za-z][A-Za-z0-9_]{0,62}$/.test(work.due_field)) return null
  const due = `json_extract(data, '$.${work.due_field}')`
  // The date a due value stands for, as WorkReader.due reads it: a date-time in India time, anything else its first ten characters.
  const dueDate = dueField.datatype === 'datetime' ? `date(${due}, '+330 minutes')` : `substr(${due}, 1, 10)`
  return {
    sql: `(NOT (${done.sql}) OR COALESCE(json_type(data, '$.${work.due_field}') = 'text' AND ${dueDate} = ?, 0) OR date(updated_at, '+330 minutes') = ?)`,
    args: [...done.args, today, today],
  }
}

/**
 * Open work, plus work finished today, for the signed-in person ("me") or everyone the user may see ("team").
 * Row access still applies: a field officer's "team" is only their own work.
 */
export function listWork(scope: WorkScope): { items: WorkItem[]; today: string; person: { id: string; name: string } | null; objects: { object: string; noun: string; label: string }[] } {
  const { snap } = latestSnapshot()
  const actor = currentActor()
  const today = todayIst()
  const personId = actor.person_object === TEAM_OBJECT ? actor.person_record_id : null
  const person = personId ? rawRecord(personId) : null
  const meta = workObjects(snap)
  if (scope === 'me' && !personId)
    return { items: [], today, person: null, objects: meta.map((m) => ({ object: m.object, noun: m.work.noun, label: snap.objects[m.object].plural_label })) }

  // Where the customer or site of a job is: that one field, not the whole record of every customer on the list.
  const places = new Map<string, unknown>()
  const readField = platformDb().prepare('SELECT data -> ? AS v FROM rec WHERE tenant_id = ? AND id = ? AND deleted_at IS NULL')
  const fieldOfRecord = (id: string, field: string): unknown => {
    const key = `${id}|${field}`
    if (!places.has(key)) {
      const r = readField.get(`$.${field}`, tenantId(), id) as { v: string | null } | undefined
      places.set(key, r?.v ? JSON.parse(r.v) : null)
    }
    return places.get(key)
  }
  const items: WorkItem[] = []
  for (const { object, work } of meta) {
    const def = snap.objects[object]
    const reader = workReader(snap, object, work)
    const app = snap.apps.find((a) => a.objects.includes(object)) ?? null
    // Every record, never a first page: team counts, assignment and nudges are worked out from this list. Only the fields
    // that decide what is open, when it is due and how it is shown are read, and names are looked up only for what stays.
    const query = scope === 'me' ? { where: `${work.assignee_field}:${personId}` } : {}
    const subjectLookups = (work.subject_fields ?? []).filter((api) => fieldOf(snap, object, api)?.datatype === 'lookup')
    const stays = staysOnList(snap, object, work, today)
    const read = eachSlim(object, [...reader.fields, work.assignee_field, def.name_field, ...work.location_fields.map((p) => p.split('.')[0]), ...(work.subject_fields ?? [])].filter((f): f is string => !!f), query, stays ? [` AND ${stays.sql}`, stays.args] : ['', []])
    const kept: { r: SlimRecord; done: boolean; due: string | null; dueTime: string | null }[] = []
    const named = new Set<string>()
    const nameFields = [work.assignee_field, ...subjectLookups]
    for (const r of read) {
      const done = reader.done(r, today)
      const { date: due, time: dueTime } = reader.due(r.data)
      // Finished work stays on the list only on the day it was finished (or was due), so Today can show progress.
      if (done && due !== today && istParts(r.updated_at).date !== today) continue
      kept.push({ r, done, due, dueTime })
      for (const f of nameFields) {
        const v = r.data[f]
        if (typeof v === 'string') named.add(v)
      }
    }
    const names = namesOfIds(snap, named)
    for (const { r, done, due, dueTime } of kept) {
      const d = r.data
      const stateDef = reader.stateOf(d)

      let location: WorkItem['location'] = null
      for (const path of work.location_fields) {
        const [first, second] = path.split('.')
        let v: unknown = d[first]
        if (second) v = typeof v === 'string' ? fieldOfRecord(v, second) : null
        if (isGeo(v)) {
          location = { lat: v.lat, lng: v.lng, from: path }
          break
        }
      }
      const assigneeId = d[work.assignee_field]
      items.push({
        object,
        object_label: def.label,
        noun: work.noun,
        id: r.id,
        title: recordName(snap, object, r),
        due,
        due_time: dueTime,
        overdue: reader.overdue(d, done, due, today),
        done,
        state: stateDef ? { value: stateDef.value, label: stateDef.label, category: stateDef.category } : null,
        assignee: typeof assigneeId === 'string' ? { id: assigneeId, name: names[assigneeId] ?? assigneeId } : null,
        location,
        subjects: (work.subject_fields ?? []).flatMap((api) => {
          const f = fieldOf(snap, object, api)
          const value = d[api]
          if (!f || value === undefined || value === null || value === '') return []
          const display = f.datatype === 'lookup' && typeof value === 'string' ? (names[value] ?? value) : String(value)
          return [{ field: api, label: f.label, datatype: f.datatype, value, display }]
        }),
        app: app ? { api_name: app.api_name, label: app.label, color: app.color, icon: app.icon } : null,
        updated_at: r.updated_at,
        synthetic: r.created_by === 'system:sample-data',
      })
    }
  }
  // Overdue first, then by due date and time; undated work last; finished work at the end.
  const key = (w: WorkItem) => `${w.done ? 1 : 0}${w.overdue ? 0 : 1}${w.due ?? '9999-99-99'}${w.due_time ?? '99:99'}`
  // Each key is made once: made again in every comparison, sorting a big team's work was most of the memory this used.
  const inOrder = items.map((item) => ({ item, key: key(item) })).sort((a, b) => order.compare(a.key, b.key)).map((x) => x.item)
  return {
    items: inOrder,
    today,
    person: person && personId ? { id: personId, name: recordName(snap, TEAM_OBJECT, { id: personId, data: person.data }) } : null,
    objects: meta.map((m) => ({ object: m.object, noun: m.work.noun, label: snap.objects[m.object].plural_label })),
  }
}
