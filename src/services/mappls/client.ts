import { MapplsClient } from '@mapplsworld/sdk'
import { getPublishableKey, MAPPLS_API_BASE } from './config'

let client: MapplsClient | null = null

/** No usable publishable key: a setup problem, not something a retry can fix. */
export class MapplsConfigError extends Error {}

/** The shared REST client (publishable key, browser-safe). Throws if no usable key is configured. */
export function mappls(): MapplsClient {
  if (client) return client
  const key = getPublishableKey()
  if (!key.ok) throw new MapplsConfigError(key.reason === 'missing' ? 'Mappls World key is not configured.' : 'Mappls World key is not a publishable (mpk_) key.')
  client = new MapplsClient({ apiKey: key.key, baseUrl: MAPPLS_API_BASE, lang: 'en' })
  return client
}

const TTL_MS = 5 * 60_000
const cache = new Map<string, { at: number; value: Promise<unknown> }>()

/**
 * Memoise identical requests for a few minutes. Keeps us well inside the free plan's
 * 60 requests/minute, and makes repeated renders (and React StrictMode) cost nothing.
 * Failed requests are forgotten so a retry really asks again.
 */
export function cached<T>(key: string, run: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.value as Promise<T>
  // Promise.resolve().then: a synchronous throw (e.g. no key) becomes a rejection like any other failure.
  const value = Promise.resolve().then(run)
  cache.set(key, { at: Date.now(), value })
  value.catch(() => cache.delete(key))
  return value
}
