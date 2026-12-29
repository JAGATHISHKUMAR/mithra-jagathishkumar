/** The organisation’s own plan, billing details and MITHRA invoices (org admins). */
import { Router } from 'express'
import { platformDb, tenantId } from '../db.ts'
import { PlatformError, recordAudit } from '../registry.ts'
import { accountSummary, liveTenantOf } from '../billing.ts'
import { finishCheckout, gatewayInfo, startCheckout } from '../payments.ts'
import { billingOf, invoicePdf, setBilling, taxInfo } from '../gst.ts'
import { p } from './util.ts'

export const accountRoutes = Router()

accountRoutes.get('/account', (_req, res) => res.json({ ...accountSummary(tenantId()), payments: gatewayInfo(), tax: taxInfo(), billing: billingOf(liveTenantOf(tenantId())) }))
// Billing details for MITHRA's tax invoices (legal name, GSTIN, address, state).
accountRoutes.put('/account/billing', (req, res) => {
  const b = setBilling(liveTenantOf(tenantId()), req.body)
  recordAudit('account.billing_changed', { billing: b })
  res.json({ billing: b })
})
accountRoutes.get('/account/invoices/:id/pdf', async (req, res) => {
  const own = platformDb().prepare('SELECT 1 FROM invoice WHERE invoice_id = ? AND tenant_id = ?').get(p(req.params.id), liveTenantOf(tenantId()))
  if (!own) throw new PlatformError(404, 'INVOICE_NOT_FOUND', 'No such invoice.')
  const pdf = await invoicePdf(p(req.params.id))
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${pdf.filename}"`, 'Cache-Control': 'private, no-store' })
  res.send(pdf.bytes)
})
// Paying an invoice online (Razorpay Checkout): the server makes the order, then checks Razorpay's signature.
accountRoutes.post('/account/invoices/:id/checkout', async (req, res) => res.status(201).json({ checkout: await startCheckout(p(req.params.id)) }))
accountRoutes.post('/account/invoices/:id/checkout/verify', (req, res) => {
  const inv = finishCheckout(p(req.params.id), req.body)
  res.json({ invoice: { number: inv.number, status: inv.status, payment_ref: inv.payment_ref } })
})
