import { MapplsError } from '@mapplsworld/sdk'
import { MapplsConfigError } from './client'

export type FriendlyError = { title: string; message: string; retryable: boolean; code?: string; requestId?: string }

/** Turns an SDK error into words an officer can act on, keeping the API's code and request id for support. */
export function describeMapplsError(e: unknown): FriendlyError {
  if (e instanceof MapplsConfigError) {
    return { title: 'Mappls World not configured', message: `${e.message} Set VITE_MAPPLS_PUBLIC_KEY to a publishable mpk_ key.`, retryable: false }
  }
  if (!MapplsError.is(e)) {
    return { title: 'Something went wrong', message: e instanceof Error ? e.message : String(e), retryable: true }
  }
  const base = { code: e.code, requestId: e.requestId }
  switch (e.code) {
    case 'rate_limited':
      return { ...base, title: 'Too many map requests', message: `Mappls asked us to slow down. Try again in ${e.retryAfterS ?? 'a few'} seconds.`, retryable: true }
    case 'no_route':
      return { ...base, title: 'No road route found', message: 'Mappls could not find a road route between these places.', retryable: false }
    case 'out_of_coverage':
      return { ...base, title: 'Outside coverage', message: 'One of these places is outside the area Mappls can route in.', retryable: false }
    case 'unauthorized':
    case 'forbidden':
      return { ...base, title: 'Map key refused', message: `${e.message} Check the publishable key and its allowed origins and APIs.`, retryable: false }
    case 'network':
      return { ...base, title: 'No connection', message: 'Could not reach Mappls. Check your internet connection.', retryable: true }
    case 'timeout':
    case 'unavailable':
      return { ...base, title: 'Mappls is busy', message: 'The request took too long. Please try again.', retryable: true }
    case 'aborted':
      return { ...base, title: 'Cancelled', message: 'The request was cancelled.', retryable: true }
    default:
      return { ...base, title: 'Mappls request failed', message: e.message, retryable: e.status >= 500 }
  }
}
