import { ArrowLeft, CalendarPlus, CalendarX, Check, Loader2, MapPin, Phone, Plus, Search, Video } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { istToIso, isoToIst, MODE_LABEL, PROVIDER_LABEL, providerOfLink, whenText, type MeetingMode, type Provider } from '../../../shared/meetings.ts'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { useAuth } from '../../services/auth/authContext'
import { papi, PlatformApiError } from '../../services/platform/api'
import { downloadFile } from '../../services/platform/download'
import { Page, PageTitle, PlatformErrorNotice } from '../records/PlatformNotice'
import { inputCls } from '../sourcing/formStyles'
import { Labelled } from '../studio/StudioShell'

type Client = { object?: string | null; id?: string | null; name: string; email?: string | null; phone?: string | null }
type Place = { label: string; lat?: number | null; lng?: number | null }
type Invite = { email: boolean; whatsapp: boolean; sms: boolean }
type Meeting = {
  id: string; title: string; starts_at: string; ends_at: string; mode: MeetingMode; provider: Provider | null; link: string | null; place: Place | null
  client: Client | null; attendees: { id: string; name: string }[]; notes: string | null; invite: Invite; remind_min: number | null; status: 'scheduled' | 'cancelled'
  cancel_reason: string | null; organiser: { id: string; name: string }; updated: boolean
}
type Channels = { email: boolean; whatsapp: boolean; sms: boolean }
type Sent = { to: 'client' | 'team'; channel: string; address: string; status: 'queued' | 'skipped'; why?: string }

const CHANNEL_LABEL: Record<string, string> = { email: 'E-mail (calendar invite)', whatsapp: 'WhatsApp', sms: 'SMS', inbox: 'MITHRA inbox' }
const minutes = (m: Meeting) => Math.round((Date.parse(m.ends_at) - Date.parse(m.starts_at)) / 60_000)

function HowIcon({ m }: { m: Pick<Meeting, 'mode'> }) {
  const I = m.mode === 'video' ? Video : m.mode === 'phone' ? Phone : MapPin
  return <I className="size-4 shrink-0 text-ink-500" aria-hidden />
}

/** What was sent to whom, and what could not be (with the reason), after scheduling, changing or cancelling. */
function sentText(sent: Sent[]) {
  const ok = sent.filter((s) => s.status === 'queued').map((s) => (s.to === 'team' ? `the team (${s.address})` : `${CHANNEL_LABEL[s.channel]} to ${s.address}`))
  const no = sent.filter((s) => s.status === 'skipped').map((s) => `${CHANNEL_LABEL[s.channel]} not sent: ${s.why}`)
  return [ok.length ? `Sent: ${ok.join(', ')}.` : 'Nothing was sent.', ...no].join(' ')
}

// ---------- List ----------

export function MeetingsPage() {
  const [data, setData] = useState<{ meetings: Meeting[]; channels: Channels } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [past, setPast] = useState(false)
  const [n, setN] = useState(0)
  useEffect(() => {
    const ctrl = new AbortController()
    const from = past ? new Date(Date.now() - 90 * 86_400_000).toISOString() : new Date(Date.now() - 3_600_000).toISOString()
    const to = past ? new Date().toISOString() : new Date(Date.now() + 180 * 86_400_000).toISOString()
    papi<{ meetings: Meeting[]; channels: Channels }>(`/meetings?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`, { signal: ctrl.signal }).then(
      (r) => { setData(r); setError(null) },
      (e) => !ctrl.signal.aborted && setError(e),
    )
    return () => ctrl.abort()
  }, [past, n])
  const list = useMemo(() => (past ? [...(data?.meetings ?? [])].reverse() : (data?.meetings ?? [])), [data, past])
  // Grouped by day, in India time.
  const days = useMemo(() => {
    const m = new Map<string, Meeting[]>()
    for (const x of list) {
      const d = isoToIst(x.starts_at)[0]
      m.set(d, [...(m.get(d) ?? []), x])
    }
    return [...m.entries()]
  }, [list])

  return (
    <Page>
      <PageTitle title="Meetings" subtitle="Meetings with clients and the team. The client gets the invite by e-mail (it goes into their calendar), WhatsApp or SMS, and a reminder before it starts." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <ButtonLink to="/meetings/new"><Plus className="size-4" aria-hidden /> Schedule a meeting</ButtonLink>
        <div role="tablist" aria-label="Which meetings" className="ml-auto flex rounded-xl border border-line p-0.5">
          {[false, true].map((p) => (
            <button key={String(p)} role="tab" aria-selected={past === p} onClick={() => setPast(p)} className={`rounded-lg px-3 py-1.5 text-sm ${past === p ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-700'}`}>{p ? 'Past' : 'Upcoming'}</button>
          ))}
        </div>
      </div>
      {error ? <PlatformErrorNotice error={error} onRetry={() => setN((x) => x + 1)} /> : null}
      {!data && !error && <p className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading…</p>}
      {data && !list.length && (
        <Card className="p-8 text-center">
          <CalendarPlus className="mx-auto size-8 text-brand-700" aria-hidden />
          <p className="mt-2 font-semibold text-ink-900">{past ? 'No meetings in the last 90 days' : 'No meetings coming up'}</p>
          {!past && <p className="mt-1 text-sm text-ink-500">Schedule one, and the client gets the invite.</p>}
        </Card>
      )}
      <div className="flex flex-col gap-5">
        {days.map(([day, ms]) => (
          <section key={day} aria-label={whenText(ms[0].starts_at, false).split(',')[0]}>
            <h2 className="mb-2 text-sm font-semibold text-ink-500">{whenText(ms[0].starts_at, false).split(',')[0]}</h2>
            <ul className="flex flex-col gap-2">
              {ms.map((m) => (
                <li key={m.id}>
                  <Link to={`/meetings/${m.id}`} className="block">
                    <Card className={`flex flex-wrap items-center gap-3 p-4 hover:ring-2 hover:ring-brand-100 ${m.status === 'cancelled' ? 'opacity-60' : ''}`}>
                      <span className="w-20 text-sm font-semibold text-ink-900">{whenText(m.starts_at, false).split(', ')[1]}</span>
                      <span className="min-w-48 flex-1">
                        <span className={`block font-medium text-ink-900 ${m.status === 'cancelled' ? 'line-through' : ''}`}>{m.title}</span>
                        <span className="flex items-center gap-1.5 text-xs text-ink-500">
                          <HowIcon m={m} /> {m.mode === 'video' && m.provider ? PROVIDER_LABEL[m.provider] : MODE_LABEL[m.mode]}{m.client ? ` · ${m.client.name}` : ''} · {minutes(m)} min
                        </span>
                      </span>
                      {m.status === 'cancelled' && <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-medium text-red-800">Cancelled</span>}
                    </Card>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Page>
  )
}

// ---------- Schedule / change ----------

type ClientHit = { object: string; object_label: string; id: string; name: string; email: string | null; phone: string | null; place: Place | null }
type Person = { id: string; name: string; role: string }

function nextHalfHour(): [string, string] {
  const t = Date.now() + 60 * 60_000
  return isoToIst(new Date(Math.ceil(t / 1_800_000) * 1_800_000).toISOString())
}

export function MeetingFormPage() {
  const { id } = useParams()
  const editing = !!id
  const uid = useId()
  const navigate = useNavigate()
  const toast = useToast()
  const { user } = useAuth()
  const [loaded, setLoaded] = useState<Meeting | null>(null)
  const [channels, setChannels] = useState<Channels | null>(null)
  const [people, setPeople] = useState<Person[]>([])
  const [title, setTitle] = useState('')
  const [[date, time], setWhen] = useState<[string, string]>(nextHalfHour)
  const [duration, setDuration] = useState(30)
  const [mode, setMode] = useState<MeetingMode>('video')
  const [link, setLink] = useState('')
  const [makeLink, setMakeLink] = useState(false)
  const [place, setPlace] = useState<Place>({ label: '' })
  const [client, setClient] = useState<Client | null>(null)
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<ClientHit[]>([])
  const [attendees, setAttendees] = useState<string[]>([])
  const [notes, setNotes] = useState('')
  const [invite, setInvite] = useState<Invite>({ email: true, whatsapp: true, sms: false })
  const [remind, setRemind] = useState<number | null>(60)
  const [busy, setBusy] = useState(false)
  const [fields, setFields] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  useEffect(() => {
    papi<{ meetings: Meeting[]; channels: Channels }>('/meetings?from=2000-01-01T00:00:00.000Z&to=2000-01-02T00:00:00.000Z').then((r) => setChannels(r.channels), () => undefined)
    papi<{ people: Person[] }>('/meetings/people').then((r) => setPeople(r.people), () => undefined)
    if (!id) return
    papi<{ meeting: Meeting }>(`/meetings/${id}`).then(({ meeting: m }) => {
      setLoaded(m)
      setTitle(m.title)
      setWhen(isoToIst(m.starts_at))
      setDuration(minutes(m))
      setMode(m.mode)
      setLink(m.link ?? '')
      setPlace(m.place ?? { label: '' })
      setClient(m.client)
      setAttendees(m.attendees.map((a) => a.id).filter((a) => a !== m.organiser.id))
      setNotes(m.notes ?? '')
      setInvite(m.invite)
      setRemind(m.remind_min)
    }, (e) => setFormError(e instanceof PlatformApiError ? e.message : 'Could not load the meeting.'))
  }, [id])

  // Clients from the organisation's client lists, as the name is typed.
  useEffect(() => {
    if (client || query.trim().length < 2) return
    const ctrl = new AbortController()
    const t = setTimeout(() => papi<{ clients: ClientHit[] }>(`/meetings/clients?q=${encodeURIComponent(query.trim())}`, { signal: ctrl.signal }).then((r) => setHits(r.clients), () => undefined), 250)
    return () => { clearTimeout(t); ctrl.abort() }
  }, [query, client])

  const provider = link.trim() ? providerOfLink(link) : null
  const drop = (k: string) => setFields((f) => (k in f ? Object.fromEntries(Object.entries(f).filter(([x]) => x !== k)) : f))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setFormError(null)
    const missing: Record<string, string> = {}
    if (title.trim().length < 2) missing.title = 'Give the meeting a title.'
    const starts = istToIso(date, time)
    if (!starts) missing.starts_at = 'Choose the date and time.'
    else if (Date.parse(starts) < Date.now() - 5 * 60_000 && starts !== loaded?.starts_at) missing.starts_at = 'That time has passed.'
    if (mode === 'video' && !link.trim() && !makeLink) missing.link = 'Paste the meeting link, or make a free video link.'
    if (mode === 'video' && link.trim() && !provider) missing.link = 'Paste the full https:// meeting link.'
    if (mode === 'in_person' && !place.label.trim()) missing['place.label'] = 'Say where you will meet.'
    if (client && invite.email && !client.email?.trim()) missing['client.email'] = 'Add the client’s e-mail, or untick e-mail.'
    if (client && (invite.whatsapp || invite.sms) && !client.phone?.trim()) missing['client.phone'] = 'Add the client’s mobile, or untick WhatsApp and SMS.'
    if (Object.keys(missing).length) return setFields(missing)
    setBusy(true)
    try {
      const body = {
        title: title.trim(), starts_at: starts, duration_min: duration, mode, link: mode === 'video' ? link.trim() : '', make_link: mode === 'video' && !link.trim() && makeLink,
        place: mode === 'in_person' ? place : null, client: client ? { ...client, email: client.email?.trim() ?? '', phone: client.phone?.trim() ?? '' } : null,
        attendees, notes: notes.trim() || null, invite: client ? invite : { email: false, whatsapp: false, sms: false }, remind_min: remind,
      }
      const r = await papi<{ meeting: Meeting; sent: Sent[] }>(editing ? `/meetings/${id}` : '/meetings', { method: editing ? 'PATCH' : 'POST', body })
      toast.show(`${editing ? 'Meeting changed' : 'Meeting scheduled'}. ${sentText(r.sent)}`)
      navigate(`/meetings/${r.meeting.id}`)
    } catch (x) {
      if (x instanceof PlatformApiError && x.issues.some((i) => i.path)) setFields(Object.fromEntries(x.issues.filter((i) => i.path).map((i) => [String(i.path), i.message])))
      else setFormError(x instanceof PlatformApiError ? [x.message, x.remediation].filter(Boolean).join(' ') : 'Something went wrong. Try again.')
      setBusy(false)
    }
  }

  const err = (k: string) => fields[k]
  const aria = (k: string, id: string) => ({ 'aria-invalid': !!err(k) || undefined, 'aria-describedby': err(k) ? `${id}-err` : undefined })
  const off = (ch: keyof Channels) => channels && !channels[ch]

  return (
    <Page>
      <Link to={editing ? `/meetings/${id}` : '/meetings'} className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> {editing ? 'Meeting' : 'Meetings'}</Link>
      <PageTitle title={editing ? 'Change the meeting' : 'Schedule a meeting'} subtitle={editing ? 'Everyone invited gets the change, and it updates the client’s calendar.' : 'The client gets the invite by the ways you tick; your team gets it in MITHRA.'} />
      {editing && !loaded && !formError && <p className="text-sm text-ink-500">Loading…</p>}
      <form onSubmit={submit} noValidate>
        <Card className="flex flex-col gap-4 p-5">
          {formError && <p role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-800">{formError}</p>}
          <Labelled label="Title" htmlFor={`${uid}-title`} error={err('title')}>
            <input id={`${uid}-title`} value={title} onChange={(e) => { setTitle(e.target.value); drop('title') }} className={inputCls} placeholder="e.g. Service review with Kaveri Hospital" {...aria('title', `${uid}-title`)} />
          </Labelled>
          <div className="grid gap-4 sm:grid-cols-3">
            <Labelled label="Date" htmlFor={`${uid}-date`} error={err('starts_at')}>
              <input id={`${uid}-date`} type="date" value={date} onChange={(e) => { setWhen([e.target.value, time]); drop('starts_at') }} className={inputCls} {...aria('starts_at', `${uid}-date`)} />
            </Labelled>
            <Labelled label="Time (IST)" htmlFor={`${uid}-time`}>
              <input id={`${uid}-time`} type="time" value={time} onChange={(e) => { setWhen([date, e.target.value]); drop('starts_at') }} className={inputCls} />
            </Labelled>
            <Labelled label="How long" htmlFor={`${uid}-dur`}>
              <select id={`${uid}-dur`} value={duration} onChange={(e) => setDuration(Number(e.target.value))} className={inputCls}>
                {[15, 30, 45, 60, 90, 120, 180].map((d) => <option key={d} value={d}>{d < 60 ? `${d} min` : `${d / 60} h`}</option>)}
                {![15, 30, 45, 60, 90, 120, 180].includes(duration) && <option value={duration}>{duration} min</option>}
              </select>
            </Labelled>
          </div>

          <fieldset className="border-t border-line pt-4">
            <legend className="text-sm font-semibold text-ink-900">How</legend>
            <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="How">
              {(['video', 'in_person', 'phone'] as const).map((m) => (
                <label key={m} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${mode === m ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                  <input type="radio" name={`${uid}-mode`} className="size-4 accent-brand-600" checked={mode === m} onChange={() => setMode(m)} /> <HowIcon m={{ mode: m }} /> {MODE_LABEL[m]}
                </label>
              ))}
            </div>
            {mode === 'video' && (
              <div className="mt-3 flex flex-col gap-2">
                <Labelled label="Meeting link" htmlFor={`${uid}-link`} error={err('link')} hint={provider ? `${PROVIDER_LABEL[provider]} link.` : 'Paste a Google Meet, Teams, Zoom, Webex or WhatsApp link.'}>
                  <input id={`${uid}-link`} type="url" value={link} onChange={(e) => { setLink(e.target.value); drop('link'); if (e.target.value) setMakeLink(false) }} className={inputCls} placeholder="https://meet.google.com/abc-defg-hij" {...aria('link', `${uid}-link`)} />
                </Labelled>
                {!link.trim() && (
                  <label className="flex cursor-pointer items-start gap-2 text-sm">
                    <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={makeLink} onChange={(e) => { setMakeLink(e.target.checked); drop('link') }} />
                    <span>No link yet? <b className="font-medium">Make a free video link</b> (Jitsi Meet: opens in any browser or phone, no account needed).</span>
                  </label>
                )}
              </div>
            )}
            {mode === 'in_person' && (
              <div className="mt-3">
                <Labelled label="Where" htmlFor={`${uid}-place`} error={err('place.label')}>
                  <input id={`${uid}-place`} value={place.label} onChange={(e) => { setPlace({ label: e.target.value }); drop('place.label') }} className={inputCls} placeholder="Address or place name" {...aria('place.label', `${uid}-place`)} />
                </Labelled>
                {place.lat != null && <p className="mt-1 text-xs text-ink-500">From the client’s map location ({place.lat}, {place.lng}); the client gets a map link.</p>}
              </div>
            )}
          </fieldset>

          <fieldset className="border-t border-line pt-4">
            <legend className="text-sm font-semibold text-ink-900">Client</legend>
            {client ? (
              <div className="mt-2 flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium text-ink-900">{client.name}</span>
                  <Button type="button" variant="ghost" onClick={() => { setClient(null); setQuery('') }}>Change</Button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Labelled label="Client’s e-mail" htmlFor={`${uid}-cemail`} error={err('client.email')}>
                    <input id={`${uid}-cemail`} type="email" value={client.email ?? ''} onChange={(e) => { setClient({ ...client, email: e.target.value }); drop('client.email') }} className={inputCls} {...aria('client.email', `${uid}-cemail`)} />
                  </Labelled>
                  <Labelled label="Client’s mobile" htmlFor={`${uid}-cphone`} error={err('client.phone')}>
                    <input id={`${uid}-cphone`} type="tel" value={client.phone ?? ''} onChange={(e) => { setClient({ ...client, phone: e.target.value }); drop('client.phone') }} className={inputCls} {...aria('client.phone', `${uid}-cphone`)} />
                  </Labelled>
                </div>
                <div>
                  <p className="text-sm font-medium text-ink-900">Send the client the invite by</p>
                  <div className="mt-1 flex flex-wrap gap-x-5 gap-y-1">
                    {(['email', 'whatsapp', 'sms'] as const).map((ch) => (
                      <label key={ch} className="flex cursor-pointer items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 accent-brand-600" checked={invite[ch]} onChange={(e) => { setInvite({ ...invite, [ch]: e.target.checked }); drop('client.email'); drop('client.phone') }} /> {CHANNEL_LABEL[ch]}
                        {off(ch) && <span className="text-xs text-amber-700">(not set up on the server)</span>}
                      </label>
                    ))}
                  </div>
                  <p className="mt-1 text-xs text-ink-500">The e-mail is a calendar invite: Gmail, Outlook and phone calendars add it with Accept / Decline. WhatsApp and SMS carry the time, the link and an “add to calendar” link.</p>
                </div>
              </div>
            ) : (
              <div className="mt-2">
                <label htmlFor={`${uid}-q`} className="sr-only">Find or type the client’s name</label>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-500" aria-hidden />
                  <input id={`${uid}-q`} value={query} onChange={(e) => setQuery(e.target.value)} className={`${inputCls} pl-9`} placeholder="Find a client, or type a new name" autoComplete="off" />
                </div>
                {query.trim().length >= 2 && (
                  <ul className="mt-1 divide-y divide-line rounded-xl border border-line" aria-label="Clients">
                    {(query.trim().length >= 2 ? hits : []).map((h) => (
                      <li key={h.id}>
                        <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-canvas" onClick={() => { setClient({ object: h.object, id: h.id, name: h.name, email: h.email, phone: h.phone }); if (h.place && !place.label) setPlace(h.place); if (!h.email) setInvite((v) => ({ ...v, email: false })) }}>
                          <span className="font-medium text-ink-900">{h.name}</span> <span className="text-xs text-ink-500">· {h.object_label}{h.phone ? ` · ${h.phone}` : ''}</span>
                        </button>
                      </li>
                    ))}
                    {query.trim().length >= 2 && (
                      <li><button type="button" className="w-full px-3 py-2 text-left text-sm text-brand-700 hover:bg-canvas" onClick={() => setClient({ name: query.trim(), email: '', phone: '' })}>Use “{query.trim()}” as a new client</button></li>
                    )}
                  </ul>
                )}
                <p className="mt-1 text-xs text-ink-500">Optional: leave empty for a team-only meeting.</p>
              </div>
            )}
          </fieldset>

          <fieldset className="border-t border-line pt-4">
            <legend className="text-sm font-semibold text-ink-900">Your team</legend>
            <p className="text-xs text-ink-500">You are in it. They get it in their MITHRA inbox.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {people.filter((p) => p.id !== (loaded?.organiser.id ?? user?.id)).map((p) => {
                const on = attendees.includes(p.id)
                return (
                  <label key={p.id} className={`flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1 text-sm ${on ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                    <input type="checkbox" className="size-3.5 accent-brand-600" checked={on} onChange={(e) => setAttendees((a) => (e.target.checked ? [...a, p.id] : a.filter((x) => x !== p.id)))} /> {p.name}
                  </label>
                )
              })}
            </div>
          </fieldset>

          <div className="grid gap-4 border-t border-line pt-4 sm:grid-cols-2">
            <Labelled label="Reminder to the client" htmlFor={`${uid}-remind`}>
              <select id={`${uid}-remind`} value={remind ?? ''} onChange={(e) => setRemind(e.target.value ? Number(e.target.value) : null)} className={inputCls}>
                <option value="">No reminder</option>
                <option value="15">15 min before</option>
                <option value="60">1 hour before</option>
                <option value="1440">1 day before</option>
              </select>
            </Labelled>
            <Labelled label="Notes (in the invite)" htmlFor={`${uid}-notes`}>
              <input id={`${uid}-notes`} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} placeholder="Agenda, what to bring" />
            </Labelled>
          </div>
          <div className="flex justify-end">
            <Button type="submit" disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />} {editing ? 'Save and send the update' : client ? 'Schedule and send invites' : 'Schedule'}</Button>
          </div>
        </Card>
      </form>
    </Page>
  )
}

// ---------- One meeting ----------

type Delivery = { channel: string; to: string; status: string; error: string | null; due_at: string; sent_at: string | null; reminder: boolean }

export function MeetingPage() {
  const { id = '' } = useParams()
  const toast = useToast()
  const [data, setData] = useState<{ meeting: Meeting; can_change: boolean; calendar_link: string | null; deliveries: Delivery[] } | null>(null)
  const [error, setError] = useState<unknown>(null)
  const [n, setN] = useState(0)
  const [cancelling, setCancelling] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [now] = useState(() => Date.now())
  useEffect(() => {
    const ctrl = new AbortController()
    papi<NonNullable<typeof data>>(`/meetings/${id}`, { signal: ctrl.signal }).then((r) => { setData(r); setError(null) }, (e) => !ctrl.signal.aborted && setError(e))
    return () => ctrl.abort()
  }, [id, n])
  if (error) return <Page><PlatformErrorNotice error={error} onRetry={() => setN((x) => x + 1)} /></Page>
  if (!data) return <Page><p className="text-sm text-ink-500">Loading…</p></Page>
  const m = data.meeting
  const live = m.status === 'scheduled'

  async function cancel() {
    setBusy(true)
    try {
      const r = await papi<{ sent: Sent[] }>(`/meetings/${id}/cancel`, { body: { reason: reason.trim() || undefined } })
      toast.show(`Meeting cancelled. ${sentText(r.sent)}`)
      setCancelling(false)
      setN((x) => x + 1)
    } catch (x) {
      toast.show(x instanceof PlatformApiError ? x.message : 'Could not cancel. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Page>
      <Link to="/meetings" className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden /> Meetings</Link>
      <PageTitle title={m.title} subtitle={`${whenText(m.starts_at)} · ${minutes(m)} min · organised by ${m.organiser.name}`} />
      {!live && <p role="status" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">Cancelled.{m.cancel_reason ? ` ${m.cancel_reason}` : ''} Everyone invited was told.</p>}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="flex flex-col gap-3 p-5">
          <p className="flex items-center gap-2 text-sm text-ink-900"><HowIcon m={m} /> {m.mode === 'video' && m.provider ? PROVIDER_LABEL[m.provider] : MODE_LABEL[m.mode]}{m.place ? ` · ${m.place.label}` : ''}</p>
          <div className="flex flex-wrap gap-2">
            {live && m.link && <a href={m.link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl bg-brand-600 px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-hover"><Video className="size-4" aria-hidden /> Join</a>}
            {live && m.place?.lat != null && <a href={`https://maps.google.com/?q=${m.place.lat},${m.place.lng}`} target="_blank" rel="noreferrer" className="inline-flex items-center gap-2 rounded-xl border border-line px-4 py-2.5 text-sm font-medium hover:bg-canvas"><MapPin className="size-4" aria-hidden /> Directions</a>}
            <Button variant="secondary" onClick={() => void downloadFile(`/meetings/${m.id}/ics`, 'meeting.ics')}><CalendarPlus className="size-4" aria-hidden /> Add to my calendar</Button>
            {live && data.can_change && <ButtonLink to={`/meetings/${m.id}/edit`} variant="secondary">Change</ButtonLink>}
            {live && data.can_change && !cancelling && <Button variant="ghost" onClick={() => setCancelling(true)}><CalendarX className="size-4" aria-hidden /> Cancel meeting</Button>}
          </div>
          {cancelling && (
            <div className="rounded-xl border border-line p-3">
              <label htmlFor="cancel-reason" className="text-sm font-medium text-ink-900">Reason (optional, the client sees it)</label>
              <input id="cancel-reason" value={reason} onChange={(e) => setReason(e.target.value)} className={`${inputCls} mt-1`} />
              <div className="mt-2 flex gap-2">
                <Button onClick={() => void cancel()} disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Cancel and tell everyone</Button>
                <Button variant="secondary" onClick={() => setCancelling(false)}>Keep it</Button>
              </div>
            </div>
          )}
          {m.notes && <p className="whitespace-pre-wrap text-sm text-ink-700">{m.notes}</p>}
          <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[8rem_1fr]">
            <dt className="text-ink-500">Client</dt>
            <dd>{m.client ? <>{m.client.object && m.client.id ? <Link className="font-medium text-brand-700 hover:underline" to={`/o/${m.client.object}/${m.client.id}`}>{m.client.name}</Link> : m.client.name}{[m.client.email, m.client.phone].filter(Boolean).length ? <span className="text-ink-500"> · {[m.client.email, m.client.phone].filter(Boolean).join(' · ')}</span> : null}</> : 'Team only'}</dd>
            <dt className="text-ink-500">Team</dt>
            <dd>{m.attendees.map((a) => a.name).join(', ')}</dd>
            <dt className="text-ink-500">Reminder</dt>
            <dd>{m.remind_min && !data.deliveries.some((d) => d.reminder) ? 'None planned: its time had already passed, or the client gets no messages' : m.remind_min ? `${m.remind_min >= 1440 ? '1 day' : m.remind_min >= 60 ? '1 hour' : `${m.remind_min} min`} before, to the client` : 'None'}</dd>
          </dl>
        </Card>
        <Card className="p-4">
          <h2 className="text-sm font-semibold text-ink-900">Sent to the client</h2>
          {data.deliveries.length ? (
            <ul className="mt-2 flex flex-col gap-2 text-sm">
              {data.deliveries.map((d, i) => (
                <li key={i}>
                  <span className="font-medium">{CHANNEL_LABEL[d.channel] ?? d.channel}{d.reminder ? ' reminder' : ''}</span> <span className="text-ink-500">to {d.to}</span>
                  <span className={`block text-xs ${d.status === 'failed' ? 'text-status-overdue' : 'text-ink-500'}`}>
                    {d.status === 'sent' ? `Sent ${whenText(d.sent_at ?? d.due_at, false)}` : d.status === 'queued' ? (Date.parse(d.due_at) > now + 60_000 ? `Goes ${whenText(d.due_at, false)}` : 'Sending…') : d.status === 'cancelled' ? 'Not sent: the meeting changed' : `Failed${d.error ? `: ${d.error}` : ''}`}
                  </span>
                </li>
              ))}
            </ul>
          ) : <p className="mt-1 text-sm text-ink-500">Nothing sent to a client.</p>}
          {!data.calendar_link && m.client && (m.invite.whatsapp || m.invite.sms) && <p className="mt-3 text-xs text-ink-500">WhatsApp and SMS have no “add to calendar” link: the server has no public address (PUBLIC_URL) yet.</p>}
        </Card>
      </div>
    </Page>
  )
}
