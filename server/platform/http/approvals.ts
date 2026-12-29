/** Workflows on records and approvals (Bible Ch.11). */
import { Router } from 'express'
import { z } from 'zod/v4'
import { parse } from '../auth.ts'
import { PlatformError } from '../registry.ts'
import { approvalPeople, cancelDelegation, createDelegation, decideApproval, DelegationBody, getApprovalDetail, listApprovals, listDelegations, myApprovalCount, ReassignBody, reassignStep, recordWorkflow, runTransition, sendTransitionCode } from '../workflow.ts'
import { p } from './util.ts'

export const approvalsRoutes = Router()

// ---------- Workflows and approvals (Bible Ch.11) ----------

const DecisionBody = z.object({ decision: z.enum(['approve', 'reject']), comment: z.string().max(2000).optional() })
const TransitionBody = z.object({ values: z.record(z.string(), z.unknown()).optional(), comment: z.string().max(2000).optional(), expected_version: z.number().int().nullable().optional(), code: z.string().max(20).optional(), without_code: z.boolean().optional() })

approvalsRoutes.get('/data/:object/:id/workflow', (req, res) => res.json(recordWorkflow(p(req.params.object), p(req.params.id))))

approvalsRoutes.post('/data/:object/:id/transitions/:name', (req, res) => {
  const body = TransitionBody.safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { values?, comment?, expected_version?, code?, without_code? }.')
  const r = runTransition(p(req.params.object), p(req.params.id), p(req.params.name), body.data)
  res.setHeader('ETag', `"${r.record.system_version}"`).json(r)
})

// The one-time code some steps need, to the mobile number on the customer's record.
approvalsRoutes.post('/data/:object/:id/transitions/:name/code', async (req, res) => res.status(201).json(await sendTransitionCode(p(req.params.object), p(req.params.id), p(req.params.name))))

approvalsRoutes.get('/approvals', (req, res) => res.json(listApprovals({ box: req.query.box ? p(req.query.box as string) : undefined, status: req.query.status ? p(req.query.status as string) : undefined })))
approvalsRoutes.get('/approvals/count', (_req, res) => res.json(myApprovalCount()))
approvalsRoutes.get('/approvals/people', (req, res) => res.json(approvalPeople(req.query.approval ? p(req.query.approval as string) : undefined)))
// Out of office: while I am away, someone else decides my approvals.
approvalsRoutes.get('/approvals/away', (_req, res) => res.json(listDelegations()))
approvalsRoutes.post('/approvals/away', (req, res) => res.status(201).json({ delegation: createDelegation(parse(DelegationBody, req.body)) }))
approvalsRoutes.delete('/approvals/away/:id', (req, res) => {
  cancelDelegation(p(req.params.id))
  res.status(204).end()
})
approvalsRoutes.post('/approvals/:id/reassign', (req, res) => res.json({ approval: reassignStep(p(req.params.id), parse(ReassignBody, req.body)) }))
approvalsRoutes.get('/approvals/:id', (req, res) => res.json({ approval: getApprovalDetail(p(req.params.id)) }))

approvalsRoutes.post('/approvals/:id/decide', (req, res) => {
  const body = DecisionBody.safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_DECISION', 'Send { decision: "approve" | "reject", comment? }.')
  res.json({ approval: decideApproval(p(req.params.id), body.data) })
})
