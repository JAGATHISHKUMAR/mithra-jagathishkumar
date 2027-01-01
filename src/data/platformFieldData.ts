/**
 * Field app ⇄ platform records (BFSI Field Collection template).
 * Reads every officer, group, borrower, task and visit record and maps them to the field app's types;
 * writes task changes and visit reports back as platform records through the generated data API.
 */
import type { Snapshot } from '../../shared/metadata.ts'
import type { GeoValue, RecordData } from '../../shared/records.ts'
import { DEMO_BRANCH, DEMO_CURRENT_OFFICER, GROUP_ROWS, invert, OUTCOME_TO_PLATFORM, TASK_STATUS_TO_PLATFORM, TASK_TYPE_TO_PLATFORM, type DemoOutcome } from '../../shared/demoData.ts'
import { papi, PlatformApiError, type RecordList, type StoredRecord } from '../services/platform/api'
import type { Branch, Customer, GroupMeeting, LoanDetails, Officer, PaymentMode, Task, VisitRecord } from '../types'
import { aliases, customers, type FieldData } from './demo'

export const FIELD_OBJECTS = { officer: 'mw__officer', group: 'mw__jlg_group', borrower: 'mw__borrower', task: 'mw__field_task', visit: 'mw__collection_visit' } as const

/** The template (with officers and tasks) is published. */
export const fieldTemplateReady = (snap: Snapshot | null) => !!snap && Object.values(FIELD_OBJECTS).every((o) => !!snap.objects[o])

const SAMPLE_ACTOR = 'system:sample-data'
const OUTCOME_FROM_PLATFORM = invert(OUTCOME_TO_PLATFORM)
const TYPE_FROM_PLATFORM = invert(TASK_TYPE_TO_PLATFORM)
const STATUS_FROM_PLATFORM = invert(TASK_STATUS_TO_PLATFORM)

async function allRecords(object: string): Promise<StoredRecord[]> {
  const out: StoredRecord[] = []
  let cursor: string | null = '0'
  while (cursor !== null) {
    const page: RecordList = await papi<RecordList>(`/data/${object}?limit=500&cursor=${cursor}`)
    out.push(...page.records)
    cursor = page.next_cursor
  }
  return out
}

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v : undefined)
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
const geo = (v: unknown, fallback: GeoValue): GeoValue => (v && typeof v === 'object' && 'lat' in v && 'lng' in v ? (v as GeoValue) : fallback)
const phoneText = (p: unknown) => (str(p) ?? '').replace(/^\+91(\d{4})(\d{3})(\d{3})$/, '+91 $1 $2 $3')

/** Officer code (FO-01) → officer record id, from the last load. Writes need the record id. */
let officerRecordByCode = new Map<string, string>()

export async function loadPlatformFieldData(): Promise<FieldData> {
  const [officerRecs, groupRecs, borrowerRecs, taskRecs, visitRecs] = await Promise.all(Object.values(FIELD_OBJECTS).map(allRecords))
  // A real organisation must not be shown the demo's branch name or place: centre on its own customers.
  const own = !borrowerRecs.some((r) => r.created_by === SAMPLE_ACTOR) && !officerRecs.some((r) => r.created_by === SAMPLE_ACTOR)
  const homes = borrowerRecs.map((r) => r.data.mw__home as GeoValue | undefined).filter((g): g is GeoValue => !!g)
  const middle = homes.length ? { lat: homes.reduce((s, g) => s + g.lat, 0) / homes.length, lng: homes.reduce((s, g) => s + g.lng, 0) / homes.length } : DEMO_BRANCH.location
  const branch: Branch = own ? { ...DEMO_BRANCH, synthetic: false, name: 'Your branch', code: '', address: '', location: middle } : { synthetic: true, ...DEMO_BRANCH }

  const codeByRecord = new Map<string, string>()
  const officers: Officer[] = officerRecs
    .map((r) => {
      const code = str(r.data.mw__code) ?? r.id
      codeByRecord.set(r.id, code)
      return { synthetic: r.created_by === SAMPLE_ACTOR, id: code, name: str(r.data.mw__name) ?? code, phone: phoneText(r.data.mw__phone), branchId: branch.id, zone: str(r.data.mw__zone) ?? '', lastReportedLocation: geo(r.data.mw__last_position, branch.location) }
    })
    .sort((a, b) => a.id.localeCompare(b.id))
  officerRecordByCode = new Map([...codeByRecord].map(([rid, code]) => [code, rid]))
  const officerOf = (v: unknown) => (typeof v === 'string' ? (codeByRecord.get(v) ?? '') : '')

  const aliasMap: Record<string, string> = {}
  const groups: GroupMeeting[] = groupRecs
    .map((r) => ({
      synthetic: r.created_by === SAMPLE_ACTOR,
      id: r.id,
      name: str(r.data.mw__name) ?? r.id,
      officerId: officerOf(r.data.mw__officer),
      branchId: branch.id,
      address: str(r.data.mw__address) ?? '',
      location: geo(r.data.mw__meeting_place, branch.location),
      meetingDay: str(r.data.mw__meeting_day) ?? '',
      meetingTime: str(r.data.mw__meeting_time) ?? '',
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
  const groupOfficer = new Map(groups.map((g) => [g.id, g.officerId]))

  const customers: Customer[] = borrowerRecs
    .map((r) => {
      const d = r.data
      const groupId = str(d.mw__group) ?? ''
      const loan: LoanDetails = {
        loanId: str(d.mw__loan_id) ?? r.id,
        product: str(d.mw__product) ?? 'Loan',
        disbursedAmount: num(d.mw__loan_amount),
        disbursedOn: str(d.mw__disbursed_on) ?? '',
        instalment: num(d.mw__instalment),
        frequency: (str(d.mw__frequency) as LoanDetails['frequency'] | undefined) ?? 'Monthly',
        outstanding: num(d.mw__outstanding),
        overdueAmount: num(d.mw__overdue),
        daysPastDue: num(d.mw__dpd),
      }
      // LN-JYN-2403 was CUS-03 in the built-in data: keep that id working for leads saved on this device.
      const m = /^LN-JYN-24(\d{2})$/.exec(loan.loanId)
      if (m) aliasMap[`CUS-${m[1]}`] = r.id
      const locality = str(d.mw__locality) ?? ''
      return {
        synthetic: r.created_by === SAMPLE_ACTOR,
        id: r.id,
        name: str(d.mw__name) ?? r.id,
        phone: phoneText(d.mw__phone),
        branchId: branch.id,
        officerId: officerOf(d.mw__officer) || groupOfficer.get(groupId) || '',
        groupId,
        address: str(d.mw__address) ?? locality,
        locality,
        location: geo(d.mw__home, branch.location),
        loan,
      }
    })
    .sort((a, b) => a.name.localeCompare(b.name))
  // Built-in groups GRP-01… map by name.
  for (const r of groupRecs) {
    const row = GROUP_ROWS.find((g) => g[1] === r.data.mw__name)
    if (row) aliasMap[`GRP-${String(row[0]).padStart(2, '0')}`] = r.id
  }

  const tasks: Task[] = taskRecs.map((r) => {
    const d = r.data
    return {
      synthetic: r.created_by === SAMPLE_ACTOR,
      id: r.id,
      type: TYPE_FROM_PLATFORM[str(d.mw__type) ?? ''] ?? 'visit',
      status: STATUS_FROM_PLATFORM[str(d.mw__status) ?? ''] ?? 'pending',
      officerId: officerOf(d.mw__officer),
      ...(str(d.mw__borrower) ? { customerId: str(d.mw__borrower) } : {}),
      ...(str(d.mw__group) ? { groupId: str(d.mw__group) } : {}),
      dueDate: str(d.mw__due_date) ?? '',
      dueTime: str(d.mw__due_time) ?? '09:00',
      title: str(d.mw__title) ?? r.id,
      notes: str(d.mw__notes),
    }
  })

  const visitHistory: VisitRecord[] = visitRecs.map((r) => {
    const d = r.data
    const outcome = OUTCOME_FROM_PLATFORM[str(d.mw__outcome) ?? ''] ?? 'Not available'
    return {
      synthetic: r.created_by === SAMPLE_ACTOR,
      id: r.id,
      customerId: str(d.mw__borrower) ?? '',
      officerId: officerOf(d.mw__officer),
      date: str(d.mw__visit_date) ?? r.created_at.slice(0, 10),
      outcome,
      amountCollected: num(d.mw__amount),
      paymentMode: str(d.mw__mode) as PaymentMode | undefined,
      remarks: str(d.mw__notes) ?? str(d.mw__dispute_reason) ?? '',
      promiseToPay: str(d.mw__ptp_date) ? { date: str(d.mw__ptp_date)!, amount: null } : undefined,
    }
  })

  const currentOfficerId = officers.some((o) => o.id === DEMO_CURRENT_OFFICER) ? DEMO_CURRENT_OFFICER : (officers[0]?.id ?? DEMO_CURRENT_OFFICER)
  return { source: 'platform', currentOfficerId, branches: [branch], officers, groups, customers, tasks, visitHistory, aliases: aliasMap }
}

// ---------- Writes ----------

const resolve = (id: string | undefined) => (id ? (aliases[id] ?? id) : null)
const officerRecord = (code: string) => officerRecordByCode.get(code) ?? null

export function taskToRecord(t: Task): RecordData {
  return {
    mw__title: t.title,
    mw__type: TASK_TYPE_TO_PLATFORM[t.type],
    mw__status: TASK_STATUS_TO_PLATFORM[t.status],
    mw__officer: officerRecord(t.officerId),
    mw__borrower: resolve(t.customerId),
    mw__group: resolve(t.groupId),
    mw__due_date: t.dueDate,
    mw__due_time: t.dueTime,
    mw__notes: t.notes ?? null,
  }
}

export function visitToRecord(v: VisitRecord): RecordData {
  const who = customers.find((c) => c.id === resolve(v.customerId))?.name ?? ''
  const extra = [
    v.paymentStatus && `Payment status: ${v.paymentStatus}`,
    v.promiseToPay?.amount != null && `Promised amount: ₹${v.promiseToPay.amount}`,
    v.customerFeedback && `Customer feedback: ${v.customerFeedback}`,
    v.followUpDate && `Follow-up: ${v.followUpDate}`,
    v.extractedBy && `Entered via ${v.extractedBy === 'ai' ? 'AI-assisted voice report' : v.extractedBy === 'rules' ? 'voice report' : 'manual report'}`,
  ].filter(Boolean)
  const collected = v.outcome === 'Paid' || v.outcome === 'Partially paid'
  return {
    mw__title: `${v.outcome === 'Verification done' ? 'Verification' : 'Collection visit'} – ${who}`,
    mw__borrower: resolve(v.customerId),
    mw__officer: officerRecord(v.officerId),
    mw__visit_date: v.date,
    mw__outcome: OUTCOME_TO_PLATFORM[v.outcome as DemoOutcome],
    ...(collected ? { mw__amount: v.amountCollected, mw__mode: v.paymentMode ?? null } : {}),
    ...(v.promiseToPay?.date ? { mw__ptp_date: v.promiseToPay.date } : {}),
    ...(v.outcome === 'Dispute' ? { mw__dispute_reason: v.remarks } : {}),
    mw__notes: [v.outcome === 'Dispute' ? '' : v.remarks, ...extra].filter(Boolean).join('\n') || null,
  }
}

export const createRecord = async (object: string, data: RecordData) => (await papi<{ record: StoredRecord }>(`/data/${object}`, { body: data })).record.id
export const patchRecord = (object: string, id: string, data: RecordData) => papi(`/data/${object}/${id}`, { method: 'PATCH', body: data })
export const deleteRecord = (object: string, id: string) => papi(`/data/${object}/${id}`, { method: 'DELETE' })

/** Why a write failed, in words a field officer can act on (no api_names or record ids). */
export function syncMessage(e: unknown): string {
  if (!(e instanceof PlatformApiError)) return 'the change could not be saved.'
  if (e.code === 'UNREACHABLE') return 'the platform server is not reachable. Try again when you are back online.'
  if (e.code === 'RECORD_NOT_FOUND') return 'someone deleted this record in the meantime.'
  if (e.code === 'STALE_RECORD') return 'someone else changed this record in the meantime.'
  const first = e.issues[0]?.message
  if (first) return first.endsWith('.') ? first : `${first}.`
  return 'the platform refused the change.'
}
