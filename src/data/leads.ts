/**
 * SYNTHETIC DEMO LEADS — prospective customers, not real people.
 * Localities are real Bengaluru neighbourhoods near the branch's existing groups; house numbers, names
 * and phone numbers are invented (5550 prefix: not a valid Indian mobile series).
 * Dates are relative to today so the pipeline always looks current.
 */
import type { Lead, LeadSource, LeadStage } from '../types'
import { isoDay } from '../utils/date'

type Row = [n: number, name: string, officer: number, stage: LeadStage, source: LeadSource, address: string, locality: string, lat: number, lng: number, daysAgo: number, extra?: Partial<Lead>]

const rows: Row[] = [
  [1, 'Sunanda M.', 1, 'new', 'customer-referral', '#22, 7th Cross, Jayanagar 7th Block', 'Jayanagar 7th Block', 12.9245, 77.5815, 0, { referredBy: 'CUS-02', occupation: 'Tailoring', loanInterest: 30000, notes: 'Referred by Saraswathi N.; wants a sewing machine.' }],
  [2, 'Parvathi K.', 1, 'contacted', 'canvassing', '#9, 3rd Main, JP Nagar 3rd Phase', 'JP Nagar 3rd Phase', 12.9075, 77.5845, 2, { occupation: 'Vegetable vendor', loanInterest: 25000 }],
  [3, 'Hema S.', 1, 'interested', 'group-referral', '#140, 18th Main, BTM 2nd Stage', 'BTM 2nd Stage', 12.9148, 77.6068, 4, { occupation: 'Flower business', loanInterest: 40000, notes: 'Shakti JLG members vouched for her; ready for application.' }],
  [4, 'Lalitha R.', 1, 'dropped', 'walk-in', '#5, Tilak Nagar Main Road', 'Tilak Nagar', 12.9275, 77.5985, 9, { dropReason: 'Moving out of Bengaluru next month.' }],
  [5, 'Gowramma', 2, 'new', 'camp', '#31, 4th Cross, Padmanabhanagar', 'Padmanabhanagar', 12.9165, 77.5575, 1, { occupation: 'Dairy (2 cows)', loanInterest: 35000 }],
  [6, 'Anusuya T.', 2, 'interested', 'customer-referral', '#77, Kumaraswamy Layout 2nd Stage', 'Kumaraswamy Layout', 12.9055, 77.5605, 3, { referredBy: 'CUS-09', occupation: 'Petty shop', loanInterest: 30000 }],
  [7, 'Shobha N.', 3, 'contacted', 'canvassing', '#12, Gandhi Bazaar Main Road', 'Basavanagudi', 12.9455, 77.5715, 2, { occupation: 'Snack stall' }],
  [8, 'Zareena B.', 4, 'new', 'walk-in', '#48, 6th Cross, Wilson Garden', 'Wilson Garden', 12.9478, 77.5975, 0, { occupation: 'Embroidery', loanInterest: 20000 }],
  [9, 'Kamala D.', 4, 'contacted', 'group-referral', '#3, Siddapura 2nd Cross', 'Siddapura', 12.9425, 77.5885, 5],
  [10, 'Prema V.', 5, 'interested', 'camp', '#19, Hongasandra Main Road', 'Hongasandra', 12.8985, 77.6285, 3, { occupation: 'Tiffin service', loanInterest: 45000 }],
  [11, 'Sharada L.', 5, 'new', 'canvassing', '#260, Arekere Main Road', 'Arekere', 12.8865, 77.6005, 1],
]

const pad = (n: number) => String(n).padStart(2, '0')

export const seedLeads: Lead[] = rows.map(([n, name, o, stage, source, address, locality, lat, lng, daysAgo, extra]) => ({
  id: `LEAD-${pad(n)}`,
  synthetic: true,
  name,
  phone: `+91 5550 3${pad(n)} ${String(400 + n * 11).padStart(3, '0')}`,
  officerId: `FO-${pad(o)}`,
  branchId: 'BR-JYN',
  source,
  location: { lat, lng },
  address: `${address}, Bengaluru`,
  locality,
  locationMethod: 'demo',
  stage,
  createdOn: isoDay(-daysAgo),
  updatedOn: isoDay(-Math.max(0, daysAgo - 1)),
  ...extra,
}))
