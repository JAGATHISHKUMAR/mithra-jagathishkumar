import { MapplsClient } from '@mapplsworld/sdk'
import { MAPPLS_API_BASE, MAPPLS_PROXY_KEY } from './config'

let client: MapplsClient | null = null

/** The shared REST client. The proxy replaces the placeholder with its server-side key. */
export function mappls(): MapplsClient {
  if (client) return client
  client = new MapplsClient({ apiKey: MAPPLS_PROXY_KEY, baseUrl: MAPPLS_API_BASE, lang: 'en' })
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
