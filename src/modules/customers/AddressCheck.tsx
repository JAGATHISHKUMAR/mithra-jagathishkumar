import { CheckCircle2, Loader2, MapPinned, TriangleAlert } from 'lucide-react'
import { useState } from 'react'
import { ApiErrorNotice } from '../../components/ui/ApiErrorNotice'
import { useAsync } from '../../hooks/useAsync'
import { describePlace, geocodeAddress, reverseGeocode } from '../../services/mappls/geocoding'
import type { Customer } from '../../types'
import { formatKm } from '../../utils/format'
import { haversineMeters } from '../../utils/geo'

/**
 * Checks a customer's stored coordinates against their address with Mappls World:
 * forward-geocodes the address and reverse-geocodes the stored point.
 */
export function AddressCheck({ customer }: { customer: Customer }) {
  const [asked, setAsked] = useState(false)
  const check = useAsync(asked ? `addr:${customer.id}` : null, async () => {
    const [geo, rev] = await Promise.all([geocodeAddress(`${customer.locality}, Bengaluru`, customer.location), reverseGeocode(customer.location)])
    return { geo, rev }
  })

  if (!asked) {
    return (
      <button onClick={() => setAsked(true)} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-700 hover:underline">
        <MapPinned className="size-4" aria-hidden /> Verify location with Mappls
      </button>
    )
  }
  if (check.status === 'loading' || check.status === 'idle') {
    return <p className="flex items-center gap-2 text-sm text-ink-500" role="status"><Loader2 className="size-4 animate-spin" aria-hidden /> Checking with Mappls World…</p>
  }
  if (check.status === 'error') return <ApiErrorNotice compact error={check.error} onRetry={check.retry} />

  const { geo, rev } = check.data
  const off = geo ? haversineMeters(customer.location, geo.location) : null
  const ok = off !== null && off <= 1500
  return (
    <div className={`rounded-xl border p-3 text-sm ${ok ? 'border-green-200 bg-green-50' : 'border-amber-200 bg-amber-50'}`} aria-live="polite">
      <p className="flex items-center gap-1.5 font-semibold">
        {ok ? <CheckCircle2 className="size-4 text-status-completed" aria-hidden /> : <TriangleAlert className="size-4 text-status-pending" aria-hidden />}
        {geo === null ? 'Locality not found by Mappls' : ok ? 'Coordinates match the locality' : 'Coordinates are far from the locality'}
      </p>
      <ul className="mt-1.5 space-y-0.5 text-ink-700">
        {geo && <li>Mappls finds “{customer.locality}” at {geo.location.lat.toFixed(4)}, {geo.location.lng.toFixed(4)}: {formatKm(off!)} from the stored point.</li>}
        <li>Stored point is at: {describePlace(rev)}{rev.pincode ? ` ${rev.pincode}` : ''}.</li>
      </ul>
      <p className="mt-1.5 text-xs text-ink-500">Checked against the locality (house numbers are synthetic). Within 1.5 km counts as a match.</p>
    </div>
  )
}
