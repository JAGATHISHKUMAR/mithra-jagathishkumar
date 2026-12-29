/** Building blocks shared by the industry templates (Product Bible Ch.35). */
import { TEAM_OBJECT, type ComponentDef, type FieldDef, type PicklistValue } from '../../shared/metadata.ts'
import { OFFICER_ROWS } from '../../shared/demoData.ts'
import type { RecordData } from '../../shared/records.ts'

export type SampleRecord = RecordData & { $id: string }
export type Template = {
  id: string
  label: string
  industry: string
  /** The cross-industry field pattern the template is designed against (Bible §2.6). */
  pattern: string
  description: string
  components: ComponentDef[]
  /** Synthetic records per object, in insert order. Lookup values may be { $ref: "<$id>" }. */
  sample: { object: string; records: SampleRecord[] }[]
}

export const pv = (...values: [string, string?][]): PicklistValue[] => values.map(([value, color]) => ({ value, label: value, ...(color ? { color } : {}) }))

export function field(object: string, api_name: string, label: string, datatype: FieldDef['datatype'], extra: Partial<FieldDef> = {}): FieldDef {
  return { type: 'field', object, api_name, label, datatype, required: false, unique: false, constraints: {}, pii_class: 'none', hot: false, ...extra }
}

/** A date relative to today in India (YYYY-MM-DD). */
export const dayOffset = (d: number) => new Date(Date.now() + 5.5 * 3_600_000 + d * 86_400_000).toISOString().slice(0, 10)

/** A date and time relative to now (ISO, UTC). */
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()

/** Phone numbers in the 5550 series, which is not a valid Indian mobile series: they cannot reach anyone. */
export const fakePhone = (n: number) => `+9155503${String(n).padStart(5, '0')}`

// ---------------- The field team (shared by every module) ----------------

/**
 * Every module assigns its field work to members of one field team (TEAM_OBJECT). Each template ships the same
 * definition, so installing a second module changes nothing here, and a person is one record whatever the
 * modules: the collector who also does verifications has one Today, not one per module.
 */
export const teamComponents: ComponentDef[] = [
  {
    type: 'object', api_name: TEAM_OBJECT, label: 'Team member', plural_label: 'Field team',
    description: 'The people who do the field work. Users who sign in as field officers are linked to one of these records.',
    key_prefix: 'OFF', name_field: 'mw__name', icon: 'user-round-check', color: '#0369a1', behaviors: { location_aware: true, trackable_history: true },
  },
  field(TEAM_OBJECT, 'mw__name', 'Name', 'text', { required: true, pii_class: 'personal', hot: true }),
  field(TEAM_OBJECT, 'mw__code', 'Team code', 'text', { required: true, unique: true, hot: true, help_text: 'Short code used across the field app, e.g. FO-01.', constraints: { max_length: 12 } }),
  field(TEAM_OBJECT, 'mw__phone', 'Mobile', 'phone', { pii_class: 'personal' }),
  field(TEAM_OBJECT, 'mw__zone', 'Zone', 'text'),
  field(TEAM_OBJECT, 'mw__last_position', 'Last reported position', 'geo_point', { help_text: 'Where the person last reported from. In the demo data this is simulated, not live GPS.' }),
  {
    type: 'form', object: TEAM_OBJECT, api_name: 'mw__default', label: 'Team member form',
    sections: [
      { id: 'who', label: 'Team member', columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__code' }, { field: 'mw__phone' }, { field: 'mw__zone' }] },
      { id: 'where', label: 'Last reported position', columns: 1, fields: [{ field: 'mw__last_position' }] },
    ],
  },
  { type: 'list_view', object: TEAM_OBJECT, api_name: 'mw__all', label: 'Field team', columns: ['mw__name', 'mw__code', 'mw__zone', 'mw__phone'], sort: { field: 'mw__code', dir: 'asc' }, default_view: 'table' },
]

/** The synthetic field team every module's sample records are assigned to ($id o1…o5). Matched by code, so it is added once. */
export const teamSample: Template['sample'][number] = {
  object: TEAM_OBJECT,
  records: OFFICER_ROWS.map(([code, name, phone, zone, lat, lng], i) => ({ $id: `o${i + 1}`, mw__name: name, mw__code: code, mw__phone: phone, mw__zone: zone, mw__last_position: { lat, lng } })),
}

/** An "Assigned to" lookup to the field team. */
export const assignee = (object: string, label = 'Assigned to', extra: Partial<FieldDef> = {}) => field(object, 'mw__assignee', label, 'lookup', { lookup_object: TEAM_OBJECT, hot: true, ...extra })

// ---------------- Customers (modules whose work is done for customers) ----------------

/** The customer record type shared by the modules that serve customers: assets, posts, sites and deliveries link to it. */
export const CUSTOMER_OBJECT = 'mw__customer'
/** Record types several modules ship: they say nothing about which industry an organisation is in. */
export const SHARED_OBJECTS: readonly string[] = [TEAM_OBJECT, CUSTOMER_OBJECT]

/**
 * Customers with their contacts, an account manager from the field team (so "their own" access works), and a
 * short onboarding: a prospect becomes active once the contact person and mobile are on record. Every module ships
 * the very same definition (like the field team); an organisation that says "client" renames it in Names & terms.
 */
function customerDefs(): ComponentDef[] {
  const C = CUSTOMER_OBJECT
  const label = 'Customer'
  const plural = 'Customers'
  const description = 'The businesses and people your field work is for, with their contacts and account manager.'
  const color = '#0f766e'
  return [
    { type: 'object', api_name: C, label, plural_label: plural, description, key_prefix: 'CUS', name_field: 'mw__name', icon: 'building-2', color, behaviors: { location_aware: true, trackable_history: true } },
    field(C, 'mw__name', `${label} name`, 'text', { required: true, unique: true, hot: true }),
    field(C, 'mw__contact_person', 'Contact person', 'text', { pii_class: 'personal' }),
    field(C, 'mw__phone', 'Mobile', 'phone', { pii_class: 'personal', hot: true }),
    field(C, 'mw__email', 'E-mail', 'email', { pii_class: 'personal' }),
    field(C, 'mw__address', 'Address', 'long_text'),
    field(C, 'mw__location', 'Location', 'geo_point', { help_text: 'Pin it on the map so visits and meetings can find it.' }),
    field(C, 'mw__gstin', 'GSTIN', 'text', { constraints: { max_length: 15 } }),
    field(C, 'mw__external_id', 'ID in your CRM', 'text', { unique: true, help_text: 'The record’s ID in your CRM or ERP, so updates from it find this customer.', constraints: { max_length: 80 } }),
    field(C, 'mw__owner', 'Account manager', 'lookup', { lookup_object: TEAM_OBJECT, hot: true }),
    field(C, 'mw__customer_since', `${label} since`, 'date'),
    field(C, 'mw__status', 'Status', 'picklist', { required: true, hot: true, default: 'Prospect', picklist_values: pv(['Prospect', '#64748b'], ['Active', '#16a34a'], ['On hold', '#d97706'], ['Inactive', '#94a3b8']) }),
    {
      type: 'workflow', object: C, api_name: 'mw__customer_onboarding', label: `${label} onboarding`,
      description: `A new ${label.toLowerCase()} starts as a prospect and becomes active once the contact person and mobile are on record.`,
      state_field: 'mw__status', initial_state: 'Prospect',
      states: [
        { value: 'Prospect', label: 'Prospect', category: 'open' },
        { value: 'Active', label: 'Active', category: 'in_progress' },
        { value: 'On hold', label: 'On hold', category: 'in_progress' },
        { value: 'Inactive', label: 'Inactive', category: 'closed' },
      ],
      transitions: [
        { api_name: 'activate', label: 'Activate', from: ['Prospect', 'On hold'], to: 'Active', required_fields: ['mw__contact_person', 'mw__phone'] },
        { api_name: 'hold', label: 'Put on hold', from: ['Active'], to: 'On hold', comment_required: true },
        { api_name: 'close', label: 'Mark inactive', from: ['Prospect', 'Active', 'On hold'], to: 'Inactive', comment_required: true, roles: ['branch_manager', 'head_office', 'org_admin'] },
        { api_name: 'reopen', label: 'Reopen', from: ['Inactive'], to: 'Prospect', roles: ['branch_manager', 'head_office', 'org_admin'] },
      ],
    },
    {
      type: 'form', object: C, api_name: 'mw__default', label: `${label} form`,
      sections: [
        { id: 'who', label, columns: 2, fields: [{ field: 'mw__name' }, { field: 'mw__contact_person' }, { field: 'mw__phone' }, { field: 'mw__email' }, { field: 'mw__gstin' }, { field: 'mw__owner' }, { field: 'mw__customer_since' }, { field: 'mw__status', readonly: true }] },
        { id: 'where', label: 'Address and location', columns: 1, fields: [{ field: 'mw__address' }, { field: 'mw__location' }] },
      ],
    },
    { type: 'list_view', object: C, api_name: 'mw__all', label: `All ${plural.toLowerCase()}`, columns: ['mw__name', 'mw__contact_person', 'mw__phone', 'mw__owner', 'mw__status'], sort: { field: 'mw__name', dir: 'asc' }, default_view: 'table' },
  ]
}

export const customerComponents: ComponentDef[] = customerDefs()

/** A link from another record type to its customer. */
export const customerLink = (object: string, label: string, extra: Partial<FieldDef> = {}) => field(object, 'mw__account', label, 'lookup', { lookup_object: CUSTOMER_OBJECT, ...extra })
