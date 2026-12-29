/** Industry modules: install as a changeset, add labelled sample data. */
import { Router } from 'express'
import { orgIndustry } from '../suggestions.ts'
import { assertOneIndustry, industryState } from '../industry.ts'
import { ComponentDef, componentKey, TEAM_OBJECT } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { createRecord, listRecords, recordCounts } from '../data.ts'
import { computePlan, loadComponents, openChangeset, PlatformError, recordAudit, stageComponent, topLevelChanges } from '../registry.ts'
import { TEMPLATES } from '../templates.ts'
import { assertModule, moduleEnabled } from '../billing.ts'
import { SHARED_OBJECTS } from '../templateKit.ts'
import { p } from './util.ts'

export const templatesRoutes = Router()

// ---------- Templates ----------

function templateSummary(t: (typeof TEMPLATES)[number]) {
  const count = (type: string) => t.components.filter((c) => c.type === type).length
  const comps = loadComponents()
  const installed = t.components.filter((c) => c.type === 'object').every((c) => comps.get(`object:${c.api_name}`)?.status === 'published')
  const objects = t.components.filter((c) => c.type === 'object').map((c) => c.api_name)
  const counts = recordCounts()
  return {
    id: t.id, label: t.label, industry: t.industry, pattern: t.pattern, description: t.description,
    counts: { objects: count('object'), fields: count('field'), validation_rules: count('validation_rule'), forms: count('form'), list_views: count('list_view'), workflows: count('workflow'), automations: count('automation'), apps: count('app') },
    sample_records: t.sample.reduce((s, x) => s + x.records.length, 0),
    installed,
    /** Installed, but this version of the module changes some of its components: reinstall to review and apply. */
    update_available: installed && t.components.some((c) => {
      const cur = comps.get(`${c.type}:${componentKey(c)}`)
      return cur?.status !== 'published' || topLevelChanges(cur.def, ComponentDef.parse(c)).length > 0
    }),
    // The field team and customers are shared by several modules, so their records do not count as this template's.
    has_records: objects.some((o) => !SHARED_OBJECTS.includes(o) && (counts[o] ?? 0) > 0),
    /** Part of this customer's subscription: only these can be installed (Bible §36.3). */
    in_plan: moduleEnabled(t.id),
  }
}

templatesRoutes.get('/templates', (_req, res) => res.json({ templates: TEMPLATES.map(templateSummary), industry: { ...industryState(), account: orgIndustry()?.source === 'account' ? orgIndustry()!.id : null } }))

templatesRoutes.post('/templates/:id/install', (req, res) => {
  const t = TEMPLATES.find((x) => x.id === p(req.params.id))
  if (!t) throw new PlatformError(404, 'TEMPLATE_NOT_FOUND', 'No such template.')
  assertModule(t.id, t.label)
  assertOneIndustry(t.id)
  // A package install is an ordinary changeset: the admin reviews the plan and publishes it (Bible §7.9.4).
  const id = openChangeset(`Install template: ${t.label}`, 'package')
  for (const c of t.components) stageComponent(id, c)
  res.status(201).json({ changeset_id: id, plan: computePlan(id) })
})

templatesRoutes.post('/templates/:id/sample-data', (req, res) => {
  const t = TEMPLATES.find((x) => x.id === p(req.params.id))
  if (!t) throw new PlatformError(404, 'TEMPLATE_NOT_FOUND', 'No such template.')
  assertModule(t.id, t.label)
  const summary = templateSummary(t)
  if (!summary.installed) throw new PlatformError(409, 'TEMPLATE_NOT_INSTALLED', 'Install and publish the template first.')
  if (summary.has_records) throw new PlatformError(409, 'ALREADY_HAS_RECORDS', 'These objects already have records; sample data is only added to empty objects.')
  const ids = new Map<string, string>()
  let created = 0
  let reused = 0
  for (const group of t.sample)
    for (const raw of group.records) {
      const { $id, ...rest } = raw
      // Team members are shared across modules: reuse the one with the same code if another module added it.
      if (group.object === TEAM_OBJECT) {
        const existing = listRecords(TEAM_OBJECT, { where: `mw__code:${String(rest.mw__code)}`, limit: '1' }).records[0]
        if (existing) {
          ids.set($id, existing.id)
          reused++
          continue
        }
      }
      const data: RecordData = {}
      for (const [k, v] of Object.entries(rest)) data[k] = v && typeof v === 'object' && '$ref' in v ? ids.get((v as { $ref: string }).$ref) : v
      const r = createRecord(group.object, data, undefined, 'system:sample-data')
      ids.set($id, r.id)
      created++
    }
  recordAudit('template.sample_data', { template: t.id, records: created, reused_team_members: reused, synthetic: true })
  res.status(201).json({ created, reused })
})
