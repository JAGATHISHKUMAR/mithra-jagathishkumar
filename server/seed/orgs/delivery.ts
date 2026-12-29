/**
 * SwiftKart Logistics (demo): last-mile delivery for online sellers in Mumbai and Pune.
 * Region → City → Hub. Five hubs, merchants, and about three hundred parcels over the last week and the next day,
 * with cash on delivery, failed attempts and their reasons, and returns to the hub that the hub manager approves.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, locality, personName, rng, rupees } from '../lib.ts'
import { p, staffName } from './common.ts'

type Hub = { code: string; name: string; city: 'bom' | 'pnq'; cityCode: string; locality: string }
const HUBS: Hub[] = [
  { code: 'HB-AND', name: 'Andheri hub', city: 'bom', cityCode: 'CT-BOM', locality: 'Andheri' },
  { code: 'HB-THN', name: 'Thane hub', city: 'bom', cityCode: 'CT-BOM', locality: 'Thane' },
  { code: 'HB-VSH', name: 'Vashi hub', city: 'bom', cityCode: 'CT-BOM', locality: 'Vashi' },
  { code: 'HB-KTH', name: 'Kothrud hub', city: 'pnq', cityCode: 'CT-PNQ', locality: 'Kothrud' },
  { code: 'HB-HDP', name: 'Hadapsar hub', city: 'pnq', cityCode: 'CT-PNQ', locality: 'Hadapsar' },
]
const MERCHANTS = ['Urban Threads Fashion', 'NutriBowl Foods', 'GadgetHub Electronics', 'BookNest', 'PetPal Supplies', 'GlowUp Beauty', 'HomeNest Decor', 'FreshBox Grocers']
const BUILDINGS = ['Shree Krupa', 'Sai Residency', 'Sunrise Heights', 'Green Park Apartments', 'Ganesh Nagar', 'Lotus Towers', 'Shanti Niwas', 'Palm Grove', 'Om Sai Chawl', 'Kalpavruksha Society']
const STREETS = ['Station Road', 'Link Road', 'MG Road', 'Gandhi Nagar Road', 'College Road', 'Temple Road', 'Market Road', 'Lane 4']
const RECEIVERS = ['Self', 'Security guard', 'Neighbour', 'Family member', 'Reception']
const FAILS = ['Customer not available', 'Address not found', 'Refused', 'Cash not ready', 'Other'] as const

const INCENTIVES: IncentiveRule[] = [
  { kind: 'levels', object: 'mw__delivery', levels: [{ from: 1, amount: 12 }, { from: 150, amount: 14 }, { from: 250, amount: 16 }] },
  { kind: 'target', object: 'mw__delivery', count: 200, bonus: 1500 },
]

function places(): PlaceSpec[] {
  const bom = locality('bom', 'Dadar')
  const pnq = locality('pnq', 'Shivajinagar')
  const out: PlaceSpec[] = [
    { code: 'RG-W', name: 'West Region', level: 'region', at: { lat: bom.lat, lng: bom.lng }, address: 'SwiftKart regional office, Mumbai' },
    { code: 'CT-BOM', name: 'Mumbai', level: 'city', parent: 'RG-W', at: { lat: bom.lat, lng: bom.lng } },
    { code: 'CT-PNQ', name: 'Pune', level: 'city', parent: 'RG-W', at: { lat: pnq.lat, lng: pnq.lng } },
  ]
  for (const h of HUBS) {
    const l = locality(h.city, h.locality)
    out.push({ code: h.code, name: h.name, level: 'hub', parent: h.cityCode, at: { lat: l.lat, lng: l.lng }, address: `SwiftKart ${h.name}, ${h.locality}, ${l.city.name}` })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:dlv')
  const out: PersonSpec[] = [
    p('dlv.head', 'Rohan Mehta', 'Business Head'),
    p('dlv.hr', 'Smita Kulkarni', 'hr'),
    p('dlv.city1', 'Sunil Pawar', 'City Manager', { place: 'CT-BOM', boss: 'dlv.head' }),
    p('dlv.city2', 'Archana Joshi', 'City Manager', { place: 'CT-PNQ', boss: 'dlv.head' }),
  ]
  HUBS.forEach((h, i) => {
    out.push(p(`dlv.hm${i + 1}`, staffName(r, 'mr'), 'Hub Manager', { place: h.code, boss: h.city === 'bom' ? 'dlv.city1' : 'dlv.city2' }))
    for (let k = 0; k < 2; k++) {
      const n = i * 2 + k + 1
      out.push(p(`dlv.fo${n}`, staffName(r, 'mr', 'm'), 'field_officer', { place: h.code, boss: `dlv.hm${i + 1}`, live: n % 3 === 0 }))
    }
  })
  return out
}

export function delivery(): OrgSpec {
  const returns: { id: string; rider: string; hm: string; how: string; ago: number }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    const hubIds = new Map<string, { id: string; at: { lat: number; lng: number } }>()
    HUBS.forEach((h, i) => {
      const l = locality(h.city, h.locality)
      const at = around(r, { lat: l.lat, lng: l.lng }, 250)
      const hm = c.people.get(`dlv.hm${i + 1}`)!
      const made = c.create('mw__hub', { mw__name: h.name, mw__location: at, mw__manager: hm.name }, { place: h.code, daysAgo: r.int(200, 600) })
      hubIds.set(h.code, { id: made.id, at })
    })
    const merchants: { id: string; name: string }[] = []
    MERCHANTS.forEach((name, i) => {
      const city = i % 3 === 2 ? 'pnq' : 'bom'
      const l = locality(city, city === 'bom' ? r.pick(['Andheri', 'Goregaon', 'Malad', 'Powai']) : r.pick(['Baner', 'Kothrud', 'Hadapsar']))
      const made = c.create(
        'mw__customer',
        { mw__name: name, mw__contact_person: personName(r, 'mr', r.pick(['f', 'm'] as const), 'full'), mw__phone: fakePhone(7000 + i), mw__email: `ops@${name.toLowerCase().replace(/[^a-z]/g, '')}.example.com`, mw__address: `Unit ${r.int(1, 40)}, ${r.pick(['Industrial Estate', 'Warehouse Complex', 'Business Park'])}, ${l.name}, ${l.city.name}`, mw__location: around(r, { lat: l.lat, lng: l.lng }, 700), mw__customer_since: istDate(-r.int(150, 900), c.now), mw__status: 'Active' },
        { place: city === 'bom' ? 'CT-BOM' : 'CT-PNQ', daysAgo: r.int(100, 400) },
      )
      merchants.push({ id: made.id, name })
    })

    let awb = 0
    const make = (h: Hub, ago: number, status: string, forceRider?: string) => {
      const riders = c.officers(h.code)
      const rider = forceRider ? c.people.get(forceRider)! : r.pick(riders)
      const hub = hubIds.get(h.code)!
      const merchant = r.pick(merchants)
      const cod = r.chance(0.4) ? rupees(r, 199, 4999, 10) : 0
      const vertical = r.weighted([['Standard', 65], ['Express', 25], ['Returns', 10]] as const)
      const drop = around(r, hub.at, 5500, 300)
      const failed = status === 'Failed attempt' || status === 'Returned to hub'
      const made = c.create(
        'mw__delivery',
        {
          mw__awb: `SKL${String(100000000 + ++awb * 7 + r.int(0, 6))}`, mw__hub: hub.id, mw__customer: personName(r, 'mr', r.chance(0.5) ? 'f' : 'm', 'full'), mw__account: merchant.id, mw__phone: fakePhone(8000 + awb),
          mw__address: `${r.int(1, 60)}${r.pick(['A', 'B', '', ''])}, ${r.pick(BUILDINGS)}, ${r.pick(STREETS)}, ${h.locality}`, mw__drop: drop, mw__slot: r.pick(['Morning', 'Afternoon', 'Evening']), mw__cod: cod,
          mw__assignee: rider.personId!, mw__delivery_date: istDate(-ago, c.now), mw__status: status,
          ...(status === 'Delivered' ? { mw__received_by: r.pick(RECEIVERS) } : {}),
          ...(failed ? { mw__failure_reason: r.pick(FAILS) } : {}),
        },
        { place: h.code, vertical, daysAgo: Math.max(0, ago), hour: r.int(7, 10) },
      )
      return { id: made.id, rider: rider.u }
    }

    for (const h of HUBS) {
      for (let i = 0; i < 60; i++) {
        const day = r.weighted([[6, 9], [5, 9], [4, 9], [3, 9], [2, 9], [1, 9], [0, 30], [-1, 16]] as const)
        if (day === -1) {
          make(h, -1, 'Created')
          continue
        }
        const status =
          day === 0 ? r.weighted([['Out for delivery', 48], ['Delivered', 22], ['Created', 22], ['Failed attempt', 8]] as const)
          : r.weighted([['Delivered', 84], ['Returned to hub', 6], ['Failed attempt', 6], ['Created', 2], ['Out for delivery', 2]] as const)
        make(h, day, status)
      }
      // Parcels that were refused or could not be delivered and are being returned (approvals below).
      const hm = c.at(h.code, 'branch_manager')[0]
      for (let k = 0; k < 3; k++) {
        const ago = r.int(1, 5)
        const rider = r.pick(c.officers(h.code))
        const x = make(h, ago, 'Created', rider.u)
        returns.push({ id: x.id, rider: x.rider, hm: hm.u, how: k === 0 ? 'pending' : k === 1 ? 'approved' : r.pick(['pending', 'approved', 'rejected']), ago })
      }
    }
    // Every rider has a round to do today.
    for (const rider of c.officers()) {
      const h = HUBS.find((x) => x.code === rider.place)!
      for (let k = 0; k < 6; k++) make(h, 0, k < 3 ? 'Out for delivery' : k === 3 ? 'Created' : 'Delivered', rider.u)
    }
  }

  const approvals = (c: Ctx) => {
    for (const x of returns) {
      if (!c.transition(x.rider, 'mw__delivery', x.id, 'dispatch', { daysAgo: x.ago, hour: 9 })) continue
      if (!c.transition(x.rider, 'mw__delivery', x.id, 'fail', { values: { mw__failure_reason: c.r.pick(['Customer not available', 'Refused', 'Address not found']) }, daysAgo: x.ago, hour: 15 })) continue
      if (!c.transition(x.rider, 'mw__delivery', x.id, 'return', { comment: 'Two attempts made; the customer asked for the parcel to go back to the seller.', daysAgo: Math.max(0, x.ago - 1), hour: 10 })) continue
      if (x.how === 'pending') continue
      if (x.how === 'rejected') c.decide(x.hm, 'mw__delivery', x.id, 'reject', 'Try once more tomorrow with a call ahead; the customer has now confirmed they will be home.', { daysAgo: Math.max(0, x.ago - 1), hour: 13 })
      else c.decide(x.hm, 'mw__delivery', x.id, 'approve', 'Return to the seller approved.', { daysAgo: Math.max(0, x.ago - 1), hour: 13 })
    }
  }

  return {
    key: 'dlv',
    module: 'last-mile-delivery',
    company: 'SwiftKart Logistics',
    about: 'Parcels for online sellers delivered from five hubs in Mumbai and Pune: cash on delivery, failed attempts with reasons, proof of delivery, and returns to the hub that the hub manager approves.',
    names: 'mr',
    try: [
      'Hub managers have returns waiting for approval (see the Note column); city managers see their whole city.',
      '`dlv.fo1` has a round for today (parcels out for delivery, cash on delivery); Deliveries → Map → Heatmap “Failed or returned” shows where parcels fail.',
      '`dlv.fo3` has a sample work day in progress.',
    ],
    admin: { u: 'dlv.admin', name: 'Neha Deshpande' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
