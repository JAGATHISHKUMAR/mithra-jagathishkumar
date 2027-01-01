import {
  decodePolyline,
  MapplsMap,
  type BBox,
  type CameraOptions,
  type FitOptions,
  type LatLng,
  type LineOptions,
  type MapplsMapOptions,
  type MarkerOptions,
  type PlaceLike,
  type RouteLike,
  type ShowPlacesOptions,
  type ShowRoutesOptions,
  type UserLocation,
} from '@mapplsworld/maps-gl'
import type { ImmersiveView, LayerStatus } from '@mapplsworld/immersive'
import { MAPPLS_API_BASE, mapplsKey } from './config'

/** Why the 3D World did not open. The callers then fall back to the tilted map. */
export type WorldRefusal = 'unsupported' | 'quota' | 'unavailable' | 'closed'
export type WorldState = { state: 'off' | 'opening' | 'loading' | 'building' | 'on'; detail?: LayerStatus['sceneDetail'] }

const OFF: WorldState = { state: 'off' }
const FOV_DEG = 50
/** Buildings are baked in full detail for close views, so 3D never opens from further out than this map zoom. */
const OPEN_ZOOM = 17
/** A device compiles the engine's shaders the first time, which can take most of a minute on a small graphics chip. */
const PATIENCE_MS = 60_000

const hex = (c?: string) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c : undefined)
const lngLat = (p: LatLng): [number, number] => [p.lng, p.lat]
export const routeLine = (r: RouteLike): [number, number][] => decodePolyline(r.geometry).map(lngLat)

/**
 * The engine's `auto` starts a computer on its medium tier. A graphics chip built into the processor draws that at some
 * 10 frames a second and compiles it for over a minute, with no building shown meanwhile; on the light tier it is quick.
 */
function startQuality(): 'low' | 'auto' {
  const gl = document.createElement('canvas').getContext('webgl2')
  const info = gl?.getExtension('WEBGL_debug_renderer_info')
  const name = String((gl && info && gl.getParameter(info.UNMASKED_RENDERER_WEBGL)) ?? '')
  gl?.getExtension('WEBGL_lose_context')?.loseContext()
  return /Intel(?!.*\bArc\b)|Radeon(\(TM\))? (Vega \d+ )?Graphics|SwiftShader|Basic Render/i.test(name) ? 'low' : 'auto'
}

/** Ask before loading the engine: a used-up quota or missing data is said plainly instead of opening an empty world. */
async function refusal(): Promise<WorldRefusal | null> {
  try {
    const key = mapplsKey()
    const r = await fetch(`${MAPPLS_API_BASE}/v1/immersive/config?key=${encodeURIComponent(key)}`, { headers: { 'X-Mappls-Key': key } })
    if (r.status === 429) return 'quota'
    if (!r.ok) return 'unavailable'
    const cfg = (await r.json()) as { datasets?: { scene?: { status?: string } } }
    return cfg.datasets?.scene?.status === 'unavailable' ? 'unavailable' : null
  } catch {
    return 'unavailable'
  }
}

/**
 * The Mappls World map, plus its 3D World (`@mapplsworld/immersive`: terrain, imagery, buildings, trees, landmarks)
 * laid over the same container. Pages keep using the ordinary map API: markers, places, lines, routes and camera moves
 * are repeated in 3D while it is open, and taps there come back as the map's own events.
 */
export class WorldMap extends MapplsMap {
  private worldView: ImmersiveView | null = null
  private worldEl: HTMLDivElement | null = null
  private worldState: WorldState = OFF
  private worldOpening: Promise<WorldRefusal | null> | null = null
  /** Counts openings and closings, so an opening that was overtaken by a close does nothing. */
  private worldRun = 0
  private worldListeners = new Set<() => void>()
  /** A simulated drive holds the 3D camera and draws its own vehicle. */
  private worldDriving = false

  private seenMarkers = new Map<string, MarkerOptions>()
  private seenPlaces: { places: PlaceLike[]; numbered: boolean; colour?: string } = { places: [], numbered: false }
  private seenLines = new Map<string, { path: string | LatLng[]; o?: LineOptions }>()
  private seenRoute: RouteLike | null = null
  private seenUser: UserLocation | null = null

  constructor(el: HTMLElement, options: MapplsMapOptions) {
    super(el, options)
  }

  // ---- The 3D World ---------------------------------------------------------------------------------

  /** The open 3D view, or null. */
  get world(): ImmersiveView | null {
    return this.worldView
  }
  getWorldState = (): WorldState => this.worldState
  onWorldChange = (fn: () => void): (() => void) => {
    this.worldListeners.add(fn)
    return () => this.worldListeners.delete(fn)
  }
  private setWorldState(s: WorldState) {
    this.worldState = s
    this.worldListeners.forEach((fn) => fn())
  }

  /** Opens the 3D World where the map is looking. Resolves null when it is open, else why it is not. */
  openWorld(): Promise<WorldRefusal | null> {
    if (this.worldView) return Promise.resolve(null)
    this.worldOpening ??= this.startWorld(++this.worldRun)
    return this.worldOpening
  }

  private async startWorld(run: number): Promise<WorldRefusal | null> {
    this.setWorldState({ state: 'opening' })
    let why: WorldRefusal | null
    try {
      // The engine is large, so it is loaded only when somebody opens 3D.
      const [engine, no] = await Promise.all([import('@mapplsworld/immersive'), refusal()])
      if (run !== this.worldRun) return 'closed'
      why = no ?? (engine.isSupported() ? null : 'unsupported')
      if (!why) this.mountWorld(engine.ImmersiveView)
    } catch {
      if (run !== this.worldRun) return 'closed'
      why = 'unavailable'
    }
    this.worldOpening = null
    if (why) {
      this.unmountWorld()
      this.setWorldState(OFF)
    }
    return why
  }

  private mountWorld(View: typeof ImmersiveView) {
    const el = document.createElement('div')
    el.setAttribute('role', 'application')
    el.setAttribute('aria-label', '3D World')
    el.style.cssText = 'position:absolute;inset:0;z-index:5;background:#cfe0ee'
    this.getContainer().appendChild(el)
    this.worldEl = el

    const cam = super.getCamera()
    const view = new View(el, {
      apiKey: mapplsKey(),
      baseUrl: new URL(MAPPLS_API_BASE, window.location.href).href,
      camera: { lookAt: cam.center, distanceM: this.distanceAt(Math.max(cam.zoom, OPEN_ZOOM), cam.center.lat), heading: cam.bearing, pitch: -35 },
      language: 'en',
      quality: startQuality(),
    })
    this.worldView = view
    this.setWorldState({ state: 'loading' })
    // Nobody sees the flat map now, so it stops refreshing its live layers.
    super.setLiveUpdates(false)

    // The ground comes first, its buildings after it: 3D is said to be ready only when both are on screen.
    view.on('firstpicture', () => {
      if (this.worldState.state === 'loading') this.setWorldState({ ...this.worldState, state: 'building' })
    })
    void view.whenSettled({ timeoutMs: PATIENCE_MS }).then(() => {
      if (this.worldView === view) this.setWorldState({ ...this.worldState, state: 'on' })
    })
    view.on('status', (s) => {
      if (s.sceneDetail !== this.worldState.detail) this.setWorldState({ ...this.worldState, detail: s.sceneDetail })
    })
    view.on('click', ({ x, y, pick }) => {
      if (!pick) return
      const location = { lat: pick.coordinate.lat, lng: pick.coordinate.lng }
      if (pick.kind !== 'marker' || !pick.id) return this.emit('click', { location, point: { x, y } })
      if (pick.id.startsWith('place|')) {
        const placeId = pick.id.slice(6)
        const index = this.seenPlaces.places.findIndex((p) => p.id === placeId)
        if (index >= 0) this.emit('place-click', { placeId, index, location: this.seenPlaces.places[index].location })
        return
      }
      const m = this.seenMarkers.get(pick.id)
      if (m) this.emit('marker-click', { id: m.id, location: m.location })
    })
    view.on('contextmenu', ({ x, y, coordinate }) => {
      if (coordinate) this.emit('longpress', { location: { lat: coordinate.lat, lng: coordinate.lng }, point: { x, y } })
    })

    this.seenMarkers.forEach((m) => this.markerIn3d(m))
    this.placesIn3d()
    this.seenLines.forEach((l, id) => this.lineIn3d(id, l.path, l.o))
    if (this.seenRoute) view.setRoute(routeLine(this.seenRoute))
    this.userIn3d()
  }

  private unmountWorld() {
    this.worldView?.destroy()
    this.worldView = null
    this.worldEl?.remove()
    this.worldEl = null
    this.worldDriving = false
  }

  /** Back to the flat map, at the place the 3D view was looking at. */
  closeWorld() {
    this.worldRun++
    this.worldOpening = null
    const look = this.worldView?.getLookAt()
    const wasOpen = !!this.worldView
    this.unmountWorld()
    if (wasOpen) {
      super.setLiveUpdates(true)
      if (look) super.jumpTo({ center: { lat: look.lookAt.lat, lng: look.lookAt.lng }, zoom: this.zoomAt(look.distanceM, look.lookAt.lat), pitch: 0, bearing: 0 })
    }
    this.setWorldState(OFF)
  }

  /** Cuts the 3D view to a street and resolves when it is drawn there (or after a minute, drawn or not). */
  async standAt(at: LatLng, heading: number): Promise<void> {
    await this.worldView?.setCamera({ lookAt: { lat: at.lat, lng: at.lng }, distanceM: 90, heading, pitch: -20 }).whenSettled({ timeoutMs: PATIENCE_MS })
  }

  /** While a drive holds the 3D camera, the page's own camera moves and position marker are left out of it. */
  setWorldDriving(on: boolean) {
    this.worldDriving = on
    this.userIn3d()
  }

  override destroy() {
    this.worldRun++
    this.unmountWorld()
    this.worldListeners.clear()
    super.destroy()
  }

  // ---- Zoom ↔ distance: the same ground height in the picture -----------------------------------------

  private groundScale(lat: number) {
    const px = this.getContainer().clientHeight || 600
    return ((78271.517 * Math.cos((lat * Math.PI) / 180)) * px) / 2 / Math.tan((FOV_DEG * Math.PI) / 360)
  }
  private distanceAt(zoom: number, lat: number) {
    return this.groundScale(lat) / 2 ** zoom
  }
  private zoomAt(distanceM: number, lat: number) {
    return Math.min(19, Math.max(3, Math.log2(this.groundScale(lat) / Math.max(1, distanceM))))
  }

  // ---- Camera ---------------------------------------------------------------------------------------

  private moveWorld(o: CameraOptions, durationMs: number) {
    const v = this.worldView
    if (!v || this.worldDriving) return
    const now = v.getLookAt()
    const at = o.center ?? now?.lookAt
    if (!at) return
    v.setCamera(
      {
        lookAt: { lat: at.lat, lng: at.lng },
        distanceM: o.zoom !== undefined ? this.distanceAt(o.zoom, at.lat) : (now?.distanceM ?? 1200),
        heading: o.bearing ?? now?.heading ?? 0,
        pitch: now ? Math.min(-20, now.pitch) : -35,
      },
      { animate: durationMs > 0, durationMs },
    )
  }
  override flyTo(o: CameraOptions) {
    if (this.worldView) this.moveWorld(o, o.duration ?? 1400)
    else super.flyTo(o)
  }
  override easeTo(o: CameraOptions) {
    if (this.worldView) this.moveWorld(o, o.duration ?? 500)
    else super.easeTo(o)
  }
  override fitBounds(target: BBox | LatLng[], o?: FitOptions) {
    if (!this.worldView) return super.fitBounds(target, o)
    this.fitWorld(typeof target[0] === 'number' ? [{ lng: target[0], lat: target[1] as number }, { lng: target[2] as number, lat: target[3] as number }] : (target as LatLng[]), o?.maxZoom)
  }
  private fitWorld(points: LatLng[], maxZoom = 17) {
    if (!points.length) return
    const lats = points.map((p) => p.lat)
    const lngs = points.map((p) => p.lng)
    const [s, n, w, e] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)]
    const lat = (s + n) / 2
    const box = this.getContainer()
    const aspect = box.clientWidth / Math.max(1, box.clientHeight)
    const high = (n - s) * 111_320
    const wide = (e - w) * 111_320 * Math.cos((lat * Math.PI) / 180)
    const need = (Math.max(high, wide / aspect) / 2 / Math.tan((FOV_DEG * Math.PI) / 360)) * 1.4
    this.moveWorld({ center: { lat, lng: (w + e) / 2 }, zoom: this.zoomAt(Math.max(need, this.distanceAt(maxZoom, lat)), lat) }, 1200)
  }

  // ---- What the pages draw, remembered and repeated in 3D ---------------------------------------------

  private markerIn3d(m: MarkerOptions) {
    const numbered = m.kind === 'numbered'
    // A pin's head holds one character; longer numbers stand beside it.
    const glyph = numbered && m.label?.length === 1 ? m.label : undefined
    this.worldView?.addMarker({
      id: m.id,
      position: m.location,
      kind: m.kind === 'you' ? 'user' : m.kind === 'dot' ? 'dot' : m.kind === 'destination' ? 'destination' : 'pin',
      color: hex(m.colour),
      glyph,
      label: glyph ? undefined : m.label,
      title: m.title ?? m.label,
    })
  }
  override addMarker(o: MarkerOptions) {
    super.addMarker(o)
    this.seenMarkers.set(o.id, o)
    this.worldView?.removeMarker(o.id)
    this.markerIn3d(o)
    return this
  }
  override moveMarker(id: string, location: LatLng) {
    super.moveMarker(id, location)
    const m = this.seenMarkers.get(id)
    if (!m) return
    const moved = { ...m, location }
    this.seenMarkers.set(id, moved)
    this.worldView?.removeMarker(id)
    this.markerIn3d(moved)
  }
  override removeMarker(id: string) {
    super.removeMarker(id)
    this.seenMarkers.delete(id)
    this.worldView?.removeMarker(id)
    return this
  }
  override clearMarkers(prefix?: string) {
    super.clearMarkers(prefix)
    for (const id of [...this.seenMarkers.keys()]) {
      if (prefix && !id.startsWith(prefix)) continue
      this.seenMarkers.delete(id)
      this.worldView?.removeMarker(id)
    }
  }

  private placesIn3d() {
    this.worldView?.clearMarkers('place|')
    const { places, numbered, colour } = this.seenPlaces
    places.forEach((p, i) => {
      const glyph = numbered && i < 9 ? String(i + 1) : undefined
      this.worldView?.addMarker({ id: `place|${p.id}`, position: p.location, kind: 'pin', color: hex(colour), glyph, label: p.name })
    })
  }
  override showPlaces(places: PlaceLike[], o?: ShowPlacesOptions) {
    super.showPlaces(places, o)
    this.seenPlaces = { places, numbered: !!o?.numbered, colour: o?.colour }
    this.placesIn3d()
    if (o?.fit && this.worldView) this.fitWorld(places.map((p) => p.location))
  }
  override clearPlaces() {
    super.clearPlaces()
    this.seenPlaces = { places: [], numbered: false }
    this.worldView?.clearMarkers('place|')
  }

  private userIn3d() {
    this.worldView?.removeMarker('user|')
    if (this.seenUser && !this.worldDriving) this.worldView?.addMarker({ id: 'user|', position: this.seenUser.location, kind: 'user', title: 'Your location' })
  }
  override showUserLocation(u: UserLocation) {
    super.showUserLocation(u)
    this.seenUser = u
    this.userIn3d()
  }
  override hideUserLocation() {
    super.hideUserLocation()
    this.seenUser = null
    this.userIn3d()
  }

  private lineIn3d(id: string, path: string | LatLng[], o?: LineOptions) {
    const points = typeof path === 'string' ? decodePolyline(path) : path
    if (points.length > 1) this.worldView?.addLine(id, points.map(lngLat), { color: hex(o?.colour), widthPx: o?.width, dashed: o?.dashed || o?.dotted, opacity: o?.opacity })
  }
  override drawLine(id: string, path: string | LatLng[], o?: LineOptions) {
    super.drawLine(id, path, o)
    this.seenLines.set(id, { path, o })
    this.lineIn3d(id, path, o)
  }
  override removeShape(id: string) {
    super.removeShape(id)
    if (this.seenLines.delete(id)) this.worldView?.removeLine(id)
  }
  override clearShapes(prefix?: string) {
    super.clearShapes(prefix)
    for (const id of [...this.seenLines.keys()]) {
      if (prefix && !id.startsWith(prefix)) continue
      this.seenLines.delete(id)
      this.worldView?.removeLine(id)
    }
  }

  override showRoutes(routes: RouteLike[], o?: ShowRoutesOptions) {
    super.showRoutes(routes, o)
    this.seenRoute = routes.find((r) => r.id === o?.selected) ?? routes[0] ?? null
    const line = this.seenRoute ? routeLine(this.seenRoute) : null
    this.worldView?.setRoute(line)
    if (line && o?.fit !== false && this.worldView) this.fitWorld(line.map(([lng, lat]) => ({ lng, lat })))
  }
  override clearRoutes() {
    super.clearRoutes()
    this.seenRoute = null
    this.worldView?.setRoute(null)
  }
}
