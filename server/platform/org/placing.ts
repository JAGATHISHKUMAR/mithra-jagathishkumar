/**
 * Where a record sits in the organisation (rec.place_id, rec.vertical_id), which decides who covers it.
 *   new record:  the place chosen for it (e.g. a customer's branch), else its assignee's place, else its creator's;
 *                the vertical chosen, else the creator's only vertical, else none (shared by every vertical);
 *   reassigned:  it moves to the new assignee's place.
 * An account without places or verticals skips all of this.
 */
import { fieldsOf, TEAM_OBJECT, type Snapshot } from '../../../shared/metadata.ts'
import type { RecordData } from '../../../shared/records.ts'
import { PlatformError } from '../registry.ts'
import { myDataLimit, recordWithin, verticalsOf } from './scope.ts'
import * as store from './store.ts'

export type Placing = { place?: string | null; vertical?: string | null }
type At = { place_id: string | null; vertical_id: string | null }

/** The field that says whose a record is: the work's assignee, else its first link to the team. */
function assigneeField(snap: Snapshot, object: string): string | null {
  const a = snap.objects[object]?.work?.assignee_field
  if (a) return a
  return fieldsOf(snap, object).find((f) => f.datatype === 'lookup' && f.lookup_object === TEAM_OBJECT)?.api_name ?? null
}

/** The user id behind an actor id: people, and imports they ran ("system:import:<user>"). */
const userOf = (actor: string) => (actor.startsWith('usr_') ? actor : actor.startsWith('system:import:') ? actor.slice('system:import:'.length) : null)

const bad = (path: string, message: string) => new PlatformError(422, 'VALIDATION_FAILED', message, { issues: [{ code: 'INVALID', message, path }] })

export function placeForNewRecord(snap: Snapshot, object: string, data: RecordData, actor: string, chosen: Placing = {}): At {
  const hasPlaces = store.places.count() > 0
  const verticals = store.verticals.all().filter((v) => v.active)
  if (!hasPlaces && !verticals.length) return { place_id: null, vertical_id: null }

  let place_id: string | null = null
  if (hasPlaces) {
    if (chosen.place) {
      const p = store.places.byId(chosen.place) ?? store.places.byCode(chosen.place)
      if (!p || !p.active) throw bad('place', 'That place does not exist or is switched off.')
      place_id = p.id
    } else {
      const f = assigneeField(snap, object)
      const person = f && typeof data[f] === 'string' ? (data[f] as string) : null
      place_id = (person && store.people.placeOfPerson(person)?.place_id) || null
      if (!place_id) {
        const u = userOf(actor)
        place_id = (u && store.people.byId(u)?.place_id) || null
      }
    }
  }

  let vertical_id: string | null = null
  if (chosen.vertical) {
    const v = store.verticals.byId(chosen.vertical) ?? store.verticals.byCodeOrName(chosen.vertical)
    if (!v || !v.active) throw bad('vertical', 'That vertical does not exist or is switched off.')
    vertical_id = v.id
  } else if (verticals.length) {
    const u = userOf(actor)
    const mine = u ? verticalsOf(store.people.byId(u)?.verticals ?? null) : []
    if (mine.length === 1) vertical_id = mine[0]
  }

  // Nobody files a record somewhere they do not cover.
  if ((chosen.place || chosen.vertical) && !recordWithin(myDataLimit(), place_id, vertical_id))
    throw new PlatformError(403, 'FORBIDDEN', 'That place or vertical is outside what your role covers.', { remediation: 'Choose one of your own places, or ask your org admin.' })
  return { place_id, vertical_id }
}

/**
 * Move a record to another place and/or vertical (a customer changing branch). The caller has checked that the
 * person may see and change the record; here the new place and vertical must exist, be on, and be within what the
 * person covers. `null` clears; `undefined` keeps.
 */
export function moveRecord(id: string, to: Placing): At {
  const now = store.records.placeOf(id) ?? { place_id: null, vertical_id: null }
  let place_id = now.place_id
  let vertical_id = now.vertical_id
  if (to.place !== undefined) {
    if (to.place === null || to.place === '') place_id = null
    else {
      const p = store.places.byId(to.place) ?? store.places.byCode(to.place)
      if (!p || !p.active) throw bad('place', 'That place does not exist or is switched off.')
      place_id = p.id
    }
  }
  if (to.vertical !== undefined) {
    if (to.vertical === null || to.vertical === '') vertical_id = null
    else {
      const v = store.verticals.byId(to.vertical) ?? store.verticals.byCodeOrName(to.vertical)
      if (!v || !v.active) throw bad('vertical', 'That vertical does not exist or is switched off.')
      vertical_id = v.id
    }
  }
  const limit = myDataLimit()
  // Moving something out of reach would hide it from the person moving it (unplaced counts as out of reach for place-limited roles).
  if (!recordWithin(limit, place_id, vertical_id))
    throw new PlatformError(403, 'FORBIDDEN', 'That place or vertical is outside what your role covers.', { remediation: 'Choose one of your own places, or ask your org admin.' })
  store.records.setPlace(id, place_id, vertical_id)
  return { place_id, vertical_id }
}

/** After an edit: a record given to someone else moves to their place (if they have one). */
export function placeAfterReassign(snap: Snapshot, object: string, id: string, before: RecordData, after: RecordData) {
  const f = assigneeField(snap, object)
  if (!f || before[f] === after[f] || typeof after[f] !== 'string') return
  const place = store.people.placeOfPerson(after[f] as string)?.place_id
  if (place) store.records.setPlace(id, place, undefined)
}
