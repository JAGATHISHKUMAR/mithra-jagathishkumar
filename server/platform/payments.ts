/**
 * Online payment of MITHRA invoices through Razorpay (the payment gateway).
 *
 *   checkout  the customer's org admin pays an unpaid invoice in Admin → Plan & usage (Razorpay Standard Checkout).
 *             The server creates the order; the browser opens Checkout with the order id and the publishable key id;
 *             the server checks the payment signature before it marks the invoice paid.
 *   link      MITHRA finance sends a Razorpay payment link (SMS and e-mail by Razorpay) from Billing. It works while
 *             the account is suspended, when no one there can sign in.
 *   webhook   Razorpay tells the server about order.paid and payment_link.paid, signed with the webhook secret. It is
 *             how a link payment, or a checkout whose browser closed early, reaches MITHRA. Each event is applied once.
 *
 * The key secret and webhook secret stay on the server (RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET); the browser
 * gets only the key id, which Razorpay publishes for Checkout. An invoice is marked paid only from a verified
 * signature, and only for the invoice's full amount. Restoring a suspended account stays a person's decision: the
 * dashboard suggests it once nothing is unpaid.
 */
import { createHmac, timingSafeEqual } from 'node:crypto'
import type { Request, Response } from 'express'
import { z } from 'zod/v4'
import { parse } from './auth.ts'
import { operatorAudit, tenantById, todayIst, type InvoiceRow } from './billing.ts'
import { actorStore, currentActor, newId, nowIso, platformDb, PLATFORM_TENANT, SYSTEM_ACTOR, tenantId, tx, type Actor } from './db.ts'
import { PlatformError } from './registry.ts'

const env = (k: string) => (process.env[k] ?? '').trim()

export type GatewayConfig = { keyId: string; keySecret: string; webhookSecret: string | null; apiBase: string; mode: 'test' | 'live' }

/** Razorpay settings from the server's environment, or null when online payment is not set up. */
export function gatewayConfig(): GatewayConfig | null {
  const keyId = env('RAZORPAY_KEY_ID')
  const keySecret = env('RAZORPAY_KEY_SECRET')
  if (!keyId || !keySecret || !/^rzp_(test|live)_/.test(keyId)) return null
  return {
    keyId,
    keySecret,
    webhookSecret: env('RAZORPAY_WEBHOOK_SECRET') || null,
    // Tests point this at a local stand-in; in use it is always Razorpay.
    apiBase: (process.env.NODE_ENV === 'production' ? '' : env('RAZORPAY_API_BASE')) || 'https://api.razorpay.com',
    mode: keyId.startsWith('rzp_live_') ? 'live' : 'test',
  }
}

/** What the screens may know about the gateway: whether it is on, test or live, and whether links can reach MITHRA. */
export function gatewayInfo() {
  const g = gatewayConfig()
  return g ? { online: true as const, gateway: 'Razorpay', mode: g.mode, webhook: g.webhookSecret !== null } : { online: false as const, gateway: 'Razorpay', mode: null, webhook: false }
}

function requireGateway(): GatewayConfig {
  const g = gatewayConfig()
  if (!g)
    throw new PlatformError(503, 'PAYMENTS_OFF', 'Online payment is not set up on this server.', {
      remediation: 'MITHRA sets RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET on the server. Until then, pay by bank transfer and tell MITHRA finance the reference.',
    })
  return g
}

async function razorpay<T>(g: GatewayConfig, path: string, body: unknown): Promise<T> {
  let r: globalThis.Response
  try {
    r = await fetch(`${g.apiBase}/v1${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${g.keyId}:${g.keySecret}`).toString('base64')}` },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    })
  } catch {
    throw new PlatformError(502, 'GATEWAY_UNREACHABLE', 'Razorpay could not be reached.', { remediation: 'Try again in a minute.' })
  }
  const out = (await r.json().catch(() => null)) as (T & { error?: { description?: string } }) | null
  if (!r.ok || !out) throw new PlatformError(502, 'GATEWAY_REFUSED', `Razorpay refused the request: ${out?.error?.description ?? `HTTP ${r.status}`}`)
  return out
}

/** Paid by the gateway: who the audit log names when Razorpay confirms a payment. */
const GATEWAY_ACTOR: Actor = { ...SYSTEM_ACTOR, id: 'gateway:razorpay', name: 'Razorpay (online payment)', tenant_id: PLATFORM_TENANT }

type PaymentRow = {
  payment_id: string
  invoice_id: string
  tenant_id: string
  kind: 'checkout' | 'link'
  gateway_ref: string
  amount_paise: number
  status: 'created' | 'paid' | 'failed' | 'cancelled'
  short_url: string | null
  gateway_payment: string | null
  created_at: string
  created_by: string
  paid_at: string | null
  note: string | null
}

const invoiceRow = (id: string) => platformDb().prepare('SELECT * FROM invoice WHERE invoice_id = ?').get(id) as InvoiceRow | undefined

/** The open payment link of an invoice (one at a time), for Billing to show and resend. */
export const openLinkOf = (invoiceId: string) =>
  (platformDb().prepare("SELECT short_url, created_at FROM payment WHERE invoice_id = ? AND kind = 'link' AND status = 'created' ORDER BY created_at DESC LIMIT 1").get(invoiceId) as { short_url: string; created_at: string } | undefined) ?? null

/** Payments that arrived for an invoice that was no longer due: someone must refund or credit them. */
export const extraPayments = () =>
  platformDb().prepare("SELECT p.*, i.number FROM payment p JOIN invoice i ON i.invoice_id = p.invoice_id WHERE p.status = 'paid' AND p.note IS NOT NULL AND p.note NOT LIKE 'Resolved: %' ORDER BY p.paid_at DESC").all() as (PaymentRow & { number: string })[]

export function resolveExtraPayment(id: string, reason: string) {
  const x = extraPayments().find((x) => x.payment_id === id)
  if (!x) throw new PlatformError(404, 'PAYMENT_NOT_FOUND', 'No payment waiting for a refund or credit with that id.')
  tx(() => {
    platformDb().prepare('UPDATE payment SET note = ? WHERE payment_id = ?').run(`Resolved: ${reason} (was: ${x.note})`, id)
    operatorAudit('invoice.payment_resolved', x.tenant_id, { number: x.number, gateway_payment: x.gateway_payment, amount: x.amount_paise / 100 }, reason)
  })
}

/**
 * Apply a payment the gateway confirmed. The invoice becomes paid when it is still due and the full amount came in;
 * a payment for an invoice already paid or voided is kept with a note so finance can refund or credit it.
 */
function settle(p: PaymentRow, gatewayPayment: string, amountPaise: number, paidBy: string | null) {
  actorStore.run(GATEWAY_ACTOR, () =>
    tx(() => {
      const fresh = platformDb().prepare('SELECT * FROM payment WHERE payment_id = ?').get(p.payment_id) as PaymentRow
      if (fresh.status === 'paid') return
      const inv = invoiceRow(p.invoice_id)!
      const short = amountPaise < p.amount_paise
      const note = short ? `Paid ₹${amountPaise / 100} of ₹${p.amount_paise / 100}: the invoice stays unpaid.` : inv.status !== 'due' ? `Paid after ${inv.number} was ${inv.status}: refund or credit it.` : null
      platformDb().prepare("UPDATE payment SET status = 'paid', gateway_payment = ?, paid_at = ?, note = ? WHERE payment_id = ?").run(gatewayPayment, nowIso(), note, p.payment_id)
      // Any other link or order for this invoice is no longer needed.
      platformDb().prepare("UPDATE payment SET status = 'cancelled' WHERE invoice_id = ? AND status = 'created' AND payment_id <> ?").run(p.invoice_id, p.payment_id)
      if (note) {
        operatorAudit('invoice.payment_extra', inv.tenant_id, { number: inv.number, gateway_payment: gatewayPayment, amount: amountPaise / 100 }, note)
        return
      }
      const ref = `Razorpay ${gatewayPayment}`
      platformDb().prepare("UPDATE invoice SET status = 'paid', paid_on = ?, payment_ref = ?, closed_by = ? WHERE invoice_id = ?").run(todayIst(), ref, GATEWAY_ACTOR.name, inv.invoice_id)
      operatorAudit('invoice.paid', inv.tenant_id, { number: inv.number, amount: inv.amount, paid_on: todayIst(), reference: ref, online: p.kind, ...(paidBy ? { paid_by: paidBy } : {}) }, `Paid online for ${inv.number}`)
    }),
  )
}

const hmacHex = (secret: string, data: string | Buffer) => createHmac('sha256', secret).update(data).digest('hex')
function sameHex(a: string, b: string) {
  const x = Buffer.from(a, 'utf8')
  const y = Buffer.from(b, 'utf8')
  return x.length === y.length && timingSafeEqual(x, y)
}

function dueInvoiceOf(id: string, tenant: string | null) {
  const inv = invoiceRow(id)
  if (!inv || (tenant && inv.tenant_id !== tenant)) throw new PlatformError(404, 'INVOICE_NOT_FOUND', 'No such invoice.')
  if (inv.status !== 'due') throw new PlatformError(409, 'INVOICE_CLOSED', `Invoice ${inv.number} is already ${inv.status}.`)
  return inv
}

// ---------- Checkout: the customer's org admin pays in the app ----------

/** Create a Razorpay order for an unpaid invoice of the signed-in customer, and what Checkout needs to open. */
export async function startCheckout(invoiceId: string) {
  const g = requireGateway()
  const inv = dueInvoiceOf(invoiceId, tenantId())
  const me = platformDb().prepare('SELECT display_name, email, phone FROM app_user WHERE user_id = ?').get(currentActor().id) as { display_name: string; email: string | null; phone: string | null } | undefined
  const id = newId('pmt')
  const amount = inv.amount * 100
  const order = await razorpay<{ id: string; amount: number; currency: string }>(g, '/orders', {
    amount,
    currency: 'INR',
    receipt: id,
    notes: { invoice_id: inv.invoice_id, invoice: inv.number, tenant_id: inv.tenant_id },
  })
  platformDb()
    .prepare("INSERT INTO payment (payment_id, invoice_id, tenant_id, kind, gateway_ref, amount_paise, status, created_at, created_by) VALUES (?, ?, ?, 'checkout', ?, ?, 'created', ?, ?)")
    .run(id, inv.invoice_id, inv.tenant_id, order.id, amount, nowIso(), currentActor().name)
  return {
    key_id: g.keyId,
    mode: g.mode,
    order_id: order.id,
    amount: order.amount,
    currency: order.currency,
    name: 'MITHRA',
    description: `Invoice ${inv.number} (${inv.month})`,
    prefill: { name: me?.display_name ?? '', email: me?.email ?? '', contact: me?.phone ?? '' },
    notes: { invoice: inv.number },
  }
}

const CheckoutDone = z.object({
  razorpay_order_id: z.string().min(1).max(64),
  razorpay_payment_id: z.string().min(1).max(64),
  razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/i, 'Not a Razorpay signature.'),
})

/** Checkout's handler result: the server checks the signature (order id from its own record) before marking the invoice paid. */
export function finishCheckout(invoiceId: string, raw: unknown) {
  const g = requireGateway()
  const body = parse(CheckoutDone, raw)
  const p = platformDb().prepare("SELECT * FROM payment WHERE gateway_ref = ? AND kind = 'checkout'").get(body.razorpay_order_id) as PaymentRow | undefined
  if (!p || p.invoice_id !== invoiceId || p.tenant_id !== tenantId()) throw new PlatformError(404, 'PAYMENT_NOT_FOUND', 'No such payment for this invoice.')
  if (!sameHex(hmacHex(g.keySecret, `${p.gateway_ref}|${body.razorpay_payment_id}`), body.razorpay_signature.toLowerCase()))
    throw new PlatformError(400, 'BAD_SIGNATURE', 'Razorpay’s signature does not match, so the payment was not recorded.', { remediation: 'If money left your account, tell MITHRA finance the payment id; it will be checked with Razorpay.' })
  settle(p, body.razorpay_payment_id, p.amount_paise, currentActor().name)
  return invoiceRow(invoiceId)!
}

// ---------- Payment links: MITHRA finance sends one ----------

/**
 * A Razorpay payment link for an unpaid invoice, sent by Razorpay to the customer's first org admin (SMS and e-mail
 * where known). An invoice keeps one open link: asking again returns it unless `renew` is set.
 */
export async function paymentLink(invoiceId: string, opts: { notify: boolean; renew: boolean }) {
  const g = requireGateway()
  const inv = dueInvoiceOf(invoiceId, null)
  const open = platformDb().prepare("SELECT * FROM payment WHERE invoice_id = ? AND kind = 'link' AND status = 'created' ORDER BY created_at DESC LIMIT 1").get(inv.invoice_id) as PaymentRow | undefined
  if (open && !opts.renew) return { link: open, created: false }
  const t = tenantById(inv.tenant_id)
  const admin = platformDb()
    .prepare("SELECT display_name, email, phone FROM app_user WHERE tenant_id = ? AND role = 'org_admin' AND active = 1 ORDER BY created_at LIMIT 1")
    .get(inv.tenant_id) as { display_name: string; email: string | null; phone: string | null } | undefined
  const id = newId('pmt')
  const amount = inv.amount * 100
  const customer: Record<string, string> = { name: admin?.display_name ?? t.name }
  if (admin?.email) customer.email = admin.email
  if (admin?.phone) customer.contact = admin.phone
  const link = await razorpay<{ id: string; short_url: string; status: string }>(g, '/payment_links', {
    amount,
    currency: 'INR',
    accept_partial: false,
    reference_id: id,
    description: `MITHRA invoice ${inv.number} for ${t.name} (${inv.month})`,
    customer,
    notify: { sms: opts.notify && !!admin?.phone, email: opts.notify && !!admin?.email },
    reminder_enable: true,
    notes: { invoice_id: inv.invoice_id, invoice: inv.number, tenant_id: inv.tenant_id },
  })
  tx(() => {
    if (open) platformDb().prepare("UPDATE payment SET status = 'cancelled' WHERE payment_id = ?").run(open.payment_id)
    platformDb()
      .prepare("INSERT INTO payment (payment_id, invoice_id, tenant_id, kind, gateway_ref, amount_paise, status, short_url, created_at, created_by) VALUES (?, ?, ?, 'link', ?, ?, 'created', ?, ?, ?)")
      .run(id, inv.invoice_id, inv.tenant_id, link.id, amount, link.short_url, nowIso(), currentActor().name)
    const sentTo = opts.notify ? [admin?.email && 'e-mail', admin?.phone && 'SMS'].filter(Boolean).join(' and ') : ''
    operatorAudit('invoice.link_sent', inv.tenant_id, { number: inv.number, amount: inv.amount, link: link.short_url, sent_by_razorpay: sentTo || 'not sent' }, `Payment link for ${inv.number}`)
  })
  // A replaced link is cancelled at Razorpay too, so only one can be paid. Best effort: a payment on it is still caught.
  if (open) void razorpay(g, `/payment_links/${open.gateway_ref}/cancel`, {}).catch(() => undefined)
  return { link: platformDb().prepare('SELECT * FROM payment WHERE payment_id = ?').get(id) as PaymentRow, created: true, notified: { email: opts.notify && !!admin?.email, sms: opts.notify && !!admin?.phone } }
}

/** When an invoice is voided its open links and orders go too (at Razorpay, best effort). */
export function cancelOpenPayments(invoiceId: string) {
  const open = platformDb().prepare("SELECT * FROM payment WHERE invoice_id = ? AND status = 'created'").all(invoiceId) as PaymentRow[]
  platformDb().prepare("UPDATE payment SET status = 'cancelled' WHERE invoice_id = ? AND status = 'created'").run(invoiceId)
  const g = gatewayConfig()
  if (g) for (const p of open.filter((p) => p.kind === 'link')) void razorpay(g, `/payment_links/${p.gateway_ref}/cancel`, {}).catch(() => undefined)
}

// ---------- Webhook ----------

type Entity = { id?: string; amount?: number; order_id?: string; reference_id?: string }
type WebhookBody = { event?: string; payload?: { order?: { entity?: Entity }; payment?: { entity?: Entity }; payment_link?: { entity?: Entity } } }

/**
 * POST /api/v1/webhooks/razorpay, with the raw body (express.raw): the signature is over the bytes as sent.
 * 2xx tells Razorpay to stop retrying, so anything verified but not ours is answered 200 and ignored.
 */
export function razorpayWebhook(req: Request, res: Response) {
  const g = gatewayConfig()
  if (!g?.webhookSecret) return void res.status(503).json({ code: 'PAYMENTS_OFF', message: 'Razorpay webhooks are not set up on this server.' })
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0)
  const sig = String(req.headers['x-razorpay-signature'] ?? '')
  if (!sig || !sameHex(hmacHex(g.webhookSecret, raw), sig.toLowerCase())) return void res.status(400).json({ code: 'BAD_SIGNATURE', message: 'The signature does not match.' })
  let body: WebhookBody
  try {
    body = JSON.parse(raw.toString('utf8')) as WebhookBody
  } catch {
    return void res.status(400).json({ code: 'BAD_REQUEST', message: 'The body is not JSON.' })
  }
  const eventId = String(req.headers['x-razorpay-event-id'] ?? '')
  // Remembering the event and acting on it are one transaction: if acting fails, the event is not remembered, so the
  // gateway's retry is handled instead of being answered "duplicate" for a payment that was never applied.
  const outcome = tx((): 'duplicate' | 'ignored' | 'applied' => {
    if (eventId) {
      const seen = platformDb().prepare('INSERT INTO gateway_event (event_id, received_at) VALUES (?, ?) ON CONFLICT (event_id) DO NOTHING').run(eventId, nowIso())
      if (seen.changes === 0) return 'duplicate'
    }
    const pay = body.payload?.payment?.entity
    const ref = body.event === 'payment_link.paid' ? body.payload?.payment_link?.entity?.id : body.event === 'order.paid' ? (body.payload?.order?.entity?.id ?? pay?.order_id) : undefined
    const p = ref ? (platformDb().prepare('SELECT * FROM payment WHERE gateway_ref = ?').get(ref) as PaymentRow | undefined) : undefined
    if (!p || !pay?.id) return 'ignored'
    settle(p, pay.id, typeof pay.amount === 'number' ? pay.amount : 0, null)
    return 'applied'
  })
  res.json(outcome === 'duplicate' ? { ok: true, duplicate: true } : outcome === 'ignored' ? { ok: true, ignored: true } : { ok: true })
}
