/**
 * SYNTHETIC DEMO DATA — not real people, loans or addresses.
 * Localities and coordinates are real Bengaluru neighbourhoods. Each point was checked against
 * Mappls World geocoding of its locality (2026-12-21): all within ~1.5 km of the locality centre.
 * House numbers, names and phone numbers are invented.
 * Phone numbers use the 5550 prefix, which is not a valid Indian mobile series.
 * Task dates are generated relative to the current day so the demo always has a "today".
 */
import type { Branch, Customer, GroupMeeting, LoanDetails, Officer, Task, TaskStatus, TaskType, VisitRecord } from '../types'
import { isoDay } from '../utils/date'

const S = { synthetic: true } as const

export const CURRENT_OFFICER_ID = 'FO-01'

export const branches: Branch[] = [
  {
    ...S,
    id: 'BR-JYN',
    code: 'BLR-JYN-01',
    name: 'Jayanagar Branch',
    address: '11th Main Road, Jayanagar 4th Block, Bengaluru 560011',
    location: { lat: 12.93, lng: 77.583 },
  },
]

export const officers: Officer[] = [
  { ...S, id: 'FO-01', name: 'Priya Raman', phone: '+91 5550 100 001', branchId: 'BR-JYN', zone: 'Jayanagar – JP Nagar – BTM', lastReportedLocation: { lat: 12.9268, lng: 77.5868 } },
  { ...S, id: 'FO-02', name: 'Suresh Kumar', phone: '+91 5550 100 002', branchId: 'BR-JYN', zone: 'Banashankari – Uttarahalli', lastReportedLocation: { lat: 12.9172, lng: 77.5571 } },
  { ...S, id: 'FO-03', name: 'Anitha Gowda', phone: '+91 5550 100 003', branchId: 'BR-JYN', zone: 'Basavanagudi – Chamrajpet', lastReportedLocation: { lat: 12.9431, lng: 77.5702 } },
  { ...S, id: 'FO-04', name: 'Mohammed Irfan', phone: '+91 5550 100 004', branchId: 'BR-JYN', zone: 'Wilson Garden – Madiwala', lastReportedLocation: { lat: 12.9462, lng: 77.6012 } },
  { ...S, id: 'FO-05', name: 'Deepa Shetty', phone: '+91 5550 100 005', branchId: 'BR-JYN', zone: 'Bommanahalli – Hulimavu', lastReportedLocation: { lat: 12.8971, lng: 77.6105 } },
]

export const groups: GroupMeeting[] = [
  { ...S, id: 'GRP-01', name: 'Shakti Joint Liability Group', officerId: 'FO-01', branchId: 'BR-JYN', address: 'Community Hall, 5th Block, Jayanagar, Bengaluru 560041', location: { lat: 12.923, lng: 77.585 }, meetingDay: 'Monday', meetingTime: '08:30' },
  { ...S, id: 'GRP-02', name: 'Annapoorna Self-Help Group', officerId: 'FO-02', branchId: 'BR-JYN', address: 'Ward Office Grounds, Padmanabhanagar, Bengaluru 560070', location: { lat: 12.92, lng: 77.56 }, meetingDay: 'Tuesday', meetingTime: '09:00' },
  { ...S, id: 'GRP-03', name: 'Kaveri Mahila Sangha', officerId: 'FO-03', branchId: 'BR-JYN', address: 'Temple Street Hall, Basavanagudi, Bengaluru 560004', location: { lat: 12.944, lng: 77.568 }, meetingDay: 'Wednesday', meetingTime: '08:00' },
  { ...S, id: 'GRP-04', name: 'Noor Women Enterprise Group', officerId: 'FO-04', branchId: 'BR-JYN', address: 'Anganwadi Centre, Wilson Garden, Bengaluru 560027', location: { lat: 12.9515, lng: 77.5952 }, meetingDay: 'Thursday', meetingTime: '09:30' },
  { ...S, id: 'GRP-05', name: 'Pragati Joint Liability Group', officerId: 'FO-05', branchId: 'BR-JYN', address: 'Panchayat Bhavan, Bommanahalli, Bengaluru 560068', location: { lat: 12.9015, lng: 77.6215 }, meetingDay: 'Friday', meetingTime: '09:00' },
]

function loan(
  n: number,
  disbursed: number,
  outstanding: number,
  instalment: number,
  overdue: number,
  dpd: number,
  monthsAgo: number,
  frequency: LoanDetails['frequency'] = 'Weekly',
  product = 'JLG Income Generation Loan',
): LoanDetails {
  return {
    loanId: `LN-JYN-${String(2400 + n)}`,
    product,
    disbursedAmount: disbursed,
    disbursedOn: isoDay(-monthsAgo * 30),
    instalment,
    frequency,
    outstanding,
    overdueAmount: overdue,
    daysPastDue: dpd,
  }
}

type Row = [id: number, name: string, officer: number, group: number, address: string, locality: string, lat: number, lng: number, loan: LoanDetails]

const rows: Row[] = [
  [1, 'Lakshmi Devi', 1, 1, '#14, 2nd Cross, Tilak Nagar', 'Tilak Nagar', 12.9262, 77.596, loan(1, 40000, 21500, 1500, 1500, 6, 7)],
  [2, 'Saraswathi N.', 1, 1, '#88, 9th Block Main Road, Jayanagar', 'Jayanagar 9th Block', 12.9195, 77.592, loan(2, 35000, 12800, 1250, 0, 0, 9)],
  [3, 'Geetha R.', 1, 1, '#5, 15th Cross, JP Nagar 2nd Phase', 'JP Nagar 2nd Phase', 12.9105, 77.589, loan(3, 50000, 38200, 1800, 3600, 12, 4)],
  [4, 'Manjula K.', 1, 1, '#211, Sarakki Main Road', 'Sarakki', 12.904, 77.5765, loan(4, 30000, 17400, 1100, 2200, 15, 6)],
  [5, 'Rukmini S.', 1, 1, '#47, 16th Main, BTM 2nd Stage', 'BTM 2nd Stage', 12.916, 77.61, loan(5, 45000, 30900, 1650, 0, 0, 5)],
  [6, 'Kavitha M.', 1, 1, '#9, 36th Cross, Jayanagar 4th T Block', 'Jayanagar 4th T Block', 12.929, 77.588, loan(6, 25000, 25000, 950, 0, 0, 0, 'Weekly', 'New loan – pending verification')],
  [7, 'Shanthamma', 2, 2, '#63, 2nd Stage, Banashankari', 'Banashankari 2nd Stage', 12.9208, 77.568, loan(7, 40000, 19600, 1500, 0, 0, 7)],
  [8, 'Pushpa L.', 2, 2, '#18, 8th Main, Padmanabhanagar', 'Padmanabhanagar', 12.918, 77.556, loan(8, 30000, 22100, 1100, 3300, 21, 4)],
  [9, 'Nirmala B.', 2, 2, '#102, 1st Stage, Kumaraswamy Layout', 'Kumaraswamy Layout', 12.9085, 77.562, loan(9, 50000, 29800, 1800, 0, 0, 6)],
  [10, 'Savitha H.', 2, 2, '#7, Kalyan Nagar, Uttarahalli', 'Uttarahalli', 12.9065, 77.544, loan(10, 20000, 20000, 800, 0, 0, 0, 'Weekly', 'New loan – pending verification')],
  [11, 'Bhagya T.', 3, 3, '#33, Bull Temple Road, Basavanagudi', 'Basavanagudi', 12.9425, 77.573, loan(11, 40000, 9800, 1500, 0, 0, 11)],
  [12, 'Roopa G.', 3, 3, '#56, 3rd Main, Hanumanthanagar', 'Hanumanthanagar', 12.94, 77.559, loan(12, 35000, 21000, 1250, 0, 0, 5, 'Fortnightly')],
  [13, 'Yashoda P.', 3, 3, '#120, 5th Cross, Girinagar', 'Girinagar', 12.941, 77.541, loan(13, 45000, 33700, 1650, 1650, 8, 4)],
  [14, 'Meena V.', 3, 3, '#4, 2nd Main, Chamrajpet', 'Chamrajpet', 12.958, 77.565, loan(14, 30000, 18900, 1100, 2200, 14, 5)],
  [15, 'Sumithra D.', 4, 4, '#71, 10th Cross, Wilson Garden', 'Wilson Garden', 12.949, 77.599, loan(15, 40000, 26400, 1500, 0, 0, 5)],
  [16, 'Fathima B.', 4, 4, '#19, Siddapura Main Road', 'Siddapura', 12.944, 77.59, loan(16, 35000, 27300, 1250, 3750, 24, 3)],
  [17, 'Jayamma C.', 4, 4, '#240, 1st Cross, Madiwala', 'Madiwala', 12.922, 77.6175, loan(17, 25000, 25000, 950, 0, 0, 0, 'Weekly', 'New loan – pending verification')],
  [18, 'Radha K.', 5, 5, '#38, Bommanahalli Main Road', 'Bommanahalli', 12.9035, 77.624, loan(18, 50000, 31200, 1800, 0, 0, 6)],
  [19, 'Asha P.', 5, 5, '#11, Arekere Gate, Bannerghatta Road', 'Arekere', 12.888, 77.598, loan(19, 40000, 30500, 1500, 3000, 10, 4)],
  [20, 'Vimala R.', 5, 5, '#66, Hulimavu Lake Road', 'Hulimavu', 12.8785, 77.601, loan(20, 30000, 15600, 1100, 0, 0, 7, 'Monthly')],
]

const pad = (n: number) => String(n).padStart(2, '0')

export const customers: Customer[] = rows.map(([n, name, o, g, address, locality, lat, lng, ln]) => ({
  ...S,
  id: `CUS-${pad(n)}`,
  name,
  phone: `+91 5550 2${pad(n)} ${String(300 + n * 7).padStart(3, '0')}`,
  branchId: 'BR-JYN',
  officerId: `FO-${pad(o)}`,
  groupId: `GRP-${pad(g)}`,
  address: `${address}, Bengaluru`,
  locality,
  location: { lat, lng },
  loan: ln,
}))

type TaskRow = [n: number, type: TaskType, status: TaskStatus, officer: number, ref: string, dayOffset: number, time: string, notes?: string]

const TITLES: Record<TaskType, string> = {
  visit: 'Collection visit',
  'group-meeting': 'Group meeting',
  'follow-up': 'Follow-up visit',
  'ptp-follow-up': 'Promise-to-pay follow-up',
  verification: 'Customer verification',
}

const taskRows: TaskRow[] = [
  // FO-01 Priya Raman (demo officer)
  [1, 'visit', 'pending', 1, 'CUS-01', 0, '10:00', 'Weekly instalment due; one instalment overdue.'],
  [2, 'ptp-follow-up', 'pending', 1, 'CUS-03', 0, '11:00', 'Customer promised ₹3,600 by today.'],
  [3, 'visit', 'completed', 1, 'CUS-02', 0, '09:30'],
  [4, 'group-meeting', 'completed', 1, 'GRP-01', 0, '08:30'],
  [5, 'follow-up', 'pending', 1, 'CUS-04', -1, '16:00', 'Missed yesterday; customer was not available.'],
  [6, 'verification', 'pending', 1, 'CUS-06', 0, '14:00', 'Address and KYC verification for new loan.'],
  [7, 'visit', 'pending', 1, 'CUS-05', 0, '15:30'],
  [8, 'follow-up', 'pending', 1, 'CUS-01', 1, '10:00'],
  [9, 'visit', 'completed', 1, 'CUS-06', -2, '11:00'],
  // FO-02 Suresh Kumar
  [10, 'group-meeting', 'completed', 2, 'GRP-02', 0, '09:00'],
  [11, 'visit', 'completed', 2, 'CUS-07', 0, '10:30'],
  [12, 'ptp-follow-up', 'pending', 2, 'CUS-08', -2, '12:00', 'Promise to pay was due two days ago.'],
  [13, 'visit', 'in-progress', 2, 'CUS-09', 0, '12:00'],
  [14, 'verification', 'pending', 2, 'CUS-10', 0, '15:00'],
  [15, 'follow-up', 'pending', 2, 'CUS-07', 3, '11:00'],
  // FO-03 Anitha Gowda
  [16, 'group-meeting', 'completed', 3, 'GRP-03', 0, '08:00'],
  [17, 'visit', 'completed', 3, 'CUS-11', 0, '10:00'],
  [18, 'visit', 'completed', 3, 'CUS-12', 0, '11:30'],
  [19, 'follow-up', 'pending', 3, 'CUS-13', -1, '15:00'],
  [20, 'ptp-follow-up', 'pending', 3, 'CUS-14', 0, '16:00'],
  [21, 'visit', 'rescheduled', 3, 'CUS-12', 2, '10:30', 'Customer travelling; rescheduled at their request.'],
  // FO-04 Mohammed Irfan
  [22, 'group-meeting', 'pending', 4, 'GRP-04', 0, '09:30'],
  [23, 'visit', 'pending', 4, 'CUS-15', 0, '11:00'],
  [24, 'follow-up', 'pending', 4, 'CUS-16', -3, '12:00'],
  [25, 'verification', 'completed', 4, 'CUS-17', 0, '14:30'],
  // FO-05 Deepa Shetty
  [26, 'group-meeting', 'pending', 5, 'GRP-05', 1, '09:00'],
  [27, 'visit', 'completed', 5, 'CUS-18', 0, '10:00'],
  [28, 'ptp-follow-up', 'pending', 5, 'CUS-19', 0, '12:30'],
  [29, 'visit', 'rescheduled', 5, 'CUS-20', 1, '15:00'],
  [30, 'follow-up', 'pending', 5, 'CUS-18', 4, '10:00'],
]

export const tasks: Task[] = taskRows.map(([n, type, status, o, ref, offset, time, notes]) => {
  const isGroup = ref.startsWith('GRP')
  const subject = isGroup ? groups.find((g) => g.id === ref)?.name : customers.find((c) => c.id === ref)?.name
  return {
    ...S,
    id: `TSK-${pad(n)}`,
    type,
    status,
    officerId: `FO-${pad(o)}`,
    ...(isGroup ? { groupId: ref } : { customerId: ref }),
    dueDate: isoDay(offset),
    dueTime: time,
    title: `${TITLES[type]} – ${subject ?? ref}`,
    notes,
  }
})

export const visitHistory: VisitRecord[] = [
  { ...S, id: 'VIS-001', customerId: 'CUS-01', officerId: 'FO-01', date: isoDay(-7), outcome: 'Partially paid', amountCollected: 1000, remarks: 'Paid part of instalment; tailoring orders slow this week.' },
  { ...S, id: 'VIS-002', customerId: 'CUS-01', officerId: 'FO-01', date: isoDay(-14), outcome: 'Paid', amountCollected: 1500, remarks: 'Full instalment paid.' },
  { ...S, id: 'VIS-003', customerId: 'CUS-02', officerId: 'FO-01', date: isoDay(0), outcome: 'Paid', amountCollected: 1250, remarks: 'Paid at group meeting.' },
  { ...S, id: 'VIS-004', customerId: 'CUS-03', officerId: 'FO-01', date: isoDay(-5), outcome: 'Promise to pay', amountCollected: 0, remarks: 'Promised to clear arrears after vegetable stall sales.' },
  { ...S, id: 'VIS-005', customerId: 'CUS-04', officerId: 'FO-01', date: isoDay(-1), outcome: 'Not available', amountCollected: 0, remarks: 'House locked; neighbour said customer at hospital.' },
  { ...S, id: 'VIS-006', customerId: 'CUS-06', officerId: 'FO-01', date: isoDay(-2), outcome: 'Verification done', amountCollected: 0, remarks: 'Pre-disbursement visit; business premises seen.' },
  { ...S, id: 'VIS-007', customerId: 'CUS-07', officerId: 'FO-02', date: isoDay(0), outcome: 'Paid', amountCollected: 1500, remarks: 'Full instalment.' },
  { ...S, id: 'VIS-008', customerId: 'CUS-08', officerId: 'FO-02', date: isoDay(-9), outcome: 'Promise to pay', amountCollected: 0, remarks: 'Promised payment within one week.' },
  { ...S, id: 'VIS-009', customerId: 'CUS-11', officerId: 'FO-03', date: isoDay(0), outcome: 'Paid', amountCollected: 1500, remarks: 'Paid; interested in top-up loan.' },
  { ...S, id: 'VIS-010', customerId: 'CUS-12', officerId: 'FO-03', date: isoDay(0), outcome: 'Paid', amountCollected: 1250, remarks: 'Paid.' },
  { ...S, id: 'VIS-011', customerId: 'CUS-16', officerId: 'FO-04', date: isoDay(-10), outcome: 'Partially paid', amountCollected: 500, remarks: 'Shop closed for renovation.' },
  { ...S, id: 'VIS-012', customerId: 'CUS-18', officerId: 'FO-05', date: isoDay(0), outcome: 'Paid', amountCollected: 1800, remarks: 'Paid via group leader.' },
]
