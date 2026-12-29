import { AlertTriangle, ArrowLeft, UserPlus } from 'lucide-react'
import { useCallback, useId, useMemo, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router'
import { Button } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { useToast } from '../../components/ui/useToast'
import { CURRENT_OFFICER_ID, customers } from '../../data/demo'
import type { Lead, LeadSource, Task } from '../../types'
import { isoDay, today } from '../../utils/date'
import { useTasks } from '../tasks/useTasks'
import { Field } from './form'
import { errAttrs, inputCls } from './formStyles'
import { findDuplicates, formatPhone, normalisePhone, SOURCE_LABEL } from './leadRules'
import { LocationPicker, type AddressFromMap, type PickedLocation } from './LocationPicker'
import { useLeads } from './useLeads'

type Errors = Partial<Record<'name' | 'phone' | 'source' | 'referredBy' | 'location' | 'address' | 'followUp', string>>

/** Quick capture of a prospective customer in the field: who, how we found them, where they live. */
export function NewLeadPage() {
  const uid = useId()
  const id = (f: string) => `${uid}-${f}`
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const { leads, addLead, removeLead, nextLeadId } = useLeads()
  const { addTask, removeTask } = useTasks()
  const toast = useToast()

  const ref = params.get('ref')
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [source, setSource] = useState<LeadSource | ''>(ref ? 'customer-referral' : '')
  const [referredBy, setReferredBy] = useState(ref ?? '')
  const [occupation, setOccupation] = useState('')
  const [loanInterest, setLoanInterest] = useState('')
  const [notes, setNotes] = useState('')
  // "Add a new customer here" on the Customer Map passes the spot.
  const [picked, setPicked] = useState<PickedLocation | null>(() => {
    const lat = Number(params.get('lat'))
    const lng = Number(params.get('lng'))
    return params.has('lat') && Number.isFinite(lat) && Number.isFinite(lng) ? { location: { lat, lng }, method: 'map' } : null
  })
  const [address, setAddress] = useState('')
  const [locality, setLocality] = useState('')
  const [digipin, setDigipin] = useState<string | undefined>()
  const [followUp, setFollowUp] = useState(true)
  const [followDate, setFollowDate] = useState(isoDay(1))
  const [followTime, setFollowTime] = useState('11:00')
  const [errors, setErrors] = useState<Errors>({})
  const [tried, setTried] = useState(false)

  const onAddress = useCallback((a: AddressFromMap) => {
    setAddress(a.address)
    setLocality(a.locality)
    setDigipin(a.digipin)
  }, [])
  const onPick = useCallback((v: PickedLocation) => setPicked(v), [])

  const duplicates = useMemo(
    () => (name.trim().length > 1 || normalisePhone(phone) ? findDuplicates({ name, phone, location: picked?.location }, leads) : []),
    [name, phone, picked, leads],
  )

  const validate = (): Errors => {
    const e: Errors = {}
    if (name.trim().length < 2) e.name = 'Enter the prospect’s name.'
    if (!normalisePhone(phone)) e.phone = 'Enter a 10-digit mobile number (starting 6–9).'
    if (!source) e.source = 'Choose how you found this prospect.'
    if (source === 'customer-referral' && !referredBy) e.referredBy = 'Choose the customer who referred them.'
    if (!picked) e.location = 'Mark where the prospect lives on the map.'
    if (address.trim().length < 5) e.address = 'Enter the address (tap the map to fill it in).'
    if (followUp && (!followDate || followDate < today())) e.followUp = 'Pick today or a later date.'
    return e
  }
  const shown = tried ? validate() : errors

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault()
    setTried(true)
    const e = validate()
    setErrors(e)
    if (Object.keys(e).length) {
      document.getElementById(id(Object.keys(e)[0]))?.focus()
      return
    }
    const leadId = nextLeadId()
    const lead: Lead = {
      id: leadId,
      synthetic: false,
      name: name.trim(),
      phone: formatPhone(normalisePhone(phone)!),
      officerId: CURRENT_OFFICER_ID,
      branchId: 'BR-JYN',
      source: source as LeadSource,
      referredBy: source === 'customer-referral' ? referredBy : undefined,
      location: picked!.location,
      address: address.trim(),
      locality: locality.trim() || address.split(',')[0],
      locationMethod: picked!.method,
      digipin,
      stage: 'new',
      createdOn: today(),
      updatedOn: today(),
      occupation: occupation.trim() || undefined,
      loanInterest: Number(loanInterest) > 0 ? Number(loanInterest) : undefined,
      notes: notes.trim() || undefined,
    }
    addLead(lead)
    let task: Task | null = null
    if (followUp) {
      task = {
        synthetic: true,
        id: `TSK-L-${leadId}-${Date.now().toString(36)}`,
        type: 'follow-up',
        status: 'pending',
        officerId: CURRENT_OFFICER_ID,
        leadId,
        dueDate: followDate,
        dueTime: followTime,
        title: `Prospect follow-up – ${lead.name}`,
        notes: 'Explain the loan product and group process.',
      }
      addTask(task)
    }
    toast.show(`Lead ${lead.name} added${task ? ' with a follow-up task' : ''}.`, () => {
      removeLead(leadId)
      if (task) removeTask(task.id)
      navigate('/sourcing')
    })
    navigate(`/sourcing/${leadId}`)
  }

  const myCustomers = customers.filter((c) => c.officerId === CURRENT_OFFICER_ID)
  const otherCustomers = customers.filter((c) => c.officerId !== CURRENT_OFFICER_ID)

  return (
    <div className="page-left max-w-4xl space-y-4 p-4 lg:p-8">
      <Link to="/sourcing" className="inline-flex items-center gap-1 text-sm text-ink-500 hover:text-ink-900">
        <ArrowLeft className="size-4" aria-hidden /> Sourcing
      </Link>
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-semibold tracking-tight">
          <UserPlus className="size-6 text-brand-600" aria-hidden /> New lead
        </h1>
        <p className="mt-1 text-sm text-ink-500">Capture a prospective customer. The full application (KYC, loan need, group) comes later, in onboarding.</p>
      </div>

      <form onSubmit={submit} noValidate className="space-y-4">
        <Card className="grid gap-4 p-5 sm:grid-cols-2">
          <h2 className="text-base font-semibold sm:col-span-2">Prospect</h2>
          <Field id={id('name')} label="Full name" error={shown.name}>
            <input id={id('name')} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={inputCls} {...errAttrs(id('name'), shown.name)} />
          </Field>
          <Field id={id('phone')} label="Mobile number" error={shown.phone}>
            <input id={id('phone')} type="tel" inputMode="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="98450 12345" className={inputCls} {...errAttrs(id('phone'), shown.phone)} />
          </Field>
          <Field id={id('source')} label="How did you find them?" error={shown.source}>
            <select id={id('source')} value={source} onChange={(e) => setSource(e.target.value as LeadSource)} className={inputCls} {...errAttrs(id('source'), shown.source)}>
              <option value="">Choose…</option>
              {Object.entries(SOURCE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </Field>
          {source === 'customer-referral' ? (
            <Field id={id('referredBy')} label="Referred by" error={shown.referredBy}>
              <select id={id('referredBy')} value={referredBy} onChange={(e) => setReferredBy(e.target.value)} className={inputCls} {...errAttrs(id('referredBy'), shown.referredBy)}>
                <option value="">Choose a customer…</option>
                <optgroup label="My customers">{myCustomers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.locality}</option>)}</optgroup>
                <optgroup label="Other officers’ customers">{otherCustomers.map((c) => <option key={c.id} value={c.id}>{c.name} · {c.locality}</option>)}</optgroup>
              </select>
            </Field>
          ) : (
            <div className="max-sm:hidden" />
          )}
          <Field id={id('occupation')} label="Livelihood / business" optional>
            <input id={id('occupation')} value={occupation} onChange={(e) => setOccupation(e.target.value)} placeholder="e.g. Tailoring, vegetable vendor" className={inputCls} />
          </Field>
          <Field id={id('loan')} label="Loan amount they mentioned (₹)" optional>
            <input id={id('loan')} type="number" inputMode="numeric" min={0} step={1000} value={loanInterest} onChange={(e) => setLoanInterest(e.target.value)} className={inputCls} />
          </Field>
          <Field id={id('notes')} label="Notes" optional wide>
            <textarea id={id('notes')} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} className={inputCls} />
          </Field>
        </Card>

        <Card className="space-y-4 p-5">
          <h2 className="text-base font-semibold">Where they live</h2>
          <div>
            <LocationPicker value={picked} onChange={onPick} onAddress={onAddress} />
            {shown.location && <p id={id('location-err')} className="mt-1 text-sm text-red-700">{shown.location}</p>}
            {/* Focus target for the location error. */}
            <span id={id('location')} tabIndex={-1} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={id('address')} label="Address" error={shown.address} hint="Filled in from the map (Mappls reverse geocoding). Add the house number." wide>
              <textarea id={id('address')} rows={2} value={address} onChange={(e) => setAddress(e.target.value)} className={inputCls} {...errAttrs(id('address'), shown.address, 'x')} />
            </Field>
            <Field id={id('locality')} label="Locality" optional>
              <input id={id('locality')} value={locality} onChange={(e) => setLocality(e.target.value)} className={inputCls} />
            </Field>
          </div>
        </Card>

        {duplicates.length > 0 && (
          <div role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="flex items-center gap-1.5 font-semibold"><AlertTriangle className="size-4" aria-hidden /> Possible duplicate</p>
            <ul className="mt-1 list-disc pl-5">
              {duplicates.map((d) => (
                <li key={d.id}>
                  <Link to={d.href} className="font-medium underline">{d.name}</Link> ({d.kind === 'customer' ? 'existing customer' : 'lead'} {d.id}): {d.why}
                </li>
              ))}
            </ul>
            <p className="mt-1">Check before adding: you can still save if this is a different person.</p>
          </div>
        )}

        <Card className="space-y-3 p-5">
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={followUp} onChange={(e) => setFollowUp(e.target.checked)} className="size-4 accent-brand-600" />
            Add a follow-up visit to my tasks
          </label>
          {followUp && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id={id('followUp')} label="Date" error={shown.followUp}>
                <input id={id('followUp')} type="date" min={today()} value={followDate} onChange={(e) => setFollowDate(e.target.value)} className={inputCls} {...errAttrs(id('followUp'), shown.followUp)} />
              </Field>
              <Field id={id('followTime')} label="Time">
                <input id={id('followTime')} type="time" value={followTime} onChange={(e) => setFollowTime(e.target.value)} className={inputCls} />
              </Field>
            </div>
          )}
        </Card>

        <div className="flex flex-wrap gap-2">
          <Button type="submit"><UserPlus className="size-4" aria-hidden /> Save lead</Button>
          <Link to="/sourcing" className="inline-flex items-center rounded-xl px-4 py-2.5 text-sm font-medium text-ink-700 hover:bg-canvas">Cancel</Link>
        </div>
        <p className="text-xs text-ink-500">Saved on this device for today (prototype). Leads are new records, not synthetic demo data.</p>
      </form>
    </div>
  )
}
