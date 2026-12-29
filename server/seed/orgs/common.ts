/** Small helpers shared by the organisations' definitions. */
import { personName, type Gender, type NameRegion, type Rng } from '../lib.ts'
import type { PersonSpec } from '../core.ts'

/** A full name for a staff member. */
export const staffName = (r: Rng, region: NameRegion, g?: Gender) => personName(r, region, g ?? (r.chance(0.5) ? 'f' : 'm'), 'full')

/** Plain staff entry helper: `p('mfi.bm1', 'Name', 'Branch Manager', { place: 'BR-JAY', boss: 'mfi.area1' })`. */
export const p = (u: string, name: string, role: string, more: Omit<PersonSpec, 'u' | 'name' | 'role'> = {}): PersonSpec => ({ u, name, role, ...more })

export const pad = (n: number, width = 2) => String(n).padStart(width, '0')
