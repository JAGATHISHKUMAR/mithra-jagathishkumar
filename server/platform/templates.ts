/**
 * Industry templates (Product Bible Ch.35): packages of metadata installed through the normal changeset
 * pipeline (plan → review → apply), plus optional clearly labelled synthetic sample records.
 * Two templates exercise different industries on the same engine, with no industry-specific code (Bible O3).
 */
import { STARTER_AUTOMATIONS } from './templateLogic.ts'
import { TEAM_OBJECT, type ComponentDef } from '../../shared/metadata.ts'
import { BORROWER_ROWS, demoLoanId, demoPhone, GROUP_ROWS, OUTCOME_TO_PLATFORM, repaymentStatus, TASK_ROWS, TASK_STATUS_TO_PLATFORM, TASK_TITLES, TASK_TYPE_TO_PLATFORM, VISIT_ROWS } from '../../shared/demoData.ts'
import { FIELD_FORCE_TEMPLATES } from './fieldTemplates.ts'
import { assignee, CUSTOMER_OBJECT, customerComponents, customerLink, dayOffset, fakePhone, field, pv, teamComponents, teamSample, type Template } from './templateKit.ts'

export type { Template } from './templateKit.ts'

// ---------------- BFSI Field Collection (MITHRA's microfinance app as metadata) ----------------

const O = 'mw__officer'
const G = 'mw__jlg_group'
const B = 'mw__borrower'
const V = 'mw__collection_visit'
const T = 'mw__field_task'
const W = 'mw__waiver_request'

const bfsiComponents: ComponentDef[] = [
  ...teamComponents,

  { type: 'object', api_name: G, label: 'Group', plural_label: 'Groups', description: 'Joint liability groups and self-help groups that meet on a fixed day.', key_prefix: 'GRP', name_field: 'mw__name', icon: 'users', color: '#7c3aed', behaviors: { location_aware: true, trackable_history: true } },
  field(G, 'mw__name', 'Group name', 'text', { required: true, unique: true, hot: true }),
  field(G, 'mw__meeting_day', 'Meeting day', 'picklist', { picklist_values: pv(['Monday'], ['Tuesday'], ['Wednesday'], ['Thursday'], ['Friday'], ['Saturday']) }),
  field(G, 'mw__meeting_time', 'Meeting time', 'text', { help_text: '24-hour time, e.g. 08:30', constraints: { max_length: 5 } }),
  field(G, 'mw__meeting_place', 'Meeting place', 'geo_point', { required: true }),
  field(G, 'mw__address', 'Address', 'long_text'),
  field(G, 'mw__officer', 'Field officer', 'lookup', { lookup_object: O }),

  { type: 'object', api_name: B, label: 'Borrower', plural_label: 'Borrowers', description: 'Microfinance customers with an active loan.', key_prefix: 'BRW', name_field: 'mw__name', icon: 'user', color: '#0f766e', behaviors: { location_aware: true, trackable_history: true } },
  field(B, 'mw__name', 'Name', 'text', { required: true, pii_class: 'personal', hot: true }),
  field(B, 'mw__phone', 'Mobile', 'phone', { pii_class: 'personal', unique: true }),
  field(B, 'mw__group', 'Group', 'lookup', { lookup_object: G }),
  field(B, 'mw__home', 'Home location', 'geo_point', { required: true, pii_class: 'personal' }),
  field(B, 'mw__locality', 'Locality', 'text', { hot: true }),
  field(B, 'mw__loan_amount', 'Loan amount', 'currency', { managers_only: true, pii_class: 'financial', constraints: { min: 0 } }),
  field(B, 'mw__outstanding', 'Outstanding', 'currency', { managers_only: true, pii_class: 'financial', constraints: { min: 0 } }),
  field(B, 'mw__overdue', 'Overdue amount', 'currency', { managers_only: true, pii_class: 'financial', constraints: { min: 0 }, default: 0 }),
  field(B, 'mw__dpd', 'Days past due', 'number', { managers_only: true, constraints: { min: 0 }, default: 0 }),
  field(B, 'mw__status', 'Repayment status', 'picklist', { required: true, hot: true, default: 'Regular', picklist_values: pv(['Regular', '#16a34a'], ['Overdue', '#dc2626'], ['New loan', '#2563eb']) }),
  field(B, 'mw__kyc_verified', 'KYC documents seen', 'checkbox'),
  field(B, 'mw__officer', 'Field officer', 'lookup', { lookup_object: O, hot: true }),
  field(B, 'mw__address', 'Address', 'long_text', { pii_class: 'personal' }),
  field(B, 'mw__loan_id', 'Loan ID', 'text', { unique: true }),
  field(B, 'mw__product', 'Loan product', 'text'),
  field(B, 'mw__instalment', 'Instalment', 'currency', { managers_only: true, pii_class: 'financial', constraints: { min: 0 } }),
  field(B, 'mw__frequency', 'Repayment frequency', 'picklist', { picklist_values: pv(['Weekly'], ['Fortnightly'], ['Monthly']) }),
  field(B, 'mw__disbursed_on', 'Disbursed on', 'date'),
  { type: 'validation_rule', object: B, api_name: 'mw__overdue_needs_dpd', label: 'Overdue needs days past due', error_when: 'mw__overdue > 0 AND (ISBLANK(mw__dpd) OR mw__dpd = 0)', message: 'Enter the days past due for an overdue amount.', field: 'mw__dpd', active: true },
  { type: 'validation_rule', object: B, api_name: 'mw__outstanding_le_loan', label: 'Outstanding cannot exceed the loan', error_when: 'mw__outstanding > mw__loan_amount', message: 'Outstanding cannot be more than the loan amount.', field: 'mw__outstanding', active: true },

  { type: 'object', api_name: V, label: 'Collection visit', plural_label: 'Collection visits', description: 'A field officer’s visit to collect a repayment, with its outcome.', key_prefix: 'CVS', name_field: 'mw__title', icon: 'hand-coins', color: '#d97706', behaviors: { location_aware: true, trackable_history: true } },
  field(V, 'mw__title', 'Visit', 'text', { required: true }),
  field(V, 'mw__borrower', 'Borrower', 'lookup', { lookup_object: B, required: true }),
  field(V, 'mw__visit_date', 'Visit date', 'date', { required: true, hot: true }),
  field(V, 'mw__outcome', 'Outcome', 'picklist', { required: true, hot: true, picklist_values: pv(['Collected', '#16a34a'], ['Partial', '#d97706'], ['Promise to pay', '#2563eb'], ['Not met', '#64748b'], ['Dispute', '#dc2626'], ['Verification done', '#0891b2']) }),
  field(V, 'mw__amount', 'Amount collected', 'currency', { pii_class: 'financial', constraints: { min: 0 } }),
  field(V, 'mw__mode', 'Payment mode', 'picklist', { picklist_values: pv(['Cash'], ['UPI']) }),
  field(V, 'mw__ptp_date', 'Promised date', 'date'),
  field(V, 'mw__dispute_reason', 'Dispute reason', 'long_text'),
  field(V, 'mw__notes', 'Notes', 'long_text'),
  field(V, 'mw__checkin', 'Check-in location', 'geo_point', { help_text: 'Where the officer was when recording the visit.' }),
  field(V, 'mw__officer', 'Field officer', 'lookup', { lookup_object: O }),
  { type: 'validation_rule', object: V, api_name: 'mw__ptp_needs_date', label: 'Promise to pay needs a date', error_when: "mw__outcome = 'Promise to pay' AND ISBLANK(mw__ptp_date)", message: 'Enter the date the borrower promised to pay.', field: 'mw__ptp_date', active: true },
  { type: 'validation_rule', object: V, api_name: 'mw__ptp_in_future', label: 'Promised date is after the visit', error_when: "NOT(ISBLANK(mw__ptp_date)) AND DAYS_BETWEEN(mw__visit_date, mw__ptp_date) <= 0", message: 'The promised date must be after the visit date.', field: 'mw__ptp_date', active: true },
  { type: 'validation_rule', object: V, api_name: 'mw__visit_not_future', label: 'Visits have happened', error_when: 'DAYS_BETWEEN(TODAY(), mw__visit_date) > 0', message: 'A visit cannot be on a day that has not happened yet.', field: 'mw__visit_date', active: true },
  { type: 'validation_rule', object: V, api_name: 'mw__collected_needs_amount', label: 'Collections need an amount and mode', error_when: "(mw__outcome = 'Collected' OR mw__outcome = 'Partial') AND (ISBLANK(mw__amount) OR mw__amount <= 0 OR ISBLANK(mw__mode))", message: 'Enter the amount collected and how it was paid.', field: 'mw__amount', active: true },


  { type: 'object', api_name: T, label: 'Field task', plural_label: 'Field tasks', description: 'Planned work for a field officer: visits, follow-ups, verifications and group meetings.', key_prefix: 'TSK', name_field: 'mw__title', icon: 'list-checks', color: '#4f46e5', behaviors: { location_aware: false, trackable_history: true },
    work: { noun: 'task', assignee_field: 'mw__officer', due_field: 'mw__due_date', due_time_field: 'mw__due_time', location_fields: ['mw__borrower.mw__home', 'mw__group.mw__meeting_place'], subject_fields: ['mw__type', 'mw__borrower', 'mw__group'], done_when: "mw__status = 'Completed'" } },
  field(T, 'mw__title', 'Task', 'text', { required: true }),
  field(T, 'mw__type', 'Type', 'picklist', { required: true, hot: true, picklist_values: pv(['Visit', '#0f766e'], ['Group meeting', '#7c3aed'], ['Follow-up', '#d97706'], ['PTP follow-up', '#2563eb'], ['Verification', '#0891b2']) }),
  field(T, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Pending', picklist_values: pv(['Pending', '#d97706'], ['In progress', '#2563eb'], ['Completed', '#16a34a'], ['Rescheduled', '#64748b']) }),
  field(T, 'mw__officer', 'Field officer', 'lookup', { lookup_object: O, required: true, hot: true }),
  field(T, 'mw__borrower', 'Borrower', 'lookup', { lookup_object: B }),
  field(T, 'mw__group', 'Group', 'lookup', { lookup_object: G }),
  field(T, 'mw__due_date', 'Due date', 'date', { required: true, hot: true }),
  field(T, 'mw__due_time', 'Due time', 'text', { help_text: '24-hour time, e.g. 14:30', constraints: { max_length: 5 } }),
  field(T, 'mw__notes', 'Notes', 'long_text'),
  { type: 'validation_rule', object: T, api_name: 'mw__needs_subject', label: 'A task is about a borrower or a group', error_when: 'ISBLANK(mw__borrower) AND ISBLANK(mw__group)', message: 'Choose the borrower or the group this task is about.', field: 'mw__borrower', active: true },

  {
    type: 'form', object: B, api_name: 'mw__default', label: 'Borrower form',
    sections: [
      { id: 'who', label: 'Borrower', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__phone' }, { field: 'mw__group' }, { field: 'mw__officer', required: true }, { field: 'mw__locality' }, { field: 'mw__kyc_verified' }] },
      { id: 'loan', label: 'Loan', columns: 2, fields: [{ field: 'mw__loan_id' }, { field: 'mw__product' }, { field: 'mw__loan_amount', required: true }, { field: 'mw__disbursed_on' }, { field: 'mw__instalment' }, { field: 'mw__frequency' }, { field: 'mw__outstanding' }, { field: 'mw__status' }, { field: 'mw__overdue', visible_when: "mw__status = 'Overdue'" }, { field: 'mw__dpd', visible_when: "mw__status = 'Overdue'" }] },
      { id: 'where', label: 'Home', columns: 1, fields: [{ field: 'mw__home' }, { field: 'mw__address' }] },
    ],
  },
  {
    type: 'form', object: V, api_name: 'mw__default', label: 'Collection visit form',
    sections: [
      { id: 'visit', label: 'Visit', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__borrower' }, { field: 'mw__visit_date' }, { field: 'mw__outcome' }, { field: 'mw__officer' }] },
      {
        id: 'result', label: 'Result', columns: 2,
        fields: [
          { field: 'mw__amount', required: true, visible_when: "mw__outcome = 'Collected' OR mw__outcome = 'Partial'" },
          { field: 'mw__mode', required: true, visible_when: "mw__outcome = 'Collected' OR mw__outcome = 'Partial'" },
          { field: 'mw__ptp_date', required: true, visible_when: "mw__outcome = 'Promise to pay'" },
          { field: 'mw__dispute_reason', required: true, visible_when: "mw__outcome = 'Dispute'" },
          { field: 'mw__notes' },
        ],
      },
      { id: 'proof', label: 'Check-in', columns: 1, fields: [{ field: 'mw__checkin' }] },
    ],
  },
  {
    type: 'form', object: G, api_name: 'mw__default', label: 'Group form',
    sections: [
      { id: 'group', label: 'Group', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__officer' }, { field: 'mw__meeting_day' }, { field: 'mw__meeting_time' }] },
      { id: 'place', label: 'Meeting place', columns: 1, fields: [{ field: 'mw__meeting_place' }, { field: 'mw__address' }] },
    ],
  },
  { type: 'list_view', object: B, api_name: 'mw__all', label: 'All borrowers', columns: ['mw__name', 'mw__locality', 'mw__group', 'mw__status', 'mw__outstanding'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: B, api_name: 'mw__overdue', label: 'Overdue', columns: ['mw__name', 'mw__locality', 'mw__overdue', 'mw__dpd'], filter: "mw__status = 'Overdue'", sort: { field: 'mw__dpd', dir: 'desc' }, default_view: 'map' },
  { type: 'list_view', object: V, api_name: 'mw__all', label: 'All visits', columns: ['mw__title', 'mw__borrower', 'mw__visit_date', 'mw__outcome', 'mw__amount'], sort: { field: 'mw__visit_date', dir: 'desc' }, default_view: 'table' },
  { type: 'list_view', object: V, api_name: 'mw__ptp', label: 'Promises to pay', columns: ['mw__title', 'mw__borrower', 'mw__ptp_date'], filter: "mw__outcome = 'Promise to pay'", sort: { field: 'mw__ptp_date', dir: 'asc' }, default_view: 'table' },
  {
    type: 'form', object: T, api_name: 'mw__default', label: 'Field task form',
    sections: [
      { id: 'task', label: 'Task', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__type' }, { field: 'mw__officer' }, { field: 'mw__status' }, { field: 'mw__due_date' }, { field: 'mw__due_time' }] },
      { id: 'about', label: 'About', columns: 2, fields: [{ field: 'mw__borrower', visible_when: "mw__type <> 'Group meeting'" }, { field: 'mw__group', visible_when: "mw__type = 'Group meeting'" }, { field: 'mw__notes' }] },
    ],
  },
  { type: 'list_view', object: T, api_name: 'mw__all', label: 'All tasks', columns: ['mw__title', 'mw__type', 'mw__officer', 'mw__due_date', 'mw__status'], sort: { field: 'mw__due_date', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: T, api_name: 'mw__open', label: 'Open tasks', columns: ['mw__title', 'mw__type', 'mw__officer', 'mw__due_date', 'mw__due_time'], filter: "mw__status <> 'Completed'", sort: { field: 'mw__due_date', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: G, api_name: 'mw__all', label: 'All groups', columns: ['mw__name', 'mw__meeting_day', 'mw__meeting_time'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'object', api_name: W, label: 'Waiver request', plural_label: 'Waiver requests', description: 'A request to waive a late fee or penal interest for a borrower, approved by the branch and, above ₹10,000, by head office.', key_prefix: 'WVR', name_field: 'mw__title', icon: 'badge-percent', color: '#be123c', behaviors: { location_aware: false, trackable_history: true } },
  field(W, 'mw__title', 'Request', 'text', { required: true }),
  field(W, 'mw__borrower', 'Borrower', 'lookup', { lookup_object: B, required: true }),
  field(W, 'mw__officer', 'Field officer', 'lookup', { lookup_object: O, required: true, hot: true }),
  field(W, 'mw__kind', 'Waiver of', 'picklist', { required: true, picklist_values: pv(['Late fee'], ['Penal interest'], ['Bounce charges']) }),
  field(W, 'mw__amount', 'Amount to waive', 'currency', { required: true, pii_class: 'financial', constraints: { min: 1, max: 100000 } }),
  field(W, 'mw__reason', 'Reason', 'long_text', { help_text: 'Why the borrower should get this waiver: hardship, a bank error, a death in the family…' }),
  field(W, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Draft', picklist_values: pv(['Draft', '#64748b'], ['Submitted', '#d97706'], ['Approved', '#16a34a'], ['Rejected', '#dc2626'], ['Withdrawn', '#94a3b8']) }),
  {
    type: 'workflow', object: W, api_name: 'mw__waiver_approval', label: 'Waiver approval',
    description: 'Branch manager reviews every waiver; head office also approves waivers above ₹10,000.',
    state_field: 'mw__status',
    initial_state: 'Draft',
    states: [
      { value: 'Draft', label: 'Draft', category: 'open' },
      { value: 'Submitted', label: 'Waiting for approval', category: 'in_progress' },
      { value: 'Approved', label: 'Approved', category: 'closed' },
      { value: 'Rejected', label: 'Rejected', category: 'closed' },
      { value: 'Withdrawn', label: 'Withdrawn', category: 'closed' },
    ],
    transitions: [
      {
        api_name: 'submit', label: 'Submit for approval', from: ['Draft'], to: 'Approved',
        required_fields: ['mw__reason'],
        guard: 'mw__amount > 0', guard_message: 'Enter the amount to waive first.',
        approval: {
          pending_state: 'Submitted', reject_state: 'Rejected',
          steps: [
            { label: 'Branch review', roles: ['branch_manager', 'org_admin'], sla_hours: 24 },
            { label: 'Head office approval', roles: ['org_admin'], when: 'mw__amount > 10000', sla_hours: 48 },
          ],
        },
      },
      { api_name: 'withdraw', label: 'Withdraw', from: ['Submitted'], to: 'Withdrawn' },
      { api_name: 'reopen', label: 'Reopen as draft', from: ['Rejected', 'Withdrawn'], to: 'Draft' },
    ],
  },
  {
    type: 'form', object: W, api_name: 'mw__default', label: 'Waiver request form',
    sections: [
      { id: 'what', label: 'Request', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__borrower' }, { field: 'mw__officer' }, { field: 'mw__kind' }, { field: 'mw__amount' }, { field: 'mw__status', readonly: true }] },
      { id: 'why', label: 'Reason', columns: 1, fields: [{ field: 'mw__reason' }] },
    ],
  },
  { type: 'list_view', object: W, api_name: 'mw__all', label: 'All waiver requests', columns: ['mw__title', 'mw__borrower', 'mw__amount', 'mw__status', 'mw__officer'], sort: { field: 'mw__title', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: W, api_name: 'mw__waiting', label: 'Waiting for approval', columns: ['mw__title', 'mw__borrower', 'mw__amount', 'mw__officer'], filter: "mw__status = 'Submitted'", sort: { field: 'mw__amount', dir: 'desc' }, default_view: 'table' },

  { type: 'app', api_name: 'mw__field_collection', label: 'Field Collection', description: 'Borrowers, groups, collection visits and waiver approvals for microfinance field officers.', objects: [B, V, T, W, G, O], color: '#0f766e', icon: 'hand-coins' },
]

// Same synthetic dataset the field app falls back to (shared/demoData.ts), so both always agree.
const bfsiSample: Template['sample'] = [
  teamSample,
  {
    object: G,
    records: GROUP_ROWS.map(([n, name, o, day, time, lat, lng, address]) => ({ $id: `g${n}`, mw__name: name, mw__officer: { $ref: `o${o}` }, mw__meeting_day: day, mw__meeting_time: time, mw__meeting_place: { lat, lng }, mw__address: address })),
  },
  {
    object: B,
    records: BORROWER_ROWS.map(([n, name, o, g, street, locality, lat, lng, l]) => ({
      $id: `b${n}`,
      mw__name: name,
      // 5550 is not a valid Indian mobile series: these numbers cannot reach anyone.
      mw__phone: demoPhone(n),
      mw__group: { $ref: `g${g}` },
      mw__officer: { $ref: `o${o}` },
      mw__home: { lat, lng },
      mw__address: `${street}, Bengaluru`,
      mw__locality: locality,
      mw__loan_id: demoLoanId(n),
      mw__product: l.product,
      mw__loan_amount: l.disbursed,
      mw__disbursed_on: dayOffset(-l.monthsAgo * 30),
      mw__instalment: l.instalment,
      mw__frequency: l.frequency,
      mw__outstanding: l.outstanding,
      mw__overdue: l.overdue,
      mw__dpd: l.dpd,
      mw__status: repaymentStatus(l),
      mw__kyc_verified: repaymentStatus(l) !== 'New loan',
    })),
  },
  {
    object: V,
    records: VISIT_ROWS.map(([n, b, o, day, outcome, amount, mode, remarks, ptp]) => {
      const who = BORROWER_ROWS.find((r) => r[0] === b)?.[1] ?? ''
      return {
        $id: `v${n}`,
        mw__title: `${outcome === 'Verification done' ? 'Verification' : 'Collection visit'} – ${who}`,
        mw__borrower: { $ref: `b${b}` },
        mw__officer: { $ref: `o${o}` },
        mw__visit_date: dayOffset(day),
        mw__outcome: OUTCOME_TO_PLATFORM[outcome],
        ...(amount > 0 ? { mw__amount: amount, mw__mode: mode } : {}),
        ...(ptp !== undefined ? { mw__ptp_date: dayOffset(ptp) } : {}),
        ...(outcome === 'Dispute' ? { mw__dispute_reason: remarks } : { mw__notes: remarks }),
      }
    }),
  },
  {
    object: T,
    records: TASK_ROWS.map(([n, type, status, o, subject, day, time, notes]) => {
      const isGroup = subject.startsWith('g')
      const k = Number(subject.slice(1))
      const name = isGroup ? GROUP_ROWS.find((r) => r[0] === k)?.[1] : BORROWER_ROWS.find((r) => r[0] === k)?.[1]
      return {
        $id: `t${n}`,
        mw__title: `${TASK_TITLES[type]} – ${name ?? subject}`,
        mw__type: TASK_TYPE_TO_PLATFORM[type],
        mw__status: TASK_STATUS_TO_PLATFORM[status],
        mw__officer: { $ref: `o${o}` },
        ...(isGroup ? { mw__group: { $ref: subject } } : { mw__borrower: { $ref: subject } }),
        mw__due_date: dayOffset(day),
        mw__due_time: time,
        ...(notes ? { mw__notes: notes } : {}),
      }
    }),
  },
  {
    object: W,
    // Two drafts to submit, plus two decided requests from before the workflow history began.
    records: (
      [
        [0, 'Late fee', 450, 'Draft', 'Missed two weekly instalments while in hospital; discharge papers seen.'],
        [3, 'Penal interest', 12500, 'Draft', 'Shop flooded in the October rains; repaying again since last month.'],
        [5, 'Bounce charges', 300, 'Approved', 'Auto-debit failed because of a bank outage on the due date.'],
        [8, 'Late fee', 900, 'Rejected', 'No supporting reason recorded.'],
      ] as const
    ).map(([i, kind, amount, status, reason], k) => {
      const [n, name, o] = BORROWER_ROWS[i % BORROWER_ROWS.length]
      return { $id: `w${k + 1}`, mw__title: `${kind} waiver – ${name}`, mw__borrower: { $ref: `b${n}` }, mw__officer: { $ref: `o${o}` }, mw__kind: kind, mw__amount: amount, mw__status: status, mw__reason: reason }
    }),
  },
]

// ---------------- Inspection & Audit (horizontal, Bible Ch.30) ----------------

const S2 = 'mw__site'
const I = 'mw__inspection'

const inspectionComponents: ComponentDef[] = [
  ...teamComponents,
  ...customerComponents,
  { type: 'object', api_name: S2, label: 'Site', plural_label: 'Sites', description: 'Any place that gets inspected: a shop, a tower, a kitchen, a warehouse.', key_prefix: 'SIT', name_field: 'mw__name', icon: 'building-2', color: '#2563eb', behaviors: { location_aware: true, trackable_history: true } },
  field(S2, 'mw__name', 'Site name', 'text', { required: true, unique: true, hot: true }),
  field(S2, 'mw__site_type', 'Site type', 'picklist', { required: true, picklist_values: pv(['Retail store'], ['Warehouse'], ['Restaurant kitchen'], ['Telecom tower'], ['Pharmacy']) }),
  field(S2, 'mw__location', 'Location', 'geo_point', { required: true }),
  field(S2, 'mw__manager', 'Site manager', 'text', { pii_class: 'personal' }),
  field(S2, 'mw__manager_phone', 'Manager phone', 'phone', { pii_class: 'personal' }),
  customerLink(S2, 'Client', { hot: true }),

  { type: 'object', api_name: I, label: 'Inspection', plural_label: 'Inspections', description: 'A scored, evidence-backed inspection of a site.', key_prefix: 'INS', name_field: 'mw__title', icon: 'clipboard-check', color: '#9333ea', behaviors: { location_aware: true, trackable_history: true },
    work: { noun: 'inspection', assignee_field: 'mw__assignee', due_field: 'mw__inspection_date', location_fields: ['mw__site.mw__location'], subject_fields: ['mw__site', 'mw__checklist'] } },
  assignee(I, 'Inspector'),
  field(I, 'mw__title', 'Inspection', 'text', { required: true }),
  field(I, 'mw__site', 'Site', 'lookup', { lookup_object: S2, required: true }),
  field(I, 'mw__inspection_date', 'Date', 'date', { required: true, hot: true }),
  field(I, 'mw__checklist', 'Checklist', 'picklist', { required: true, picklist_values: pv(['Food safety'], ['Fire safety'], ['Retail execution'], ['Cold chain']) }),
  field(I, 'mw__score', 'Score', 'percent', { required: true }),
  field(I, 'mw__critical_fail', 'Critical failure found', 'checkbox', { help_text: 'One critical failure fails the inspection whatever the score.' }),
  field(I, 'mw__result', 'Result', 'picklist', { required: true, hot: true, picklist_values: pv(['Pass', '#16a34a'], ['Fail', '#dc2626'], ['Re-inspect', '#d97706']) }),
  field(I, 'mw__findings', 'Findings', 'long_text'),
  field(I, 'mw__corrective_due', 'Corrective action due', 'date'),
  field(I, 'mw__checkin', 'Inspector location', 'geo_point'),
  field(I, 'mw__capa_taken', 'Corrective action taken', 'long_text', { help_text: 'What the site did to fix the findings, and the evidence seen.' }),
  field(I, 'mw__stage', 'Stage', 'picklist', { required: true, hot: true, default: 'Draft', picklist_values: pv(['Draft', '#64748b'], ['Under review', '#d97706'], ['Corrective action', '#dc2626'], ['Fix verification', '#d97706'], ['Closed', '#16a34a']) }),
  {
    type: 'workflow', object: I, api_name: 'mw__inspection_review', label: 'Inspection review and CAPA',
    description: 'A passed inspection is reviewed before it closes. A failed one opens a corrective action (CAPA), which closes only after a manager verifies the fix.',
    state_field: 'mw__stage',
    initial_state: 'Draft',
    states: [
      { value: 'Draft', label: 'Draft', category: 'open' },
      { value: 'Under review', label: 'Under review', category: 'in_progress' },
      { value: 'Corrective action', label: 'Corrective action open', category: 'open' },
      { value: 'Fix verification', label: 'Fix being verified', category: 'in_progress' },
      { value: 'Closed', label: 'Closed', category: 'closed' },
    ],
    transitions: [
      {
        api_name: 'submit', label: 'Submit for review', from: ['Draft'], to: 'Closed',
        guard: "mw__result = 'Pass'", guard_message: 'Only a passed inspection goes to review. For a failure, raise a corrective action.',
        approval: { pending_state: 'Under review', reject_state: 'Draft', steps: [{ label: 'Quality review', roles: ['branch_manager', 'org_admin'], sla_hours: 24 }] },
      },
      {
        api_name: 'raise_capa', label: 'Raise corrective action', from: ['Draft'], to: 'Corrective action',
        guard: "mw__result <> 'Pass'", guard_message: 'A passed inspection needs no corrective action.',
        required_fields: ['mw__findings', 'mw__corrective_due'],
      },
      {
        api_name: 'verify_fix', label: 'Send fix for verification', from: ['Corrective action'], to: 'Closed',
        required_fields: ['mw__capa_taken'],
        approval: { pending_state: 'Fix verification', reject_state: 'Corrective action', steps: [{ label: 'Manager verifies the fix', roles: ['branch_manager', 'org_admin'], sla_hours: 48 }] },
      },
    ],
  },
  { type: 'validation_rule', object: I, api_name: 'mw__critical_cannot_pass', label: 'A critical failure cannot pass', error_when: "mw__critical_fail AND mw__result = 'Pass'", message: 'An inspection with a critical failure cannot pass.', field: 'mw__result', active: true },
  { type: 'validation_rule', object: I, api_name: 'mw__low_score_cannot_pass', label: 'Pass needs at least 70%', error_when: "mw__result = 'Pass' AND mw__score < 70", message: 'A score below 70% cannot pass.', field: 'mw__result', active: true },
  { type: 'validation_rule', object: I, api_name: 'mw__fail_needs_action', label: 'Failures need a corrective action date', error_when: "mw__result = 'Fail' AND ISBLANK(mw__corrective_due)", message: 'Set a due date for the corrective action.', field: 'mw__corrective_due', active: true },
  { type: 'validation_rule', object: I, api_name: 'mw__action_after_inspection', label: 'Corrective action is after the inspection', error_when: 'DAYS_BETWEEN(mw__inspection_date, mw__corrective_due) < 0', message: 'The corrective action is due before the inspection date.', field: 'mw__corrective_due', active: true },
  {
    type: 'form', object: I, api_name: 'mw__default', label: 'Inspection form',
    sections: [
      { id: 'what', label: 'Inspection', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__site' }, { field: 'mw__assignee' }, { field: 'mw__inspection_date' }, { field: 'mw__checklist' }] },
      { id: 'score', label: 'Outcome', columns: 2, fields: [{ field: 'mw__score' }, { field: 'mw__critical_fail' }, { field: 'mw__result' }, { field: 'mw__stage', readonly: true }, { field: 'mw__corrective_due', visible_when: "mw__result = 'Fail' OR mw__result = 'Re-inspect'" }, { field: 'mw__findings', required: true, visible_when: "mw__result <> 'Pass'" }, { field: 'mw__capa_taken', visible_when: "mw__result <> 'Pass'" }] },
      { id: 'proof', label: 'Check-in', columns: 1, fields: [{ field: 'mw__checkin' }] },
    ],
  },
  {
    type: 'form', object: S2, api_name: 'mw__default', label: 'Site form',
    sections: [
      { id: 'site', label: 'Site', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__site_type' }, { field: 'mw__account' }, { field: 'mw__manager' }, { field: 'mw__manager_phone' }] },
      { id: 'where', label: 'Location', columns: 1, fields: [{ field: 'mw__location' }] },
    ],
  },
  { type: 'list_view', object: S2, api_name: 'mw__all', label: 'All sites', columns: ['mw__name', 'mw__site_type', 'mw__account', 'mw__manager'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: I, api_name: 'mw__all', label: 'All inspections', columns: ['mw__title', 'mw__site', 'mw__assignee', 'mw__inspection_date', 'mw__score', 'mw__result'], sort: { field: 'mw__inspection_date', dir: 'desc' }, default_view: 'table' },
  { type: 'list_view', object: I, api_name: 'mw__failed', label: 'Failed or re-inspect', columns: ['mw__title', 'mw__site', 'mw__result', 'mw__corrective_due'], filter: "mw__result <> 'Pass'", sort: { field: 'mw__corrective_due', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: I, api_name: 'mw__open_capa', label: 'Open corrective actions', columns: ['mw__title', 'mw__site', 'mw__stage', 'mw__corrective_due'], filter: "mw__stage = 'Corrective action' OR mw__stage = 'Fix verification'", sort: { field: 'mw__corrective_due', dir: 'asc' }, default_view: 'map' },
  { type: 'app', api_name: 'mw__inspection_audit', label: 'Inspection & Audit', description: 'Sites and scored inspections with critical-failure rules, review and corrective actions (CAPA).', objects: [I, S2, CUSTOMER_OBJECT, TEAM_OBJECT], color: '#9333ea', icon: 'clipboard-check' },
]

const inspectionSample: Template['sample'] = [
  teamSample,
  {
    object: CUSTOMER_OBJECT,
    records: [
      { $id: 'ic1', mw__name: 'FreshMart Retail', mw__contact_person: 'Quality head', mw__phone: fakePhone(531), mw__email: 'quality@freshmart.example', mw__owner: { $ref: 'o2' }, mw__status: 'Active' },
      { $id: 'ic2', mw__name: 'Udupi Kitchens', mw__contact_person: 'Owner', mw__phone: fakePhone(532), mw__status: 'Active' },
    ],
  },
  {
    object: S2,
    records: [
      { $id: 's1', mw__name: 'FreshMart, Jayanagar 4th Block', mw__account: { $ref: 'ic1' }, mw__site_type: 'Retail store', mw__location: { lat: 12.9285, lng: 77.5838 }, mw__manager: 'Ravi S.', mw__manager_phone: '+915550300101' },
      { $id: 's2', mw__name: 'Udupi Kitchen, Basavanagudi', mw__account: { $ref: 'ic2' }, mw__site_type: 'Restaurant kitchen', mw__location: { lat: 12.9418, lng: 77.5739 }, mw__manager: 'Nagaraj H.', mw__manager_phone: '+915550300102' },
      { $id: 's3', mw__name: 'Cold Store 3, Bommanahalli', mw__site_type: 'Warehouse', mw__location: { lat: 12.9028, lng: 77.6231 }, mw__manager: 'Imran K.', mw__manager_phone: '+915550300103' },
      { $id: 's4', mw__name: 'MedPlus Counter, BTM 2nd Stage', mw__site_type: 'Pharmacy', mw__location: { lat: 12.9158, lng: 77.6102 } },
      { $id: 's5', mw__name: 'Tower BLR-JYN-17', mw__site_type: 'Telecom tower', mw__location: { lat: 12.9201, lng: 77.5712 } },
    ],
  },
  {
    object: I,
    records: [
      { $id: 'i1', mw__assignee: { $ref: 'o4' }, mw__title: 'Monthly food safety – Udupi Kitchen', mw__site: { $ref: 's2' }, mw__inspection_date: dayOffset(-4), mw__checklist: 'Food safety', mw__score: 64, mw__critical_fail: true, mw__result: 'Fail', mw__corrective_due: dayOffset(2), mw__findings: 'Walk-in chiller at 9 °C (limit 5 °C).', mw__checkin: { lat: 12.9419, lng: 77.574 }, mw__stage: 'Corrective action' },
      { $id: 'i2', mw__assignee: { $ref: 'o2' }, mw__title: 'Shelf audit – FreshMart', mw__site: { $ref: 's1' }, mw__inspection_date: dayOffset(-2), mw__checklist: 'Retail execution', mw__score: 88, mw__critical_fail: false, mw__result: 'Pass', mw__checkin: { lat: 12.9286, lng: 77.5837 }, mw__stage: 'Closed' },
      { $id: 'i3', mw__assignee: { $ref: 'o5' }, mw__title: 'Cold chain check – Cold Store 3', mw__site: { $ref: 's3' }, mw__inspection_date: dayOffset(-1), mw__checklist: 'Cold chain', mw__score: 72, mw__critical_fail: false, mw__result: 'Re-inspect', mw__corrective_due: dayOffset(5), mw__findings: 'Two temperature logs missing for last week.', mw__stage: 'Draft' },
      { $id: 'i4', mw__assignee: { $ref: 'o1' }, mw__title: 'Fire safety – Tower BLR-JYN-17', mw__site: { $ref: 's5' }, mw__inspection_date: dayOffset(0), mw__checklist: 'Fire safety', mw__score: 95, mw__critical_fail: false, mw__result: 'Pass', mw__stage: 'Draft' },
    ],
  },
]

const MODULES: Template[] = [
  {
    id: 'bfsi-field-collection',
    label: 'BFSI Field Collection',
    industry: 'Microfinance, NBFC, banking',
    pattern: 'Visit and collect',
    description: 'MITHRA’s microfinance field work as configuration: borrowers, joint liability groups and collection visits with promise-to-pay and dispute rules, and waiver requests approved by the branch and head office.',
    components: bfsiComponents,
    sample: bfsiSample,
  },
  {
    id: 'inspection-audit',
    label: 'Inspection & Audit',
    industry: 'Retail, food safety, telecom, facilities',
    pattern: 'Inspect and certify',
    description: 'Scored, location-verified inspections of any site. One critical failure fails the inspection; passes are reviewed before they close, and failures open a corrective action that a manager verifies.',
    components: inspectionComponents,
    sample: inspectionSample,
  },
  ...FIELD_FORCE_TEMPLATES,
]

/** Every module with its ready-made logic: choosing a module brings its automations too (Admin → Logic). */
export const TEMPLATES: Template[] = MODULES.map((t) => ({ ...t, components: [...t.components, ...(STARTER_AUTOMATIONS[t.id] ?? [])] }))
