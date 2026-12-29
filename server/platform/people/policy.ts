/** The pay policy: grades, allowances, claim limits and incentive rules (HR and org admins change it). */
import { Router } from 'express'
import { z } from 'zod/v4'
import { policyFor, PayPolicy } from '../../../shared/people.ts'
import { currentActor, nowIso } from '../db.ts'
import { parse } from '../auth.ts'
import { PlatformError, recordAudit } from '../registry.ts'
import { isPayer, names, needPayer, payPolicy, teamUsers } from './common.ts'
import * as store from './store.ts'

export const policyRouter = Router()

policyRouter.get('/policy', (_req, res) => {
  const payer = isPayer()
  // The people a payer puts into grades: everyone who signs in to the field or team apps.
  const people = payer ? teamUsers().map((u) => ({ id: u.user_id, name: u.display_name, role: u.role })) : []
  res.json({ policy: payPolicy(), mine: policyFor(payPolicy(), currentActor().id).grade, can_edit: payer, people, ...names() })
})

policyRouter.put('/policy', (req, res) => {
  needPayer()
  const policy = parse(z.object({ policy: PayPolicy }), req.body).policy
  const known = new Set(names().work.map((w) => w.object))
  const work = names().work
  const gradeIds = new Set(policy.grades.map((g) => g.id))
  if (gradeIds.size !== policy.grades.length) throw new PlatformError(422, 'VALIDATION_FAILED', 'Two grades have the same id.')
  if (new Set(policy.grades.map((g) => g.name.toLowerCase())).size !== policy.grades.length) throw new PlatformError(422, 'VALIDATION_FAILED', 'Two grades have the same name.', { issues: [{ code: 'DUPLICATE', message: 'Give each grade its own name.', path: 'policy.grades' }] })
  for (const r of policy.incentives.rules) {
    if (r.object && !known.has(r.object)) throw new PlatformError(422, 'VALIDATION_FAILED', 'An incentive names work that is not installed any more.', { remediation: 'Remove that incentive and add it again.' })
    if (r.grades?.some((g) => !gradeIds.has(g))) throw new PlatformError(422, 'VALIDATION_FAILED', 'An incentive is for a grade that does not exist.', { remediation: 'Choose the grades again on that incentive.' })
    if (r.when) {
      const f = r.object ? work.find((w) => w.object === r.object)?.choices.find((c) => c.api_name === r.when!.field) : null
      if (!f) throw new PlatformError(422, 'VALIDATION_FAILED', 'An incentive’s condition needs one kind of work and one of its choice fields.', { remediation: 'Choose the work first, then the condition.' })
      if (!f.values.some((v) => v.value === r.when!.value)) throw new PlatformError(422, 'VALIDATION_FAILED', `“${r.when.value}” is not one of the choices of ${f.label}.`)
    }
  }
  const users = new Set(teamUsers().map((u) => u.user_id))
  for (const [user, grade] of Object.entries(policy.grade_of)) {
    if (!gradeIds.has(grade)) throw new PlatformError(422, 'VALIDATION_FAILED', 'Someone is in a grade that does not exist.')
    if (!users.has(user)) throw new PlatformError(422, 'VALIDATION_FAILED', 'Only people on the team can be put in a grade.')
  }
  const before = payPolicy()
  store.policy.save(JSON.stringify(policy), currentActor().id, nowIso())
  recordAudit('people.policy_changed', { before, after: policy })
  res.json({ policy })
})
