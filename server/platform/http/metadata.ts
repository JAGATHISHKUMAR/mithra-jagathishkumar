/** Metadata read API, role names, and the Admin overview figures. */
import { Router } from 'express'
import { RoleLabelsBody, roleLabels, setRoleLabels } from '../terms.ts'
import { fieldsOf, TEAM_OBJECT } from '../../../shared/metadata.ts'
import { currentActor, platformDb, tenantId } from '../db.ts'
import { recordCounts, todayIst } from '../data.ts'
import { auditLog, componentVersions, dependents, indexedFields, indexName, latestSnapshot, listChangesets, loadComponents, PlatformError } from '../registry.ts'
import { listWork } from '../work.ts'
import { leaderboard } from '../people.ts'
import { p, adminOnly } from './util.ts'

export const metadataRoutes = Router()

/** The organisation's names for the roles: read by everyone signed in (every screen shows them), changed by org admins. */
metadataRoutes.get('/terms', (_req, res) => res.json({ roles: roleLabels() }))
metadataRoutes.put('/terms', adminOnly, (req, res) => {
  const body = RoleLabelsBody.safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(422, 'VALIDATION_FAILED', body.error.issues[0]?.message ?? 'Send { roles: { org_admin, branch_manager, field_officer } }.')
  res.json({ roles: setRoleLabels(body.data.roles) })
})

// ---------- Metadata: read ----------

metadataRoutes.get('/metadata/snapshot', (req, res) => {
  const { snap, json } = latestSnapshot()
  res.setHeader('ETag', `"${snap.hash}"`)
  res.setHeader('Cache-Control', 'no-cache')
  if (req.headers['if-none-match'] === `"${snap.hash}"`) return void res.status(304).end()
  res.type('application/json').send(json)
})

metadataRoutes.get('/metadata/pointer', (_req, res) => {
  const { snap } = latestSnapshot()
  res.json({ seq: snap.seq, hash: snap.hash })
})

metadataRoutes.get('/metadata/components', (req, res) => {
  const type = p(req.query.type as string)
  const comps = [...loadComponents().values()].filter((c) => (!type || c.component_type === type) && (req.query.deleted === 'true' || c.status === 'published'))
  res.json({
    components: comps.map((c) => ({ type: c.component_type, key: c.key, label: c.label, namespace: c.namespace, parent: c.parent, status: c.status, version: c.current_version, updated_at: c.updated_at })),
  })
})

metadataRoutes.get('/metadata/components/:type/:key', (req, res) => {
  const type = p(req.params.type)
  const key = p(req.params.key)
  const c = loadComponents().get(`${type}:${key}`)
  if (!c) throw new PlatformError(404, 'COMPONENT_NOT_FOUND', `No ${type} ${key}.`)
  res.json({ component: { type: c.component_type, key: c.key, label: c.label, status: c.status, version: c.current_version, definition: c.def }, versions: componentVersions(type, key), used_by: dependents(type, key) })
})

metadataRoutes.get('/metadata/describe/:object', (req, res) => {
  const object = p(req.params.object)
  const { snap } = latestSnapshot()
  const o = snap.objects[object]
  if (!o) throw new PlatformError(404, 'OBJECT_NOT_FOUND', `There is no object "${object}".`)
  const base = `/api/v1/data/${object}`
  res.json({
    snapshot_seq: snap.seq,
    object: o,
    fields: fieldsOf(snap, object),
    forms: snap.forms[object] ?? [],
    list_views: snap.list_views[object] ?? [],
    validation_rules: snap.validation_rules[object] ?? [],
    workflow: snap.workflows?.[object] ?? null,
    indexes: (() => {
      const existing = new Set(indexedFields())
      return fieldsOf(snap, object).filter((f) => f.hot || f.unique || f.datatype === 'lookup').map((f) => indexName(f.api_name)).filter((n) => existing.has(n))
    })(),
    endpoints: [
      { method: 'GET', path: base, description: 'List records. Query: view, q, filter (WEL), where=field:value, near=lat,lng & radius_m, sort=field:asc|desc, limit, cursor, deleted=true' },
      { method: 'POST', path: base, description: 'Create a record. Body: field values; ?form=<form api_name> applies that form’s rules.' },
      { method: 'GET', path: `${base}/{id}`, description: 'Read a record, including lookup display names.' },
      { method: 'PATCH', path: `${base}/{id}`, description: 'Update some fields. Send If-Match: <system_version> to avoid overwriting someone else’s change.' },
      { method: 'DELETE', path: `${base}/{id}`, description: 'Move to the recycle bin.' },
      { method: 'POST', path: `${base}/{id}/restore`, description: 'Restore from the recycle bin.' },
      { method: 'GET', path: `${base}/{id}/history`, description: 'Field-level change history.' },
      ...(snap.workflows?.[object]
        ? [
            { method: 'GET', path: `${base}/{id}/workflow`, description: 'Current state, the actions available to you, and approval requests.' },
            { method: 'POST', path: `${base}/{id}/transitions/{name}`, description: 'Run an action. Body: { values?, comment?, expected_version? }.' },
          ]
        : []),
    ],
  })
})

metadataRoutes.get('/metadata/audit', (req, res) => res.json({ entries: auditLog(Number(req.query.limit ?? 200)) }))

metadataRoutes.get('/platform/stats', (_req, res) => {
  const { snap } = latestSnapshot()
  const counts = recordCounts()
  const open = listChangesets().filter((c) => (c as { status: string }).status !== 'applied').length
  res.json({
    snapshot_seq: snap.seq,
    published_at: snap.published_at,
    objects: Object.keys(snap.objects).length,
    fields: Object.values(snap.fields).reduce((s, f) => s + f.length, 0),
    apps: snap.apps.length,
    records: Object.values(counts).reduce((s, n) => s + n, 0),
    records_by_object: counts,
    open_changesets: open,
    team_members: counts[TEAM_OBJECT] ?? 0,
    people: (platformDb().prepare('SELECT COUNT(*) AS n FROM app_user WHERE tenant_id = ? AND active = 1').get(tenantId()) as { n: number }).n,
    actor: { id: currentActor().id, name: currentActor().name, role: currentActor().role },
    // The business at a glance, for the Admin home: is the team working, and is work getting done?
    business: (() => {
      const work = listWork('team').items
      const today = todayIst()
      const board = leaderboard(today.slice(0, 7))
      return {
        field_team: board.rows.length,
        started_today: (platformDb().prepare('SELECT COUNT(*) AS n FROM work_day WHERE tenant_id = ? AND work_date = ?').get(tenantId(), today) as { n: number }).n,
        open_work: work.filter((w) => !w.done).length,
        overdue: work.filter((w) => !w.done && w.overdue).length,
        unassigned: work.filter((w) => !w.done && !w.assignee).length,
        done_this_month: board.rows.reduce((s, r) => s + r.finished, 0),
      }
    })(),
  })
})
