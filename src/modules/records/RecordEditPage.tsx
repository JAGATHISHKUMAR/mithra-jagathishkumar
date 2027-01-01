import { ArrowLeft, Loader2, RefreshCw, Save } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { fieldsOf, type Snapshot } from '../../../shared/metadata.ts'
import { isBlank, validateRecord, type RecordData, type RecordIssue } from '../../../shared/records.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { papi, PlatformApiError, type StoredRecord } from '../../services/platform/api'
import { UnknownObject } from './ObjectListPage'
import { ObjectIcon } from './ObjectIcon'
import { Page, PageTitle, PlatformErrorNotice, WithSnapshot } from './PlatformNotice'
import { pickForm } from './forms'
import { ErrorSummary, RecordForm } from './RecordForm'
import { bindForm, EvidenceForm, syncBound } from './evidenceQueue'
import { useAuth } from '../../services/auth/authContext'

/** /o/:object/new and /o/:object/:id/edit: the object's form, validated in the browser and again on the server. */
export function RecordEditPage() {
  const { object = '', id } = useParams()
  return (
    <WithSnapshot>
      {(snap) => (snap.objects[object] ? <Loader key={`${object}/${id ?? 'new'}`} snap={snap} object={object} id={id ?? null} /> : <UnknownObject object={object} />)}
    </WithSnapshot>
  )
}

function Loader({ snap, object, id }: { snap: Snapshot; object: string; id: string | null }) {
  const [state, setState] = useState<{ record: StoredRecord | null; error: unknown; loaded: boolean; locked?: string[]; settled?: string | null; names?: Record<string, string> }>({ record: null, error: null, loaded: !id })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    if (!id) return
    const ctrl = new AbortController()
    papi<{ record: StoredRecord; names: Record<string, string>; locked_fields: string[]; settled: string | null }>(`/data/${object}/${id}`, { signal: ctrl.signal }).then(
      (r) => setState({ record: r.record, error: null, loaded: true, locked: r.locked_fields, settled: r.settled, names: r.names }),
      (error) => !ctrl.signal.aborted && setState({ record: null, error, loaded: true }),
    )
    return () => ctrl.abort()
  }, [object, id, attempt])
  if (!state.loaded) return <Page><p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading record…</p></Page>
  if (state.error) return <Page><PlatformErrorNotice error={state.error} onRetry={() => setAttempt((a) => a + 1)} /></Page>
  return <Editor snap={snap} object={object} record={state.record} lockedFields={state.locked} settled={state.settled} names={state.names} />
}

const today = () => new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10)

function Editor({ snap, object, record, lockedFields, settled, names }: { names?: Record<string, string>; snap: Snapshot; object: string; record: StoredRecord | null; lockedFields?: string[]; settled?: string | null }) {
  const o = snap.objects[object]
  const fields = fieldsOf(snap, object)
  const fieldMap = useMemo(() => new Map(fields.map((f) => [f.api_name, f])), [fields])
  const [params] = useSearchParams()
  const form = pickForm(snap, object, params.get('form'))
  const navigate = useNavigate()
  const toast = useToast()
  const summaryRef = useRef<HTMLDivElement>(null)
  const { user } = useAuth()
  const locked = useMemo(() => {
    const theirs = user?.role === 'field_officer' ? fields.filter((f) => f.managers_only).map((f) => f.api_name) : []
    const m = new Map((lockedFields ?? []).map((k) => [k, `Cannot change now: it is ${settled ?? 'settled'}.`]))
    for (const k of theirs) m.set(k, 'Only a manager can set this.')
    return m
  }, [lockedFields, settled, fields, user?.role])
  // One id per visit of this form: photos kept on the device while it is open belong to it.
  const [formId] = useState(() => (record ? `edit:${record.id}:${crypto.randomUUID()}` : `new:${crypto.randomUUID()}`))
  const evidence = useMemo(() => ({ formId, object, recordId: record?.id ?? null }), [formId, object, record])

  // New records: defaults, plus values passed in the URL (e.g. "New visit" from a borrower prefills the lookup).
  const initial = useMemo<RecordData>(() => {
    if (record) return { ...record.data }
    const d: RecordData = {}
    for (const f of fields) {
      const fromUrl = params.get(f.api_name)
      if (fromUrl) d[f.api_name] = fromUrl
      else if (f.default !== undefined) d[f.api_name] = f.default
      // A field officer filling in their own work: a required team-member question starts as themselves.
      else if (f.required && f.lookup_object === 'mw__officer' && user?.role === 'field_officer' && user.person) d[f.api_name] = user.person.id
    }
    // With a workflow, a new record always starts in its first state.
    const wf = snap.workflows?.[object]
    if (wf) d[wf.state_field] = wf.initial_state
    return d
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [record])

  const [data, setData] = useState<RecordData>(initial)
  const [issues, setIssues] = useState<RecordIssue[]>([])
  const [attempted, setAttempted] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const [stale, setStale] = useState<StoredRecord | null>(null)
  const dirty = JSON.stringify(data) !== JSON.stringify(initial)

  // Warn before leaving with unsaved changes (closing the tab or reloading).
  useEffect(() => {
    if (!dirty) return
    const h = (e: BeforeUnloadEvent) => e.preventDefault()
    window.addEventListener('beforeunload', h)
    return () => window.removeEventListener('beforeunload', h)
  }, [dirty])

  const check = (d: RecordData) => validateRecord(snap, object, d, { prior: record?.data ?? null, form: snap.forms[object]?.includes(form) ? form : undefined, today: today() }).issues

  const onChange = (field: string, v: unknown) => {
    // Functional: values filled from a linked record arrive a moment later and must not undo the link itself.
    setData((d) => {
      const next = { ...d, [field]: v }
      // After the first attempt to save, re-check as the person fixes things.
      if (attempted) setIssues(check(next))
      return next
    })
  }

  const save = async () => {
    setAttempted(true)
    setError(null)
    const found = check(data)
    setIssues(found)
    if (found.length) {
      requestAnimationFrame(() => summaryRef.current?.querySelector<HTMLElement>('[role=alert]')?.focus())
      return
    }
    // Send only what changed on edit; on create send non-blank values.
    const body: RecordData = {}
    for (const [k, v] of Object.entries(data)) {
      if (!fieldMap.has(k) || ['formula', 'score'].includes(fieldMap.get(k)?.datatype ?? '')) continue
      if (record) {
        if (JSON.stringify(v ?? null) !== JSON.stringify(record.data[k] ?? null)) body[k] = isBlank(v) ? null : v
      } else if (!isBlank(v)) body[k] = v
    }
    const formQs = snap.forms[object]?.includes(form) ? `?form=${encodeURIComponent(form.api_name)}` : ''
    setSaving(true)
    try {
      const r = record
        ? await papi<{ record: StoredRecord }>(`/data/${object}/${record.id}${formQs}`, { method: 'PATCH', body, headers: { 'If-Match': `"${record.system_version}"` } })
        : await papi<{ record: StoredRecord }>(`/data/${object}${formQs}`, { body })
      // Photos or signatures still on the device now belong to the saved record and are sent in the background.
      const kept = await bindForm(formId, r.record.id).catch(() => 0)
      if (kept && user) void syncBound(user.id).catch(() => {})
      toast.show(`${record ? `${o.label} saved.` : `${o.label} created.`}${kept ? ` ${kept} file${kept === 1 ? '' : 's'} will be added when there is a connection.` : ''}`)
      navigate(`/o/${object}/${r.record.id}`, { replace: !record })
    } catch (e) {
      if (e instanceof PlatformApiError && e.code === 'STALE_RECORD') setStale((e.current as StoredRecord) ?? null)
      else if (e instanceof PlatformApiError && e.code === 'VALIDATION_FAILED' && e.issues.length) {
        setIssues(e.issues.map((i) => ({ field: i.path, code: i.code, message: i.message })))
        requestAnimationFrame(() => summaryRef.current?.querySelector<HTMLElement>('[role=alert]')?.focus())
      } else setError(e)
    } finally {
      setSaving(false)
    }
  }

  const back = record ? `/o/${object}/${record.id}` : `/o/${object}`
  const idPrefix = 'rf'
  return (
    <Page>
      <Link to={back} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline">
        <ArrowLeft className="size-4" aria-hidden /> {record ? 'Back to record' : `Back to ${o.plural_label.toLowerCase()}`}
      </Link>
      <PageTitle icon={<ObjectIcon icon={o.icon} color={o.color} size="lg" />} title={record ? `Edit ${String(record.data[o.name_field] ?? record.id)}` : `New ${o.label.toLowerCase()}`} subtitle={`${form.label}${snap.forms[object]?.includes(form) ? '' : ' (generated from the fields)'}`} />
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
        className="space-y-4"
      >
        <div ref={summaryRef}>
          <ErrorSummary issues={issues} fields={fieldMap} idPrefix={idPrefix} />
        </div>
        {stale && (
          <div role="alert" className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-sm text-amber-900">
            <p className="font-semibold">Someone else changed this record after you opened it</p>
            <p className="mt-0.5">Saving now would overwrite their change. Load the latest version to see it; your unsaved edits on this page will be replaced.</p>
            <Button type="button" variant="secondary" className="mt-2 !py-1.5" onClick={() => window.location.reload()}>
              <RefreshCw className="size-4" aria-hidden /> Load the latest version
            </Button>
          </div>
        )}
        {error ? <PlatformErrorNotice error={error} /> : null}
        <Card className="p-5">
          <EvidenceForm value={evidence}>
            <RecordForm snap={snap} object={object} form={form} data={data} prior={record?.data ?? null} onChange={onChange} issues={issues} idPrefix={idPrefix} locked={locked} names={names} />
          </EvidenceForm>
        </Card>
        <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] flex justify-end gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur lg:bottom-4">
          <Button type="button" variant="secondary" onClick={() => navigate(back)}>Cancel</Button>
          <Button type="submit" disabled={saving || !!stale}>
            {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Save className="size-4" aria-hidden />}
            {record ? 'Save changes' : `Create ${o.label.toLowerCase()}`}
          </Button>
        </div>
      </form>
    </Page>
  )
}
