import { Network } from 'lucide-react'
import { Link } from 'react-router'
import { type Snapshot } from '../../../shared/metadata.ts'
import { compileWel } from '../../../shared/wel.ts'

type Use = { where: string; what: string; to: string }

const uses = (src: string | undefined, field: string) => {
  if (!src) return false
  const c = compileWel(src)
  return c.ok && c.refs.includes(field)
}

/**
 * The impact explorer (Bible §37.4): everything in the published setup that uses a field, so an admin knows
 * what a change or a deletion touches before staging it. Covers other objects too (lookups, automations
 * that create records here).
 */
function fieldUses(snap: Snapshot, object: string, field: string): Use[] {
  const out: Use[] = []
  const o = snap.objects[object]
  const base = `/studio/objects/${object}`
  if (o?.name_field === field) out.push({ where: 'Record type', what: 'Names each record', to: `${base}?tab=settings` })
  const w = o?.work
  if (w && [w.assignee_field, w.due_field, w.due_time_field, ...w.location_fields.map((p) => p.split('.')[0]), ...(w.subject_fields ?? [])].includes(field))
    out.push({ where: 'Field work', what: 'Who, when or where the work is', to: `${base}?tab=settings` })
  if (w && uses(w.done_when, field)) out.push({ where: 'Field work', what: 'When the work counts as done', to: `${base}?tab=settings` })
  const own = snap.fields[object] ?? []
  for (const f of own) if (f.datatype === 'formula' && f.api_name !== field && uses(f.formula, field)) out.push({ where: 'Calculated field', what: f.label, to: `${base}?tab=fields` })
  const scored = own.find((f) => f.api_name === field)?.scoring
  if (scored) for (const f of own) if (f.datatype === 'score') out.push({ where: 'Score', what: `${f.label} (weight ${scored.weight}${scored.critical ? ', critical' : ''})`, to: `${base}?tab=fields` })
  for (const fm of snap.forms[object] ?? []) {
    const placed = fm.sections.some((s) => s.fields.some((p) => p.field === field))
    const cond = fm.sections.some((s) => uses(s.visible_when, field) || s.fields.some((p) => uses(p.visible_when, field)))
    if (placed || cond) out.push({ where: 'Form', what: `${fm.label}${placed ? '' : ' (decides what shows)'}${placed && cond ? ', and decides what shows' : ''}`, to: `/studio/forms/${object}` })
  }
  for (const v of snap.list_views[object] ?? [])
    if (v.columns.includes(field) || v.sort?.field === field || uses(v.filter, field)) out.push({ where: 'List', what: v.label, to: `${base}?tab=views` })
  for (const r of snap.validation_rules[object] ?? []) if (r.field === field || uses(r.error_when, field)) out.push({ where: 'Check before saving', what: r.label, to: `${base}?tab=rules` })
  const wf = snap.workflows?.[object]
  if (wf) {
    if (wf.state_field === field) out.push({ where: 'Workflow', what: `${wf.label}: holds the stage`, to: `${base}?tab=workflow` })
    for (const t of wf.transitions)
      if ((t.required_fields ?? []).includes(field) || t.code_check?.phone.split('.')[0] === field || uses(t.guard, field) || t.approval?.steps.some((s) => uses(s.when, field)))
        out.push({ where: 'Workflow', what: `${wf.label}: “${t.label}”`, to: `${base}?tab=workflow` })
  }
  for (const [watched, list] of Object.entries(snap.automations ?? {}))
    for (const a of list) {
      const here = watched === object
      const hit =
        (here && uses(a.condition, field)) ||
        a.actions.some((x) => {
          if (x.type === 'update_record') return here && (field in x.values || Object.values(x.values).some((v) => 'wel' in v && uses(v.wel, field)))
          if (x.type === 'create_record') return (x.object === object && field in x.values) || (here && Object.values(x.values).some((v) => 'wel' in v && uses(v.wel, field)))
          if (x.type === 'add_note') return here && x.text.includes(`{${field}}`)
          if (x.type === 'webhook') return here && x.fields.includes(field)
          if (x.type === 'notify') return here && (snap.notifications?.[object] ?? []).some((n) => n.api_name === x.notification && (`${n.title} ${n.body}`.includes(`{${field}}`) || n.recipients.contact?.field === field || n.recipients.contact?.consent_field === field))
          return false
        })
      if (hit) out.push({ where: 'Automation', what: a.label, to: `/studio/objects/${watched}?tab=automations` })
    }
  for (const n of snap.notifications?.[object] ?? []) if (`${n.title} ${n.body}`.includes(`{${field}}`)) out.push({ where: 'Notification', what: n.label, to: `${base}?tab=notifications` })
  for (const r of snap.reports?.[object] ?? [])
    if (r.measure.field === field || r.group_by?.field === field || r.date_field === field || uses(r.filter, field)) out.push({ where: 'Report', what: r.label, to: `${base}?tab=reports` })
  return out
}

export function WhereUsed({ snap, object, field }: { snap: Snapshot; object: string; field: string }) {
  const list = fieldUses(snap, object, field)
  return (
    <section aria-label="Where this field is used" className="rounded-xl border border-line p-3">
      <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Network className="size-4 text-ink-500" aria-hidden /> Where it is used</h3>
      {list.length === 0 ? (
        <p className="mt-1 text-xs text-ink-500">Nothing in the published setup uses it besides its own records.</p>
      ) : (
        <ul className="mt-1.5 space-y-1 text-sm">
          {list.map((u, i) => (
            <li key={i} className="flex flex-wrap gap-x-1.5">
              <span className="text-ink-500">{u.where}:</span>
              <Link to={u.to} className="font-medium text-brand-700 hover:underline">{u.what}</Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
