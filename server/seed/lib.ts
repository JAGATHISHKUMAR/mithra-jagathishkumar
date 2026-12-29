/**
 * Helpers for the demo seed (server/seed/demo.ts): a seeded random generator (so a re-run makes the same
 * organisations), Indian names by region, real locality centres for six cities, and a clock that backdates
 * what is created. Everything here is made up for demonstration; nothing is a real person, business or address.
 */

// ---------- Seeded randomness ----------

function hash(s: string): number {
  let h = 1779033703 ^ s.length
  for (let i = 0; i < s.length; i++) {
    h = Math.imul(h ^ s.charCodeAt(i), 3432918353)
    h = (h << 13) | (h >>> 19)
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return (h ^= h >>> 16) >>> 0
}

export type Rng = {
  next(): number
  /** Whole number from a to b, both included. */
  int(a: number, b: number): number
  pick<T>(xs: readonly T[]): T
  chance(p: number): boolean
  /** One of the items, by weight. */
  weighted<T>(pairs: readonly (readonly [T, number])[]): T
  shuffle<T>(xs: readonly T[]): T[]
  /** `n` different items. */
  sample<T>(xs: readonly T[], n: number): T[]
}

export function rng(seed: string): Rng {
  let a = hash(seed)
  const next = () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  const int = (lo: number, hi: number) => lo + Math.floor(next() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)]
  const shuffle = <T>(xs: readonly T[]) => {
    const out = [...xs]
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1))
      ;[out[i], out[j]] = [out[j], out[i]]
    }
    return out
  }
  return {
    next,
    int,
    pick,
    chance: (p) => next() < p,
    weighted: (pairs) => {
      const total = pairs.reduce((s, [, w]) => s + w, 0)
      let x = next() * total
      for (const [v, w] of pairs) if ((x -= w) < 0) return v
      return pairs[pairs.length - 1][0]
    },
    shuffle,
    sample: (xs, n) => shuffle(xs).slice(0, n),
  }
}

// ---------- Time: India time, and a clock that goes back ----------

export const IST_MS = 5.5 * 3_600_000
const DAY_MS = 86_400_000

/** YYYY-MM-DD in India, `offset` days from today (negative: past). */
export const istDate = (offset = 0, now = Date.now()) => new Date(now + IST_MS + offset * DAY_MS).toISOString().slice(0, 10)

/** Epoch milliseconds of a clock time (India) on the day `offset` days from today. */
export function istAt(offset: number, hour: number, minute = 0, now = Date.now()): number {
  const day = istDate(offset, now)
  return Date.parse(`${day}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00.000Z`) - IST_MS
}

/** 0 = Sunday … 6 = Saturday, in India, for the day `offset` days from today. */
export const istWeekday = (offset: number, now = Date.now()) => new Date(now + IST_MS + offset * DAY_MS).getUTCDay()

const RealDate = Date
/**
 * Runs `fn` with the clock set to `ms`, so what it creates (records, history, approvals) is stamped then, not now.
 * Time inside never runs; the clock is put back afterwards, also when `fn` throws.
 */
export function atTime<T>(ms: number, fn: () => T): T {
  class FrozenDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) super(ms)
      else super(...(args as [number]))
    }
    static now() {
      return ms
    }
  }
  globalThis.Date = FrozenDate as unknown as DateConstructor
  try {
    return fn()
  } finally {
    globalThis.Date = RealDate
  }
}

// ---------- Places ----------

export type LatLng = { lat: number; lng: number }

/** A point within `maxM` metres of `c` (uniform over the disc), to about 5 decimals. */
export function around(r: Rng, c: LatLng, maxM: number, minM = 0): LatLng {
  const d = minM + Math.sqrt(r.next()) * (maxM - minM)
  const a = r.next() * 2 * Math.PI
  const lat = c.lat + (d * Math.cos(a)) / 111_320
  const lng = c.lng + (d * Math.sin(a)) / (111_320 * Math.cos((c.lat * Math.PI) / 180))
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 }
}

/** Straight-line distance in metres. */
export function metres(a: LatLng, b: LatLng): number {
  const rad = (d: number) => (d * Math.PI) / 180
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2
  return 2 * 6_371_008.8 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export type Locality = { name: string; lat: number; lng: number }
export type City = { key: string; name: string; state: string; names: NameRegion; localities: Record<string, Locality> }

const loc = (name: string, lat: number, lng: number): Locality => ({ name, lat, lng })
const L = (...xs: Locality[]) => Object.fromEntries(xs.map((x) => [x.name.toLowerCase().replace(/[^a-z0-9]+/g, '_'), x]))

/** Centres of well-known localities (to about a kilometre). Records are scattered around them, not placed on real buildings. */
export const CITIES: Record<string, City> = {
  blr: {
    key: 'blr', name: 'Bengaluru', state: 'Karnataka', names: 'kn',
    localities: L(
      loc('Jayanagar', 12.9299, 77.5826), loc('JP Nagar', 12.9063, 77.5857), loc('Banashankari', 12.9255, 77.5468), loc('BTM Layout', 12.9166, 77.6101),
      loc('Koramangala', 12.9352, 77.6245), loc('Indiranagar', 12.9784, 77.6408), loc('HSR Layout', 12.9116, 77.6474), loc('Whitefield', 12.9698, 77.75),
      loc('Marathahalli', 12.9569, 77.7011), loc('Electronic City', 12.8452, 77.6602), loc('Yelahanka', 13.1007, 77.5963), loc('Hebbal', 13.0358, 77.597),
      loc('Malleshwaram', 13.0035, 77.5707), loc('Rajajinagar', 12.9916, 77.5552), loc('Peenya', 13.0285, 77.5197), loc('Yeshwanthpur', 13.0237, 77.54),
      loc('Vijayanagar', 12.9719, 77.5304), loc('Basavanagudi', 12.9423, 77.5755), loc('Domlur', 12.9609, 77.6387), loc('KR Puram', 13.0075, 77.696),
      loc('Bellandur', 12.9304, 77.6784), loc('Sarjapur Road', 12.91, 77.686), loc('Majestic', 12.9767, 77.5713), loc('MG Road', 12.9756, 77.6068),
    ),
  },
  maa: {
    key: 'maa', name: 'Chennai', state: 'Tamil Nadu', names: 'ta',
    localities: L(
      loc('T. Nagar', 13.0418, 80.2341), loc('Adyar', 13.0012, 80.2565), loc('Velachery', 12.9815, 80.218), loc('Anna Nagar', 13.085, 80.2101),
      loc('Tambaram', 12.9249, 80.1), loc('Porur', 13.0382, 80.1565), loc('Guindy', 13.0067, 80.2206), loc('Mylapore', 13.0368, 80.2676),
      loc('Chromepet', 12.9516, 80.1462), loc('Sholinganallur', 12.901, 80.2279), loc('Ambattur', 13.1143, 80.1548), loc('Perungudi', 12.965, 80.2461),
      loc('Egmore', 13.0732, 80.2609), loc('Kodambakkam', 13.0521, 80.2255), loc('Perambur', 13.121, 80.233),
    ),
  },
  hyd: {
    key: 'hyd', name: 'Hyderabad', state: 'Telangana', names: 'te',
    localities: L(
      loc('Secunderabad', 17.4399, 78.4983), loc('Kukatpally', 17.4948, 78.3996), loc('Madhapur', 17.4483, 78.3915), loc('Gachibowli', 17.4401, 78.3489),
      loc('LB Nagar', 17.3457, 78.5522), loc('Dilsukhnagar', 17.3688, 78.5247), loc('Ameerpet', 17.4375, 78.4482), loc('Banjara Hills', 17.4156, 78.4347),
      loc('Uppal', 17.4058, 78.5591), loc('Charminar', 17.3616, 78.4747), loc('Begumpet', 17.444, 78.464), loc('Miyapur', 17.4968, 78.3614),
      loc('Kondapur', 17.4605, 78.3662), loc('Jubilee Hills', 17.4326, 78.4071), loc('Mehdipatnam', 17.395, 78.44),
    ),
  },
  bom: {
    key: 'bom', name: 'Mumbai', state: 'Maharashtra', names: 'mr',
    localities: L(
      loc('Andheri', 19.1136, 72.8697), loc('Bandra', 19.0596, 72.8295), loc('Borivali', 19.2307, 72.8567), loc('Thane', 19.2183, 72.9781),
      loc('Dadar', 19.0178, 72.8478), loc('Ghatkopar', 19.086, 72.9081), loc('Powai', 19.1176, 72.906), loc('Malad', 19.1874, 72.8484),
      loc('Kurla', 19.0726, 72.8845), loc('Vashi', 19.0771, 72.9986), loc('Goregaon', 19.1663, 72.8526), loc('Mulund', 19.1726, 72.956),
      loc('Chembur', 19.0522, 72.9005), loc('Lower Parel', 18.993, 72.83),
    ),
  },
  pnq: {
    key: 'pnq', name: 'Pune', state: 'Maharashtra', names: 'mr',
    localities: L(
      loc('Kothrud', 18.5074, 73.8077), loc('Hadapsar', 18.5089, 73.926), loc('Shivajinagar', 18.5308, 73.8475), loc('Viman Nagar', 18.5679, 73.9143),
      loc('Pimpri', 18.6279, 73.7997), loc('Wakad', 18.5975, 73.7898), loc('Baner', 18.559, 73.7868), loc('Kharadi', 18.5515, 73.94),
      loc('Swargate', 18.5018, 73.8636), loc('Katraj', 18.4575, 73.8677), loc('Hinjewadi', 18.5912, 73.7389), loc('Magarpatta', 18.5167, 73.93),
    ),
  },
  del: {
    key: 'del', name: 'Delhi NCR', state: 'Delhi', names: 'hi',
    localities: L(
      loc('Connaught Place', 28.6315, 77.2167), loc('Dwarka', 28.5921, 77.046), loc('Rohini', 28.7495, 77.0565), loc('Saket', 28.5245, 77.2066),
      loc('Lajpat Nagar', 28.5677, 77.2433), loc('Karol Bagh', 28.6519, 77.1909), loc('Noida Sector 18', 28.57, 77.3219), loc('Gurugram Cyber City', 28.495, 77.089),
      loc('Janakpuri', 28.6219, 77.0878), loc('Nehru Place', 28.5491, 77.2519), loc('Pitampura', 28.703, 77.132),
    ),
  },
}

/** A locality of a city by name. */
export function locality(city: string, name: string): Locality & { city: City } {
  const c = CITIES[city]
  const l = c?.localities[name.toLowerCase().replace(/[^a-z0-9]+/g, '_')]
  if (!c || !l) throw new Error(`Unknown locality ${city}/${name}`)
  return { ...l, city: c }
}

// ---------- Names ----------

export type NameRegion = 'kn' | 'ta' | 'te' | 'mr' | 'hi'

const FEMALE: Record<NameRegion, string[]> = {
  kn: ['Lakshmi', 'Savitha', 'Revathi', 'Kavitha', 'Anitha', 'Sumathi', 'Padma', 'Jayanthi', 'Radha', 'Geetha', 'Bharathi', 'Vasantha', 'Shanthi', 'Mangala', 'Nagamma', 'Rukmini', 'Saraswathi', 'Parvathi', 'Sudha', 'Latha', 'Manjula', 'Roopa', 'Chitra', 'Yashoda', 'Girija', 'Kamala', 'Vimala', 'Sharada', 'Pushpa', 'Nirmala', 'Uma', 'Malathi', 'Kalpana', 'Vijaya', 'Susheela', 'Annapurna', 'Gowri', 'Prema', 'Sunitha', 'Usha', 'Bhavani', 'Janaki'],
  ta: ['Meena', 'Selvi', 'Poongodi', 'Valli', 'Amudha', 'Thenmozhi', 'Kokila', 'Rajeshwari', 'Sathya', 'Mahalakshmi', 'Dhanalakshmi', 'Karpagam', 'Tamilselvi', 'Vasuki', 'Revathi', 'Sumathi', 'Kala', 'Malar', 'Kanchana', 'Indira', 'Jothi', 'Santhi', 'Lalitha', 'Vijayalakshmi', 'Chitra', 'Geetha', 'Anbu', 'Bhuvana', 'Deivanai', 'Eswari', 'Gomathi', 'Hemavathi', 'Kamatchi', 'Nithya', 'Pavithra', 'Sangeetha'],
  te: ['Lakshmi', 'Padmavathi', 'Swathi', 'Sravani', 'Anusha', 'Madhavi', 'Rajitha', 'Sirisha', 'Vasundhara', 'Bhargavi', 'Chandrakala', 'Durga', 'Jhansi', 'Kalyani', 'Manasa', 'Naga Lakshmi', 'Pushpalatha', 'Rani', 'Saritha', 'Tulasi', 'Vani', 'Yamini', 'Zubeda', 'Fathima', 'Shabana', 'Nazia', 'Sultana', 'Anjali', 'Sunitha', 'Kavya', 'Harika', 'Divya', 'Spandana'],
  mr: ['Priya', 'Sunita', 'Anjali', 'Pooja', 'Neha', 'Kavita', 'Rekha', 'Sangeeta', 'Madhuri', 'Shweta', 'Smita', 'Aarti', 'Snehal', 'Jyoti', 'Vaishali', 'Shubhangi', 'Archana', 'Manisha', 'Swati', 'Pallavi', 'Rutuja', 'Trupti', 'Asha', 'Sarika', 'Dipali', 'Nandini', 'Mayuri'],
  hi: ['Priya', 'Sunita', 'Anjali', 'Pooja', 'Neha', 'Kavita', 'Rekha', 'Sangeeta', 'Meena', 'Shweta', 'Seema', 'Aarti', 'Ritu', 'Jyoti', 'Kiran', 'Nisha', 'Poonam', 'Rani', 'Savita', 'Geeta', 'Sarita', 'Babita', 'Manju', 'Radhika', 'Simran', 'Harleen', 'Gurpreet'],
}
const MALE: Record<NameRegion, string[]> = {
  kn: ['Ramesh', 'Suresh', 'Mahesh', 'Kiran', 'Manjunath', 'Basavaraj', 'Nagaraj', 'Venkatesh', 'Srinivas', 'Prakash', 'Ganesh', 'Mohan', 'Raghu', 'Harish', 'Naveen', 'Sathish', 'Karthik', 'Murali', 'Arun', 'Vijay', 'Dinesh', 'Ravi', 'Santosh', 'Anand', 'Prasad', 'Shankar', 'Vinod', 'Sunil', 'Rajesh', 'Lokesh', 'Mahadev', 'Yogesh', 'Pradeep', 'Ashok', 'Chandru', 'Dilip', 'Imran', 'Irfan', 'Syed'],
  ta: ['Balaji', 'Senthil', 'Saravanan', 'Gopal', 'Karthik', 'Murugan', 'Arumugam', 'Selvam', 'Ramesh', 'Suresh', 'Vignesh', 'Prabhu', 'Dinesh', 'Manikandan', 'Rajkumar', 'Sathish', 'Venkat', 'Anbu', 'Ilango', 'Jegan', 'Kumaran', 'Lakshmanan', 'Natarajan', 'Palani', 'Ragavan', 'Siva', 'Thiru', 'Udhay', 'Vetri', 'Yuvaraj', 'Naveen', 'Hariharan'],
  te: ['Srinivas', 'Venkat', 'Ravi', 'Naresh', 'Suresh', 'Ramesh', 'Mahesh', 'Krishna', 'Rajesh', 'Sandeep', 'Anil', 'Praveen', 'Kiran', 'Vamsi', 'Satish', 'Naveen', 'Harsha', 'Mohan', 'Chaitanya', 'Phani', 'Raju', 'Sai', 'Teja', 'Uday', 'Bhaskar', 'Nagarjuna', 'Imran', 'Faisal', 'Khaja', 'Mujeeb', 'Rafi'],
  mr: ['Rahul', 'Amit', 'Sandeep', 'Vikas', 'Nitin', 'Pravin', 'Sachin', 'Rohit', 'Ajay', 'Manoj', 'Deepak', 'Sanjay', 'Yogesh', 'Swapnil', 'Tushar', 'Prasad', 'Omkar', 'Shreyas', 'Atul', 'Ganesh', 'Mangesh', 'Nilesh', 'Pramod', 'Rajendra', 'Sagar', 'Umesh'],
  hi: ['Rahul', 'Amit', 'Sandeep', 'Vikas', 'Nitin', 'Rohit', 'Ajay', 'Manoj', 'Deepak', 'Sanjay', 'Harpreet', 'Gurpreet', 'Jasbir', 'Mohit', 'Pankaj', 'Rakesh', 'Vivek', 'Anil', 'Sunil', 'Ashish', 'Naveen', 'Kapil', 'Lalit', 'Mukesh', 'Tarun'],
}
const SURNAME: Record<NameRegion, string[]> = {
  kn: ['Gowda', 'Shetty', 'Naik', 'Rao', 'Hegde', 'Kulkarni', 'Patil', 'Murthy', 'Bhat', 'Nayak', 'Acharya', 'Swamy', 'Kumar', 'Prasad', 'Reddy', 'Hiremath', 'Kamath', 'Pai', 'Poojary', 'Desai'],
  ta: ['Kumar', 'Raj', 'Pillai', 'Iyer', 'Nair', 'Rajan', 'Subramanian', 'Krishnan', 'Sundaram', 'Natarajan', 'Murugan', 'Selvam', 'Babu', 'Mani', 'Ramasamy', 'Chandran', 'Govindan', 'Palaniappan', 'Velu', 'Arasu'],
  te: ['Reddy', 'Naidu', 'Rao', 'Chowdary', 'Varma', 'Prasad', 'Raju', 'Goud', 'Yadav', 'Sharma', 'Babu', 'Kumar', 'Murthy', 'Shaik', 'Khan', 'Begum', 'Rani', 'Devi'],
  mr: ['Patil', 'Jadhav', 'Pawar', 'Deshmukh', 'Kulkarni', 'Shinde', 'More', 'Gaikwad', 'Joshi', 'Kadam', 'Chavan', 'Bhosale', 'Salunkhe', 'Thorat', 'Kale', 'Mane', 'Pande', 'Shah', 'Desai', 'Mehta'],
  hi: ['Sharma', 'Verma', 'Singh', 'Gill', 'Kapoor', 'Mehta', 'Gupta', 'Yadav', 'Chauhan', 'Bose', 'Das', 'Banerjee', 'Joshi', 'Malhotra', 'Arora', 'Bhatia', 'Khanna', 'Saxena', 'Tiwari', 'Mishra'],
}

export type Gender = 'f' | 'm'

/** "Savitha R", "Meena Kumari", "Rahul Verma": a first name, then a surname or an initial. */
export function personName(r: Rng, region: NameRegion, gender: Gender, style: 'full' | 'initial' | 'mixed' = 'mixed'): string {
  const first = r.pick(gender === 'f' ? FEMALE[region] : MALE[region])
  const sur = r.pick(SURNAME[region])
  if (style === 'initial' || (style === 'mixed' && r.chance(0.3))) return `${first} ${sur[0]}`
  if (gender === 'f' && (region === 'kn' || region === 'ta') && style === 'mixed' && r.chance(0.35)) return `${first} ${r.pick(['Devi', 'Bai', 'Amma', 'Kumari'])}`
  return `${first} ${sur}`
}

// ---------- Small helpers ----------

export const round = (n: number, step = 1) => Math.round(n / step) * step
/** Rupee amount rounded to the nearest `step`. */
export const rupees = (r: Rng, lo: number, hi: number, step = 50) => round(lo + r.next() * (hi - lo), step)

/** A phone number that cannot reach anyone (the 5550 series is not a valid Indian mobile series), unique per `n`. */
export const fakePhone = (n: number) => `+9155503${String(n).padStart(5, '0')}`

export const initials = (s: string) => s.split(/\s+/).map((w) => w[0]).join('').toUpperCase()
