/**
 * The organisation's structure, designed by each account's admin (or prepared by an implementation engineer and
 * applied as one configuration file):
 *   - levels: the names and order of its places, e.g. Zone → Region → Area → Branch → Office, or Region → City → Store;
 *   - places: the actual zones, branches, stores… in a tree, each at one level;
 *   - verticals: business lines a person can belong to (Sales, Operations, Gold Loan…), under a name the account picks;
 *   - what each role covers (shared/access.ts `data`): the whole organisation, the person's place and everything under
 *     it, their verticals, or both;
 *   - how claims are approved.
 * Every industry brings a starting point (INDUSTRY_PRESETS); nothing here is fixed for any account.
 */
import { z } from 'zod/v4'

/** What a role covers. A person's place and verticals say where. */
export const DATA_SCOPES = ['all', 'place', 'vertical', 'place_vertical'] as const
export type DataScope = (typeof DATA_SCOPES)[number]
export const DATA_SCOPE_LABEL: Record<DataScope, string> = {
  all: 'The whole organisation',
  place: 'Their place and everything under it',
  vertical: 'Their verticals, in every place',
  place_vertical: 'Their verticals, in their place and under it',
}

export const CLAIM_APPROVALS = ['manager', 'manager_then_finance'] as const
export type ClaimApproval = (typeof CLAIM_APPROVALS)[number]
export const CLAIM_APPROVAL_LABEL: Record<ClaimApproval, string> = {
  manager: 'Their manager approves, then finance pays',
  manager_then_finance: 'Their manager approves, then finance approves and pays',
}

const Name = z.string().trim().min(2, 'At least 2 characters.').max(40, 'At most 40 characters.')
export const Code = z.string().trim().min(1, 'Give it a code.').max(30, 'At most 30 characters.').regex(/^[A-Za-z0-9][A-Za-z0-9_.\-/]*$/, 'Use letters, digits and - _ . / only.')

export const OrgSettings = z.object({
  /** Top first. At least one level; at most eight. Keys never change once places use them; names can. */
  levels: z.array(z.object({ key: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/), name: Name })).min(1, 'Keep at least one level.').max(8, 'At most eight levels.'),
  /** What this account calls a vertical: "Vertical", "Business line", "Product"… */
  vertical_label: Name,
  claim_approval: z.enum(CLAIM_APPROVALS),
})
export type OrgSettings = z.infer<typeof OrgSettings>

/** A suggested role for an industry: its name, the sign-in role it is built on, and what it covers. */
export type RolePreset = { name: string; base: 'branch_manager' | 'head_office' | 'hr' | 'field_officer'; data: DataScope; description: string }
export type IndustryPreset = { settings: OrgSettings; verticals: string[]; roles: RolePreset[] }

const lv = (...names: string[]) => names.map((n) => ({ key: n.toLowerCase().replace(/[^a-z0-9]+/g, '_'), name: n }))

const LEADERS: RolePreset[] = [
  { name: 'Business Head', base: 'head_office', data: 'all', description: 'Runs the business: sees everything.' },
]

/** Starting points by industry template id. The admin changes any of it; unknown industries use GENERIC. */
export const INDUSTRY_PRESETS: Record<string, IndustryPreset> = {
  'bfsi-field-collection': {
    settings: { levels: lv('Zone', 'Region', 'Area', 'Branch'), vertical_label: 'Vertical', claim_approval: 'manager_then_finance' },
    verticals: ['Microfinance', 'Gold Loan', 'MSME'],
    roles: [
      ...LEADERS,
      { name: 'Vertical Head', base: 'head_office', data: 'vertical', description: 'Heads one business line across every zone.' },
      { name: 'Zonal Manager', base: 'branch_manager', data: 'place', description: 'Their zone and everything in it.' },
      { name: 'Regional Manager', base: 'branch_manager', data: 'place', description: 'Their region and everything in it.' },
      { name: 'Area Manager', base: 'branch_manager', data: 'place', description: 'Their area and its branches.' },
      { name: 'Branch Manager', base: 'branch_manager', data: 'place', description: 'Their branch.' },
    ],
  },
  'fmcg-distribution': {
    settings: { levels: lv('Zone', 'State', 'Territory', 'Beat'), vertical_label: 'Channel', claim_approval: 'manager_then_finance' },
    verticals: ['General trade', 'Modern trade', 'HoReCa'],
    roles: [
      ...LEADERS,
      { name: 'Sales Head', base: 'head_office', data: 'vertical', description: 'Their channels, everywhere.' },
      { name: 'Zonal Sales Manager', base: 'branch_manager', data: 'place', description: 'Their zone.' },
      { name: 'Area Sales Manager', base: 'branch_manager', data: 'place', description: 'Their state or territory.' },
    ],
  },
  'pharma-field-force': {
    settings: { levels: lv('Zone', 'Region', 'Headquarter', 'Territory'), vertical_label: 'Division', claim_approval: 'manager_then_finance' },
    verticals: ['Cardiac', 'Diabetes', 'General'],
    roles: [
      ...LEADERS,
      { name: 'Division Head', base: 'head_office', data: 'vertical', description: 'Their division, in every zone.' },
      { name: 'Zonal Sales Manager', base: 'branch_manager', data: 'place_vertical', description: 'Their division in their zone.' },
      { name: 'Regional Manager', base: 'branch_manager', data: 'place_vertical', description: 'Their division in their region.' },
      { name: 'Area Manager', base: 'branch_manager', data: 'place_vertical', description: 'Their division at their headquarter.' },
    ],
  },
  'field-service': {
    settings: { levels: lv('Region', 'City', 'Service centre'), vertical_label: 'Product line', claim_approval: 'manager_then_finance' },
    verticals: ['Installation', 'Repair', 'Maintenance contracts'],
    roles: [
      ...LEADERS,
      { name: 'Service Head', base: 'head_office', data: 'vertical', description: 'Their product lines, everywhere.' },
      { name: 'Regional Service Manager', base: 'branch_manager', data: 'place', description: 'Their region.' },
      { name: 'Service Centre Manager', base: 'branch_manager', data: 'place', description: 'Their service centre.' },
    ],
  },
  'inspection-audit': {
    settings: { levels: lv('Region', 'City', 'Office'), vertical_label: 'Audit type', claim_approval: 'manager_then_finance' },
    verticals: ['Store audit', 'Food safety', 'Compliance'],
    roles: [...LEADERS, { name: 'Regional Audit Manager', base: 'branch_manager', data: 'place', description: 'Their region.' }],
  },
  'security-services': {
    settings: { levels: lv('Region', 'City', 'Site'), vertical_label: 'Service', claim_approval: 'manager_then_finance' },
    verticals: ['Guarding', 'Facility management'],
    roles: [...LEADERS, { name: 'Operations Head', base: 'head_office', data: 'vertical', description: 'Their services, everywhere.' }, { name: 'Site Supervisor', base: 'branch_manager', data: 'place', description: 'Their site.' }],
  },
  'last-mile-delivery': {
    settings: { levels: lv('Region', 'City', 'Hub'), vertical_label: 'Business', claim_approval: 'manager_then_finance' },
    verticals: ['Express', 'Standard', 'Returns'],
    roles: [...LEADERS, { name: 'City Manager', base: 'branch_manager', data: 'place', description: 'Their city and its hubs.' }, { name: 'Hub Manager', base: 'branch_manager', data: 'place', description: 'Their hub.' }],
  },
}

export const GENERIC_PRESET: IndustryPreset = {
  settings: { levels: lv('Zone', 'Region', 'Area', 'Branch', 'Office'), vertical_label: 'Vertical', claim_approval: 'manager_then_finance' },
  verticals: ['Sales', 'Operations'],
  roles: [
    ...LEADERS,
    { name: 'Sales Head', base: 'head_office', data: 'vertical', description: 'Their verticals, everywhere.' },
    { name: 'Zonal Manager', base: 'branch_manager', data: 'place', description: 'Their zone and everything in it.' },
    { name: 'Branch Manager', base: 'branch_manager', data: 'place', description: 'Their branch.' },
  ],
}

export const presetFor = (industry: string | null | undefined): IndustryPreset => (industry && INDUSTRY_PRESETS[industry]) || GENERIC_PRESET

/** One place in the tree. */
export type Place = {
  id: string
  level: string
  name: string
  code: string
  parent_id: string | null
  address: string | null
  lat: number | null
  lng: number | null
  phone: string | null
  manager_id: string | null
  active: boolean
}
export type Vertical = { id: string; name: string; code: string; active: boolean }

/** The whole configuration as one file, for an engineer to prepare, check and apply, or copy between accounts. */
export const OrgConfigFile = z.object({
  format: z.literal('mithra.org-config/1'),
  settings: OrgSettings,
  verticals: z.array(z.object({ name: Name, code: Code })).max(200),
  /** Parents before children, by code. */
  places: z.array(z.object({ level: z.string(), name: z.string().trim().min(2).max(80), code: Code, parent: Code.nullish(), address: z.string().max(300).nullish(), lat: z.number().min(-90).max(90).nullish(), lng: z.number().min(-180).max(180).nullish(), phone: z.string().max(20).nullish() })).max(5000),
  roles: z.array(z.object({ name: z.string().trim().min(2).max(60), base: z.enum(['branch_manager', 'head_office', 'hr', 'field_officer']), data: z.enum(DATA_SCOPES), description: z.string().max(200).nullish() })).max(100),
})
export type OrgConfigFile = z.infer<typeof OrgConfigFile>
