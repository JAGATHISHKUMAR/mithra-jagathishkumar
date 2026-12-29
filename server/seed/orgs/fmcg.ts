/**
 * Marigold Foods & Beverages (demo): general-trade and modern-trade distribution in Bengaluru and Hyderabad.
 * Zone → State → Territory → Beat. Outlets with a health colour, and sales orders: small ones confirm at once, big
 * orders or deep discounts go to the area sales manager (and head office above ₹2 lakh). Secunderabad and Ameerpet
 * have more red outlets on purpose.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, locality, personName, rng, rupees, type NameRegion } from '../lib.ts'
import { p, staffName } from './common.ts'

type Beat = { code: string; territory: string; city: 'blr' | 'hyd'; locality: string; red: number; reps: number; names: NameRegion }
const BEATS: Beat[] = [
  { code: 'BT-JAY', territory: 'TR-BLRS', city: 'blr', locality: 'Jayanagar', red: 8, reps: 2, names: 'kn' },
  { code: 'BT-JPN', territory: 'TR-BLRS', city: 'blr', locality: 'JP Nagar', red: 6, reps: 1, names: 'kn' },
  { code: 'BT-BNK', territory: 'TR-BLRS', city: 'blr', locality: 'Banashankari', red: 12, reps: 1, names: 'kn' },
  { code: 'BT-IND', territory: 'TR-BLRE', city: 'blr', locality: 'Indiranagar', red: 10, reps: 2, names: 'kn' },
  { code: 'BT-KOR', territory: 'TR-BLRE', city: 'blr', locality: 'Koramangala', red: 7, reps: 1, names: 'kn' },
  { code: 'BT-SEC', territory: 'TR-HYDC', city: 'hyd', locality: 'Secunderabad', red: 31, reps: 2, names: 'te' },
  { code: 'BT-AME', territory: 'TR-HYDC', city: 'hyd', locality: 'Ameerpet', red: 19, reps: 1, names: 'te' },
]

const NAMES: Record<string, string[]> = {
  Kirana: ['Sri Venkateshwara Provision Stores', 'Annapoorna General Stores', 'Lakshmi Kirana', 'New Balaji Stores', 'Sri Ganesh Traders', 'Ayyappa Provisions', 'Maruthi Stores', 'Sri Krishna General Stores', 'Shanthi Super Bazaar', 'Nandini Stores', 'Sai Baba Provisions', 'Raghavendra Kirana', 'Mahalakshmi Stores', 'Ganapathi Provision', 'Bhagyalakshmi Stores', 'Om Sai General Store'],
  Supermarket: ['Daily Needs Supermarket', 'FreshKart Hypermart', 'Green Basket Mart', 'Value Bazaar', 'Family Super Mart', 'City Fresh Mart'],
  'Medical store': ['Lifeline Medicals', 'Sri Sai Medicals', 'Health First Pharmacy', 'Wellcare Medicals', 'Arogya Medicals', 'Care & Cure Pharmacy'],
  'Pan shop': ['Raju Pan Corner', 'Krishna Pan Shop', 'Ganesh Pan & Cold Drinks', 'Shiva Tea & Pan', 'Sri Ram Paan Shop'],
  Wholesaler: ['Sri Lakshmi Traders (Wholesale)', 'Balaji Distributors', 'Venkat Wholesale Mart', 'Mahavir Trading Co.', 'Sri Durga Distributors'],
}
const TYPE_MIX = [['Kirana', 56], ['Supermarket', 9], ['Medical store', 12], ['Pan shop', 13], ['Wholesaler', 10]] as const
const VALUE: Record<string, [number, number]> = { Kirana: [3000, 25000], Supermarket: [40000, 300000], 'Medical store': [2000, 12000], 'Pan shop': [1500, 8000], Wholesaler: [50000, 400000] }
const CREDIT: Record<string, [number, number]> = { Kirana: [10000, 50000], Supermarket: [100000, 400000], 'Medical store': [10000, 40000], 'Pan shop': [5000, 20000], Wholesaler: [150000, 500000] }

const INCENTIVES: IncentiveRule[] = [
  { kind: 'share_of_field', object: 'mw__sales_order', field: 'mw__value', percent: 0.5 },
  { kind: 'per_item', object: 'mw__sales_order', amount: 25 },
  { kind: 'target', object: 'mw__sales_order', count: 30, bonus: 1000 },
]

function places(): PlaceSpec[] {
  const blr = locality('blr', 'MG Road')
  const hyd = locality('hyd', 'Begumpet')
  const out: PlaceSpec[] = [
    { code: 'ZN-S', name: 'South Zone', level: 'zone', at: { lat: blr.lat, lng: blr.lng }, address: 'Marigold zonal office, Bengaluru' },
    { code: 'ST-KA', name: 'Karnataka', level: 'state', parent: 'ZN-S', at: { lat: blr.lat, lng: blr.lng } },
    { code: 'ST-TG', name: 'Telangana', level: 'state', parent: 'ZN-S', at: { lat: hyd.lat, lng: hyd.lng } },
    { code: 'TR-BLRS', name: 'Bengaluru South', level: 'territory', parent: 'ST-KA', at: { lat: 12.918, lng: 77.585 } },
    { code: 'TR-BLRE', name: 'Bengaluru East', level: 'territory', parent: 'ST-KA', at: { lat: 12.955, lng: 77.632 } },
    { code: 'TR-HYDC', name: 'Hyderabad Central', level: 'territory', parent: 'ST-TG', at: { lat: 17.44, lng: 78.47 } },
  ]
  for (const b of BEATS) {
    const l = locality(b.city, b.locality)
    out.push({ code: b.code, name: `${b.locality} beat`, level: 'beat', parent: b.territory, at: { lat: l.lat, lng: l.lng } })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:fmcg')
  const out: PersonSpec[] = [
    p('fmcg.head', 'Nikhil Rao', 'Business Head'),
    p('fmcg.sales1', 'Anita Desai', 'Sales Head', { verticals: ['General trade'] }),
    p('fmcg.sales2', 'Rajiv Menon', 'Sales Head', { verticals: ['Modern trade', 'HoReCa'] }),
    p('fmcg.hr', 'Kavitha Reddy', 'hr'),
    p('fmcg.zonal', 'Sandeep Kulkarni', 'Zonal Sales Manager', { place: 'ZN-S' }),
    p('fmcg.asm1', staffName(r, 'kn'), 'Area Sales Manager', { place: 'TR-BLRS', boss: 'fmcg.zonal' }),
    p('fmcg.asm2', staffName(r, 'kn'), 'Area Sales Manager', { place: 'TR-BLRE', boss: 'fmcg.zonal' }),
    p('fmcg.asm3', staffName(r, 'te'), 'Area Sales Manager', { place: 'TR-HYDC', boss: 'fmcg.zonal' }),
  ]
  let n = 0
  for (const b of BEATS) {
    const asm = b.territory === 'TR-BLRS' ? 'fmcg.asm1' : b.territory === 'TR-BLRE' ? 'fmcg.asm2' : 'fmcg.asm3'
    for (let k = 0; k < b.reps; k++) {
      n++
      out.push(p(`fmcg.fo${n}`, staffName(r, b.names), 'field_officer', { place: b.code, boss: asm, live: n % 3 === 0 }))
    }
  }
  return out
}

type Outlet = { id: string; name: string; type: string; beat: Beat; vertical: string }

export function fmcg(): OrgSpec {
  const outlets: Outlet[] = []
  const flow: { id: string; rep: string; asm: string; admin: boolean; how: string; ago: number; value: number }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    const used = new Set<string>()
    let phone = 3000
    for (const b of BEATS) {
      const loc = locality(b.city, b.locality)
      const center = { lat: loc.lat, lng: loc.lng }
      // The health mix of a beat is exact (so the story it tells is the one intended), in a shuffled order.
      const red = Math.round((16 * b.red) / 100)
      const healths = r.shuffle([...Array<string>(red).fill('Red'), ...Array<string>(3).fill('Amber'), ...Array<string>(16 - red - 3).fill('Green')])
      for (let i = 0; i < 16; i++) {
        const type = r.weighted(TYPE_MIX)
        let base = `${r.pick(NAMES[type])}, ${b.locality}`
        for (let n = 2; used.has(base); n++) base = `${r.pick(NAMES[type])}, ${b.locality} ${n}`
        used.add(base)
        const health = healths[i]
        const credit = rupees(r, CREDIT[type][0], CREDIT[type][1], 5000)
        const vertical = type === 'Supermarket' ? 'Modern trade' : 'General trade'
        const made = c.create(
          'mw__outlet',
          { mw__name: base, mw__outlet_type: type, mw__beat: `${b.locality} beat`, mw__location: around(r, center, 1500, 80), mw__owner: personName(r, b.names, r.chance(0.2) ? 'f' : 'm', 'full'), mw__phone: fakePhone(phone++), mw__health: health, mw__credit_limit: credit },
          { place: b.code, vertical, daysAgo: r.int(60, 400) },
        )
        outlets.push({ id: made.id, name: base, type, beat: b, vertical })
      }
    }

    // ---- Orders over the last month.
    let seq = 1000
    const make = (o: Outlet, ago: number, over?: { value?: number; discount?: number }) => {
      const reps = c.officers(o.beat.code)
      const rep = r.pick(reps)
      const value = over?.value ?? rupees(r, VALUE[o.type][0], VALUE[o.type][1], o.type === 'Supermarket' || o.type === 'Wholesaler' ? 500 : 50)
      const discount = over?.discount ?? r.weighted([[0, 45], [2, 20], [3, 15], [5, 10], [8, 7], [12, 3]] as const)
      const terms = o.type === 'Supermarket' || o.type === 'Wholesaler' ? r.weighted([['15 days credit', 60], ['7 days credit', 30], ['Cash', 10]] as const) : r.weighted([['Cash', 50], ['7 days credit', 35], ['15 days credit', 15]] as const)
      const needs = discount > 5 || value > 50000
      const base = { mw__title: `SO-${++seq} · ${o.name}`, mw__outlet: o.id, mw__order_date: istDate(-ago, c.now), mw__value: value, mw__discount_pct: discount, mw__payment_terms: terms, mw__assignee: rep.personId! }
      const place = { place: o.beat.code, vertical: o.vertical, daysAgo: ago, hour: r.int(10, 17) }
      if (needs) {
        // These start as drafts and go through the manager (approvals below).
        const made = c.create('mw__sales_order', { ...base, mw__status: 'Draft', ...(r.chance(0.3) ? { mw__notes: 'Festival stocking; the outlet asked for the scheme rate.' } : {}) }, place)
        const how = ago > 6 ? r.weighted([['approved', 75], ['rejected', 12], ['pending', 13]] as const) : ago > 1 ? r.weighted([['approved', 40], ['rejected', 10], ['pending', 50]] as const) : 'pending'
        flow.push({ id: made.id, rep: rep.u, asm: rep.boss!, admin: value > 200000, how, ago, value })
        return
      }
      const status = ago > 6 ? r.weighted([['Delivered', 75], ['Cancelled', 5], ['Dispatched', 10], ['Confirmed', 10]] as const) : ago > 1 ? r.weighted([['Delivered', 40], ['Dispatched', 35], ['Confirmed', 25]] as const) : r.weighted([['Confirmed', 50], ['Draft', 30], ['Dispatched', 20]] as const)
      c.create('mw__sales_order', { ...base, mw__status: status, ...(status === 'Delivered' ? { mw__delivered_on: istDate(-Math.max(0, ago - r.int(1, 3)), c.now) } : {}) }, place)
    }
    for (const o of outlets) {
      const n = o.type === 'Supermarket' || o.type === 'Wholesaler' ? r.int(2, 4) : r.int(1, 3)
      for (const ago of r.sample(Array.from({ length: 30 }, (_, i) => i + 1), n)) make(o, ago)
    }
    // Every rep has orders on today's list, and an old draft nobody has confirmed.
    for (const rep of c.officers()) {
      const mine = outlets.filter((o) => o.beat.code === rep.place)
      for (let k = 0; k < 2; k++) {
        const o = r.pick(mine)
        const value = rupees(r, VALUE[o.type][0], Math.min(VALUE[o.type][1], 45000), 50)
        c.create(
          'mw__sales_order',
          { mw__title: `SO-${++seq} · ${o.name}`, mw__outlet: o.id, mw__order_date: istDate(0, c.now), mw__value: value, mw__discount_pct: r.pick([0, 2, 3]), mw__payment_terms: 'Cash', mw__assignee: rep.personId!, mw__status: k ? 'Confirmed' : 'Draft' },
          { place: o.beat.code, vertical: o.vertical, daysAgo: 0, hour: 10 },
        )
      }
      const done = r.pick(mine)
      c.create(
        'mw__sales_order',
        { mw__title: `SO-${++seq} · ${done.name}`, mw__outlet: done.id, mw__order_date: istDate(-2, c.now), mw__value: rupees(r, 3000, 20000, 50), mw__discount_pct: 0, mw__payment_terms: 'Cash', mw__assignee: rep.personId!, mw__status: 'Delivered', mw__delivered_on: istDate(0, c.now) },
        { place: done.beat.code, vertical: done.vertical, daysAgo: 0, hour: 9 },
      )
      const o = r.pick(mine)
      c.create(
        'mw__sales_order',
        { mw__title: `SO-${++seq} · ${o.name}`, mw__outlet: o.id, mw__order_date: istDate(-3, c.now), mw__value: rupees(r, 4000, 20000, 50), mw__discount_pct: 2, mw__payment_terms: '7 days credit', mw__assignee: rep.personId!, mw__status: 'Draft' },
        { place: o.beat.code, vertical: o.vertical, daysAgo: 3, hour: 12 },
      )
    }
  }

  const approvals = (c: Ctx) => {
    for (const f of flow) {
      if (!c.transition(f.rep, 'mw__sales_order', f.id, 'submit', { daysAgo: f.ago, hour: 12 })) continue
      if (f.how === 'pending') continue
      const day = Math.max(0, f.ago - 1)
      if (f.how === 'rejected') {
        c.decide(f.asm, 'mw__sales_order', f.id, 'reject', 'The scheme discount is not approved for this outlet. Please resubmit at the normal rate.', { daysAgo: day, hour: 11 })
        continue
      }
      if (!c.decide(f.asm, 'mw__sales_order', f.id, 'approve', 'Fine for the festival stocking.', { daysAgo: day, hour: 11 })) continue
      if (f.admin && !c.decide(c.spec.admin.u, 'mw__sales_order', f.id, 'approve', 'Approved.', { daysAgo: day, hour: 15 })) continue
      // An approved order goes out and, if it is old enough, arrives.
      if (f.ago > 3) {
        c.transition(f.rep, 'mw__sales_order', f.id, 'dispatch', { daysAgo: Math.max(0, f.ago - 2), hour: 10 })
        if (f.ago > 5) c.transition(f.rep, 'mw__sales_order', f.id, 'deliver', { values: { mw__delivered_on: istDate(-Math.max(0, f.ago - 4), c.now) }, daysAgo: Math.max(0, f.ago - 4), hour: 14 })
      }
    }
  }

  return {
    key: 'fmcg',
    module: 'fmcg-distribution',
    company: 'Marigold Foods & Beverages',
    about: 'Kirana, supermarket, medical and wholesale outlets on sales beats in Bengaluru and Hyderabad, with sales orders that need the area manager (and head office for big ones). Secunderabad has the most red outlets.',
    names: 'kn',
    try: [
      'Area sales managers have orders waiting for approval (a discount above 5% or an order above ₹50,000); above ₹2 lakh they also need `fmcg.admin` (see the Note column).',
      'Secunderabad has the most red outlets: `fmcg.asm3` → Outlets → Map → Heatmap “Red outlets”.',
      '`fmcg.sales1` sees General trade only; `fmcg.sales2` sees Modern trade. `fmcg.fo1` sees only their own beat.',
    ],
    admin: { u: 'fmcg.admin', name: 'Shilpa Gowda' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
