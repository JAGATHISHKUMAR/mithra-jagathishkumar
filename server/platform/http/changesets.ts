/** Changesets (stage → plan → apply → rollback) and publishing reviews (Bible §7.9, §37.5). */
import { Router } from 'express'
import { z } from 'zod/v4'
import { platformDb, tenantId } from '../db.ts'
import { applyChangeset, changesetItems, computePlan, createRollback, discardChangeset, getChangeset, listChangesets, openChangeset, PlatformError, stageComponent, stageDeletion, unstageItem } from '../registry.ts'
import { addComment, decideReview, policy, PolicyBody, requestReview, reviewView, setPolicy, withdrawReview } from '../governance.ts'
import { p, isType, adminOnly } from './util.ts'

export const changesetsRoutes = Router()

// ---------- Metadata: changesets ----------

changesetsRoutes.get('/metadata/changesets', (req, res) => res.json({ changesets: listChangesets(req.query.status ? p(req.query.status as string) : undefined) }))

changesetsRoutes.post('/metadata/changesets', (req, res) => {
  const body = z.object({ title: z.string().max(200).default('Studio changes') }).safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'title must be text.')
  const id = openChangeset(body.data.title, 'studio')
  res.status(201).json({ changeset_id: id })
})

function changesetView(id: string) {
  const cs = getChangeset(id)
  return {
    changeset: { ...cs, plan: cs.plan ? JSON.parse(cs.plan) : null },
    items: changesetItems(id).map((i) => ({ ...i, definition: i.definition ? JSON.parse(i.definition) : null })),
  }
}

changesetsRoutes.get('/metadata/changesets/:id', (req, res) => res.json(changesetView(p(req.params.id))))

// ---------- Publishing rules and reviews (Bible §37.5) ----------
changesetsRoutes.get('/metadata/policy', adminOnly, (_req, res) => res.json({ policy: policy() }))
changesetsRoutes.put('/metadata/policy', adminOnly, (req, res) => {
  const body = PolicyBody.safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(422, 'VALIDATION_FAILED', 'Send { require_review, freeze_until?, freeze_reason? }.', { issues: body.error.issues.map((i) => ({ code: 'INVALID', path: i.path.join('.'), message: i.message })) })
  res.json({ policy: setPolicy(body.data) })
})
const Note = z.object({ comment: z.string().max(2000).nullable().optional() })
changesetsRoutes.get('/metadata/changesets/:id/review', (req, res) => res.json(reviewView(p(req.params.id))))
changesetsRoutes.post('/metadata/changesets/:id/review', (req, res) => res.json(requestReview(p(req.params.id), Note.parse(req.body ?? {}).comment ?? null)))
changesetsRoutes.post('/metadata/changesets/:id/review/withdraw', (req, res) => res.json(withdrawReview(p(req.params.id))))
changesetsRoutes.post('/metadata/changesets/:id/review/decide', (req, res) => {
  const body = z.object({ decision: z.enum(['approve', 'changes']), comment: z.string().max(2000).nullable().optional() }).safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { decision: "approve" | "changes", comment? }.')
  res.json(decideReview(p(req.params.id), body.data.decision, body.data.comment ?? null))
})
changesetsRoutes.post('/metadata/changesets/:id/comments', (req, res) => {
  const body = z.object({ body: z.string().max(2000) }).safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { body }.')
  res.json(addComment(p(req.params.id), body.data.body))
})

changesetsRoutes.put('/metadata/changesets/:id/components', (req, res) => {
  const r = stageComponent(p(req.params.id), req.body?.definition)
  res.json({ staged: r.key, ...changesetView(p(req.params.id)) })
})

changesetsRoutes.post('/metadata/changesets/:id/deletions', (req, res) => {
  const body = z.object({ type: z.string(), key: z.string() }).safeParse(req.body)
  if (!body.success || !isType(body.data.type)) throw new PlatformError(400, 'BAD_REQUEST', 'Send { type, key }.')
  stageDeletion(p(req.params.id), body.data.type, body.data.key)
  res.json(changesetView(p(req.params.id)))
})

changesetsRoutes.delete('/metadata/changesets/:id/items/:itemId', (req, res) => {
  unstageItem(p(req.params.id), p(req.params.itemId))
  res.json(changesetView(p(req.params.id)))
})

changesetsRoutes.delete('/metadata/changesets/:id', (req, res) => {
  discardChangeset(p(req.params.id))
  res.status(204).end()
})

changesetsRoutes.post('/metadata/changesets/:id/plan', (req, res) => {
  const id = p(req.params.id)
  const plan = computePlan(id)
  const cs = getChangeset(id)
  if (cs.status === 'open' || cs.status === 'planned')
    platformDb().prepare("UPDATE md_changeset SET status = 'planned', plan = ?, plan_hash = ? WHERE changeset_id = ? AND tenant_id = ?").run(JSON.stringify(plan), plan.plan_hash, id, tenantId())
  res.json(plan)
})

changesetsRoutes.post('/metadata/changesets/:id/apply', (req, res) => {
  const body = z.object({ plan_hash: z.string(), acknowledge_warnings: z.array(z.string()).default([]) }).safeParse(req.body)
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { plan_hash, acknowledge_warnings }.', { remediation: 'Plan the changeset first and send back its plan_hash.' })
  const r = applyChangeset(p(req.params.id), body.data.plan_hash, body.data.acknowledge_warnings)
  res.json({ snapshot_seq: r.snapshot_seq, ...changesetView(p(req.params.id)) })
})

changesetsRoutes.post('/metadata/changesets/:id/rollback', (req, res) => {
  const rb = createRollback(p(req.params.id))
  res.status(201).json({ changeset_id: rb, plan: computePlan(rb) })
})
