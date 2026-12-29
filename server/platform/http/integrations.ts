/** Connections to other systems: outgoing webhooks, API keys, public forms and customer opt-outs (org admins). */
import { Router } from 'express'
import { z } from 'zod/v4'
import { parse } from '../auth.ts'
import { latestSnapshot, PlatformError } from '../registry.ts'
import { addEndpoint, deleteEndpoint, deliveries as webhookDeliveries, EndpointBody, listEndpoints, resend as resendWebhook, testEndpoint, updateEndpoint } from '../webhooks.ts'
import { optIn, optouts } from '../customerMessages.ts'
import { closePublicForm, createPublicForm, listPublicForms, publicFormAnswers, updatePublicForm } from '../publicForms.ts'
import { createKey, KeyBody, listKeys, revokeKey } from '../apiKeys.ts'
import { p, invalid, adminOnly } from './util.ts'

export const integrationsRoutes = Router()

// ---------- Connections: outgoing webhooks ----------

integrationsRoutes.get('/connections', adminOnly, (_req, res) => res.json({ connections: listEndpoints() }))
integrationsRoutes.post('/connections', adminOnly, (req, res) => {
  const b = EndpointBody.safeParse(req.body)
  if (!b.success) throw invalid('Give the connection a name and an address.', b.error)
  res.status(201).json(addEndpoint(b.data))
})
integrationsRoutes.patch('/connections/:key', adminOnly, (req, res) => {
  const b = EndpointBody.partial().extend({ active: z.boolean().optional(), rotate_secret: z.boolean().optional() }).safeParse(req.body)
  if (!b.success) throw invalid('Check the connection.', b.error)
  res.json(updateEndpoint(p(req.params.key), b.data))
})
integrationsRoutes.delete('/connections/:key', adminOnly, (req, res) => {
  deleteEndpoint(p(req.params.key))
  res.status(204).end()
})
integrationsRoutes.post('/connections/:key/test', adminOnly, async (req, res) => res.json({ delivery: await testEndpoint(p(req.params.key)) }))
integrationsRoutes.get('/connections-deliveries', adminOnly, (req, res) => res.json(webhookDeliveries({ endpoint: req.query.endpoint ? String(req.query.endpoint) : undefined, limit: Number(req.query.limit ?? 50) || 50 })))
integrationsRoutes.post('/connections-deliveries/:id/resend', adminOnly, (req, res) => res.json(resendWebhook(p(req.params.id))))
integrationsRoutes.get('/api-keys', adminOnly, (_req, res) => res.json(listKeys()))
integrationsRoutes.post('/api-keys', adminOnly, (req, res) => res.status(201).json(createKey(parse(KeyBody, req.body), Object.keys(latestSnapshot().snap.objects), (o) => (latestSnapshot().snap.fields[o] ?? []).map((f) => f.api_name))))
integrationsRoutes.delete('/api-keys/:id', adminOnly, (req, res) => {
  revokeKey(p(req.params.id))
  res.status(204).end()
})
integrationsRoutes.get('/public-forms', adminOnly, (_req, res) => res.json(listPublicForms()))
integrationsRoutes.post('/public-forms', adminOnly, (req, res) => res.status(201).json(createPublicForm(req.body)))
integrationsRoutes.patch('/public-forms/:id', adminOnly, (req, res) => res.json(updatePublicForm(p(req.params.id), req.body)))
integrationsRoutes.delete('/public-forms/:id', adminOnly, (req, res) => {
  closePublicForm(p(req.params.id))
  res.status(204).end()
})
integrationsRoutes.get('/public-forms/:id/answers', adminOnly, (req, res) => res.json(publicFormAnswers(p(req.params.id))))
integrationsRoutes.get('/customer-optouts', adminOnly, (_req, res) => res.json(optouts()))
integrationsRoutes.post('/customer-optouts/restart', adminOnly, (req, res) => {
  const address = String((req.body as { address?: unknown })?.address ?? '').trim()
  if (address.length < 5 || address.length > 200) throw new PlatformError(422, 'VALIDATION_FAILED', 'Give the phone number or e-mail address exactly.')
  optIn(address)
  res.json({ ok: true })
})
