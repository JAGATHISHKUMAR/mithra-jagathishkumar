/**
 * Sentinel Quality & Compliance Services (demo): third-party inspection and audit across Bengaluru, Chennai and
 * Hyderabad. Region → City → Office. Clients (retail chains, restaurants, cold storage, towers, pharmacies), their
 * sites, and inspections that go through the real workflow: review by the office manager, corrective action for
 * failures, fix verification. A few sites are persistently poor, so the heatmap has hot spots.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istDate, locality, personName, rng, type NameRegion } from '../lib.ts'
import { p, staffName } from './common.ts'

type Office = { code: string; name: string; city: 'blr' | 'maa' | 'hyd'; cityCode: string; localities: string[]; names: NameRegion; hub: string }
const OFFICES: Office[] = [
  { code: 'OF-BLRE', name: 'Bengaluru East office', city: 'blr', cityCode: 'CT-BLR', localities: ['Indiranagar', 'Koramangala', 'Marathahalli', 'Whitefield', 'HSR Layout', 'Domlur'], names: 'kn', hub: 'Indiranagar' },
  { code: 'OF-BLRW', name: 'Bengaluru West office', city: 'blr', cityCode: 'CT-BLR', localities: ['Rajajinagar', 'Malleshwaram', 'Yeshwanthpur', 'Peenya', 'Vijayanagar'], names: 'kn', hub: 'Rajajinagar' },
  { code: 'OF-MAA', name: 'Chennai office', city: 'maa', cityCode: 'CT-MAA', localities: ['Guindy', 'T. Nagar', 'Adyar', 'Velachery', 'Anna Nagar'], names: 'ta', hub: 'Guindy' },
  { code: 'OF-HYD', name: 'Hyderabad office', city: 'hyd', cityCode: 'CT-HYD', localities: ['Madhapur', 'Gachibowli', 'Kondapur', 'Ameerpet', 'Banjara Hills'], names: 'te', hub: 'Madhapur' },
]

const CLIENTS = [
  { name: 'Freshbasket Supermarkets', short: 'Freshbasket', site: 'Retail store', lists: ['Retail execution', 'Fire safety'], weight: 30 },
  { name: 'Spice Route Restaurants', short: 'Spice Route', site: 'Restaurant kitchen', lists: ['Food safety', 'Fire safety'], weight: 22 },
  { name: 'Metro Cold Storage', short: 'Metro Cold', site: 'Warehouse', lists: ['Cold chain', 'Fire safety'], weight: 14 },
  { name: 'TowerLink Infra', short: 'TowerLink', site: 'Telecom tower', lists: ['Fire safety'], weight: 12 },
  { name: 'CarePlus Pharmacies', short: 'CarePlus', site: 'Pharmacy', lists: ['Retail execution', 'Cold chain'], weight: 14 },
  { name: 'Urban Kitchens', short: 'Urban Kitchens', site: 'Restaurant kitchen', lists: ['Food safety'], weight: 8 },
] as const

const FINDINGS: Record<string, string[]> = {
  'Food safety': ['Handwash station at the kitchen entry had no soap.', 'Cooked and raw food stored on the same rack in the walk-in.', 'Two staff on the line were not wearing hairnets.', 'Expired items found in dry store: 6 packs of cooking oil.', 'Pest-control record not updated for the last two months.'],
  'Fire safety': ['Fire extinguisher at the rear exit expired in March.', 'Emergency exit partly blocked by stacked cartons.', 'Smoke detector in the store room not working.', 'No fire drill record for the last six months.'],
  'Retail execution': ['Price tags missing on 14 items in aisle 3.', 'Promotional display for the festive offer not in place.', 'Shelf gaps on fast-moving items at the time of visit.', 'Billing counter had no board with refund policy.'],
  'Cold chain': ['Freezer temperature at −9°C against −18°C required.', 'Temperature log not filled for two shifts.', 'Door seal on the chiller damaged; frost on the evaporator.', 'Products stacked above the load line in the cold room.'],
}
const CAPA = ['Replaced the damaged seal and logged the temperature for 48 hours.', 'Extinguishers refilled and tagged; staff briefed.', 'Display corrected and price tags reprinted; photo attached.', 'Kitchen retrained; soap and hairnets stocked; supervisor checks daily.', 'Cartons moved out; exit marked with floor tape.']
const CONTACT_REGION: NameRegion = 'kn'

const INCENTIVES: IncentiveRule[] = [
  { kind: 'per_item', object: 'mw__inspection', amount: 120 },
  { kind: 'per_item', object: 'mw__inspection', amount: 80, when: { field: 'mw__result', value: 'Fail' } },
  { kind: 'target', object: 'mw__inspection', count: 20, bonus: 1500 },
]

function places(): PlaceSpec[] {
  const blr = locality('blr', 'MG Road')
  const out: PlaceSpec[] = [{ code: 'RG-S', name: 'South Region', level: 'region', at: { lat: blr.lat, lng: blr.lng }, address: 'Sentinel regional office, Bengaluru' }]
  for (const c of [{ code: 'CT-BLR', name: 'Bengaluru', city: 'blr', loc: 'MG Road' }, { code: 'CT-MAA', name: 'Chennai', city: 'maa', loc: 'T. Nagar' }, { code: 'CT-HYD', name: 'Hyderabad', city: 'hyd', loc: 'Banjara Hills' }] as const) {
    const l = locality(c.city, c.loc)
    out.push({ code: c.code, name: c.name, level: 'city', parent: 'RG-S', at: { lat: l.lat, lng: l.lng } })
  }
  for (const o of OFFICES) {
    const l = locality(o.city, o.hub)
    out.push({ code: o.code, name: o.name, level: 'office', parent: o.cityCode, at: { lat: l.lat, lng: l.lng }, address: `Sentinel, ${o.name}, ${o.hub}, ${l.city.name}` })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:ins')
  const out: PersonSpec[] = [p('ins.head', 'Arvind Rao', 'Business Head'), p('ins.hr', 'Sheela Pillai', 'hr'), p('ins.region', 'Gopal Krishnan', 'Regional Audit Manager', { place: 'RG-S' })]
  OFFICES.forEach((o, i) => {
    out.push(p(`ins.bm${i + 1}`, staffName(r, o.names), 'branch_manager', { place: o.code, boss: 'ins.region' }))
    for (let k = 0; k < 2; k++) {
      const n = i * 2 + k + 1
      out.push(p(`ins.fo${n}`, staffName(r, o.names), 'field_officer', { place: o.code, boss: `ins.bm${i + 1}`, live: n % 3 === 1 }))
    }
  })
  return out
}

type Site = { id: string; name: string; office: Office; client: (typeof CLIENTS)[number]; quality: number; at: { lat: number; lng: number }; vertical: string }
const verticalOf = (checklist: string) => (checklist === 'Food safety' || checklist === 'Cold chain' ? 'Food safety' : checklist === 'Fire safety' ? 'Compliance' : 'Store audit')

export function audit(): OrgSpec {
  const sites: Site[] = []
  const planned: { id: string; fo: string; bm: string; how: string; date: number }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    // ---- Clients (customers).
    const clientIds = new Map<string, string>()
    const inspectors = c.officers()
    CLIENTS.forEach((cl, i) => {
      const hq = locality('blr', r.pick(['MG Road', 'Indiranagar', 'Koramangala', 'Rajajinagar']))
      const made = c.create(
        'mw__customer',
        {
          mw__name: cl.name, mw__contact_person: personName(r, CONTACT_REGION, r.pick(['f', 'm'] as const), 'full'), mw__phone: fakePhone(2000 + i),
          mw__email: `quality@${cl.short.toLowerCase().replace(/[^a-z]/g, '')}.example.com`, mw__address: `${r.int(10, 99)}, ${r.pick(['Main Road', 'Cross Road', 'Business Avenue'])}, ${hq.name}, Bengaluru`,
          mw__location: around(r, { lat: hq.lat, lng: hq.lng }, 400), mw__owner: inspectors[i % inspectors.length].personId!, mw__customer_since: istDate(-r.int(200, 1400), c.now), mw__status: i === 5 ? 'On hold' : 'Active',
        },
        { place: 'RG-S', daysAgo: r.int(120, 400) } // clients with sites in several cities: every office of the region sees them,
      )
      clientIds.set(cl.name, made.id)
    })

    // ---- Sites: nine in each office's neighbourhoods.
    const used = new Set<string>()
    for (const o of OFFICES) {
      for (let i = 0; i < 9; i++) {
        const cl = r.weighted(CLIENTS.map((x) => [x, x.weight] as const))
        const loc = locality(o.city, o.localities[i % o.localities.length])
        let name = `${cl.short} · ${loc.name}`
        for (let n = 2; used.has(name); n++) name = `${cl.short} · ${loc.name} ${n}`
        used.add(name)
        const at = around(r, { lat: loc.lat, lng: loc.lng }, 1400, 150)
        // Some sites are persistently poor, some persistently good.
        const quality = r.weighted([[0.5 + r.next() * 0.15, 20], [0.7 + r.next() * 0.12, 45], [0.85 + r.next() * 0.12, 35]] as const)
        const made = c.create(
          'mw__site',
          { mw__name: name, mw__site_type: cl.site, mw__location: at, mw__manager: staffName(r, o.names), mw__manager_phone: fakePhone(2100 + sites.length), mw__account: clientIds.get(cl.name)! },
          { place: o.code, vertical: verticalOf(cl.lists[0]), daysAgo: r.int(60, 300) },
        )
        sites.push({ id: made.id, name, office: o, client: cl, quality, at, vertical: verticalOf(cl.lists[0]) })
      }
    }

    // ---- Inspections: made as drafts, then taken through the workflow by the people who would.
    for (const s of sites) {
      const team = c.officers(s.office.code)
      const bm = c.at(s.office.code, 'branch_manager')[0]
      const n = r.int(1, 3)
      const days = r.sample(Array.from({ length: 45 }, (_, i) => i + 1), n).sort((a, b) => b - a)
      for (const ago of days) {
        const fo = r.pick(team)
        const checklist = r.pick(s.client.lists)
        const critical = checklist !== 'Retail execution' && r.chance(0.04 + (1 - s.quality) * 0.2)
        const score = Math.max(20, Math.min(100, Math.round(s.quality * 100 + (r.next() - 0.5) * 24)))
        const final = critical ? Math.min(score, 65) : score
        const result = critical ? 'Fail' : final >= 70 ? 'Pass' : r.chance(0.25) ? 'Re-inspect' : 'Fail'
        const pass = result === 'Pass'
        const findings = pass ? (r.chance(0.3) ? r.pick(FINDINGS[checklist]) : null) : r.sample(FINDINGS[checklist], r.int(1, 2)).join(' ')
        const made = c.create(
          'mw__inspection',
          {
            mw__title: `${checklist} inspection · ${s.name}`, mw__site: s.id, mw__inspection_date: istDate(-ago, c.now), mw__checklist: checklist, mw__score: final, mw__critical_fail: critical, mw__result: result,
            ...(findings ? { mw__findings: findings } : {}),
            ...(!pass ? { mw__corrective_due: istDate(-ago + r.int(7, 21), c.now) } : {}),
            mw__checkin: around(r, s.at, 30), mw__assignee: fo.personId!, mw__stage: 'Draft',
          },
          { place: s.office.code, vertical: verticalOf(checklist), daysAgo: ago, hour: 10 },
        )
        const how = pass
          ? ago > 5 ? r.weighted([['closed', 85], ['review', 15]] as const) : r.weighted([['closed', 40], ['review', 60]] as const)
          : ago > 14 ? r.weighted([['closed', 60], ['verify', 25], ['capa', 15]] as const) : r.weighted([['capa', 65], ['verify', 20], ['closed', 15]] as const)
        planned.push({ id: made.id, fo: fo.u, bm: bm.u, how: `${pass ? 'pass' : 'fail'}:${how}`, date: ago })
        if (!pass) planned[planned.length - 1].how += `:${CAPA[r.int(0, CAPA.length - 1)]}`
      }
    }
    // Today's inspections are still being filled in.
    for (const fo of inspectors) {
      for (let k = 0; k < 2; k++) {
        const s = r.pick(sites.filter((x) => x.office.code === fo.place))
        const checklist = r.pick(s.client.lists)
        c.create(
          'mw__inspection',
          { mw__title: `${checklist} inspection · ${s.name}`, mw__site: s.id, mw__inspection_date: istDate(0, c.now), mw__checklist: checklist, mw__score: r.int(72, 96), mw__critical_fail: false, mw__result: 'Pass', mw__checkin: around(r, s.at, 30), mw__assignee: fo.personId!, mw__stage: 'Draft' },
          { place: s.office.code, vertical: verticalOf(checklist), daysAgo: 0, hour: 9 },
        )
      }
    }
  }

  const approvals = (c: Ctx) => {
    for (const x of planned) {
      const [kind, how, capa] = x.how.split(':')
      const day = x.date
      if (kind === 'pass') {
        if (!c.transition(x.fo, 'mw__inspection', x.id, 'submit', { daysAgo: day, hour: 15 })) continue
        if (how === 'closed') c.decide(x.bm, 'mw__inspection', x.id, 'approve', 'Reviewed; checklist complete.', { daysAgo: Math.max(0, day - 1), hour: 11 })
      } else {
        if (!c.transition(x.fo, 'mw__inspection', x.id, 'raise_capa', { daysAgo: day, hour: 15 })) continue
        if (how === 'capa') continue
        if (!c.transition(x.fo, 'mw__inspection', x.id, 'verify_fix', { values: { mw__capa_taken: capa }, daysAgo: Math.max(0, day - 8), hour: 12 })) continue
        if (how === 'closed') c.decide(x.bm, 'mw__inspection', x.id, 'approve', 'Fix verified on the follow-up visit.', { daysAgo: Math.max(0, day - 9), hour: 16 })
      }
    }
  }

  return {
    key: 'ins',
    module: 'inspection-audit',
    company: 'Sentinel Quality & Compliance Services',
    about: 'Inspections of retail, restaurant, cold-chain, tower and pharmacy sites in Bengaluru, Chennai and Hyderabad. Inspections go through review, corrective action and fix verification; a few sites are persistently poor.',
    names: 'kn',
    try: [
      'The Note column shows who has approvals waiting: inspections under review and fixes to verify. `ins.region` sees all four offices; `ins.bm3` only Chennai.',
      'Some sites are persistently poor: open Sites → Map → Heatmap, then “Check an area” around one. Admin → Maps & areas sets the ranking.',
      '`ins.fo2` has inspections in draft today (still being filled in).',
    ],
    admin: { u: 'ins.admin', name: 'Rohini Nair' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
