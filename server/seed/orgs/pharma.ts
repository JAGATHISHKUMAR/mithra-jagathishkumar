/**
 * Veda Lifesciences (demo): prescription-brand field force in Bengaluru and Hyderabad.
 * Zone → Region → Headquarter → Territory, with three divisions (Cardiac, Diabetes, General). Doctors, chemists and
 * hospitals by visit class, and sample requests that the area manager approves (and compliance above ₹5,000).
 * Managers see their own division in their own place, so the coverage rules have something to show.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, locality, personName, rng, type NameRegion } from '../lib.ts'
import { p, staffName } from './common.ts'

type Terr = { code: string; name: string; hq: string; city: 'blr' | 'hyd'; localities: string[]; names: NameRegion }
const TERRS: Terr[] = [
  { code: 'TR-BLR1', name: 'Jayanagar–JP Nagar', hq: 'HQ-BLR', city: 'blr', localities: ['Jayanagar', 'JP Nagar', 'Banashankari'], names: 'kn' },
  { code: 'TR-BLR2', name: 'Indiranagar–Koramangala', hq: 'HQ-BLR', city: 'blr', localities: ['Indiranagar', 'Koramangala', 'Domlur'], names: 'kn' },
  { code: 'TR-BLR3', name: 'Malleshwaram–Rajajinagar', hq: 'HQ-BLR', city: 'blr', localities: ['Malleshwaram', 'Rajajinagar', 'Yeshwanthpur'], names: 'kn' },
  { code: 'TR-HYD1', name: 'Secunderabad–Begumpet', hq: 'HQ-HYD', city: 'hyd', localities: ['Secunderabad', 'Begumpet', 'Ameerpet'], names: 'te' },
  { code: 'TR-HYD2', name: 'Kukatpally–Madhapur', hq: 'HQ-HYD', city: 'hyd', localities: ['Kukatpally', 'Madhapur', 'Kondapur'], names: 'te' },
]

type Division = 'Cardiac' | 'Diabetes' | 'General'
const REPS: { terr: string; division: Division }[] = [
  { terr: 'TR-BLR1', division: 'Cardiac' }, { terr: 'TR-BLR1', division: 'Diabetes' },
  { terr: 'TR-BLR2', division: 'Cardiac' }, { terr: 'TR-BLR2', division: 'General' },
  { terr: 'TR-BLR3', division: 'Diabetes' },
  { terr: 'TR-HYD1', division: 'Cardiac' }, { terr: 'TR-HYD1', division: 'Diabetes' },
  { terr: 'TR-HYD2', division: 'General' },
]

const SPECIALITY: [string, Division, number][] = [
  ['Cardiologist', 'Cardiac', 25], ['Diabetologist', 'Diabetes', 20], ['Endocrinologist', 'Diabetes', 5], ['General Physician', 'General', 30], ['Consultant Physician', 'General', 20],
]
const HOSPITALS = ['Sunrise Heart Institute', 'Lifecare Hospital', 'Sri Sai Multispeciality Hospital', 'Care Point Hospital', 'Greenview Medical Centre', 'Apex Diabetes & Heart Centre']
const CHEMISTS = ['Lifeline Medicals', 'Sri Sai Medicals', 'Health First Pharmacy', 'Wellcare Medicals', 'Arogya Medicals', 'Care & Cure Pharmacy', 'Sanjeevani Medicals', 'Mahalakshmi Pharma']
const PRODUCTS: Record<Division, [string, number][]> = {
  Cardiac: [['CardioNorm 5 mg (10 strips)', 95], ['Rosuvita 10 mg (10 strips)', 140], ['AmloPlus 5 mg (10 strips)', 70]],
  Diabetes: [['GlucoSafe 500 (10 strips)', 85], ['Metfolife 850 (10 strips)', 110], ['SugarLo M2 (10 strips)', 130]],
  General: [['VitaPlus Forte (30 caps)', 160], ['ColdAway Syrup 100 ml', 60], ['PainEase 500 (10 strips)', 45]],
}
const WHY = ['New launch in this class; to be given to the doctor for a two-week patient trial.', 'The doctor asked for samples before adding it to prescriptions for newly diagnosed patients.', 'Follow-up after the CME; samples for the clinic’s starter packs.', 'To switch a high-volume prescriber from a competitor brand.']

const INCENTIVES: IncentiveRule[] = [
  { kind: 'per_item', object: 'mw__sample_request', amount: 80 },
  { kind: 'target', object: 'mw__sample_request', count: 10, bonus: 1000 },
]

function places(): PlaceSpec[] {
  const blr = locality('blr', 'MG Road')
  const hyd = locality('hyd', 'Begumpet')
  const out: PlaceSpec[] = [
    { code: 'ZN-S', name: 'South Zone', level: 'zone', at: { lat: blr.lat, lng: blr.lng }, address: 'Veda Lifesciences zonal office, Bengaluru' },
    { code: 'RG-KA', name: 'Karnataka', level: 'region', parent: 'ZN-S', at: { lat: blr.lat, lng: blr.lng } },
    { code: 'RG-TS', name: 'Telangana', level: 'region', parent: 'ZN-S', at: { lat: hyd.lat, lng: hyd.lng } },
    { code: 'HQ-BLR', name: 'Bengaluru', level: 'headquarter', parent: 'RG-KA', at: { lat: blr.lat, lng: blr.lng } },
    { code: 'HQ-HYD', name: 'Hyderabad', level: 'headquarter', parent: 'RG-TS', at: { lat: hyd.lat, lng: hyd.lng } },
  ]
  for (const t of TERRS) {
    const l = locality(t.city, t.localities[0])
    out.push({ code: t.code, name: t.name, level: 'territory', parent: t.hq, at: { lat: l.lat, lng: l.lng } })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:pha')
  const all: string[] = ['Cardiac', 'Diabetes', 'General']
  const out: PersonSpec[] = [
    p('pha.head', 'Dr. Suman Verma', 'Business Head'),
    p('pha.div1', 'Anuradha Bhat', 'Division Head', { verticals: ['Cardiac'] }),
    p('pha.div2', 'Rohan Chandra', 'Division Head', { verticals: ['Diabetes'] }),
    p('pha.hr', 'Pooja Nambiar', 'hr'),
    p('pha.zonal', 'Venkat Subramanian', 'Zonal Sales Manager', { place: 'ZN-S', verticals: all }),
    p('pha.region1', staffName(r, 'kn'), 'Regional Manager', { place: 'RG-KA', boss: 'pha.zonal', verticals: all }),
    p('pha.region2', staffName(r, 'te'), 'Regional Manager', { place: 'RG-TS', boss: 'pha.zonal', verticals: all }),
    // Bengaluru has one area manager for the heart and general divisions and one for diabetes.
    p('pha.am1', staffName(r, 'kn'), 'Area Manager', { place: 'HQ-BLR', boss: 'pha.region1', verticals: ['Cardiac', 'General'] }),
    p('pha.am2', staffName(r, 'kn'), 'Area Manager', { place: 'HQ-BLR', boss: 'pha.region1', verticals: ['Diabetes', 'General'] }),
    p('pha.am3', staffName(r, 'te'), 'Area Manager', { place: 'HQ-HYD', boss: 'pha.region2', verticals: all }),
  ]
  REPS.forEach((rep, i) => {
    const t = TERRS.find((x) => x.code === rep.terr)!
    const boss = t.hq === 'HQ-HYD' ? 'pha.am3' : rep.division === 'Diabetes' ? 'pha.am2' : 'pha.am1'
    out.push(p(`pha.fo${i + 1}`, staffName(r, t.names), 'field_officer', { place: t.code, boss, verticals: [rep.division], live: (i + 1) % 3 === 0 }))
  })
  return out
}

type Hcp = { id: string; name: string; division: Division; terr: Terr; at: { lat: number; lng: number }; klass: string }

export function pharma(): OrgSpec {
  const hcps: Hcp[] = []
  const flow: { id: string; rep: string; am: string; admin: boolean; how: string; ago: number }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    let phone = 5000
    const usedDoctors = new Set<string>()
    // ---- Doctors, chemists and hospitals in each territory.
    for (const t of TERRS) {
      const count = 16
      // Every division with a representative here has at least a handful of doctors for them to call on.
      const served = [...new Set(REPS.filter((x) => x.terr === t.code).map((x) => x.division))]
      for (let i = 0; i < count; i++) {
        const loc = locality(t.city, t.localities[i % t.localities.length])
        const forced = i < served.length * 4 ? served[i % served.length] : null
        const kind = forced ? 'Doctor' : r.weighted([['Doctor', 68], ['Chemist', 27], ['Hospital', 5]] as const)
        const at = around(r, { lat: loc.lat, lng: loc.lng }, 1500, 100)
        let name: string, speciality: string | null, division: Division
        if (kind === 'Doctor') {
          const sp = r.weighted(SPECIALITY.filter(([, d]) => !forced || d === forced).map(([n, d, w]) => [[n, d] as const, w] as const))
          do name = `Dr. ${personName(r, t.names, r.chance(0.35) ? 'f' : 'm', 'full')}`
          while (usedDoctors.has(name))
          usedDoctors.add(name)
          speciality = sp[0]
          division = sp[1]
        } else if (kind === 'Chemist') {
          name = `${r.pick(CHEMISTS)}, ${loc.name}`
          speciality = null
          division = 'General'
        } else {
          name = `${r.pick(HOSPITALS)}, ${loc.name}`
          speciality = 'Multispeciality'
          division = r.pick(['Cardiac', 'Diabetes', 'General'] as const)
        }
        const klass = r.weighted([['A', 20], ['B', 45], ['C', 35]] as const)
        const lastCall = klass === 'A' ? r.int(2, 14) : klass === 'B' ? r.int(5, 30) : r.int(12, 60)
        const made = c.create(
          'mw__hcp',
          { mw__name: name, mw__hcp_type: kind, ...(speciality ? { mw__speciality: speciality } : {}), mw__class: klass, mw__clinic: at, mw__phone: fakePhone(phone++), mw__last_call: istDate(-lastCall, c.now) },
          { place: t.code, vertical: division, daysAgo: r.int(60, 500) },
        )
        hcps.push({ id: made.id, name, division, terr: t, at, klass })
      }
    }

    // ---- Sample requests, started as drafts (approvals below take them on).
    const reps = c.officers()
    for (let i = 0; i < reps.length * 7; i++) {
      const rep = reps[i % reps.length]
      // The first two of each representative's are due about now, so there is work on today's list.
      const soon = i < reps.length * 2
      const mine = hcps.filter((h) => h.terr.code === rep.place)
      // A representative asks mostly for their own division's doctors.
      const own = mine.filter((x) => x.division === REPS[reps.indexOf(rep)].division)
      const h = r.pick(own.length ? own : mine)
      const [product, price] = r.pick(PRODUCTS[h.division])
      const quantity = r.pick([10, 20, 30, 50, 100, 200])
      const value = quantity * price
      const ago = soon ? r.int(2, 6) : r.int(0, 24)
      const made = c.create(
        'mw__sample_request',
        { mw__title: `Samples · ${product.split(' (')[0]} · ${h.name}`, mw__hcp: h.id, mw__product: product, mw__quantity: quantity, mw__value: value, mw__needed_by: istDate(soon ? r.int(-1, 2) : -ago + r.int(3, 10), c.now), mw__justification: r.pick(WHY), mw__assignee: rep.personId!, mw__status: 'Draft' },
        { place: h.terr.code, vertical: h.division, daysAgo: ago, hour: r.int(9, 17) },
      )
      const how = soon ? r.weighted([['pending', 40], ['approved', 30], ['dispatched', 30]] as const) : i < reps.length * 2 + 3 ? 'draft' : ago > 12 ? r.weighted([['acknowledged', 50], ['dispatched', 20], ['approved', 10], ['rejected', 10], ['pending', 10]] as const) : r.weighted([['pending', 45], ['approved', 20], ['dispatched', 10], ['acknowledged', 10], ['rejected', 15]] as const)
      // The area manager for this division at this headquarter (the regional manager when none covers it).
      const hq = h.terr.hq
      const ams = c.people
      const am = [...ams.values()].find((x) => x.role === 'Area Manager' && x.place === hq && divisionsOf(c, x.u).includes(h.division)) ?? [...ams.values()].find((x) => x.role === 'Regional Manager' && (hq === 'HQ-HYD' ? x.u === 'pha.region2' : x.u === 'pha.region1'))!
      flow.push({ id: made.id, rep: rep.u, am: am.u, admin: value > 5000, how, ago })
    }
  }

  const approvals = (c: Ctx) => {
    // Each representative has one request that reached its doctor today.
    c.officers().forEach((rep, i) => {
      const mine = hcps.filter((h) => h.terr.code === rep.place && h.division === REPS[i].division)
      if (!mine.length) return
      const h = c.r.pick(mine)
      const [product, price] = c.r.pick(PRODUCTS[h.division])
      c.create(
        'mw__sample_request',
        { mw__title: `Samples · ${product.split(' (')[0]} · ${h.name}`, mw__hcp: h.id, mw__product: product, mw__quantity: 20, mw__value: 20 * price, mw__needed_by: istDate(0, c.now), mw__justification: 'Follow-up call after the CME; samples for the clinic.', mw__received_on: istDate(0, c.now), mw__assignee: rep.personId!, mw__status: 'Acknowledged' },
        { place: h.terr.code, vertical: h.division, daysAgo: 0, hour: 9 },
      )
    })
    for (const f of flow) {
      if (f.how === 'draft') continue
      if (!c.transition(f.rep, 'mw__sample_request', f.id, 'submit', { daysAgo: f.ago, hour: 12 })) continue
      if (f.how === 'pending') continue
      const day = Math.max(0, f.ago - 1)
      if (f.how === 'rejected') {
        c.decide(f.am, 'mw__sample_request', f.id, 'reject', 'This doctor already received samples of this brand this quarter.', { daysAgo: day, hour: 11 })
        continue
      }
      if (!c.decide(f.am, 'mw__sample_request', f.id, 'approve', 'Approved.', { daysAgo: day, hour: 11 })) continue
      if (f.admin && !c.decide(c.spec.admin.u, 'mw__sample_request', f.id, 'approve', 'Compliance check done; approved.', { daysAgo: day, hour: 16 })) continue
      if (f.how === 'approved') continue
      c.transition(f.rep, 'mw__sample_request', f.id, 'dispatch', { daysAgo: Math.max(0, f.ago - 2), hour: 10 })
      if (f.how === 'acknowledged') c.transition(f.rep, 'mw__sample_request', f.id, 'acknowledge', { values: { mw__received_on: istDate(-Math.max(0, f.ago - 4), c.now) }, daysAgo: Math.max(0, f.ago - 4), hour: 15 })
    }
  }

  return {
    key: 'pha',
    module: 'pharma-field-force',
    company: 'Veda Lifesciences',
    about: 'Medical representatives calling on doctors, chemists and hospitals in Bengaluru and Hyderabad, in three divisions. Managers see their own division in their own place; sample requests go to the area manager (and compliance above ₹5,000).',
    names: 'kn',
    try: [
      '`pha.am2` (Diabetes, Bengaluru) does not see cardiac doctors; `pha.div1` sees the Cardiac division everywhere; `pha.zonal` sees all three.',
      'Sample requests wait for the area manager (see the Note column), and above ₹5,000 for compliance (`pha.admin`). Doctors by visit class A, B, C are on the map.',
      '`pha.fo1` has requests due this week.',
    ],
    admin: { u: 'pha.admin', name: 'Dr. Lakshmi Narayan' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}

/** The divisions a person covers, from the staff list above. */
function divisionsOf(c: Ctx, u: string): string[] {
  const s = c.spec.people.find((x) => x.u === u)
  return s?.verticals ?? []
}
