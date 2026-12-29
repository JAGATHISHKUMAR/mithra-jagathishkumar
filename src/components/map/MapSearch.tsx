import type { MapplsMap } from '@mapplsworld/maps-gl'
import { Loader2, MapPin, Search, Tag, User, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { describeMapplsError } from '../../services/mappls/errors'
import { isAborted, searchPlaces, suggestPlaces, type FoundPlace, type QuerySuggestion } from '../../services/mappls/search'
import type { LatLng } from '../../types'

/** A record from MITHRA's own (synthetic) data that matches the typed words, e.g. a customer. */
export type LocalMatch = { id: string; label: string; sub: string }

type Option =
  | { kind: 'local'; item: LocalMatch }
  | { kind: 'place'; place: FoundPlace }
  | { kind: 'query'; query: QuerySuggestion }

type Lookup = { status: 'idle' } | { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ok'; mode: 'suggest' | 'search'; places: FoundPlace[]; queries: QuerySuggestion[] }

const MIN_CHARS = 2
const DEBOUNCE_MS = 300
const SEARCH_COLOUR = '#2f3fe0'

const km = (m?: number) => (m === undefined ? '' : m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`)

/**
 * Place search over a Mappls World map: suggestions while typing (Mappls Autosuggest), a full search on Enter
 * (Mappls Text Search). Picking a place flies there and marks it; `actions` adds buttons to the picked place's card.
 * `localMatches` lists the app's own records (customers…) above the Mappls results.
 */
export function MapSearch({
  map,
  near,
  placeholder = 'Search places in Bengaluru',
  localMatches,
  onPickLocal,
  onPick,
  actions,
  className = '',
}: {
  map: MapplsMap | null
  near: LatLng
  placeholder?: string
  localMatches?: (q: string) => LocalMatch[]
  onPickLocal?: (id: string) => void
  onPick?: (place: FoundPlace | null) => void
  actions?: (place: FoundPlace) => ReactNode
  className?: string
}) {
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [lookup, setLookup] = useState<Lookup>({ status: 'idle' })
  const [picked, setPicked] = useState<FoundPlace | null>(null)
  const controller = useRef<AbortController | null>(null)
  const listId = useId()
  const inputRef = useRef<HTMLInputElement>(null)
  const nearRef = useRef(near)
  useEffect(() => {
    nearRef.current = near
  }, [near])

  const run = (task: (signal: AbortSignal) => Promise<Lookup>) => {
    controller.current?.abort()
    const c = new AbortController()
    controller.current = c
    setLookup({ status: 'loading' })
    task(c.signal).then(
      (l) => !c.signal.aborted && setLookup(l),
      (error) => !c.signal.aborted && !isAborted(error) && setLookup({ status: 'error', error }),
    )
  }

  // Suggestions while typing, debounced so a word costs one request, not one per letter.
  const trimmed = q.trim()
  // A picked place puts its name in the box: that is not a new query.
  const isPicked = picked !== null
  useEffect(() => {
    if (trimmed.length < MIN_CHARS) {
      controller.current?.abort()
      return
    }
    if (isPicked) return
    const t = setTimeout(() => {
      run(async (signal) => {
        const s = await suggestPlaces(trimmed, nearRef.current, signal)
        return { status: 'ok', mode: 'suggest', ...s }
      })
    }, DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [trimmed, isPicked])

  useEffect(() => () => controller.current?.abort(), [])

  const fullSearch = (p: { q?: string; category?: string }) => {
    setOpen(true)
    setActive(-1)
    run(async (signal) => {
      const places = await searchPlaces(p, nearRef.current, signal)
      return { status: 'ok', mode: 'search', places, queries: [] }
    })
  }

  // Draw the places found: numbered results of a full search, or the one place picked.
  const shown = picked ? [picked] : lookup.status === 'ok' && lookup.mode === 'search' && open ? lookup.places : []
  useEffect(() => {
    if (!map) return
    if (shown.length === 0) {
      map.clearPlaces()
      return
    }
    map.showPlaces(shown, { numbered: shown.length > 1, fit: shown.length > 1, selected: picked?.id, colour: SEARCH_COLOUR, padding: 64 })
    // `shown` is rebuilt each render; its ids say whether it changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, shown.map((p) => p.id).join('|'), picked?.id])

  // Clicking a numbered result on the map picks it.
  const results = useMemo(() => (lookup.status === 'ok' ? lookup.places : []), [lookup])
  const pickRef = useRef<(p: FoundPlace) => void>(() => {})
  useEffect(() => {
    if (!map) return
    return map.on('place-click', ({ placeId }) => {
      const p = results.find((r) => r.id === placeId)
      if (p) pickRef.current(p)
    })
  }, [map, results])

  useEffect(() => () => map?.clearPlaces(), [map])

  const pick = (p: FoundPlace) => {
    setPicked(p)
    setOpen(false)
    setQ(p.name)
    map?.flyTo({ center: p.location, zoom: Math.max(map.getCamera().zoom, 16) })
    onPick?.(p)
  }
  useEffect(() => {
    pickRef.current = pick
  })

  const clear = () => {
    controller.current?.abort()
    setQ('')
    setPicked(null)
    setLookup({ status: 'idle' })
    setOpen(false)
    onPick?.(null)
    inputRef.current?.focus()
  }

  const locals = trimmed.length >= MIN_CHARS && localMatches ? localMatches(trimmed).slice(0, 4) : []
  const options: Option[] = [
    ...locals.map((item) => ({ kind: 'local' as const, item })),
    ...results.map((place) => ({ kind: 'place' as const, place })),
    ...(lookup.status === 'ok' ? lookup.queries.slice(0, 3).map((query) => ({ kind: 'query' as const, query })) : []),
  ]

  const choose = (o: Option) => {
    if (o.kind === 'local') {
      setOpen(false)
      setQ('')
      onPickLocal?.(o.item.id)
    } else if (o.kind === 'place') pick(o.place)
    else {
      setQ(o.query.label)
      fullSearch(o.query.category ? { category: o.query.category } : { q: o.query.q ?? o.query.label })
    }
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setOpen(true)
      if (options.length === 0) return
      const d = e.key === 'ArrowDown' ? 1 : -1
      setActive((i) => (i + d + options.length) % options.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (open && active >= 0 && options[active]) choose(options[active])
      else if (trimmed.length >= MIN_CHARS) fullSearch({ q: trimmed })
    } else if (e.key === 'Escape') {
      if (open) setOpen(false)
      else if (q) clear()
    }
  }

  const showList = open && trimmed.length >= MIN_CHARS && !picked
  const err = lookup.status === 'error' ? describeMapplsError(lookup.error) : null
  const optionId = (i: number) => `${listId}-o${i}`

  return (
    <div className={`relative ${className}`}>
      <div className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 shadow-card focus-within:border-brand-500 focus-within:ring-2 focus-within:ring-brand-500/20">
        {lookup.status === 'loading' ? <Loader2 className="size-4 shrink-0 animate-spin text-ink-500" aria-hidden /> : <Search className="size-4 shrink-0 text-ink-500" aria-hidden />}
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-label="Search places"
          aria-autocomplete="list"
          aria-expanded={showList}
          aria-controls={listId}
          aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
          value={q}
          placeholder={placeholder}
          onChange={(e) => {
            setQ(e.target.value)
            setPicked(null)
            setOpen(true)
            setActive(-1)
            if (e.target.value.trim().length < MIN_CHARS) setLookup({ status: 'idle' })
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKeyDown}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm text-ink-900 outline-none placeholder:text-ink-500 [&::-webkit-search-cancel-button]:hidden"
        />
        {q && (
          <button type="button" onClick={clear} aria-label="Clear search" className="rounded-md p-1 text-ink-500 hover:bg-canvas hover:text-ink-900">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      {showList && (
        <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded-xl border border-line bg-surface py-1 shadow-card">
          <ul id={listId} role="listbox" aria-label="Search results">
            {options.map((o, i) => (
              <li
                key={o.kind === 'local' ? `l:${o.item.id}` : o.kind === 'place' ? `p:${o.place.id}` : `q:${o.query.label}`}
                id={optionId(i)}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(o)}
                onMouseEnter={() => setActive(i)}
                className={`flex cursor-pointer items-start gap-2.5 px-3 py-2 text-sm ${i === active ? 'bg-brand-50' : ''}`}
              >
                {o.kind === 'local' && (
                  <>
                    <User className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate font-medium text-ink-900">{o.item.label}</span>
                      <span className="block truncate text-xs text-ink-500">{o.item.sub}</span>
                    </span>
                  </>
                )}
                {o.kind === 'place' && (
                  <>
                    {lookup.status === 'ok' && lookup.mode === 'search' ? (
                      <span className="mt-0.5 grid size-4 shrink-0 place-items-center rounded-full bg-brand-600 text-[10px] font-semibold text-white" aria-hidden>
                        {i - locals.length + 1}
                      </span>
                    ) : (
                      <MapPin className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />
                    )}
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-ink-900">{o.place.name}</span>
                      <span className="block truncate text-xs text-ink-500">{[o.place.category, o.place.where].filter(Boolean).join(' · ')}</span>
                    </span>
                    {o.place.distanceM !== undefined && <span className="shrink-0 text-xs tabular-nums text-ink-500">{km(o.place.distanceM)}</span>}
                  </>
                )}
                {o.kind === 'query' && (
                  <>
                    <Tag className="mt-0.5 size-4 shrink-0 text-ink-500" aria-hidden />
                    <span className="text-ink-700">
                      Search “<span className="font-medium text-ink-900">{o.query.label}</span>”
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
          {lookup.status === 'ok' && options.length === 0 && <p className="px-3 py-2 text-sm text-ink-500">No places found for “{trimmed}”.</p>}
          {lookup.status === 'loading' && options.length === 0 && <p className="px-3 py-2 text-sm text-ink-500">Searching…</p>}
          {err && (
            <div role="alert" className="px-3 py-2 text-sm text-red-900">
              <p className="font-medium">{err.title}</p>
              <p className="text-xs">{err.message}</p>
            </div>
          )}
          {lookup.status === 'ok' && lookup.mode === 'suggest' && results.length > 0 && <p className="px-3 pb-1 pt-1.5 text-[11px] text-ink-500">Press Enter to show all results on the map</p>}
          <p className="border-t border-line px-3 pt-1.5 text-[11px] text-ink-500">Places: Mappls World Search{locals.length > 0 ? ' · People: synthetic demo data' : ''}</p>
        </div>
      )}

      {picked && (
        <div className="mt-1.5 rounded-xl border border-line bg-surface p-3 shadow-card" role="region" aria-label="Selected place">
          <div className="flex items-start gap-2">
            <MapPin className="mt-0.5 size-4 shrink-0 text-brand-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold text-ink-900">{picked.name}</p>
              <p className="truncate text-xs text-ink-500">{[picked.category, picked.where].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" onClick={clear} aria-label="Close place" className="rounded-md p-1 text-ink-500 hover:bg-canvas hover:text-ink-900">
              <X className="size-4" aria-hidden />
            </button>
          </div>
          {actions && <div className="mt-2">{actions(picked)}</div>}
        </div>
      )}
    </div>
  )
}
