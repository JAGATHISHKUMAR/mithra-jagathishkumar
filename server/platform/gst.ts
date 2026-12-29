/**
 * GST tax invoices for MITHRA's subscription invoices.
 *
 *   supplier   MITHRA's own GST details (legal name, GSTIN, address, SAC, rate, invoice prefix, bank account), set by an
 *              operator in Console → Company & tax. Until they are set, invoices are issued without GST and their PDF
 *              says it is not a tax invoice.
 *   recipient  each customer's billing details (legal name, GSTIN if registered, address, state), set by its org admin
 *              in Plan & usage or by MITHRA staff on the customer page.
 *   issue      plan prices are before GST. When the supplier is set, each invoice adds CGST + SGST (same state) or
 *              IGST (other state), takes a number that runs on within the financial year, and freezes both parties'
 *              details so the PDF always shows what was issued.
 *   pdf        the invoice as an A4 PDF, built on the server from the stored invoice.
 */
import PDFDocument from 'pdfkit'
import { z } from 'zod/v4'
import { financialYear, GST_STATES, gstinProblem, INVOICE_PREFIX, rupeesInWords, stateLabel, taxInvoiceNumber, taxSplit } from '../../shared/gst.ts'
import type { BillLine } from '../../shared/billing.ts'
import { parse } from './auth.ts'
import { tenantById, todayIst, type InvoiceRow } from './billing.ts'
import { platformDb } from './db.ts'
import { PlatformError } from './registry.ts'

const Gstin = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .superRefine((g, ctx) => {
    const why = gstinProblem(g)
    if (why) ctx.addIssue({ code: 'custom', message: why })
  })
const State = z.string().refine((s) => s in GST_STATES, 'Choose the state.')
// The invoice PDF uses the standard PDF fonts, which have Latin letters only. GST registrations are in English too.
const LATIN = /^[\x20-\x7E\u00A0-\u00FF\n\r‘’“”–—•]*$/
const latin = (v: string) => LATIN.test(v)
const LATIN_MSG = 'Use English letters, as on the GST registration (the invoice PDF cannot show other scripts).'
const Line = (max: number, what: string) => z.string().trim().min(2, `Enter the ${what}.`).max(max).refine(latin, LATIN_MSG)
const Optional = (max: number) => z.string().trim().max(max).refine(latin, LATIN_MSG).optional().transform((s) => s || undefined)
const Pin = z.string().trim().regex(/^\d{6}$/, 'A PIN code has 6 digits.').optional().or(z.literal('').transform(() => undefined))

export const SupplierBody = z.object({
  legal_name: Line(120, 'legal name as on the GST registration'),
  trade_name: Optional(120),
  gstin: Gstin,
  address: Line(300, 'registered address'),
  pin: Pin,
  email: z.string().trim().email('Enter an e-mail address.').max(120).optional().or(z.literal('').transform(() => undefined)),
  phone: Optional(20),
  sac: z.string().trim().regex(/^\d{6}$/, 'A SAC (service accounting code) has 6 digits.'),
  rate: z.number().min(0, 'The GST rate cannot be negative.').max(28, 'The GST rate is at most 28%.'),
  prefix: z.string().trim().toUpperCase().regex(INVOICE_PREFIX, 'Up to 4 letters or digits, so the invoice number stays within 16 characters.'),
  bank: z
    .object({ account_name: Line(120, 'account name'), account_number: z.string().trim().regex(/^\d{6,18}$/, 'An account number has 6 to 18 digits.'), ifsc: z.string().trim().toUpperCase().regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, 'An IFSC has 11 characters, like HDFC0001234.'), bank_name: Optional(120) })
    .optional(),
})
export type Supplier = z.infer<typeof SupplierBody> & { state: string }

export const BillingBody = z
  .object({
    legal_name: Line(120, 'legal name'),
    gstin: z.union([z.literal('').transform(() => undefined), Gstin]).optional(),
    address: Line(300, 'billing address'),
    state: State.optional(),
    pin: Pin,
    email: z.string().trim().email('Enter an e-mail address.').max(120).optional().or(z.literal('').transform(() => undefined)),
  })
  .superRefine((b, ctx) => {
    if (!b.gstin && !b.state) ctx.addIssue({ code: 'custom', path: ['state'], message: 'Choose the state, or enter the GSTIN.' })
    if (b.gstin && b.state && b.gstin.slice(0, 2) !== b.state) ctx.addIssue({ code: 'custom', path: ['state'], message: `The GSTIN is registered in ${stateLabel(b.gstin.slice(0, 2))}.` })
  })
export type Billing = z.infer<typeof BillingBody> & { state: string }

// ---------- MITHRA's GST details ----------

export function supplier(): Supplier | null {
  const r = platformDb().prepare("SELECT value FROM server_setting WHERE name = 'gst_supplier'").get() as { value: string } | undefined
  return r ? (JSON.parse(r.value) as Supplier) : null
}

export function setSupplier(raw: unknown): Supplier {
  const s = parse(SupplierBody, raw)
  const out: Supplier = { ...s, state: s.gstin.slice(0, 2) }
  platformDb().prepare("INSERT INTO server_setting (name, value) VALUES ('gst_supplier', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value").run(JSON.stringify(out))
  return out
}

/** What the screens need to know: whether invoices carry GST, and at what rate. */
export function taxInfo() {
  const s = supplier()
  return s ? { gst: true as const, rate: s.rate, supplier_state: s.state } : { gst: false as const, rate: null, supplier_state: null }
}

// ---------- A customer's billing details ----------

export function billingOf(tenant: string): Billing | null {
  const r = platformDb().prepare('SELECT billing FROM tenant WHERE tenant_id = ?').get(tenant) as { billing: string | null } | undefined
  return r?.billing ? (JSON.parse(r.billing) as Billing) : null
}

export function setBilling(tenant: string, raw: unknown): Billing {
  tenantById(tenant)
  const b = parse(BillingBody, raw)
  const out: Billing = { ...b, state: b.gstin ? b.gstin.slice(0, 2) : b.state! }
  platformDb().prepare('UPDATE tenant SET billing = ? WHERE tenant_id = ?').run(JSON.stringify(out), tenant)
  return out
}

// ---------- Issuing ----------

export type TaxFields = { number: string; amount: number; taxable: number; cgst: number; sgst: number; igst: number; gst_rate: number | null; tax_fy: string | null; supplier: string | null; recipient: string | null; place_of_supply: string | null }

/**
 * The GST part of a new invoice: the tax on this month's bill and the next number in the financial year, or the bill
 * as it is (with the old monthly number) while MITHRA's GST details are not set.
 */
export function taxFieldsFor(tenant: string, taxable: number, plainNumber: () => string): TaxFields {
  const s = supplier()
  if (!s) return { number: plainNumber(), amount: taxable, taxable, cgst: 0, sgst: 0, igst: 0, gst_rate: null, tax_fy: null, supplier: null, recipient: null, place_of_supply: null }
  const t = tenantById(tenant)
  const b = billingOf(tenant)
  const recipient = b ?? { legal_name: t.name, address: null, state: null, gstin: undefined }
  // Without the customer's address the place of supply is the supplier's own state (IGST Act s.12(2)(b)).
  const pos = b?.state ?? s.state
  const split = taxSplit(taxable, s.rate, s.state, pos)
  const fy = financialYear(todayIst())
  const seq = (platformDb().prepare('SELECT COUNT(*) AS n FROM invoice WHERE tax_fy = ?').get(fy) as { n: number }).n + 1
  return { number: taxInvoiceNumber(s.prefix, fy, seq), amount: split.total, taxable, cgst: split.cgst, sgst: split.sgst, igst: split.igst, gst_rate: s.rate, tax_fy: fy, supplier: JSON.stringify(s), recipient: JSON.stringify(recipient), place_of_supply: pos }
}

// ---------- PDF ----------

type TaxRow = InvoiceRow & { taxable: number | null; cgst: number; sgst: number; igst: number; gst_rate: number | null; tax_fy: string | null; supplier: string | null; recipient: string | null; place_of_supply: string | null }

const money = (n: number) => n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (iso: string | null) => {
  if (!iso) return '—'
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`)
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' })
}
const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' })
const LINE_LABEL: Record<string, string> = { full: 'admins, managers, head office and HR', field: 'field officers' }

/** The invoice as an A4 PDF. A tax invoice when it was issued with MITHRA's GST details, otherwise a plain invoice. */
export function invoicePdf(id: string): Promise<{ filename: string; bytes: Buffer }> {
  const r = platformDb().prepare('SELECT * FROM invoice WHERE invoice_id = ?').get(id) as TaxRow | undefined
  if (!r) throw new PlatformError(404, 'INVOICE_NOT_FOUND', 'No such invoice.')
  const sup = r.supplier ? (JSON.parse(r.supplier) as Supplier) : null
  const rec = r.recipient ? (JSON.parse(r.recipient) as Partial<Billing> & { legal_name: string }) : null
  const tenantName = tenantById(r.tenant_id).name
  const lines = JSON.parse(r.lines) as BillLine[]
  const taxable = r.taxable ?? r.amount
  const link = r.status === 'due' ? (platformDb().prepare("SELECT short_url FROM payment WHERE invoice_id = ? AND kind = 'link' AND status = 'created' ORDER BY created_at DESC LIMIT 1").get(r.invoice_id) as { short_url: string } | undefined) : undefined

  const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `${sup ? 'Tax invoice' : 'Invoice'} ${r.number}`, Author: sup?.legal_name ?? 'MITHRA', Subject: `MITHRA subscription, ${monthName(r.month)}` } })
  const chunks: Buffer[] = []
  doc.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))))

  const L = 40
  const W = 515
  const ink = '#111827'
  const soft = '#4b5563'
  const rule = (y: number) => doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.6).strokeColor('#d1d5db').stroke()

  // Title and status
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(16).text(sup ? 'TAX INVOICE' : 'INVOICE', L, 40)
  doc.font('Helvetica').fontSize(8).fillColor(soft).text(sup ? 'Original for recipient' : 'Not a tax invoice: issued before MITHRA’s GST details were set', L, 60)
  const status = r.status === 'paid' ? `PAID ${day(r.paid_on)}` : r.status === 'void' ? 'CANCELLED' : `DUE ${day(r.due_on)}`
  doc.font('Helvetica-Bold').fontSize(11).fillColor(r.status === 'paid' ? '#166534' : r.status === 'void' ? '#991b1b' : '#92400e').text(status, L, 42, { width: W, align: 'right' })

  // Supplier (left) and invoice facts (right)
  let y = 84
  doc.fillColor(ink).font('Helvetica-Bold').fontSize(10).text(sup?.legal_name ?? 'MITHRA', L, y, { width: 280 })
  doc.font('Helvetica').fontSize(8.5).fillColor(soft)
  const supLines = sup
    ? [sup.trade_name ? `Trading as ${sup.trade_name}` : null, sup.address, sup.pin ? `PIN ${sup.pin}` : null, `GSTIN ${sup.gstin}  ·  PAN ${sup.gstin.slice(2, 12)}`, `State ${stateLabel(sup.state)}`, [sup.email, sup.phone].filter(Boolean).join('  ·  ') || null]
    : ['powered by Mappls World']
  doc.text(supLines.filter(Boolean).join('\n'), L, y + 14, { width: 280 })
  const supBottom = doc.y
  const facts: [string, string][] = [
    ['Invoice number', r.number],
    ['Invoice date', day(r.issued_at)],
    ['Due date', day(r.due_on)],
    ['Service period', monthName(r.month)],
    ...(sup ? ([['Place of supply', stateLabel(r.place_of_supply)], ['Reverse charge', 'No']] as [string, string][]) : []),
  ]
  facts.forEach(([k, v], i) => {
    doc.font('Helvetica').fontSize(8.5).fillColor(soft).text(k, 340, y + i * 14, { width: 90 })
    doc.font('Helvetica-Bold').fillColor(ink).text(v, 430, y + i * 14, { width: 125, align: 'right' })
  })
  y = Math.max(supBottom, y + facts.length * 14) + 12
  rule(y)

  // Recipient
  y += 10
  doc.font('Helvetica-Bold').fontSize(8).fillColor(soft).text('BILL TO', L, y)
  doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(rec?.legal_name ?? tenantName, L, y + 12, { width: 300 })
  const recLines = rec
    ? [rec.address ?? null, rec.pin ? `PIN ${rec.pin}` : null, rec.gstin ? `GSTIN ${rec.gstin}` : 'Unregistered (no GSTIN given)', rec.state ? `State ${stateLabel(rec.state)}` : null]
    : ['Billing details not given']
  doc.font('Helvetica').fontSize(8.5).fillColor(soft).text(recLines.filter(Boolean).join('\n'), L, y + 26, { width: 300 })
  y = doc.y + 14

  // Lines
  const cols = sup ? [L, L + 24, L + 262, L + 322, L + 372, L + 440] : [L, L + 24, L + 322, L + 372, L + 440]
  const head = sup ? ['#', 'Description', 'SAC', 'Users', 'Rate (INR)', 'Amount (INR)'] : ['#', 'Description', 'Users', 'Rate (INR)', 'Amount (INR)']
  doc.rect(L, y, W, 18).fill('#f3f4f6')
  doc.font('Helvetica-Bold').fontSize(8).fillColor(soft)
  head.forEach((h, i) => doc.text(h, cols[i] + 4, y + 5, { width: (cols[i + 1] ?? L + W) - cols[i] - 8, align: i >= head.length - 3 && i > 1 ? 'right' : 'left' }))
  y += 22
  const billed = lines.filter((l) => l.users > 0 || (l.amount ?? 0) > 0)
  billed.forEach((l, n) => {
    const desc = `MITHRA subscription, ${monthName(r.month)}: users with ${l.type === 'full' ? 'full' : 'field'} access (${LINE_LABEL[l.type] ?? l.type}), per user per month`
    const cells = sup ? [String(n + 1), desc, sup.sac, String(l.users), money(l.rate ?? 0), money(l.amount ?? 0)] : [String(n + 1), desc, String(l.users), money(l.rate ?? 0), money(l.amount ?? 0)]
    doc.font('Helvetica').fontSize(8.5).fillColor(ink)
    const h = doc.heightOfString(desc, { width: (sup ? cols[2] : cols[2]) - cols[1] - 8 })
    cells.forEach((cell, i) => doc.text(cell, cols[i] + 4, y, { width: (cols[i + 1] ?? L + W) - cols[i] - 8, align: i >= cells.length - 3 && i > 1 ? 'right' : 'left' }))
    y += Math.max(h, 11) + 8
  })
  rule(y)

  // Totals
  y += 8
  const total = (k: string, v: string, bold = false) => {
    doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.5).fillColor(bold ? ink : soft).text(k, 300, y, { width: 140 })
    doc.fillColor(ink).text(v, 440, y, { width: 115, align: 'right' })
    y += bold ? 16 : 13
  }
  total('Taxable value', money(taxable))
  if (sup && r.gst_rate !== null) {
    if (r.place_of_supply !== sup.state) total(`IGST @ ${r.gst_rate}%`, money(r.igst))
    else {
      total(`CGST @ ${r.gst_rate / 2}%`, money(r.cgst))
      total(`SGST/UTGST @ ${r.gst_rate / 2}%`, money(r.sgst))
    }
  }
  y += 2
  doc.moveTo(300, y).lineTo(L + W, y).lineWidth(0.6).strokeColor('#9ca3af').stroke()
  y += 6
  total('Total (INR)', money(r.amount), true)
  doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(soft).text(rupeesInWords(r.amount), L, y, { width: W, align: 'right' })
  y = doc.y + 6
  if (sup) {
    doc.font('Helvetica').fontSize(7.5).fillColor(soft).text('Each tax amount is rounded to the nearest rupee.', L, y, { width: W, align: 'right' })
    y = doc.y + 6
  }
  rule(y)

  // Payment
  y += 10
  doc.font('Helvetica-Bold').fontSize(8).fillColor(soft).text('PAYMENT', L, y)
  y += 12
  doc.font('Helvetica').fontSize(8.5).fillColor(ink)
  const pay: string[] = []
  if (r.status === 'paid') pay.push(`Received on ${day(r.paid_on)}${r.payment_ref ? `, reference ${r.payment_ref}` : ''}. Thank you.`)
  else if (r.status === 'void') pay.push(`This invoice was cancelled${r.note ? `: ${r.note}` : ''}. Nothing is due on it.`)
  else {
    pay.push(`Please pay INR ${money(r.amount)} by ${day(r.due_on)}, quoting ${r.number}.`)
    if (link) pay.push(`Pay online (card, UPI, net banking): ${link.short_url}`)
    if (sup?.bank) pay.push(`Bank transfer: ${sup.bank.account_name}, account ${sup.bank.account_number}, IFSC ${sup.bank.ifsc}${sup.bank.bank_name ? `, ${sup.bank.bank_name}` : ''}.`)
    pay.push('Your organisation’s admin can also pay in MITHRA Admin, under Plan & usage.')
  }
  doc.text(pay.join('\n'), L, y, { width: W })
  y = doc.y + 24

  // Signature
  if (sup) {
    doc.font('Helvetica').fontSize(8.5).fillColor(ink).text(`For ${sup.legal_name}`, 340, y, { width: 215, align: 'right' })
    doc.fillColor(soft).text('Authorised signatory', 340, y + 34, { width: 215, align: 'right' })
  }
  // The footer sits in the bottom margin: without this pdfkit would start a second page for it.
  doc.page.margins.bottom = 0
  doc.font('Helvetica').fontSize(7).fillColor('#9ca3af').text(`MITHRA · powered by Mappls World · ${r.number} · issued by ${r.issued_by}`, L, 805, { width: W, align: 'center', lineBreak: false })
  doc.end()
  return done.then((bytes) => ({ filename: `${r.number.replace(/\//g, '-')}.pdf`, bytes }))
}
