/** Mappls World place search: autosuggest (GET /v1/autosuggest) while typing, text search (GET /v1/search) on Enter. */
import { MapplsError, type PlaceSummary } from '@mapplsworld/sdk'
import type { LatLng } from '../../types'
import { mappls } from './client'

export type FoundPlace = {
  id: string
  name: string
  /** One line under the name: locality, city… */
  where: string
  location: LatLng
  category?: string
  distanceM?: number
}

/** A suggestion that is not one place: a category ("ATMs") or a fuller query; choosing it runs a text search. */
export type QuerySuggestion = { label: string; q?: string; category?: string }

export type Suggestions = { places: FoundPlace[]; queries: QuerySuggestion[] }

/** Field work is local: places further than this from the officer are left out (unless nothing nearer matches). */
const LOCAL_RADIUS_M = 100_000

function preferLocal(places: FoundPlace[]): FoundPlace[] {
  const local = places.filter((p) => p.distanceM === undefined || p.distanceM <= LOCAL_RADIUS_M)
  return local.length > 0 ? local : places
}

function toFound(p: PlaceSummary): FoundPlace {
  return {
    id: p.id,
    name: p.name,
    where: p.address.where ?? p.address.formatted ?? '',
    location: p.location,
    category: p.categoryLabel,
    distanceM: p.distanceM,
  }
}

/** Suggestions for what has been typed so far, closest to `near` first. Pass a signal to drop superseded keystrokes. */
export async function suggestPlaces(q: string, near: LatLng, signal?: AbortSignal): Promise<Suggestions> {
  const { items } = await mappls().search.autosuggest({ q, near, limit: 8 }, { signal })
  const places: FoundPlace[] = []
  const queries: QuerySuggestion[] = []
  for (const s of items) {
    if (s.type === 'place') places.push(toFound(s.place))
    else if (s.type === 'category') queries.push({ label: s.label, category: s.category })
    else if (s.type === 'query') queries.push({ label: s.text, q: s.text })
  }
  return { places: preferLocal(places), queries }
}

/** Full text search ("pharmacy in Jayanagar", or a category), closest to `near` first. */
export async function searchPlaces(p: { q?: string; category?: string }, near: LatLng, signal?: AbortSignal): Promise<FoundPlace[]> {
  const res = await mappls().search.text({ ...p, near, limit: 10 }, { signal })
  return preferLocal(res.items.map(toFound))
}

/** A cancelled request (a newer keystroke replaced it): not an error to show. */
export const isAborted = (e: unknown) => (MapplsError.is(e) && e.code === 'aborted') || (e instanceof DOMException && e.name === 'AbortError')
