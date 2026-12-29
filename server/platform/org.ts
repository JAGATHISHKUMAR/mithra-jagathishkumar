/**
 * The organisation structure, at /api/v1/org. Reading is for every signed-in person (place and vertical pickers);
 * changing it is for the org admin (Admin → Organisation).
 *
 *   GET  /org                              settings, places, verticals, the industry's starting point, mine
 *   PUT  /org/settings                     levels, vertical label, claim approval
 *   POST /org/preset                       apply the industry's starting point (levels, verticals, roles)
 *   POST /org/places · PATCH /org/places/:id
 *   POST /org/verticals · PATCH /org/verticals/:id
 *   GET  /org/people                       where each person sits, who they report to
 *   PUT  /org/people/:id                   place, manager, employee code, verticals
 *   GET  /org/config · POST /org/config    the whole setup as one file; ?check=true lists problems, saves nothing
 *   GET  /org/uploads/:kind                the columns of an upload (places, users, records:<type>)
 *   GET  /org/uploads/:kind/template       the template to fill in (CSV; required columns end in " *")
 *   POST /org/uploads/:kind                { rows, check } : check or import
 *   POST /org/uploads/:kind/file           the file itself (CSV or Excel .xlsx); ?check=true&name=<file name>
 */
import express, { Router } from 'express'
import { decodePayload, FormatError } from './connectorFormats.ts'
import { PlatformError } from './registry.ts'
import { adminOnly } from './http/util.ts'
import { addPlace, addVertical, applyPreset, changePlace, changeVertical, orgOverview, placePerson, saveSettings } from './org/structure.ts'
import { exportConfig, importConfig } from './org/config.ts'
import { columnsOf, runUpload, templateCsv } from './org/upload.ts'
import { verticalsOf } from './org/scope.ts'
import * as store from './org/store.ts'
import { roleLabels } from './terms.ts'

export { orgSettings } from './org/structure.ts'
export { myDataLimit, visiblePeople, personWithin, recordWithin } from './org/scope.ts'

export const orgRouter = Router()
const p = (v: unknown) => String(v)

orgRouter.get('/', (_req, res) => res.json(orgOverview()))

orgRouter.put('/settings', adminOnly, (req, res) => res.json({ settings: saveSettings(req.body) }))
orgRouter.post('/preset', adminOnly, (_req, res) => res.json({ applied: applyPreset(), ...orgOverview() }))

orgRouter.post('/places', adminOnly, (req, res) => res.status(201).json({ place: addPlace(req.body) }))
orgRouter.patch('/places/:id', adminOnly, (req, res) => res.json({ place: changePlace(p(req.params.id), req.body) }))
orgRouter.post('/verticals', adminOnly, (req, res) => res.status(201).json({ vertical: addVertical(req.body) }))
orgRouter.patch('/verticals/:id', adminOnly, (req, res) => res.json({ vertical: changeVertical(p(req.params.id), req.body) }))

orgRouter.get('/people', adminOnly, (_req, res) => {
  const labels = roleLabels() as Record<string, string>
  const people = store.people.all()
  const names = new Map(people.map((x) => [x.user_id, x.display_name]))
  res.json({
    people: people.map((x) => ({
      id: x.user_id, name: x.display_name, role: x.role, role_label: labels[x.role] ?? x.role, access_role: x.access_role, active: !!x.active,
      phone: x.phone, email: x.email, employee_code: x.employee_code, place_id: x.place_id,
      manager_id: x.manager_id, manager_name: x.manager_id ? (names.get(x.manager_id) ?? null) : null, verticals: verticalsOf(x.verticals),
    })),
  })
})
orgRouter.put('/people/:id', adminOnly, (req, res) => res.json(placePerson(p(req.params.id), req.body)))

orgRouter.get('/config', adminOnly, (_req, res) => {
  res.setHeader('Content-Disposition', 'attachment; filename="organisation-config.json"')
  res.json(exportConfig())
})
orgRouter.post('/config', adminOnly, (req, res) => res.json(importConfig(req.body, req.query.check === 'true')))

orgRouter.get('/uploads/:kind', adminOnly, (req, res) => res.json({ kind: p(req.params.kind), columns: columnsOf(p(req.params.kind)) }))
orgRouter.get('/uploads/:kind/template', adminOnly, (req, res) => {
  const kind = p(req.params.kind)
  res.setHeader('Content-Type', 'text/csv; charset=utf-8')
  res.setHeader('Content-Disposition', `attachment; filename="${kind.replace(/[^a-z0-9_-]+/gi, '-')}-template.csv"`)
  res.send('\uFEFF' + templateCsv(kind))
})
orgRouter.post('/uploads/:kind', adminOnly, async (req, res) => res.json(await runUpload(p(req.params.kind), req.body)))
orgRouter.post('/uploads/:kind/file', adminOnly, express.raw({ type: () => true, limit: '20mb' }), async (req, res) => {
  if (!Buffer.isBuffer(req.body) || !req.body.length) throw new PlatformError(400, 'BAD_REQUEST', 'Send the file (CSV or Excel .xlsx).')
  const name = typeof req.query.name === 'string' ? req.query.name : ''
  let rows: unknown
  try {
    // At most 5,000 rows are taken (runUpload says so); a few more are read so that message can be given.
    rows = decodePayload(req.body, String(req.headers['content-type'] ?? ''), name, /\.xlsx$/i.test(name) ? 'xlsx' : /\.(csv|txt)$/i.test(name) ? 'csv' : 'auto', 6000)
  } catch (e) {
    if (e instanceof FormatError) throw new PlatformError(422, 'UNREADABLE_FILE', e.message, { remediation: 'Save it as .xlsx or CSV from Excel or Google Sheets.' })
    throw e
  }
  if (!Array.isArray(rows)) throw new PlatformError(422, 'UNREADABLE_FILE', 'That file has no table of rows.', { remediation: 'Use the template: one heading row, then one row per item.' })
  res.json(await runUpload(p(req.params.kind), { rows, check: req.query.check === 'true' }))
})
