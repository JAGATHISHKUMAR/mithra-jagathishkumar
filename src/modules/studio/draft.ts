import { createContext, use } from 'react'
import { componentKey, type ComponentDef, type ComponentType, type Snapshot } from '../../../shared/metadata.ts'
import type { ChangesetItem, ChangesetView, PlatformApiError } from '../../services/platform/api'

export type DraftState = {
  changesetId: string | null
  view: ChangesetView | null
  items: ChangesetItem[]
  busy: boolean
  error: PlatformApiError | null
  /** Stage definitions into the working changeset (opens one if needed). Resolves false on failure. */
  stage: (defs: ComponentDef | ComponentDef[]) => Promise<boolean>
  stageDeletion: (type: ComponentType, key: string) => Promise<boolean>
  unstage: (itemId: string) => Promise<void>
  discard: () => Promise<void>
  reload: () => Promise<void>
  /** Forget the working changeset after it was published or discarded. */
  forget: () => void
}

export const DraftContext = createContext<DraftState | null>(null)

export function useDraft(): DraftState {
  const ctx = use(DraftContext)
  if (!ctx) throw new Error('useDraft must be used inside <StudioDraftProvider>')
  return ctx
}

export type WorkingStatus = 'published' | 'new' | 'changed' | 'deleting'
export type Working<T> = { key: string; def: T; status: WorkingStatus; itemId?: string }

function published(snap: Snapshot | null, type: ComponentType): ComponentDef[] {
  if (!snap) return []
  switch (type) {
    case 'object': return Object.values(snap.objects)
    case 'field': return Object.values(snap.fields).flat()
    case 'form': return Object.values(snap.forms).flat()
    case 'list_view': return Object.values(snap.list_views).flat()
    case 'validation_rule': return Object.values(snap.validation_rules).flat()
    case 'workflow': return Object.values(snap.workflows ?? {})
    case 'automation': return Object.values(snap.automations ?? {}).flat()
    case 'notification': return Object.values(snap.notifications ?? {}).flat()
    case 'report': return Object.values(snap.reports ?? {}).flat()
    case 'app': return snap.apps
  }
}

/**
 * The Studio's view of configuration: what is published, overlaid with what is staged in the working changeset.
 * Admins edit this working state; nothing changes for field users until it is published.
 */
export function working<T extends ComponentDef>(snap: Snapshot | null, items: ChangesetItem[], type: T['type'], object?: string): Working<T>[] {
  const out = new Map<string, Working<T>>()
  for (const d of published(snap, type)) out.set(componentKey(d), { key: componentKey(d), def: d as T, status: 'published' })
  for (const i of items) {
    if (i.component_type !== type) continue
    const cur = out.get(i.key)
    if (i.op === 'delete') {
      if (cur) out.set(i.key, { ...cur, status: 'deleting', itemId: i.item_id })
    } else if (i.definition) {
      out.set(i.key, { key: i.key, def: i.definition as unknown as T, status: cur ? 'changed' : 'new', itemId: i.item_id })
    }
  }
  const all = [...out.values()]
  return object ? all.filter((w) => (w.def as { object?: string }).object === object) : all
}
