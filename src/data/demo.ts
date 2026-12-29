/**
 * The field app's data: branch, officers, groups, customers, tasks and visit history.
 *
 * Two sources fill it:
 *  - **platform** (normal): records of the BFSI Field Collection template, loaded from the MITHRA
 *    platform API by <FieldDataProvider> before the field screens render (see platformFieldData.ts);
 *  - **demo** (fallback): the built-in synthetic dataset in shared/demoData.ts, used when the platform
 *    is not reachable or the template is not installed yet.
 *
 * The exports are ES-module live bindings: applyFieldData() replaces them, and every importer sees the
 * new values on its next render. Screens re-render through FieldDataProvider's version (useFieldData).
 */
import { BORROWER_ROWS, DEMO_BRANCH, DEMO_CURRENT_OFFICER, demoLoanId, GROUP_ROWS, OFFICER_ROWS, pad2, TASK_ROWS, TASK_TITLES, VISIT_ROWS } from '../../shared/demoData.ts'
import type { Branch, Customer, GroupMeeting, Officer, Task, VisitRecord } from '../types'
import { isoDay } from '../utils/date'

export type FieldDataSource = 'platform' | 'cached' | 'demo'

export type FieldData = {
  source: FieldDataSource
  currentOfficerId: string
  branches: Branch[]
  officers: Officer[]
  groups: GroupMeeting[]
  customers: Customer[]
  tasks: Task[]
  visitHistory: VisitRecord[]
  /** Built-in demo ids (CUS-03, GRP-01…) → platform record ids, so data saved on this device before still resolves. */
  aliases: Record<string, string>
}

const phoneText = (p: string) => p.replace(/^\+91(\d{4})(\d{3})(\d{3})$/, '+91 $1 $2 $3')

/** No microfinance records: what a signed-in organisation without that module (or without its data yet) has. */
export function emptyFieldData(): FieldData {
  return { source: 'platform', currentOfficerId: '', branches: [], officers: [], groups: [], customers: [], tasks: [], visitHistory: [], aliases: {} }
}

/** The built-in synthetic dataset as field-app records. */
export function buildDemoData(): FieldData {
  const officerId = (n: number) => `FO-${pad2(n)}`
  const branch: Branch = { synthetic: true, ...DEMO_BRANCH }
  const officers: Officer[] = OFFICER_ROWS.map(([code, name, phone, zone, lat, lng]) => ({ synthetic: true, id: code, name, phone: phoneText(phone), branchId: branch.id, zone, lastReportedLocation: { lat, lng } }))
  const groups: GroupMeeting[] = GROUP_ROWS.map(([n, name, o, day, time, lat, lng, address]) => ({ synthetic: true, id: `GRP-${pad2(n)}`, name, officerId: officerId(o), branchId: branch.id, address, location: { lat, lng }, meetingDay: day, meetingTime: time }))
  const customers: Customer[] = BORROWER_ROWS.map(([n, name, o, g, street, locality, lat, lng, l]) => ({
    synthetic: true,
    id: `CUS-${pad2(n)}`,
    name,
    phone: `+91 5550 2${pad2(n)} ${String(300 + n * 7).padStart(3, '0')}`,
    branchId: branch.id,
    officerId: officerId(o),
    groupId: `GRP-${pad2(g)}`,
    address: `${street}, Bengaluru`,
    locality,
    location: { lat, lng },
    loan: { loanId: demoLoanId(n), product: l.product, disbursedAmount: l.disbursed, disbursedOn: isoDay(-l.monthsAgo * 30), instalment: l.instalment, frequency: l.frequency, outstanding: l.outstanding, overdueAmount: l.overdue, daysPastDue: l.dpd },
  }))
  const subjectName = (ref: string) => (ref.startsWith('g') ? groups[Number(ref.slice(1)) - 1]?.name : customers[Number(ref.slice(1)) - 1]?.name) ?? ref
  const tasks: Task[] = TASK_ROWS.map(([n, type, status, o, ref, offset, time, notes]) => ({
    synthetic: true,
    id: `TSK-${pad2(n)}`,
    type,
    status,
    officerId: officerId(o),
    ...(ref.startsWith('g') ? { groupId: `GRP-${pad2(Number(ref.slice(1)))}` } : { customerId: `CUS-${pad2(Number(ref.slice(1)))}` }),
    dueDate: isoDay(offset),
    dueTime: time,
    title: `${TASK_TITLES[type]} – ${subjectName(ref)}`,
    notes,
  }))
  const visitHistory: VisitRecord[] = VISIT_ROWS.map(([n, b, o, offset, outcome, amount, mode, remarks, ptp]) => ({
    synthetic: true,
    id: `VIS-${String(n).padStart(3, '0')}`,
    customerId: `CUS-${pad2(b)}`,
    officerId: officerId(o),
    date: isoDay(offset),
    outcome,
    amountCollected: amount,
    paymentMode: mode,
    remarks: remarks ?? '',
    promiseToPay: ptp !== undefined ? { date: isoDay(ptp), amount: null } : undefined,
  }))
  return { source: 'demo', currentOfficerId: DEMO_CURRENT_OFFICER, branches: [branch], officers, groups, customers, tasks, visitHistory, aliases: {} }
}

export let dataSource: FieldDataSource = 'demo'
export let CURRENT_OFFICER_ID = DEMO_CURRENT_OFFICER
export let branches: Branch[] = []
export let officers: Officer[] = []
export let groups: GroupMeeting[] = []
export let customers: Customer[] = []
export let tasks: Task[] = []
export let visitHistory: VisitRecord[] = []
export let aliases: Record<string, string> = {}

export function applyFieldData(d: FieldData) {
  dataSource = d.source
  CURRENT_OFFICER_ID = d.currentOfficerId
  branches = d.branches
  officers = d.officers
  groups = d.groups
  customers = d.customers
  tasks = d.tasks
  visitHistory = d.visitHistory
  aliases = d.aliases
}

applyFieldData(buildDemoData())
