export type LatLng = { lat: number; lng: number }

/** true for synthetic demo records (built-in data or the template's sample records), so the UI can label them. */
type Synthetic = { synthetic: boolean }

export type Branch = Synthetic & {
  id: string
  name: string
  code: string
  address: string
  location: LatLng
}

export type Officer = Synthetic & {
  id: string
  name: string
  phone: string
  branchId: string
  zone: string
  /** Simulated last reported position. Not live GPS. */
  lastReportedLocation: LatLng
}

export type LoanDetails = {
  loanId: string
  product: string
  disbursedAmount: number
  disbursedOn: string
  instalment: number
  frequency: 'Weekly' | 'Fortnightly' | 'Monthly'
  outstanding: number
  overdueAmount: number
  daysPastDue: number
}

export type Customer = Synthetic & {
  id: string
  name: string
  phone: string
  branchId: string
  officerId: string
  groupId: string
  address: string
  locality: string
  location: LatLng
  loan: LoanDetails
}

export type GroupMeeting = Synthetic & {
  id: string
  name: string
  officerId: string
  branchId: string
  address: string
  location: LatLng
  meetingDay: string
  meetingTime: string
}

export type TaskType = 'visit' | 'group-meeting' | 'follow-up' | 'ptp-follow-up' | 'verification'
export type TaskStatus = 'pending' | 'in-progress' | 'completed' | 'rescheduled'

export type Task = Synthetic & {
  id: string
  type: TaskType
  status: TaskStatus
  officerId: string
  customerId?: string
  groupId?: string
  /** A prospective customer (sourcing lead) this task is about. */
  leadId?: string
  /** YYYY-MM-DD (local) */
  dueDate: string
  /** HH:mm */
  dueTime: string
  title: string
  notes?: string
}

/** Status shown on the map / customer profile, derived from tasks. */
export type VisitStatus = 'pending' | 'completed' | 'overdue' | 'none'

export type VisitOutcome = 'Paid' | 'Partially paid' | 'Promise to pay' | 'Not available' | 'Verification done' | 'Dispute'
export type PaymentMode = 'Cash' | 'UPI'
export type PaymentStatus = 'Paid in full' | 'Partly paid' | 'Not paid' | 'Not applicable'

export type VisitRecord = {
  id: string
  customerId: string
  officerId: string
  date: string
  outcome: VisitOutcome
  amountCollected: number
  remarks: string
  /** true for synthetic demo history; false for reports recorded by an officer. */
  synthetic: boolean
  paymentStatus?: PaymentStatus
  paymentMode?: PaymentMode
  promiseToPay?: { date: string; amount: number | null }
  customerFeedback?: string
  followUpDate?: string
  /** How the structured fields were produced before the officer confirmed them. */
  extractedBy?: 'ai' | 'rules' | 'manual'
}

/** Sourcing pipeline. `applied`: onboarding application submitted, awaiting verification and branch approval. */
export type LeadStage = 'new' | 'contacted' | 'interested' | 'applied' | 'dropped'
export type LeadSource = 'customer-referral' | 'group-referral' | 'canvassing' | 'walk-in' | 'camp'
/** How the lead's location was captured. */
export type LocationMethod = 'device' | 'search' | 'map' | 'demo'

export type Lead = {
  id: string
  /** true for seeded demo leads; false for leads captured on this device. */
  synthetic: boolean
  name: string
  phone: string
  officerId: string
  branchId: string
  source: LeadSource
  /** Customer id when referred by an existing customer. */
  referredBy?: string
  location: LatLng
  address: string
  locality: string
  locationMethod: LocationMethod
  /** India Post DIGIPIN of the location, from Mappls reverse geocoding. */
  digipin?: string
  stage: LeadStage
  /** YYYY-MM-DD */
  createdOn: string
  updatedOn: string
  occupation?: string
  /** Rough loan amount the person mentioned (₹). */
  loanInterest?: number
  notes?: string
  dropReason?: string
  application?: LeadApplication
}

export type IdDocument = 'Aadhaar' | 'Voter ID' | 'PAN' | 'Ration card' | 'Driving licence' | 'Passport'

export type LeadApplication = {
  submittedOn: string
  dateOfBirth: string
  occupation: string
  monthlyHouseholdIncome: number
  existingMonthlyRepayments: number
  groupId: string
  /** Road time from the applicant's home to the group meeting point (Mappls Matrix), when it was available. */
  groupTravel?: { durationS: number; distanceM: number }
  loan: { product: string; amount: number; tenureMonths: number; frequency: LoanDetails['frequency']; purpose: string }
  /** Only which documents the officer saw — never document numbers. */
  kyc: { idProof: IdDocument; addressProof: IdDocument; originalsSeen: boolean }
  consents: { creditBureau: boolean; dataUse: boolean }
  /** Points the officer acknowledged before submitting (eligibility warnings, possible duplicates). */
  acknowledged: string[]
  verificationTaskId?: string
}
