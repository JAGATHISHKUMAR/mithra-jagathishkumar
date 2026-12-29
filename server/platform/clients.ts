/** Which record types are the organisation's customers, worked out from its own setup. */
import { fieldsOf, TEAM_OBJECT, type ObjectDef, type Snapshot } from '../../shared/metadata.ts'
import { CUSTOMER_OBJECT } from './templateKit.ts'

/**
 * The organisation's clients: the records its field work happens at (a borrower's home, an outlet, a site), found
 * from each work type's location fields. These are what an admin imports first.
 */
export function clientObjects(snap: Snapshot): ObjectDef[] {
  const out: string[] = []
  for (const o of Object.values(snap.objects)) {
    for (const path of o.work?.location_fields ?? []) {
      const [first, second] = path.split('.')
      if (!second) continue
      const f = fieldsOf(snap, o.api_name).find((x) => x.api_name === first)
      if (f?.datatype === 'lookup' && f.lookup_object && f.lookup_object !== TEAM_OBJECT && snap.objects[f.lookup_object] && !out.includes(f.lookup_object)) out.push(f.lookup_object)
    }
  }
  // Customers are clients wherever a module has them.
  if (snap.objects[CUSTOMER_OBJECT] && !out.includes(CUSTOMER_OBJECT)) out.push(CUSTOMER_OBJECT)
  // An object that others link to comes first (customers before assets, groups before borrowers), so its names can be matched on import.
  const linksTo = (a: string, b: string) => fieldsOf(snap, a).some((f) => f.datatype === 'lookup' && f.lookup_object === b)
  return out.sort((a, b) => (linksTo(a, b) ? 1 : linksTo(b, a) ? -1 : 0)).map((id) => snap.objects[id])
}
