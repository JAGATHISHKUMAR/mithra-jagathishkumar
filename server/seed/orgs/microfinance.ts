/**
 * Kaveri Samruddhi Microfinance (demo): joint-liability group lending in Bengaluru and Chennai.
 * Zone → Region → Area → Branch, six branches, each with groups of women borrowers, weekly collection visits,
 * field tasks, and waiver requests that go through the branch and head office. Some areas are healthier than others
 * on purpose (Velachery and Yelahanka run late), so a heatmap and an area check have something to say.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, istWeekday, locality, personName, rng, round, type LatLng, type NameRegion } from '../lib.ts'
import { p, pad, staffName } from './common.ts'

type Branch = { code: string; area: string; city: 'blr' | 'maa'; locality: string; risk: number; short: string; names: NameRegion }

// risk: share of borrowers late on their repayments.
const BRANCHES: Branch[] = [
  { code: 'BR-JAY', area: 'AR-BLRS', city: 'blr', locality: 'Jayanagar', risk: 12, short: 'jay', names: 'kn' },
  { code: 'BR-JPN', area: 'AR-BLRS', city: 'blr', locality: 'JP Nagar', risk: 7, short: 'jpn', names: 'kn' },
  { code: 'BR-YLK', area: 'AR-BLRN', city: 'blr', locality: 'Yelahanka', risk: 24, short: 'ylk', names: 'kn' },
  { code: 'BR-HBL', area: 'AR-BLRN', city: 'blr', locality: 'Hebbal', risk: 14, short: 'hbl', names: 'kn' },
  { code: 'BR-TNG', area: 'AR-CHN', city: 'maa', locality: 'T. Nagar', risk: 10, short: 'tng', names: 'ta' },
  { code: 'BR-VLC', area: 'AR-CHN', city: 'maa', locality: 'Velachery', risk: 28, short: 'vlc', names: 'ta' },
]

const GODDESS = ['Lakshmi', 'Durga', 'Annapoorna', 'Saraswathi', 'Gowri', 'Mariamman', 'Bhuvaneshwari', 'Chamundeshwari', 'Kaveri', 'Tulasi', 'Padmavathi', 'Meenakshi', 'Kamakshi', 'Sharada', 'Renuka', 'Yellamma', 'Karumari', 'Angalamman']
const GROUP_KIND = ['Mahila Sangha', 'Self Help Group', 'Stree Shakti Group', 'Mahila Mandal', 'JLG']
const HALLS = ['Community hall', 'Anganwadi centre', 'Temple hall', 'Ward office', 'Mahila samaj hall', 'School verandah']
const PRODUCTS = ['Income Generation Loan', 'Dairy Loan', 'Tailoring Loan', 'Kirana Loan', 'Festival Loan', 'Vegetable Vendor Loan']
const STREETS = ['1st Cross', '2nd Main', '3rd Cross', '5th Main', 'Temple Road', 'Market Road', '8th Cross', 'Gandhi Road', 'Nehru Street', 'Church Road']
const MONEY_NOTES = ['Paid at the group meeting.', 'Paid at home; receipt given.', 'Husband unwell; asked for a few more days.', 'Shop was closed; will go back later in the week.', 'Group leader vouched for her; paid half now.', 'Moved house; new address being checked.', 'Paid by UPI after the visit.']

const INCENTIVES: IncentiveRule[] = [
  { kind: 'per_item', object: 'mw__field_task', amount: 30 },
  { kind: 'per_item', object: 'mw__field_task', amount: 60, when: { field: 'mw__type', value: 'Group meeting' } },
  { kind: 'target', object: 'mw__field_task', count: 25, bonus: 800 },
]

function places(): PlaceSpec[] {
  const blr = locality('blr', 'Majestic')
  const maa = locality('maa', 'T. Nagar')
  const out: PlaceSpec[] = [
    { code: 'ZN-S', name: 'South Zone', level: 'zone', at: { lat: blr.lat, lng: blr.lng }, address: 'Kaveri Samruddhi head office, Bengaluru' },
    { code: 'RG-KA', name: 'Karnataka', level: 'region', parent: 'ZN-S', at: { lat: blr.lat, lng: blr.lng }, address: 'Regional office, Bengaluru' },
    { code: 'RG-TN', name: 'Tamil Nadu', level: 'region', parent: 'ZN-S', at: { lat: maa.lat, lng: maa.lng }, address: 'Regional office, Chennai' },
    { code: 'AR-BLRS', name: 'Bengaluru South', level: 'area', parent: 'RG-KA', at: { lat: 12.918, lng: 77.585 } },
    { code: 'AR-BLRN', name: 'Bengaluru North', level: 'area', parent: 'RG-KA', at: { lat: 13.07, lng: 77.597 } },
    { code: 'AR-CHN', name: 'Chennai', level: 'area', parent: 'RG-TN', at: { lat: 13.012, lng: 80.226 } },
  ]
  for (const b of BRANCHES) {
    const l = locality(b.city, b.locality)
    out.push({ code: b.code, name: b.locality, level: 'branch', parent: b.area, at: { lat: l.lat, lng: l.lng }, address: `Kaveri Samruddhi, ${b.locality} branch, Main Road, ${l.city.name}` })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:mfi')
  const out: PersonSpec[] = [
    p('mfi.head', 'Vikram Shetty', 'Business Head'),
    p('mfi.vhead', 'Rashmi Hegde', 'Vertical Head', { verticals: ['Microfinance'] }),
    p('mfi.vhead2', 'Prakash Kamath', 'Vertical Head', { verticals: ['Gold Loan'] }),
    p('mfi.hr', 'Deepa Menon', 'hr'),
    p('mfi.zonal', 'Suresh Naik', 'Zonal Manager', { place: 'ZN-S' }),
    p('mfi.region1', 'Kiran Murthy', 'Regional Manager', { place: 'RG-KA', boss: 'mfi.zonal' }),
    p('mfi.region2', 'Balaji Subramanian', 'Regional Manager', { place: 'RG-TN', boss: 'mfi.zonal' }),
    p('mfi.area1', 'Harish Kulkarni', 'Area Manager', { place: 'AR-BLRS', boss: 'mfi.region1' }),
    p('mfi.area2', 'Meghana Bhat', 'Area Manager', { place: 'AR-BLRN', boss: 'mfi.region1' }),
    p('mfi.area3', 'Senthil Kumar', 'Area Manager', { place: 'AR-CHN', boss: 'mfi.region2' }),
  ]
  BRANCHES.forEach((b, i) => {
    out.push(p(`mfi.bm${i + 1}`, staffName(r, b.names), 'Branch Manager', { place: b.code, boss: b.area === 'AR-BLRS' ? 'mfi.area1' : b.area === 'AR-BLRN' ? 'mfi.area2' : 'mfi.area3' }))
    for (let k = 0; k < 2; k++) {
      const n = i * 2 + k + 1
      // Every third officer has a sample work day in progress; the rest can start theirs.
      out.push(p(`mfi.fo${n}`, staffName(r, b.names, r.chance(0.55) ? 'm' : 'f'), 'field_officer', { place: b.code, boss: `mfi.bm${i + 1}`, live: n % 3 === 0 }))
    }
  })
  return out
}

type Borrower = { id: string; name: string; status: string; at: LatLng; officer: string; officerU: string; group: string; branch: Branch; vertical: string; instalment: number; freq: string }
type Group = { id: string; name: string; officerU: string; officerId: string; branch: Branch; at: LatLng; vertical: string }

export function microfinance(): OrgSpec {
  const waivers: { id: string; fo: string; bm: string; area: string; amount: number }[] = []
  const state = { borrowers: [] as Borrower[], groups: [] as Group[] }

  const data = (c: Ctx) => {
    const r = c.r
    let phoneNo = 1000
    let loanNo = 0
    const usedGroups = new Set<string>()
    const usedNames = new Set<string>()
    for (const b of BRANCHES) {
      const loc = locality(b.city, b.locality)
      const center: LatLng = { lat: loc.lat, lng: loc.lng }
      const officers = c.officers(b.code)
      // The branch's share of late borrowers is exact, not a matter of luck: the demo says which branches run late.
      let share = 0.5
      for (let g = 0; g < 3; g++) {
        const officer = officers[g % officers.length]
        let name = ''
        do name = `${r.pick(GODDESS)} ${r.pick(GROUP_KIND)}`
        while (usedGroups.has(name))
        usedGroups.add(name)
        // The odd group lends against gold or to small businesses: other business lines, so their heads see them.
        const vertical = b.code === 'BR-JPN' && g === 2 ? 'Gold Loan' : b.code === 'BR-HBL' && g === 2 ? 'Gold Loan' : b.code === 'BR-TNG' && g === 2 ? 'MSME' : 'Microfinance'
        const meet = around(r, center, 1800, 200)
        const row = c.create(
          'mw__jlg_group',
          { mw__name: name, mw__meeting_day: r.pick(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']), mw__meeting_time: r.pick(['09:30', '10:30', '11:00', '15:00', '16:00']), mw__meeting_place: meet, mw__address: `${r.pick(HALLS)}, ${r.pick(STREETS)}, ${b.locality}`, mw__officer: officer.personId! },
          { place: b.code, vertical, daysAgo: r.int(60, 200) },
        )
        const group: Group = { id: row.id, name, officerU: officer.u, officerId: officer.personId!, branch: b, at: meet, vertical }
        state.groups.push(group)
        const members = r.int(6, 8)
        for (let m = 0; m < members; m++) {
          share += b.risk / 100
          const isLate = share >= 1
          if (isLate) share -= 1
          const status = isLate ? 'Overdue' : r.weighted([['New loan', 8], ['Regular', 92 - b.risk]] as const)
          const loan = vertical === 'Gold Loan' ? r.pick([60000, 80000, 100000, 150000]) : vertical === 'MSME' ? r.pick([150000, 200000, 300000]) : r.pick([18000, 20000, 25000, 30000, 35000, 40000, 50000])
          const freq = vertical === 'Microfinance' ? r.weighted([['Weekly', 55], ['Fortnightly', 25], ['Monthly', 20]] as const) : 'Monthly'
          const weekly = round((loan * 1.2) / (vertical === 'Microfinance' ? 46 : 52), 10)
          const instalment = freq === 'Weekly' ? weekly : freq === 'Fortnightly' ? weekly * 2 : round(weekly * 4.33, 10)
          const cycleDays = freq === 'Weekly' ? 7 : freq === 'Fortnightly' ? 14 : 30
          const age = status === 'New loan' ? r.int(3, 28) : status === 'Overdue' ? r.int(90, 300) : r.int(60, 330)
          const remaining = status === 'New loan' ? 1 : Math.max(0.12, 1 - age / 7 / 46)
          const k = r.int(1, 4)
          const overdue = status === 'Overdue' ? Math.min(instalment * k, loan) : 0
          const dpd = status === 'Overdue' ? Math.max(1, Math.min(120, k * cycleDays - r.int(0, cycleDays - 1))) : 0
          const home = around(r, meet, 650)
          let name2 = personName(r, b.names, 'f')
          while (usedNames.has(name2)) name2 = personName(r, b.names, 'f')
          usedNames.add(name2)
          const made = c.create(
            'mw__borrower',
            {
              mw__name: name2, mw__phone: fakePhone(phoneNo++), mw__group: group.id, mw__home: home, mw__locality: b.locality,
              mw__loan_amount: loan, mw__outstanding: Math.min(loan, round(loan * remaining, 10)), mw__overdue: overdue, mw__dpd: dpd, mw__status: status,
              mw__kyc_verified: !r.chance(0.05), mw__officer: officer.personId!, mw__address: `${r.int(2, 89)}, ${r.pick(STREETS)}, ${b.locality}, ${loc.city.name}`,
              mw__loan_id: `KSM-${b.code.slice(3)}-${pad(++loanNo, 4)}`,
              mw__product: vertical === 'Gold Loan' ? 'Gold Loan' : vertical === 'MSME' ? 'Business Loan' : r.pick(PRODUCTS),
              mw__instalment: instalment, mw__frequency: freq, mw__disbursed_on: istDate(-age, c.now),
            },
            { place: b.code, vertical, daysAgo: age },
          )
          state.borrowers.push({ id: made.id, name: name2, status, at: home, officer: officer.personId!, officerU: officer.u, group: group.id, branch: b, vertical, instalment, freq })
        }
      }
    }

    // ---- Collection visits: a few over the last month for each borrower, with the outcome the repayment status suggests.
    for (const bo of state.borrowers) {
      const days = r.sample(Array.from({ length: 32 }, (_, i) => i + 1).filter((d) => istWeekday(-d, c.now) !== 0), r.int(2, 5))
      for (const ago of days.sort((a, b) => b - a)) {
        const outcome =
          bo.status === 'Regular' ? r.weighted([['Collected', 92], ['Partial', 8]] as const)
          : bo.status === 'New loan' ? r.weighted([['Verification done', 40], ['Collected', 60]] as const)
          : r.weighted([['Not met', 30], ['Partial', 20], ['Promise to pay', 30], ['Dispute', 8], ['Collected', 12]] as const)
        const amount = outcome === 'Collected' ? bo.instalment : outcome === 'Partial' ? round(bo.instalment * (0.3 + r.next() * 0.4), 10) : null
        const note = r.chance(0.35) ? r.pick(MONEY_NOTES) : null
        c.create(
          'mw__collection_visit',
          {
            mw__title: `${bo.freq === 'Weekly' ? 'Weekly' : 'Scheduled'} collection · ${bo.name}`, mw__borrower: bo.id, mw__visit_date: istDate(-ago, c.now), mw__outcome: outcome,
            ...(amount ? { mw__amount: amount, mw__mode: r.chance(0.6) ? 'Cash' : 'UPI' } : {}),
            ...(outcome === 'Promise to pay' ? { mw__ptp_date: istDate(-ago + r.int(3, 10), c.now) } : {}),
            ...(outcome === 'Dispute' ? { mw__dispute_reason: r.pick(['Says the last instalment was already paid; receipt book to be checked.', 'Disputes the penal charge added last month.', 'Says the loan amount recorded is higher than what she received.']) } : {}),
            ...(note ? { mw__notes: note } : {}),
            mw__checkin: around(r, bo.at, 40), mw__officer: bo.officer,
          },
          { place: bo.branch.code, vertical: bo.vertical, daysAgo: ago, hour: r.int(9, 17) },
        )
      }
    }

    // ---- Field tasks: every officer has finished work behind them, some overdue, and a day ahead.
    for (const fo of c.officers()) {
      const mine = state.borrowers.filter((x) => x.officerU === fo.u)
      const groups = state.groups.filter((x) => x.officerU === fo.u)
      const late = mine.filter((x) => x.status === 'Overdue')
      const fresh = mine.filter((x) => x.status === 'New loan')
      const branch = BRANCHES.find((x) => x.code === fo.place)!
      const task = (offset: number, status: string, time: string | null, kind?: string) => {
        const type = kind ?? r.weighted([['Visit', 60], ['Group meeting', 15], ['Follow-up', 10], ['PTP follow-up', 8], ['Verification', 7]] as const)
        const pool = type === 'Follow-up' || type === 'PTP follow-up' ? (late.length ? late : mine) : type === 'Verification' ? (fresh.length ? fresh : mine) : mine
        const b = r.pick(pool)
        const g = r.pick(groups)
        const title = type === 'Group meeting' ? `Group meeting · ${g.name}` : type === 'Follow-up' ? `Follow up · ${b.name}` : type === 'PTP follow-up' ? `Promise to pay · ${b.name}` : type === 'Verification' ? `Home verification · ${b.name}` : `Collect instalment · ${b.name}`
        c.create(
          'mw__field_task',
          { mw__title: title, mw__type: type, mw__status: status, mw__officer: fo.personId!, ...(type === 'Group meeting' ? { mw__group: g.id } : { mw__borrower: b.id }), mw__due_date: istDate(offset, c.now), ...(time ? { mw__due_time: time } : {}) },
          { place: branch.code, vertical: type === 'Group meeting' ? g.vertical : b.vertical, daysAgo: status === 'Completed' && offset === 0 ? 0 : Math.max(0, -offset + r.int(1, 3)) },
        )
      }
      // Every officer's month is different: some are behind, some are ahead.
      for (let i = r.int(5, 10); i > 0; i--) task(-r.int(1, 12), 'Completed', r.pick(['09:30', '10:30', '11:30', '14:00', '15:30']))
      for (let i = r.int(0, 3); i > 0; i--) task(-r.int(1, 4), r.chance(0.3) ? 'In progress' : 'Pending', r.pick(['10:00', '12:00', '15:00']))
      for (let i = r.int(0, 2); i > 0; i--) task(0, 'Completed', r.pick(['09:30', '10:30']))
      task(0, 'In progress', '09:30')
      for (let i = r.int(1, 3); i > 0; i--) task(0, 'Pending', r.pick(['11:30', '13:00', '16:00']))
      if (groups.length && r.chance(0.7)) task(0, 'Pending', '14:30', 'Group meeting')
      for (let i = r.int(2, 5); i > 0; i--) task(r.int(1, 6), 'Pending', r.chance(0.7) ? r.pick(['10:30', '11:00', '15:30']) : null)
      if (r.chance(0.5)) task(r.int(1, 3), 'Rescheduled', null)
    }

    // ---- Waiver requests: one per branch, from a late borrower, started as drafts (approvals.ts sends them on).
    for (const b of BRANCHES) {
      const bm = c.at(b.code, 'branch_manager')[0]
      const cand = state.borrowers.filter((x) => x.branch.code === b.code && x.status === 'Overdue' && x.vertical === 'Microfinance')
      const bo = cand[0] ?? state.borrowers.find((x) => x.branch.code === b.code)!
      const fo = c.people.get(bo.officerU)!
      const kind = r.pick(['Late fee', 'Penal interest', 'Bounce charges'])
      const amount = b.code === 'BR-VLC' || b.code === 'BR-YLK' ? r.pick([12000, 15000]) : r.pick([600, 1200, 2500, 4000, 7500])
      const made = c.create(
        'mw__waiver_request',
        { mw__title: `Waive ${kind.toLowerCase()} · ${bo.name}`, mw__borrower: bo.id, mw__officer: bo.officer, mw__kind: kind, mw__amount: amount, mw__reason: r.pick(['Medical emergency in the family; she has restarted paying.', 'Lost daily wages during the monsoon; paid the principal in full.', 'Husband’s job loss; the group leader has vouched for her.']), mw__status: 'Draft' },
        { place: b.code, vertical: bo.vertical, daysAgo: r.int(3, 12) },
      )
      waivers.push({ id: made.id, fo: fo.u, bm: bm.u, area: b.area, amount })
    }
  }

  // The waiver chain: branch review, then head office above ₹10,000. Different ones end in different places.
  const approvals = (c: Ctx) => {
    const admin = c.spec.admin.u
    const plan = ['approved', 'branch', 'headoffice', 'rejected', 'draft', 'approved']
    waivers.forEach((w, i) => {
      const how = plan[i % plan.length]
      if (how === 'draft') return
      if (!c.transition(w.fo, 'mw__waiver_request', w.id, 'submit', { daysAgo: 6 - (i % 3) })) return
      if (how === 'branch') return
      if (how === 'rejected') return void c.decide(w.bm, 'mw__waiver_request', w.id, 'reject', 'The group leader has not confirmed this. Please get her signature and send it again.', { daysAgo: 3 })
      if (!c.decide(w.bm, 'mw__waiver_request', w.id, 'approve', 'Checked with the group; recommended.', { daysAgo: 4 })) return
      // Only the larger ones have a head office step.
      if (how === 'approved' && w.amount <= 10000) return
      if (how === 'approved') c.decide(admin, 'mw__waiver_request', w.id, 'approve', 'Approved.', { daysAgo: 2 })
    })
  }

  return {
    key: 'mfi',
    module: 'bfsi-field-collection',
    company: 'Kaveri Samruddhi Microfinance',
    about: 'Group lending to women borrowers in Bengaluru and Chennai: weekly collections, group meetings, waiver requests. Velachery and Yelahanka branches run late on purpose, so heatmaps and area checks have something to show.',
    names: 'kn',
    try: [
      '`mfi.admin`: Admin → Organisation shows Zone → Region → Area → Branch and who covers what; Admin → Maps & areas sets the heatmaps and how borrowers are ranked.',
      '`mfi.bm6` (Velachery, runs late): Customers → Borrowers → Map → Heatmap “Overdue amount”; “Check an area” gives a verdict and ranks each nearby borrower. `mfi.bm2` (JP Nagar) is the healthy one.',
      '`mfi.bm2` (JP Nagar): Approvals has a waiver request waiting at branch review; `mfi.admin` has one waiting at head office (above ₹10,000). `mfi.bm1`: Claims to approve has the officers’ travel claims; `mfi.hr` pays them after the manager’s step.',
      '`mfi.fo1` has no work day today (start one); `mfi.fo3` has a sample day in progress, which shows on the managers’ Live map. `mfi.vhead2` sees only Gold Loan borrowers; `mfi.region2` only Tamil Nadu.',
    ],
    admin: { u: 'mfi.admin', name: 'Ananya Rao' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
