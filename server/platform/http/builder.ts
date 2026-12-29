/** AI Builder (Bible Ch.38) and automations (Bible Ch.12), including record buttons. */
import { Router } from 'express'
import { suggestions } from '../suggestions.ts'
import { z } from 'zod/v4'
import { PlatformError } from '../registry.ts'
import { getRun, listAutomations, listRuns, pressButton, recordButtons, replayRun, switchAutomation } from '../automation.ts'
import { builderRun, builderStatus, explain, listRuns as listBuilderRuns, stageRun, understand } from '../builder.ts'
import { p } from './util.ts'

export const builderRoutes = Router()

// ---------- Automations (Bible Ch.12) ----------

// ---------- AI Builder (Bible Ch.38): stages changes for a person to publish ----------

builderRoutes.get('/builder/status', (_req, res) => res.json(builderStatus()))
/** Logic suggested for the organisation's industry (or the module its account was set up with). */
builderRoutes.get('/builder/suggestions', (_req, res) => res.json({ ...suggestions(), ai: builderStatus().ai }))
builderRoutes.get('/builder/runs', (req, res) => res.json(listBuilderRuns(Number(req.query.limit ?? 50) || 50)))
builderRoutes.get('/builder/runs/:id', (req, res) => res.json({ run: builderRun(p(req.params.id)) }))
const Prompt = z.object({ prompt: z.string().trim().min(3, 'Describe what you want in a few words.').max(4000, 'Keep it under 4,000 characters.') })
builderRoutes.post('/builder/understand', async (req, res) => {
  const r = Prompt.safeParse(req.body ?? {})
  if (!r.success) throw new PlatformError(422, 'VALIDATION_FAILED', r.error.issues[0].message, { issues: [{ code: 'INVALID', message: r.error.issues[0].message, path: 'prompt' }] })
  res.status(201).json({ run: await understand(r.data.prompt) })
})
builderRoutes.post('/builder/runs/:id/stage', async (req, res) => res.status(201).json({ run: await stageRun(p(req.params.id)) }))
builderRoutes.post('/builder/explain', async (req, res) => {
  const r = Prompt.safeParse({ prompt: req.body?.question })
  if (!r.success) throw new PlatformError(422, 'VALIDATION_FAILED', 'Ask a question in a few words.', { issues: [{ code: 'INVALID', message: 'Ask a question in a few words.', path: 'question' }] })
  res.status(201).json({ run: await explain(r.data.prompt) })
})

builderRoutes.get('/automations', (_req, res) => res.json(listAutomations()))
builderRoutes.get('/automations/runs', (req, res) => res.json(listRuns(req.query as Record<string, string>)))
builderRoutes.get('/automations/runs/:id', (req, res) => res.json({ run: getRun(p(req.params.id)) }))
builderRoutes.post('/automations/runs/:id/replay', (req, res) => res.status(201).json({ run: replayRun(p(req.params.id)) }))
builderRoutes.post('/automations/:key/switch', (req, res) => {
  const body = z.object({ on: z.boolean(), reason: z.string().max(300).optional() }).safeParse(req.body ?? {})
  if (!body.success) throw new PlatformError(400, 'BAD_REQUEST', 'Send { on: true | false, reason? }.')
  res.json({ automation: switchAutomation(p(req.params.key), body.data.on, body.data.reason ?? null) })
})

/** Automation buttons on a record (manual trigger), for anyone who may see the record and holds the role. */
builderRoutes.get('/data/:object/:id/buttons', (req, res) => res.json({ buttons: recordButtons(p(req.params.object), p(req.params.id)) }))
builderRoutes.post('/data/:object/:id/buttons/:name', (req, res) => res.json({ run: pressButton(p(req.params.object), p(req.params.id), p(req.params.name)) }))
