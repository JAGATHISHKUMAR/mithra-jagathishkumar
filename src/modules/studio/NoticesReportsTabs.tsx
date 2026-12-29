import { Bell, Eye, Plus } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router'
import {
  CHANNELS,
  type Channel,
  NOTIFY_HOURLY_LIMIT,
  NOTIFY_URGENCY,
  dltPattern,
  REPORT_AGGS,
  REPORT_BUCKETS,
  REPORT_CHARTS,
  REPORT_EVERY,
  toApiName,
  WORKFLOW_ROLES,
  type FieldDef,
  type NotificationDef,
  type ObjectDef,
  type ReportDef,
  type Snapshot,
} from '../../../shared/metadata.ts'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog, DialogSection } from '../../components/ui/Dialog'
import { papi } from '../../services/platform/api'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { ReportView, type ReportResult } from '../reports/ReportView'
import { inputCls } from '../sourcing/formStyles'
import { useDraft, working } from './draft'
import { Labelled, Toggle } from './StudioShell'
import { Row } from './ViewsRulesTabs'
import { welValid } from './welCheck'
import { WelInput } from './WelInput'
import { describeWel } from './conditions'
import { fieldToken, toApiNames, toLabels, unknownPlaceholders } from './placeholders'
import { useRoleLabels } from './automationText'

const TEAM = 'mw__officer'

// ---------- Notifications (Bible Ch.19) ----------

export function NotificationsTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const ROLE = useRoleLabels()
  const list = working<NotificationDef>(snap, draft.items, 'notification', object.api_name)
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const [editing, setEditing] = useState<NotificationDef | 'new' | null>(null)
  const who = (n: NotificationDef) => [...(n.recipients.roles ?? []).map((r) => ROLE[r]), n.recipients.assignee ? 'the assigned person' : '', n.recipients.creator ? 'whoever created it' : '', n.recipients.contact ? 'the customer (if they agreed)' : ''].filter(Boolean).join(', ')
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="max-w-2xl text-sm text-ink-500">
          Messages about a {object.label.toLowerCase()}, sent to people’s MITHRA inbox by an automation’s “Send a notification” step.{' '}
          <Link to={`/studio/objects/${object.api_name}?tab=automations`} className="font-medium text-brand-700 hover:underline">Automations</Link>
        </p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New notification</Button>
      </div>
      {list.length === 0 ? <p className="p-4 text-sm text-ink-500">No notifications.</p> : (
        <ul className="divide-y divide-line">
          {list.map((w) => (
            <Row key={w.key} w={w} detail={<>{w.def.urgency === 'urgent' ? 'Urgent' : 'Normal'} · “{w.def.title}” → {who(w.def) || 'nobody'}</>} onEdit={() => setEditing(w.def)} onDelete={() => void draft.stageDeletion('notification', w.key)} />
          ))}
        </ul>
      )}
      {editing && <NotificationDialog object={object} fields={fields} notice={editing === 'new' ? null : editing} taken={list.map((x) => x.def.api_name)} onClose={() => setEditing(null)} />}
    </Card>
  )
}

/** Text with {field} placeholders, as people will read it, with each field shown by its label. */
function previewText(text: string, fields: FieldDef[]) {
  return text.replace(/\{([a-z0-9_]+)\}/g, (m, k: string) => (k === 'id' ? '[record ID]' : fields.find((f) => f.api_name === k) ? `[${fields.find((f) => f.api_name === k)!.label}]` : m))
}

function NotificationDialog({ object, fields, notice, taken, onClose }: { object: ObjectDef; fields: FieldDef[]; notice: NotificationDef | null; taken: string[]; onClose: () => void }) {
  const uid = useId()
  const draft = useDraft()
  const ROLE = useRoleLabels()
  const [label, setLabel] = useState(notice?.label ?? '')
  const [title, setTitle] = useState(toLabels(notice?.title ?? '', fields))
  const [body, setBody] = useState(toLabels(notice?.body ?? '', fields))
  const [urgency, setUrgency] = useState<NotificationDef['urgency']>(notice?.urgency ?? 'normal')
  const [roles, setRoles] = useState<NotificationDef['recipients']['roles']>(notice?.recipients.roles ?? [])
  const [assignee, setAssignee] = useState(!!notice?.recipients.assignee)
  const [creator, setCreator] = useState(!!notice?.recipients.creator)
  const [channels, setChannels] = useState<Channel[]>(notice?.channels ?? [])
  const [contact, setContact] = useState(notice?.recipients.contact?.field ?? '')
  const [consent, setConsent] = useState(notice?.recipients.contact?.consent_field ?? '')
  const ready = useChannelStatus()
  const [smsTpl, setSmsTpl] = useState(notice?.sms_template ? { id: notice.sms_template.dlt_template_id, text: toLabels(notice.sms_template.text, fields) } : null)
  const [waTpl, setWaTpl] = useState(notice?.whatsapp_template ? { sid: notice.whatsapp_template.content_sid, vars: notice.whatsapp_template.variables.map((v) => toLabels(v, fields)) } : null)
  const [tried, setTried] = useState(false)
  const api = notice?.api_name ?? toApiName(label)
  const assignable = !!object.work || fields.some((f) => f.datatype === 'lookup' && f.lookup_object === TEAM)
  const unknown = unknownPlaceholders(`${title} ${body}`, fields)

  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the notification.'
  else if (!notice && taken.includes(api)) errors.label = 'Another notification has this name.'
  if (!title.trim()) errors.title = 'Write the title people see first.'
  if (!body.trim()) errors.body = 'Write the message.'
  if (unknown.length) errors.body = `${unknown.map((k) => `{${k}}`).join(', ')} ${unknown.length === 1 ? 'is' : 'are'} not fields of ${object.label}.`
  if (!roles?.length && !assignee && !creator && !contact) errors.recipients = 'Choose who gets it.'
  const addressFields = fields.filter((f) => f.datatype === 'phone' || f.datatype === 'email')
  const consentFields = fields.filter((f) => f.datatype === 'checkbox')
  const contactField = fields.find((f) => f.api_name === contact)
  const fits: Channel[] = contactField?.datatype === 'email' ? ['email'] : ['sms', 'whatsapp']
  if (contact && !consent) errors.consent = 'Choose the tick box that records the customer agreed to messages.'
  const notStop = (k: string) => !(contact && k === 'stop_link')
  if (smsTpl && channels.includes('sms')) {
    if (!/^\d{19}$/.test(smsTpl.id.trim())) errors.sms = 'The DLT Template ID is 19 digits, as the DLT portal shows it.'
    else if (!smsTpl.text.trim()) errors.sms = 'Write the text exactly as registered.'
    else if (unknownPlaceholders(smsTpl.text, fields).filter(notStop).length) errors.sms = `${unknownPlaceholders(smsTpl.text, fields).filter(notStop).map((k) => `{${k}}`).join(', ')} not a field of ${object.label}.`
    else if (contact && !smsTpl.text.includes('{stop_link}')) errors.sms = 'Customers must be able to stop messages: put {stop_link} in the text.'
  }
  if (waTpl && channels.includes('whatsapp')) {
    if (!/^HX[0-9a-f]{32}$/.test(waTpl.sid.trim())) errors.wa = 'The Content SID starts with HX, followed by 32 letters (a–f) and digits, as Twilio shows it.'
    else if (waTpl.vars.some((v) => !v.trim())) errors.wa = 'Fill in every value, or remove the empty one.'
    else if (waTpl.vars.some((v) => unknownPlaceholders(v, fields).filter(notStop).length)) errors.wa = `A value uses something that is not a field of ${object.label}.`
  }
  if (contact && !channels.some((c) => fits.includes(c))) errors.channels = `Customers have no MITHRA inbox: tick ${contactField?.datatype === 'email' ? 'E-mail' : 'SMS or WhatsApp'} below.`

  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    const def: NotificationDef = {
      type: 'notification', object: object.api_name, api_name: api, label: label.trim(), title: toApiNames(title.trim(), fields), body: toApiNames(body.trim(), fields), urgency,
      recipients: { ...(roles?.length ? { roles } : {}), ...(assignee ? { assignee: true } : {}), ...(creator ? { creator: true } : {}), ...(contact ? { contact: { field: contact, consent_field: consent } } : {}) },
      ...(channels.length ? { channels } : {}),
      ...(smsTpl && channels.includes('sms') ? { sms_template: { dlt_template_id: smsTpl.id.trim(), text: toApiNames(smsTpl.text.trim(), fields) } } : {}),
      ...(waTpl && channels.includes('whatsapp') ? { whatsapp_template: { content_sid: waTpl.sid.trim(), variables: waTpl.vars.map((v) => toApiNames(v.trim(), fields)) } } : {}),
    }
    if (await draft.stage(def)) onClose()
  }
  const e = (k: string) => (tried ? errors[k] : undefined)
  const insertable = fields.filter((f) => !['photo', 'signature', 'geo_point'].includes(f.datatype))

  return (
    <Dialog open wide onClose={onClose} title={notice ? `Edit ${notice.label}` : 'New notification'} description={`About a ${object.label.toLowerCase()}. Goes live when you publish.`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save notification</Button></>}>
      <div className="space-y-5">
        <DialogSection title="Message">
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}>
            <input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Critical fail alert" />
          </Labelled>
          <Labelled label="Urgency" htmlFor={`${uid}-u`} hint={urgency === 'normal' ? `Each person gets at most ${NOTIFY_HOURLY_LIMIT} normal messages an hour; the rest are dropped.` : 'Always delivered, and kept at the top of the inbox until read.'}>
            <select id={`${uid}-u`} value={urgency} onChange={(ev) => setUrgency(ev.target.value as NotificationDef['urgency'])} className={inputCls}>
              {Object.entries(NOTIFY_URGENCY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Labelled>
        </div>
        <Labelled label="Title" htmlFor={`${uid}-t`} error={e('title')}>
          <input id={`${uid}-t`} value={title} maxLength={120} onChange={(ev) => setTitle(ev.target.value)} className={inputCls} placeholder={`${fieldToken(fields.find((f) => f.api_name === object.name_field) ?? fields[0])} needs attention`} />
        </Labelled>
        <Labelled label="Message" htmlFor={`${uid}-b`} error={e('body')} hint="Fields in braces are filled in from the record. Use “Insert a field” below.">
          <textarea id={`${uid}-b`} rows={3} value={body} maxLength={1000} onChange={(ev) => setBody(ev.target.value)} className={inputCls} />
        </Labelled>
        <select aria-label="Insert a field into the message" value="" onChange={(ev) => ev.target.value && setBody((b) => `${b}${b && !b.endsWith(' ') ? ' ' : ''}${ev.target.value}`)} className="rounded-lg border border-dashed border-line bg-surface px-2.5 py-1.5 text-sm">
          <option value="">+ Insert a field…</option>
          {insertable.map((f) => <option key={f.api_name} value={fieldToken(f)}>{f.label}</option>)}
        </select>
        {(title.trim() || body.trim()) && (
          <div className="rounded-xl bg-canvas p-3" aria-label="Preview">
            <p className="flex items-center gap-1.5 text-xs font-medium text-ink-500"><Eye className="size-3.5" aria-hidden /> Preview</p>
            <div className="mt-2 flex gap-3 rounded-lg bg-surface p-3 ring-1 ring-line">
              <Bell className={`mt-0.5 size-4 shrink-0 ${urgency === 'urgent' ? 'text-status-overdue' : 'text-brand-600'}`} aria-hidden />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-ink-900">{previewText(title, fields) || '—'}</p>
                <p className="mt-0.5 text-sm text-ink-700">{previewText(body, fields)}</p>
              </div>
            </div>
          </div>
        )}
        </DialogSection>
        <DialogSection title="Who gets it">
        <fieldset aria-describedby={e('recipients') ? `${uid}-rerr` : undefined}>
          <legend className="text-sm font-medium">Your team</legend>
          {e('recipients') && <p id={`${uid}-rerr`} role="alert" className="text-xs font-medium text-status-overdue">{e('recipients')}</p>}
          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
            {WORKFLOW_ROLES.map((r) => (
              <label key={r} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={!!roles?.includes(r)} onChange={(ev) => setRoles(ev.target.checked ? [...(roles ?? []), r] : (roles ?? []).filter((x) => x !== r))} />
                Every {ROLE[r].toLowerCase()}
              </label>
            ))}
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={assignee} disabled={!assignable} onChange={(ev) => setAssignee(ev.target.checked)} />
              The assigned person{!assignable ? ' (not assigned to anyone)' : ''}
            </label>
            <label className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" checked={creator} onChange={(ev) => setCreator(ev.target.checked)} />
              Whoever created it
            </label>
          </div>
          <p className="mt-1 text-xs text-ink-500">{ROLE.field_officer}s only ever hear about their own records. The same message is not sent to the same person twice within ten minutes.</p>
        </fieldset>
        <fieldset className="rounded-xl border border-line p-3">
          <legend className="px-1 text-sm font-medium">The customer</legend>
          {addressFields.length === 0 || consentFields.length === 0 ? (
            <p className="text-xs text-ink-500">To message the customer, {object.label} needs a phone or e-mail field and a tick box recording that they agreed to messages. Add them in Fields.</p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              <Labelled label="Send to" htmlFor={`${uid}-c`} hint="The customer's own number or address on the record.">
                <select id={`${uid}-c`} value={contact} onChange={(ev) => setContact(ev.target.value)} className={inputCls}>
                  <option value="">Not to the customer</option>
                  {addressFields.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                </select>
              </Labelled>
              {contact && (
                <Labelled label="Only when ticked" htmlFor={`${uid}-k`} error={e('consent')} hint="Nothing is sent unless this is ticked on the record.">
                  <select id={`${uid}-k`} value={consent} onChange={(ev) => setConsent(ev.target.value)} className={inputCls}>
                    <option value="">Choose the consent tick box…</option>
                    {consentFields.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                  </select>
                </Labelled>
              )}
            </div>
          )}
          {contact && <p className="mt-2 text-xs text-ink-500">Every message ends with your organisation's name and a link to stop. Normal messages arriving between 21:00 and 09:00 wait until 09:00; at most 5 a day go to one customer. Nothing goes from the sandbox. Register the SMS text on DLT and the WhatsApp template with Meta, then enter them under “How it is sent”.</p>}
        </fieldset>
        </DialogSection>
        <DialogSection title="How it is sent">
        <fieldset>
          <legend className="text-sm font-medium">Also send by</legend>
          {e('channels') && <p role="alert" className="text-xs font-medium text-status-overdue">{e('channels')}</p>}
          <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2">
            {(Object.keys(CHANNELS) as Channel[]).map((c) => (
              <label key={c} className="flex items-center gap-1.5 text-sm">
                <input type="checkbox" checked={channels.includes(c)} onChange={(ev) => setChannels(ev.target.checked ? [...channels, c] : channels.filter((x) => x !== c))} />
                {CHANNELS[c]}
                {ready && !ready[c]?.ready && <span className="text-xs text-ink-500">(not set up on this server)</span>}
              </label>
            ))}
          </div>
          <p className="mt-1 text-xs text-ink-500">Always in the MITHRA inbox. Each person chooses which of these they also want.{contact ? ' The customer gets it by whichever fits their address.' : ''}</p>
        </fieldset>
        {channels.includes('sms') && (
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-sm font-medium">SMS registered on DLT (India)</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!smsTpl} onChange={(ev) => setSmsTpl(ev.target.checked ? { id: '', text: `${body.trim()}${contact ? ' Stop: {stop_link}' : ''}` } : null)} />
              Send a registered text by SMS
            </label>
            {e('sms') && <p role="alert" className="mt-1 text-xs font-medium text-status-overdue">{e('sms')}</p>}
            {smsTpl && (
              <div className="mt-2 grid gap-3">
                <Labelled label="DLT Template ID" htmlFor={`${uid}-dlt`}>
                  <input id={`${uid}-dlt`} inputMode="numeric" value={smsTpl.id} maxLength={19} onChange={(ev) => setSmsTpl({ ...smsTpl, id: ev.target.value.replace(/\D/g, '') })} className={`${inputCls} max-w-64 font-mono`} placeholder="1107…" />
                </Labelled>
                <Labelled label="Text sent" htmlFor={`${uid}-dtx`} hint={contact ? 'Fields in braces are filled in. {stop_link} becomes the customer’s link to stop.' : 'Fields in braces are filled in.'}>
                  <textarea id={`${uid}-dtx`} rows={2} value={smsTpl.text} maxLength={1000} onChange={(ev) => setSmsTpl({ ...smsTpl, text: ev.target.value })} className={inputCls} />
                </Labelled>
                <div className="rounded-lg bg-canvas p-2.5 text-xs">
                  <p className="font-medium text-ink-700">Register exactly this text on your DLT portal</p>
                  <p className="mt-1 break-words font-mono text-ink-900">{dltPattern(toApiNames(smsTpl.text, fields))}</p>
                  <p className="mt-1 text-ink-500">Each {'{#var#}'} is a value from the record. Operators limit how long a value may be (commonly 30 characters), so keep long values such as links to what your provider allows.</p>
                </div>
              </div>
            )}
            {!smsTpl && <p className="mt-1 text-xs text-ink-500">Without one, SMS goes as free text. If the server requires DLT, SMS to Indian numbers is then not sent.</p>}
          </fieldset>
        )}
        {channels.includes('whatsapp') && (
          <fieldset className="rounded-xl border border-line p-3">
            <legend className="px-1 text-sm font-medium">Approved WhatsApp template</legend>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={!!waTpl} onChange={(ev) => setWaTpl(ev.target.checked ? { sid: '', vars: [] } : null)} />
              Send an approved template by WhatsApp
            </label>
            {e('wa') && <p role="alert" className="mt-1 text-xs font-medium text-status-overdue">{e('wa')}</p>}
            {waTpl && (
              <div className="mt-2 space-y-2">
                <Labelled label="Content SID (from Twilio’s Content Template Builder)" htmlFor={`${uid}-sid`}>
                  <input id={`${uid}-sid`} value={waTpl.sid} maxLength={34} onChange={(ev) => setWaTpl({ ...waTpl, sid: ev.target.value.trim() })} className={`${inputCls} max-w-96 font-mono`} placeholder="HX…" />
                </Labelled>
                {waTpl.vars.map((v, i) => (
                  <div key={i} className="flex items-end gap-2">
                    <Labelled label={`Value of {{${i + 1}}}`} htmlFor={`${uid}-wv${i}`}>
                      <input id={`${uid}-wv${i}`} value={v} maxLength={200} onChange={(ev) => setWaTpl({ ...waTpl, vars: waTpl.vars.map((x, j) => (j === i ? ev.target.value : x)) })} className={inputCls} placeholder={contact && i === 0 ? '{stop_link}' : fieldToken(fields[0])} />
                    </Labelled>
                    <Button type="button" variant="ghost" aria-label={`Remove value ${i + 1}`} onClick={() => setWaTpl({ ...waTpl, vars: waTpl.vars.filter((_, j) => j !== i) })}>Remove</Button>
                  </div>
                ))}
                {waTpl.vars.length < 20 && <Button type="button" variant="secondary" onClick={() => setWaTpl({ ...waTpl, vars: [...waTpl.vars, ''] })}>Add a value</Button>}
                <p className="text-xs text-ink-500">Values go into the template’s {'{{1}}'}, {'{{2}}'}… in order. Fields in braces are filled in{contact ? '; {stop_link} is the customer’s link to stop' : ''}. Needed to message someone who has not written to you in the last 24 hours.</p>
              </div>
            )}
          </fieldset>
        )}
        </DialogSection>
      </div>
    </Dialog>
  )
}

type ChannelStatus = Record<Channel, { label: string; ready: boolean }>
/** Which channels this server can send by (for the hints next to each choice). */
function useChannelStatus(): ChannelStatus | null {
  const [s, setS] = useState<ChannelStatus | null>(null)
  useEffect(() => {
    const ctrl = new AbortController()
    papi<{ channels: ChannelStatus }>('/notifications/preferences', { signal: ctrl.signal }).then((r) => setS(r.channels), () => {})
    return () => ctrl.abort()
  }, [])
  return s
}

// ---------- Reports (Bible Ch.21) ----------

const NUMERIC = (f: FieldDef) => ['number', 'currency', 'percent'].includes(f.datatype) || (f.datatype === 'score' && f.score?.output !== 'result') || (f.datatype === 'formula' && (f.formula_type ?? 'number') === 'number')
const DATEY = (f: FieldDef) => ['date', 'datetime'].includes(f.datatype) || (f.datatype === 'formula' && f.formula_type === 'date')
const GROUPABLE = (f: FieldDef) => ['picklist', 'multi_picklist', 'checkbox', 'lookup', 'text', 'phone', 'email', 'score', 'formula'].includes(f.datatype) || DATEY(f)
const SYS = [{ api_name: 'created_at', label: 'Created' }, { api_name: 'updated_at', label: 'Last changed' }]
const SPLITTABLE = (f: FieldDef) => ['picklist', 'checkbox', 'lookup', 'text', 'score', 'formula'].includes(f.datatype) && !DATEY(f)

export function ReportsTab({ snap, object }: { snap: Snapshot | null; object: ObjectDef }) {
  const draft = useDraft()
  const list = working<ReportDef>(snap, draft.items, 'report', object.api_name)
  const fields = working<FieldDef>(snap, draft.items, 'field', object.api_name).filter((w) => w.status !== 'deleting').map((w) => w.def)
  const [editing, setEditing] = useState<ReportDef | 'new' | null>(null)
  const label = (k: string) => {
    if (k.includes('.')) {
      const [via, t] = k.split('.')
      const vf = fields.find((f) => f.api_name === via)
      return `${vf?.label ?? via} → ${(vf?.lookup_object && snap?.fields[vf.lookup_object]?.find((f) => f.api_name === t)?.label) || t}`
    }
    return SYS.find((s) => s.api_name === k)?.label ?? fields.find((f) => f.api_name === k)?.label ?? k
  }
  return (
    <Card className="overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3">
        <p className="max-w-2xl text-sm text-ink-500">
          Counts and totals of {object.plural_label.toLowerCase()}, on the Reports dashboard. Each person sees the numbers of the records they may see.{' '}
          <Link to="/reports" className="font-medium text-brand-700 hover:underline">Open the dashboard</Link>
        </p>
        <Button className="!py-1.5" onClick={() => setEditing('new')}><Plus className="size-4" aria-hidden /> New report</Button>
      </div>
      {list.length === 0 ? <p className="p-4 text-sm text-ink-500">No reports.</p> : (
        <ul className="divide-y divide-line">
          {list.map((w) => (
            <Row
              key={w.key}
              w={w}
              detail={<>{REPORT_AGGS[w.def.measure.agg]}{w.def.measure.field ? ` of ${label(w.def.measure.field)}` : ''}{w.def.group_by ? ` by ${label(w.def.group_by.field)}${w.def.group_by.bucket ? ` (${w.def.group_by.bucket})` : ''}` : ''} · {REPORT_CHARTS[w.def.chart]}{w.def.on_dashboard ? '' : ' · not on the dashboard'}{w.def.schedule ? ` · sent ${w.def.schedule.every === 'day' ? 'daily' : 'every Monday'} at ${w.def.schedule.hour}:00` : ''}{w.def.filter && <> · where {describeWel(w.def.filter, fields) ?? 'a formula holds'}</>}</>}
              onEdit={() => setEditing(w.def)}
              onDelete={() => void draft.stageDeletion('report', w.key)}
            />
          ))}
        </ul>
      )}
      {editing && <ReportDialog snap={snap} object={object} fields={fields} report={editing === 'new' ? null : editing} taken={list.map((x) => x.def.api_name)} onClose={() => setEditing(null)} />}
    </Card>
  )
}

function ReportDialog({ snap, object, fields, report, taken, onClose }: { snap: Snapshot | null; object: ObjectDef; fields: FieldDef[]; report: ReportDef | null; taken: string[]; onClose: () => void }) {
  const uid = useId()
  const draft = useDraft()
  const ROLE = useRoleLabels()
  const [schedule, setSchedule] = useState<NonNullable<ReportDef['schedule']> | null>(report?.schedule ?? null)
  const [label, setLabel] = useState(report?.label ?? '')
  const [agg, setAgg] = useState<ReportDef['measure']['agg']>(report?.measure.agg ?? 'count')
  const [measureField, setMeasureField] = useState(report?.measure.field ?? '')
  const [groupField, setGroupField] = useState(report?.group_by?.field ?? '')
  const [bucket, setBucket] = useState<'day' | 'week' | 'month'>(report?.group_by?.bucket ?? 'month')
  const [splitField, setSplitField] = useState(report?.split_by?.field ?? '')
  const [also, setAlso] = useState<NonNullable<ReportDef['also']>>(report?.also ?? [])
  const [filter, setFilter] = useState(report?.filter ?? '')
  const [dateField, setDateField] = useState(report?.date_field ?? 'created_at')
  const [chart, setChart] = useState<ReportDef['chart']>(report?.chart ?? 'bar')
  const [onDashboard, setOnDashboard] = useState(report?.on_dashboard ?? true)
  const [tried, setTried] = useState(false)
  const [preview, setPreview] = useState<ReportResult | null>(null)
  const [previewError, setPreviewError] = useState<unknown>(null)
  const api = report?.api_name ?? toApiName(label)
  const names = fields.map((f) => f.api_name)
  const numeric = fields.filter(NUMERIC)
  const groupables = [...SYS, ...fields.filter(GROUPABLE)]
  // Fields of the records this one links to (one step), published ones only.
  const linked = fields
    .filter((f) => f.datatype === 'lookup' && f.lookup_object && snap?.objects[f.lookup_object])
    .map((f) => ({ via: f, options: (snap?.fields[f.lookup_object!] ?? []).filter((t) => GROUPABLE(t) && !DATEY(t)) }))
    .filter((x) => x.options.length)
  const dates = [...SYS, ...fields.filter(DATEY)]
  const groupIsDate = groupField === 'created_at' || groupField === 'updated_at' || fields.some((f) => f.api_name === groupField && DATEY(f))

  const errors: Record<string, string> = {}
  if (!label.trim()) errors.label = 'Name the report.'
  else if (!report && taken.includes(api)) errors.label = 'Another report has this name.'
  if (schedule && !schedule.roles.length) errors.schedule = 'Choose who gets it.'
  if (agg !== 'count' && !measureField) errors.measure = numeric.length ? 'Choose the number to add up.' : `${object.label} has no number fields; count records instead.`
  if (!welValid(filter, names)) errors.filter = 'Fix the filter.'
  const split = groupField && splitField && splitField !== groupField ? splitField : ''
  const alsoOn = !!groupField && !split && also.length > 0
  const effChart: ReportDef['chart'] = groupField ? (split || alsoOn ? 'table' : chart === 'number' ? 'bar' : chart) : 'number'
  if (alsoOn && also.some((m) => m.agg !== 'count' && !m.field)) errors.also = 'Choose the number for each extra measure.'

  const def = (): ReportDef => ({
    type: 'report', object: object.api_name, api_name: api || 'c__preview', label: label.trim() || 'Preview',
    measure: agg === 'count' ? { agg } : { agg, field: measureField },
    ...(groupField ? { group_by: { field: groupField, ...(groupIsDate ? { bucket } : {}) } } : {}),
    ...(split ? { split_by: { field: split } } : {}),
    ...(alsoOn ? { also: also.map((m) => (m.agg === 'count' ? { agg: 'count' as const } : m)) } : {}),
    ...(filter.trim() ? { filter: filter.trim() } : {}),
    ...(dateField !== 'created_at' ? { date_field: dateField } : {}),
    chart: effChart,
    on_dashboard: onDashboard,
    ...(schedule ? { schedule } : {}),
  })
  const save = async () => {
    setTried(true)
    if (Object.keys(errors).length) return
    if (await draft.stage(def())) onClose()
  }
  const runPreview = async () => {
    setPreviewError(null)
    try {
      setPreview((await papi<{ result: ReportResult }>('/reports/preview', { method: 'POST', body: { definition: def() } })).result)
    } catch (x) {
      setPreview(null)
      setPreviewError(x)
    }
  }
  const e = (k: string) => (tried ? errors[k] : undefined)

  return (
    <Dialog open wide onClose={onClose} title={report ? `Edit ${report.label}` : 'New report'} description={`Of ${object.plural_label.toLowerCase()}. Goes live when you publish.`} footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={() => void save()} disabled={draft.busy}>Save report</Button></>}>
      <div className="space-y-5">
        <DialogSection title="What to count">
        <Labelled label="Name" htmlFor={`${uid}-l`} error={e('label')}>
          <input id={`${uid}-l`} autoFocus value={label} onChange={(ev) => setLabel(ev.target.value)} className={inputCls} placeholder="Inspections by result" />
        </Labelled>
        <div className="grid gap-4 sm:grid-cols-2">
          <Labelled label="Measure" htmlFor={`${uid}-a`}>
            <select id={`${uid}-a`} value={agg} onChange={(ev) => setAgg(ev.target.value as ReportDef['measure']['agg'])} className={inputCls}>
              {Object.entries(REPORT_AGGS).map(([k, v]) => <option key={k} value={k}>{v}{k === 'count' ? '' : ' of…'}</option>)}
            </select>
          </Labelled>
          {agg !== 'count' && (
            <Labelled label="Of" htmlFor={`${uid}-m`} error={e('measure')}>
              <select id={`${uid}-m`} value={measureField} onChange={(ev) => setMeasureField(ev.target.value)} className={inputCls} aria-invalid={!!e('measure') || undefined}>
                <option value="">Choose a number…</option>
                {numeric.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
              </select>
            </Labelled>
          )}
          <Labelled label="Grouped by (optional)" htmlFor={`${uid}-g`} hint="Without a grouping the report is one number.">
            <select id={`${uid}-g`} value={groupField} onChange={(ev) => setGroupField(ev.target.value)} className={inputCls}>
              <option value="">No grouping: one number</option>
              {groupables.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
              {linked.map((l) => (
                <optgroup key={l.via.api_name} label={`From the ${l.via.label.toLowerCase()}`}>
                  {l.options.map((t) => <option key={t.api_name} value={`${l.via.api_name}.${t.api_name}`}>{l.via.label} → {t.label}</option>)}
                </optgroup>
              ))}
            </select>
          </Labelled>
          {groupIsDate && (
            <Labelled label="Per" htmlFor={`${uid}-bk`}>
              <select id={`${uid}-bk`} value={bucket} onChange={(ev) => setBucket(ev.target.value as 'day' | 'week' | 'month')} className={inputCls}>
                {Object.entries(REPORT_BUCKETS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Labelled>
          )}
          {groupField && (
            <Labelled label="Split into columns by (optional)" htmlFor={`${uid}-sp`} hint="A table with one column per value, e.g. visits by branch split by outcome.">
              <select id={`${uid}-sp`} value={split} onChange={(ev) => setSplitField(ev.target.value)} className={inputCls}>
                <option value="">No columns</option>
                {fields.filter((f) => SPLITTABLE(f) && f.api_name !== groupField).map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
              </select>
            </Labelled>
          )}
          {groupField && (
            <Labelled label="Show as" htmlFor={`${uid}-c`} hint={split ? 'A report split into columns is a table.' : alsoOn ? 'A report with more than one measure is a table.' : undefined}>
              <select id={`${uid}-c`} value={effChart} disabled={!!split || alsoOn} onChange={(ev) => setChart(ev.target.value as ReportDef['chart'])} className={inputCls}>
                <option value="bar">{REPORT_CHARTS.bar}</option>
                <option value="table">{REPORT_CHARTS.table}</option>
              </select>
            </Labelled>
          )}
        </div>
        {groupField && !split && (
          <fieldset aria-describedby={e('also') ? `${uid}-aerr` : undefined}>
            <legend className="text-sm font-medium">More measures (optional)</legend>
            <p className="text-xs text-ink-500">Up to three more columns in the table, e.g. total cost and average time.</p>
            {e('also') && <p id={`${uid}-aerr`} role="alert" className="text-xs font-medium text-status-overdue">{e('also')}</p>}
            <div className="mt-1.5 space-y-2">
              {also.map((m, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2">
                  <select aria-label={`Measure ${i + 2}`} value={m.agg} onChange={(ev) => setAlso(also.map((x, j) => (j === i ? { ...x, agg: ev.target.value as typeof m.agg } : x)))} className={`${inputCls} max-w-48`}>
                    {Object.entries(REPORT_AGGS).map(([k, v]) => <option key={k} value={k}>{v}{k === 'count' ? '' : ' of…'}</option>)}
                  </select>
                  {m.agg !== 'count' && (
                    <select aria-label={`Number for measure ${i + 2}`} value={m.field ?? ''} onChange={(ev) => setAlso(also.map((x, j) => (j === i ? { ...x, field: ev.target.value || undefined } : x)))} className={`${inputCls} max-w-56`}>
                      <option value="">Choose a number…</option>
                      {numeric.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
                    </select>
                  )}
                  <Button type="button" variant="ghost" className="!px-2 !py-1" aria-label={`Remove measure ${i + 2}`} onClick={() => setAlso(also.filter((_, j) => j !== i))}>Remove</Button>
                </div>
              ))}
              {also.length < 3 && <Button type="button" variant="secondary" className="!py-1" onClick={() => setAlso([...also, numeric.length ? { agg: 'sum', field: numeric[0].api_name } : { agg: 'count' }])}>+ Add a measure</Button>}
            </div>
          </fieldset>
        )}
        </DialogSection>
        <DialogSection title="Which records">
        <div className="sm:max-w-sm">
          <Labelled label="The dashboard's dates apply to" htmlFor={`${uid}-d`}>
            <select id={`${uid}-d`} value={dateField} onChange={(ev) => setDateField(ev.target.value)} className={inputCls}>
              {dates.map((f) => <option key={f.api_name} value={f.api_name}>{f.label}</option>)}
            </select>
          </Labelled>
        </div>
        <Labelled label="Only records where (optional)" htmlFor={`${uid}-f`} error={e('filter')}>
          <WelInput id={`${uid}-f`} value={filter} onChange={setFilter} fields={names} fieldDefs={fields} placeholder="ISBLANK(…) or a comparison" />
        </Labelled>
        </DialogSection>
        <DialogSection title="Where it shows">
        <Toggle id={`${uid}-od`} checked={onDashboard} onChange={setOnDashboard} label="On the Reports dashboard" hint="Off: kept, but not shown." />
        <Toggle id={`${uid}-sc`} checked={!!schedule} onChange={(v) => setSchedule(v ? { every: 'day', hour: 9, roles: ['branch_manager'], range_days: 7 } : null)} label="Send it by itself" hint="A short summary to admins’ and managers’ inboxes." />
        {schedule && (
          <div className="grid gap-3 rounded-xl bg-canvas p-3 sm:grid-cols-3">
            <Labelled label="When" htmlFor={`${uid}-se`}>
              <select id={`${uid}-se`} value={schedule.every} onChange={(ev) => setSchedule({ ...schedule, every: ev.target.value as 'day' | 'week' })} className={inputCls}>
                {Object.entries(REPORT_EVERY).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Labelled>
            <Labelled label="At (India time)" htmlFor={`${uid}-sh`}>
              <select id={`${uid}-sh`} value={schedule.hour} onChange={(ev) => setSchedule({ ...schedule, hour: Number(ev.target.value) })} className={inputCls}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{String(h).padStart(2, '0')}:00</option>)}
              </select>
            </Labelled>
            <Labelled label="Covering" htmlFor={`${uid}-sr`}>
              <select id={`${uid}-sr`} value={schedule.range_days} onChange={(ev) => setSchedule({ ...schedule, range_days: Number(ev.target.value) })} className={inputCls}>
                {[1, 7, 30, 90].map((d) => <option key={d} value={d}>{d === 1 ? 'That day' : `The last ${d} days`}</option>)}
              </select>
            </Labelled>
            <fieldset className="sm:col-span-3" aria-describedby={e('schedule') ? `${uid}-serr` : undefined}>
              <legend className="text-sm font-medium">To</legend>
              {e('schedule') && <p id={`${uid}-serr`} role="alert" className="text-xs font-medium text-status-overdue">{e('schedule')}</p>}
              <div className="mt-1 flex flex-wrap gap-x-5">
                {(['org_admin', 'branch_manager'] as const).map((r) => (
                  <label key={r} className="flex items-center gap-1.5 text-sm">
                    <input type="checkbox" checked={schedule.roles.includes(r)} onChange={(ev) => setSchedule({ ...schedule, roles: ev.target.checked ? [...schedule.roles, r] : schedule.roles.filter((x) => x !== r) })} />
                    Every {ROLE[r].toLowerCase()}
                  </label>
                ))}
              </div>
            </fieldset>
          </div>
        )}
        </DialogSection>
        <div className="rounded-xl bg-canvas p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-medium">Preview, with the records stored now</p>
            <Button type="button" variant="secondary" className="!py-1" onClick={() => void runPreview()} disabled={agg !== 'count' && !measureField}><Eye className="size-4" aria-hidden /> Preview</Button>
          </div>
          {previewError ? <div className="mt-2"><PlatformErrorNotice error={previewError} /></div> : null}
          {preview && <div className="mt-3 rounded-lg bg-surface p-3 ring-1 ring-line"><ReportView result={preview} compact /></div>}
        </div>
      </div>
    </Dialog>
  )
}
