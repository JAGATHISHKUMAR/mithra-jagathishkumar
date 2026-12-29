/**
 * Metadata component model (Product Bible Ch.7 §7.4, Ch.8, Ch.13). Shared by the server (validation, storage)
 * and the browser (Studio editors, generated forms and lists). Definitions are declarative JSON documents.
 */
import { z } from 'zod/v4'

export const SCHEMA_VERSION = '1.0'

// ---------- Naming ----------

/** Namespaces: `mw` (Mappls World) ships with MITHRA industry modules, `c` is created by the customer (Bible §7.4.2). */
export const NAMESPACES = ['mw', 'c'] as const
export type Namespace = (typeof NAMESPACES)[number]

/** api_name: namespace + "__" + lower snake case, e.g. c__loan_account. Immutable after first publish. */
export const API_NAME = /^(mw|c)__[a-z][a-z0-9_]{0,39}$/

export function toApiName(label: string, ns: Namespace = 'c'): string {
  const base = label
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/^(\d)/, 'f_$1')
    .slice(0, 40)
  return `${ns}__${base || 'item'}`
}

export const namespaceOf = (apiName: string): Namespace => (apiName.startsWith('mw__') ? 'mw' : 'c')

// ---------- Field data types (closed, versioned catalog: Bible §8.4) ----------

export const DATATYPES = {
  text: { label: 'Text', hint: 'Up to 255 characters' },
  long_text: { label: 'Long text', hint: 'Notes, up to 10,000 characters' },
  number: { label: 'Number', hint: 'Whole or decimal numbers' },
  currency: { label: 'Amount (₹)', hint: 'Money in Indian rupees' },
  percent: { label: 'Percent', hint: '0 to 100' },
  checkbox: { label: 'Checkbox', hint: 'Yes or no' },
  date: { label: 'Date', hint: 'A calendar day' },
  datetime: { label: 'Date and time', hint: 'Stored in UTC, shown in local time' },
  picklist: { label: 'Dropdown (pick one)', hint: 'One value from a list; shown as a dropdown in the app' },
  multi_picklist: { label: 'Pick several (tick boxes)', hint: 'Several values from a list, ticked in the app' },
  lookup: { label: 'Lookup', hint: 'A link to a record of another object' },
  geo_point: { label: 'Location (map point)', hint: 'Picked on the Mappls map; enables map views and distance rules' },
  phone: { label: 'Phone', hint: 'Indian mobile or landline' },
  email: { label: 'Email', hint: 'An email address' },
  url: { label: 'Web address', hint: 'An https:// link' },
  photo: { label: 'Photos', hint: 'Taken with the camera, with time and place when the device gives them (Bible §13.2)' },
  signature: { label: 'Signature', hint: 'Signed on the screen' },
  formula: { label: 'Calculated', hint: 'Worked out from other fields with a formula; nobody types it' },
  score: { label: 'Score', hint: 'Adds up the scored questions of a checklist: a percentage, or pass / fail (Bible §30.2)' },
  line_items: { label: 'Line items (table)', hint: 'Rows with columns, e.g. products, quantities and amounts; totals with SUM_OF' },
} as const
export type Datatype = keyof typeof DATATYPES
export const DATATYPE_KEYS = Object.keys(DATATYPES) as Datatype[]

/**
 * Datatype changes allowed in place: widenings only (Bible §8.11). Anything else needs a new field and a copy.
 */
export const WIDENINGS: Partial<Record<Datatype, Datatype[]>> = {
  text: ['long_text'],
  picklist: ['text', 'multi_picklist'],
  number: ['currency', 'percent'],
  percent: ['number'],
  currency: ['number'],
  phone: ['text'],
  email: ['text'],
  url: ['text'],
  date: ['datetime'],
}

/** What a calculated field produces. */
export const FORMULA_TYPES = { number: 'Number', text: 'Text', checkbox: 'Yes / no', date: 'Date' } as const
export type FormulaType = keyof typeof FORMULA_TYPES

/** Fields nobody types: worked out on every save. */
export const isCalculated = (f: { datatype: Datatype }) => f.datatype === 'formula' || f.datatype === 'score'

/** Answers a checklist question can be scored on. */
export const SCORABLE_DATATYPES: Datatype[] = ['checkbox', 'picklist', 'number', 'percent']

/** What a score field shows. */
export const SCORE_OUTPUTS = { percent: 'Score (%)', result: 'Pass or fail' } as const

/** What a column of a line-items table holds. */
export const LINE_COLUMN_TYPES = { text: 'Text', number: 'Number', currency: 'Amount (₹)', checkbox: 'Yes / no', picklist: 'Pick one', date: 'Date' } as const
export type LineColumnType = keyof typeof LINE_COLUMN_TYPES
export const LINE_COLUMN_KEY = /^[a-z][a-z0-9_]{0,29}$/
export const LINE_ROWS_MAX = 200

/**
 * Field datatypes a "filled from the linked record" field may copy into: the same datatype, a widening, or a
 * calculated field of the matching result. Files and tables are never copied.
 */
export function fillCompatible(src: { datatype: Datatype; formula_type?: string; lookup_object?: string; picklist_values?: { value: string }[] }, dst: { datatype: Datatype; lookup_object?: string; picklist_values?: { value: string }[] }): boolean {
  if (['photo', 'signature', 'line_items', 'formula', 'score'].includes(dst.datatype)) return false
  if (['photo', 'signature', 'line_items'].includes(src.datatype)) return false
  const from: Datatype = src.datatype === 'formula' ? ({ number: 'number', text: 'text', checkbox: 'checkbox', date: 'date' } as const)[(src.formula_type ?? 'number') as 'number'] ?? 'text' : src.datatype === 'score' ? 'text' : src.datatype
  if (from === 'lookup' || dst.datatype === 'lookup') return from === dst.datatype && !!src.lookup_object && src.lookup_object === dst.lookup_object
  if (from === 'picklist' && dst.datatype === 'picklist') {
    const values = new Set((dst.picklist_values ?? []).map((p) => p.value))
    return (src.picklist_values ?? []).every((p) => values.has(p.value))
  }
  if (dst.datatype === 'text' && from !== 'geo_point' && from !== 'multi_picklist') return true
  return from === dst.datatype || (WIDENINGS[from] ?? []).includes(dst.datatype)
}

/** Datatypes that hold uploaded files (ids of rec_file rows). */
export const FILE_DATATYPES = ['photo', 'signature'] as const

export const PII_CLASSES = { none: 'Not personal', personal: 'Personal (name, phone)', financial: 'Financial', sensitive: 'Sensitive (ID numbers, health)' } as const
export type PiiClass = keyof typeof PII_CLASSES

// ---------- Component definitions ----------

const Label = z.string().trim().min(1).max(80)
const ApiName = z.string().regex(API_NAME, 'Use a namespace prefix and lower-case letters, digits and underscores, e.g. c__overdue_amount.')
const Wel = z.string().trim().min(1).max(1000)

/** The object every module assigns field work to: the people in the field team. */
export const TEAM_OBJECT = 'mw__officer'

/** A field path: a field of the object, or a field of the record a lookup points to ("mw__outlet.mw__location"). */
const FieldPath = z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}(\.(mw|c)__[a-z][a-z0-9_]{0,39})?$/, 'Use a field, or a lookup and a field of its record: mw__outlet.mw__location.')

export const WorkDef = z.object({
  /** What one record is called in the field app, e.g. "Collection task", "Delivery". */
  noun: z.string().trim().min(1).max(40),
  /** Lookup to the team member doing the work (TEAM_OBJECT). Field officers see only their own. */
  assignee_field: ApiName,
  /** Date or date-and-time the work is due. */
  due_field: ApiName,
  /** Optional time of day (text, HH:mm) when the due field is a date. */
  due_time_field: ApiName.optional(),
  /** Where the work happens: the first of these with a value. */
  location_fields: z.array(FieldPath).min(1).max(4),
  /** Who or what the work is for, shown under the title: a lookup, or a text field. */
  subject_fields: z.array(ApiName).max(4).optional(),
  /** WEL: the work is done. Without it, done = the workflow state is in a "closed" category. */
  done_when: Wel.optional(),
})
export type WorkDef = z.infer<typeof WorkDef>

export const ObjectDef = z.object({
  type: z.literal('object'),
  api_name: ApiName,
  label: Label,
  plural_label: Label,
  description: z.string().max(500).optional(),
  /** 3-letter record-ID prefix, e.g. VST → VST-01J… (Bible §8.3). */
  key_prefix: z.string().regex(/^[A-Z]{3}$/, 'Use exactly three capital letters, e.g. VST.'),
  /** Field whose value names a record in lists and lookups. */
  name_field: ApiName,
  icon: z.string().max(40).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  /** Behaviours: capabilities any object can opt into (Bible §8.6). */
  behaviors: z.object({
    location_aware: z.boolean().default(false),
    trackable_history: z.boolean().default(true),
  }),
  /**
   * Records of this object are field work: someone is assigned, it is due on a day, it happens at a place, and
   * at some point it is done. The field app's Today, My work, Map and the Team view are built from these
   * declarations, so they work the same for every industry module.
   */
  work: WorkDef.optional(),
})
export type ObjectDef = z.infer<typeof ObjectDef>

/** One column of a line-items table. A number or amount column may be worked out from the row (qty * rate). */
export const LineColumn = z.object({
  key: z.string().regex(LINE_COLUMN_KEY, 'Use lower-case letters, digits and underscores, e.g. qty.'),
  label: Label,
  datatype: z.enum(['text', 'number', 'currency', 'checkbox', 'picklist', 'date']),
  required: z.boolean().optional(),
  /** Pick-one columns: the choices. */
  options: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  /** WEL over the other columns of the same row, e.g. qty * rate. */
  formula: Wel.optional(),
})
export type LineColumn = z.infer<typeof LineColumn>

export const PicklistValue = z.object({ value: z.string().trim().min(1).max(60), label: z.string().trim().min(1).max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() })
export type PicklistValue = z.infer<typeof PicklistValue>

export const FieldDef = z.object({
  type: z.literal('field'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  datatype: z.enum(DATATYPE_KEYS as [Datatype, ...Datatype[]]),
  required: z.boolean().default(false),
  unique: z.boolean().default(false),
  help_text: z.string().max(300).optional(),
  default: z.union([z.string().max(255), z.number(), z.boolean()]).optional(),
  constraints: z.object({ min: z.number().optional(), max: z.number().optional(), max_length: z.number().int().positive().max(10_000).optional() }).default({}),
  picklist_values: z.array(PicklistValue).max(200).optional(),
  lookup_object: ApiName.optional(),
  pii_class: z.enum(['none', 'personal', 'financial', 'sensitive']).default('none'),
  /** Hot fields get a real index (Bible §8.9 hybrid storage). */
  hot: z.boolean().default(false),
  /** Calculated fields: the WEL formula and what it produces. Recalculated on every save. */
  formula: Wel.optional(),
  formula_type: z.enum(['number', 'text', 'checkbox', 'date']).optional(),
  /** Photo fields: the field-proof capture policy (Bible §13.2). */
  capture: z.object({
    min: z.number().int().min(0).max(10).optional(),
    max: z.number().int().min(1).max(10).optional(),
    /** Every photo must carry the device's position. */
    geotag_required: z.boolean().optional(),
    /** Only the camera: no picking from the gallery. */
    camera_only: z.boolean().optional(),
  }).optional(),
  /**
   * Checklist scoring (Bible §30.2): what this answer is worth, which answers pass, and whether failing it fails
   * the whole inspection whatever the score (food-safety semantics). Yes/no passes when ticked.
   */
  scoring: z.object({
    weight: z.number().int().min(1).max(100),
    /** Picklist values that pass. */
    pass: z.array(z.string().trim().min(1).max(60)).max(200).optional(),
    /** Picklist values meaning "not applicable": left out of the score. */
    na: z.array(z.string().trim().min(1).max(60)).max(200).optional(),
    /** Numbers: the answer passes inside this band (a tolerance). */
    pass_min: z.number().optional(),
    pass_max: z.number().optional(),
    /** A fail here fails the inspection regardless of the score. */
    critical: z.boolean().optional(),
  }).optional(),
  /** Score fields: a percentage of the scored questions, or pass / fail against a pass mark. */
  score: z.object({
    output: z.enum(['percent', 'result']),
    pass_mark: z.number().min(0).max(100).optional(),
  }).optional(),
  /** Line items: the columns of each row and how many rows a record may have. Totals: SUM_OF(field, "column"). */
  table: z.object({
    columns: z.array(LineColumn).min(1).max(12),
    max_rows: z.number().int().min(1).max(LINE_ROWS_MAX).default(50),
  }).optional(),
  /** Copied from the record a lookup links to, whenever that link is set or changed (e.g. the outlet's area). */
  fill_from: z.object({ lookup: ApiName, field: ApiName }).optional(),
  /** Set and changed by managers, never by a field officer (a credit limit, a loan balance, cash to collect). */
  managers_only: z.boolean().optional(),
})
export type FieldDef = z.infer<typeof FieldDef>

export const FormDef = z.object({
  type: z.literal('form'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  sections: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        label: Label,
        columns: z.union([z.literal(1), z.literal(2)]).default(2),
        /** WEL: the whole section shows only when this is TRUE (e.g. a cold-chain section when refrigeration is present). */
        visible_when: Wel.optional(),
        /** Starts folded on the form; the person opens it. */
        collapsed: z.boolean().optional(),
        fields: z.array(z.object({
          field: ApiName,
          /** Stricter than the schema only: a form can require a field, never un-require it (Bible §13.2). */
          required: z.boolean().optional(),
          readonly: z.boolean().optional(),
          /** WEL: the field shows only when this is TRUE. */
          visible_when: Wel.optional(),
        })).max(200),
      }),
    )
    .min(1)
    .max(30),
})
export type FormDef = z.infer<typeof FormDef>

export const ListViewDef = z.object({
  type: z.literal('list_view'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  columns: z.array(ApiName).min(1).max(12),
  /** WEL filter: rows where this is TRUE. */
  filter: Wel.optional(),
  sort: z.object({ field: ApiName, dir: z.enum(['asc', 'desc']) }).optional(),
  default_view: z.enum(['table', 'map', 'board', 'calendar']).default('table'),
  /** Board: the picklist whose values are the columns (the workflow's state field moves records by its actions). */
  board_field: ApiName.optional(),
  /** Calendar: the date or date-and-time field that places each record on a day. */
  date_field: ApiName.optional(),
})

export const LIST_LAYOUTS = { table: 'Table', map: 'Map', board: 'Board (columns by status)', calendar: 'Calendar (by date)' } as const
export type ListViewDef = z.infer<typeof ListViewDef>

export const ValidationRuleDef = z.object({
  type: z.literal('validation_rule'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  /** WEL: the record is rejected when this is TRUE. */
  error_when: Wel,
  message: z.string().trim().min(1).max(200),
  /** Show the message next to this field; otherwise at the top of the form. */
  field: ApiName.optional(),
  active: z.boolean().default(true),
})
export type ValidationRuleDef = z.infer<typeof ValidationRuleDef>

export const AppDef = z.object({
  type: z.literal('app'),
  api_name: ApiName,
  label: Label,
  description: z.string().max(300).optional(),
  objects: z.array(ApiName).min(1).max(20),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  icon: z.string().max(40).optional(),
})
export type AppDef = z.infer<typeof AppDef>

/** Roles a workflow can name. Kept in step with the server's sign-in roles. */
export const WORKFLOW_ROLES = ['org_admin', 'branch_manager', 'head_office', 'hr', 'field_officer'] as const
export type WorkflowRole = (typeof WORKFLOW_ROLES)[number]
const RoleList = z.array(z.enum(WORKFLOW_ROLES)).max(5)
const PhonePath = z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}(\.(mw|c)__[a-z][a-z0-9_]{0,39}){0,2}$/, 'Use a mobile field, or links to the record that has it: mw__asset.mw__account.mw__phone.')
const StateName = z.string().trim().min(1).max(60)
const StepName = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Use lower-case letters, digits and underscores, e.g. submit.')

/** What a stage means for the work, in the admin's words (Not started / In progress / Finished). */
export const STATE_CATEGORIES = { open: 'Not started', in_progress: 'In progress', closed: 'Finished' } as const

/**
 * A workflow (Bible Ch.11): the states a record of one object moves through, and the named transitions
 * between them. A transition can need fields, a WEL guard, a role, and a chain of approval steps.
 */
export const WorkflowDef = z.object({
  type: z.literal('workflow'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  description: z.string().max(300).optional(),
  /** A picklist field of the object that holds the state. Only transitions change it. */
  state_field: ApiName,
  initial_state: StateName,
  states: z.array(z.object({ value: StateName, label: Label, category: z.enum(['open', 'in_progress', 'closed']) })).min(2).max(30),
  transitions: z
    .array(
      z.object({
        api_name: StepName,
        label: Label,
        from: z.array(StateName).min(1).max(30),
        to: StateName,
        /** WEL: the transition is offered only when this is TRUE. */
        guard: Wel.optional(),
        guard_message: z.string().trim().min(1).max(200).optional(),
        /** Fields that must have a value before the transition (asked for in its dialog). */
        required_fields: z.array(ApiName).max(20).optional(),
        /** Who may start it. Empty or missing: anyone who can edit the record. */
        roles: RoleList.optional(),
        /** Needs a comment from the person who starts it. */
        comment_required: z.boolean().optional(),
        /** Needs a one-time code that is sent by SMS to the customer's mobile number (server/platform/stepCodes.ts). */
        code_check: z
          .object({
            /** Where the number is: a mobile field of this record, or of a record it links to (mw__asset.mw__account.mw__phone). */
            phone: PhonePath,
            /** Who may go on without the code, with a reason (customer away, no SMS). Empty or missing: nobody. */
            waive_roles: RoleList.optional(),
          })
          .optional(),
        approval: z
          .object({
            /** The record waits here while approvers decide. */
            pending_state: StateName,
            reject_state: StateName,
            /** sequence: one step after another (default). together: every step at once; all must approve, one rejection rejects. */
            mode: z.enum(['sequence', 'together']).optional(),
            steps: z
              .array(z.object({
                label: Label,
                roles: z.array(z.enum(WORKFLOW_ROLES)).min(1).max(5),
                /** WEL: the step applies only when this is TRUE (checked when submitted). */
                when: Wel.optional(),
                sla_hours: z.number().int().positive().max(24 * 30).optional(),
              }))
              .min(1)
              .max(5),
          })
          .optional(),
      }),
    )
    .min(1)
    .max(40),
})
export type WorkflowDef = z.infer<typeof WorkflowDef>
export type WorkflowTransition = WorkflowDef['transitions'][number]

/** The field a path of links ends at (mw__asset.mw__account.mw__phone), when every link on the way exists. */
export function fieldAtPath(fieldsOfObject: (object: string) => FieldDef[], object: string, path: string): FieldDef | undefined {
  const names = path.split('.')
  let at: string | undefined = object
  let f: FieldDef | undefined
  for (const [i, n] of names.entries()) {
    f = at ? fieldsOfObject(at).find((x) => x.api_name === n) : undefined
    if (!f) return undefined
    if (i < names.length - 1) at = f.datatype === 'lookup' ? f.lookup_object : undefined
  }
  return f
}

/** Every mobile number a record leads to: its own fields first, then those of the records it links to (two links at most). */
export function phonePaths(fieldsOfObject: (object: string) => FieldDef[], object: string): { path: string; label: string }[] {
  const out: { path: string; label: string }[] = []
  const walk = (o: string, prefix: string[], labels: string[]) => {
    const fs = fieldsOfObject(o)
    for (const f of fs) if (f.datatype === 'phone') out.push({ path: [...prefix, f.api_name].join('.'), label: [...labels, f.label].join(' → ') })
    if (prefix.length < 2) for (const f of fs) if (f.datatype === 'lookup' && f.lookup_object && f.lookup_object !== TEAM_OBJECT) walk(f.lookup_object, [...prefix, f.api_name], [...labels, f.label])
  }
  walk(object, [], [])
  return out
}

/** A value an automation writes: a fixed value, or a WEL expression read from the record that started it. */
const ActionValue = z.union([
  z.object({ value: z.union([z.string().max(1000), z.number(), z.boolean(), z.null()]) }),
  z.object({ wel: Wel }),
])
export type ActionValue = z.infer<typeof ActionValue>
const ActionValues = z.record(ApiName, ActionValue)

export const AUTOMATION_TRIGGERS = {
  record_created: 'A record is created',
  record_updated: 'A record is changed',
  record_deleted: 'A record is deleted',
  state_entered: 'A record enters a workflow state',
  approval_sla_breached: 'An approval step passes its deadline',
  schedule: 'Every day at a set time',
  manual: 'Someone presses a button on the record',
  place_arrived: 'Someone arrives at the record’s location',
  place_left: 'Someone leaves the record’s location',
} as const

/** Location triggers: how near counts as "there", in metres. */
export const PLACE_RADIUS = { min: 30, max: 2000 } as const
const PlaceTrigger = {
  /** The record's map point (a geo_point field). */
  field: ApiName,
  radius_m: z.number().int().min(PLACE_RADIUS.min).max(PLACE_RADIUS.max),
  /** Minutes the person must stay inside before it counts as a visit (0: at once). */
  dwell_min: z.number().int().min(0).max(120).default(0),
  /** Only the person this lookup (to the team) names; empty: anyone whose work day is being tracked. */
  person_field: ApiName.optional(),
}
export type AutomationTriggerKind = keyof typeof AUTOMATION_TRIGGERS

export const AUTOMATION_ACTIONS = {
  update_record: 'Update the record',
  create_record: 'Create a record',
  run_transition: 'Run a workflow action',
  add_note: 'Add a note to the record history',
  notify: 'Send a notification',
  webhook: 'Send to another system',
} as const

/**
 * An automation (Bible Ch.12): when something happens to a record of one object, and a WEL condition holds,
 * run an ordered list of actions. Stateless: "if it has states, it's a workflow; if it reacts, it's an
 * automation". Automations run as the system, so their changes skip the row scope of the person who started
 * them, but never the workflow: state changes only through a "run workflow action" step.
 */
export const AutomationDef = z.object({
  type: z.literal('automation'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  description: z.string().max(300).optional(),
  trigger: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('record_created') }),
    z.object({ kind: z.literal('record_updated') }),
    z.object({ kind: z.literal('record_deleted') }),
    z.object({ kind: z.literal('state_entered'), states: z.array(StateName).min(1).max(30) }),
    z.object({ kind: z.literal('approval_sla_breached') }),
    /** Daily, India time, HH:mm. Acts on every live record where the condition holds (at most 500 a day). */
    z.object({ kind: z.literal('schedule'), at: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm, e.g. 08:00.') }),
    /** A button on the record page. `roles` limits who sees it; empty means anyone who can see the record. */
    z.object({ kind: z.literal('manual'), button_label: z.string().trim().min(1).max(40), roles: RoleList.optional() }),
    /**
     * Location triggers, from the positions the phone app sends during a tracked work day (never simulated
     * positions). Arrived: inside radius_m for dwell_min minutes. Left: out again after such a visit.
     */
    z.object({ kind: z.literal('place_arrived'), ...PlaceTrigger }),
    z.object({ kind: z.literal('place_left'), ...PlaceTrigger }),
  ]),
  /** WEL over the record (as saved); ISCHANGED and PRIORVALUE read the change that started it. Empty: always. */
  condition: Wel.optional(),
  actions: z
    .array(
      z.discriminatedUnion('type', [
        z.object({ type: z.literal('update_record'), values: ActionValues }),
        z.object({ type: z.literal('create_record'), object: ApiName, values: ActionValues }),
        z.object({ type: z.literal('run_transition'), transition: StepName }),
        /** Text with {field} placeholders, filled from the record. */
        z.object({ type: z.literal('add_note'), text: z.string().trim().min(1).max(500) }),
        /** Sends one of the object's notification templates. */
        z.object({ type: z.literal('notify'), notification: ApiName }),
        /**
         * Posts a signed JSON event to one of the organisation's connections (Admin → Connections), with the record's
         * id and these fields. The address and secret are not part of the metadata.
         */
        z.object({ type: z.literal('webhook'), endpoint: z.string().regex(/^[a-z0-9_]{1,44}$/, 'Choose a connection.'), fields: z.array(ApiName).max(60).default([]) }),
      ]),
    )
    .min(1)
    .max(10),
  /** stop: an error undoes every action of the run (fail-all). continue: later actions still run. */
  on_error: z.enum(['stop', 'continue']).default('stop'),
  /** Allow this automation to start again on the same record within one chain of changes (still depth-limited). */
  recursive_allowed: z.boolean().default(false),
})
export type AutomationDef = z.infer<typeof AutomationDef>
export type AutomationAction = AutomationDef['actions'][number]

export const NOTIFY_URGENCY = { urgent: 'Urgent: shown at the top until read', normal: 'Normal' } as const

/**
 * A notification template (Bible Ch.19): what is said, to whom, about a record of one object. Automations send
 * it ("Send a notification" step). Text takes {field} placeholders filled from the record. It is delivered to
 * the MITHRA inbox of each person it names; repeats of the same message to the same person within ten minutes
 * are dropped, and each person gets at most NOTIFY_HOURLY_LIMIT normal messages an hour.
 */
export const NotificationDef = z.object({
  type: z.literal('notification'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  description: z.string().max(300).optional(),
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(1000),
  urgency: z.enum(['urgent', 'normal']).default('normal'),
  recipients: z.object({
    /** Everyone signed in with one of these roles. */
    roles: RoleList.optional(),
    /** The person the record is assigned to (its field-work assignee, or its lookup to the field team). */
    assignee: z.boolean().optional(),
    /** The person who created the record. */
    creator: z.boolean().optional(),
    /**
     * A customer: the phone or e-mail field of the record, only when its consent checkbox is ticked. Sent by the
     * message's e-mail, SMS or WhatsApp channel, never at night for normal messages, always with a way to stop.
     */
    contact: z.object({ field: ApiName, consent_field: ApiName }).optional(),
  }),
  /**
   * Besides the inbox, the channels this message may also go out by. Each person's own preferences then decide
   * (off, urgent only, everything; quiet hours; a daily digest), and a channel works only where the server has
   * a provider for it.
   */
  channels: z.array(z.enum(['email', 'sms', 'whatsapp', 'push'])).max(4).optional(),
  /**
   * SMS registered on DLT (India): the exact text to send, with {field} placeholders, and the Template ID the DLT
   * portal gave it. Registered text = dltPattern(text). For customer messages it must contain {stop_link}.
   */
  sms_template: z.object({ dlt_template_id: z.string().regex(/^\d{19}$/, 'A DLT Template ID is 19 digits.'), text: z.string().trim().min(1).max(1000) }).optional(),
  /**
   * WhatsApp template approved by Meta, created in Twilio (Content Template Builder): its Content SID (HX…) and
   * the value of each {{1}}, {{2}}… in order, as text with {field} placeholders. Needed outside a 24-hour chat.
   */
  whatsapp_template: z.object({ content_sid: z.string().regex(/^HX[0-9a-f]{32}$/, 'A Content SID starts with HX and has 32 more letters and digits.'), variables: z.array(z.string().trim().min(1).max(200)).max(20) }).optional(),
})
export type NotificationDef = z.infer<typeof NotificationDef>
/** The text to register on DLT for an SMS template: each {placeholder} becomes {#var#}. */
export const dltPattern = (text: string) => text.replace(/\{[a-z0-9_]+\}/g, '{#var#}')
export const NOTIFY_HOURLY_LIMIT = 30

/** Ways a message can reach someone outside the MITHRA inbox. */
export const CHANNELS = { push: 'Phone or browser notification', email: 'E-mail', sms: 'SMS', whatsapp: 'WhatsApp' } as const
export type Channel = keyof typeof CHANNELS

const ReportField = z.union([ApiName, z.enum(['created_at', 'updated_at'])])
/** A field of this object, or (for grouping) a field of the record a lookup points to: "c__officer.mw__branch". */
const ReportGroupField = z.union([ReportField, z.string().regex(/^(mw|c)__[a-z][a-z0-9_]{0,39}\.(mw|c)__[a-z][a-z0-9_]{0,39}$/, 'Use lookup.field')])
export const REPORT_EVERY = { day: 'Every day', week: 'Every Monday' } as const
export const REPORT_AGGS = { count: 'Number of records', sum: 'Total', avg: 'Average', min: 'Lowest', max: 'Highest' } as const
export const REPORT_BUCKETS = { day: 'Day', week: 'Week', month: 'Month' } as const
export const REPORT_CHARTS = { bar: 'Bar chart', table: 'Table', number: 'One number' } as const

/**
 * A report (Bible Ch.21 §21.2): one object, a WEL filter, an optional grouping (dates bucketed by day, week or
 * month) and one measure. It runs as the person viewing it, through the same row access as the data API, so a
 * field officer's dashboard counts only their own records.
 */
export const ReportDef = z.object({
  type: z.literal('report'),
  object: ApiName,
  api_name: ApiName,
  label: Label,
  description: z.string().max(300).optional(),
  measure: z.object({ agg: z.enum(['count', 'sum', 'avg', 'min', 'max']), field: ApiName.optional() }),
  group_by: z.object({ field: ReportGroupField, bucket: z.enum(['day', 'week', 'month']).optional() }).optional(),
  /** A table only: one column per value of this field (a cross-tab), e.g. visits by branch split by outcome. */
  split_by: z.object({ field: ApiName }).optional(),
  /** A table only, not split: up to three more measures as more columns, e.g. total cost and average score. */
  also: z.array(z.object({ agg: z.enum(['count', 'sum', 'avg', 'min', 'max']), field: ApiName.optional() })).max(3).optional(),
  filter: Wel.optional(),
  /** The dashboard's date range applies to this date (default: when the record was created). */
  date_field: ReportField.optional(),
  chart: z.enum(['bar', 'table', 'number']).default('bar'),
  /** Shown on the Reports dashboard. */
  on_dashboard: z.boolean().default(true),
  /**
   * Sent by itself: a summary to everyone with these roles (admins and managers only: the report runs over every
   * record), at this hour India time, every day or every Monday, over the last range_days days.
   */
  schedule: z
    .object({
      every: z.enum(['day', 'week']),
      hour: z.number().int().min(0).max(23),
      roles: z.array(z.enum(['org_admin', 'branch_manager'])).min(1).max(2),
      range_days: z.number().int().min(1).max(366).default(7),
    })
    .optional(),
})
export type ReportDef = z.infer<typeof ReportDef>

export const ComponentDef = z.discriminatedUnion('type', [ObjectDef, FieldDef, FormDef, ListViewDef, ValidationRuleDef, WorkflowDef, NotificationDef, AutomationDef, ReportDef, AppDef])
export type ComponentDef = z.infer<typeof ComponentDef>
export type ComponentType = ComponentDef['type']

export const COMPONENT_TYPES: Record<ComponentType, { label: string; plural: string }> = {
  object: { label: 'Object', plural: 'Objects' },
  field: { label: 'Field', plural: 'Fields' },
  form: { label: 'Form', plural: 'Forms' },
  list_view: { label: 'List view', plural: 'List views' },
  validation_rule: { label: 'Validation rule', plural: 'Validation rules' },
  workflow: { label: 'Workflow', plural: 'Workflows' },
  automation: { label: 'Automation', plural: 'Automations' },
  notification: { label: 'Notification', plural: 'Notifications' },
  report: { label: 'Report', plural: 'Reports' },
  app: { label: 'App', plural: 'Apps' },
}

/** Child components belong to an object; their registry key includes it, e.g. "c__loan.c__amount". */
export function componentKey(d: Pick<ComponentDef, 'type' | 'api_name'> & { object?: string }): string {
  return d.type === 'object' || d.type === 'app' ? d.api_name : `${d.object}.${d.api_name}`
}

/** Deterministic apply order: parents before children (Bible §7.9.3 dependency order). */
export const TYPE_ORDER: ComponentType[] = ['object', 'field', 'validation_rule', 'workflow', 'notification', 'automation', 'form', 'list_view', 'report', 'app']

// ---------- Snapshot (what runtime engines read: Bible §7.10) ----------

export type Snapshot = {
  seq: number
  hash: string
  published_at: string
  objects: Record<string, ObjectDef>
  fields: Record<string, FieldDef[]>
  forms: Record<string, FormDef[]>
  list_views: Record<string, ListViewDef[]>
  validation_rules: Record<string, ValidationRuleDef[]>
  /** One workflow per object at most. Older snapshots have none. */
  workflows?: Record<string, WorkflowDef>
  /** Automations by the object they watch. Older snapshots have none. */
  automations?: Record<string, AutomationDef[]>
  /** Notification templates by object. Older snapshots have none. */
  notifications?: Record<string, NotificationDef[]>
  /** Reports by object. Older snapshots have none. */
  reports?: Record<string, ReportDef[]>
  apps: AppDef[]
}

export const notificationsOf = (s: Snapshot, object: string): NotificationDef[] => s.notifications?.[object] ?? []
export const reportsOf = (s: Snapshot, object: string): ReportDef[] => s.reports?.[object] ?? []

export const automationsOf = (s: Snapshot, object: string): AutomationDef[] => s.automations?.[object] ?? []
export const allAutomations = (s: Snapshot): AutomationDef[] => Object.values(s.automations ?? {}).flat()

export const workflowOf = (s: Snapshot, object: string): WorkflowDef | undefined => s.workflows?.[object]

export const fieldsOf = (s: Snapshot, object: string): FieldDef[] => s.fields[object] ?? []
export const fieldOf = (s: Snapshot, object: string, field: string): FieldDef | undefined => fieldsOf(s, object).find((f) => f.api_name === field)

/** System fields every record has, readable in WEL and lists but not editable. */
export const SYSTEM_FIELDS = ['id', 'created_at', 'updated_at', 'created_by', 'updated_by'] as const

// ---------- Error contract (Bible §7.8: machine-actionable for humans and AI alike) ----------

export type PlatformIssue = { code: string; message: string; component?: string; path?: string; remediation?: string }
