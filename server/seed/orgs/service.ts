/**
 * Coolserve Technical Services (demo): installing and maintaining chillers, DG sets, lifts, ATMs and UPS systems for
 * hospitals, malls, banks, hotels and IT parks in Bengaluru and Chennai. Region → City → Service centre. Customers
 * and their equipment (with maintenance-contract dates), and work orders that move through assignment, work,
 * parts approval and the customer's name on closed jobs (their signatures are not made up).
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, locality, metres, personName, rng, rupees, type NameRegion } from '../lib.ts'
import { p, staffName } from './common.ts'

type Centre = { code: string; name: string; city: 'blr' | 'maa'; cityCode: string; locality: string; names: NameRegion }
const CENTRES: Centre[] = [
  { code: 'SC-WHF', name: 'Whitefield service centre', city: 'blr', cityCode: 'CT-BLR', locality: 'Whitefield', names: 'kn' },
  { code: 'SC-ECT', name: 'Electronic City service centre', city: 'blr', cityCode: 'CT-BLR', locality: 'Electronic City', names: 'kn' },
  { code: 'SC-GND', name: 'Guindy service centre', city: 'maa', cityCode: 'CT-MAA', locality: 'Guindy', names: 'ta' },
  { code: 'SC-OMR', name: 'OMR service centre', city: 'maa', cityCode: 'CT-MAA', locality: 'Sholinganallur', names: 'ta' },
]

type Cust = { name: string; short: string; city: 'blr' | 'maa'; locality: string; kind: 'hospital' | 'mall' | 'bank' | 'hotel' | 'itpark' | 'cold' | 'housing' | 'mill' }
const CUSTOMERS: Cust[] = [
  { name: 'Lakeview Multispeciality Hospital', short: 'Lakeview Hospital', city: 'blr', locality: 'Whitefield', kind: 'hospital' },
  { name: 'Orchid Plaza Mall', short: 'Orchid Plaza', city: 'blr', locality: 'Marathahalli', kind: 'mall' },
  { name: 'Peninsula Co-operative Bank (Bengaluru)', short: 'Peninsula Bank BLR', city: 'blr', locality: 'Electronic City', kind: 'bank' },
  { name: 'Silverline Hotel & Convention', short: 'Silverline Hotel', city: 'blr', locality: 'Indiranagar', kind: 'hotel' },
  { name: 'Cedar IT Park', short: 'Cedar IT Park', city: 'blr', locality: 'Electronic City', kind: 'itpark' },
  { name: 'Greenfields Cold Storage', short: 'Greenfields Cold', city: 'blr', locality: 'Whitefield', kind: 'cold' },
  { name: 'Harmony Residency Apartments', short: 'Harmony Residency', city: 'blr', locality: 'Sarjapur Road', kind: 'housing' },
  { name: 'Marina Heart Hospital', short: 'Marina Heart', city: 'maa', locality: 'Adyar', kind: 'hospital' },
  { name: 'Harbour Mall', short: 'Harbour Mall', city: 'maa', locality: 'Velachery', kind: 'mall' },
  { name: 'Peninsula Co-operative Bank (Chennai)', short: 'Peninsula Bank MAA', city: 'maa', locality: 'T. Nagar', kind: 'bank' },
  { name: 'Kaveri Textile Mills', short: 'Kaveri Textiles', city: 'maa', locality: 'Guindy', kind: 'mill' },
  { name: 'Bayside IT Park', short: 'Bayside IT Park', city: 'maa', locality: 'Sholinganallur', kind: 'itpark' },
]

type Category = 'Chiller' | 'DG set' | 'Lift' | 'ATM' | 'UPS'
const KIND_ASSETS: Record<Cust['kind'], Category[]> = {
  hospital: ['Chiller', 'DG set', 'Lift', 'UPS'], mall: ['Chiller', 'Lift', 'DG set'], bank: ['ATM', 'ATM', 'UPS'], hotel: ['Chiller', 'Lift', 'DG set'],
  itpark: ['DG set', 'UPS', 'Chiller', 'Lift'], cold: ['Chiller', 'DG set'], housing: ['Lift', 'DG set'], mill: ['DG set', 'UPS'],
}
const WHERE: Record<Category, string[]> = {
  Chiller: ['Plant room 1', 'Plant room 2', 'Terrace', 'Basement 2'], 'DG set': ['500 kVA', '250 kVA', '750 kVA', '125 kVA'], Lift: ['Tower A, L1', 'Tower A, L2', 'Service lift', 'Passenger lift 3'],
  ATM: ['Main branch lobby', 'Drive-through', 'Branch annexe'], UPS: ['Server room 80 kVA', 'Control room 40 kVA', 'Data hall 120 kVA'],
}
const CODE: Record<Category, string> = { Chiller: 'CH', 'DG set': 'DG', Lift: 'LF', ATM: 'AT', UPS: 'UP' }
const RESOLUTION: Record<Category, string[]> = {
  Chiller: ['Cleaned condenser coils and recharged refrigerant; running at normal pressure.', 'Replaced the faulty compressor contactor; load test passed.', 'Flushed the chilled-water line and reset the thermostat.'],
  'DG set': ['Replaced fuel filter and cleaned injectors; ran on load for 30 minutes.', 'Changed the battery and tightened the terminals; auto-start tested.', 'Topped up coolant and replaced the fan belt.'],
  Lift: ['Realigned the door sensor and tested all floors.', 'Replaced the worn door roller; ride quality checked.', 'Reset the controller and cleared the over-speed fault.'],
  ATM: ['Cleared a cash-dispenser jam and recalibrated the sensors.', 'Replaced the card reader; test transactions successful.', 'Replaced the thermal printer and reloaded the paper roll.'],
  UPS: ['Replaced two weak batteries; backup time restored to 25 minutes.', 'Cleaned the fans and reset the bypass.', 'Updated the firmware and ran a full discharge test.'],
}
const PARTS = ['Compressor motor', 'Control board', 'Alternator set', 'Door operator', 'Battery bank', 'Cash dispenser module']

const INCENTIVES: IncentiveRule[] = [
  { kind: 'per_item', object: 'mw__work_order', amount: 90 },
  { kind: 'per_item', object: 'mw__work_order', amount: 60, when: { field: 'mw__job_type', value: 'Breakdown' } },
  { kind: 'target', object: 'mw__work_order', count: 25, bonus: 1200 },
]

function places(): PlaceSpec[] {
  const blr = locality('blr', 'MG Road')
  const maa = locality('maa', 'T. Nagar')
  const out: PlaceSpec[] = [
    { code: 'RG-S', name: 'South Region', level: 'region', at: { lat: blr.lat, lng: blr.lng }, address: 'Coolserve regional office, Bengaluru' },
    { code: 'CT-BLR', name: 'Bengaluru', level: 'city', parent: 'RG-S', at: { lat: blr.lat, lng: blr.lng } },
    { code: 'CT-MAA', name: 'Chennai', level: 'city', parent: 'RG-S', at: { lat: maa.lat, lng: maa.lng } },
  ]
  for (const c of CENTRES) {
    const l = locality(c.city, c.locality)
    out.push({ code: c.code, name: c.name, level: 'service_centre', parent: c.cityCode, at: { lat: l.lat, lng: l.lng }, address: `Coolserve, ${c.name}, ${c.locality}, ${l.city.name}` })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:svc')
  const out: PersonSpec[] = [
    p('svc.head', 'Prakash Iyer', 'Business Head'),
    p('svc.service1', 'Lalitha Murthy', 'Service Head', { verticals: ['Repair'] }),
    p('svc.service2', 'Joseph Mathew', 'Service Head', { verticals: ['Installation', 'Maintenance contracts'] }),
    p('svc.hr', 'Chitra Narayan', 'hr'),
    p('svc.region', 'Ramakrishnan Pillai', 'Regional Service Manager', { place: 'RG-S' }),
  ]
  CENTRES.forEach((c, i) => {
    out.push(p(`svc.bm${i + 1}`, staffName(r, c.names), 'Service Centre Manager', { place: c.code, boss: 'svc.region' }))
    for (let k = 0; k < 2; k++) {
      const n = i * 2 + k + 1
      out.push(p(`svc.fo${n}`, staffName(r, c.names, 'm'), 'field_officer', { place: c.code, boss: `svc.bm${i + 1}`, live: n % 3 === 2 }))
    }
  })
  return out
}

type Asset = { id: string; name: string; cat: Category; cust: Cust; at: { lat: number; lng: number }; centre: Centre }
const nearest = (at: { lat: number; lng: number }, city: 'blr' | 'maa') =>
  CENTRES.filter((c) => c.city === city).reduce((best, c) => {
    const l = locality(c.city, c.locality)
    const bl = locality(best.city, best.locality)
    return metres(at, { lat: l.lat, lng: l.lng }) < metres(at, { lat: bl.lat, lng: bl.lng }) ? c : best
  })

export function service(): OrgSpec {
  const assets: Asset[] = []
  const parts: { id: string; tech: string; bm: string; how: string; ago: number }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    const custIds = new Map<string, string>()
    const contacts = new Map<string, string>()
    let tag = 1000
    CUSTOMERS.forEach((cu, i) => {
      const loc = locality(cu.city, cu.locality)
      const centre = nearest({ lat: loc.lat, lng: loc.lng }, cu.city)
      const at = around(r, { lat: loc.lat, lng: loc.lng }, 900, 100)
      const owner = r.pick(c.officers(centre.code))
      const contact = personName(r, centre.names, r.pick(['f', 'm'] as const), 'full')
      contacts.set(cu.name, contact)
      const made = c.create(
        'mw__customer',
        { mw__name: cu.name, mw__contact_person: contact, mw__phone: fakePhone(4000 + i), mw__email: `facilities@${cu.short.toLowerCase().replace(/[^a-z]/g, '')}.example.com`, mw__address: `${r.int(1, 120)}, ${r.pick(['Main Road', 'Ring Road', 'Industrial Area', 'Tech Park Road'])}, ${cu.locality}, ${loc.city.name}`, mw__location: at, mw__owner: owner.personId!, mw__customer_since: istDate(-r.int(200, 1600), c.now), mw__status: 'Active' },
        { place: centre.code, daysAgo: r.int(150, 500) },
      )
      custIds.set(cu.name, made.id)
      const n = KIND_ASSETS[cu.kind]
      const cats = r.chance(0.5) ? n : n.slice(0, Math.max(2, n.length - 1))
      for (const cat of cats.concat(cu.kind === 'hospital' || cu.kind === 'itpark' ? [cats[0]] : [])) {
        const where = r.pick(WHERE[cat])
        const aat = around(r, at, 140)
        const condition = r.weighted([['Working', 80], ['Faulty', 12], ['Under repair', 6], ['Decommissioned', 2]] as const)
        const name = `${cat} · ${where}`
        const made2 = c.create(
          'mw__asset',
          { mw__name: name, mw__asset_tag: `CS-${CODE[cat]}-${++tag}`, mw__category: cat, mw__customer: cu.name, mw__account: made.id, mw__location: aat, mw__amc_until: istDate(r.int(-40, 420), c.now), mw__condition: condition },
          { place: centre.code, daysAgo: r.int(100, 400) },
        )
        assets.push({ id: made2.id, name, cat, cust: cu, at: aat, centre })
      }
    })

    // ---- Work orders over the last month.
    const order = (a: Asset, ago: number, o: { status?: string; jobType?: string } = {}) => {
      const techs = c.officers(a.centre.code)
      const tech = r.pick(techs)
      const jobType = o.jobType ?? r.weighted([['Breakdown', 55], ['Preventive maintenance', 35], ['Installation', 10]] as const)
      const priority = jobType === 'Breakdown' ? r.weighted([['P1', 15], ['P2', 35], ['P3', 50]] as const) : r.weighted([['P3', 80], ['P2', 20]] as const)
      const status = o.status ?? (ago > 8 ? r.weighted([['Closed', 80], ['Cancelled', 5], ['Resolved', 10], ['On hold', 5]] as const) : ago > 2 ? r.weighted([['Closed', 35], ['Resolved', 20], ['In progress', 20], ['Assigned', 15], ['On hold', 10]] as const) : r.weighted([['New', 25], ['Assigned', 30], ['In progress', 35], ['On hold', 10]] as const))
      const started = status !== 'New' && status !== 'Assigned' && status !== 'Cancelled'
      const done = status === 'Closed' || status === 'Resolved'
      const vertical = jobType === 'Breakdown' ? 'Repair' : jobType === 'Installation' ? 'Installation' : 'Maintenance contracts'
      const data = {
        mw__title: `${jobType} · ${a.name} · ${a.cust.short}`, mw__asset: a.id, mw__job_type: jobType, mw__priority: priority, mw__reported_on: istDate(-ago, c.now), mw__status: status,
        ...(status !== 'New' ? { mw__assignee: tech.personId! } : {}),
        ...(started ? { mw__checkin: around(r, a.at, 25) } : {}),
        ...(done ? { mw__resolution: r.pick(RESOLUTION[a.cat]), mw__parts_cost: r.chance(0.3) ? rupees(r, 800, 9000, 50) : 0, ...(status === 'Closed' ? { mw__signed_by: contacts.get(a.cust.name)! } : {}) } : {}),
      }
      c.create('mw__work_order', data, { place: a.centre.code, vertical, daysAgo: ago, hour: r.int(8, 16) })
    }
    for (const a of assets) {
      const k = a.cat === 'ATM' ? r.int(1, 2) : r.int(1, 3)
      for (const ago of r.sample(Array.from({ length: 30 }, (_, i) => i), k)) order(a, ago)
    }
    // Today's work for every technician, and one job that has waited since yesterday.
    for (const t of c.officers()) {
      const mine = assets.filter((a) => a.centre.code === t.place)
      for (const status of ['Assigned', 'In progress', 'Assigned']) {
        const a = r.pick(mine)
        const jobType = r.weighted([['Breakdown', 60], ['Preventive maintenance', 40]] as const)
        c.create(
          'mw__work_order',
          { mw__title: `${jobType} · ${a.name} · ${a.cust.short}`, mw__asset: a.id, mw__job_type: jobType, mw__priority: jobType === 'Breakdown' ? r.pick(['P1', 'P2', 'P3']) : 'P3', mw__reported_on: istDate(0, c.now), mw__assignee: t.personId!, mw__status: status, ...(status === 'In progress' ? { mw__checkin: around(r, a.at, 25) } : {}) },
          { place: t.place!, vertical: jobType === 'Breakdown' ? 'Repair' : 'Maintenance contracts', daysAgo: 0, hour: 9 },
        )
      }
      const fin = r.pick(mine)
      c.create(
        'mw__work_order',
        { mw__title: `Preventive maintenance · ${fin.name} · ${fin.cust.short}`, mw__asset: fin.id, mw__job_type: 'Preventive maintenance', mw__priority: 'P3', mw__reported_on: istDate(-1, c.now), mw__assignee: t.personId!, mw__status: 'Closed', mw__checkin: around(r, fin.at, 25), mw__resolution: r.pick(RESOLUTION[fin.cat]), mw__parts_cost: 0, mw__signed_by: contacts.get(fin.cust.name)! },
        { place: t.place!, vertical: 'Maintenance contracts', daysAgo: 0, hour: 9 },
      )
      const a = r.pick(mine)
      c.create('mw__work_order', { mw__title: `Breakdown · ${a.name} · ${a.cust.short}`, mw__asset: a.id, mw__job_type: 'Breakdown', mw__priority: 'P2', mw__reported_on: istDate(-1, c.now), mw__assignee: t.personId!, mw__status: 'Assigned' }, { place: t.place!, vertical: 'Repair', daysAgo: 1, hour: 17 })
    }
    // Expensive repairs that need the centre manager's go-ahead on parts (approvals below).
    for (let i = 0; i < 7; i++) {
      const a = r.pick(assets)
      const tech = r.pick(c.officers(a.centre.code))
      const bm = c.at(a.centre.code, 'branch_manager')[0]
      const ago = r.int(1, 12)
      const made = c.create(
        'mw__work_order',
        { mw__title: `Breakdown · ${a.name} · ${a.cust.short} (${r.pick(PARTS).toLowerCase()} needed)`, mw__asset: a.id, mw__job_type: 'Breakdown', mw__priority: r.pick(['P1', 'P2']), mw__reported_on: istDate(-ago, c.now), mw__parts_cost: rupees(r, 12000, 65000, 500), mw__status: 'New' },
        { place: a.centre.code, vertical: 'Repair', daysAgo: ago, hour: 9 },
      )
      parts.push({ id: made.id, tech: tech.u, bm: bm.u, how: i < 3 ? 'pending' : i < 6 ? 'approved' : 'rejected', ago })
    }
  }

  const approvals = (c: Ctx) => {
    for (const x of parts) {
      const tech = c.people.get(x.tech)!
      if (!c.transition(x.bm, 'mw__work_order', x.id, 'assign', { values: { mw__assignee: tech.personId! }, daysAgo: x.ago, hour: 10 })) continue
      if (!c.transition(x.tech, 'mw__work_order', x.id, 'start', { daysAgo: x.ago, hour: 12 })) continue
      if (!c.transition(x.tech, 'mw__work_order', x.id, 'parts', { values: { mw__resolution: 'Faulty part found and replaced once the stock arrives; the unit is isolated until then.' }, daysAgo: Math.max(0, x.ago - 1), hour: 11 })) continue
      if (x.how === 'pending') continue
      if (x.how === 'rejected') c.decide(x.bm, 'mw__work_order', x.id, 'reject', 'Please get two quotes for this part before we approve it.', { daysAgo: Math.max(0, x.ago - 1), hour: 15 })
      else c.decide(x.bm, 'mw__work_order', x.id, 'approve', 'Approved against the maintenance contract.', { daysAgo: Math.max(0, x.ago - 1), hour: 15 })
    }
  }

  return {
    key: 'svc',
    module: 'field-service',
    company: 'Coolserve Technical Services',
    about: 'Chillers, DG sets, lifts, ATMs and UPS systems at hospitals, malls, banks, hotels and IT parks in Bengaluru and Chennai. Breakdown and maintenance work orders, with parts approval by the service centre manager.',
    names: 'kn',
    try: [
      'Service centre managers have parts requests waiting (repairs needing parts above ₹10,000): see the Note column.',
      '`svc.service1` (Repair) and `svc.service2` (Installation, Maintenance contracts) see different work orders. Assets show their maintenance-contract end dates; Admin → Maps & areas can heat faulty equipment.',
      '`svc.fo1` has jobs due today; `svc.fo2` has a sample work day in progress.',
    ],
    admin: { u: 'svc.admin', name: 'Meera Iyer' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
