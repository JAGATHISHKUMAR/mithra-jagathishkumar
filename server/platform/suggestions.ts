/**
 * Suggested logic for the organisation's industry: the one it works in, or before anything is installed, the
 * module MITHRA set up the account with. Each suggestion is ready-made metadata with the reason it helps; adding
 * it stages it like any other change. Ideas for the AI Builder go further, in the admin's own words.
 * Deterministic and explainable: nothing here needs a model, and nothing is suggested that would not plan.
 */
import { componentKey, fieldsOf, type AutomationDef, type ComponentDef, type ValidationRuleDef } from '../../shared/metadata.ts'
import { compileWel } from '../../shared/wel.ts'
import { tenantById } from './billing.ts'
import { tenantId } from './db.ts'
import { industryState } from './industry.ts'
import { latestSnapshot } from './registry.ts'
import { TEMPLATES } from './templates.ts'

export type Suggestion = { id: string; kind: 'rule' | 'automation'; title: string; why: string; object: string; components: ComponentDef[] }

const rule = (object: string, api: string, label: string, error_when: string, message: string, field?: string): ValidationRuleDef =>
  ({ type: 'validation_rule', object, api_name: api, label, error_when, message, active: true, ...(field ? { field } : {}) })
const auto = (a: Omit<AutomationDef, 'type' | 'on_error' | 'recursive_allowed'>): AutomationDef => ({ type: 'automation', on_error: 'stop', recursive_allowed: false, ...a })
const s = (id: string, title: string, why: string, c: ValidationRuleDef | AutomationDef): Suggestion =>
  ({ id, kind: c.type === 'validation_rule' ? 'rule' : 'automation', title, why, object: c.object, components: [c] })

const CATALOG: Record<string, Suggestion[]> = {
  'bfsi-field-collection': [
    s('bfsi-checkin', 'Collections need a check-in', 'Proof the officer was at the borrower’s place: auditors and RBI fair-practice reviews ask for it.',
      rule('mw__collection_visit', 'c__collect_needs_checkin', 'Collection needs a check-in', "mw__outcome = 'Collected' AND ISBLANK(mw__checkin)", 'Check in at the borrower’s place before recording a collection.', 'mw__checkin')),
    s('bfsi-cash-cap', 'Large cash collections go digital', 'Limits cash an officer carries; amounts above ₹50,000 should come by UPI.',
      rule('mw__collection_visit', 'c__cash_cap', 'Cash above ₹50,000', "mw__mode = 'Cash' AND mw__amount > 50000", 'Collect amounts above ₹50,000 by UPI.', 'mw__mode')),
    s('bfsi-not-met', 'Borrower not met: revisit today', 'A missed borrower gets a follow-up task at once, so nobody slips through the day’s plan.',
      auto({ object: 'mw__collection_visit', api_name: 'c__not_met_revisit', label: 'Not met: plan a revisit', trigger: { kind: 'record_created' }, condition: "mw__outcome = 'Not met' AND NOT(ISBLANK(mw__officer)) AND NOT(ISBLANK(mw__borrower))",
        actions: [{ type: 'create_record', object: 'mw__field_task', values: { mw__title: { wel: "'Revisit: ' + mw__title" }, mw__type: { value: 'Follow-up' }, mw__status: { value: 'Pending' }, mw__officer: { wel: 'mw__officer' }, mw__borrower: { wel: 'mw__borrower' }, mw__due_date: { wel: 'TODAY()' } } }] })),
    s('bfsi-ptp-followup', 'Promise to pay: a follow-up on the promised day', 'Most promises are kept when someone turns up on the day; the officer sees it in their day’s work without writing it down.',
      auto({ object: 'mw__collection_visit', api_name: 'c__ptp_followup', label: 'Promise to pay: follow up on the day', trigger: { kind: 'record_created' }, condition: "mw__outcome = 'Promise to pay' AND NOT(ISBLANK(mw__ptp_date)) AND NOT(ISBLANK(mw__officer)) AND NOT(ISBLANK(mw__borrower))",
        actions: [{ type: 'create_record', object: 'mw__field_task', values: { mw__title: { wel: "'Promise to pay: ' + mw__title" }, mw__type: { value: 'PTP follow-up' }, mw__status: { value: 'Pending' }, mw__officer: { wel: 'mw__officer' }, mw__borrower: { wel: 'mw__borrower' }, mw__due_date: { wel: 'mw__ptp_date' } } }] })),
    s('bfsi-dispute', 'Disputes go to the branch manager the same day', 'A borrower who disputes is at risk of turning delinquent; a quick call from the branch keeps the account in recovery, not in legal.',
      auto({ object: 'mw__collection_visit', api_name: 'c__dispute_note', label: 'Dispute: tell the branch', trigger: { kind: 'record_created' }, condition: "mw__outcome = 'Dispute'", actions: [{ type: 'add_note', text: 'Borrower disputes: branch manager to call within a day ({mw__dispute_reason}).' }] })),
    s('bfsi-kyc', 'New borrower without KYC: flag it', 'KYC gaps are found at disbursement, not at audit time.',
      auto({ object: 'mw__borrower', api_name: 'c__kyc_pending', label: 'KYC pending: note it', trigger: { kind: 'record_created' }, condition: 'mw__kyc_verified = FALSE', actions: [{ type: 'add_note', text: 'KYC not verified yet: verify before the next disbursement.' }] })),
  ],
  'inspection-audit': [
    s('insp-reinspect', 'Re-inspections say what to check', 'The next inspector knows what to look at without calling the last one.',
      rule('mw__inspection', 'c__reinspect_findings', 'Re-inspect needs findings', "mw__result = 'Re-inspect' AND ISBLANK(mw__findings)", 'Write what must be checked again.', 'mw__findings')),
    s('insp-fail-due', 'Failed inspection: ask for a fix date', 'Corrective action without a due date tends to wait.',
      auto({ object: 'mw__inspection', api_name: 'c__fail_needs_due', label: 'Failed: ask for a corrective due date', trigger: { kind: 'record_updated' }, condition: "ISCHANGED(mw__result) AND mw__result = 'Fail' AND ISBLANK(mw__corrective_due)", actions: [{ type: 'add_note', text: 'Failed inspection: set a corrective-action due date.' }] })),
    s('insp-checkin', 'Results need a check-in', 'Shows the inspection was done on site.',
      rule('mw__inspection', 'c__result_needs_checkin', 'Result needs a check-in', 'NOT(ISBLANK(mw__result)) AND ISBLANK(mw__checkin)', 'Check in at the site before recording the result.', 'mw__checkin')),
  ],
  'fmcg-distribution': [
    s('fmcg-discount-note', 'Discounts above 5% need a reason', 'Keeps trade spend explainable at month end.',
      rule('mw__sales_order', 'c__discount_reason', 'Discount needs a reason', 'mw__discount_pct > 5 AND ISBLANK(mw__notes)', 'Say why the discount is above 5%.', 'mw__notes')),
    s('fmcg-red-outlet', 'Outlet turns Red: plan a visit', 'Red outlets lose sales fastest; the rep sees it on the outlet at once.',
      auto({ object: 'mw__outlet', api_name: 'c__red_outlet', label: 'Outlet turned Red', trigger: { kind: 'record_updated' }, condition: "ISCHANGED(mw__health) AND mw__health = 'Red'", actions: [{ type: 'add_note', text: 'Outlet health is now Red: plan a visit this week.' }] })),
    s('fmcg-big-order', 'Flag large orders', 'Orders above ₹1,00,000 are checked for stock before dispatch.',
      auto({ object: 'mw__sales_order', api_name: 'c__big_order', label: 'Large order: check stock', trigger: { kind: 'record_created' }, condition: 'mw__value > 100000', actions: [{ type: 'add_note', text: 'Large order (₹{mw__value}): check stock at the depot before confirming.' }] })),
  ],
  'field-service': [
    s('fs-resolution-checkin', 'Resolutions need a check-in', 'Proves the engineer was at the asset; customers dispute fewer visits.',
      rule('mw__work_order', 'c__resolution_checkin', 'Resolution needs a check-in', 'NOT(ISBLANK(mw__resolution)) AND ISBLANK(mw__checkin)', 'Check in at the asset before writing the resolution.', 'mw__checkin')),
    s('fs-parts-cost', 'Costly parts: flag for the manager', 'Parts above ₹10,000 are where AMC margins go.',
      auto({ object: 'mw__work_order', api_name: 'c__costly_parts', label: 'Parts above ₹10,000', trigger: { kind: 'record_updated' }, condition: 'ISCHANGED(mw__parts_cost) AND mw__parts_cost > 10000', actions: [{ type: 'add_note', text: 'Parts cost ₹{mw__parts_cost}: check it is covered by the AMC.' }] })),
    s('fs-asset-faulty', 'Asset marked faulty: note it', 'The service desk sees faulty assets without waiting for a call.',
      auto({ object: 'mw__asset', api_name: 'c__asset_faulty', label: 'Asset faulty', trigger: { kind: 'record_updated' }, condition: "ISCHANGED(mw__condition) AND mw__condition = 'Faulty'", actions: [{ type: 'add_note', text: 'Marked faulty: raise a breakdown work order.' }] })),
  ],
  'pharma-field-force': [
    s('ph-justify', 'Costly samples need a reason', 'Sample value is audited under UCPMP; the reason is captured when it is asked for.',
      rule('mw__sample_request', 'c__justify_value', 'Justify samples above ₹5,000', 'mw__value > 5000 AND ISBLANK(mw__justification)', 'Explain why samples worth more than ₹5,000 are needed.', 'mw__justification')),
    s('ph-quantity', 'Quantity of at least one', 'Stops empty requests reaching approvers.',
      rule('mw__sample_request', 'c__quantity_min', 'Quantity at least 1', 'mw__quantity < 1', 'Ask for at least one unit.', 'mw__quantity')),
    s('ph-class-a', 'Class A doctors: plan more calls', 'Top prescribers need a higher call frequency.',
      auto({ object: 'mw__hcp', api_name: 'c__class_a_calls', label: 'Class A: two calls a month', trigger: { kind: 'record_created' }, condition: "mw__class = 'A'", actions: [{ type: 'add_note', text: 'Class A: plan at least two calls a month.' }] })),
  ],
  'security-services': [
    s('sec-spot', 'Critical incidents are mapped', 'Responders and the client see exactly where it happened.',
      rule('mw__incident', 'c__critical_spot', 'Critical incident needs its spot', "mw__severity = 'Critical' AND ISBLANK(mw__spot)", 'Mark where it happened on the map.', 'mw__spot')),
    s('sec-unacked', 'Unacknowledged incidents: remind every morning', 'Nothing stays at Reported overnight.',
      auto({ object: 'mw__incident', api_name: 'c__unacknowledged', label: 'Still not acknowledged', trigger: { kind: 'schedule', at: '09:00' }, condition: "mw__status = 'Reported'", actions: [{ type: 'add_note', text: 'Still not acknowledged: the supervisor must respond.' }] })),
  ],
  'last-mile-delivery': [
    s('lm-receiver', 'Delivered needs who received it', 'Settles “not received” claims.',
      rule('mw__delivery', 'c__received_by', 'Delivered needs the receiver', "mw__status = 'Delivered' AND ISBLANK(mw__received_by)", 'Write who received the parcel.', 'mw__received_by')),
    s('lm-high-cod', 'High cash on delivery: flag it', 'Large COD amounts go with an experienced rider.',
      auto({ object: 'mw__delivery', api_name: 'c__high_cod', label: 'COD above ₹20,000', trigger: { kind: 'record_created' }, condition: 'mw__cod > 20000', actions: [{ type: 'add_note', text: 'COD ₹{mw__cod}: assign an experienced rider.' }] })),
    s('lm-evening', 'Still out at 6 pm: remind', 'Parcels not delivered by evening get a call to the customer.',
      auto({ object: 'mw__delivery', api_name: 'c__still_out', label: 'Still out for delivery at 6 pm', trigger: { kind: 'schedule', at: '18:00' }, condition: "mw__status = 'Out for delivery'", actions: [{ type: 'add_note', text: 'Still out for delivery: call {mw__customer} to confirm.' }] })),
  ],
}

/** Ideas the AI Builder turns into metadata, in the industry’s words. */
const AI_IDEAS: Record<string, string[]> = {
  'bfsi-field-collection': ['When a borrower misses two promises to pay, create a branch manager follow-up task', 'Add a field for the collection receipt number, required when the mode is Cash', 'Waivers above ₹2,000 need a second approval by the org admin'],
  'inspection-audit': ['Add a photo-evidence checklist section for fire safety inspections', 'When an inspection fails, create a corrective action task due in the next visit', 'Score below 60 cannot be marked Pass'],
  'fmcg-distribution': ['Add a stock count form for outlets with SKU, facings and stock level', 'Orders on credit above the outlet credit limit need manager approval', 'Every morning, note outlets not visited this week'],
  'field-service': ['Add a preventive maintenance checklist for chillers', 'P1 breakdowns not started in 2 hours escalate to the branch manager', 'Installations need a photo of the finished work'],
  'pharma-field-force': ['Add a doctor call report with products detailed and samples given', 'Sample requests above ₹10,000 need a second approval', 'Note doctors not called in 30 days'],
  'security-services': ['Add a patrol checkpoint form with time and location', 'Fire alarm incidents need the action taken before closing', 'Night shift posts get a check-in reminder at 2 am'],
  'last-mile-delivery': ['Add a proof-of-delivery form with receiver name and OTP', 'Third failed attempt requests a return to hub', 'COD above ₹10,000 needs UPI payment'],
}

/** The industry to suggest for: the installed one, else the module the account was set up with. */
export function orgIndustry(): { id: string; label: string; source: 'installed' | 'account' } | null {
  const { installed } = industryState()
  const pick = (id: string, source: 'installed' | 'account') => {
    const t = TEMPLATES.find((x) => x.id === id)
    return t ? { id: t.id, label: t.label, source } : null
  }
  if (installed.length) return pick(installed[0], 'installed')
  let modules: string[] = []
  try {
    modules = tenantById(tenantId()).modules
  } catch {
    return null
  }
  const id = modules.find((m) => TEMPLATES.some((t) => t.id === m))
  return id ? pick(id, 'account') : null
}

/** Suggestions that fit what is published now and are not there yet. */
export function suggestionsFor(industryId: string): Suggestion[] {
  const { snap } = latestSnapshot()
  return (CATALOG[industryId] ?? []).filter((sg) =>
    sg.components.every((c) => {
      if (c.type !== 'validation_rule' && c.type !== 'automation') return false
      if (!snap.objects[c.object]) return false
      const names = new Set([...fieldsOf(snap, c.object).map((f) => f.api_name), 'id', 'created_at', 'updated_at'])
      if (c.type === 'validation_rule') {
        if ((snap.validation_rules[c.object] ?? []).some((r) => componentKey(r) === componentKey(c))) return false
        return compileWel(c.error_when, names).ok
      }
      if ((snap.automations?.[c.object] ?? []).some((a) => componentKey(a) === componentKey(c))) return false
      if (c.condition && !compileWel(c.condition, names).ok) return false
      return c.actions.every((a) => a.type !== 'create_record' || !!snap.objects[a.object])
    }),
  )
}

export function suggestions() {
  const industry = orgIndustry()
  return { industry, suggestions: industry ? suggestionsFor(industry.id) : [], ai_ideas: industry ? (AI_IDEAS[industry.id] ?? []) : [] }
}
