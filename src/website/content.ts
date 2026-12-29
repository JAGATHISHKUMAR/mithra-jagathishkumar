/**
 * What the website says about each industry. One entry per industry module (server/platform/templates.ts), and
 * nothing the module does not do: tests/website.test.mjs checks the ids, the work steps and the approval steps.
 */
export type UseCase = {
  /** The page address: /use-cases/<slug>. */
  slug: string
  /** The industry module this describes; the sign-up form starts with it chosen. */
  module: string
  name: string
  /** For the row of industries on a use case page. */
  short: string
  who: string
  headline: string
  lead: string
  /** The steps the module's own workflow moves work through, in order (its state labels). */
  flowTitle: string
  flow: string[]
  flowNote: string
  records: { title: string; text: string }[]
  rules: { title: string; text: string }[]
}

export const USE_CASES: UseCase[] = [
  {
    slug: 'microfinance-collections',
    module: 'bfsi-field-collection',
    name: 'Microfinance and collections',
    short: 'Microfinance',
    who: 'Microfinance, NBFCs, banking',
    headline: 'Every promise to pay gets its follow-up.',
    lead: 'Officers see today’s borrowers and group meetings. Each visit ends in a clear outcome, and a promise to pay becomes a task on the promised date.',
    flowTitle: 'How a waiver is decided',
    flow: ['Draft', 'Waiting for approval', 'Approved'],
    flowNote: 'The branch manager reviews every waiver. Above ₹10,000, head office approves it too.',
    records: [
      { title: 'Borrowers and groups', text: 'Loan, instalment, overdue amount and days past due, with the home or meeting place on the map.' },
      { title: 'Collection visits', text: 'Collected, partial, promise to pay, not met or dispute, with the amount and payment mode.' },
      { title: 'Field tasks', text: 'Visits, group meetings, follow-ups and home verifications, each with an officer and a due date.' },
    ],
    rules: [
      { title: 'A promise needs a date', text: 'A promise to pay cannot be saved without one, and the follow-up is planned for that day.' },
      { title: 'A collection needs an amount', text: 'Money collected is recorded with how much and how it was paid.' },
      { title: 'Problem areas stand out', text: 'Heatmaps show where overdue borrowers and overdue amounts gather.' },
    ],
  },
  {
    slug: 'fmcg-distribution',
    module: 'fmcg-distribution',
    name: 'FMCG distribution',
    short: 'FMCG',
    who: 'Consumer goods, distributors',
    headline: 'Orders from the outlet, approved the same way every time.',
    lead: 'Salespeople work their beat and take orders at the shop. Small orders confirm at once; big ones and deep discounts go to the right manager.',
    flowTitle: 'How an order moves',
    flow: ['Draft', 'Waiting for approval', 'Confirmed', 'Dispatched', 'Delivered'],
    flowNote: 'Orders up to ₹50,000 with at most 5% discount skip approval. Above ₹2,00,000, head office approves too.',
    records: [
      { title: 'Outlets', text: 'Kiranas, supermarkets and medical stores on a sales beat, each with a health colour.' },
      { title: 'Sales orders', text: 'Taken at the outlet, with the value, the discount and where the order has reached.' },
      { title: 'The field team', text: 'Who covers which outlets, and what each person has open today.' },
    ],
    rules: [
      { title: 'Discounts have a ceiling', text: 'Anything above 20% is refused when the order is entered.' },
      { title: 'Drafts are not forgotten', text: 'An order left in draft brings a reminder every morning.' },
      { title: 'Weak areas stand out', text: 'A heatmap shows where the red outlets are.' },
    ],
  },
  {
    slug: 'field-service',
    module: 'field-service',
    name: 'Field service and maintenance',
    short: 'Field service',
    who: 'HVAC, lifts, power, ATMs, equipment makers',
    headline: 'From breakdown call to customer sign-off.',
    lead: 'Every asset under warranty or AMC, every work order on it, and one clear path from assigned to closed.',
    flowTitle: 'How a work order moves',
    flow: ['New', 'Assigned', 'In progress', 'Waiting for parts approval', 'Resolved', 'Closed'],
    flowNote: 'Parts above ₹10,000 need the service manager’s approval before the job counts as resolved.',
    records: [
      { title: 'Assets', text: 'Chillers, DG sets, lifts and ATMs, with their site and the customer they belong to.' },
      { title: 'Work orders', text: 'Breakdowns, preventive maintenance and installations, with a priority and a technician.' },
      { title: 'Customers', text: 'Contacts and the account manager, from prospect to active.' },
    ],
    rules: [
      { title: 'P1 means a breakdown', text: 'Only a breakdown can carry the top priority, and it is flagged at once.' },
      { title: 'Escalate in one tap', text: 'Managers can raise an open job to P1 with a button.' },
      { title: 'Trouble spots stand out', text: 'A heatmap shows where P1 breakdowns happen.' },
    ],
  },
  {
    slug: 'last-mile-delivery',
    module: 'last-mile-delivery',
    name: 'Last-mile delivery',
    short: 'Delivery',
    who: 'E-commerce, courier, logistics',
    headline: 'Every parcel accounted for, delivered or not.',
    lead: 'Riders see their parcels for the day. Each one ends with the receiver’s name, or a failed attempt and the reason for it.',
    flowTitle: 'How a delivery moves',
    flow: ['At hub', 'Out for delivery', 'Delivered'],
    flowNote: 'A failed attempt needs a reason. Returning a parcel to the hub needs the hub manager’s approval.',
    records: [
      { title: 'Deliveries', text: 'Customer, time slot, cash on delivery, attempts and proof of delivery.' },
      { title: 'Hubs', text: 'Where riders start from and bring returns back to.' },
      { title: 'Customers', text: 'The businesses you deliver for, with their contacts.' },
    ],
    rules: [
      { title: 'Reasons are recorded', text: 'Each failed attempt keeps its reason on the parcel.' },
      { title: 'Cash is followed up', text: 'A cash-on-delivery parcel reminds the rider to deposit the money.' },
      { title: 'Difficult areas stand out', text: 'A heatmap shows where deliveries fail.' },
    ],
  },
  {
    slug: 'inspection-audit',
    module: 'inspection-audit',
    name: 'Inspection and audit',
    short: 'Inspection',
    who: 'Retail, food safety, telecom, facilities',
    headline: 'A failed check stays open until the fix is verified.',
    lead: 'Scored inspections at any site. One critical failure fails the inspection, and the corrective action closes only when a manager confirms the fix.',
    flowTitle: 'How a failed inspection closes',
    flow: ['Draft', 'Corrective action open', 'Fix being verified', 'Closed'],
    flowNote: 'An inspection that passes is reviewed before it closes.',
    records: [
      { title: 'Sites', text: 'Shops, kitchens, towers, warehouses: any place that gets inspected, on the map.' },
      { title: 'Inspections', text: 'The score, critical failures, the result and the evidence.' },
      { title: 'Corrective actions', text: 'What must be fixed and by when, kept with the inspection that found it.' },
    ],
    rules: [
      { title: 'Critical means fail', text: 'Ticking a critical failure sets the result to Fail, whatever the score.' },
      { title: 'A pass needs 70%', text: 'A lower score cannot be saved as a pass.' },
      { title: 'Failures need a date', text: 'No failed inspection is saved without a due date for the fix.' },
    ],
  },
  {
    slug: 'pharma-field-force',
    module: 'pharma-field-force',
    name: 'Pharma field force',
    short: 'Pharma',
    who: 'Pharmaceuticals, medical devices',
    headline: 'Samples with a clean trail, from request to receipt.',
    lead: 'Representatives work their doctors and chemists by visit class. Every sample request is approved, dispatched and acknowledged.',
    flowTitle: 'How a sample request moves',
    flow: ['Draft', 'Waiting for approval', 'Approved', 'Dispatched', 'Received by doctor'],
    flowNote: 'The area manager approves every request. Compliance also approves samples worth more than ₹5,000.',
    records: [
      { title: 'Doctors and chemists', text: 'Who to call on, their visit class and where they practise.' },
      { title: 'Sample requests', text: 'Product, quantity and value, with every decision on record.' },
      { title: 'The field team', text: 'Representatives and what each has open.' },
    ],
    rules: [
      { title: 'Every sample is approved', text: 'No request reaches dispatch without the area manager.' },
      { title: 'High value is flagged', text: 'Costly requests are marked for compliance as they come in.' },
      { title: 'Receipt closes it', text: 'The doctor’s acknowledgement fills in the date and closes the request.' },
    ],
  },
  {
    slug: 'security-services',
    module: 'security-services',
    name: 'Security and facility services',
    short: 'Security',
    who: 'Manned guarding, facility management',
    headline: 'No serious incident closes before the client knows.',
    lead: 'Guards report from the post. A supervisor acknowledges every incident, and the serious ones need sign-off to close.',
    flowTitle: 'How an incident moves',
    flow: ['Reported', 'Acknowledged', 'Under investigation', 'Resolved', 'Waiting for closure sign-off', 'Closed'],
    flowNote: 'High and critical incidents need operations to sign off. Critical ones also need the operations head.',
    records: [
      { title: 'Guard posts', text: 'Client sites and the posts your guards man and patrol.' },
      { title: 'Incidents', text: 'Trespass, theft, alarms and medical emergencies, with a severity and what was done.' },
      { title: 'Customers', text: 'The clients you protect, with the contact to inform.' },
    ],
    rules: [
      { title: 'The client is told', text: 'A high or critical incident prompts the team to inform the client.' },
      { title: 'Silence is caught', text: 'Resolving a serious incident without telling the client raises a warning.' },
      { title: 'Everything is acknowledged', text: 'A supervisor takes up every report before it is investigated.' },
    ],
  },
]

export const useCaseBySlug = (slug: string | undefined) => USE_CASES.find((u) => u.slug === slug)
