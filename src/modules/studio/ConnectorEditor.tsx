import { CheckCircle2, KeyRound, Lightbulb, Loader2, Plus, Trash2 } from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { papi } from '../../services/platform/api'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { emptyPull, emptySftp, EVERY_LABEL, hasAngle, KIND_LABEL, pullDraft, saveBody, type Connector, type Data, type Draft, type Format, type Kind, type MapRow, type PullDraft, type SecretKey, type Sftp, type Verify, type Writeback } from './connectorModel'
import { Labelled } from './StudioShell'

const FORMAT_LABEL: Record<Format, string> = { auto: 'Work it out (from the content type or file name)', json: 'JSON', xml: 'XML (also SOAP)', csv: 'CSV', xlsx: 'Excel (.xlsx)' }
const SINCE_LABEL: Record<string, string> = { iso: '2026-12-25T10:20:30Z', iso_no_zone: '2026-12-25T10:20:30 (SAP OData)', date: '2026-12-25', epoch_s: 'Seconds since 1970', epoch_ms: 'Milliseconds since 1970' }

/** A titled part of the editor that opens when needed. */
function Section({ title, hint, open, children }: { title: string; hint: string; open?: boolean; children: ReactNode }) {
  return (
    <details className="group mt-4 rounded-lg ring-1 ring-line" open={open}>
      <summary className="cursor-pointer list-none px-4 py-3">
        <span className="text-sm font-semibold">{title}</span>
        <span className="ml-2 text-xs text-ink-500">{hint}</span>
      </summary>
      <div className="border-t border-line px-4 pb-4 pt-3">{children}</div>
    </details>
  )
}
function Toggle({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <label className="flex items-center gap-2 text-sm font-medium">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} /> {children}
    </label>
  )
}

export function ConnectorEditor({ draft: d, setDraft, data, onSaved, onCancel, reload }: { draft: Draft; setDraft: (d: Draft) => void; data: Data; onSaved: (c: Connector, key: string | null) => void; onCancel: () => void; reload: () => void }) {
  const uid = useId()
  const [error, setError] = useState<unknown>(null)
  const [hint, setHint] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const set = (p: Partial<Draft>) => setDraft({ ...d, ...p })
  const p = d.pull
  const setPull = (x: Partial<PullDraft>) => set({ pull: { ...p, ...x } })
  const setSftp = (x: Partial<Sftp>) => set({ sftp: { ...d.sftp, ...x } })
  const setVerify = (x: Partial<Verify>) => set({ verify: { ...d.verify, ...x } })
  const setWb = (x: Partial<Writeback>) => set({ writeback: { ...d.writeback, ...x } })
  const setSecret = (k: SecretKey, v: string) => set({ secrets: { ...d.secrets, [k]: v } })
  const target = data.objects.find((o) => o.api_name === d.object)
  const uniques = target?.fields.filter((f) => f.unique) ?? []
  const feature = data.features.find((f) => f.object === d.object)
  const preset = data.presets.find((x) => x.kind === d.kind)
  const readyList = d.kind === 'crm' ? data.crm_systems : d.kind === 'erp' ? data.erp_systems : []
  const ready = readyList.find((s) => s.id === d.ready)
  const missingRequired = target?.fields.filter((f) => f.required && !d.mapping.some((m) => m.to === f.api_name)) ?? []
  const angle = hasAngle(p.url, p.token_url, p.scope, p.authorize_url, p.username, ...(d.wbOn ? [d.writeback.update.url, d.writeback.create?.url ?? ''] : []))
  const unmapped = !d.mapping.some((m) => m.from.trim() && m.to)
  const secretHint = (k: SecretKey) => (d.secrets_set[k] ? 'One is saved; type to replace it.' : 'Kept on the server; never shown again.')

  function chooseFeature(object: string) {
    const f = data.features.find((x) => x.object === object)
    const fallback = data.objects.find((o) => o.api_name === object)?.fields.find((x) => x.unique)?.api_name ?? ''
    set({ object, match_field: f?.match_field ?? fallback, mapping: [], assign_to: '', ...(f?.group === 'team' ? { kind: 'hrms' as Kind } : {}) })
  }

  /** Fill everything from a ready set-up; the admin then puts in their own parts and secrets. */
  function chooseReady(id: string) {
    const s = readyList.find((x) => x.id === id)
    if (!s) return set({ ready: '' })
    const fields = new Set(target?.fields.map((f) => f.api_name))
    const keep = d.mapping.filter((m) => !s.mapping.some((x) => x.to === m.to))
    set({
      ready: id,
      name: d.name && !['CRM', 'ERP', 'Loan system', 'HR system'].includes(d.name) ? d.name : s.label,
      list_path: s.list_path,
      mapping: [...s.mapping.filter((m) => fields.has(m.to)).map((m) => ({ ...m, why: `Ready setting for ${s.label}` })), ...keep],
      pull: s.pull ? pullDraft(s.pull) : emptyPull,
      sftpOn: id === 'sftp_files' ? true : d.sftpOn,
      sftp: id === 'sftp_files' ? { ...emptySftp, ...d.sftp } : d.sftp,
      ...(s.writeback ? { writeback: { ...s.writeback, fields: s.writeback.fields.filter((f) => fields.has(f.from)) } } : {}),
    })
  }

  async function addIdField() {
    setError(null)
    try {
      await papi('/connectors/features/id-field', { body: { object: d.object } })
      set({ match_field: 'mw__external_id' })
      reload()
    } catch (e) {
      setError(e)
    }
  }

  async function suggest() {
    setHint(null)
    let sample: unknown = d.sample
    try {
      sample = JSON.parse(d.sample)
    } catch {
      // Not JSON: sent as text, read as CSV or XML.
    }
    try {
      const r = await papi<{ mapping: MapRow[]; unmatched: string[] }>('/connectors/suggest', { body: { object: d.object, sample, list_path: d.list_path } })
      const kept = d.mapping.filter((m) => !r.mapping.some((x) => x.to === m.to))
      set({ mapping: [...kept, ...r.mapping] })
      setHint(r.mapping.length ? `${r.mapping.length} fields matched by name.${r.unmatched.length ? ` Not matched: ${r.unmatched.slice(0, 8).join(', ')}${r.unmatched.length > 8 ? '…' : ''}.` : ''}` : 'No field names matched: map them by hand below.')
    } catch (e) {
      setError(e)
    }
  }

  async function save() {
    setBusy(true)
    setError(null)
    try {
      const body = saveBody(d)
      const r = d.id ? await papi<{ connector: Connector; key?: string }>(`/connectors/${d.id}`, { method: 'PUT', body }) : await papi<{ connector: Connector; key?: string }>('/connectors', { body })
      onSaved(r.connector, r.key ?? null)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(false)
    }
  }

  const mono = `${inputCls} font-mono text-xs`
  return (
    <Card className="p-5">
      <h2 className="!font-sans text-base font-semibold">{d.id ? `Change ${d.name}` : 'Connect a system'}</h2>
      {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Labelled label="What it brings in" htmlFor={`${uid}-f`} hint={feature?.why}>
          <select id={`${uid}-f`} value={d.object} className={inputCls} onChange={(e) => chooseFeature(e.target.value)}>
            <option value="">Choose…</option>
            <optgroup label="By feature">
              {data.features.map((f) => <option key={f.id} value={f.object}>{f.group === 'work' ? `${f.label} (field work, assigned to the team)` : f.label}</option>)}
            </optgroup>
            <optgroup label="Any record type">
              {data.objects.filter((o) => !data.features.some((f) => f.object === o.api_name)).map((o) => <option key={o.api_name} value={o.api_name}>{o.label}</option>)}
            </optgroup>
          </select>
        </Labelled>
        <Labelled label="From what kind of system" htmlFor={`${uid}-k`} hint={preset?.why}>
          <select id={`${uid}-k`} value={d.kind} className={inputCls} onChange={(e) => {
            const kind = e.target.value as Kind
            const pr = data.presets.find((x) => x.kind === kind)
            set(pr && !d.id && !d.object ? { kind, object: pr.object, match_field: pr.match_field, mapping: [], ready: '' } : { kind, ready: '' })
          }}>
            {(Object.keys(KIND_LABEL) as Kind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
          </select>
        </Labelled>
        <Labelled label="Name" htmlFor={`${uid}-n`} hint="The product, e.g. TrueCell loans, Darwinbox, SAP, Freshdesk tickets.">
          <input id={`${uid}-n`} value={d.name} onChange={(e) => set({ name: e.target.value })} className={inputCls} />
        </Labelled>
        <Labelled label="Matched on" htmlFor={`${uid}-m`} hint={target && uniques.length === 0 ? `${target.label} has no unique field yet.` : 'A record with the same value is updated, not added again.'}>
          <select id={`${uid}-m`} value={d.match_field} className={inputCls} onChange={(e) => set({ match_field: e.target.value })} disabled={!uniques.length}>
            {uniques.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
          </select>
        </Labelled>
      </div>
      {target && uniques.length === 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-status-pending/10 px-3 py-2 text-sm">
          <span>{target.label} needs a field holding their ID, to tell a new record from one already here.</span>
          <Button variant="secondary" className="!py-1" onClick={() => void addIdField()}><KeyRound className="size-4" aria-hidden /> Add “ID in your system”</Button>
        </div>
      )}

      {readyList.length > 0 && target && (
        <div className="mt-3 rounded-lg bg-brand-50 p-3">
          <Labelled label={d.kind === 'crm' ? 'Which CRM' : 'Ready set-up'} htmlFor={`${uid}-r`} hint={ready ? `${ready.secret_help} Replace anything in <angle brackets> with your own.` : 'Pick one to fill the address, sign-in, paging and mapping, or set it up by hand.'}>
            <select id={`${uid}-r`} value={d.ready} className={inputCls} onChange={(e) => chooseReady(e.target.value)}>
              <option value="">Another one (set it up by hand)</option>
              {readyList.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </Labelled>
        </div>
      )}

      {target && (
        <>
          <h3 className="!font-sans mt-5 text-sm font-semibold">Map their fields</h3>
          <div className="mt-2 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
            <Labelled label="A sample of what they send (JSON, XML or CSV)" htmlFor={`${uid}-s`} hint="Used only to suggest the mapping; it is not saved.">
              <textarea id={`${uid}-s`} rows={5} value={d.sample} onChange={(e) => set({ sample: e.target.value })} className={mono} />
            </Labelled>
            <div className="space-y-2">
              <Labelled label="Where the list is" htmlFor={`${uid}-lp`} hint="e.g. data.loans, d.results, Envelope.Body.ListResponse.Customer; empty for CSV, Excel or a bare list.">
                <input id={`${uid}-lp`} value={d.list_path} onChange={(e) => set({ list_path: e.target.value })} className={inputCls} />
              </Labelled>
              <Button variant="secondary" onClick={() => void suggest()} disabled={!d.sample.trim()}><Lightbulb className="size-4" aria-hidden /> Suggest the mapping</Button>
            </div>
          </div>
          {hint && <p className="mt-2 text-sm text-ink-700" role="status">{hint} Suggestions are rule-based (field names and common terms); check each one.</p>}
          <table className="mt-3 w-full text-sm">
            <thead className="text-left text-xs text-ink-500"><tr><th className="py-1 font-medium">Their field</th><th className="py-1 font-medium">MITHRA field</th><th className="sr-only">Remove</th></tr></thead>
            <tbody>
              {d.mapping.map((m, i) => (
                <tr key={i} className="align-top">
                  <td className="py-1 pr-2">
                    <input aria-label={`Their field ${i + 1}`} value={m.from} onChange={(e) => set({ mapping: d.mapping.map((x, j) => (j === i ? { ...x, from: e.target.value, why: undefined } : x)) })} className={`${mono} !mt-0`} />
                    {m.why && <p className="mt-0.5 text-xs text-ink-500">{m.why}</p>}
                  </td>
                  <td className="py-1 pr-2">
                    <select aria-label={`MITHRA field ${i + 1}`} value={m.to} onChange={(e) => set({ mapping: d.mapping.map((x, j) => (j === i ? { ...x, to: e.target.value, why: undefined } : x)) })} className={`${inputCls} !mt-0`}>
                      <option value="">Choose…</option>
                      {target.fields.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}{f.api_name === d.match_field ? ' (match)' : ''}{f.api_name === feature?.assignee_field ? ' (who does it)' : ''}</option>)}
                    </select>
                  </td>
                  <td className="py-1"><Button variant="ghost" className="!p-2" aria-label={`Remove mapping ${i + 1}`} onClick={() => set({ mapping: d.mapping.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Button variant="ghost" className="mt-1" onClick={() => set({ mapping: [...d.mapping, { from: '', to: '' }] })}><Plus className="size-4" aria-hidden /> Add a field</Button>
          {missingRequired.length > 0 && d.mapping.length > 0 && <p className="mt-1 text-xs text-status-pending">Not mapped but needed for new records: {missingRequired.map((f) => f.label).join(', ')}. New records without them are refused (updates are fine).</p>}

          {feature?.group === 'work' && (
            <div className="mt-4 rounded-lg bg-canvas p-3">
              <p className="text-sm font-semibold">Who does the {feature.noun}</p>
              <p className="text-xs text-ink-500">Map their engineer or officer field to “{feature.assignee_label}”: the person is found by employee code, mobile or e-mail, and the workflow’s assign step is taken.</p>
              <Labelled label={`A ${feature.noun} that names no one goes to`} htmlFor={`${uid}-as`}>
                <select id={`${uid}-as`} value={d.assign_to} className={inputCls} onChange={(e) => set({ assign_to: e.target.value })}>
                  <option value="">No one: it waits on Assign work</option>
                  {data.team.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </Labelled>
            </div>
          )}

          <Section title="They send records to MITHRA" hint="JSON, XML, CSV or Excel to a key; optionally signed by them" open={d.verifyOn}>
            <p className="text-xs text-ink-500">After saving you get a key. Their system posts to it (webhooks, automation, a scheduled export). To also check their own signature on each message:</p>
            <div className="mt-2"><Toggle checked={d.verifyOn} onChange={(v) => set({ verifyOn: v })}>Check their signature (HMAC)</Toggle></div>
            {d.verifyOn && (
              <div className="mt-3 grid gap-3 sm:grid-cols-3">
                <Labelled label="Signature header" htmlFor={`${uid}-vh`}><input id={`${uid}-vh`} value={d.verify.header} onChange={(e) => setVerify({ header: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Algorithm" htmlFor={`${uid}-va`}>
                  <select id={`${uid}-va`} value={d.verify.algorithm} className={inputCls} onChange={(e) => setVerify({ algorithm: e.target.value as Verify['algorithm'] })}><option value="sha256">HMAC-SHA256</option><option value="sha1">HMAC-SHA1</option><option value="sha512">HMAC-SHA512</option></select>
                </Labelled>
                <Labelled label="Written as" htmlFor={`${uid}-ve`}>
                  <select id={`${uid}-ve`} value={d.verify.encoding} className={inputCls} onChange={(e) => setVerify({ encoding: e.target.value as Verify['encoding'] })}><option value="hex">Hex</option><option value="base64">Base64</option></select>
                </Labelled>
                <Labelled label="Text before it (if any)" htmlFor={`${uid}-vp`} hint="e.g. sha256="><input id={`${uid}-vp`} value={d.verify.prefix} onChange={(e) => setVerify({ prefix: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Time header (if any)" htmlFor={`${uid}-vt`} hint="Then “time.body” is signed; older than 5 minutes is refused."><input id={`${uid}-vt`} value={d.verify.timestamp_header} onChange={(e) => setVerify({ timestamp_header: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Signing secret" htmlFor={`${uid}-vs`} hint={secretHint('signing_secret')}><input id={`${uid}-vs`} type="password" autoComplete="off" value={d.secrets.signing_secret} onChange={(e) => setSecret('signing_secret', e.target.value)} className={inputCls} /></Labelled>
              </div>
            )}
          </Section>

          <Section title="Pull from their API" hint="REST or SOAP; key, password or OAuth; pages; only what changed" open={!!p.url}>
            {angle && <p className="mb-2 text-sm text-status-overdue" role="alert">Replace the parts in &lt;angle brackets&gt; with your own (your domain, org or user) before saving.</p>}
            <div className="grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
              <Labelled label="Method" htmlFor={`${uid}-me`}>
                <select id={`${uid}-me`} value={p.method} className={inputCls} onChange={(e) => setPull({ method: e.target.value as PullDraft['method'] })}><option value="GET">GET</option><option value="POST">POST</option></select>
              </Labelled>
              <Labelled label="Address" htmlFor={`${uid}-u`} hint="May use {since} (last pull), {page}, {cursor} or {offset}; may start with {instance_url} or {api_domain} with OAuth.">
                <input id={`${uid}-u`} value={p.url} placeholder="https://…" onChange={(e) => setPull({ url: e.target.value })} className={mono} />
              </Labelled>
            </div>
            {p.method === 'POST' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <Labelled label="What to send" htmlFor={`${uid}-b`} hint="A JSON query, a SOAP envelope or a form; {since}, {page}, {cursor}, {offset} are filled in.">
                  <textarea id={`${uid}-b`} rows={5} value={p.body} onChange={(e) => setPull({ body: e.target.value })} className={mono} />
                </Labelled>
                <div className="space-y-2">
                  <Labelled label="Sent as" htmlFor={`${uid}-ct`}>
                    <select id={`${uid}-ct`} value={p.content_type} className={inputCls} onChange={(e) => setPull({ content_type: e.target.value })}>
                      {['application/json', 'text/xml', 'application/soap+xml', 'application/xml', 'application/x-www-form-urlencoded'].map((t) => <option key={t} value={t}>{t}</option>)}
                    </select>
                  </Labelled>
                  <Labelled label="SOAPAction (SOAP 1.1)" htmlFor={`${uid}-sa`}><input id={`${uid}-sa`} value={p.soap_action} onChange={(e) => setPull({ soap_action: e.target.value })} className={mono} /></Labelled>
                </div>
              </div>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-3">
              <Labelled label="Their answer is" htmlFor={`${uid}-fm`}>
                <select id={`${uid}-fm`} value={p.format} className={inputCls} onChange={(e) => setPull({ format: e.target.value as Format })}>
                  {(Object.keys(FORMAT_LABEL) as Format[]).map((k) => <option key={k} value={k}>{FORMAT_LABEL[k]}</option>)}
                </select>
              </Labelled>
              <Labelled label="Pull on its own" htmlFor={`${uid}-ev`} hint={p.every !== 'none' && !d.active ? 'Paused while this connector is off.' : undefined}>
                <select id={`${uid}-ev`} value={p.every} className={inputCls} onChange={(e) => setPull({ every: e.target.value })}>
                  {Object.entries(EVERY_LABEL).map(([k, v]) => <option key={k} value={k}>{k === 'none' ? 'Only when I press Pull now' : v}</option>)}
                </select>
              </Labelled>
              <Labelled label="{since} written as" htmlFor={`${uid}-si`} hint="The start of the last pull that worked, less 5 minutes.">
                <select id={`${uid}-si`} value={p.since_format} className={inputCls} onChange={(e) => setPull({ since_format: e.target.value })}>
                  {Object.entries(SINCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </Labelled>
              <Labelled label="Sign-in" htmlFor={`${uid}-au`}>
                <select id={`${uid}-au`} value={p.auth} className={inputCls} onChange={(e) => setPull({ auth: e.target.value as PullDraft['auth'] })}>
                  <option value="none">None</option>
                  <option value="header">A key or token in a header</option>
                  <option value="query">A key in the address</option>
                  <option value="basic">User name and password</option>
                  <option value="oauth2">OAuth 2</option>
                </select>
              </Labelled>
              <Labelled label="Pages" htmlFor={`${uid}-pg`} hint={p.paging === 'none' ? 'Only the first answer is read.' : undefined}>
                <select id={`${uid}-pg`} value={p.paging} className={inputCls} onChange={(e) => setPull({ paging: e.target.value as PullDraft['paging'] })}>
                  <option value="none">One page</option>
                  <option value="next_link">The answer gives the next page’s address</option>
                  <option value="cursor">The answer gives a cursor to send back</option>
                  <option value="page">Numbered pages</option>
                  <option value="offset">Skip what was read ($skip, offset)</option>
                </select>
              </Labelled>
              {p.paging !== 'none' && (
                <Labelled label="Most pages a pull" htmlFor={`${uid}-mp`}><input id={`${uid}-mp`} type="number" min={1} max={100} value={p.max_pages} onChange={(e) => setPull({ max_pages: Math.min(100, Math.max(1, Number(e.target.value) || 1)) })} className={inputCls} /></Labelled>
              )}
            </div>

            {p.paging !== 'none' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(p.paging === 'next_link' || p.paging === 'cursor') && (
                  <Labelled label={p.paging === 'next_link' ? "Where the next page's address is" : 'Where the cursor is'} htmlFor={`${uid}-pp`} hint={p.paging === 'next_link' ? 'e.g. @odata.nextLink, nextRecordsUrl, d.__next' : 'e.g. paging.next.after'}>
                    <input id={`${uid}-pp`} value={p.paging_path} onChange={(e) => setPull({ paging_path: e.target.value })} className={mono} />
                  </Labelled>
                )}
                {p.paging !== 'next_link' && (
                  <Labelled label={p.paging === 'page' ? 'Page number parameter' : p.paging === 'offset' ? 'Skip parameter' : 'Sent back as'} htmlFor={`${uid}-pq`} hint="Or put {page}, {cursor} or {offset} in the address or body.">
                    <input id={`${uid}-pq`} value={p.paging_param} onChange={(e) => setPull({ paging_param: e.target.value })} className={mono} />
                  </Labelled>
                )}
                {p.paging === 'offset' && (
                  <Labelled label="Records a page" htmlFor={`${uid}-ps`}><input id={`${uid}-ps`} type="number" min={1} max={5000} value={p.paging_size} onChange={(e) => setPull({ paging_size: Math.max(1, Number(e.target.value) || 1) })} className={inputCls} /></Labelled>
                )}
              </div>
            )}

            {(p.auth === 'header' || p.auth === 'query') && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {p.auth === 'header'
                  ? <Labelled label="Header" htmlFor={`${uid}-h`}><input id={`${uid}-h`} value={p.header_name} onChange={(e) => setPull({ header_name: e.target.value })} className={inputCls} /></Labelled>
                  : <Labelled label="Parameter" htmlFor={`${uid}-qp`}><input id={`${uid}-qp`} value={p.query_param} onChange={(e) => setPull({ query_param: e.target.value })} className={inputCls} /></Labelled>}
                <Labelled label={p.auth === 'header' ? 'Header value (key or token)' : 'Key'} htmlFor={`${uid}-sv`} hint={secretHint('header_value')}>
                  <input id={`${uid}-sv`} type="password" autoComplete="off" value={d.secrets.header_value} onChange={(e) => setSecret('header_value', e.target.value)} className={inputCls} />
                </Labelled>
              </div>
            )}
            {p.auth === 'basic' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Labelled label="User name" htmlFor={`${uid}-bu`}><input id={`${uid}-bu`} value={p.username} autoComplete="off" onChange={(e) => setPull({ username: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Password" htmlFor={`${uid}-bp`} hint={secretHint('password')}><input id={`${uid}-bp`} type="password" autoComplete="off" value={d.secrets.password} onChange={(e) => setSecret('password', e.target.value)} className={inputCls} /></Labelled>
              </div>
            )}
            {p.auth === 'oauth2' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <Labelled label="How it signs in" htmlFor={`${uid}-gr`}>
                  <select id={`${uid}-gr`} value={p.grant} className={inputCls} onChange={(e) => setPull({ grant: e.target.value as PullDraft['grant'] })}>
                    <option value="authorization_code">An admin signs in once (Sign in with …)</option>
                    <option value="client_credentials">Client ID and secret only</option>
                    <option value="refresh_token">With a refresh token I paste</option>
                  </select>
                </Labelled>
                <Labelled label="Token address" htmlFor={`${uid}-tu`}><input id={`${uid}-tu`} value={p.token_url} placeholder="https://…/oauth2/token" onChange={(e) => setPull({ token_url: e.target.value })} className={mono} /></Labelled>
                {p.grant === 'authorization_code' && (
                  <>
                    <Labelled label="Sign-in address" htmlFor={`${uid}-az`} hint="Where the admin approves MITHRA, e.g. …/oauth/v2/auth?access_type=offline"><input id={`${uid}-az`} value={p.authorize_url} onChange={(e) => setPull({ authorize_url: e.target.value })} className={mono} /></Labelled>
                    <div className="text-xs text-ink-700">
                      <p className="font-medium">Redirect URI to register with them</p>
                      <code className="mt-1 block break-all rounded bg-canvas px-2 py-1">{data.oauth_redirect}</code>
                      <p className="mt-1 text-ink-500">After saving, press Sign in on the connector.</p>
                    </div>
                  </>
                )}
                <Labelled label="Client ID" htmlFor={`${uid}-ci`}><input id={`${uid}-ci`} value={p.client_id} autoComplete="off" onChange={(e) => setPull({ client_id: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Client secret" htmlFor={`${uid}-cs`} hint={secretHint('client_secret')}><input id={`${uid}-cs`} type="password" autoComplete="off" value={d.secrets.client_secret} onChange={(e) => setSecret('client_secret', e.target.value)} className={inputCls} /></Labelled>
                {p.grant === 'refresh_token' && (
                  <Labelled label="Refresh token" htmlFor={`${uid}-rt`} hint={secretHint('refresh_token')}><input id={`${uid}-rt`} type="password" autoComplete="off" value={d.secrets.refresh_token} onChange={(e) => setSecret('refresh_token', e.target.value)} className={inputCls} /></Labelled>
                )}
                {p.grant === 'authorization_code' && d.secrets_set.refresh_token && <p className="self-end text-sm text-status-completed">Signed in: the refresh token is saved.</p>}
                <Labelled label="Scope (if needed)" htmlFor={`${uid}-sc`}><input id={`${uid}-sc`} value={p.scope} onChange={(e) => setPull({ scope: e.target.value })} className={mono} /></Labelled>
                <Labelled label="Token written as" htmlFor={`${uid}-tp`} hint="Before the token: Bearer for most, Zoho-oauthtoken for Zoho."><input id={`${uid}-tp`} value={p.token_prefix} onChange={(e) => setPull({ token_prefix: e.target.value })} className={inputCls} /></Labelled>
                <Labelled label="Client ID and secret go" htmlFor={`${uid}-ca`}>
                  <select id={`${uid}-ca`} value={p.client_auth} className={inputCls} onChange={(e) => setPull({ client_auth: e.target.value as PullDraft['client_auth'] })}><option value="body">In the form (most)</option><option value="basic">As Basic sign-in (some SAP set-ups)</option></select>
                </Labelled>
              </div>
            )}
          </Section>

          <Section title="Files on their SFTP server" hint="CSV, Excel or XML files in a folder, read on a schedule" open={d.sftpOn}>
            <Toggle checked={d.sftpOn} onChange={(v) => set({ sftpOn: v })}>Read files from SFTP</Toggle>
            {d.sftpOn && (
              <>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <Labelled label="Server" htmlFor={`${uid}-fh`} hint="e.g. sftp.yourlender.in"><input id={`${uid}-fh`} value={d.sftp.host} onChange={(e) => setSftp({ host: e.target.value.trim(), fingerprint: null })} className={inputCls} /></Labelled>
                  <Labelled label="Port" htmlFor={`${uid}-fp`}><input id={`${uid}-fp`} type="number" min={1} max={65535} value={d.sftp.port} onChange={(e) => setSftp({ port: Number(e.target.value) || 22, fingerprint: null })} className={inputCls} /></Labelled>
                  <Labelled label="User name" htmlFor={`${uid}-fu`}><input id={`${uid}-fu`} value={d.sftp.username} autoComplete="off" onChange={(e) => setSftp({ username: e.target.value })} className={inputCls} /></Labelled>
                  <Labelled label="Signs in with" htmlFor={`${uid}-fa`}>
                    <select id={`${uid}-fa`} value={d.sftp.auth} className={inputCls} onChange={(e) => setSftp({ auth: e.target.value as Sftp['auth'] })}><option value="password">A password</option><option value="key">A private key</option></select>
                  </Labelled>
                  {d.sftp.auth === 'password'
                    ? <Labelled label="SFTP password" htmlFor={`${uid}-fw`} hint={secretHint('password')}><input id={`${uid}-fw`} type="password" autoComplete="off" value={d.secrets.password} onChange={(e) => setSecret('password', e.target.value)} className={inputCls} /></Labelled>
                    : <Labelled label="Passphrase (if the key has one)" htmlFor={`${uid}-fk2`} hint={secretHint('passphrase')}><input id={`${uid}-fk2`} type="password" autoComplete="off" value={d.secrets.passphrase} onChange={(e) => setSecret('passphrase', e.target.value)} className={inputCls} /></Labelled>}
                  <Labelled label="Read" htmlFor={`${uid}-fe`}>
                    <select id={`${uid}-fe`} value={d.sftp.every_min == null ? 'none' : String(d.sftp.every_min)} className={inputCls} onChange={(e) => setSftp({ every_min: e.target.value === 'none' ? null : (Number(e.target.value) as Sftp['every_min']) })}>
                      {Object.entries(EVERY_LABEL).map(([k, v]) => <option key={k} value={k}>{k === 'none' ? 'Only when I press Read files' : v}</option>)}
                    </select>
                  </Labelled>
                </div>
                {d.sftp.auth === 'key' && (
                  <Labelled label="Private key (OpenSSH)" htmlFor={`${uid}-fk`} hint={secretHint('private_key')}><textarea id={`${uid}-fk`} rows={3} autoComplete="off" value={d.secrets.private_key} onChange={(e) => setSecret('private_key', e.target.value)} className={mono} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" /></Labelled>
                )}
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <Labelled label="Folder" htmlFor={`${uid}-fd`}><input id={`${uid}-fd`} value={d.sftp.dir} onChange={(e) => setSftp({ dir: e.target.value })} className={mono} /></Labelled>
                  <Labelled label="Files named" htmlFor={`${uid}-fn`} hint="e.g. *.csv, loans_*.xlsx"><input id={`${uid}-fn`} value={d.sftp.pattern} onChange={(e) => setSftp({ pattern: e.target.value })} className={mono} /></Labelled>
                  <Labelled label="Files are" htmlFor={`${uid}-ff`}>
                    <select id={`${uid}-ff`} value={d.sftp.format} className={inputCls} onChange={(e) => setSftp({ format: e.target.value as Format })}>{(Object.keys(FORMAT_LABEL) as Format[]).map((k) => <option key={k} value={k}>{FORMAT_LABEL[k]}</option>)}</select>
                  </Labelled>
                  <Labelled label="After reading a file" htmlFor={`${uid}-fx`} hint="A file is read once either way.">
                    <select id={`${uid}-fx`} value={d.sftp.after} className={inputCls} onChange={(e) => setSftp({ after: e.target.value as Sftp['after'] })}><option value="keep">Leave it</option><option value="move">Move it to another folder</option><option value="delete">Delete it</option></select>
                  </Labelled>
                  {d.sftp.after === 'move' && <Labelled label="Move to" htmlFor={`${uid}-fm2`}><input id={`${uid}-fm2`} value={d.sftp.move_to} onChange={(e) => setSftp({ move_to: e.target.value })} className={mono} /></Labelled>}
                </div>
                <p className="mt-2 text-xs text-ink-500">{d.sftp.fingerprint ? `Trusted server key: ${d.sftp.fingerprint}` : 'After saving, press Check the connection on the connector and trust the server’s key; nothing is read before that.'}</p>
              </>
            )}
          </Section>

          <Section title="Send changes back to them" hint="Write-back in their format, signed in like the pull" open={d.wbOn}>
            <Toggle checked={d.wbOn} onChange={(v) => set({ wbOn: v })}>Send changes made in MITHRA back</Toggle>
            {d.wbOn && (
              <>
                {!p.url && <p className="mt-2 text-sm text-status-pending">Set the address and sign-in under “Pull from their API” first: write-back signs in the same way.</p>}
                <div className="mt-3 flex flex-wrap gap-4 text-sm">
                  {(['updated', 'created'] as const).map((k) => (
                    <label key={k} className="flex items-center gap-2"><input type="checkbox" checked={d.writeback.on.includes(k)} onChange={(e) => setWb({ on: e.target.checked ? [...d.writeback.on, k] : d.writeback.on.filter((x) => x !== k) })} /> {k === 'updated' ? 'Changes to records they sent' : 'Records made in MITHRA (added there)'}</label>
                  ))}
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)]">
                  <Labelled label="Update with" htmlFor={`${uid}-wm`}>
                    <select id={`${uid}-wm`} value={d.writeback.update.method} className={inputCls} onChange={(e) => setWb({ update: { ...d.writeback.update, method: e.target.value as Writeback['update']['method'] } })}><option>PATCH</option><option>PUT</option><option>POST</option></select>
                  </Labelled>
                  <Labelled label="Update address" htmlFor={`${uid}-wu`} hint={`{id} is the record’s ${target.fields.find((f) => f.api_name === d.match_field)?.label ?? 'ID'} (their ID).`}>
                    <input id={`${uid}-wu`} value={d.writeback.update.url} onChange={(e) => setWb({ update: { ...d.writeback.update, url: e.target.value } })} className={mono} placeholder="https://…/accounts/{id}" />
                  </Labelled>
                </div>
                {d.writeback.on.includes('created') && (
                  <div className="mt-3 grid gap-3 sm:grid-cols-[8rem_minmax(0,1fr)_minmax(0,12rem)]">
                    <Labelled label="Create with" htmlFor={`${uid}-wcm`}>
                      <select id={`${uid}-wcm`} value={d.writeback.create?.method ?? 'POST'} className={inputCls} onChange={(e) => setWb({ create: { url: '', id_path: 'id', ...d.writeback.create, method: e.target.value as 'POST' | 'PUT' } })}><option>POST</option><option>PUT</option></select>
                    </Labelled>
                    <Labelled label="Create address" htmlFor={`${uid}-wcu`}><input id={`${uid}-wcu`} value={d.writeback.create?.url ?? ''} onChange={(e) => setWb({ create: { method: 'POST', id_path: 'id', ...d.writeback.create, url: e.target.value } })} className={mono} /></Labelled>
                    <Labelled label="Their new ID is at" htmlFor={`${uid}-wci`} hint="Kept as the match field."><input id={`${uid}-wci`} value={d.writeback.create?.id_path ?? 'id'} onChange={(e) => setWb({ create: { method: 'POST', url: '', ...d.writeback.create, id_path: e.target.value } })} className={mono} /></Labelled>
                  </div>
                )}
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  <Labelled label="Sent as" htmlFor={`${uid}-wf`}>
                    <select id={`${uid}-wf`} value={d.writeback.format} className={inputCls} onChange={(e) => setWb({ format: e.target.value as Writeback['format'] })}><option value="json">JSON</option><option value="xml">XML</option></select>
                  </Labelled>
                  {d.writeback.format === 'xml' && <Labelled label="XML root element" htmlFor={`${uid}-wr`}><input id={`${uid}-wr`} value={d.writeback.xml_root} onChange={(e) => setWb({ xml_root: e.target.value })} className={mono} /></Labelled>}
                </div>
                <table className="mt-3 w-full text-sm">
                  <thead className="text-left text-xs text-ink-500"><tr><th className="py-1 font-medium">MITHRA field</th><th className="py-1 font-medium">Their field (e.g. properties.phone, data[0].Phone)</th><th className="sr-only">Remove</th></tr></thead>
                  <tbody>
                    {d.writeback.fields.map((f, i) => (
                      <tr key={i}>
                        <td className="py-1 pr-2">
                          <select aria-label={`Send field ${i + 1}`} value={f.from} className={`${inputCls} !mt-0`} onChange={(e) => setWb({ fields: d.writeback.fields.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)) })}>
                            <option value="">Choose…</option>
                            {target.fields.map((x) => <option key={x.api_name} value={x.api_name}>{x.label}{x.api_name === feature?.state_field ? ' (status)' : ''}</option>)}
                          </select>
                        </td>
                        <td className="py-1 pr-2"><input aria-label={`Their field for ${i + 1}`} value={f.to} onChange={(e) => setWb({ fields: d.writeback.fields.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)) })} className={`${mono} !mt-0`} /></td>
                        <td className="py-1"><Button variant="ghost" className="!p-2" aria-label={`Remove send field ${i + 1}`} onClick={() => setWb({ fields: d.writeback.fields.filter((_, j) => j !== i) })}><Trash2 className="size-4" aria-hidden /></Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Button variant="ghost" className="mt-1" onClick={() => setWb({ fields: [...d.writeback.fields, { from: feature?.state_field && !d.writeback.fields.some((x) => x.from === feature.state_field) ? feature.state_field : '', to: '' }] })}><Plus className="size-4" aria-hidden /> Add a field to send</Button>
                {feature?.group === 'work' && <p className="mt-1 text-xs text-ink-500">For field work, send the status (and the outcome fields) so their ticket or task list shows the progress.</p>}
              </>
            )}
          </Section>
        </>
      )}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <Button onClick={() => void save()} disabled={busy || !d.name.trim() || !d.object || !d.match_field || angle || unmapped}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CheckCircle2 className="size-4" aria-hidden />} {d.id ? 'Save' : 'Save and make a key'}</Button>
        <Button variant="secondary" onClick={onCancel}>Cancel</Button>
        {target && unmapped && <span className="text-xs text-status-pending">Map at least one of their fields first.</span>}
        {data.egress.ip && <span className="text-xs text-ink-500">Their firewall can allow MITHRA’s address: <code>{data.egress.ip}</code></span>}
        {d.id && <label className="ml-auto flex items-center gap-2 text-sm"><input type="checkbox" checked={d.active} onChange={(e) => set({ active: e.target.checked })} /> On</label>}
      </div>
    </Card>
  )
}
