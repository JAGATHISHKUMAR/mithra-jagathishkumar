/**
 * One industry per organisation: an organisation's admin chooses the one industry module (template) that matches
 * its field work, and builds its own forms and logic on top. A second industry module is refused, whether the
 * first is published or still waiting in a changeset. Organisations that installed several before this rule keep
 * them; they cannot add more.
 */
import { SHARED_OBJECTS } from './templateKit.ts'
import { platformDb, tenantId } from './db.ts'
import { loadComponents, PlatformError } from './registry.ts'
import { TEMPLATES } from './templates.ts'

type Template = (typeof TEMPLATES)[number]

/** A module's own objects (the field team is shared by every module, so it says nothing about the industry). */
const ownObjects = (t: Template) => t.components.filter((c) => c.type === 'object' && !SHARED_OBJECTS.includes(c.api_name)).map((c) => c.api_name)

/** Industry modules installed (published), and those staged in a changeset that is not published or discarded yet. */
export function industryState(): { installed: string[]; pending: string[] } {
  const comps = loadComponents()
  const staged = new Set(
    (
      platformDb()
        .prepare("SELECT i.key FROM md_changeset_item i JOIN md_changeset c ON c.changeset_id = i.changeset_id WHERE c.tenant_id = ? AND c.status IN ('open', 'planned') AND i.component_type = 'object' AND i.op = 'upsert'")
        .all(tenantId()) as { key: string }[]
    ).map((r) => r.key),
  )
  const installed = TEMPLATES.filter((t) => ownObjects(t).every((o) => comps.get(`object:${o}`)?.status === 'published')).map((t) => t.id)
  const pending = TEMPLATES.filter((t) => !installed.includes(t.id) && ownObjects(t).some((o) => staged.has(o))).map((t) => t.id)
  return { installed, pending }
}

/** Refuse a second industry module. Installing (or updating) the organisation's own industry is always allowed. */
export function assertOneIndustry(templateId: string) {
  const { installed, pending } = industryState()
  if (installed.includes(templateId)) return
  const chosen = [...installed, ...pending].filter((id) => id !== templateId)
  if (!chosen.length) return
  const label = (id: string) => TEMPLATES.find((t) => t.id === id)?.label ?? id
  const waiting = !installed.length
  throw new PlatformError(
    409,
    'ONE_INDUSTRY',
    waiting
      ? `${label(chosen[0])} is already waiting to be published for your organisation. An organisation works in one industry.`
      : `Your organisation works in ${chosen.map(label).join(' and ')}. An organisation works in one industry.`,
    {
      remediation: waiting
        ? 'Publish or discard that changeset first.'
        : 'Build what else you need with your own forms and logic (Admin → Forms, Logic). To change industry, ask your MITHRA contact.',
    },
  )
}
