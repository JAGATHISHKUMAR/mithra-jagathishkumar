import { Copy, DownloadCloud, FlaskConical, FolderSync, Loader2, LogIn, ShieldCheck } from 'lucide-react'
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { EmptyState } from '../../components/ui/EmptyState'
import { Menu } from '../../components/ui/Menu'
import { useToast } from '../../components/ui/useToast'
import { API_BASE } from '../../services/apiBase'
import { papi } from '../../services/platform/api'
import { formatDateTime } from '../records/formatText'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { ConnectorEditor } from './ConnectorEditor'
import { draftOf, emptyDraft, EVERY_LABEL, hostOf, KIND_LABEL, SOURCE_LABEL, type Connector, type Data, type Draft, type Feature, type RunResult } from './connectorModel'
import { Labelled } from './StudioShell'

/** Pulls and file reads can take a while (many pages, a slow SFTP server): longer than the usual 15 seconds. */
const LONG = 120_000
const longSignal = () => AbortSignal.timeout(LONG)

type Probe = { fingerprint: string; matches_saved: boolean; files: { name: string; size: number; mtime: number; read_before: boolean }[]; total: number }
type FilesRun = { files: number; received: number; created: number; updated: number; failed: number; runs: { file: string; received: number; created: number; updated: number; failed: number }[] }
type Outbox = { outbox_id: string; connector_id: string; connector: string; record_id: string; record_label: string; kind: 'create' | 'update'; status: 'queued' | 'sent' | 'failed' | 'cancelled'; attempts: number; last_status: number | null; last_error: string | null; next_at: string; created_at: string; sent_at: string | null }

const FEATURE_BUTTON: Record<Feature['group'], (f: Feature) => string> = {
  customers: () => 'Bring in customers',
  work: (f) => `Bring in ${f.label.toLowerCase()}`,
  team: () => 'Bring in the team',
}

/**
 * Bring records in from another system, by feature: customers, field work (service tickets, tasks, jobs:
 * assigned to the team as they arrive) or the team itself, from a loan management system (TrueCell or any
 * other), an HR system (Darwinbox, HROne, …), a CRM, SAP or files on SFTP. Nothing here is specific to one vendor.
 */
export function ConnectorsSection({ startNew = false }: { startNew?: boolean }) {
  const toast = useToast()
  const [params, setParams] = useSearchParams()
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [attempt, setAttempt] = useState(0)
  // The page's "Connect a system" button remounts this with startNew.
  const [draft, setDraft] = useState<Draft | null>(() => (startNew ? emptyDraft() : null))
  const [key, setKey] = useState<string | null>(null)
  const [testing, setTesting] = useState<Connector | null>(null)
  const [probing, setProbing] = useState<Connector | null>(null)
  const [outbox, setOutbox] = useState<Connector | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const fileFor = useRef<Connector | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const load = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    const ctrl = new AbortController()
    papi<Data>('/connectors', { signal: ctrl.signal }).then(
      (d) => {
        setData(d)
        setError(null)
      },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [attempt])

  // Back from "Sign in with …": say how it went, then take the answer out of the address.
  const oauth = params.get('oauth')
  const [signInError, setSignInError] = useState<Error | null>(() => (oauth && oauth !== 'ok' ? new Error(params.get('message') || 'The sign-in was refused or cancelled.') : null))
  useEffect(() => {
    if (!oauth) return
    if (oauth === 'ok') toast.show('Signed in: MITHRA can now pull from it.')
    setParams({ tab: 'systems' }, { replace: true })
  }, [oauth, setParams, toast])

  const pushUrl = `${API_BASE || window.location.origin}${data?.push_path ?? '/api/v1/connect/in'}`
  const label = (o: string) => data?.objects.find((x) => x.api_name === o)?.label ?? o
  const fieldLabel = (o: string, f: string) => data?.objects.find((x) => x.api_name === o)?.fields.find((x) => x.api_name === f)?.label ?? f
  const person = (id: string | null) => data?.team.find((t) => t.id === id)?.name

  const summary = (r: RunResult) => `${r.test ? 'Test: ' : ''}${r.file ? `${r.file}: ` : ''}${r.received} received · ${r.created} new · ${r.updated} updated${r.failed ? ` · ${r.failed} refused` : ''}`
  async function run(c: Connector, path: string, body: unknown, long = false) {
    setBusy(`${c.id}:${path}`)
    try {
      const r = await papi<RunResult>(`/connectors/${c.id}/${path}`, { body, ...(long ? { signal: longSignal() } : {}) })
      toast.show(summary(r))
      load()
      return r
    } catch (e) {
      setError(e)
      return null
    } finally {
      setBusy(null)
    }
  }
  async function readFiles(c: Connector) {
    setBusy(`${c.id}:files`)
    try {
      const r = await papi<FilesRun>(`/connectors/${c.id}/files`, { body: {}, signal: longSignal() })
      toast.show(r.files ? `${r.files} file${r.files === 1 ? '' : 's'}: ${r.received} received · ${r.created} new · ${r.updated} updated${r.failed ? ` · ${r.failed} refused` : ''}` : 'No new files.')
      load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  async function signIn(c: Connector) {
    try {
      const r = await papi<{ url: string }>(`/connectors/${c.id}/oauth/start`, { body: { return_to: window.location.origin } })
      window.location.assign(r.url)
    } catch (e) {
      setError(e)
    }
  }
  async function upload(file: File) {
    const c = fileFor.current
    if (!c) return
    setBusy(`${c.id}:upload`)
    try {
      const r = await papi<RunResult>(`/connectors/${c.id}/upload?name=${encodeURIComponent(file.name)}`, { body: file, signal: longSignal() })
      toast.show(summary(r))
      load()
    } catch (e) {
      setError(e)
    } finally {
      setBusy(null)
    }
  }
  function startFeature(f: Feature) {
    const kind = f.group === 'team' ? 'hrms' : f.group === 'customers' ? (data?.presets.find((p) => p.object === f.object)?.kind ?? 'other') : 'other'
    setDraft({ ...emptyDraft({ kind, object: f.object, match_field: f.match_field ?? '' }), name: '' })
  }

  if (error && !data) return <PlatformErrorNotice error={error} onRetry={load} />
  if (!data) return <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>
  return (
    <div className="space-y-4">
      {error ? <PlatformErrorNotice error={error} /> : null}
      {signInError ? (
        <div>
          <PlatformErrorNotice error={signInError} title="The sign-in did not finish" />
          <Button variant="ghost" className="mt-1 !py-1 text-xs" onClick={() => setSignInError(null)}>Dismiss</Button>
        </div>
      ) : null}
      <input ref={fileInput} type="file" accept=".csv,.tsv,.txt,.xlsx,.xml,.json" className="hidden" aria-label="File to bring in" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void upload(f) }} />
      {draft ? (
        <ConnectorEditor
          draft={draft}
          setDraft={setDraft}
          data={data}
          reload={load}
          onSaved={(c, k) => {
            setDraft(null)
            if (k) setKey(k)
            toast.show(`${c.name} saved.${c.sftp && !c.sftp.fingerprint ? ' Next: Check the connection to trust the SFTP server.' : c.pull?.auth.kind === 'oauth2' && c.pull.auth.grant === 'authorization_code' && !c.secrets_set.refresh_token ? ` Next: Sign in to ${c.name}.` : ''}`)
            load()
          }}
          onCancel={() => setDraft(null)}
        />
      ) : (
        <>
          <Card className="p-4">
            <h2 className="!font-sans text-base font-semibold">What do you want to bring in?</h2>
            <p className="text-sm text-ink-500">Start from what the records are for. Field work is assigned to the team as it arrives.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {data.features.map((f) => <Button key={f.id} variant="secondary" onClick={() => startFeature(f)} title={f.why}>{FEATURE_BUTTON[f.group](f)}</Button>)}
              {data.presets.filter((p) => !data.features.some((f) => f.object === p.object)).map((p) => (
                <Button key={p.id} variant="secondary" title={p.why} onClick={() => setDraft({ ...emptyDraft({ kind: p.kind, object: p.object, match_field: p.match_field }), name: p.kind === 'loan' ? 'Loan system' : '' })}>{p.kind === 'loan' ? 'Connect a loan system' : `Bring in ${p.label.toLowerCase()}`}</Button>
              ))}
              <Button variant="ghost" onClick={() => setDraft(emptyDraft())}>Another record type</Button>
            </div>
          </Card>
          {data.connectors.length === 0 ? (
            <Card className="p-6">
              <EmptyState icon={DownloadCloud} title="No systems connected yet">
                Borrowers and loans from your loan system, service tickets from your helpdesk, customers from a CRM or SAP, the team from Darwinbox or HROne, or CSV and Excel files on SFTP.
              </EmptyState>
            </Card>
          ) : (
            <ul className="space-y-3">
              {data.connectors.map((c) => {
                const oauthCode = c.pull?.auth.kind === 'oauth2' && c.pull.auth.grant === 'authorization_code'
                const doing = (p: string) => busy === `${c.id}:${p}`
                return (
                  <li key={c.id}>
                    <Card className="p-4">
                      <div className="flex flex-wrap items-start gap-3">
                        <div className="min-w-0 flex-1 basis-full sm:basis-0">
                          <p className="font-semibold">{c.name} <span className={`ml-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${c.active ? 'bg-green-50 text-green-800 ring-green-200' : 'bg-canvas text-ink-500 ring-line'}`}>{c.active ? 'On' : 'Off'}</span></p>
                          <p className="text-sm text-ink-500">{KIND_LABEL[c.kind]} · fills {label(c.object)}, matched on {fieldLabel(c.object, c.match_field)} · {c.mapping.length} fields mapped{c.assign_to ? ` · unnamed work goes to ${person(c.assign_to) ?? 'a removed person'}` : ''}</p>
                          <p className="text-xs text-ink-500">{c.last_received_at ? `Last records ${formatDateTime(c.last_received_at)}` : 'Nothing received yet'} · key {c.key_hint}{c.verify ? ' · their signature checked' : ''}</p>
                          {c.pull && <p className="text-xs text-ink-500">Pulls from {hostOf(c.pull.url)}{c.pull.method === 'POST' ? ' (POST)' : ''}{c.pull.auth.kind === 'oauth2' ? oauthCode ? c.secrets_set.refresh_token ? ' · signed in' : ' · not signed in yet' : ' (OAuth)' : ''} · {c.pull.every_min ? `${EVERY_LABEL[String(c.pull.every_min)]}${!c.active ? ' (paused while off)' : ''}` : 'when pressed'}{c.last_pull_at ? ` · last pull ${formatDateTime(c.last_pull_at)}` : ''}</p>}
                          {c.sftp && <p className="text-xs text-ink-500">Files {c.sftp.pattern} from {c.sftp.host}:{c.sftp.dir} · {c.sftp.fingerprint ? 'server trusted' : <span className="text-status-pending">server not trusted yet</span>} · {c.sftp.every_min ? EVERY_LABEL[String(c.sftp.every_min)] : 'when pressed'}{c.last_sftp_at ? ` · last read ${formatDateTime(c.last_sftp_at)}` : ''}</p>}
                          {c.writeback && <p className="text-xs text-ink-500">Sends {c.writeback.on.map((o) => (o === 'updated' ? 'changes' : 'new records')).join(' and ')} back ({c.writeback.fields.length} fields)</p>}
                        </div>
                        <Button variant="secondary" className="!py-1.5" onClick={() => setTesting(c)}><FlaskConical className="size-4" aria-hidden /> Test</Button>
                        {oauthCode && <Button variant={c.secrets_set.refresh_token ? 'secondary' : 'primary'} className="!py-1.5" onClick={() => void signIn(c)}><LogIn className="size-4" aria-hidden /> {c.secrets_set.refresh_token ? 'Sign in again' : `Sign in to ${c.name}`}</Button>}
                        {c.pull && <Button variant="secondary" className="!py-1.5" disabled={doing('pull')} onClick={() => void run(c, 'pull', {}, true)}>{doing('pull') ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <DownloadCloud className="size-4" aria-hidden />} Pull now</Button>}
                        {c.sftp && (c.sftp.fingerprint
                          ? <Button variant="secondary" className="!py-1.5" disabled={doing('files')} onClick={() => void readFiles(c)}>{doing('files') ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <FolderSync className="size-4" aria-hidden />} Read files now</Button>
                          : <Button className="!py-1.5" onClick={() => setProbing(c)}><ShieldCheck className="size-4" aria-hidden /> Check the connection</Button>)}
                        <Menu
                          label={`More for ${c.name}`}
                          items={[
                            { label: 'Change', onSelect: () => setDraft(draftOf(c)) },
                            { label: doing('upload') ? 'Bringing in the file…' : 'Bring in a file (CSV, Excel, XML)', onSelect: () => { fileFor.current = c; fileInput.current?.click() } },
                            ...(c.sftp?.fingerprint ? [{ label: 'Check the SFTP connection', onSelect: () => setProbing(c) }] : []),
                            ...(c.writeback ? [{ label: 'Changes sent back', onSelect: () => setOutbox(c) }] : []),
                            { label: 'Make a new key', onSelect: () => void papi<{ key: string }>(`/connectors/${c.id}/key`, { body: {} }).then((r) => { setKey(r.key); load() }, setError) },
                            { label: 'Remove', danger: true, onSelect: () => { if (window.confirm(`Remove ${c.name}? It can no longer send records and nothing more is sent back; records already here stay.`)) void papi(`/connectors/${c.id}`, { method: 'DELETE' }).then(load, setError) } },
                          ]}
                        />
                      </div>
                    </Card>
                  </li>
                )
              })}
            </ul>
          )}
        </>
      )}

      {data.log.length > 0 && !draft && (
        <Card className="overflow-hidden p-0">
          <h2 className="!font-sans border-b border-line px-4 py-3 text-base font-semibold">Sync log</h2>
          <ul className="divide-y divide-line text-sm">
            {data.log.map((l) => (
              <li key={l.log_id} className="px-4 py-2">
                <p>
                  <span className="font-medium">{data.connectors.find((c) => c.id === l.connector_id)?.name ?? 'Removed connector'}</span> · {SOURCE_LABEL[l.source] ?? l.source} · {formatDateTime(l.at)}
                </p>
                <p className="text-ink-500">{l.received} received · {l.created} new · {l.updated} updated{l.failed ? <span className="text-status-overdue"> · {l.failed} refused</span> : null}{l.test ? ' · nothing saved' : ''}</p>
                {l.problems.slice(0, 3).map((p) => (
                  <p key={p.row} className={`text-xs ${p.row === -2 ? 'text-ink-500' : 'text-status-overdue'}`}>
                    {p.row === -2 ? `File ${p.key ?? ''}` : p.row === -1 ? 'Could not run' : `Record ${p.row + 1}${p.key ? ` (${p.key})` : ''}`}{p.errors?.length ? `: ${p.errors.join(' ')}` : ''}
                  </p>
                ))}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Dialog
        open={!!key}
        onClose={() => setKey(null)}
        title="Copy the key now"
        description="It is shown only this once. Give it to the team running the other system."
        footer={<Button type="button" onClick={() => setKey(null)}>I have copied it</Button>}
      >
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 break-all rounded-lg bg-canvas px-3 py-2 text-sm">{key}</code>
          <Button type="button" variant="secondary" aria-label="Copy the key" onClick={() => void navigator.clipboard?.writeText(key ?? '').then(() => toast.show('Copied.'), () => toast.show('Copying is blocked here: select the text instead.'))}><Copy className="size-4" aria-hidden /></Button>
        </div>
        <p className="mt-3 text-xs text-ink-500">They send records with <code>POST {pushUrl}</code> and the header <code>Authorization: Bearer &lt;key&gt;</code> (or Basic, with the key as user name): JSON, XML, CSV or an Excel file, up to 5 MB. Add <code>?check=true</code> to test without saving.</p>
      </Dialog>

      {testing && <TestDialog c={testing} onClose={() => setTesting(null)} run={run} />}
      {probing && <ProbeDialog c={probing} onClose={() => setProbing(null)} onTrusted={() => { setProbing(null); toast.show('Server trusted. Files are read from now on.'); load() }} />}
      {outbox && <OutboxDialog c={outbox} onClose={() => setOutbox(null)} />}
      {data.egress.ip && !draft && <p className="text-xs text-ink-500">MITHRA calls other systems from <code>{data.egress.ip}</code>: their firewall can allow just that address.</p>}
    </div>
  )
}

function TestDialog({ c, onClose, run }: { c: Connector; onClose: () => void; run: (c: Connector, path: string, body: unknown, long?: boolean) => Promise<RunResult | null> }) {
  const id = useId()
  const [text, setText] = useState('')
  const [result, setResult] = useState<RunResult | null>(null)
  const [busy, setBusy] = useState(false)
  async function go(pull: boolean) {
    let payload: unknown = text
    try {
      payload = JSON.parse(text)
    } catch {
      // Not JSON: the server reads it as XML or CSV.
    }
    setBusy(true)
    setResult(await run(c, pull ? 'pull' : 'test', pull ? { check: true } : { payload }, pull))
    setBusy(false)
  }
  return (
    <Dialog open onClose={onClose} wide title={`Test ${c.name}`} description="Checks the records against the mapping and the record rules. Nothing is saved." footer={<><Button variant="secondary" onClick={onClose}>Close</Button>{c.pull && <Button variant="secondary" disabled={busy} onClick={() => void go(true)}>Test a pull</Button>}<Button disabled={busy || !text.trim()} onClick={() => void go(false)}>{busy ? 'Testing…' : 'Test sample'}</Button></>}>
      <Labelled label="Sample from the other system (JSON, XML or CSV)" htmlFor={id}>
        <textarea id={id} rows={8} value={text} onChange={(e) => setText(e.target.value)} className={`${inputCls} font-mono text-xs`} />
      </Labelled>
      {result && (
        <div className="mt-3 text-sm" aria-live="polite">
          <p className="font-medium">{result.received} records: {result.created} would be new, {result.updated} would update{result.failed ? `, ${result.failed} would be refused` : ''}{result.pages ? ` (${result.pages} pages)` : ''}.</p>
          <ul className="mt-1 space-y-1">
            {result.results.filter((r) => r.errors?.length).slice(0, 10).map((r) => <li key={r.row} className="text-xs text-status-overdue">Record {r.row + 1}{r.key ? ` (${r.key})` : ''}: {r.errors?.join(' ')}</li>)}
          </ul>
        </div>
      )}
    </Dialog>
  )
}

/** Connect to the SFTP server, show its key and the files there, and let the admin trust it. */
function ProbeDialog({ c, onClose, onTrusted }: { c: Connector; onClose: () => void; onTrusted: () => void }) {
  const [probe, setProbe] = useState<Probe | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<Probe>(`/connectors/${c.id}/files`, { body: { check: true }, signal: AbortSignal.any([ctrl.signal, longSignal()]) }).then(setProbe, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [c.id])
  async function trust() {
    if (!probe) return
    setBusy(true)
    try {
      await papi(`/connectors/${c.id}/fingerprint`, { body: { fingerprint: probe.fingerprint } })
      onTrusted()
    } catch (e) {
      setError(e)
      setBusy(false)
    }
  }
  const saved = !!c.sftp?.fingerprint
  const changed = !!probe && saved && !probe.matches_saved
  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title={`Check ${c.sftp?.host ?? 'the server'}`}
      description="Trust a server only if its key is the one its owners give you. Nothing is read before that."
      footer={<><Button variant="secondary" onClick={onClose}>Close</Button>{probe && !probe.matches_saved && <Button disabled={busy} onClick={() => void trust()}><ShieldCheck className="size-4" aria-hidden /> {changed ? 'Trust the new key' : 'Trust this server'}</Button>}</>}
    >
      {error ? <PlatformErrorNotice error={error} /> : null}
      {!probe && !error && <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Connecting…</p>}
      {probe && (
        <div className="space-y-3 text-sm" aria-live="polite">
          <div>
            <p className="font-medium">Server key</p>
            <code className="mt-1 block break-all rounded bg-canvas px-2 py-1 text-xs">{probe.fingerprint}</code>
            <p className={`mt-1 text-xs ${changed ? 'text-status-overdue' : 'text-ink-500'}`}>{probe.matches_saved ? 'The same key as the one trusted.' : changed ? 'This is not the key trusted before. Ask the server’s owners before trusting it: it may have been replaced.' : 'Not trusted yet.'}</p>
          </div>
          <div>
            <p className="font-medium">{probe.total} matching file{probe.total === 1 ? '' : 's'} in {c.sftp?.dir}</p>
            <ul className="mt-1 space-y-0.5 text-xs text-ink-700">
              {probe.files.map((f) => <li key={f.name}><code>{f.name}</code> · {Math.ceil(f.size / 1024)} KB · {formatDateTime(new Date(f.mtime * (f.mtime < 1e12 ? 1000 : 1)).toISOString())}{f.read_before ? ' · read before' : ''}</li>)}
            </ul>
          </div>
        </div>
      )}
    </Dialog>
  )
}

const OUTBOX_LABEL: Record<Outbox['status'], string> = { queued: 'Waiting to send', sent: 'Sent', failed: 'Refused', cancelled: 'Not sent' }
function OutboxDialog({ c, onClose }: { c: Connector; onClose: () => void }) {
  const [rows, setRows] = useState<Outbox[] | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ items: Outbox[] }>(`/connector-writebacks?connector=${encodeURIComponent(c.id)}`, { signal: ctrl.signal }).then((r) => setRows(r.items), (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [c.id, n])
  return (
    <Dialog open onClose={onClose} wide title={`Changes sent back to ${c.name}`} description="Each change is sent once it is saved here; a busy or unreachable system is tried again (after 1, 5, 30 and 120 minutes)." footer={<Button variant="secondary" onClick={onClose}>Close</Button>}>
      {error ? <PlatformErrorNotice error={error} /> : null}
      {!rows && !error && <p role="status" className="text-sm text-ink-500">Loading…</p>}
      {rows && rows.length === 0 && <p className="text-sm text-ink-500">Nothing sent back yet. Changes to {c.writeback?.fields.length ?? 0} mapped fields are sent.</p>}
      {rows && rows.length > 0 && (
        <ul className="divide-y divide-line text-sm">
          {rows.map((r) => (
            <li key={r.outbox_id} className="flex flex-wrap items-center gap-2 py-2">
              <div className="min-w-0 flex-1">
                <p><span className="font-medium">{r.record_label}</span> · {r.kind === 'create' ? 'added there' : 'updated there'}</p>
                <p className={`text-xs ${r.status === 'failed' ? 'text-status-overdue' : 'text-ink-500'}`}>{OUTBOX_LABEL[r.status]} · {formatDateTime(r.sent_at ?? r.created_at)}{r.attempts > 1 ? ` · ${r.attempts} tries` : ''}{r.status === 'queued' ? ` · next try ${formatDateTime(r.next_at)}` : ''}{r.last_error ? ` · ${r.last_error}` : ''}</p>
              </div>
              {(r.status === 'failed' || r.status === 'cancelled') && <Button variant="secondary" className="!py-1" onClick={() => void papi(`/connector-writebacks/${r.outbox_id}/resend`, { body: {} }).then(() => setN((x) => x + 1), setError)}>Send again</Button>}
            </li>
          ))}
        </ul>
      )}
    </Dialog>
  )
}
