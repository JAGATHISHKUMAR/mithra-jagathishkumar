/** Types of the Customers API (server/platform/customers.ts). */
export type ClientState = { value: string; label: string; category: 'open' | 'in_progress' | 'closed' }
export type Ref = { id: string; name: string }

export type ClientType = {
  object: string
  label: string
  plural_label: string
  count: number
  can_add: boolean
  has_location: boolean
  has_owner: boolean
  statuses: ClientState[]
  work: { object: string; noun: string; label: string; field: string }[]
}

export type PlaceOption = { id: string; name: string; level: string; parent_id: string | null }
export type ClientTypes = { types: ClientType[]; places: PlaceOption[]; verticals: { id: string; name: string; code: string; active: boolean }[] }

export type WorkStat = { open: number; overdue: number; done: number; next_due: string | null; last_done: string | null }

export type Client = {
  id: string
  name: string
  contact: string | null
  phone: string | null
  email: string | null
  address: string | null
  location: { lat: number; lng: number } | null
  status: ClientState | null
  owner: Ref | null
  place: Ref | null
  vertical: Ref | null
  work: WorkStat
  synthetic: boolean
  updated_at: string
}

export type ClientList = {
  type: { object: string; label: string; plural_label: string }
  /** Every customer this person can see, before any search or filter. */
  total: number
  /** How many match the search and filters. */
  matched: number
  /** This page (the list shows 100 at a time); the map's customers are the first 2,000 with a location. */
  customers: Client[]
  /** Ask for this to get the next page; null on the last. */
  next_cursor: string | null
  /** Map only: there are more matching customers with a location than the map is given. */
  capped: boolean
  owners: Ref[]
  unassigned: number
  unplaced: number
  with_overdue: number
  without_location: number | null
}

export type RelatedRecord = { id: string; name: string; state: ClientState | null; due: string | null; done: boolean | null; overdue: boolean; assignee: string | null; updated_at: string }
export type Related = { object: string; label: string; plural_label: string; field: string; is_work: boolean; noun: string | null; total: number; can_add: boolean; records: RelatedRecord[] }

export type ClientDetail = {
  type: { object: string; label: string; plural_label: string; has_owner: boolean; owner_field: string | null }
  customer: Client
  can_edit: boolean
  can_move: boolean
  related: Related[]
}

export const STATE_TONE: Record<ClientState['category'], string> = {
  open: 'bg-slate-100 text-ink-700',
  in_progress: 'bg-blue-50 text-blue-800',
  closed: 'bg-green-50 text-green-800',
}

/** Map colours: the same meaning as on the work map (red overdue, amber open work, blue nothing planned). */
export const CLIENT_PIN = {
  overdue: { label: 'Has overdue work', colour: '#dc2626' },
  open: { label: 'Work planned', colour: '#d97706' },
  none: { label: 'Nothing planned', colour: '#2563eb' },
} as const
export const pinOf = (c: Client): keyof typeof CLIENT_PIN => (c.work.overdue > 0 ? 'overdue' : c.work.open > 0 ? 'open' : 'none')
