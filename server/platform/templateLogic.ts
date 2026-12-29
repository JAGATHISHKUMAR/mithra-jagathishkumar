/**
 * Ready-made logic for each industry module: the automations an organisation gets when it chooses the module,
 * next to the module's workflow, validation rules and conditional form fields. Admins rename, change, switch off
 * or delete them in Admin → Logic, like their own. They are ordinary metadata (Bible Ch.12).
 */
import type { AutomationDef } from '../../shared/metadata.ts'

type Auto = Omit<AutomationDef, 'type' | 'on_error' | 'recursive_allowed'> & Partial<Pick<AutomationDef, 'on_error' | 'recursive_allowed'>>
const auto = (a: Auto): AutomationDef => ({ type: 'automation', on_error: 'stop', recursive_allowed: false, ...a })

export const STARTER_AUTOMATIONS: Record<string, AutomationDef[]> = {
  'bfsi-field-collection': [
    auto({
      object: 'mw__collection_visit', api_name: 'mw__ptp_follow_up', label: 'Promise to pay: plan the follow-up',
      description: 'When a borrower promises to pay, a follow-up task is created for the same officer on the promised date.',
      trigger: { kind: 'record_created' },
      condition: "mw__outcome = 'Promise to pay' AND NOT(ISBLANK(mw__ptp_date)) AND NOT(ISBLANK(mw__officer))",
      actions: [
        {
          type: 'create_record', object: 'mw__field_task',
          values: {
            mw__title: { wel: "'Promise-to-pay follow-up: ' + mw__title" },
            mw__type: { value: 'PTP follow-up' },
            mw__status: { value: 'Pending' },
            mw__officer: { wel: 'mw__officer' },
            mw__borrower: { wel: 'mw__borrower' },
            mw__due_date: { wel: 'mw__ptp_date' },
          },
        },
        { type: 'add_note', text: 'Follow-up task created for {mw__ptp_date}.' },
      ],
    }),
    auto({
      object: 'mw__collection_visit', api_name: 'mw__dispute_noted', label: 'Dispute: note it for the branch',
      trigger: { kind: 'record_created' },
      condition: "mw__outcome = 'Dispute'",
      actions: [{ type: 'add_note', text: 'Dispute raised at the visit: {mw__dispute_reason}' }],
    }),
    auto({
      object: 'mw__waiver_request', api_name: 'mw__waiver_decided', label: 'Waiver approved: record the decision',
      trigger: { kind: 'state_entered', states: ['Approved'] },
      actions: [{ type: 'add_note', text: 'Waiver of ₹{mw__amount} ({mw__kind}) approved.' }],
    }),
  ],
  'inspection-audit': [
    auto({
      object: 'mw__inspection', api_name: 'mw__critical_means_fail', label: 'Critical failure: mark the result Fail',
      description: 'Ticking a critical failure sets the result to Fail, whatever the score.',
      trigger: { kind: 'record_updated' },
      condition: "ISCHANGED(mw__critical_fail) AND mw__critical_fail = TRUE AND mw__result <> 'Fail'",
      actions: [{ type: 'update_record', values: { mw__result: { value: 'Fail' } } }],
    }),
    auto({
      object: 'mw__inspection', api_name: 'mw__closed_note', label: 'Inspection closed: note the score',
      trigger: { kind: 'state_entered', states: ['Closed'] },
      actions: [{ type: 'add_note', text: 'Closed with a score of {mw__score}% ({mw__result}).' }],
    }),
  ],
  'fmcg-distribution': [
    auto({
      object: 'mw__sales_order', api_name: 'mw__delivered_date', label: 'Delivered: fill in the delivery date',
      trigger: { kind: 'state_entered', states: ['Delivered'] },
      condition: 'ISBLANK(mw__delivered_on)',
      actions: [{ type: 'update_record', values: { mw__delivered_on: { wel: 'TODAY()' } } }],
    }),
    auto({
      object: 'mw__sales_order', api_name: 'mw__stale_draft', label: 'Draft order waiting: remind every morning',
      trigger: { kind: 'schedule', at: '09:00' },
      condition: "mw__status = 'Draft' AND DAYS_BETWEEN(mw__order_date, TODAY()) > 2",
      actions: [{ type: 'add_note', text: 'This order has been a draft since {mw__order_date}: confirm, submit or cancel it.' }],
    }),
  ],
  'field-service': [
    auto({
      object: 'mw__work_order', api_name: 'mw__p1_alert', label: 'P1 breakdown: flag it',
      trigger: { kind: 'record_created' },
      condition: "mw__priority = 'P1'",
      actions: [{ type: 'add_note', text: 'P1 job: assign an engineer within the hour.' }],
    }),
    auto({
      object: 'mw__work_order', api_name: 'mw__escalate', label: 'Escalate to P1 (button)',
      description: 'A button for managers on open jobs.',
      trigger: { kind: 'manual', button_label: 'Escalate to P1', roles: ['org_admin', 'branch_manager'] },
      condition: "mw__priority <> 'P1' AND mw__status <> 'Closed' AND mw__status <> 'Cancelled'",
      actions: [
        { type: 'update_record', values: { mw__priority: { value: 'P1' } } },
        { type: 'add_note', text: 'Escalated to P1.' },
      ],
    }),
  ],
  'pharma-field-force': [
    auto({
      object: 'mw__sample_request', api_name: 'mw__received_date', label: 'Acknowledged: fill in the received date',
      trigger: { kind: 'state_entered', states: ['Acknowledged'] },
      condition: 'ISBLANK(mw__received_on)',
      actions: [{ type: 'update_record', values: { mw__received_on: { wel: 'TODAY()' } } }],
    }),
    auto({
      object: 'mw__sample_request', api_name: 'mw__high_value', label: 'High-value request: flag for compliance',
      trigger: { kind: 'record_created' },
      condition: 'mw__value > 5000',
      actions: [{ type: 'add_note', text: 'High-value sample request (₹{mw__value}): the justification will be checked.' }],
    }),
  ],
  'security-services': [
    auto({
      object: 'mw__incident', api_name: 'mw__severe_incident', label: 'High or critical incident: inform the client',
      trigger: { kind: 'record_created' },
      condition: "mw__severity = 'High' OR mw__severity = 'Critical'",
      actions: [{ type: 'add_note', text: '{mw__severity} incident: inform the client and the supervisor now.' }],
    }),
    auto({
      object: 'mw__incident', api_name: 'mw__resolved_uninformed', label: 'Resolved without telling the client: warn',
      trigger: { kind: 'state_entered', states: ['Resolved'] },
      condition: 'mw__client_informed = FALSE',
      actions: [{ type: 'add_note', text: 'Resolved, but the client has not been informed yet.' }],
    }),
  ],
  'last-mile-delivery': [
    auto({
      object: 'mw__delivery', api_name: 'mw__failed_note', label: 'Failed attempt: note the reason',
      trigger: { kind: 'state_entered', states: ['Failed attempt'] },
      actions: [{ type: 'add_note', text: 'Attempt failed: {mw__failure_reason}.' }],
    }),
    auto({
      object: 'mw__delivery', api_name: 'mw__cod_due', label: 'Delivered with cash on delivery: remind to deposit',
      trigger: { kind: 'state_entered', states: ['Delivered'] },
      condition: 'mw__cod > 0',
      actions: [{ type: 'add_note', text: 'Deposit ₹{mw__cod} cash on delivery at the hub today.' }],
    }),
  ],
}
