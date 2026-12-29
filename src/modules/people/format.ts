import type { Claim } from '../../services/people/peopleApi'
import { rupees, VEHICLE_LABEL } from '../../../shared/people'

export const shortDate = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))
export const whenAt = (iso: string) => new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' }).format(new Date(iso))

/** "12.4 km along the road · Two-wheeler · ₹3.5 a km" */
export function claimDetail(c: Claim): string {
  const parts: string[] = []
  if (c.km != null) parts.push(`${c.km} km ${c.distance_basis === 'road' ? 'along the road' : c.distance_basis === 'gps' ? 'by GPS' : 'as stated'}`)
  if (c.vehicle) parts.push(VEHICLE_LABEL[c.vehicle])
  if (c.rate) parts.push(`${rupees(c.rate)} a km`)
  return parts.join(' · ')
}

export const monthName = (m: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${m}-01T00:00:00Z`))
export const shiftMonth = (m: string, by: number) => {
  const d = new Date(`${m}-01T00:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + by)
  return d.toISOString().slice(0, 7)
}
