/** Operator settings: whether companies may sign themselves up. Finance reads; Super Admin operators change. */
import { Router } from 'express'
import { z } from 'zod/v4'
import { parse, requireRole } from '../auth.ts'
import { PlatformError } from '../registry.ts'
import { operatorAudit } from '../billing.ts'
import { selfSignupLockedByServer, selfSignupOpen, setSelfSignup } from '../signup.ts'

export const operatorRoutes = Router()

// Whether companies may create their own trial account from the Admin sign-in page. Finance reads; operators change.
operatorRoutes.get('/operator/settings/signup', requireRole('super_admin', 'billing'), (_req, res) => res.json({ open: selfSignupOpen(), locked_by_server: selfSignupLockedByServer() }))
operatorRoutes.put('/operator/settings/signup', requireRole('super_admin'), (req, res) => {
  const body = parse(z.object({ open: z.boolean(), reason: z.string().trim().min(3, 'Say why (at least 3 characters).').max(500) }), req.body)
  if (selfSignupLockedByServer() && body.open)
    throw new PlatformError(409, 'SIGNUP_LOCKED', 'This server runs with SELF_SIGNUP=off.', { remediation: 'Remove SELF_SIGNUP=off from the server’s settings and restart it.' })
  setSelfSignup(body.open)
  operatorAudit(body.open ? 'settings.signup_opened' : 'settings.signup_closed', null, { open: body.open }, body.reason)
  res.json({ open: selfSignupOpen(), locked_by_server: selfSignupLockedByServer() })
})
