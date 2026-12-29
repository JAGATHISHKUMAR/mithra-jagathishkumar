import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ComponentDef, ComponentType } from '../../../shared/metadata.ts'
import { papi, PlatformApiError, type ChangesetView } from '../../services/platform/api'
import { DraftContext, type DraftState } from './draft'

const KEY = 'mithra.studio.changeset'

/** Holds the Studio's working changeset across pages and reloads. */
export function StudioDraftProvider({ children }: { children: ReactNode }) {
  const [changesetId, setId] = useState<string | null>(() => localStorage.getItem(KEY))
  const [view, setView] = useState<ChangesetView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<PlatformApiError | null>(null)

  const remember = (id: string | null) => {
    if (id) localStorage.setItem(KEY, id)
    else localStorage.removeItem(KEY)
    setId(id)
  }

  const forget = useCallback(() => {
    remember(null)
    setView(null)
  }, [])

  const load = useCallback(async (id: string) => {
    try {
      const v = await papi<ChangesetView>(`/metadata/changesets/${id}`)
      if (v.changeset.status === 'applied' || v.changeset.status === 'discarded') forget()
      else setView(v)
    } catch (e) {
      // The changeset no longer exists (for example a fresh database): start over.
      if (e instanceof PlatformApiError && e.status === 404) forget()
    }
  }, [forget])

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- loads the changeset from the server
    if (changesetId) void load(changesetId)
  }, [changesetId, load])

  const ensure = useCallback(async () => {
    if (changesetId) return changesetId
    const r = await papi<{ changeset_id: string }>('/metadata/changesets', { body: { title: 'Studio changes' } })
    remember(r.changeset_id)
    return r.changeset_id
  }, [changesetId])

  const run = useCallback(async (fn: (id: string) => Promise<ChangesetView>) => {
    setBusy(true)
    setError(null)
    try {
      const id = await ensure()
      setView(await fn(id))
      return true
    } catch (e) {
      setError(e instanceof PlatformApiError ? e : new PlatformApiError(0, { message: String(e) }))
      return false
    } finally {
      setBusy(false)
    }
  }, [ensure])

  const stage = useCallback(
    (defs: ComponentDef | ComponentDef[]) =>
      run(async (id) => {
        let v: ChangesetView | null = null
        for (const d of Array.isArray(defs) ? defs : [defs]) v = await papi<ChangesetView>(`/metadata/changesets/${id}/components`, { method: 'PUT', body: { definition: d } })
        return v!
      }),
    [run],
  )
  const stageDeletion = useCallback((type: ComponentType, key: string) => run((id) => papi<ChangesetView>(`/metadata/changesets/${id}/deletions`, { body: { type, key } })), [run])
  const unstage = useCallback(async (itemId: string) => {
    await run((id) => papi<ChangesetView>(`/metadata/changesets/${id}/items/${itemId}`, { method: 'DELETE' }))
  }, [run])
  const discard = useCallback(async () => {
    if (!changesetId) return
    await papi(`/metadata/changesets/${changesetId}`, { method: 'DELETE' }).catch(() => {})
    forget()
  }, [changesetId, forget])
  const reload = useCallback(async () => {
    if (changesetId) await load(changesetId)
  }, [changesetId, load])

  const value = useMemo<DraftState>(
    () => ({ changesetId, view, items: view?.items ?? [], busy, error, stage, stageDeletion, unstage, discard, reload, forget }),
    [changesetId, view, busy, error, stage, stageDeletion, unstage, discard, reload, forget],
  )
  return <DraftContext value={value}>{children}</DraftContext>
}
