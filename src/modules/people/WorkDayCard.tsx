import { Bike, Bus, Car, CircleStop, Loader2, MapPin, Play, ReceiptIndianRupee, RotateCcw, Smartphone, TriangleAlert } from 'lucide-react'
import { useId, useState } from 'react'
import { Button, ButtonLink } from '../../components/ui/Button'
import { Card } from '../../components/ui/Card'
import { Dialog } from '../../components/ui/Dialog'
import { PlatformErrorNotice } from '../records/PlatformNotice'
import { isPhoneApp } from '../../services/people/tracker'
import { istTime, rupees, travelAmount, VEHICLE_LABEL, VEHICLES, type Vehicle } from '../../../shared/people'
import { recordsHere, useWorkDay } from './useWorkDay'

const VEHICLE_ICON = { two_wheeler: Bike, four_wheeler: Car, public_transport: Bus } as const

const ago = (iso: string) => {
  const min = Math.round((Date.now() - Date.parse(iso)) / 60_000)
  return min < 1 ? 'just now' : min < 60 ? `${min} min ago` : `${Math.floor(min / 60)} h ago`
}

/**
 * The work day on Today: start it, see it running (time, distance, whether this device is recording), end it.
 * Location is recorded only while the day is open, and the card says so before anyone starts.
 */
export function WorkDayCard() {
  const { data, day, error, busy, tracker, start, end, resume } = useWorkDay()
  const [ending, setEnding] = useState(false)

  if (!data && !error)
    return (
      <Card className="mb-4 p-4">
        <p role="status" className="flex items-center gap-2 text-sm text-ink-500"><Loader2 className="size-4 animate-spin" aria-hidden /> Loading your work day…</p>
      </Card>
    )

  return (
    <Card className="mb-4 p-4" aria-labelledby="workday-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="workday-title" className="flex items-center gap-2 text-sm font-semibold">
            {day?.on_duty && <span className="size-2.5 rounded-full bg-status-completed motion-safe:animate-pulse" aria-hidden />}
            {!day ? 'Your work day' : day.on_duty ? 'On duty' : 'Day ended'}
          </h2>
          {!day && (
            <p className="mt-1 max-w-prose text-sm text-ink-700">
              Start your day to record attendance and travel. MITHRA records your location only while you are on duty, until you end your day{isPhoneApp() ? '; a notification shows the whole time' : ''}.
              {isPhoneApp() && data?.intouch ? ' Your organisation also shares it with Mappls InTouch during that time.' : ''}
            </p>
          )}
          {day?.on_duty && (
            <p className="mt-1 text-sm text-ink-700">
              Since {istTime(day.started_at)} · {day.hours} · <span className="font-medium">{day.gps_km} km</span> so far
            </p>
          )}
          {day && !day.on_duty && (
            <p className="mt-1 text-sm text-ink-700">
              {istTime(day.started_at)}–{istTime(day.ended_at!)} · {day.hours} ·{' '}
              {day.road_status === 'pending' ? <span className="inline-flex items-center gap-1"><Loader2 className="size-3.5 animate-spin" aria-hidden /> working out the road distance…</span> : <span className="font-medium">{day.km} km {day.km_basis === 'road' ? 'along the road' : 'by GPS'}</span>}
              {day.ended_how === 'auto' && ' · ended automatically at your last position'}
            </p>
          )}
          {day?.on_duty && <TrackingLine day={day} tracker={tracker} />}
          {day && !day.on_duty && day.road_status === 'unavailable' && <p className="mt-1 text-xs text-ink-500">The road distance could not be worked out, so the GPS distance is used. Your approver sees this.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {!day && (
            <Button onClick={() => void start()} disabled={busy !== null}>
              {busy === 'start' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Play className="size-4" aria-hidden />} Start day
            </Button>
          )}
          {day?.on_duty && (
            <Button variant="secondary" onClick={() => setEnding(true)} disabled={busy !== null}>
              <CircleStop className="size-4" aria-hidden /> End day
            </Button>
          )}
          {day && !day.on_duty && (
            <>
              <ButtonLink to="/claims" variant="secondary"><ReceiptIndianRupee className="size-4" aria-hidden /> Claims</ButtonLink>
              <Button variant="ghost" onClick={() => void resume()} disabled={busy !== null}>
                {busy === 'resume' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <RotateCcw className="size-4" aria-hidden />} Resume day
              </Button>
            </>
          )}
        </div>
      </div>
      {error ? <div className="mt-3"><PlatformErrorNotice error={error} /></div> : null}
      {day && data && <EndDayDialog open={ending} onClose={() => setEnding(false)} km={day.gps_km} policy={data.policy} last={day.vehicle} busy={busy === 'end'} onEnd={async (v) => { await end(v); setEnding(false) }} />}
    </Card>
  )
}

function TrackingLine({ day, tracker }: { day: NonNullable<ReturnType<typeof useWorkDay>['day']>; tracker: ReturnType<typeof useWorkDay>['tracker'] }) {
  if (!recordsHere(day))
    return (
      <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
        <Smartphone className="size-3.5" aria-hidden /> {day.source === 'sample' ? 'Sample data, not recorded from a real device' : `Recorded from your ${day.source === 'phone' ? 'phone' : 'browser'}`}{day.last ? ` · last position ${ago(day.last.at)}` : ''}
      </p>
    )
  if (tracker.error)
    return (
      <p role="alert" className="mt-1 flex items-start gap-1.5 text-xs font-medium text-amber-800">
        <TriangleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden /> {tracker.error}
      </p>
    )
  return (
    <p className="mt-1 flex items-center gap-1.5 text-xs text-ink-500">
      <MapPin className="size-3.5" aria-hidden />
      {tracker.mode === 'phone' ? 'Recording on this phone, also with the screen off' : 'Recording in this browser while this page is open'}
      {tracker.lastFixAt ? ` · last position ${ago(new Date(tracker.lastFixAt).toISOString())}` : ' · waiting for the first position'}
      {tracker.queued > 0 && ` · ${tracker.queued} waiting to send`}
      {tracker.intouch === 'on' && ' · shared with Mappls InTouch'}
      {tracker.intouch === 'error' && ' · Mappls InTouch is not connected'}
    </p>
  )
}

function EndDayDialog({ open, onClose, km, policy, last, busy, onEnd }: { open: boolean; onClose: () => void; km: number; policy: NonNullable<ReturnType<typeof useWorkDay>['data']>['policy']; last: Vehicle | null; busy: boolean; onEnd: (v: Vehicle) => Promise<void> }) {
  const uid = useId()
  const [vehicle, setVehicle] = useState<Vehicle>(last ?? 'two_wheeler')
  const pay = travelAmount(km, vehicle, policy)
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="End your work day?"
      description="Recording your location stops now. MITHRA then works out the distance along the road and drafts your travel claim for you to check."
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Keep working</Button>
          <Button onClick={() => void onEnd(vehicle)} disabled={busy}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <CircleStop className="size-4" aria-hidden />} End day</Button>
        </>
      }
    >
      <fieldset>
        <legend className="text-sm font-medium">How did you travel today?</legend>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          {VEHICLES.map((v) => {
            const Icon = VEHICLE_ICON[v]
            const rate = policy.travel.rate_per_km[v]
            return (
              <label key={v} htmlFor={`${uid}-${v}`} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${vehicle === v ? 'border-brand-600 bg-brand-50' : 'border-line'}`}>
                <input id={`${uid}-${v}`} type="radio" name={`${uid}-v`} checked={vehicle === v} onChange={() => setVehicle(v)} className="mt-0.5 accent-brand-600" />
                <span>
                  <span className="flex items-center gap-1.5 font-medium"><Icon className="size-4" aria-hidden /> {VEHICLE_LABEL[v]}</span>
                  <span className="block text-xs text-ink-500">{rate > 0 ? `${rupees(rate)} a km` : 'Claim your tickets'}</span>
                </span>
              </label>
            )
          })}
        </div>
      </fieldset>
      <p className="mt-3 text-sm text-ink-700">
        So far: <span className="font-medium">{km} km by GPS</span>{pay !== null ? <> · about <span className="font-medium">{rupees(pay)}</span>. The road distance may differ a little.</> : '. Add your tickets under Claims.'}
      </p>
    </Dialog>
  )
}
