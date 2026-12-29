import { AUTOMATION_TRIGGERS, type AutomationDef, type WorkflowDef } from '../../../shared/metadata.ts'

import { roleLabel } from '../../services/platform/roleLabels'

export { useRoleLabels } from '../../services/platform/roleLabels'

/** One line that says when an automation runs. */
export function triggerText(d: AutomationDef, wf?: WorkflowDef): string {
  const t = d.trigger
  switch (t.kind) {
    case 'state_entered': return `When a record becomes ${t.states.map((s) => wf?.states.find((x) => x.value === s)?.label ?? s).join(' or ')}`
    case 'schedule': return `Every day at ${t.at}`
    case 'place_arrived':
    case 'place_left': {
      const stay = t.dwell_min ? ` after a stay of ${t.dwell_min} min` : ''
      const who = t.person_field ? 'the person named on it' : 'someone'
      return t.kind === 'place_arrived' ? `When ${who} comes within ${t.radius_m} m of the record${stay}` : `When ${who} leaves the record’s location${stay ? ` (visits of ${t.dwell_min} min or more)` : ''}`
    }
    case 'manual': return `Button “${t.button_label}”${t.roles?.length ? ` for ${t.roles.map(roleLabel).join(', ')}` : ''}`
    default: return AUTOMATION_TRIGGERS[t.kind]
  }
}
