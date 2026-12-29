/**
 * Distance along the road for a finished work day: the fixes that counted are sent to Mappls World snap to road
 * (POST /v1/snap) in batches, and the matched geometry is measured. Called by the server with its own key
 * (MAPPLS_SERVER_KEY or its backup, never sent to an app), and metered against the organisation like any other Mappls call.
 *
 * When Mappls cannot be reached, or the key is not set, the day keeps its GPS distance and says so.
 */
import { decodePolyline6, lineLengthM, snapBatches, type Fix } from '../../shared/people.ts'
import { mapplsKeys, withMapplsKey } from '../../api/mappls.ts'
import { meter } from './billing.ts'

const MAPPLS = 'https://api.mappls.world'

export type RoadResult = { status: 'done'; metres: number; geometry: string[] } | { status: 'unavailable'; reason: string } | { status: 'too_few' }

/** The origin a publishable server key is restricted to (a secret key is sent without one, as Mappls requires). */
const serverOrigin = () => process.env.MAPPLS_SERVER_ORIGIN?.trim() || 'http://localhost:5173'

async function snapOnce(points: Fix[]): Promise<{ geometry: string }> {
  const body = {
    points: points.map((p) => ({ lat: p.lat, lng: p.lng, t: Math.round(p.t / 1000), ...(p.accuracy != null ? { accuracy: p.accuracy } : {}), ...(p.speed != null ? { speed: p.speed } : {}) })),
  }
  const r = await withMapplsKey((key) => {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Mappls-Key': key }
    if (key.startsWith('mpk_')) {
      headers.Origin = serverOrigin()
      headers.Referer = `${serverOrigin()}/`
    }
    return fetch(`${MAPPLS}/v1/snap`, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  })
  if (!r.ok) throw new Error(`snap ${r.status}`)
  const j = (await r.json()) as { geometry?: unknown }
  if (typeof j.geometry !== 'string') throw new Error('snap: no geometry')
  return { geometry: j.geometry }
}

export async function roadDistance(tenant: string, kept: Fix[]): Promise<RoadResult> {
  if (kept.length < 2) return { status: 'too_few' }
  if (!mapplsKeys().length) return { status: 'unavailable', reason: 'The server’s Mappls key is not set.' }
  const geometry: string[] = []
  let metres = 0
  try {
    for (const batch of snapBatches(kept)) {
      meter(tenant, 'mappls.api')
      const { geometry: g } = await snapOnce(batch)
      geometry.push(g)
      metres += lineLengthM(decodePolyline6(g))
    }
  } catch (e) {
    console.error('Road distance failed', e instanceof Error ? e.message : 'unknown error')
    return { status: 'unavailable', reason: 'Mappls could not be reached.' }
  }
  return { status: 'done', metres, geometry }
}
