import { Camera, CloudOff, Loader2, MapPin, PenLine, RotateCcw, X } from 'lucide-react'
import { use, useCallback, useEffect, useRef, useState } from 'react'
import type { FieldDef } from '../../../shared/metadata.ts'
import { API_BASE } from '../../services/apiBase'
import { authHeaders } from '../../services/auth/session'
import { AuthContext } from '../../services/auth/authContext'
import { isUnreachable, papi } from '../../services/platform/api'
import { Button } from '../../components/ui/Button'
import { inputCls } from '../sourcing/formStyles'
import { adoptForForm, allWaiting, EvidenceForm, putWaiting, removeWaiting, type Waiting } from './evidenceQueue'
import { devicePosition, shrink, upload, type FileInfo } from './evidenceUpload'

/**
 * Field evidence (Bible §13.2): photos from the camera and signatures on the screen. Photos are shrunk on the
 * device, stamped with the time and, when the device gives it, its position, then uploaded; the record keeps
 * the file ids. A position is the browser's own Geolocation reading, never a simulated one.
 */

export type { FileInfo } from './evidenceUpload'

/** An uploaded image, fetched with the session (an <img src> cannot send it). */
function useFileUrl(id: string | null) {
  const [url, setUrl] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!id) return
    const ctrl = new AbortController()
    let made: string | null = null
    fetch(`${API_BASE}/api/v1/files/${encodeURIComponent(id)}`, { headers: authHeaders(), signal: ctrl.signal })
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then((b) => {
        made = URL.createObjectURL(b)
        setUrl(made)
      })
      .catch((e) => {
        if (!ctrl.signal.aborted) setFailed(!!e)
      })
    return () => {
      ctrl.abort()
      if (made) URL.revokeObjectURL(made)
    }
  }, [id])
  return { url, failed }
}

export function FileImage({ id, alt, className }: { id: string; alt: string; className?: string }) {
  const { url, failed } = useFileUrl(id)
  if (failed) return <span className={`grid place-items-center bg-canvas text-xs text-ink-500 ${className ?? ''}`}>Not available</span>
  if (!url) return <span className={`grid place-items-center bg-canvas ${className ?? ''}`}><Loader2 className="size-4 animate-spin text-ink-300" aria-hidden /></span>
  return <img src={url} alt={alt} className={`object-cover ${className ?? ''}`} />
}

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Time and place a photo was taken, in words. */
export function FileFacts({ id }: { id: string }) {
  const [info, setInfo] = useState<FileInfo | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ file: FileInfo }>(`/files/${encodeURIComponent(id)}/info`, { signal: ctrl.signal }).then((r) => setInfo(r.file)).catch(() => {})
    return () => ctrl.abort()
  }, [id])
  if (!info) return null
  return (
    <span className="block text-[11px] leading-tight text-ink-500">
      {info.captured_at ? when.format(new Date(info.captured_at)) : 'Time not given'}
      {' · '}
      {info.lat !== null ? `Device location ±${Math.round(info.accuracy_m ?? 0)} m` : 'No location'}
    </span>
  )
}

/** A photo kept on the device, shown from its stored bytes. */
function WaitingThumb({ blob, alt }: { blob: Blob; alt: string }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    const u = URL.createObjectURL(blob)
    let live = true
    void Promise.resolve().then(() => live && setUrl(u))
    return () => {
      live = false
      URL.revokeObjectURL(u)
    }
  }, [blob])
  return url ? <img src={url} alt={alt} className="size-16 rounded-lg object-cover opacity-70 ring-1 ring-amber-300" /> : <span className="block size-16 rounded-lg bg-amber-100" />
}

/** Photos for a record field: take, review, remove. Without a connection they are kept on the device until sent. */
export function PhotoInput({ field: f, value, onChange, id, invalid, describedBy, readOnly, preview }: { field: FieldDef; value: unknown; onChange: (v: unknown) => void; id: string; invalid: boolean; describedBy?: string; readOnly?: boolean; preview?: boolean }) {
  const ids = Array.isArray(value) ? (value as string[]) : []
  const max = f.capture?.max ?? 10
  const form = use(EvidenceForm)
  const userId = use(AuthContext)?.user?.id ?? null
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [located, setLocated] = useState<Record<string, boolean>>({})
  const [pending, setPending] = useState<Waiting[]>([])
  const latest = useRef(ids)
  useEffect(() => {
    latest.current = ids
  })
  const sending = useRef(false)
  const canKeep = !!form && !!userId && !preview && !readOnly

  const reload = useCallback(async () => {
    if (!form || !userId) return
    setPending((await allWaiting()).filter((w) => w.form === form.formId && w.field === f.api_name && w.record === null))
  }, [form, userId, f.api_name])

  // Photos left from an earlier visit of this form (closed without saving) are taken up again.
  useEffect(() => {
    if (!canKeep || !form || !userId) return
    let live = true
    adoptForForm(userId, form.object, f.api_name, form.formId, form.recordId).then((rows) => live && setPending(rows), () => {})
    return () => {
      live = false
    }
  }, [canKeep, form, userId, f.api_name])

  const sendWaiting = useCallback(async () => {
    if (sending.current || !form || !userId) return
    sending.current = true
    try {
      const rows = (await allWaiting()).filter((w) => w.form === form.formId && w.field === f.api_name && w.record === null)
      for (const next of rows) {
        try {
          const info = await upload(next.blob, 'photo', next.pos, next.capturedAt)
          setLocated((m) => ({ ...m, [info.file_id]: info.lat !== null }))
          latest.current = [...latest.current, info.file_id]
          onChange(latest.current)
        } catch (e) {
          if (isUnreachable(e)) break
          setError(e instanceof Error ? e.message : 'A waiting photo could not be sent.')
        }
        await removeWaiting(next.key)
      }
    } finally {
      sending.current = false
      await reload()
    }
  }, [form, userId, f.api_name, onChange, reload])

  useEffect(() => {
    if (!pending.length) return
    const onLine = () => void sendWaiting()
    const timer = window.setInterval(onLine, 30_000)
    window.addEventListener('online', onLine)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', onLine)
    }
  }, [pending.length, sendWaiting])

  const take = async (files: FileList | null) => {
    if (!files?.length) return
    setError(null)
    const room = max - ids.length - pending.length
    const chosen = [...files].slice(0, room)
    if (files.length > room) setError(`Only ${max} photo${max === 1 ? '' : 's'} fit here; the first ${room} were added.`)
    setBusy(true)
    try {
      const pos = await devicePosition()
      if (!pos && f.capture?.geotag_required) {
        setError('This photo needs your location. Allow location for MITHRA, then take it again.')
        return
      }
      const added: string[] = []
      let offline = false
      for (const file of chosen) {
        const blob = await shrink(file)
        const capturedAt = new Date(file.lastModified || Date.now()).toISOString()
        if (!offline) {
          try {
            const info = await upload(blob, 'photo', pos, capturedAt)
            added.push(info.file_id)
            setLocated((m) => ({ ...m, [info.file_id]: info.lat !== null }))
            continue
          } catch (e) {
            if (!isUnreachable(e)) throw e
            offline = true
          }
        }
        if (!canKeep || !form || !userId) throw new Error('No connection to MITHRA: the photo could not be sent. Try again when you have signal.')
        await putWaiting({ key: crypto.randomUUID(), user: userId, object: form.object, field: f.api_name, kind: 'photo', form: form.formId, record: null, blob, pos, capturedAt, createdAt: new Date().toISOString() })
      }
      if (added.length) {
        latest.current = [...latest.current, ...added]
        onChange(latest.current)
      }
      if (offline) await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The photo could not be added.')
    } finally {
      setBusy(false)
    }
  }
  const hint = [f.capture?.min ? `at least ${f.capture.min}` : null, `up to ${max}`, f.capture?.geotag_required ? 'with your location' : null, f.capture?.camera_only ? 'from the camera' : null].filter(Boolean).join(', ')
  if (preview)
    return (
      <div className="grid h-24 place-items-center rounded-xl border border-dashed border-line bg-canvas text-sm text-ink-500">
        <span className="flex items-center gap-1.5"><Camera className="size-4" aria-hidden /> Take photos ({hint})</span>
      </div>
    )
  return (
    <div aria-describedby={describedBy}>
      {ids.length > 0 && (
        <ul className="mb-2 grid grid-cols-3 gap-2 sm:grid-cols-4" aria-label={`${f.label}: ${ids.length} photo${ids.length === 1 ? '' : 's'}`}>
          {ids.map((fid, i) => (
            <li key={fid} className="relative">
              <FileImage id={fid} alt={`${f.label} ${i + 1}`} className="aspect-square w-full rounded-lg ring-1 ring-line" />
              {located[fid] === false && <span className="absolute bottom-1 left-1 rounded bg-white/90 px-1 text-[10px] font-medium text-amber-800">No location</span>}
              {!readOnly && (
                <button type="button" onClick={() => onChange(ids.filter((x) => x !== fid))} aria-label={`Remove photo ${i + 1}`} className="absolute right-1 top-1 grid size-7 place-items-center rounded-full bg-white/90 text-ink-700 shadow hover:text-status-overdue">
                  <X className="size-4" aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {pending.length > 0 && (
        <div role="status" className="mb-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
          <ul className="mb-2 flex flex-wrap gap-2" aria-label="Photos waiting to be sent">
            {pending.map((w, i) => (
              <li key={w.key} className="relative">
                <WaitingThumb blob={w.blob} alt={`Waiting photo ${i + 1}`} />
                <button type="button" onClick={() => void removeWaiting(w.key).then(reload)} aria-label={`Discard waiting photo ${i + 1}`} className="absolute -right-1.5 -top-1.5 grid size-6 place-items-center rounded-full bg-white text-ink-700 shadow hover:text-status-overdue">
                  <X className="size-3.5" aria-hidden />
                </button>
              </li>
            ))}
          </ul>
          <p className="flex items-start gap-1.5 text-xs text-amber-900">
            <CloudOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>
              {pending.length} photo{pending.length === 1 ? '' : 's'} kept on this device until there is a connection; closing the app does not lose {pending.length === 1 ? 'it' : 'them'}.
              {' '}You can save now: {pending.length === 1 ? 'it is' : 'they are'} added to the record once sent{f.required || f.capture?.min ? ', but this question needs its photos sent before it counts as answered' : ''}.
            </span>
          </p>
          <Button type="button" variant="secondary" className="mt-2 !px-3 !py-1.5" onClick={() => void sendWaiting()}><RotateCcw className="size-4" aria-hidden /> Try sending now</Button>
        </div>
      )}
      {!readOnly && ids.length + pending.length < max && (
        <label className={`inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-xl px-3.5 py-2 text-sm font-medium ring-1 ${invalid ? 'ring-status-overdue' : 'ring-line'} bg-surface hover:bg-canvas focus-within:ring-2 focus-within:ring-brand-600`}>
          {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Camera className="size-4" aria-hidden />}
          {busy ? 'Adding…' : ids.length ? 'Take another photo' : 'Take a photo'}
          <input
            id={id}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            {...(f.capture?.camera_only ? { capture: 'environment' as const } : {})}
            multiple={max - ids.length - pending.length > 1}
            disabled={busy}
            aria-invalid={invalid || undefined}
            className="sr-only"
            onChange={(e) => {
              void take(e.target.files)
              e.target.value = ''
            }}
          />
        </label>
      )}
      <p className="mt-1 flex items-center gap-1 text-xs text-ink-500"><MapPin className="size-3" aria-hidden /> {hint[0].toUpperCase() + hint.slice(1)}. Time and device location are saved with each photo.</p>
      {error && <p role="alert" className="mt-1 text-xs font-medium text-status-overdue">{error}</p>}
    </div>
  )
}

/** A signature drawn on the screen, or typed as a name for those who cannot draw one. */
export function SignatureInput({ field: f, value, onChange, id, invalid, describedBy, readOnly, preview }: { field: FieldDef; value: unknown; onChange: (v: unknown) => void; id: string; invalid: boolean; describedBy?: string; readOnly?: boolean; preview?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const drawing = useRef(false)
  const [drawn, setDrawn] = useState(false)
  const [typed, setTyped] = useState('')
  const [mode, setMode] = useState<'draw' | 'type'>('draw')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const signed = typeof value === 'string' ? value : null
  const form = use(EvidenceForm)
  const userId = use(AuthContext)?.user?.id ?? null
  const [kept, setKept] = useState<Waiting | null>(null)
  const canKeep = !!form && !!userId && !preview && !readOnly

  useEffect(() => {
    if (!canKeep || !form || !userId) return
    let live = true
    adoptForForm(userId, form.object, f.api_name, form.formId, form.recordId).then((rows) => live && setKept(rows.at(-1) ?? null), () => {})
    return () => {
      live = false
    }
  }, [canKeep, form, userId, f.api_name])

  const sendKept = useCallback(async () => {
    if (!kept) return
    try {
      const info = await upload(kept.blob, 'signature', null, kept.capturedAt)
      await removeWaiting(kept.key)
      setKept(null)
      onChange(info.file_id)
    } catch (e) {
      if (isUnreachable(e)) return
      await removeWaiting(kept.key)
      setKept(null)
      setError(e instanceof Error ? e.message : 'The signature could not be saved.')
    }
  }, [kept, onChange])

  useEffect(() => {
    if (!kept) return
    const onLine = () => void sendKept()
    const timer = window.setInterval(onLine, 30_000)
    window.addEventListener('online', onLine)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('online', onLine)
    }
  }, [kept, sendKept])

  if (preview)
    return (
      <div className="grid h-24 place-items-center rounded-xl border border-dashed border-line bg-canvas text-sm text-ink-500">
        <span className="flex items-center gap-1.5"><PenLine className="size-4" aria-hidden /> Sign on the screen</span>
      </div>
    )
  if (signed)
    return (
      <div className="flex flex-wrap items-end gap-3">
        <FileImage id={signed} alt={`${f.label}: signed`} className="h-24 w-64 max-w-full rounded-lg bg-white ring-1 ring-line" />
        {!readOnly && <Button type="button" variant="secondary" onClick={() => onChange(null)}><RotateCcw className="size-4" aria-hidden /> Sign again</Button>}
      </div>
    )
  if (readOnly) return <p className="text-sm text-ink-500">Not signed.</p>
  if (kept)
    return (
      <div role="status" className="max-w-md rounded-xl border border-amber-200 bg-amber-50 p-2.5">
        <WaitingThumb blob={kept.blob} alt={`${f.label}: signed, waiting to be sent`} />
        <p className="mt-2 flex items-start gap-1.5 text-xs text-amber-900">
          <CloudOff className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>Signature kept on this device until there is a connection; closing the app does not lose it. You can save now: it is added to the record once sent{f.required ? ', but this question counts as answered only after that' : ''}.</span>
        </p>
        <div className="mt-2 flex gap-2">
          <Button type="button" variant="secondary" className="!px-3 !py-1.5" onClick={() => void sendKept()}><RotateCcw className="size-4" aria-hidden /> Try sending now</Button>
          <Button type="button" variant="ghost" className="!px-3 !py-1.5" onClick={() => void removeWaiting(kept.key).then(() => setKept(null))}>Discard and sign again</Button>
        </div>
      </div>
    )

  const point = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect()
    return [((e.clientX - r.left) * e.currentTarget.width) / r.width, ((e.clientY - r.top) * e.currentTarget.height) / r.height] as const
  }
  const ctx = () => {
    const c = canvas.current!.getContext('2d')!
    c.lineWidth = 3
    c.lineCap = 'round'
    c.lineJoin = 'round'
    c.strokeStyle = '#0b1f33'
    return c
  }
  const clear = () => {
    const c = canvas.current
    c?.getContext('2d')?.clearRect(0, 0, c.width, c.height)
    setDrawn(false)
  }
  const save = async () => {
    setError(null)
    const c = document.createElement('canvas')
    c.width = 600
    c.height = 200
    const g = c.getContext('2d')!
    g.fillStyle = '#ffffff'
    g.fillRect(0, 0, c.width, c.height)
    if (mode === 'draw') g.drawImage(canvas.current!, 0, 0)
    else {
      g.fillStyle = '#0b1f33'
      g.font = 'italic 56px "Segoe Script", "Brush Script MT", cursive'
      g.textBaseline = 'middle'
      g.fillText(typed.trim(), 24, 100, 552)
    }
    setBusy(true)
    try {
      const blob = await new Promise<Blob>((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('The signature could not be read.'))), 'image/png'))
      const capturedAt = new Date().toISOString()
      try {
        const info = await upload(blob, 'signature', null, capturedAt)
        onChange(info.file_id)
      } catch (e) {
        if (!isUnreachable(e) || !canKeep || !form || !userId) throw e
        const w: Waiting = { key: crypto.randomUUID(), user: userId, object: form.object, field: f.api_name, kind: 'signature', form: form.formId, record: null, blob, pos: null, capturedAt, createdAt: capturedAt }
        await putWaiting(w)
        setKept(w)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The signature could not be saved.')
    } finally {
      setBusy(false)
    }
  }
  const ready = mode === 'draw' ? drawn : typed.trim().length > 1
  return (
    <div aria-describedby={describedBy}>
      <div className="mb-1.5 flex gap-1 text-xs" role="group" aria-label="How to sign">
        {(['draw', 'type'] as const).map((m) => (
          <button key={m} type="button" aria-pressed={mode === m} onClick={() => setMode(m)} className={`rounded-lg px-2.5 py-1 font-medium ${mode === m ? 'bg-brand-tint text-brand-700 ring-1 ring-inset ring-brand-600/40' : 'text-ink-700 ring-1 ring-line'}`}>
            {m === 'draw' ? 'Draw' : 'Type the name'}
          </button>
        ))}
      </div>
      {mode === 'draw' ? (
        <canvas
          ref={canvas}
          id={id}
          width={600}
          height={200}
          role="img"
          aria-label={`${f.label}: sign here with a finger, pen or mouse`}
          aria-invalid={invalid || undefined}
          className={`h-32 w-full max-w-md touch-none rounded-xl bg-white ring-1 ${invalid ? 'ring-status-overdue' : 'ring-line'}`}
          onPointerDown={(e) => {
            // Keeps the stroke when the finger leaves the pad; some pens and old browsers refuse it, and drawing still works.
            try {
              e.currentTarget.setPointerCapture(e.pointerId)
            } catch {
              /* drawing works without capture */
            }
            drawing.current = true
            const [x, y] = point(e)
            const c = ctx()
            c.beginPath()
            c.moveTo(x, y)
          }}
          onPointerMove={(e) => {
            if (!drawing.current) return
            const [x, y] = point(e)
            const c = ctx()
            c.lineTo(x, y)
            c.stroke()
            setDrawn(true)
          }}
          onPointerUp={() => (drawing.current = false)}
          onPointerCancel={() => (drawing.current = false)}
        />
      ) : (
        <input id={id} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Full name of the person signing" className={`${inputCls} max-w-md`} aria-invalid={invalid || undefined} maxLength={60} />
      )}
      <div className="mt-2 flex gap-2">
        <Button type="button" onClick={() => void save()} disabled={!ready || busy}>{busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Use this signature</Button>
        {mode === 'draw' && <Button type="button" variant="secondary" onClick={clear} disabled={!drawn}>Clear</Button>}
      </div>
      {error && <p role="alert" className="mt-1 text-xs font-medium text-status-overdue">{error}</p>}
    </div>
  )
}
