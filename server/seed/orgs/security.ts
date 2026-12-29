/**
 * Rakshak Guarding & Facility Services (demo): manned guarding and facility management for IT parks, malls, hospitals,
 * residential societies and plants in Delhi NCR and Mumbai. Region → City → Site. Clients and their guard posts,
 * and incidents that are acknowledged, investigated, resolved and closed; serious ones need a closure review.
 */
import type { IncentiveRule } from '../../../shared/people.ts'
import type { Ctx, OrgSpec, PersonSpec, PlaceSpec } from '../core.ts'
import { around, fakePhone, istAt, istDate, locality, personName, rng, type NameRegion } from '../lib.ts'
import { p, staffName } from './common.ts'

type Site = { code: string; name: string; city: 'del' | 'bom'; cityCode: string; locality: string; names: NameRegion; guards: number }
const SITES: Site[] = [
  { code: 'ST-GGN', name: 'Gurugram Cyber City site', city: 'del', cityCode: 'CT-DEL', locality: 'Gurugram Cyber City', names: 'hi', guards: 2 },
  { code: 'ST-NOI', name: 'Noida Sector 18 site', city: 'del', cityCode: 'CT-DEL', locality: 'Noida Sector 18', names: 'hi', guards: 2 },
  { code: 'ST-NPL', name: 'Nehru Place site', city: 'del', cityCode: 'CT-DEL', locality: 'Nehru Place', names: 'hi', guards: 2 },
  { code: 'ST-PWI', name: 'Powai site', city: 'bom', cityCode: 'CT-BOM', locality: 'Powai', names: 'mr', guards: 2 },
  { code: 'ST-AND', name: 'Andheri site', city: 'bom', cityCode: 'CT-BOM', locality: 'Andheri', names: 'mr', guards: 2 },
]

const CLIENTS = [
  { name: 'Greenfield IT Parks', site: 'ST-GGN', service: 'Guarding' },
  { name: 'Lakeview Mall', site: 'ST-NOI', service: 'Guarding' },
  { name: 'Sunrise Hospitals', site: 'ST-NPL', service: 'Guarding' },
  { name: 'Pinnacle Business Centre', site: 'ST-NPL', service: 'Facility management' },
  { name: 'Orchid Residency Society', site: 'ST-PWI', service: 'Facility management' },
  { name: 'Vidya Bharati School', site: 'ST-AND', service: 'Guarding' },
  { name: 'Apex Pharma Plant', site: 'ST-PWI', service: 'Guarding' },
  { name: 'Metro Logistics Hub', site: 'ST-AND', service: 'Guarding' },
] as const

const POSTS = ['Main gate', 'Tower A lobby', 'Basement parking', 'Loading dock', 'Rear gate', 'Control room', 'Perimeter patrol', 'Visitor desk', 'Server room entry', 'Ward entrance']

type Kind = 'Trespass' | 'Theft' | 'Fire alarm' | 'Medical' | 'Equipment fault' | 'Other'
const TYPES: [Kind, number][] = [['Trespass', 22], ['Theft', 12], ['Fire alarm', 10], ['Medical', 12], ['Equipment fault', 24], ['Other', 20]]
const SEVERITY: Record<Kind, [string, number][]> = {
  Trespass: [['Low', 40], ['Medium', 40], ['High', 20]], Theft: [['Medium', 40], ['High', 40], ['Critical', 20]], 'Fire alarm': [['Medium', 50], ['High', 40], ['Critical', 10]],
  Medical: [['Medium', 55], ['High', 45]], 'Equipment fault': [['Low', 60], ['Medium', 40]], Other: [['Low', 70], ['Medium', 30]],
}
const STORY: Record<Kind, { title: string[]; what: string[]; action: string[] }> = {
  Trespass: { title: ['Tailgating at the turnstile', 'Unauthorised entry at the rear gate', 'Visitor without a pass in the lobby'], what: ['A visitor followed an employee through the turnstile without a badge.', 'Two people entered through the rear gate while it was being opened for a delivery.', 'A person was found on the third floor without a visitor pass.'], action: ['Person escorted out; badge access reviewed with the client.', 'Gate procedure repeated to the vendor; entry register checked.'] },
  Theft: { title: ['Laptop missing from a desk', 'Material missing from the loading dock', 'Two-wheeler battery stolen from parking'], what: ['A laptop was reported missing from an unattended desk during lunch.', 'A carton count was short at the dock after the evening shift.', 'A battery was removed from a parked scooter in the basement.'], action: ['CCTV reviewed with the client; police complaint filed.', 'Dock register and CCTV checked; count reconciled with the transporter.'] },
  'Fire alarm': { title: ['Fire alarm in basement B2', 'Smoke detector triggered near the DG room', 'Fire alarm panel fault'], what: ['The smoke detector near the DG room triggered during maintenance work.', 'The panel showed a fire zone alarm; guards evacuated the floor.', 'The panel repeated a fault alarm on the second floor.'], action: ['Area evacuated and checked; a faulty detector found, no fire.', 'Fire team called; false alarm caused by welding dust.'] },
  Medical: { title: ['Visitor fainted in the lobby', 'Employee unwell at the gate', 'Guard injured at the loading dock'], what: ['A visitor fainted at the reception; guards called the ambulance.', 'An employee felt dizzy at the gate and was given first aid.', 'A guard hurt his foot while moving a pallet.'], action: ['First aid given; ambulance took the person to hospital; client informed.', 'First aid and water given; the family was called.'] },
  'Equipment fault': { title: ['Boom barrier stuck', 'CCTV camera offline at the loading dock', 'Metal detector not working'], what: ['The boom barrier at the main gate stopped halfway.', 'The camera covering the dock has been offline since morning.', 'The metal detector at the entrance gave no beep during testing.'], action: ['Facility team informed; manual control used until the repair.', 'Vendor called; camera restored the same evening.'] },
  Other: { title: ['Vehicle blocking the fire lane', 'Visitor argument at the desk', 'Water leakage near the server room'], what: ['A delivery van was parked in the fire lane for over an hour.', 'A visitor argued with the receptionist over a parking charge.', 'Water was seen leaking near the server room door.'], action: ['Vehicle moved; driver warned.', 'Matter explained calmly; supervisor spoke to the visitor.'] },
}

const INCENTIVES: IncentiveRule[] = [
  { kind: 'per_item', object: 'mw__incident', amount: 100 },
  { kind: 'per_item', object: 'mw__incident', amount: 150, when: { field: 'mw__severity', value: 'High' } },
  { kind: 'target', object: 'mw__incident', count: 15, bonus: 800 },
]

function places(): PlaceSpec[] {
  const del = locality('del', 'Connaught Place')
  const bom = locality('bom', 'Dadar')
  const out: PlaceSpec[] = [
    { code: 'RG-N', name: 'North Region', level: 'region', at: { lat: del.lat, lng: del.lng }, address: 'Rakshak regional office, Delhi' },
    { code: 'RG-W', name: 'West Region', level: 'region', at: { lat: bom.lat, lng: bom.lng }, address: 'Rakshak regional office, Mumbai' },
    { code: 'CT-DEL', name: 'Delhi NCR', level: 'city', parent: 'RG-N', at: { lat: del.lat, lng: del.lng } },
    { code: 'CT-BOM', name: 'Mumbai', level: 'city', parent: 'RG-W', at: { lat: bom.lat, lng: bom.lng } },
  ]
  for (const s of SITES) {
    const l = locality(s.city, s.locality)
    out.push({ code: s.code, name: s.name, level: 'site', parent: s.cityCode, at: { lat: l.lat, lng: l.lng } })
  }
  return out
}

function staff(): PersonSpec[] {
  const r = rng('staff:sec')
  const out: PersonSpec[] = [
    p('sec.head', 'Col. Rajinder Singh (retd.)', 'Business Head'),
    p('sec.ops1', 'Harpreet Kaur', 'Operations Head', { verticals: ['Guarding'] }),
    p('sec.ops2', 'Sachin Deshmukh', 'Operations Head', { verticals: ['Facility management'] }),
    p('sec.hr', 'Nandini Joshi', 'hr'),
  ]
  SITES.forEach((s, i) => {
    out.push(p(`sec.sup${i + 1}`, staffName(r, s.names), 'Site Supervisor', { place: s.code, boss: s.city === 'del' ? 'sec.ops1' : 'sec.ops2' }))
    for (let k = 0; k < s.guards; k++) {
      const n = i * s.guards + k + 1
      out.push(p(`sec.fo${n}`, staffName(r, s.names, 'm'), 'field_officer', { place: s.code, boss: `sec.sup${i + 1}`, live: n % 3 === 0 }))
    }
  })
  return out
}

type Post = { id: string; name: string; site: Site; at: { lat: number; lng: number }; service: string }

export function security(): OrgSpec {
  const posts: Post[] = []
  const pending: { id: string; fo: string; sup: string; critical: boolean; ago: number; how: string }[] = []

  const data = (c: Ctx) => {
    const r = c.r
    const custIds = new Map<string, { id: string; service: string; site: Site }>()
    CLIENTS.forEach((cl, i) => {
      const site = SITES.find((s) => s.code === cl.site)!
      const loc = locality(site.city, site.locality)
      const at = around(r, { lat: loc.lat, lng: loc.lng }, 1200, 100)
      const owner = r.pick(c.officers(site.code))
      const made = c.create(
        'mw__customer',
        { mw__name: cl.name, mw__contact_person: personName(r, site.names, r.pick(['f', 'm'] as const), 'full'), mw__phone: fakePhone(6000 + i), mw__email: `security@${cl.name.toLowerCase().replace(/[^a-z]/g, '')}.example.com`, mw__address: `${r.int(1, 90)}, ${r.pick(['Business Park Road', 'Main Road', 'Sector Road'])}, ${site.locality}`, mw__location: at, mw__owner: owner.personId!, mw__customer_since: istDate(-r.int(180, 1500), c.now), mw__status: 'Active' },
        { place: site.code, vertical: cl.service, daysAgo: r.int(120, 500) },
      )
      custIds.set(cl.name, { id: made.id, service: cl.service, site })
      const n = r.int(3, 4)
      for (const name of r.sample(POSTS, n)) {
        const pat = around(r, at, 160)
        const shift = r.weighted([['24x7', 35], ['Day', 30], ['Night', 35]] as const)
        const post = c.create(
          'mw__guard_post',
          { mw__name: name, mw__account: made.id, mw__client: cl.name, mw__location: pat, mw__shift: shift, mw__guards_required: shift === '24x7' ? r.int(2, 4) : r.int(1, 2), mw__supervisor: c.people.get(`sec.sup${SITES.indexOf(site) + 1}`)!.name },
          { place: site.code, vertical: cl.service, daysAgo: r.int(60, 400) },
        )
        posts.push({ id: post.id, name: `${name} (${cl.name})`, site, at: pat, service: cl.service })
      }
    })

    // ---- Incidents over the last month, and some today.
    const turns = new Map<string, number>()
    const incident = (ago: number, hour: number, forced?: { status?: string; kind?: Kind; severity?: string; informed?: boolean; site?: Site; guard?: string }) => {
      const post = r.pick(forced?.site ? posts.filter((x) => x.site.code === forced.site!.code) : posts)
      const kind = forced?.kind ?? r.weighted(TYPES)
      const severity = forced?.severity ?? r.weighted(SEVERITY[kind])
      const story = STORY[kind]
      const team = c.officers(post.site.code)
      // Guards take incidents in turn, so each has a share (some finished, some open).
      const turn = (turns.get(post.site.code) ?? 0) + 1
      turns.set(post.site.code, turn)
      const guard = forced?.guard ? c.people.get(forced.guard)! : team[turn % team.length]
      const sup = c.at(post.site.code, 'branch_manager')[0]
      const status = forced?.status ?? (ago > 7 ? r.weighted([['Closed', 78], ['Resolved', 8], ['Under investigation', 8], ['Acknowledged', 6]] as const) : ago > 1 ? r.weighted([['Closed', 35], ['Resolved', 20], ['Under investigation', 25], ['Acknowledged', 12], ['Reported', 8]] as const) : r.weighted([['Reported', 35], ['Acknowledged', 35], ['Under investigation', 30]] as const))
      const high = severity === 'High' || severity === 'Critical'
      const finished = status === 'Closed' || status === 'Resolved'
      const informed = forced?.informed ?? (high ? !r.chance(0.1) : r.chance(0.3))
      const occurred = new Date(Math.min(istAt(-ago, hour, r.int(0, 59), c.now), c.now - 5 * 60_000)).toISOString()
      const made = c.create(
        'mw__incident',
        {
          mw__title: r.pick(story.title), mw__post: post.id, mw__incident_type: kind, mw__severity: severity, mw__occurred_at: occurred, mw__description: r.pick(story.what), mw__spot: around(r, post.at, 60), mw__assignee: guard.personId!,
          mw__status: status, ...(status !== 'Reported' && status !== 'Acknowledged' ? { mw__action_taken: r.pick(story.action) } : {}), ...(finished || informed ? { mw__client_informed: informed } : {}),
        },
        { place: post.site.code, vertical: post.service, daysAgo: ago, hour },
      )
      return { id: made.id, guard: guard.u, sup: sup.u, severity, informed }
    }
    for (let i = 0; i < 46; i++) incident(r.int(1, 30), r.pick([2, 6, 9, 11, 14, 16, 19, 22]))
    for (const s of SITES) for (let k = 0; k < 3; k++) incident(0, r.int(6, 11), { status: ['Reported', 'Acknowledged', 'Under investigation'][k], site: s })
    // Each guard has also dealt with a small matter this morning.
    for (const g of c.officers()) incident(0, 5, { status: 'Closed', severity: 'Low', kind: r.pick(['Equipment fault', 'Other'] as const), informed: false, site: SITES.find((s) => s.code === g.place)!, guard: g.u })
    // Serious incidents that were resolved and now wait for the closure review (approvals below).
    for (let i = 0; i < 6; i++) {
      const critical = i % 3 === 0
      const ago = r.int(1, 9)
      const x = incident(ago, r.pick([10, 15, 21]), { status: 'Reported', severity: critical ? 'Critical' : 'High', kind: r.pick(['Theft', 'Fire alarm', 'Medical'] as const), informed: true })
      pending.push({ id: x.id, fo: x.guard, sup: x.sup, critical, ago, how: i < 3 ? 'pending' : i === 3 ? 'rejected' : 'approved' })
    }
  }

  const approvals = (c: Ctx) => {
    for (const x of pending) {
      if (!c.transition(x.sup, 'mw__incident', x.id, 'acknowledge', { daysAgo: x.ago, hour: 12 })) continue
      if (!c.transition(x.fo, 'mw__incident', x.id, 'resolve', { values: { mw__action_taken: 'Area secured, client’s facility team and police informed; statement taken from the witnesses.' }, daysAgo: x.ago, hour: 18 })) continue
      if (!c.transition(x.fo, 'mw__incident', x.id, 'signoff', { daysAgo: Math.max(0, x.ago - 1), hour: 9 })) continue
      if (x.how === 'pending') continue
      const day = Math.max(0, x.ago - 1)
      if (x.how === 'rejected') {
        c.decide(x.sup, 'mw__incident', x.id, 'reject', 'The police acknowledgement copy is missing. Please attach it before closure.', { daysAgo: day, hour: 12 })
        continue
      }
      if (!c.decide(x.sup, 'mw__incident', x.id, 'approve', 'Reviewed with the client; closure agreed.', { daysAgo: day, hour: 12 })) continue
      if (x.critical) c.decide(c.spec.admin.u, 'mw__incident', x.id, 'approve', 'Operations head: approved.', { daysAgo: day, hour: 17 })
    }
  }

  return {
    key: 'sec',
    module: 'security-services',
    company: 'Rakshak Guarding & Facility Services',
    about: 'Guard posts at IT parks, malls, hospitals, societies and plants in Delhi NCR and Mumbai. Incidents are acknowledged, investigated and closed; high and critical ones need a closure review by the site supervisor (and operations head for critical).',
    names: 'hi',
    try: [
      'Site supervisors have closure reviews waiting on serious incidents (see the Note column); critical ones also need `sec.admin`.',
      'Guard posts → Map shows posts by shift; Incidents → Map → Heatmap “High or critical”. `sec.ops1` sees Guarding clients only, `sec.ops2` Facility management.',
      '`sec.fo1` has incidents to follow up today; `sec.fo3` has a sample work day in progress.',
    ],
    admin: { u: 'sec.admin', name: 'Anil Kapoor' },
    places: places(),
    people: staff(),
    incentives: INCENTIVES,
    data,
    approvals,
  }
}
