import { BookOpen, ExternalLink, FileText, ImageIcon, Link2, Loader2, Pencil, Pin, Plus, Search, Trash2 } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { useToast } from '../../components/ui/useToast'
import { API_BASE } from '../../services/apiBase'
import { authHeaders } from '../../services/auth/session'
import { papi, PlatformApiError } from '../../services/platform/api'
import { useRoleLabels } from '../../services/platform/roleLabels'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { shortDate } from './format'

type Role = 'org_admin' | 'branch_manager' | 'head_office' | 'hr' | 'field_officer'
type Item = {
  id: string
  title: string
  description: string | null
  kind: 'file' | 'link'
  url: string | null
  file: { id: string; name: string; mime: string; size: number } | null
  roles: Role[]
  pinned: boolean
  updated_at: string
  opened_at: string | null
  seen: { by: number; of: number; people: { name: string; at: string; count: number }[] } | null
}
type Library = { can_manage: boolean; roles: Role[]; items: Item[] }

const MAX_BYTES = 10 * 1024 * 1024
const size = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`)
const host = (u: string) => {
  try {
    return new URL(u).host
  } catch {
    return u
  }
}

/** Opens a library file in a new tab. The tab is opened at once (so it is not blocked), then given the file. */
async function openFile(item: Item) {
  const tab = window.open('', '_blank')
  try {
    await papi(`/library/${encodeURIComponent(item.id)}/open`, { method: 'POST' })
    const r = await fetch(`${API_BASE}/api/v1/library/files/${encodeURIComponent(item.file!.id)}`, { headers: authHeaders() })
    if (!r.ok) throw new Error(`The file could not be opened (${r.status}).`)
    const url = URL.createObjectURL(await r.blob())
    if (tab) tab.location.href = url
    else {
      // No new tab (an app web view): save it instead.
      const a = document.createElement('a')
      a.href = url
      a.download = item.file!.name
      a.click()
    }
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch (e) {
    tab?.close()
    throw e
  }
}

/** The content library: documents and links for the team, with who has opened them. */
export function LibraryPage() {
  const toast = useToast()
  const ROLE = useRoleLabels()
  const [lib, setLib] = useState<Library | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [q, setQ] = useState('')
  const [editing, setEditing] = useState<Item | 'new' | null>(null)
  const [removing, setRemoving] = useState<Item | null>(null)
  const [seenOpen, setSeenOpen] = useState<string | null>(null)
  const [reload, setReload] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Library>('/library', { signal: ctrl.signal }).then(
      (l) => {
        setLib(l)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [reload])

  const shown = useMemo(() => {
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return (lib?.items ?? []).filter((i) => words.every((w) => `${i.title} ${i.description ?? ''} ${i.file?.name ?? ''}`.toLowerCase().includes(w)))
  }, [lib, q])

  const markOpened = (id: string) => setLib((l) => l && { ...l, items: l.items.map((i) => (i.id === id ? { ...i, opened_at: new Date().toISOString() } : i)) })

  async function open(item: Item) {
    try {
      await openFile(item)
      markOpened(item.id)
    } catch (e) {
      setError(e)
    }
  }

  async function remove(item: Item) {
    try {
      await papi(`/library/${encodeURIComponent(item.id)}`, { method: 'DELETE' })
      toast.show(`“${item.title}” was removed from the library.`)
      setRemoving(null)
      setReload((n) => n + 1)
    } catch (e) {
      setError(e)
    }
  }

  const audience = (roles: Role[]) => (roles.length ? roles.map((r) => ROLE[r]).join(', ') : 'Everyone')

  return (
    <Page>
      <PageTitle
        title="Library"
        subtitle="Brochures, rate cards, guides and links for the team"
        actions={lib?.can_manage && <Button onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> Add to library</Button>}
      />
      {error ? <div className="mb-4"><PlatformErrorNotice error={error} /></div> : null}
      {!lib ? (
        !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading the library…</p>
      ) : lib.items.length === 0 ? (
        <Card className="p-6">
          <EmptyState icon={BookOpen} title="The library is empty">{lib.can_manage ? 'Add a PDF, an image or a link your team needs in the field.' : 'Your manager has not added anything yet.'}</EmptyState>
        </Card>
      ) : (
        <div className="space-y-3">
          <div className="relative max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-400" aria-hidden />
            <input type="search" aria-label="Search the library" placeholder="Search the library" className={`${inputCls} pl-9`} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {shown.length === 0 && <p className="text-sm text-ink-500">Nothing matches “{q}”.</p>}
          <ul className="space-y-2" aria-label="Library items">
            {shown.map((i) => {
              const Icon = i.kind === 'link' ? Link2 : i.file?.mime.startsWith('image/') ? ImageIcon : FileText
              return (
                <li key={i.id}>
                  <Card className="flex flex-wrap items-start gap-3 p-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-canvas text-ink-600"><Icon className="size-5" aria-hidden /></span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium text-ink-900">
                        {i.title}
                        {i.pinned && <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-200"><Pin className="size-3" aria-hidden /> Pinned</span>}
                        {!i.opened_at && <span className="whitespace-nowrap rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700 ring-1 ring-inset ring-brand-200">Not opened yet</span>}
                      </p>
                      {i.description && <p className="mt-0.5 text-sm text-ink-700">{i.description}</p>}
                      <p className="mt-1 text-xs text-ink-500">
                        {i.kind === 'link' ? host(i.url ?? '') : i.file ? `${i.file.name} · ${size(i.file.size)}` : 'File missing'} · updated {shortDate(i.updated_at.slice(0, 10))}
                        {lib.can_manage && <> · for {audience(i.roles)}</>}
                      </p>
                      {i.seen && (
                        <div className="mt-1.5">
                          <button type="button" className="text-xs font-medium text-brand-700 hover:underline" aria-expanded={seenOpen === i.id} onClick={() => setSeenOpen(seenOpen === i.id ? null : i.id)}>
                            Seen by {i.seen.by} of {i.seen.of}
                          </button>
                          {seenOpen === i.id && (
                            i.seen.people.length ? (
                              <ul className="mt-1 space-y-0.5 text-xs text-ink-600">
                                {i.seen.people.map((p) => <li key={p.name + p.at}>{p.name} · last opened {shortDate(p.at.slice(0, 10))}{p.count > 1 ? ` · ${p.count} times` : ''}</li>)}
                              </ul>
                            ) : <p className="mt-1 text-xs text-ink-600">Nobody has opened it yet.</p>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex w-full shrink-0 flex-wrap gap-2 pl-13 sm:w-auto sm:pl-0">
                      {i.kind === 'link' && i.url ? (
                        <a
                          href={i.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-hover"
                          onClick={() => {
                            papi(`/library/${encodeURIComponent(i.id)}/open`, { method: 'POST' }).catch(() => {})
                            markOpened(i.id)
                          }}
                        >
                          <ExternalLink className="size-4" aria-hidden /> Open<span className="sr-only"> {i.title}</span>
                        </a>
                      ) : (
                        <Button disabled={!i.file} onClick={() => void open(i)}><ExternalLink className="size-4" aria-hidden /> Open<span className="sr-only"> {i.title}</span></Button>
                      )}
                      {lib.can_manage && (
                        <>
                          <Button variant="secondary" onClick={() => setEditing(i)} aria-label={`Edit ${i.title}`}><Pencil className="size-4" aria-hidden /></Button>
                          <Button variant="secondary" onClick={() => setRemoving(i)} aria-label={`Remove ${i.title}`}><Trash2 className="size-4" aria-hidden /></Button>
                        </>
                      )}
                    </div>
                  </Card>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {lib && editing && (
        <ItemDialog
          item={editing === 'new' ? null : editing}
          roles={lib.roles}
          roleLabel={(r) => ROLE[r]}
          onClose={() => setEditing(null)}
          onSaved={(title, isNew) => {
            setEditing(null)
            toast.show(isNew ? `“${title}” was added to the library.` : `“${title}” was saved.`)
            setReload((n) => n + 1)
          }}
        />
      )}
      <Dialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        title="Remove from the library?"
        description={removing ? `“${removing.title}” will no longer be shown to anyone${removing.kind === 'file' ? ', and its file is deleted' : ''}.` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setRemoving(null)}>Keep it</Button>
            <Button onClick={() => removing && void remove(removing)}>Remove</Button>
          </>
        }
      >
        <p className="text-sm text-ink-700">Who opened it is kept in the history.</p>
      </Dialog>
    </Page>
  )
}

function ItemDialog({ item, roles, roleLabel, onClose, onSaved }: { item: Item | null; roles: Role[]; roleLabel: (r: Role) => string; onClose: () => void; onSaved: (title: string, isNew: boolean) => void }) {
  const uid = useId()
  const [title, setTitle] = useState(item?.title ?? '')
  const [description, setDescription] = useState(item?.description ?? '')
  const [kind, setKind] = useState<'file' | 'link'>(item?.kind ?? 'file')
  const [url, setUrl] = useState(item?.url ?? '')
  const [file, setFile] = useState<{ id: string; name: string; size: number } | null>(item?.file ?? null)
  const [who, setWho] = useState<Role[]>(item?.roles ?? [])
  const [pinned, setPinned] = useState(item?.pinned ?? false)
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [issues, setIssues] = useState<Record<string, string>>({})
  const [error, setError] = useState<unknown>(null)

  async function upload(f: File | undefined) {
    if (!f) return
    setIssues({})
    if (f.size > MAX_BYTES) return setIssues({ file_id: 'Files can be at most 10 MB. Compress it, or add it as a link.' })
    setUploading(true)
    try {
      const r = await papi<{ file: { id: string; name: string; size: number } }>(`/library/files?name=${encodeURIComponent(f.name)}`, { method: 'POST', body: f })
      setFile(r.file)
    } catch (e) {
      setIssues({ file_id: e instanceof Error ? e.message : 'The upload failed.' })
    } finally {
      setUploading(false)
    }
  }

  async function save() {
    setBusy(true)
    setIssues({})
    setError(null)
    const body = { title, description: description || null, kind, url: kind === 'link' ? url : null, file_id: kind === 'file' ? (file?.id ?? null) : null, roles: who, pinned }
    try {
      if (item) await papi(`/library/${encodeURIComponent(item.id)}`, { method: 'PATCH', body })
      else await papi('/library', { method: 'POST', body })
      onSaved(title, !item)
    } catch (e) {
      if (e instanceof PlatformApiError && e.issues.length) setIssues(Object.fromEntries(e.issues.map((i) => [i.path ?? '_', i.message])))
      else setError(e)
    } finally {
      setBusy(false)
    }
  }

  const err = (k: string) => issues[k] && <p id={`${uid}-${k}-err`} className="mt-1 text-xs text-red-700">{issues[k]}</p>

  return (
    <Dialog
      open
      onClose={onClose}
      title={item ? 'Edit library item' : 'Add to the library'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || uploading} onClick={() => void save()}>{item ? 'Save' : 'Add'}</Button>
        </>
      }
    >
      <div className="space-y-4">
        {error ? <PlatformErrorNotice error={error} /> : null}
        <div>
          <label htmlFor={`${uid}-title`} className="text-sm font-medium text-ink-900">Title</label>
          <input id={`${uid}-title`} className={`${inputCls} mt-1`} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!issues.title} aria-describedby={issues.title ? `${uid}-title-err` : undefined} />
          {err('title')}
        </div>
        <div>
          <label htmlFor={`${uid}-desc`} className="text-sm font-medium text-ink-900">What it is for <span className="font-normal text-ink-500">(optional)</span></label>
          <textarea id={`${uid}-desc`} rows={2} className={`${inputCls} mt-1`} value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </div>
        <fieldset>
          <legend className="text-sm font-medium text-ink-900">Kind</legend>
          <div className="mt-1 flex gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name={`${uid}-kind`} checked={kind === 'file'} onChange={() => setKind('file')} /> A file (PDF or image)</label>
            <label className="flex items-center gap-2"><input type="radio" name={`${uid}-kind`} checked={kind === 'link'} onChange={() => setKind('link')} /> A link</label>
          </div>
        </fieldset>
        {kind === 'file' ? (
          <div>
            <label htmlFor={`${uid}-file`} className="text-sm font-medium text-ink-900">File</label>
            <input id={`${uid}-file`} type="file" accept="application/pdf,image/jpeg,image/png,image/webp" className="mt-1 block w-full text-sm" onChange={(e) => void upload(e.target.files?.[0])} aria-describedby={`${uid}-file-hint`} />
            <p id={`${uid}-file-hint`} className="mt-1 text-xs text-ink-500">
              {uploading ? 'Uploading…' : file ? `Ready: ${file.name} (${size(file.size)})` : 'PDF, JPEG, PNG or WebP, up to 10 MB. It counts towards your plan’s storage.'}
            </p>
            {err('file_id')}
          </div>
        ) : (
          <div>
            <label htmlFor={`${uid}-url`} className="text-sm font-medium text-ink-900">Link</label>
            <input id={`${uid}-url`} type="url" inputMode="url" placeholder="https://" className={`${inputCls} mt-1`} value={url} onChange={(e) => setUrl(e.target.value)} aria-invalid={!!issues.url} aria-describedby={issues.url ? `${uid}-url-err` : undefined} />
            {err('url')}
          </div>
        )}
        <fieldset>
          <legend className="text-sm font-medium text-ink-900">Who sees it</legend>
          <p className="text-xs text-ink-500">None ticked: everyone. Managers always see every item.</p>
          <div className="mt-1 grid gap-1 text-sm sm:grid-cols-2">
            {roles.map((r) => (
              <label key={r} className="flex items-center gap-2">
                <input type="checkbox" checked={who.includes(r)} onChange={(e) => setWho(e.target.checked ? [...who, r] : who.filter((x) => x !== r))} /> {roleLabel(r)}
              </label>
            ))}
          </div>
        </fieldset>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> Pin to the top</label>
      </div>
    </Dialog>
  )
}
