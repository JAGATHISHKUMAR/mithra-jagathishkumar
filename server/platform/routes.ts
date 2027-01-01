/**
 * HTTP surface of the platform, mounted at /api/v1. This file only decides the order things run in:
 * open endpoints, then sign-in, then who may reach what, then each area's routes (server/platform/http/*.ts).
 *   /metadata/*  Metadata API (Bible §7.11): components, changesets (stage → plan → apply → rollback), snapshot, describe, audit
 *   /data/*      generated record API for every published object (Bible Ch.14)
 *   /templates/* industry templates (Bible Ch.35)
 * Errors use one envelope: { code, message, issues?, remediation? } (Bible §7.8, §14.3).
 * Order matters: Express tries routes in the order they are mounted, so keep this sequence when adding an area.
 */
import { orgRouter } from './org.ts'
import { locationRouter } from './location.ts'
import { customersRouter } from './customers.ts'
import { Router, type NextFunction, type Request, type Response } from 'express'
import { z } from 'zod/v4'
import { currentActor } from './db.ts'
import { authRouter, requireAuth } from './auth.ts'
import { PlatformError } from './registry.ts'
import { setupRouter } from './onboarding.ts'
import { allocationRouter } from './allocation.ts'
import { nudgesRouter } from './nudges.ts'
import { securityRouter } from './security.ts'
import { libraryRouter } from './library.ts'
import { meetingsRouter, publicCalendar } from './meetings.ts'
import { connectInRouter, connectorsRouter, oauthCallbackRouter } from './connectors.ts'
import { writebackRouter } from './connectorWriteback.ts'
import { accessRouter, myAccessRouter } from './access.ts'
import { signupRouter } from './signup.ts'
import { operatorRouter } from './operator.ts'
import { peopleRouter } from './people.ts'
import { leadsRouter } from './leads.ts'
import { optOut, optoutInfo } from './customerMessages.ts'
import { publicFormRouter } from './publicForms.ts'
import { adminOnly, p } from './http/util.ts'
import { operatorRoutes } from './http/operator.ts'
import { accountRoutes } from './http/account.ts'
import { filesRoutes } from './http/files.ts'
import { notificationsRoutes } from './http/notifications.ts'
import { integrationsRoutes } from './http/integrations.ts'
import { sandboxRoutes } from './http/sandbox.ts'
import { reportsRoutes } from './http/reports.ts'
import { metadataRoutes } from './http/metadata.ts'
import { changesetsRoutes } from './http/changesets.ts'
import { templatesRoutes } from './http/templates.ts'
import { recordsRoutes } from './http/records.ts'
import { builderRoutes } from './http/builder.ts'
import { approvalsRoutes } from './http/approvals.ts'

export const platformRouter = Router()

// ---------- Sign-in: /auth/status, /auth/setup and /auth/login are open; everything else needs a session ----------

// A company with no account creates one from the Admin sign-in page (open; operators can switch it off).
platformRouter.use('/auth/signup', signupRouter)
platformRouter.use('/auth', authRouter)
// A customer's link to stop messages: open, signed, and it says only who sends and to which (masked) address.
platformRouter.get('/optout/:token', (req, res) => res.json(optoutInfo(p(req.params.token))))
platformRouter.post('/optout/:token', (req, res) => res.json(optOut(p(req.params.token))))
// A meeting's "add to calendar" link, sent to the client by WhatsApp or SMS: signed, no sign-in.
platformRouter.get('/meetings/ics/:token', publicCalendar)
// Public forms: anyone with the link may answer (spam-protected in publicForms.ts).
platformRouter.use('/public/forms', publicFormRouter)
// Other systems send records with a connector key (not a sign-in).
platformRouter.use('/connect/in', connectInRouter)
// A CRM sends the admin back here after "Sign in with …" (the state ties it to the admin who started it).
platformRouter.use('/connect/oauth/callback', oauthCallbackRouter)
platformRouter.use(requireAuth)

// Super Admin operators manage accounts and never read customers' metadata or records (Bible §36.1).
platformRouter.use('/operator', operatorRouter)
platformRouter.use(operatorRoutes)
platformRouter.use((_req, _res, next) => {
  if (currentActor().role === 'super_admin' || currentActor().role === 'billing')
    throw new PlatformError(403, 'OPERATOR_NO_CUSTOMER_DATA', 'MITHRA operators cannot open customer data.', { remediation: 'Use the Super Admin console.' })
  next()
})

platformRouter.use('/people', peopleRouter)
platformRouter.use('/leads', leadsRouter)
platformRouter.use('/meetings', meetingsRouter)
platformRouter.use('/access', myAccessRouter)
// Next best actions for the person signed in, and coaching nudges for managers.
platformRouter.use('/nudges', nudgesRouter)
// Auto-assign rules for new field work (managers who can assign work).
platformRouter.use('/work/allocation', allocationRouter)
// Sign-in security: idle sign-out, devices per person, office network ranges (org admins).
platformRouter.use('/security', securityRouter)
// The content library: everyone reads what is meant for their role; managers add and see who opened what.
platformRouter.use('/library', libraryRouter)
// The organisation's places, verticals and reporting lines: everyone reads (pickers), the org admin changes.
platformRouter.use('/org', orgRouter)
// Customers (borrowers, outlets, sites… whatever the account's industry calls them): list, 360 view, branch moves.
platformRouter.use('/customers', customersRouter)
platformRouter.use('/location', locationRouter)

// Guided setup for the organisation's admin: status and next step, the team in bulk, clients from a spreadsheet.
platformRouter.use('/setup', adminOnly, setupRouter)
// Roles & access: only the org admin maps what each role may do.
platformRouter.use('/access', adminOnly, accessRouter)
platformRouter.use('/connectors', adminOnly, connectorsRouter)
// Changes written back to other systems, and sending a failed one again.
platformRouter.use('/connector-writebacks', adminOnly, writebackRouter)
// Configuration (Studio, changesets, templates, audit, stats, plan and usage) is for org admins; reading the
// published snapshot is open to every signed-in user, because the generated screens are built from it.
platformRouter.use(['/metadata/changesets', '/metadata/audit', '/metadata/components', '/templates', '/platform', '/account', '/automations', '/builder'], adminOnly)

// Each area, in the order the single routes file used to declare them.
platformRouter.use(accountRoutes)
platformRouter.use(filesRoutes)
platformRouter.use(notificationsRoutes)
platformRouter.use(integrationsRoutes)
platformRouter.use(sandboxRoutes)
platformRouter.use(reportsRoutes)
platformRouter.use(metadataRoutes)
platformRouter.use(changesetsRoutes)
platformRouter.use(templatesRoutes)
platformRouter.use(recordsRoutes)
platformRouter.use(builderRoutes)
platformRouter.use(approvalsRoutes)

platformRouter.use((_req, res) => void res.status(404).json({ code: 'not_found', message: 'No such platform endpoint.' }))

// Platform errors → the uniform envelope.
platformRouter.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
  // A schema that rejects a request body (some handlers call .parse, others .safeParse): the same 422 either way.
  if (err instanceof z.ZodError) {
    const issues = err.issues.map((i) => ({ code: 'INVALID', message: i.message, path: i.path.join('.') }))
    return void res.status(422).json({ code: 'VALIDATION_FAILED', message: issues.length === 1 ? issues[0].message : `${issues.length} fields need attention.`, issues })
  }
  if (!(err instanceof PlatformError)) return next(err)
  const body: Record<string, unknown> = { code: err.code, message: err.message }
  if (err.issues) body.issues = err.issues
  if (err.remediation) body.remediation = err.remediation
  if ('current' in err) body.current = (err as unknown as { current: unknown }).current
  res.status(err.status).json(body)
})
