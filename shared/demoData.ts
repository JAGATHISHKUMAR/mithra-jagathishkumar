/**
 * SYNTHETIC DEMO DATA — not real people, loans or addresses. One source for both:
 *  - the BFSI Field Collection template's sample records (server), and
 *  - the field app's built-in fallback data when the platform is not reachable (browser).
 * Localities and coordinates are real Bengaluru neighbourhoods. Each point was checked against
 * Mappls World geocoding of its locality (2026-12-21): all within ~1.5 km of the locality centre.
 * House numbers, names and phone numbers are invented. Phone numbers use the 5550 prefix,
 * which is not a valid Indian mobile series. Dates are day offsets from "today".
 */

export const DEMO_BRANCH = {
  id: 'BR-JYN',
  code: 'BLR-JYN-01',
  name: 'Jayanagar Branch',
  address: '11th Main Road, Jayanagar 4th Block, Bengaluru 560011',
  location: { lat: 12.93, lng: 77.583 },
}

/** The officer the field app opens as. */
export const DEMO_CURRENT_OFFICER = 'FO-01'

// [code, name, phone, zone, lat, lng] — position is simulated, not live GPS.
export const OFFICER_ROWS: [string, string, string, string, number, number][] = [
  ['FO-01', 'Priya Raman', '+915550100001', 'Jayanagar – JP Nagar – BTM', 12.9268, 77.5868],
  ['FO-02', 'Suresh Kumar', '+915550100002', 'Banashankari – Uttarahalli', 12.9172, 77.5571],
  ['FO-03', 'Anitha Gowda', '+915550100003', 'Basavanagudi – Chamrajpet', 12.9431, 77.5702],
  ['FO-04', 'Mohammed Irfan', '+915550100004', 'Wilson Garden – Madiwala', 12.9462, 77.6012],
  ['FO-05', 'Deepa Shetty', '+915550100005', 'Bommanahalli – Hulimavu', 12.8971, 77.6105],
]

// [n, name, officer n, meeting day, time, lat, lng, address]
export const GROUP_ROWS: [number, string, number, string, string, number, number, string][] = [
  [1, 'Shakti Joint Liability Group', 1, 'Monday', '08:30', 12.923, 77.585, 'Community Hall, 5th Block, Jayanagar, Bengaluru 560041'],
  [2, 'Annapoorna Self-Help Group', 2, 'Tuesday', '09:00', 12.92, 77.56, 'Ward Office Grounds, Padmanabhanagar, Bengaluru 560070'],
  [3, 'Kaveri Mahila Sangha', 3, 'Wednesday', '08:00', 12.944, 77.568, 'Temple Street Hall, Basavanagudi, Bengaluru 560004'],
  [4, 'Noor Women Enterprise Group', 4, 'Thursday', '09:30', 12.9515, 77.5952, 'Anganwadi Centre, Wilson Garden, Bengaluru 560027'],
  [5, 'Pragati Joint Liability Group', 5, 'Friday', '09:00', 12.9015, 77.6215, 'Panchayat Bhavan, Bommanahalli, Bengaluru 560068'],
]

export type Frequency = 'Weekly' | 'Fortnightly' | 'Monthly'
export type DemoLoan = { disbursed: number; outstanding: number; instalment: number; overdue: number; dpd: number; monthsAgo: number; frequency: Frequency; product: string }
const loan = (disbursed: number, outstanding: number, instalment: number, overdue: number, dpd: number, monthsAgo: number, frequency: Frequency = 'Weekly', product = 'JLG Income Generation Loan'): DemoLoan =>
  ({ disbursed, outstanding, instalment, overdue, dpd, monthsAgo, frequency, product })
const NEW = 'New loan – pending verification'

// [n, name, officer n, group n, street address, locality, lat, lng, loan]
export const BORROWER_ROWS: [number, string, number, number, string, string, number, number, DemoLoan][] = [
  [1, 'Lakshmi Devi', 1, 1, '#14, 2nd Cross, Tilak Nagar', 'Tilak Nagar', 12.9262, 77.596, loan(40000, 21500, 1500, 1500, 6, 7)],
  [2, 'Saraswathi N.', 1, 1, '#88, 9th Block Main Road, Jayanagar', 'Jayanagar 9th Block', 12.9195, 77.592, loan(35000, 12800, 1250, 0, 0, 9)],
  [3, 'Geetha R.', 1, 1, '#5, 15th Cross, JP Nagar 2nd Phase', 'JP Nagar 2nd Phase', 12.9105, 77.589, loan(50000, 38200, 1800, 3600, 12, 4)],
  [4, 'Manjula K.', 1, 1, '#211, Sarakki Main Road', 'Sarakki', 12.904, 77.5765, loan(30000, 17400, 1100, 2200, 15, 6)],
  [5, 'Rukmini S.', 1, 1, '#47, 16th Main, BTM 2nd Stage', 'BTM 2nd Stage', 12.916, 77.61, loan(45000, 30900, 1650, 0, 0, 5)],
  [6, 'Kavitha M.', 1, 1, '#9, 36th Cross, Jayanagar 4th T Block', 'Jayanagar 4th T Block', 12.929, 77.588, loan(25000, 25000, 950, 0, 0, 0, 'Weekly', NEW)],
  [7, 'Shanthamma', 2, 2, '#63, 2nd Stage, Banashankari', 'Banashankari 2nd Stage', 12.9208, 77.568, loan(40000, 19600, 1500, 0, 0, 7)],
  [8, 'Pushpa L.', 2, 2, '#18, 8th Main, Padmanabhanagar', 'Padmanabhanagar', 12.918, 77.556, loan(30000, 22100, 1100, 3300, 21, 4)],
  [9, 'Nirmala B.', 2, 2, '#102, 1st Stage, Kumaraswamy Layout', 'Kumaraswamy Layout', 12.9085, 77.562, loan(50000, 29800, 1800, 0, 0, 6)],
  [10, 'Savitha H.', 2, 2, '#7, Kalyan Nagar, Uttarahalli', 'Uttarahalli', 12.9065, 77.544, loan(20000, 20000, 800, 0, 0, 0, 'Weekly', NEW)],
  [11, 'Bhagya T.', 3, 3, '#33, Bull Temple Road, Basavanagudi', 'Basavanagudi', 12.9425, 77.573, loan(40000, 9800, 1500, 0, 0, 11)],
  [12, 'Roopa G.', 3, 3, '#56, 3rd Main, Hanumanthanagar', 'Hanumanthanagar', 12.94, 77.559, loan(35000, 21000, 1250, 0, 0, 5, 'Fortnightly')],
  [13, 'Yashoda P.', 3, 3, '#120, 5th Cross, Girinagar', 'Girinagar', 12.941, 77.541, loan(45000, 33700, 1650, 1650, 8, 4)],
  [14, 'Meena V.', 3, 3, '#4, 2nd Main, Chamrajpet', 'Chamrajpet', 12.958, 77.565, loan(30000, 18900, 1100, 2200, 14, 5)],
  [15, 'Sumithra D.', 4, 4, '#71, 10th Cross, Wilson Garden', 'Wilson Garden', 12.949, 77.599, loan(40000, 26400, 1500, 0, 0, 5)],
  [16, 'Fathima B.', 4, 4, '#19, Siddapura Main Road', 'Siddapura', 12.944, 77.59, loan(35000, 27300, 1250, 3750, 24, 3)],
  [17, 'Jayamma C.', 4, 4, '#240, 1st Cross, Madiwala', 'Madiwala', 12.922, 77.6175, loan(25000, 25000, 950, 0, 0, 0, 'Weekly', NEW)],
  [18, 'Radha K.', 5, 5, '#38, Bommanahalli Main Road', 'Bommanahalli', 12.9035, 77.624, loan(50000, 31200, 1800, 0, 0, 6)],
  [19, 'Asha P.', 5, 5, '#11, Arekere Gate, Bannerghatta Road', 'Arekere', 12.888, 77.598, loan(40000, 30500, 1500, 3000, 10, 4)],
  [20, 'Vimala R.', 5, 5, '#66, Hulimavu Lake Road', 'Hulimavu', 12.8785, 77.601, loan(30000, 15600, 1100, 0, 0, 7, 'Monthly')],
]

export const pad2 = (n: number) => String(n).padStart(2, '0')
export const demoPhone = (n: number) => `+9155502${pad2(n)}${String(300 + n * 7).padStart(3, '0')}`
export const demoLoanId = (n: number) => `LN-JYN-${2400 + n}`
export const repaymentStatus = (l: DemoLoan) => (l.product === NEW ? 'New loan' : l.overdue > 0 ? 'Overdue' : 'Regular')

export type DemoTaskType = 'visit' | 'group-meeting' | 'follow-up' | 'ptp-follow-up' | 'verification'
export type DemoTaskStatus = 'pending' | 'in-progress' | 'completed' | 'rescheduled'
export const TASK_TITLES: Record<DemoTaskType, string> = {
  visit: 'Collection visit',
  'group-meeting': 'Group meeting',
  'follow-up': 'Follow-up visit',
  'ptp-follow-up': 'Promise-to-pay follow-up',
  verification: 'Customer verification',
}

// [n, type, status, officer n, subject ("b<n>" borrower | "g<n>" group), day offset, time, notes]
export const TASK_ROWS: [number, DemoTaskType, DemoTaskStatus, number, string, number, string, string?][] = [
  // FO-01 Priya Raman (demo officer)
  [1, 'visit', 'pending', 1, 'b1', 0, '10:00', 'Weekly instalment due; one instalment overdue.'],
  [2, 'ptp-follow-up', 'pending', 1, 'b3', 0, '11:00', 'Customer promised ₹3,600 by today.'],
  [3, 'visit', 'completed', 1, 'b2', 0, '09:30'],
  [4, 'group-meeting', 'completed', 1, 'g1', 0, '08:30'],
  [5, 'follow-up', 'pending', 1, 'b4', -1, '16:00', 'Missed yesterday; customer was not available.'],
  [6, 'verification', 'pending', 1, 'b6', 0, '14:00', 'Address and KYC verification for new loan.'],
  [7, 'visit', 'pending', 1, 'b5', 0, '15:30'],
  [8, 'follow-up', 'pending', 1, 'b1', 1, '10:00'],
  [9, 'visit', 'completed', 1, 'b6', -2, '11:00'],
  // FO-02 Suresh Kumar
  [10, 'group-meeting', 'completed', 2, 'g2', 0, '09:00'],
  [11, 'visit', 'completed', 2, 'b7', 0, '10:30'],
  [12, 'ptp-follow-up', 'pending', 2, 'b8', -2, '12:00', 'Promise to pay was due two days ago.'],
  [13, 'visit', 'in-progress', 2, 'b9', 0, '12:00'],
  [14, 'verification', 'pending', 2, 'b10', 0, '15:00'],
  [15, 'follow-up', 'pending', 2, 'b7', 3, '11:00'],
  // FO-03 Anitha Gowda
  [16, 'group-meeting', 'completed', 3, 'g3', 0, '08:00'],
  [17, 'visit', 'completed', 3, 'b11', 0, '10:00'],
  [18, 'visit', 'completed', 3, 'b12', 0, '11:30'],
  [19, 'follow-up', 'pending', 3, 'b13', -1, '15:00'],
  [20, 'ptp-follow-up', 'pending', 3, 'b14', 0, '16:00'],
  [21, 'visit', 'rescheduled', 3, 'b12', 2, '10:30', 'Customer travelling; rescheduled at their request.'],
  // FO-04 Mohammed Irfan
  [22, 'group-meeting', 'pending', 4, 'g4', 0, '09:30'],
  [23, 'visit', 'pending', 4, 'b15', 0, '11:00'],
  [24, 'follow-up', 'pending', 4, 'b16', -3, '12:00'],
  [25, 'verification', 'completed', 4, 'b17', 0, '14:30'],
  // FO-05 Deepa Shetty
  [26, 'group-meeting', 'pending', 5, 'g5', 1, '09:00'],
  [27, 'visit', 'completed', 5, 'b18', 0, '10:00'],
  [28, 'ptp-follow-up', 'pending', 5, 'b19', 0, '12:30'],
  [29, 'visit', 'rescheduled', 5, 'b20', 1, '15:00'],
  [30, 'follow-up', 'pending', 5, 'b18', 4, '10:00'],
]

export type DemoOutcome = 'Paid' | 'Partially paid' | 'Promise to pay' | 'Not available' | 'Verification done' | 'Dispute'
// [n, borrower n, officer n, day offset, outcome, amount, payment mode, remarks, promised-date offset]
export const VISIT_ROWS: [number, number, number, number, DemoOutcome, number, ('Cash' | 'UPI')?, string?, number?][] = [
  [1, 1, 1, -7, 'Partially paid', 1000, 'Cash', 'Paid part of instalment; tailoring orders slow this week.'],
  [2, 1, 1, -14, 'Paid', 1500, 'Cash', 'Full instalment paid.'],
  [3, 2, 1, 0, 'Paid', 1250, 'UPI', 'Paid at group meeting.'],
  [4, 3, 1, -5, 'Promise to pay', 0, undefined, 'Promised to clear arrears after vegetable stall sales.', 0],
  [5, 4, 1, -1, 'Not available', 0, undefined, 'House locked; neighbour said customer at hospital.'],
  [6, 6, 1, -2, 'Verification done', 0, undefined, 'Pre-disbursement visit; business premises seen.'],
  [7, 7, 2, 0, 'Paid', 1500, 'Cash', 'Full instalment.'],
  [8, 8, 2, -9, 'Promise to pay', 0, undefined, 'Promised payment within one week.', -2],
  [9, 11, 3, 0, 'Paid', 1500, 'UPI', 'Paid; interested in top-up loan.'],
  [10, 12, 3, 0, 'Paid', 1250, 'Cash', 'Paid.'],
  [11, 16, 4, -10, 'Partially paid', 500, 'Cash', 'Shop closed for renovation.'],
  [12, 18, 5, 0, 'Paid', 1800, 'UPI', 'Paid via group leader.'],
  [13, 16, 4, -3, 'Dispute', 0, undefined, 'Says the last instalment was paid in cash and wants the receipt checked.'],
]

/** Field app outcome ↔ platform visit outcome picklist value. */
export const OUTCOME_TO_PLATFORM: Record<DemoOutcome, string> = {
  Paid: 'Collected',
  'Partially paid': 'Partial',
  'Promise to pay': 'Promise to pay',
  'Not available': 'Not met',
  'Verification done': 'Verification done',
  Dispute: 'Dispute',
}
export const TASK_TYPE_TO_PLATFORM: Record<DemoTaskType, string> = {
  visit: 'Visit',
  'group-meeting': 'Group meeting',
  'follow-up': 'Follow-up',
  'ptp-follow-up': 'PTP follow-up',
  verification: 'Verification',
}
export const TASK_STATUS_TO_PLATFORM: Record<DemoTaskStatus, string> = {
  pending: 'Pending',
  'in-progress': 'In progress',
  completed: 'Completed',
  rescheduled: 'Rescheduled',
}
export const invert = <K extends string>(m: Record<K, string>) => Object.fromEntries(Object.entries(m).map(([k, v]) => [v, k])) as Record<string, K>
