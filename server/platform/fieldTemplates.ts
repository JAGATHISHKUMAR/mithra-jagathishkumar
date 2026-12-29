/**
 * The rest of the Bible's launch library (Ch.35 §35.3) plus last-mile delivery, so every cross-industry field
 * pattern of §2.6 has a template: visit-and-collect (BFSI), inspect-and-certify (Inspection & Audit),
 * sell-and-merchandise (FMCG), install-and-maintain (Field Service), detail-and-sample (Pharma),
 * patrol-and-respond (Security) and deliver-and-track (Last-mile delivery).
 *
 * Each is configuration only: objects, fields, rules, one workflow with approvals, forms, list views, an app and
 * labelled synthetic sample records around Bengaluru. No industry-specific code (Bible O3, D-002). They are
 * starter templates: the Bible requires a design-partner tenant to validate each before it is called GA.
 */
import { TEAM_OBJECT, type ComponentDef } from '../../shared/metadata.ts'
import { assignee, CUSTOMER_OBJECT, customerComponents, customerLink, dayOffset, fakePhone, field, hoursAgo, pv, teamComponents, teamSample, type Template } from './templateKit.ts'

// ---------------- FMCG Distribution / Sales force automation (sell and merchandise) ----------------

const OUTLET = 'mw__outlet'
const ORDER = 'mw__sales_order'

const fmcg: ComponentDef[] = [
  ...teamComponents,
  { type: 'object', api_name: OUTLET, label: 'Outlet', plural_label: 'Outlets', description: 'Retail outlets on a sales beat: kiranas, supermarkets, medical stores.', key_prefix: 'OUT', name_field: 'mw__name', icon: 'store', color: '#ea580c', behaviors: { location_aware: true, trackable_history: true } },
  field(OUTLET, 'mw__name', 'Outlet name', 'text', { required: true, hot: true }),
  field(OUTLET, 'mw__outlet_type', 'Outlet type', 'picklist', { required: true, picklist_values: pv(['Kirana'], ['Supermarket'], ['Medical store'], ['Pan shop'], ['Wholesaler']) }),
  field(OUTLET, 'mw__beat', 'Beat', 'text', { hot: true, help_text: 'The route this outlet is visited on, e.g. JYN-Tue.' }),
  field(OUTLET, 'mw__location', 'Location', 'geo_point', { required: true }),
  field(OUTLET, 'mw__owner', 'Owner', 'text', { pii_class: 'personal' }),
  field(OUTLET, 'mw__phone', 'Phone', 'phone', { pii_class: 'personal' }),
  field(OUTLET, 'mw__health', 'Outlet health', 'picklist', { hot: true, default: 'Green', picklist_values: pv(['Green', '#16a34a'], ['Amber', '#d97706'], ['Red', '#dc2626']), help_text: 'Red: no order in 30 days or overdue payment.' }),
  field(OUTLET, 'mw__credit_limit', 'Credit limit', 'currency', { managers_only: true, pii_class: 'financial', constraints: { min: 0 } }),

  { type: 'object', api_name: ORDER, label: 'Sales order', plural_label: 'Sales orders', description: 'An order taken at an outlet. Big orders and deep discounts need a sales manager’s approval.', key_prefix: 'SOR', name_field: 'mw__title', icon: 'shopping-cart', color: '#c2410c', behaviors: { location_aware: false, trackable_history: true },
    work: { noun: 'order', assignee_field: 'mw__assignee', due_field: 'mw__order_date', location_fields: ['mw__outlet.mw__location'], subject_fields: ['mw__outlet', 'mw__value'] } },
  field(ORDER, 'mw__title', 'Order', 'text', { required: true }),
  field(ORDER, 'mw__outlet', 'Outlet', 'lookup', { lookup_object: OUTLET, required: true }),
  field(ORDER, 'mw__order_date', 'Order date', 'date', { required: true, hot: true }),
  field(ORDER, 'mw__value', 'Order value', 'currency', { required: true, pii_class: 'financial', constraints: { min: 1 } }),
  field(ORDER, 'mw__discount_pct', 'Discount', 'percent', { default: 0 }),
  field(ORDER, 'mw__payment_terms', 'Payment terms', 'picklist', { required: true, default: 'Cash', picklist_values: pv(['Cash'], ['7 days credit'], ['15 days credit']) }),
  assignee(ORDER, 'Salesperson'),
  field(ORDER, 'mw__delivered_on', 'Delivered on', 'date'),
  field(ORDER, 'mw__notes', 'Notes', 'long_text'),
  field(ORDER, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Draft', picklist_values: pv(['Draft', '#64748b'], ['Pending approval', '#d97706'], ['Confirmed', '#2563eb'], ['Rejected', '#dc2626'], ['Dispatched', '#7c3aed'], ['Delivered', '#16a34a'], ['Cancelled', '#94a3b8']) }),
  { type: 'validation_rule', object: ORDER, api_name: 'mw__discount_cap', label: 'Discount at most 20%', error_when: 'mw__discount_pct > 20', message: 'Discounts above 20% are not allowed.', field: 'mw__discount_pct', active: true },
  { type: 'validation_rule', object: ORDER, api_name: 'mw__delivered_not_future', label: 'Delivered today or earlier', error_when: 'DAYS_BETWEEN(TODAY(), mw__delivered_on) > 0', message: 'An order cannot be delivered on a day that has not happened yet.', field: 'mw__delivered_on', active: true },
  { type: 'validation_rule', object: ORDER, api_name: 'mw__delivered_after_order', label: 'Delivered after it was ordered', error_when: 'DAYS_BETWEEN(mw__order_date, mw__delivered_on) < 0', message: 'The delivery date is before the order date.', field: 'mw__delivered_on', active: true },
  {
    type: 'workflow', object: ORDER, api_name: 'mw__order_approval', label: 'Order approval',
    description: 'Orders up to ₹50,000 with at most 5% discount are confirmed at once. Bigger orders or deeper discounts go to the sales manager, and above ₹2,00,000 also to head office.',
    state_field: 'mw__status', initial_state: 'Draft',
    states: [
      { value: 'Draft', label: 'Draft', category: 'open' },
      { value: 'Pending approval', label: 'Waiting for approval', category: 'in_progress' },
      { value: 'Confirmed', label: 'Confirmed', category: 'in_progress' },
      { value: 'Rejected', label: 'Rejected', category: 'closed' },
      { value: 'Dispatched', label: 'Dispatched', category: 'in_progress' },
      { value: 'Delivered', label: 'Delivered', category: 'closed' },
      { value: 'Cancelled', label: 'Cancelled', category: 'closed' },
    ],
    transitions: [
      { api_name: 'confirm', label: 'Confirm order', from: ['Draft'], to: 'Confirmed', guard: 'NOT(mw__discount_pct > 5) AND mw__value <= 50000', guard_message: 'This order needs approval: it is above ₹50,000 or its discount is above 5%.' },
      {
        api_name: 'submit', label: 'Submit for approval', from: ['Draft'], to: 'Confirmed',
        guard: 'mw__discount_pct > 5 OR mw__value > 50000', guard_message: 'Small orders with at most 5% discount are confirmed directly.',
        approval: {
          pending_state: 'Pending approval', reject_state: 'Rejected',
          steps: [
            { label: 'Sales manager', roles: ['branch_manager', 'org_admin'], sla_hours: 4 },
            { label: 'Head office', roles: ['org_admin'], when: 'mw__value > 200000', sla_hours: 24 },
          ],
        },
      },
      { api_name: 'dispatch', label: 'Mark dispatched', from: ['Confirmed'], to: 'Dispatched' },
      { api_name: 'deliver', label: 'Mark delivered', from: ['Dispatched'], to: 'Delivered', required_fields: ['mw__delivered_on'] },
      { api_name: 'cancel', label: 'Cancel order', from: ['Draft', 'Confirmed'], to: 'Cancelled', comment_required: true },
      { api_name: 'revise', label: 'Revise as draft', from: ['Rejected'], to: 'Draft' },
    ],
  },
  {
    type: 'form', object: ORDER, api_name: 'mw__default', label: 'Sales order form',
    sections: [
      { id: 'order', label: 'Order', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__outlet' }, { field: 'mw__order_date' }, { field: 'mw__assignee' }, { field: 'mw__status', readonly: true }] },
      { id: 'value', label: 'Value and terms', columns: 2, fields: [{ field: 'mw__value' }, { field: 'mw__discount_pct' }, { field: 'mw__payment_terms' }, { field: 'mw__delivered_on', visible_when: "mw__status = 'Dispatched' OR mw__status = 'Delivered'" }, { field: 'mw__notes' }] },
    ],
  },
  {
    type: 'form', object: OUTLET, api_name: 'mw__default', label: 'Outlet form',
    sections: [
      { id: 'outlet', label: 'Outlet', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__outlet_type' }, { field: 'mw__beat' }, { field: 'mw__health' }, { field: 'mw__owner' }, { field: 'mw__phone' }, { field: 'mw__credit_limit' }] },
      { id: 'where', label: 'Location', columns: 1, fields: [{ field: 'mw__location' }] },
    ],
  },
  { type: 'list_view', object: OUTLET, api_name: 'mw__all', label: 'All outlets', columns: ['mw__name', 'mw__outlet_type', 'mw__beat', 'mw__health'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: OUTLET, api_name: 'mw__red', label: 'Outlets needing attention', columns: ['mw__name', 'mw__beat', 'mw__health'], filter: "mw__health <> 'Green'", sort: { field: 'mw__health', dir: 'desc' }, default_view: 'map' },
  { type: 'list_view', object: ORDER, api_name: 'mw__all', label: 'All orders', columns: ['mw__title', 'mw__outlet', 'mw__assignee', 'mw__order_date', 'mw__value', 'mw__status'], sort: { field: 'mw__order_date', dir: 'desc' }, default_view: 'table' },
  { type: 'list_view', object: ORDER, api_name: 'mw__waiting', label: 'Waiting for approval', columns: ['mw__title', 'mw__outlet', 'mw__value', 'mw__discount_pct'], filter: "mw__status = 'Pending approval'", sort: { field: 'mw__value', dir: 'desc' }, default_view: 'table' },
  { type: 'app', api_name: 'mw__fmcg_distribution', label: 'FMCG Distribution', description: 'Outlets on beats and sales orders with discount and value approvals.', objects: [ORDER, OUTLET, TEAM_OBJECT], color: '#ea580c', icon: 'shopping-cart' },
]

const OUTLETS: [string, string, string, number, number, string][] = [
  ['Sri Ganesh Stores', 'Kirana', 'JYN-Tue', 12.9255, 77.5832, 'Green'],
  ['Annapurna Supermarket', 'Supermarket', 'JYN-Tue', 12.9298, 77.5861, 'Green'],
  ['Lakshmi Medicals', 'Medical store', 'BSK-Wed', 12.9381, 77.5734, 'Amber'],
  ['Basava Pan Centre', 'Pan shop', 'BSK-Wed', 12.9412, 77.5701, 'Red'],
  ['Om Sai Wholesale', 'Wholesaler', 'BTM-Thu', 12.9166, 77.6101, 'Green'],
  ['Fresh Basket', 'Supermarket', 'BTM-Thu', 12.9135, 77.6046, 'Amber'],
]
const fmcgSample: Template['sample'] = [
  teamSample,
  { object: OUTLET, records: OUTLETS.map(([name, type, beat, lat, lng, health], i) => ({ $id: `ol${i + 1}`, mw__name: name, mw__outlet_type: type, mw__beat: beat, mw__location: { lat, lng }, mw__health: health, mw__owner: ['Ramesh', 'Kavitha', 'Suresh', 'Basavaraj', 'Imran', 'Deepa'][i], mw__phone: fakePhone(100 + i), mw__credit_limit: [20000, 150000, 30000, 5000, 400000, 120000][i] })) },
  {
    object: ORDER,
    records: [
      { $id: 'so1', mw__title: 'Weekly refill – Sri Ganesh', mw__outlet: { $ref: 'ol1' }, mw__order_date: dayOffset(0), mw__value: 8400, mw__discount_pct: 2, mw__payment_terms: 'Cash', mw__assignee: { $ref: 'o1' }, mw__status: 'Draft' },
      { $id: 'so2', mw__title: 'Festive stock – Annapurna', mw__outlet: { $ref: 'ol2' }, mw__order_date: dayOffset(0), mw__value: 86000, mw__discount_pct: 4, mw__payment_terms: '15 days credit', mw__assignee: { $ref: 'o1' }, mw__status: 'Draft' },
      { $id: 'so3', mw__title: 'Bulk order – Om Sai', mw__outlet: { $ref: 'ol5' }, mw__order_date: dayOffset(-1), mw__value: 240000, mw__discount_pct: 8, mw__payment_terms: '15 days credit', mw__assignee: { $ref: 'o2' }, mw__status: 'Draft' },
      { $id: 'so4', mw__title: 'Top-up – Lakshmi Medicals', mw__outlet: { $ref: 'ol3' }, mw__order_date: dayOffset(-3), mw__value: 5200, mw__discount_pct: 0, mw__payment_terms: 'Cash', mw__assignee: { $ref: 'o2' }, mw__status: 'Dispatched' },
      { $id: 'so5', mw__title: 'Weekly – Fresh Basket', mw__outlet: { $ref: 'ol6' }, mw__order_date: dayOffset(-6), mw__value: 31000, mw__discount_pct: 3, mw__payment_terms: '7 days credit', mw__assignee: { $ref: 'o1' }, mw__delivered_on: dayOffset(-4), mw__status: 'Delivered' },
    ],
  },
]

// ---------------- Field Service & Maintenance (install and maintain) ----------------

const ASSET = 'mw__asset'
const WO = 'mw__work_order'

const service: ComponentDef[] = [
  ...teamComponents,
  ...customerComponents,
  { type: 'object', api_name: ASSET, label: 'Asset', plural_label: 'Assets', description: 'Installed equipment under warranty or an AMC: chillers, DG sets, lifts, ATMs.', key_prefix: 'AST', name_field: 'mw__name', icon: 'settings', color: '#0891b2', behaviors: { location_aware: true, trackable_history: true } },
  field(ASSET, 'mw__name', 'Asset', 'text', { required: true, hot: true }),
  field(ASSET, 'mw__asset_tag', 'Asset tag', 'text', { required: true, unique: true, help_text: 'The code on the QR label fixed to the equipment.', constraints: { max_length: 30 } }),
  field(ASSET, 'mw__category', 'Category', 'picklist', { required: true, picklist_values: pv(['Chiller'], ['DG set'], ['Lift'], ['ATM'], ['UPS']) }),
  field(ASSET, 'mw__customer', 'Site', 'text', { required: true, help_text: 'Where it is installed, e.g. Forum Mall, Koramangala.' }),
  customerLink(ASSET, 'Customer', { hot: true }),
  field(ASSET, 'mw__location', 'Location', 'geo_point', { required: true }),
  field(ASSET, 'mw__amc_until', 'AMC valid until', 'date', { help_text: 'Annual maintenance contract end date.' }),
  field(ASSET, 'mw__condition', 'Condition', 'picklist', { hot: true, default: 'Working', picklist_values: pv(['Working', '#16a34a'], ['Faulty', '#dc2626'], ['Under repair', '#d97706'], ['Decommissioned', '#64748b']) }),

  { type: 'object', api_name: WO, label: 'Work order', plural_label: 'Work orders', description: 'A breakdown call, preventive maintenance visit or installation at an asset.', key_prefix: 'WOR', name_field: 'mw__title', icon: 'wrench', color: '#0e7490', behaviors: { location_aware: true, trackable_history: true },
    work: { noun: 'job', assignee_field: 'mw__assignee', due_field: 'mw__reported_on', location_fields: ['mw__asset.mw__location'], subject_fields: ['mw__job_type', 'mw__priority', 'mw__asset'] } },
  field(WO, 'mw__title', 'Work order', 'text', { required: true }),
  field(WO, 'mw__asset', 'Asset', 'lookup', { lookup_object: ASSET, required: true }),
  field(WO, 'mw__job_type', 'Job type', 'picklist', { required: true, picklist_values: pv(['Breakdown', '#dc2626'], ['Preventive maintenance', '#2563eb'], ['Installation', '#7c3aed']) }),
  field(WO, 'mw__priority', 'Priority', 'picklist', { required: true, hot: true, default: 'P3', picklist_values: pv(['P1', '#dc2626'], ['P2', '#d97706'], ['P3', '#64748b']) }),
  field(WO, 'mw__reported_on', 'Reported on', 'date', { required: true, hot: true }),
  assignee(WO, 'Technician'),
  field(WO, 'mw__checkin', 'Technician check-in', 'geo_point'),
  field(WO, 'mw__resolution', 'Resolution', 'long_text'),
  field(WO, 'mw__parts_cost', 'Parts cost', 'currency', { constraints: { min: 0 }, default: 0 }),
  field(WO, 'mw__signed_by', 'Signed by', 'text', { help_text: 'Name of the person at the site who signs for the work.', pii_class: 'personal', constraints: { max_length: 80 } }),
  field(WO, 'mw__customer_signature', 'Customer signature', 'signature', { help_text: 'Hand the phone to the customer to sign for the finished work.' }),
  field(WO, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'New', picklist_values: pv(['New', '#64748b'], ['Assigned', '#2563eb'], ['In progress', '#7c3aed'], ['On hold', '#d97706'], ['Parts approval', '#d97706'], ['Resolved', '#0891b2'], ['Closed', '#16a34a'], ['Cancelled', '#94a3b8']) }),
  { type: 'validation_rule', object: WO, api_name: 'mw__p1_is_breakdown', label: 'P1 is for breakdowns', error_when: "mw__priority = 'P1' AND mw__job_type <> 'Breakdown'", message: 'Only a breakdown can be P1.', field: 'mw__priority', active: true },
  {
    type: 'workflow', object: WO, api_name: 'mw__service_flow', label: 'Service job',
    description: 'Assign, work, resolve and close with the customer’s signature and a code sent to their mobile. Parts above ₹10,000 need the service manager’s approval before the job counts as resolved.',
    state_field: 'mw__status', initial_state: 'New',
    states: [
      { value: 'New', label: 'New', category: 'open' },
      { value: 'Assigned', label: 'Assigned', category: 'open' },
      { value: 'In progress', label: 'In progress', category: 'in_progress' },
      { value: 'On hold', label: 'On hold', category: 'in_progress' },
      { value: 'Parts approval', label: 'Waiting for parts approval', category: 'in_progress' },
      { value: 'Resolved', label: 'Resolved', category: 'in_progress' },
      { value: 'Closed', label: 'Closed', category: 'closed' },
      { value: 'Cancelled', label: 'Cancelled', category: 'closed' },
    ],
    transitions: [
      { api_name: 'assign', label: 'Assign technician', from: ['New'], to: 'Assigned', required_fields: ['mw__assignee'], roles: ['branch_manager', 'org_admin'] },
      { api_name: 'start', label: 'Start work', from: ['Assigned'], to: 'In progress' },
      { api_name: 'hold', label: 'Put on hold', from: ['In progress'], to: 'On hold', comment_required: true },
      { api_name: 'resume', label: 'Resume', from: ['On hold'], to: 'In progress' },
      { api_name: 'resolve', label: 'Resolve', from: ['In progress'], to: 'Resolved', required_fields: ['mw__resolution'], guard: 'NOT(mw__parts_cost > 10000)', guard_message: 'Parts above ₹10,000 need approval: use "Submit parts for approval".' },
      {
        api_name: 'parts', label: 'Submit parts for approval', from: ['In progress'], to: 'Resolved', required_fields: ['mw__resolution'],
        guard: 'mw__parts_cost > 10000', guard_message: 'Only needed when parts cost more than ₹10,000.',
        approval: { pending_state: 'Parts approval', reject_state: 'In progress', steps: [{ label: 'Service manager', roles: ['branch_manager', 'org_admin'], sla_hours: 8 }] },
      },
      { api_name: 'close', label: 'Close job', from: ['Resolved'], to: 'Closed', required_fields: ['mw__signed_by', 'mw__customer_signature'], code_check: { phone: 'mw__asset.mw__account.mw__phone', waive_roles: ['branch_manager', 'org_admin'] } },
      { api_name: 'cancel', label: 'Cancel', from: ['New', 'Assigned'], to: 'Cancelled', comment_required: true },
    ],
  },
  {
    type: 'form', object: WO, api_name: 'mw__default', label: 'Work order form',
    sections: [
      { id: 'job', label: 'Job', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__asset' }, { field: 'mw__job_type' }, { field: 'mw__priority' }, { field: 'mw__reported_on' }, { field: 'mw__assignee' }, { field: 'mw__status', readonly: true }] },
      { id: 'work', label: 'Work done', columns: 2, fields: [{ field: 'mw__resolution' }, { field: 'mw__parts_cost' }, { field: 'mw__signed_by', readonly: true, visible_when: 'NOT(ISBLANK(mw__signed_by))' }, { field: 'mw__customer_signature', readonly: true, visible_when: 'NOT(ISBLANK(mw__customer_signature))' }] },
      { id: 'where', label: 'Check-in', columns: 1, fields: [{ field: 'mw__checkin' }] },
    ],
  },
  {
    type: 'form', object: ASSET, api_name: 'mw__default', label: 'Asset form',
    sections: [
      { id: 'asset', label: 'Asset', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__asset_tag' }, { field: 'mw__category' }, { field: 'mw__account' }, { field: 'mw__customer' }, { field: 'mw__amc_until' }, { field: 'mw__condition' }] },
      { id: 'where', label: 'Location', columns: 1, fields: [{ field: 'mw__location' }] },
    ],
  },
  { type: 'list_view', object: ASSET, api_name: 'mw__all', label: 'All assets', columns: ['mw__name', 'mw__asset_tag', 'mw__account', 'mw__customer', 'mw__condition', 'mw__amc_until'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: WO, api_name: 'mw__open', label: 'Open jobs', columns: ['mw__title', 'mw__asset', 'mw__priority', 'mw__assignee', 'mw__status'], filter: "mw__status <> 'Closed' AND mw__status <> 'Cancelled'", sort: { field: 'mw__priority', dir: 'asc' }, default_view: 'table' },
  { type: 'list_view', object: WO, api_name: 'mw__all', label: 'All work orders', columns: ['mw__title', 'mw__asset', 'mw__job_type', 'mw__reported_on', 'mw__status'], sort: { field: 'mw__reported_on', dir: 'desc' }, default_view: 'table' },
  { type: 'app', api_name: 'mw__field_service', label: 'Field Service', description: 'Assets under AMC and work orders from assignment to the customer’s signature, with parts approval.', objects: [WO, ASSET, CUSTOMER_OBJECT, TEAM_OBJECT], color: '#0891b2', icon: 'wrench' },
]

const serviceSample: Template['sample'] = [
  teamSample,
  {
    object: CUSTOMER_OBJECT,
    records: [
      { $id: 'cu1', mw__name: 'Forum Mall', mw__contact_person: 'Facilities desk', mw__phone: fakePhone(501), mw__email: 'facilities@forum-mall.example', mw__location: { lat: 12.9346, lng: 77.6114 }, mw__owner: { $ref: 'o3' }, mw__status: 'Active', mw__customer_since: dayOffset(-400) },
      { $id: 'cu2', mw__name: 'Jayadeva Hospital annexe', mw__contact_person: 'Maintenance office', mw__phone: fakePhone(502), mw__location: { lat: 12.9177, lng: 77.5995 }, mw__owner: { $ref: 'o3' }, mw__status: 'Active' },
      { $id: 'cu3', mw__name: 'Brigade Tower', mw__contact_person: 'Building manager', mw__phone: fakePhone(503), mw__location: { lat: 12.9302, lng: 77.5828 }, mw__owner: { $ref: 'o4' }, mw__status: 'Active' },
      { $id: 'cu4', mw__name: 'Jayanagar 9th Block bank branch', mw__phone: fakePhone(504), mw__location: { lat: 12.9234, lng: 77.5937 }, mw__status: 'Prospect' },
    ],
  },
  {
    object: ASSET,
    records: [
      { $id: 'as1', mw__name: 'Chiller 2 – Forum Mall', mw__asset_tag: 'CHL-0042', mw__category: 'Chiller', mw__customer: 'Forum Mall, Koramangala', mw__account: { $ref: 'cu1' }, mw__location: { lat: 12.9346, lng: 77.6114 }, mw__amc_until: dayOffset(200), mw__condition: 'Faulty' },
      { $id: 'as2', mw__name: 'DG set – Jayadeva block B', mw__asset_tag: 'DG-0117', mw__category: 'DG set', mw__customer: 'Jayadeva Hospital annexe', mw__account: { $ref: 'cu2' }, mw__location: { lat: 12.9177, lng: 77.5995 }, mw__amc_until: dayOffset(40), mw__condition: 'Working' },
      { $id: 'as3', mw__name: 'Lift A – Brigade Tower', mw__asset_tag: 'LFT-0305', mw__category: 'Lift', mw__customer: 'Brigade Tower, Jayanagar', mw__account: { $ref: 'cu3' }, mw__location: { lat: 12.9302, lng: 77.5828 }, mw__amc_until: dayOffset(-10), mw__condition: 'Under repair' },
      { $id: 'as4', mw__name: 'ATM – 9th Block branch', mw__asset_tag: 'ATM-0921', mw__category: 'ATM', mw__customer: 'Bank branch, Jayanagar 9th Block', mw__account: { $ref: 'cu4' }, mw__location: { lat: 12.9234, lng: 77.5937 }, mw__amc_until: dayOffset(300), mw__condition: 'Working' },
    ],
  },
  {
    object: WO,
    records: [
      { $id: 'wo1', mw__title: 'Chiller not cooling', mw__asset: { $ref: 'as1' }, mw__job_type: 'Breakdown', mw__priority: 'P1', mw__reported_on: dayOffset(0), mw__status: 'New' },
      { $id: 'wo2', mw__title: 'Quarterly PM – DG set', mw__asset: { $ref: 'as2' }, mw__job_type: 'Preventive maintenance', mw__priority: 'P3', mw__reported_on: dayOffset(-1), mw__assignee: { $ref: 'o3' }, mw__status: 'Assigned' },
      { $id: 'wo3', mw__title: 'Lift door sensor fault', mw__asset: { $ref: 'as3' }, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: dayOffset(-2), mw__assignee: { $ref: 'o4' }, mw__resolution: 'Door sensor replaced; controller board also failing.', mw__parts_cost: 18500, mw__status: 'In progress' },
      { $id: 'wo4', mw__title: 'Cash dispenser jam', mw__asset: { $ref: 'as4' }, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: dayOffset(-3), mw__assignee: { $ref: 'o3' }, mw__resolution: 'Cleared jam and realigned the feed rollers.', mw__parts_cost: 0, mw__signed_by: 'Branch manager', mw__status: 'Closed' },
    ],
  },
]

// ---------------- Pharma field force (detail and sample) ----------------

const HCP = 'mw__hcp'
const SMP = 'mw__sample_request'

const pharma: ComponentDef[] = [
  ...teamComponents,
  { type: 'object', api_name: HCP, label: 'Doctor or chemist', plural_label: 'Doctors and chemists', description: 'Healthcare professionals and chemists a medical representative calls on.', key_prefix: 'HCP', name_field: 'mw__name', icon: 'stethoscope', color: '#0d9488', behaviors: { location_aware: true, trackable_history: true } },
  field(HCP, 'mw__name', 'Name', 'text', { required: true, hot: true, pii_class: 'personal' }),
  field(HCP, 'mw__hcp_type', 'Type', 'picklist', { required: true, picklist_values: pv(['Doctor'], ['Chemist'], ['Hospital']) }),
  field(HCP, 'mw__speciality', 'Speciality', 'text'),
  field(HCP, 'mw__class', 'Class', 'picklist', { hot: true, default: 'B', picklist_values: pv(['A', '#0d9488'], ['B', '#2563eb'], ['C', '#64748b']), help_text: 'A: visit every week; B: every fortnight; C: every month.' }),
  field(HCP, 'mw__clinic', 'Clinic location', 'geo_point', { required: true }),
  field(HCP, 'mw__phone', 'Phone', 'phone', { pii_class: 'personal' }),
  field(HCP, 'mw__last_call', 'Last call', 'date'),
  { type: 'validation_rule', object: HCP, api_name: 'mw__call_not_future', label: 'Last call is in the past', error_when: 'DAYS_BETWEEN(TODAY(), mw__last_call) > 0', message: 'The last call cannot be on a day that has not happened yet.', field: 'mw__last_call', active: true },

  { type: 'object', api_name: SMP, label: 'Sample request', plural_label: 'Sample requests', description: 'Free physician samples requested for a doctor. Every request is approved and its receipt acknowledged, for compliance.', key_prefix: 'SMP', name_field: 'mw__title', icon: 'pill', color: '#0f766e', behaviors: { location_aware: false, trackable_history: true },
    work: { noun: 'sample request', assignee_field: 'mw__assignee', due_field: 'mw__needed_by', location_fields: ['mw__hcp.mw__clinic'], subject_fields: ['mw__hcp', 'mw__product'] } },
  assignee(SMP, 'Medical representative'),
  field(SMP, 'mw__needed_by', 'Needed by', 'date', { required: true, hot: true }),
  field(SMP, 'mw__title', 'Request', 'text', { required: true }),
  field(SMP, 'mw__hcp', 'Doctor', 'lookup', { lookup_object: HCP, required: true }),
  field(SMP, 'mw__product', 'Product', 'text', { required: true }),
  field(SMP, 'mw__quantity', 'Quantity (strips)', 'number', { required: true, constraints: { min: 1, max: 500 } }),
  field(SMP, 'mw__value', 'Value', 'currency', { required: true, constraints: { min: 0 } }),
  field(SMP, 'mw__justification', 'Why this doctor needs it', 'long_text'),
  field(SMP, 'mw__received_on', 'Received by the doctor on', 'date'),
  { type: 'validation_rule', object: SMP, api_name: 'mw__received_not_future', label: 'Received today or earlier', error_when: 'DAYS_BETWEEN(TODAY(), mw__received_on) > 0', message: 'The samples cannot be received on a day that has not happened yet.', field: 'mw__received_on', active: true },
  field(SMP, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Draft', picklist_values: pv(['Draft', '#64748b'], ['Pending approval', '#d97706'], ['Approved', '#2563eb'], ['Rejected', '#dc2626'], ['Dispatched', '#7c3aed'], ['Acknowledged', '#16a34a']) }),
  {
    type: 'workflow', object: SMP, api_name: 'mw__sample_compliance', label: 'Sample compliance',
    description: 'The area manager approves every sample request; compliance also approves samples worth more than ₹5,000. The doctor’s receipt closes it.',
    state_field: 'mw__status', initial_state: 'Draft',
    states: [
      { value: 'Draft', label: 'Draft', category: 'open' },
      { value: 'Pending approval', label: 'Waiting for approval', category: 'in_progress' },
      { value: 'Approved', label: 'Approved', category: 'in_progress' },
      { value: 'Rejected', label: 'Rejected', category: 'closed' },
      { value: 'Dispatched', label: 'Dispatched', category: 'in_progress' },
      { value: 'Acknowledged', label: 'Received by doctor', category: 'closed' },
    ],
    transitions: [
      {
        api_name: 'submit', label: 'Submit for approval', from: ['Draft'], to: 'Approved', required_fields: ['mw__justification'],
        approval: {
          pending_state: 'Pending approval', reject_state: 'Rejected',
          steps: [
            { label: 'Area manager', roles: ['branch_manager', 'org_admin'], sla_hours: 24 },
            { label: 'Compliance', roles: ['org_admin'], when: 'mw__value > 5000', sla_hours: 48 },
          ],
        },
      },
      { api_name: 'dispatch', label: 'Mark dispatched', from: ['Approved'], to: 'Dispatched' },
      { api_name: 'acknowledge', label: 'Record doctor’s receipt', from: ['Dispatched'], to: 'Acknowledged', required_fields: ['mw__received_on'] },
      { api_name: 'revise', label: 'Revise as draft', from: ['Rejected'], to: 'Draft' },
    ],
  },
  {
    type: 'form', object: SMP, api_name: 'mw__default', label: 'Sample request form',
    sections: [
      { id: 'what', label: 'Request', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__hcp' }, { field: 'mw__assignee' }, { field: 'mw__needed_by' }, { field: 'mw__product' }, { field: 'mw__quantity' }, { field: 'mw__value' }, { field: 'mw__status', readonly: true }] },
      { id: 'why', label: 'Compliance', columns: 1, fields: [{ field: 'mw__justification' }, { field: 'mw__received_on', visible_when: "mw__status = 'Dispatched' OR mw__status = 'Acknowledged'" }] },
    ],
  },
  {
    type: 'form', object: HCP, api_name: 'mw__default', label: 'Doctor or chemist form',
    sections: [
      { id: 'who', label: 'Profile', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__hcp_type' }, { field: 'mw__speciality' }, { field: 'mw__class' }, { field: 'mw__phone' }, { field: 'mw__last_call' }] },
      { id: 'where', label: 'Clinic', columns: 1, fields: [{ field: 'mw__clinic' }] },
    ],
  },
  { type: 'list_view', object: HCP, api_name: 'mw__all', label: 'All doctors and chemists', columns: ['mw__name', 'mw__hcp_type', 'mw__speciality', 'mw__class', 'mw__last_call'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: HCP, api_name: 'mw__class_a', label: 'Class A doctors', columns: ['mw__name', 'mw__speciality', 'mw__last_call'], filter: "mw__class = 'A'", sort: { field: 'mw__last_call', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: SMP, api_name: 'mw__all', label: 'All sample requests', columns: ['mw__title', 'mw__hcp', 'mw__assignee', 'mw__needed_by', 'mw__product', 'mw__value', 'mw__status'], sort: { field: 'mw__title', dir: 'asc' }, default_view: 'table' },
  { type: 'app', api_name: 'mw__pharma_field_force', label: 'Pharma Field Force', description: 'Doctors and chemists by class, and sample requests with manager and compliance approval.', objects: [SMP, HCP, TEAM_OBJECT], color: '#0d9488', icon: 'stethoscope' },
]

const pharmaSample: Template['sample'] = [
  teamSample,
  {
    object: HCP,
    records: [
      { $id: 'h1', mw__name: 'Dr. Meera Rao', mw__hcp_type: 'Doctor', mw__speciality: 'Cardiology', mw__class: 'A', mw__clinic: { lat: 12.9289, lng: 77.5843 }, mw__phone: fakePhone(201), mw__last_call: dayOffset(-6) },
      { $id: 'h2', mw__name: 'Dr. Anil Shetty', mw__hcp_type: 'Doctor', mw__speciality: 'General medicine', mw__class: 'B', mw__clinic: { lat: 12.9398, lng: 77.5738 }, mw__phone: fakePhone(202), mw__last_call: dayOffset(-12) },
      { $id: 'h3', mw__name: 'Dr. Farah Khan', mw__hcp_type: 'Doctor', mw__speciality: 'Diabetology', mw__class: 'A', mw__clinic: { lat: 12.9171, lng: 77.6083 }, mw__phone: fakePhone(203), mw__last_call: dayOffset(-2) },
      { $id: 'h4', mw__name: 'Wellness Pharmacy', mw__hcp_type: 'Chemist', mw__class: 'C', mw__clinic: { lat: 12.9251, lng: 77.5917 }, mw__phone: fakePhone(204) },
    ],
  },
  {
    object: SMP,
    records: [
      { $id: 'sm1', mw__assignee: { $ref: 'o1' }, mw__needed_by: dayOffset(2), mw__title: 'Cardio starter packs – Dr. Rao', mw__hcp: { $ref: 'h1' }, mw__product: 'Atorvastatin 10 mg', mw__quantity: 20, mw__value: 1800, mw__justification: 'New patients started this month.', mw__status: 'Draft' },
      { $id: 'sm2', mw__assignee: { $ref: 'o3' }, mw__needed_by: dayOffset(0), mw__title: 'Diabetes camp samples – Dr. Khan', mw__hcp: { $ref: 'h3' }, mw__product: 'Metformin SR 500 mg', mw__quantity: 120, mw__value: 7200, mw__justification: 'Free screening camp on Saturday, about 80 patients expected.', mw__status: 'Draft' },
      { $id: 'sm3', mw__assignee: { $ref: 'o2' }, mw__needed_by: dayOffset(-1), mw__title: 'Monthly samples – Dr. Shetty', mw__hcp: { $ref: 'h2' }, mw__product: 'Pantoprazole 40 mg', mw__quantity: 10, mw__value: 600, mw__justification: 'Routine monthly samples.', mw__status: 'Dispatched' },
    ],
  },
]

// ---------------- Security & Facility Services (patrol and respond) ----------------

const POST = 'mw__guard_post'
const INC = 'mw__incident'

const security: ComponentDef[] = [
  ...teamComponents,
  ...customerComponents,
  { type: 'object', api_name: POST, label: 'Guard post', plural_label: 'Guard posts', description: 'Client sites with posts that guards man and patrol.', key_prefix: 'PST', name_field: 'mw__name', icon: 'shield', color: '#4338ca', behaviors: { location_aware: true, trackable_history: true } },
  field(POST, 'mw__name', 'Post', 'text', { required: true, hot: true }),
  customerLink(POST, 'Client', { hot: true }),
  field(POST, 'mw__client', 'Premises', 'text', { required: true, help_text: 'The premises as the contract names them, e.g. Tech Park, BTM Layout.' }),
  field(POST, 'mw__location', 'Location', 'geo_point', { required: true }),
  field(POST, 'mw__shift', 'Shift cover', 'picklist', { required: true, picklist_values: pv(['Day'], ['Night'], ['24x7']) }),
  field(POST, 'mw__guards_required', 'Guards per shift', 'number', { constraints: { min: 1, max: 50 }, default: 1 }),
  field(POST, 'mw__supervisor', 'Site supervisor', 'text'),

  { type: 'object', api_name: INC, label: 'Incident', plural_label: 'Incidents', description: 'Something a guard reports at a post: trespass, theft, an alarm, a medical emergency.', key_prefix: 'INC', name_field: 'mw__title', icon: 'siren', color: '#b91c1c', behaviors: { location_aware: true, trackable_history: true },
    work: { noun: 'incident', assignee_field: 'mw__assignee', due_field: 'mw__occurred_at', location_fields: ['mw__spot', 'mw__post.mw__location'], subject_fields: ['mw__severity', 'mw__post'] } },
  assignee(INC, 'Responder'),
  field(INC, 'mw__title', 'Incident', 'text', { required: true }),
  field(INC, 'mw__post', 'Post', 'lookup', { lookup_object: POST, required: true }),
  field(INC, 'mw__incident_type', 'Type', 'picklist', { required: true, picklist_values: pv(['Trespass'], ['Theft'], ['Fire alarm'], ['Medical'], ['Equipment fault'], ['Other']) }),
  field(INC, 'mw__severity', 'Severity', 'picklist', { required: true, hot: true, picklist_values: pv(['Low', '#64748b'], ['Medium', '#d97706'], ['High', '#dc2626'], ['Critical', '#7f1d1d']) }),
  field(INC, 'mw__occurred_at', 'Occurred at', 'datetime', { required: true }),
  { type: 'validation_rule', object: INC, api_name: 'mw__occurred_not_future', label: 'Incidents have happened', error_when: 'DAYS_BETWEEN(TODAY(), mw__occurred_at) > 0', message: 'An incident cannot be on a day that has not happened yet.', field: 'mw__occurred_at', active: true },
  field(INC, 'mw__description', 'What happened', 'long_text', { required: true }),
  field(INC, 'mw__spot', 'Where exactly', 'geo_point'),
  field(INC, 'mw__action_taken', 'Action taken', 'long_text'),
  field(INC, 'mw__client_informed', 'Client informed', 'checkbox'),
  field(INC, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Reported', picklist_values: pv(['Reported', '#dc2626'], ['Acknowledged', '#d97706'], ['Under investigation', '#7c3aed'], ['Resolved', '#2563eb'], ['Closure review', '#d97706'], ['Closed', '#16a34a']) }),
  {
    type: 'workflow', object: INC, api_name: 'mw__incident_response', label: 'Incident response',
    description: 'A supervisor acknowledges every incident. High and critical incidents close only after the client is told and operations sign off; critical ones also need the operations head.',
    state_field: 'mw__status', initial_state: 'Reported',
    states: [
      { value: 'Reported', label: 'Reported', category: 'open' },
      { value: 'Acknowledged', label: 'Acknowledged', category: 'in_progress' },
      { value: 'Under investigation', label: 'Under investigation', category: 'in_progress' },
      { value: 'Resolved', label: 'Resolved', category: 'in_progress' },
      { value: 'Closure review', label: 'Waiting for closure sign-off', category: 'in_progress' },
      { value: 'Closed', label: 'Closed', category: 'closed' },
    ],
    transitions: [
      { api_name: 'acknowledge', label: 'Acknowledge', from: ['Reported'], to: 'Acknowledged', roles: ['branch_manager', 'org_admin'] },
      { api_name: 'investigate', label: 'Start investigation', from: ['Acknowledged'], to: 'Under investigation' },
      { api_name: 'resolve', label: 'Mark resolved', from: ['Acknowledged', 'Under investigation'], to: 'Resolved', required_fields: ['mw__action_taken'] },
      { api_name: 'close', label: 'Close', from: ['Resolved'], to: 'Closed', guard: "mw__severity = 'Low' OR mw__severity = 'Medium'", guard_message: 'High and critical incidents need a closure sign-off.' },
      {
        api_name: 'signoff', label: 'Submit for closure sign-off', from: ['Resolved'], to: 'Closed',
        guard: "(mw__severity = 'High' OR mw__severity = 'Critical') AND mw__client_informed", guard_message: 'For high or critical incidents only, once the client is informed (tick “Client informed”).',
        approval: {
          pending_state: 'Closure review', reject_state: 'Under investigation',
          steps: [
            { label: 'Operations manager', roles: ['branch_manager', 'org_admin'], sla_hours: 12 },
            { label: 'Operations head', roles: ['org_admin'], when: "mw__severity = 'Critical'", sla_hours: 24 },
          ],
        },
      },
    ],
  },
  {
    type: 'form', object: INC, api_name: 'mw__default', label: 'Incident form',
    sections: [
      { id: 'what', label: 'Incident', columns: 2, fields: [{ field: 'mw__title' }, { field: 'mw__post' }, { field: 'mw__incident_type' }, { field: 'mw__severity' }, { field: 'mw__occurred_at' }, { field: 'mw__assignee' }, { field: 'mw__status', readonly: true }, { field: 'mw__description' }] },
      { id: 'response', label: 'Response', columns: 2, fields: [{ field: 'mw__action_taken' }, { field: 'mw__client_informed' }] },
      { id: 'where', label: 'Where exactly', columns: 1, fields: [{ field: 'mw__spot' }] },
    ],
  },
  {
    type: 'form', object: POST, api_name: 'mw__default', label: 'Guard post form',
    sections: [
      { id: 'post', label: 'Post', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__account' }, { field: 'mw__client' }, { field: 'mw__shift' }, { field: 'mw__guards_required' }, { field: 'mw__supervisor' }] },
      { id: 'where', label: 'Location', columns: 1, fields: [{ field: 'mw__location' }] },
    ],
  },
  { type: 'list_view', object: POST, api_name: 'mw__all', label: 'All posts', columns: ['mw__name', 'mw__account', 'mw__client', 'mw__shift', 'mw__guards_required'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: INC, api_name: 'mw__open', label: 'Open incidents', columns: ['mw__title', 'mw__post', 'mw__assignee', 'mw__severity', 'mw__status'], filter: "mw__status <> 'Closed'", sort: { field: 'mw__severity', dir: 'desc' }, default_view: 'map' },
  { type: 'list_view', object: INC, api_name: 'mw__all', label: 'All incidents', columns: ['mw__title', 'mw__post', 'mw__incident_type', 'mw__severity', 'mw__status'], sort: { field: 'mw__title', dir: 'asc' }, default_view: 'table' },
  { type: 'app', api_name: 'mw__security_services', label: 'Security Services', description: 'Guard posts and incidents with supervisor acknowledgement and closure sign-off.', objects: [INC, POST, CUSTOMER_OBJECT, TEAM_OBJECT], color: '#4338ca', icon: 'shield' },
]

const securitySample: Template['sample'] = [
  teamSample,
  {
    object: CUSTOMER_OBJECT,
    records: [
      { $id: 'cl1', mw__name: 'Tech Park Phase 2', mw__contact_person: 'Admin manager', mw__phone: fakePhone(521), mw__email: 'admin@techpark.example', mw__location: { lat: 12.9121, lng: 77.6087 }, mw__owner: { $ref: 'o4' }, mw__status: 'Active' },
      { $id: 'cl2', mw__name: 'City Mall', mw__contact_person: 'Mall operations', mw__phone: fakePhone(522), mw__location: { lat: 12.9268, lng: 77.5821 }, mw__owner: { $ref: 'o4' }, mw__status: 'Active' },
      { $id: 'cl3', mw__name: 'Bommanahalli Logistics', mw__contact_person: 'Yard supervisor', mw__phone: fakePhone(523), mw__location: { lat: 12.9031, lng: 77.6243 }, mw__status: 'Active' },
    ],
  },
  {
    object: POST,
    records: [
      { $id: 'p1', mw__name: 'Main gate – Tech Park Phase 2', mw__client: 'Tech Park, BTM Layout', mw__account: { $ref: 'cl1' }, mw__location: { lat: 12.9121, lng: 77.6087 }, mw__shift: '24x7', mw__guards_required: 3, mw__supervisor: 'Venkatesh' },
      { $id: 'p2', mw__name: 'Basement parking – City Mall', mw__client: 'City Mall, Jayanagar', mw__account: { $ref: 'cl2' }, mw__location: { lat: 12.9268, lng: 77.5821 }, mw__shift: 'Night', mw__guards_required: 2, mw__supervisor: 'Ali' },
      { $id: 'p3', mw__name: 'Warehouse yard – Bommanahalli', mw__client: 'Logistics hub, Bommanahalli', mw__account: { $ref: 'cl3' }, mw__location: { lat: 12.9031, lng: 77.6243 }, mw__shift: '24x7', mw__guards_required: 2, mw__supervisor: 'Venkatesh' },
    ],
  },
  {
    object: INC,
    records: [
      { $id: 'n1', mw__assignee: { $ref: 'o2' }, mw__title: 'Tailgating at turnstile', mw__post: { $ref: 'p1' }, mw__incident_type: 'Trespass', mw__severity: 'Medium', mw__occurred_at: hoursAgo(3), mw__description: 'Visitor followed an employee through the turnstile without a badge.', mw__status: 'Reported' },
      { $id: 'n2', mw__assignee: { $ref: 'o4' }, mw__title: 'Fire alarm in basement B2', mw__post: { $ref: 'p2' }, mw__incident_type: 'Fire alarm', mw__severity: 'High', mw__occurred_at: hoursAgo(20), mw__description: 'Smoke detector triggered near the DG room.', mw__action_taken: 'Area evacuated; fire brigade found a faulty detector, no fire.', mw__client_informed: true, mw__status: 'Resolved' },
      { $id: 'n3', mw__assignee: { $ref: 'o5' }, mw__title: 'Copper cable theft attempt', mw__post: { $ref: 'p3' }, mw__incident_type: 'Theft', mw__severity: 'Critical', mw__occurred_at: hoursAgo(30), mw__description: 'Two people cut the fence and tried to remove cable drums.', mw__status: 'Under investigation' },
    ],
  },
]

// ---------------- Last-mile delivery (deliver and track) ----------------

const HUB = 'mw__hub'
const DLV = 'mw__delivery'

const delivery: ComponentDef[] = [
  ...teamComponents,
  ...customerComponents,
  { type: 'object', api_name: HUB, label: 'Hub', plural_label: 'Hubs', description: 'Delivery hubs that riders start from and return parcels to.', key_prefix: 'HUB', name_field: 'mw__name', icon: 'warehouse', color: '#9333ea', behaviors: { location_aware: true, trackable_history: true } },
  field(HUB, 'mw__name', 'Hub', 'text', { required: true, unique: true, hot: true }),
  field(HUB, 'mw__location', 'Location', 'geo_point', { required: true }),
  field(HUB, 'mw__manager', 'Hub manager', 'text'),

  { type: 'object', api_name: DLV, label: 'Delivery', plural_label: 'Deliveries', description: 'A parcel to deliver to a customer, with cash on delivery, attempts and proof of delivery.', key_prefix: 'DLV', name_field: 'mw__awb', icon: 'truck', color: '#7e22ce', behaviors: { location_aware: true, trackable_history: true },
    work: { noun: 'delivery', assignee_field: 'mw__assignee', due_field: 'mw__delivery_date', location_fields: ['mw__drop'], subject_fields: ['mw__customer', 'mw__slot', 'mw__cod'] } },
  field(DLV, 'mw__awb', 'AWB number', 'text', { required: true, unique: true, hot: true, constraints: { max_length: 20 } }),
  field(DLV, 'mw__hub', 'Hub', 'lookup', { lookup_object: HUB, required: true }),
  field(DLV, 'mw__customer', 'Receiver', 'text', { required: true, pii_class: 'personal', help_text: 'Who the parcel is for.' }),
  customerLink(DLV, 'Customer account', { help_text: 'For a business or repeat customer.' }),
  field(DLV, 'mw__phone', 'Customer phone', 'phone', { required: true, pii_class: 'personal' }),
  field(DLV, 'mw__address', 'Address', 'long_text', { required: true, pii_class: 'personal' }),
  field(DLV, 'mw__drop', 'Drop location', 'geo_point', { required: true }),
  field(DLV, 'mw__slot', 'Slot', 'picklist', { picklist_values: pv(['Morning'], ['Afternoon'], ['Evening']) }),
  field(DLV, 'mw__cod', 'Cash on delivery', 'currency', { managers_only: true, constraints: { min: 0 }, default: 0 }),
  assignee(DLV, 'Rider'),
  field(DLV, 'mw__delivery_date', 'Delivery date', 'date', { required: true, hot: true }),
  field(DLV, 'mw__received_by', 'Received by', 'text', { help_text: 'Name of the person who took the parcel.' }),
  field(DLV, 'mw__failure_reason', 'Why it failed', 'picklist', { picklist_values: pv(['Customer not available'], ['Address not found'], ['Refused'], ['Cash not ready'], ['Other']) }),
  field(DLV, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Created', picklist_values: pv(['Created', '#64748b'], ['Out for delivery', '#2563eb'], ['Delivered', '#16a34a'], ['Failed attempt', '#dc2626'], ['Return requested', '#d97706'], ['Returned to hub', '#7c3aed']) }),
  {
    type: 'workflow', object: DLV, api_name: 'mw__delivery_flow', label: 'Delivery',
    description: 'Out for delivery, then delivered with the receiver’s name, or a failed attempt with a reason. Returning a parcel to the hub needs the hub manager’s approval.',
    state_field: 'mw__status', initial_state: 'Created',
    states: [
      { value: 'Created', label: 'At hub', category: 'open' },
      { value: 'Out for delivery', label: 'Out for delivery', category: 'in_progress' },
      { value: 'Failed attempt', label: 'Failed attempt', category: 'in_progress' },
      { value: 'Return requested', label: 'Waiting for return approval', category: 'in_progress' },
      { value: 'Delivered', label: 'Delivered', category: 'closed' },
      { value: 'Returned to hub', label: 'Returned to hub', category: 'closed' },
    ],
    transitions: [
      { api_name: 'dispatch', label: 'Send out for delivery', from: ['Created', 'Failed attempt'], to: 'Out for delivery', required_fields: ['mw__assignee'] },
      { api_name: 'deliver', label: 'Mark delivered', from: ['Out for delivery'], to: 'Delivered', required_fields: ['mw__received_by'] },
      { api_name: 'fail', label: 'Record failed attempt', from: ['Out for delivery'], to: 'Failed attempt', required_fields: ['mw__failure_reason'] },
      {
        api_name: 'return', label: 'Request return to hub', from: ['Failed attempt'], to: 'Returned to hub', comment_required: true,
        approval: { pending_state: 'Return requested', reject_state: 'Failed attempt', steps: [{ label: 'Hub manager', roles: ['branch_manager', 'org_admin'], sla_hours: 6 }] },
      },
    ],
  },
  {
    type: 'form', object: DLV, api_name: 'mw__default', label: 'Delivery form',
    sections: [
      { id: 'parcel', label: 'Parcel', columns: 2, fields: [{ field: 'mw__awb' }, { field: 'mw__hub' }, { field: 'mw__delivery_date' }, { field: 'mw__slot' }, { field: 'mw__cod' }, { field: 'mw__assignee' }, { field: 'mw__status', readonly: true }] },
      { id: 'customer', label: 'Customer', columns: 2, fields: [{ field: 'mw__customer' }, { field: 'mw__phone' }, { field: 'mw__address' }, { field: 'mw__account' }] },
      { id: 'outcome', label: 'Outcome', columns: 2, fields: [{ field: 'mw__received_by' }, { field: 'mw__failure_reason' }] },
      { id: 'where', label: 'Drop location', columns: 1, fields: [{ field: 'mw__drop' }] },
    ],
  },
  {
    type: 'form', object: HUB, api_name: 'mw__default', label: 'Hub form',
    sections: [{ id: 'hub', label: 'Hub', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__manager' }, { field: 'mw__location' }] }],
  },
  { type: 'list_view', object: HUB, api_name: 'mw__all', label: 'All hubs', columns: ['mw__name', 'mw__manager'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: DLV, api_name: 'mw__today', label: 'Open deliveries', columns: ['mw__awb', 'mw__customer', 'mw__slot', 'mw__assignee', 'mw__status'], filter: "mw__status <> 'Delivered' AND mw__status <> 'Returned to hub'", sort: { field: 'mw__slot', dir: 'asc' }, default_view: 'map' },
  { type: 'list_view', object: DLV, api_name: 'mw__all', label: 'All deliveries', columns: ['mw__awb', 'mw__customer', 'mw__cod', 'mw__status'], sort: { field: 'mw__awb', dir: 'asc' }, default_view: 'table' },
  { type: 'app', api_name: 'mw__last_mile', label: 'Last-mile Delivery', description: 'Hubs and deliveries with attempts, proof of delivery and approved returns.', objects: [DLV, HUB, CUSTOMER_OBJECT, TEAM_OBJECT], color: '#9333ea', icon: 'truck' },
]

const DROPS: [string, string, number, number, string, number, string, string, Record<string, unknown>?][] = [
  ['BLR10001', 'Kiran M.', 12.9262, 77.5794, 'Morning', 0, 'Created', '14, 11th Main, Jayanagar 4th Block', { mw__assignee: { $ref: 'o5' }, mw__account: { $ref: 'dc2' } }],
  ['BLR10002', 'Shalini P.', 12.9311, 77.5869, 'Morning', 1299, 'Out for delivery', '3rd Cross, Jayanagar 3rd Block', { mw__assignee: { $ref: 'o5' } }],
  ['BLR10003', 'Harsha V.', 12.9188, 77.5913, 'Afternoon', 0, 'Delivered', '22, 36th Cross, Jayanagar 9th Block', { mw__assignee: { $ref: 'o5' }, mw__received_by: 'Harsha V.' }],
  ['BLR10004', 'Nazia S.', 12.9147, 77.6061, 'Evening', 2450, 'Failed attempt', '7, 16th Main, BTM 2nd Stage', { mw__assignee: { $ref: 'o1' }, mw__failure_reason: 'Customer not available' }],
  ['BLR10005', 'Gopal K.', 12.9404, 77.5721, 'Evening', 0, 'Created', 'Gandhi Bazaar Main Road, Basavanagudi', { mw__assignee: { $ref: 'o1' } }],
]
const deliverySample: Template['sample'] = [
  teamSample,
  {
    object: CUSTOMER_OBJECT,
    records: [
      { $id: 'dc1', mw__name: 'Namma Organics (seller)', mw__contact_person: 'Dispatch desk', mw__phone: fakePhone(511), mw__email: 'dispatch@namma-organics.example', mw__owner: { $ref: 'o5' }, mw__status: 'Active' },
      { $id: 'dc2', mw__name: 'Kiran M.', mw__phone: fakePhone(300), mw__address: '14, 11th Main, Jayanagar 4th Block, Bengaluru', mw__location: { lat: 12.9262, lng: 77.5794 }, mw__status: 'Active' },
    ],
  },
  {
    object: HUB,
    records: [
      { $id: 'hb1', mw__name: 'Jayanagar hub', mw__location: { lat: 12.9279, lng: 77.5862 }, mw__manager: 'Rekha' },
      { $id: 'hb2', mw__name: 'BTM hub', mw__location: { lat: 12.9162, lng: 77.6125 }, mw__manager: 'Joseph' },
    ],
  },
  {
    object: DLV,
    records: DROPS.map(([awb, customer, lat, lng, slot, cod, status, address, extra], i) => ({
      $id: `d${i + 1}`, mw__awb: awb, mw__hub: { $ref: lng > 77.6 ? 'hb2' : 'hb1' }, mw__customer: customer, mw__phone: fakePhone(300 + i), mw__address: `${address}, Bengaluru`,
      mw__drop: { lat, lng }, mw__delivery_date: dayOffset(status === 'Delivered' ? -1 : 0), mw__slot: slot, mw__cod: cod, mw__status: status, ...(extra ?? {}),
    })),
  },
]

export const FIELD_FORCE_TEMPLATES: Template[] = [
  {
    id: 'fmcg-distribution', label: 'FMCG Distribution', industry: 'FMCG, consumer goods, distributors', pattern: 'Sell and merchandise',
    description: 'Outlets on sales beats with a health colour, and sales orders: small ones confirm at once, big orders or deep discounts go to the sales manager and head office.',
    components: fmcg, sample: fmcgSample,
  },
  {
    id: 'field-service', label: 'Field Service & Maintenance', industry: 'HVAC, elevators, power, ATMs, equipment makers', pattern: 'Install and maintain',
    description: 'Assets under AMC and work orders that are assigned, worked, resolved and closed with the customer’s signature and a code sent to their mobile. Expensive parts need the service manager’s approval.',
    components: service, sample: serviceSample,
  },
  {
    id: 'pharma-field-force', label: 'Pharma Field Force', industry: 'Pharmaceuticals, medical devices', pattern: 'Detail and sample',
    description: 'Doctors and chemists by visit class, and physician sample requests approved by the area manager (and compliance for high value), closed by the doctor’s receipt.',
    components: pharma, sample: pharmaSample,
  },
  {
    id: 'security-services', label: 'Security & Facility Services', industry: 'Manned guarding, facility management', pattern: 'Patrol and respond',
    description: 'Guard posts and incidents: supervisors acknowledge every report, and high or critical incidents close only after the client is told and operations sign off.',
    components: security, sample: securitySample,
  },
  {
    id: 'last-mile-delivery', label: 'Last-mile Delivery', industry: 'E-commerce, courier, logistics', pattern: 'Deliver and track',
    description: 'Hubs and deliveries with cash on delivery, failed attempts with reasons, proof of delivery, and returns to the hub approved by its manager.',
    components: delivery, sample: deliverySample,
  },
]
