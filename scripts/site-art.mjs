// Draws the website's illustrations: one isometric town in which every industry has its own block. An invented
// place, not a map. Every picture comes from the same few shapes below, so they stay one family.
//
//   node scripts/site-art.mjs            writes src/website/art/*.svg
//
// Grid: i runs down-right, j runs down-left, z is up. A block is 12 x 12; the town is 3 x 3 blocks with roads between.
// Town.tsx lays the route and the pins over the town on the same grid (see P and PITCH).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../src/website/art')
const U = 20
const K = 22
const n = (v) => String(Math.round(v * 10) / 10)

let seed = 7
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647)
const pick = (a) => a[Math.floor(rnd() * a.length)]

/* ---- Colour ---- */
const rgb = (h) => [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16))
const mix = (a, b, t) => '#' + rgb(a).map((v, k) => Math.round(v + (rgb(b)[k] - v) * t).toString(16).padStart(2, '0')).join('')
const dark = (c, t) => mix(c, '#1a2068', t)
const light = (c, t) => mix(c, '#ffffff', t)
const INDIGO = '#2f3fe0', PERI = '#aab2ff', GOLD = '#f5a524', CORAL = '#f2694b', LEAF = '#3fa66b', GRASS = '#a5d68b', NAVY = '#1b2357'
const WHITE = '#ffffff', CREAM = '#fff4df', SKY = '#bfe0ff', GLASS = '#8fc4f7', TILE = '#e2784f', PAVE = '#e9ecf6', WOOD = '#b57a4a'
const SKIN = ['#8d5a3b', '#a76b45', '#c08457', '#6f452d']

/* ---- The world being drawn ---- */
let items, ground, oi, oj
// Leave out what LiveBlock.tsx draws and moves itself.
let live = false
const start = () => { items = []; ground = []; oi = 0; oj = 0; seed = 7 }
const P = (i, j, z = 0) => [(i + oi - j - oj) * U, ((i + oi + j + oj) * U) / 2 - z * K]
const pts = (a) => a.map((p) => n(p[0]) + ',' + n(p[1])).join(' ')
const poly = (a, fill, extra = '') => `<polygon points="${pts(a)}" fill="${fill}"${extra}/>`
const add = (i, j, w, d, z, h, s) => items.push({ i0: i + oi, i1: i + oi + w, j0: j + oj, j1: j + oj + d, z0: z, z1: z + h, s })
const at = (m, s) => `<g transform="matrix(${m.map(n).join(' ')})">${s}</g>`
// Flat drawings laid on a surface, in grid units from its top left corner.
const onLeft = (i, j, z, s) => at([U, U / 2, 0, K, ...P(i, j, z)], s)
const onRight = (i, j, z, s) => at([U, -U / 2, 0, K, ...P(i, j, z)], s)
const onTop = (i, j, z, s) => at([U, U / 2, -U, U / 2, ...P(i, j, z)], s)
const rect = (x, y, w, h, c, r = 0) => `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${c}"${r ? ` rx="${r}"` : ''}/>`
const n2 = (v) => String(Math.round(v * 100) / 100)
const circ = (x, y, r, c) => `<circle cx="${n2(x)}" cy="${n2(y)}" r="${n2(r)}" fill="${c}"/>`
const line = (d, c, w, extra = '') => `<path d="${d}" fill="none" stroke="${c}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"${extra}/>`

// Later things are nearer the eye. a is behind b when it is wholly smaller on an axis and b on none.
function sorted() {
  const e = 1e-6
  const less = (a, b) => a.i1 <= b.i0 + e || a.j1 <= b.j0 + e || a.z1 <= b.z0 + e
  const behind = items.map((b) => items.filter((a) => a !== b && less(a, b) && !less(b, a)))
  const done = new Set(), out = []
  const visit = (k, path) => {
    const it = items[k]
    if (done.has(it) || path.has(it)) return
    path.add(it)
    for (const a of behind[k]) visit(items.indexOf(a), path)
    done.add(it)
    out.push(it.s)
  }
  items.map((it, k) => [it.i1 + it.j1, k]).sort((a, b) => a[0] - b[0]).forEach(([, k]) => visit(k, new Set()))
  return out.join('')
}

/* ---- Shapes ---- */
const boxSvg = (i, j, w, d, z, h, c, o = {}) =>
  poly([P(i, j + d, z + h), P(i + w, j + d, z + h), P(i + w, j + d, z), P(i, j + d, z)], o.lc ?? dark(c, 0.1)) +
  poly([P(i + w, j + d, z + h), P(i + w, j, z + h), P(i + w, j, z), P(i + w, j + d, z)], o.rc ?? dark(c, 0.27)) +
  poly([P(i, j, z + h), P(i + w, j, z + h), P(i + w, j + d, z + h), P(i, j + d, z + h)], o.tc ?? light(c, 0.12)) +
  (o.L ? onLeft(i, j + d, z + h, o.L) : '') + (o.R ? onRight(i + w, j + d, z + h, o.R) : '') + (o.T ? onTop(i, j, z + h, o.T) : '')
const box = (i, j, w, d, z, h, c, o) => add(i, j, w, d, z, h, boxSvg(i, j, w, d, z, h, c, o))
const flat = (i, j, w, d, c, extra = '') => ground.push(onTop(i, j, 0, rect(0, 0, w, d, c, extra)))
const shadow = (i, j, w, d, a = 0.13) => ground.push(poly([P(i, j), P(i + w, j), P(i + w + 0.9, j + 0.5), P(i + w + 0.9, j + d + 0.5), P(i + 0.9, j + d + 0.5), P(i, j + d)], NAVY, ` opacity="${a}"`))

function windows(w, h, cols, rows, c = GLASS, o = {}) {
  const mx = o.mx ?? 0.35, top = o.top ?? 0.4, bottom = o.bottom ?? 0.4, gx = o.gx ?? 0.28, gy = o.gy ?? 0.35
  const ww = (w - 2 * mx - gx * (cols - 1)) / cols, hh = (h - top - bottom - gy * (rows - 1)) / rows
  let s = ''
  for (let a = 0; a < cols; a++) for (let b = 0; b < rows; b++) s += rect(mx + a * (ww + gx), top + b * (hh + gy), ww, hh, rnd() < 0.22 ? light(c, 0.5) : c, 0.05)
  return s
}
function gable(i, j, w, d, z, h, c, along = 'i', wall = CREAM) {
  const v = 0.25
  let s
  if (along === 'i') {
    const m = j + d / 2, a = i - v, b = i + w + v, f = j + d + v, k = j - v, lo = z - 0.12
    s = poly([P(a, m, z + h), P(b, m, z + h), P(b, k, lo), P(a, k, lo)], dark(c, 0.18)) + poly([P(i + w, j + d, z), P(i + w, j, z), P(i + w, m, z + h)], dark(wall, 0.27)) + poly([P(a, m, z + h), P(b, m, z + h), P(b, f, lo), P(a, f, lo)], c)
    for (let k2 = 1; k2 < 4; k2++) { const t = k2 / 4; const q = (x) => P(x, m + (f - m) * t, z + h + (lo - z - h) * t); s += line(`M${pts([q(a)])}L${pts([q(b)])}`, dark(c, 0.14), 1) }
  } else {
    const m = i + w / 2, a = j - v, b = j + d + v, f = i + w + v, k = i - v, lo = z - 0.12
    s = poly([P(m, a, z + h), P(m, b, z + h), P(k, b, lo), P(k, a, lo)], light(c, 0.1)) + poly([P(i, j + d, z), P(i + w, j + d, z), P(m, j + d, z + h)], dark(wall, 0.1)) + poly([P(m, a, z + h), P(m, b, z + h), P(f, b, lo), P(f, a, lo)], dark(c, 0.15))
    for (let k2 = 1; k2 < 4; k2++) { const t = k2 / 4; const q = (y) => P(m + (f - m) * t, y, z + h + (lo - z - h) * t); s += line(`M${pts([q(a)])}L${pts([q(b)])}`, dark(c, 0.27), 1) }
  }
  add(i, j, w, d, z, h, s)
}
function awning(i, j, w, z, c, out = 0.9, side = 'L') {
  const k = Math.max(4, Math.round(w / 0.42))
  let s = ''
  for (let a = 0; a < k; a++) {
    const u = (w * a) / k, v = (w * (a + 1)) / k, col = a % 2 ? WHITE : c
    const q = side === 'L' ? (x, o, y) => P(i + x, j + o, y) : (x, o, y) => P(i + o, j + x, y)
    s += poly([q(u, 0, z), q(v, 0, z), q(v, out, z - 0.5), q(u, out, z - 0.5)], side === 'L' ? col : dark(col, 0.1))
    s += poly([q(u, out, z - 0.5), q(v, out, z - 0.5), q(v, out, z - 0.75), q(u, out, z - 0.75)], dark(col, side === 'L' ? 0.14 : 0.28))
  }
  if (side === 'L') add(i, j, w, out, z - 0.75, 0.75, s)
  else add(i, j, out, w, z - 0.75, 0.75, s)
}
function cylSvg(i, j, r, z, h, c, tc) {
  const [x, y] = P(i, j, z), [, t] = P(i, j, z + h), rx = r * U * 1.414, ry = rx / 2
  const body = (from, to, f) => `<path d="M${n(x + from)} ${n(t)}V${n(y)}A${n(rx)} ${n(ry)} 0 0 0 ${n(x + to)} ${n(y + (to === rx ? 0 : ry))}V${n(t + (to === rx ? 0 : ry))}Z" fill="${f}"/>`
  return body(-rx, rx, dark(c, 0.24)) + `<path d="M${n(x - rx)} ${n(t)}V${n(y)}A${n(rx)} ${n(ry)} 0 0 0 ${n(x + rx * 0.2)} ${n(y + ry * 0.98)}V${n(t)}Z" fill="${dark(c, 0.06)}"/>` + `<ellipse cx="${n(x)}" cy="${n(t)}" rx="${n(rx)}" ry="${n(ry)}" fill="${tc ?? light(c, 0.2)}"/>`
}
const cyl = (i, j, r, z, h, c, tc) => add(i - r, j - r, 2 * r, 2 * r, z, h, cylSvg(i, j, r, z, h, c, tc))

const dropShadow = (i, j, r) => { const [x, y] = P(i, j); ground.push(`<ellipse cx="${n(x + r * 6)}" cy="${n(y + r * 2)}" rx="${n(r * U * 1.3)}" ry="${n(r * U * 0.62)}" fill="${NAVY}" opacity="0.14"/>`) }
function tree(i, j, s = 1, c = pick([LEAF, '#54b878', '#2f8f68'])) {
  const [x, y] = P(i, j)
  dropShadow(i, j, 0.6 * s)
  const r = 17 * s, cy = y - 38 * s
  add(i - 0.4 * s, j - 0.4 * s, 0.8 * s, 0.8 * s, 0, 2.4 * s, `<path d="M${n(x - 2.6 * s)} ${n(y)}h${n(5.2 * s)}l${n(-1.2 * s)} ${n(-26 * s)}h${n(-2.8 * s)}z" fill="${WOOD}"/>` +
    [[0, 0, r, dark(c, 0.18)], [-r * 0.62, r * 0.32, r * 0.7, dark(c, 0.08)], [r * 0.58, r * 0.36, r * 0.68, dark(c, 0.28)], [-r * 0.18, -r * 0.22, r * 0.84, c], [-r * 0.4, -r * 0.45, r * 0.42, light(c, 0.24)]].map(([a, b, q, f]) => circ(x + a, cy + b, q, f)).join(''))
}
function palm(i, j, s = 1) {
  const [x, y] = P(i, j), tx = x + 7 * s, ty = y - 74 * s
  dropShadow(i, j, 0.5 * s)
  const leaf = (dx, dy, c) => `<path d="M${n(tx)} ${n(ty)}Q${n(tx + dx * 0.55)} ${n(ty + dy - 15 * s)} ${n(tx + dx)} ${n(ty + dy)}Q${n(tx + dx * 0.5)} ${n(ty + dy * 0.55 - 3 * s)} ${n(tx)} ${n(ty)}Z" fill="${c}"/>`
  add(i - 0.3, j - 0.3, 0.6, 0.6, 0, 3.5 * s, line(`M${n(x)} ${n(y)}Q${n(x - 1)} ${n(y - 42 * s)} ${n(tx)} ${n(ty)}`, WOOD, n(4 * s)) +
    leaf(-32 * s, 13 * s, '#2f8f68') + leaf(33 * s, 14 * s, '#277d5a') + leaf(-25 * s, -7 * s, '#54b878') + leaf(28 * s, -5 * s, LEAF) + leaf(-11 * s, 23 * s, LEAF) + leaf(14 * s, 24 * s, '#2f8f68') + circ(tx - 2 * s, ty + 3 * s, 2.6 * s, '#9a5b34') + circ(tx + 3 * s, ty + 4 * s, 2.4 * s, '#824a2a'))
}
function bush(i, j, s = 1, c = LEAF) {
  const [x, y] = P(i, j)
  add(i - 0.3, j - 0.3, 0.6, 0.6, 0, 0.6, circ(x - 6 * s, y - 5 * s, 7 * s, dark(c, 0.1)) + circ(x + 6 * s, y - 5 * s, 7 * s, dark(c, 0.24)) + circ(x, y - 9 * s, 8 * s, c))
}
// hat: 'cap' | 'helmet' | 'guard'; hold: 'tablet' | 'box' | 'bag'
function person(i, j, c = pick([CORAL, GOLD, '#6d7bf0', LEAF, '#d85a9a']), o = {}) {
  const [x, y0] = P(i, j, o.z ?? 0), s = o.s ?? 1.36, y = y0, skin = o.skin ?? pick(SKIN), legs = o.legs ?? NAVY
  const q = (a) => n(a * s), X = (a) => n(x + a * s), Y = (a) => n(y - a * s)
  if (!o.z) dropShadow(i, j, 0.26)
  let g = `<path d="M${X(-4)} ${Y(13)}L${X(-3.6)} ${Y(0)}H${X(-0.6)}L${X(0)} ${Y(9)}L${X(0.6)} ${Y(0)}H${X(3.6)}L${X(4)} ${Y(13)}Z" fill="${legs}"/>`
  if (o.sari) g = `<path d="M${X(-4)} ${Y(15)}L${X(-6)} ${Y(0)}H${X(6)}L${X(4)} ${Y(15)}Z" fill="${dark(c, 0.12)}"/>`
  g += `<path d="M${X(-5.4)} ${Y(12)}V${Y(20)}Q${X(-5.4)} ${Y(25)} ${X(0)} ${Y(25)}T${X(5.4)} ${Y(20)}V${Y(12)}Z" fill="${c}"/><path d="M${X(1)} ${Y(12)}V${Y(24.9)}Q${X(5.4)} ${Y(24.6)} ${X(5.4)} ${Y(20)}V${Y(12)}Z" fill="${dark(c, 0.16)}"/>`
  if (o.vest) g += `<path d="M${X(-3)} ${Y(12)}V${Y(24)}M${X(3)} ${Y(12)}V${Y(24)}" stroke="${WHITE}" stroke-width="${q(1.4)}"/>`
  if (o.sari) g += `<path d="M${X(-4.6)} ${Y(23)}L${X(4)} ${Y(12)}H${X(5.4)}V${Y(15)}L${X(-2)} ${Y(25)}Z" fill="${light(c, 0.45)}"/>`
  g += circ(x, y - 29.5 * s, 4.6 * s, skin)
  if (o.hat === 'helmet') g += `<path d="M${X(-5.4)} ${Y(30)}a${q(5.4)} ${q(5.8)} 0 0 1 ${q(10.8)} 0h${q(1.4)}v${q(1.3)}h${q(-12.6)}z" fill="${o.hc ?? GOLD}"/>`
  else if (o.hat) g += `<path d="M${X(-5)} ${Y(30.5)}a${q(5)} ${q(4.8)} 0 0 1 ${q(10)} 0h${q(o.hat === 'cap' ? 2.6 : 1)}v${q(1.2)}h${q(o.hat === 'cap' ? -12.6 : -12)}z" fill="${o.hc ?? NAVY}"/>`
  else g += `<path d="M${X(-4.8)} ${Y(29.5)}a${q(4.8)} ${q(5.2)} 0 0 1 ${q(9.6)} 0q${q(-4)} ${q(-2.6)} ${q(-9.6)} 0z" fill="#2a1a18"/>${o.sari ? circ(x + 4 * s, y - 27 * s, 2.6 * s, '#2a1a18') : ''}`
  if (o.hold === 'tablet') g += `<path d="M${X(-9)} ${Y(20)}l${q(8)} ${q(3.4)}v${q(6)}l${q(-8)} ${q(-3.4)}z" fill="${NAVY}"/><path d="M${X(-8.2)} ${Y(18.8)}l${q(6.4)} ${q(2.7)}v${q(4)}l${q(-6.4)} ${q(-2.7)}z" fill="${SKY}"/>`
  if (o.hold === 'box') g += `<path d="M${X(-8)} ${Y(20)}l${q(6)} ${q(3)}v${q(7)}l${q(-6)} ${q(-3)}z" fill="#d79a5c"/><path d="M${X(-2)} ${Y(17)}l${q(6)} ${q(-3)}v${q(7)}l${q(-6)} ${q(3)}z" fill="#b97b40"/><path d="M${X(-8)} ${Y(20)}l${q(6)} ${q(-3)}l${q(6)} ${q(3)}l${q(-6)} ${q(3)}z" fill="#efbd83"/>`
  if (o.hold === 'bag') g += `<rect x="${X(4)}" y="${Y(13)}" width="${q(6.6)}" height="${q(6)}" rx="1" fill="${WOOD}"/>`
  add(i - 0.25, j - 0.25, 0.5, 0.5, o.z ?? 0, 1.7, g)
}
function van(i, j, along = 'i', c = WHITE, stripe = INDIGO, o = {}) {
  const wheel = (u) => circ(u, 1.62, 0.34, '#1d2447') + circ(u, 1.62, 0.15, '#c9d0ea')
  const side = rect(0, 0.72, 2.5, 0.28, stripe) + (o.cross ? rect(1.05, 0.12, 0.2, 0.6, INDIGO) + rect(0.83, 0.32, 0.64, 0.2, INDIGO) : '')
  let s
  if (along === 'i') {
    shadow(i, j, 3.5, 1.6)
    s = boxSvg(i, j, 2.5, 1.6, 0.3, 1.65, c, { L: side }) + (o.beacon ? boxSvg(i + 1.9, j + 0.4, 0.3, 0.8, 1.95, 0.2, CORAL) : '') + boxSvg(i + 2.5, j, 1, 1.6, 0.3, 1.15, c === WHITE ? stripe : c, { L: rect(0.12, 0.12, 0.62, 0.42, SKY), R: rect(0.14, 0.1, 1.32, 0.46, SKY) + rect(0.12, 0.76, 0.26, 0.17, GOLD) + rect(1.22, 0.76, 0.26, 0.17, GOLD) }) + onLeft(i, j + 1.6, 1.95, wheel(0.62) + wheel(2.86))
    add(i, j, 3.5, 1.6, 0, 2, s)
  } else {
    shadow(i, j, 1.6, 3.5)
    s = boxSvg(i, j, 1.6, 2.5, 0.3, 1.65, c, { R: side }) + (o.beacon ? boxSvg(i + 0.4, j + 1.9, 0.8, 0.3, 1.95, 0.2, CORAL) : '') + boxSvg(i, j + 2.5, 1.6, 1, 0.3, 1.15, c === WHITE ? stripe : c, { R: rect(0.26, 0.12, 0.62, 0.42, SKY), L: rect(0.14, 0.1, 1.32, 0.46, SKY) + rect(0.12, 0.76, 0.26, 0.17, GOLD) + rect(1.22, 0.76, 0.26, 0.17, GOLD) }) + onRight(i + 1.6, j + 3.5, 1.95, wheel(0.64) + wheel(2.88))
    add(i, j, 1.6, 3.5, 0, 2, s)
  }
}
function scooter(i, j, c = GOLD, o = {}) {
  dropShadow(i + 0.9, j, 0.5)
  const skin = SKIN[1]
  const s = circ(0.35, 1.72, 0.3, '#1d2447') + circ(0.35, 1.72, 0.12, '#c9d0ea') + circ(1.85, 1.72, 0.3, '#1d2447') + circ(1.85, 1.72, 0.12, '#c9d0ea') +
    line('M1.85 1.7L1.55 0.82L1.32 0.78', dark(c, 0.3), 0.1) +
    `<path d="M0.1 1.5Q0.1 1.1 0.5 1.08H0.98Q1.05 1.5 1.3 1.5L1.42 0.98L1.62 1L1.76 1.45L1.5 1.68H0.72Z" fill="${c}"/>` + rect(0.3, 0.98, 0.72, 0.13, NAVY, 0.05) +
    (o.box ? rect(-0.24, 0.24, 0.66, 0.74, o.box, 0.05) + rect(-0.24, 0.5, 0.66, 0.12, WHITE) : '') +
    line('M0.75 0.98L1.15 1.06L1.18 1.46', NAVY, 0.19) + `<path d="M0.55 1.02Q0.5 0.42 0.8 0.36Q1.05 0.36 1.02 1.02Z" fill="${o.shirt ?? INDIGO}"/>` + line('M0.85 0.52L1.1 0.74L1.36 0.78', dark(o.shirt ?? INDIGO, 0.2), 0.13) +
    circ(0.88, 0.14, 0.2, skin) + `<path d="M0.62 0.16A0.27 0.27 0 0 1 1.16 0.12L1.16 0.18L0.95 0.12L0.9 0.28L0.66 0.3Z" fill="${o.helmet ?? GOLD}"/>`
  add(i, j - 0.2, 2.2, 0.4, 0, 2, onLeft(i, j, 2, s))
}
const parcel = (i, j, s = 0.8, z = 0, c = '#d9a066') => box(i, j, s, s, z, s * 0.8, c, { T: rect(s * 0.4, 0, s * 0.2, s, light(c, 0.5)), L: rect(s * 0.4, 0, s * 0.2, s * 0.25, light(c, 0.4)) })
function lamp(i, j) {
  const [x, y] = P(i, j)
  add(i - 0.1, j - 0.1, 0.2, 0.2, 0, 3, line(`M${n(x)} ${n(y)}V${n(y - 58)}q0 -6 9 -6`, NAVY, 2) + `<ellipse cx="${n(x + 11)}" cy="${n(y - 62)}" rx="5" ry="2.4" fill="#ffe2a0"/>`)
}
const tank = (i, j, z) => { cyl(i, j, 0.38, z, 0.75, '#2b3158'); cyl(i, j, 0.16, z + 0.75, 0.14, '#2b3158') }
const chiller = (i, j, z, w = 1.6, d = 1.3) => box(i, j, w, d, z, 0.8, '#d9dff2', { T: circ(w * 0.28, d / 2, 0.34, '#8d98c4') + circ(w * 0.74, d / 2, 0.34, '#8d98c4') + circ(w * 0.28, d / 2, 0.12, WHITE) + circ(w * 0.74, d / 2, 0.12, WHITE), L: [0.15, 0.35, 0.55].map((y) => rect(0.15, y, w - 0.3, 0.09, '#9aa5cf')).join('') })
const solar = (i, j, z, w = 2, d = 1.2) => add(i, j, w, d, z, 0.5, poly([P(i, j, z + 0.5), P(i + w, j, z + 0.5), P(i + w, j + d, z + 0.08), P(i, j + d, z + 0.08)], '#2a49b8') + [1, 2, 3].map((k) => line(`M${pts([P(i + (w * k) / 4, j, z + 0.5)])}L${pts([P(i + (w * k) / 4, j + d, z + 0.08)])}`, '#9db4ff', 1)).join('') + line(`M${pts([P(i, j + d / 2, z + 0.29)])}L${pts([P(i + w, j + d / 2, z + 0.29)])}`, '#9db4ff', 1))
const parapet = (w, d, c) => rect(0, 0, w, d, light(c, 0.5)) + rect(0.2, 0.2, w - 0.4, d - 0.4, dark(c, 0.06))
const door = (x, h, c = WOOD, w = 0.75) => rect(x, h - 1.35, w, 1.35, c) + circ(x + w * 0.8, h - 0.65, 0.05, GOLD)
const cross = (x, y, s, c) => rect(x - s / 6, y - s / 2, s / 3, s, c) + rect(x - s / 2, y - s / 6, s, s / 3, c)
const fence = (i, j, len, along, c = WHITE) => {
  const L = Math.round(len / 0.5), s = []
  const q = (a, z) => (along === 'i' ? P(i + a, j, z) : P(i, j + a, z))
  s.push(line(`M${pts([q(0, 0.75)])}L${pts([q(len, 0.75)])}M${pts([q(0, 0.35)])}L${pts([q(len, 0.35)])}`, dark(c, 0.1), 2))
  for (let k = 0; k <= L; k++) s.push(line(`M${pts([q((len * k) / L, 0)])}L${pts([q((len * k) / L, 1)])}`, c, 2.6))
  add(i, j, along === 'i' ? len : 0.05, along === 'i' ? 0.05 : len, 0, 1, s.join(''))
}
function board(i, j, w, h, art, z = 0.5, c = WHITE) {
  shadow(i, j, w, 0.3, 0.1)
  box(i + 0.3, j, 0.16, 0.16, 0, z, NAVY); box(i + w - 0.46, j, 0.16, 0.16, 0, z, NAVY)
  box(i, j, w, 0.25, z, h, c, { lc: c, L: art })
}

/* ---- The blocks: 12 x 12 each ---- */
const lawn = (c) => flat(0, 0, 12, 12, c)
const BLOCKS = {
  microfinance() {
    lawn(GRASS)
    ground.push(onTop(0, 0, 0, `<path d="M0 5.4H4.6A3.4 3.4 0 1 1 8.6 9.6V12H6.6V9.8A3.4 3.4 0 0 1 4 7.2H0Z" fill="#f0dcae"/>`))
    const field = (i, j, w, d) => { flat(i, j, w, d, '#7fbf62'); for (let k = 0; k < 5; k++) flat(i, j + (d * k) / 5, w, d / 10, '#5ea54c') }
    field(0.5, 9, 4.6, 2.6)
    shadow(0.9, 0.9, 4, 3)
    box(0.9, 0.9, 4, 3, 0, 2, CREAM, { L: door(1.6, 2, INDIGO) + rect(0.4, 0.6, 0.75, 0.65, GLASS) + rect(2.8, 0.6, 0.75, 0.65, GLASS), R: rect(1.05, 0.6, 0.9, 0.65, GLASS) })
    gable(0.9, 0.9, 4, 3, 2, 1.5, TILE, 'i', CREAM)
    shadow(7.2, 0.7, 3.6, 3)
    box(7.2, 0.7, 3.6, 3, 0, 1.9, '#9ed0ff', { L: door(0.5, 1.9, CORAL) + rect(1.9, 0.55, 1, 0.65, WHITE), R: rect(1, 0.55, 0.9, 0.65, WHITE) })
    gable(7.2, 0.7, 3.6, 3, 1.9, 1.4, '#d1603f', 'i', '#9ed0ff')
    palm(6, 1.6, 1.1); palm(11.3, 5, 1); tree(0.8, 7.6, 0.9); bush(5.2, 3.9, 0.8); bush(11.4, 10.9)
    // The group meeting under the big tree.
    tree(6.4, 6.6, 1.75, '#46ad70')
    person(4.9, 7.4, CORAL, { sari: 1 }); person(5.4, 8.6, '#d85a9a', { sari: 1 }); person(6.6, 9.1, GOLD, { sari: 1 }); person(8, 8.6, '#7b61d9', { sari: 1 }); person(8.9, 7.4, '#18a19a', { sari: 1 })
    person(8.6, 6, INDIGO, { hold: 'tablet', hat: 'cap' })
    scooter(9.3, 10.3, CORAL, { shirt: '#6d7bf0' })
  },
  fmcg() {
    lawn('#f3e3cd')
    flat(0, 6.4, 12, 3.7, '#c7cde2'); for (let k = 0; k < 6; k++) flat(0.5 + k * 2, 8.15, 1, 0.16, WHITE)
    const shop = (i, w, h, c, a, sign, rows) => {
      shadow(i, 1.2, w, 3.6)
      box(i, 1.2, w, 3.6, 0, h, c, { L: windows(w, h - 2.5, 3, rows, GLASS, { bottom: 0.1 }) + rect(0.15, h - 2.45, w - 0.3, 0.62, sign, 0.06) + rect(0.45, h - 2.24, w - 1.6, 0.2, WHITE, 0.1) + rect(0.25, h - 1.55, w - 0.5, 1.55, '#5b3b3a') + [0, 1, 2].map((r) => [0, 1, 2, 3, 4].map((k) => rect(0.4 + k * ((w - 0.8) / 5), h - 1.3 + r * 0.45, 0.32, 0.3, [GOLD, CORAL, LEAF, SKY, '#d85a9a'][(k + r) % 5])).join('')).join(''), R: windows(3.6, h, 3, rows + 1), T: parapet(w, 3.6, c) })
      awning(i, 4.8, w, 1.95, a)
    }
    shop(0.4, 3.5, 4.4, '#ffd98f', CORAL, INDIGO, 1); shop(4.1, 3.6, 6.2, '#ffb59f', INDIGO, '#c23f2a', 2); shop(7.9, 3.6, 4.8, '#bfe6cf', LEAF, '#1f7a4c', 1)
    tank(1.3, 2, 4.4); tank(5, 2.2, 6.2); tank(9, 2.1, 4.8); solar(5.6, 2.4, 6.2, 1.8, 1.4)
    if (!live) { van(2.2, 7.2, 'i', WHITE, CORAL); parcel(6.2, 5.95, 0.9, 0, GOLD); parcel(7.2, 5.95, 0.9, 0, CORAL); parcel(6.7, 5.95, 0.8, 0.75, SKY) }
    person(8.8, 6.1, INDIGO, { hold: 'tablet', hat: 'cap' }); person(9.8, 6.2, GOLD); person(2.4, 11.3, '#d85a9a', { sari: 1, hold: 'bag' })
    tree(1, 11, 0.95); tree(10.9, 11, 1); bush(4, 11.2); bush(5, 11.4, 0.8); person(8.4, 11.5, LEAF)
  },
  service() {
    lawn('#cfe0f7')
    flat(6.6, 6.6, 5.4, 5.4, '#b5c4e4'); flat(0.6, 7.6, 5.2, 3.8, GRASS)
    shadow(0.8, 0.8, 5.2, 5.2, 0.16)
    const wall = (s) => rect(0, 0, 5.2, 8.2, s) + Array.from({ length: 7 }, (_, r) => Array.from({ length: 5 }, (_, k) => rect(0.22 + k * 0.98, 0.35 + r * 1.08, 0.84, 0.82, rnd() < 0.2 ? '#e4f4ff' : r < 3 ? '#7db8f5' : '#6aa8ec')).join('')).join('')
    box(0.8, 0.8, 5.2, 5.2, 0, 8.2, '#5c86e8', { L: wall('#3f63cf') + rect(0.22, 6.83, 4.76, 1.37, '#20307f') + rect(2.1, 6.95, 1, 1.25, SKY), R: wall('#2f4db3'), T: parapet(5.2, 5.2, '#8fa9ee') })
    chiller(1.3, 1.4, 8.2, 1.9, 1.5); chiller(3.6, 1.4, 8.2, 1.9, 1.5); tank(1.9, 4.6, 8.2)
    person(4, 4.2, GOLD, { hat: 'helmet', vest: 1, z: 8.2 })
    // The lift: a glass shaft on the outside, with its car.
    box(6, 2.2, 1.1, 1.5, 0, 7.4, '#dff0ff', { L: rect(0, 0, 1.1, 7.4, '#c5e2ff') + (live ? '' : rect(0.12, 3, 0.86, 1.4, GOLD)), R: rect(0, 0, 1.5, 7.4, '#a9cff8') + (live ? '' : rect(0.15, 3, 1.2, 1.4, '#e08f12')) + [1.4, 2.8, 4.6, 6].map((y) => rect(0, y, 1.5, 0.08, '#7da9dc')).join('') })
    shadow(8.2, 0.9, 3.2, 3.4)
    box(8.2, 0.9, 3.2, 3.4, 0, 2.6, WHITE, { L: rect(0.3, 0.9, 1.6, 1.7, '#9aa5cf') + [1.2, 1.55, 1.9, 2.25].map((y) => rect(0.3, y, 1.6, 0.07, '#7783b3')).join('') + door(2.15, 2.6, INDIGO), R: windows(3.4, 2.6, 3, 1, GLASS, { bottom: 1.1 }), T: parapet(3.2, 3.4, WHITE) })
    solar(8.7, 1.4, 2.6, 2.2, 1.6)
    // A generator set.
    shadow(8.4, 5.5, 2.6, 1.2)
    box(8.4, 5.5, 2.6, 1.2, 0, 1.5, GOLD, { L: rect(0.2, 0.3, 1.2, 0.8, '#b36f06') + [0.45, 0.65, 0.85].map((y) => rect(0.3, y, 1, 0.08, GOLD)).join('') + rect(1.75, 0.3, 0.55, 0.55, NAVY) })
    cyl(9, 5.9, 0.12, 1.5, 0.8, '#6a7299')
    person(7.4, 7.6, CORAL, { hat: 'helmet', vest: 1, hold: 'tablet' })
    if (!live) van(7.4, 9.4, 'i', WHITE, INDIGO)
    tree(1.6, 8.6, 1); tree(4.6, 10.4, 1.1); bush(3, 10.6); bush(5.4, 8.1, 0.8); lamp(11.4, 8.4)
  },
  delivery() {
    lawn('#dfe4fb')
    flat(0, 6.6, 12, 5.4, '#b9c2e6'); for (let k = 0; k < 6; k++) flat(0.5 + k * 2, 10.2, 1, 0.16, WHITE)
    for (let k = 0; k < 3; k++) { flat(0.9 + k * 2.5, 6.6, 0.12, 2.6, GOLD) }
    shadow(0.6, 0.6, 7.8, 5.4, 0.16)
    const dock = (x, open) => rect(x, 1.35, 1.7, 1.85, open ? '#2a2f5f' : '#e6eaf8') + (open ? rect(x + 0.2, 2.35, 0.7, 0.85, '#d9a066') + rect(x + 0.95, 2.6, 0.55, 0.6, '#efbd83') : [1.6, 1.95, 2.3, 2.65].map((y) => rect(x, y, 1.7, 0.07, '#b4bee2')).join(''))
    box(0.6, 0.6, 7.8, 5.4, 0, 3.2, GOLD, { L: rect(0, 0, 7.8, 0.85, INDIGO) + rect(0.5, 0.3, 2.8, 0.24, WHITE, 0.1) + dock(0.5, 1) + dock(3, 0) + dock(5.5, 1), R: rect(0, 0, 5.4, 0.85, '#2331b8') + windows(5.4, 3.2, 4, 1, SKY, { top: 1.2, bottom: 1.2 }), T: parapet(7.8, 5.4, '#ffd58a') + [1.2, 3.6, 6].map((x) => rect(x, 1.1, 0.9, 3.2, SKY)).join('') })
    chiller(4.7, 1, 3.2, 1, 1)
    shadow(9.4, 1.2, 2.2, 2.8)
    box(9.4, 1.2, 2.2, 2.8, 0, 2.4, '#ffc4b3', { L: door(0.4, 2.4, NAVY) + rect(1.35, 0.8, 0.6, 0.6, WHITE), R: rect(0.9, 0.7, 1, 0.7, WHITE) }); gable(9.4, 1.2, 2.2, 2.8, 2.4, 1.1, CORAL, 'j', '#ffc4b3')
    parcel(10, 4.4, 0.6)
    van(3.45, 6.4, 'j', WHITE, CORAL)
    parcel(0.8, 7, 1); parcel(1.9, 7.2, 0.85, 0, '#c98a4d'); parcel(1.15, 7.1, 0.8, 0.8, '#efbd83')
    person(6.4, 7.2, CORAL, { hold: 'box', hat: 'cap' }); person(1.4, 9.6, INDIGO, { hold: 'tablet' })
    if (!live) scooter(7.8, 10.9, CORAL, { box: INDIGO, shirt: GOLD, helmet: NAVY })
    tree(11.2, 6.2, 0.95); bush(9.2, 5.2, 0.8); tree(0.9, 11.3, 0.8)
  },
  inspection() {
    lawn('#d5ecdc')
    flat(0.3, 7, 11.4, 4.6, '#bcdcc8')
    shadow(0.8, 0.8, 6.3, 5, 0.16)
    box(0.8, 0.8, 6.3, 5, 0, 2.7, '#f6f1e6', { L: windows(6.3, 2.7, 6, 1, GLASS, { top: 0.6, bottom: 1.1 }) + rect(0, 2.35, 6.3, 0.35, LEAF), R: rect(1.4, 0.8, 2.2, 1.9, '#90a0c4') + [1.1, 1.45, 1.8, 2.15].map((y) => rect(1.4, y, 2.2, 0.08, '#6e7da5')).join('') + rect(0, 2.35, 1.4, 0.35, '#2b7a4e') + rect(3.6, 2.35, 1.4, 0.35, '#2b7a4e') })
    // Saw-tooth roof.
    for (let k = 0; k < 3; k++) {
      const a = 0.8 + k * 2.1, b = a + 2.1
      add(a, 0.8, 2.1, 5, 2.7, 1.5, poly([P(a, 0.8, 4.2), P(b, 0.8, 2.7), P(b, 5.8, 2.7), P(a, 5.8, 4.2)], light('#ef8a5f', 0.05)) + poly([P(a, 5.8, 4.2), P(b, 5.8, 2.7), P(a, 5.8, 2.7)], dark('#f6f1e6', 0.12)))
    }
    cyl(8.4, 1.5, 0.42, 0, 6.6, '#f0efe9'); cyl(8.4, 1.5, 0.43, 5.2, 0.6, CORAL); cyl(9.9, 1.5, 0.42, 0, 5.4, '#f0efe9'); cyl(9.9, 1.5, 0.43, 4.1, 0.6, CORAL)
    cyl(9, 4.3, 1.05, 0, 2.6, '#c9d6ee'); cyl(11, 5.1, 0.75, 0, 1.9, '#c9d6ee')
    const tick = (y, ok) => rect(0.4, y, 0.62, 0.55, live ? '#dfe3f5' : ok ? LEAF : GOLD, 0.12) + (live ? '' : ok ? line(`M0.54 ${n2(y + 0.28)}L0.67 ${n2(y + 0.4)}L0.9 ${n2(y + 0.15)}`, WHITE, 0.1) : line(`M0.71 ${n2(y + 0.13)}V${n2(y + 0.29)}M0.71 ${n2(y + 0.42)}V${n2(y + 0.43)}`, WHITE, 0.1)) + rect(1.25, y + 0.08, 1.7, 0.15, NAVY, 0.07) + rect(1.25, y + 0.35, 1.1, 0.12, '#b9c2e0', 0.06)
    board(1.3, 8.8, 3.5, 4.1, rect(1.15, -0.2, 1.2, 0.42, NAVY, 0.1) + tick(0.55, 1) + tick(1.4, 1) + tick(2.25, 0) + tick(3.1, 1), 0.5)
    person(5.9, 9.6, INDIGO, { hat: 'helmet', hold: 'tablet', vest: 1 }); person(7.2, 8.8, CORAL, { hat: 'helmet', hc: WHITE })
    const cone = (i, j) => { const [x, y] = P(i, j); add(i - 0.2, j - 0.2, 0.4, 0.4, 0, 0.6, `<path d="M${n(x - 6)} ${n(y)}L${n(x - 1.4)} ${n(y - 15)}h2.8L${n(x + 6)} ${n(y)}Z" fill="${CORAL}"/><path d="M${n(x - 4.2)} ${n(y - 5)}h8.4l-1.1 -4h-6.2z" fill="${WHITE}"/>`) }
    cone(8.8, 8); cone(9.8, 8); cone(10.8, 8)
    parcel(9.2, 9.6, 1, 0, '#7fb4ea'); parcel(10.3, 9.7, 0.9, 0, GOLD)
    tree(0.6, 7.2, 0.9); tree(7.2, 11.2, 1); bush(5.8, 11.5)
  },
  pharma() {
    lawn('#dcdffb')
    flat(0.4, 6.9, 11.2, 4.7, '#c3c9f3')
    shadow(0.7, 0.9, 6.6, 4.6, 0.16)
    box(0.7, 0.9, 6.6, 4.6, 0, 2.4, WHITE, { L: windows(6.6, 2.4, 6, 1, GLASS, { bottom: 0.7 }), R: windows(4.6, 2.4, 4, 1, GLASS, { bottom: 0.7 }), T: parapet(6.6, 4.6, WHITE) })
    box(1.6, 1.3, 4.2, 3.6, 2.4, 4.6, '#f7f8ff', { L: windows(4.2, 4.6, 4, 4, GLASS, { top: 1.55 }) + rect(1.45, 0.22, 1.3, 1.1, INDIGO, 0.15) + cross(2.1, 0.77, 0.75, WHITE), R: windows(3.6, 4.6, 3, 4, GLASS, { top: 1.55 }) + rect(1.2, 0.22, 1.2, 1.1, '#2331b8', 0.15) + cross(1.8, 0.77, 0.75, WHITE), T: rect(0, 0, 4.2, 3.6, '#c3c9f3') + circ(2.1, 1.8, 1.4, INDIGO) + circ(2.1, 1.8, 1.2, '#4353ea') + rect(1.55, 1.1, 0.25, 1.4, WHITE) + rect(2.4, 1.1, 0.25, 1.4, WHITE) + rect(1.55, 1.68, 1, 0.25, WHITE) })
    awning(2.6, 5.5, 2.4, 1.7, INDIGO, 1.1)
    shadow(8.7, 1.2, 2.8, 3.2)
    box(8.7, 1.2, 2.8, 3.2, 0, 2.9, '#bfe9d2', { L: rect(0.15, 0.25, 2.5, 0.65, '#1f8a55', 0.08) + cross(0.55, 0.57, 0.4, WHITE) + rect(0.95, 0.47, 1.4, 0.2, WHITE, 0.1) + rect(0.3, 1.45, 1.15, 1.45, SKY) + door(1.75, 2.9, '#1f8a55'), R: windows(3.2, 2.9, 3, 1, WHITE, { bottom: 1.2, top: 0.9 }), T: parapet(2.8, 3.2, '#bfe9d2') })
    awning(8.7, 4.4, 2.8, 1.85, LEAF)
    van(0.9, 7.8, 'i', WHITE, INDIGO, { cross: 1, beacon: 1 })
    person(5.2, 7.4, WHITE, { legs: '#9aa5cf' }); person(6.5, 7.6, INDIGO, { hold: 'bag' })
    // A big medicine bottle and two capsules.
    dropShadow(9, 9.2, 1)
    cyl(9, 9.2, 0.95, 0, 2.2, '#ff9a4d'); add(8.05, 8.25, 1.9, 1.9, 2.2, 1, cylSvg(9, 9.2, 0.78, 2.2, 0.75, WHITE))
    { const [x, y] = P(9, 9.2, 1.15); const q = items.at(-2); q.s += `<path d="M${n(x - 26.9)} ${n(y - 13)}V${n(y + 9)}A26.9 13.4 0 0 0 ${n(x + 26.9)} ${n(y + 9)}V${n(y - 13)}A26.9 13.4 0 0 1 ${n(x - 26.9)} ${n(y - 13)}Z" fill="#fff"/>${cross(x, y + 12, 15, INDIGO)}` }
    const pill = (i, j, c, a) => { const [x, y] = P(i, j); add(i - 0.4, j - 0.4, 0.8, 0.8, 0, 0.5, `<g transform="translate(${n(x)} ${n(y - 7)}) rotate(${a})"><rect x="-17" y="-7" width="34" height="14" rx="7" fill="${WHITE}"/><path d="M0 -7H10A7 7 0 0 1 10 7H0Z" fill="${c}"/><rect x="-11" y="-4.4" width="21" height="2.4" rx="1.2" fill="#fff" opacity=".7"/></g>`) }
    if (!live) { pill(11, 10, CORAL, -24); pill(9.9, 11.2, INDIGO, 20) }
    tree(0.9, 11.2, 0.95); tree(4.6, 11, 1.05); bush(6.2, 11.3); palm(11.4, 6.6, 0.9)
  },
  security() {
    lawn('#c9cfe6')
    flat(5, 5.6, 2.2, 6.4, '#8d97c1'); flat(0.6, 6.6, 4, 4.2, GRASS); flat(7.6, 6.6, 3.8, 4.2, GRASS)
    shadow(1.1, 0.8, 6.4, 4.4, 0.18)
    box(1.1, 0.8, 6.4, 4.4, 0, 2.6, '#6d7bf0', { L: windows(6.4, 2.6, 7, 1, '#cfe6ff', { bottom: 0.9 }) + rect(4.3, 1.1, 1.4, 1.5, '#1b2357'), R: windows(4.4, 2.6, 4, 1, '#cfe6ff', { bottom: 0.9 }), T: parapet(6.4, 4.4, '#8b97f5') })
    box(1.9, 1.2, 3.6, 3.2, 2.6, 4.2, '#4353ea', { L: windows(3.6, 4.2, 4, 4, '#ffd98f'), R: windows(3.2, 4.2, 3, 4, '#ffd98f'), T: parapet(3.6, 3.2, '#8b97f5') })
    chiller(2.5, 1.7, 6.8)
    // Patrol round with its checkpoints.
    ground.push(onTop(0, 0, 0, line('M6.1 11.4V6.3H9.6V1', GOLD, 0.2, ' stroke-dasharray="0.32 0.42"')))
    for (const [a, b] of [[6.1, 6.3], [9.6, 6.3], [9.6, 2.4]]) ground.push(onTop(0, 0, 0, circ(a, b, 0.42, GOLD) + circ(a, b, 0.2, WHITE)))
    fence(0.4, 11.4, 4.3, 'i'); fence(7.6, 11.4, 4, 'i'); fence(11.6, 0.4, 11, 'j')
    shadow(8, 9.2, 1.6, 1.6)
    box(8, 9.2, 1.6, 1.6, 0, 2, WHITE, { L: rect(0.25, 0.35, 1.1, 0.75, GLASS) + rect(0, 1.75, 1.6, 0.25, CORAL), R: rect(0.25, 0.35, 1.1, 0.75, GLASS) + rect(0, 1.75, 1.6, 0.25, '#c9472c') }); box(7.8, 9, 2, 2, 2, 0.25, NAVY)
    // The boom barrier.
    box(7.3, 11.1, 0.3, 0.3, 0, 1.2, CORAL)
    if (!live) { let s = ''; for (let k = 0; k < 8; k++) s += line(`M${pts([P(7.4 - k * 0.35, 11.3, 1 + k * 0.17)])}L${pts([P(7.4 - (k + 1) * 0.35, 11.3, 1 + (k + 1) * 0.17)])}`, k % 2 ? CORAL : WHITE, 4.5); add(4.6, 11.45, 2.6, 0.1, 0.9, 1.6, s) }
    // Camera on a pole.
    { const [x, y] = P(10.9, 8.2); add(10.8, 8.1, 0.2, 0.2, 0, 4, line(`M${n(x)} ${n(y)}V${n(y - 80)}h-10`, NAVY, 2.4) + `<g transform="translate(${n(x - 20)} ${n(y - 79)}) rotate(18)"><rect x="-8" y="-4" width="18" height="9" rx="2" fill="#fff"/><circle cx="-8" cy="0.5" r="3.4" fill="${CORAL}"/></g>`) }
    person(4.4, 11.9, NAVY, { hat: 'guard', hc: CORAL, legs: '#10163b' }); person(9.7, 4.4, NAVY, { hat: 'guard', hc: CORAL, hold: 'tablet', legs: '#10163b' })
    tree(1.5, 7.6, 1); tree(3.6, 9.8, 1.1); tree(10.6, 1.4, 0.95); bush(1.6, 10.2); bush(8.6, 7.4, 0.8); if (!live) van(5.35, 6.4, 'j', '#f4f6ff', NAVY)
  },
  park() {
    lawn(GRASS)
    ground.push(onTop(0, 0, 0, `<path d="M2 6C1.4 2.6 5 1.4 7.4 2.4S11 4.8 9.8 7.4S5 10.6 3.4 9.4S2.3 7.6 2 6Z" fill="#f0dcae"/><path d="M2.7 6C2.3 3.4 5 2.2 7.2 3.1S10 5.2 9.1 7S5.2 9.7 4 8.7S2.9 7.4 2.7 6Z" fill="#6cb9f2"/><path d="M4.4 5.2h1.6M6.4 6.6h1.5M4.6 7.6h1" stroke="#c4e6ff" stroke-width=".14" stroke-linecap="round"/>`))
    for (const [a, b, s] of [[1, 1, 1.1], [3.2, 0.9, 0.9], [9.6, 1.1, 1.2], [11.2, 3, 1], [0.9, 4, 0.95], [1, 10.6, 1.15], [11, 9.4, 1.1], [8.8, 11, 1], [5.6, 11.2, 0.9]]) tree(a, b, s)
    palm(11, 6.4, 1); person(3.4, 10.6, CORAL); person(4.4, 10.9, INDIGO); person(10, 8.6, GOLD, { sari: 1 }); bush(7, 1.2); bush(2.4, 2.8, 0.8)
  },
  office() {
    lawn('#dfe4fb')
    flat(4.6, 7, 2.8, 5, '#c3cbee'); flat(0.6, 7.4, 3.6, 4, GRASS); flat(7.8, 7.4, 3.6, 4, GRASS)
    shadow(1.6, 1.2, 8.6, 5.4, 0.16)
    box(1.6, 1.2, 8.6, 5.4, 0, 3, WHITE, { L: windows(8.6, 3, 8, 2, GLASS, { gy: 0.25 }) + rect(3.5, 1.5, 1.6, 1.5, INDIGO), R: windows(5.4, 3, 5, 2, GLASS, { gy: 0.25 }), T: parapet(8.6, 5.4, WHITE) })
    box(3, 2, 5.4, 3.6, 3, 2.6, INDIGO, { L: windows(5.4, 2.6, 6, 2, PERI, { gy: 0.25 }), R: windows(3.6, 2.6, 4, 2, PERI, { gy: 0.25 }), T: parapet(5.4, 3.6, '#5a68f0') })
    solar(3.6, 2.6, 5.6, 2, 1.4); solar(6, 2.6, 5.6, 2, 1.4); awning(4.8, 6.6, 2.2, 1.7, GOLD, 1)
    tree(1.6, 8.6, 1.05); tree(3.2, 10.6, 0.95); tree(9, 8.8, 1.1); tree(10.6, 10.8, 1); bush(8.2, 10.8); person(5.4, 9, CORAL, { hold: 'bag' }); person(6.5, 10, GOLD, { sari: 1 })
  },
}

/* ---- Small pictures for the four steps ---- */
const STEPS = {
  account() {
    flat(0, 0, 7, 7, '#ffd98f')
    board(1, 2.4, 3.9, 4.1, rect(0.35, 0.4, 1.5, 0.24, NAVY, 0.1) + [1, 1.75].map((y) => rect(0.35, y, 3.2, 0.5, '#e7eaff', 0.1) + rect(0.5, y + 0.17, 1.4, 0.16, PERI, 0.08)).join('') + rect(0.35, 2.75, 3.2, 0.65, INDIGO, 0.25) + rect(1.3, 3, 1.3, 0.16, WHITE, 0.08), 0.3)
    person(5.2, 4.4, CORAL, { s: 1.5, sari: 1 }); bush(1.2, 5.4, 1.1); bush(6.3, 1.2)
  },
  setup() {
    flat(0, 0, 7, 7, '#c9cfff')
    shadow(1.2, 1.2, 4.4, 4.4)
    box(1.2, 1.2, 4.4, 4.4, 0, 1.1, INDIGO, { L: windows(4.4, 1.1, 4, 1, PERI, { top: 0.25, bottom: 0.25 }), R: windows(4.4, 1.1, 4, 1, PERI, { top: 0.25, bottom: 0.25 }) })
    box(1.2, 1.2, 4.4, 4.4, 1.9, 0.9, GOLD, { L: rect(0.4, 0.3, 2, 0.24, WHITE, 0.1), R: rect(0.4, 0.3, 1.4, 0.24, WHITE, 0.1) })
    box(1.2, 1.2, 4.4, 4.4, 3.6, 0.9, WHITE, { L: circ(0.6, 0.45, 0.22, LEAF) + rect(1.1, 0.34, 2.2, 0.22, '#c3cbee', 0.1), R: circ(0.6, 0.45, 0.22, CORAL) + rect(1.1, 0.34, 1.6, 0.22, '#aab4dd', 0.1), T: circ(2.2, 2.2, 1.25, '#e7eaff') + line('M1.7 2.75L2.65 2.95L2 1.1', LEAF, 0.3) })
  },
  team() {
    flat(0, 0, 7, 7, '#bfe7cf')
    person(0.9, 2.4, '#7b61d9', { s: 1.7 }); person(2.4, 0.9, CORAL, { s: 1.7, sari: 1 }); person(2, 5, GOLD, { s: 1.7, hat: 'helmet', vest: 1 }); person(3.4, 3.4, INDIGO, { s: 1.9, hold: 'tablet' }); person(5, 2, '#18a19a', { s: 1.7, hold: 'bag' }); person(4.5, 6, '#d85a9a', { s: 1.7, sari: 1 }); person(6, 4.5, CORAL, { s: 1.7, hat: 'cap', hold: 'box' })
  },
  day() {
    flat(0, 0, 7, 7, '#ffc4b3')
    ground.push(onTop(0, 0, 0, line('M0.6 5.2H4.9V1.6', WHITE, 0.95) + line('M0.6 5.2H4.9V1.6', INDIGO, 0.36)))
    scooter(1.1, 5.2, GOLD, { box: CORAL, shirt: INDIGO, helmet: NAVY })
    tree(1.6, 1.6, 1.2); bush(6.2, 6.1); bush(3.1, 2.9, 0.9)
    const [x, y] = P(4.9, 1.6); add(4.7, 1.4, 0.4, 0.4, 0, 3, `<ellipse cx="${n(x)}" cy="${n(y)}" rx="13" ry="6" fill="${NAVY}" opacity=".2"/><path d="M${n(x)} ${n(y)}c-6-16-25-26-25-47a25 25 0 0 1 50 0c0 21-19 31-25 47z" fill="${CORAL}"/><circle cx="${n(x)}" cy="${n(y - 47)}" r="10" fill="#fff"/>`)
  },
}

/* ---- Files ---- */
const svg = (x, y, w, h, s) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[x, y, w, h].map(n).join(' ')}" width="${n(w)}" height="${n(h)}">${s}</svg>\n`
// The base a block stands on.
const slab = (a, b, w, d, c, t = 0.7) => boxSvg(a, b, w, d, -t, t, c)
const save = (name, s) => { writeFileSync(join(OUT, name + '.svg'), s); console.log(name.padEnd(16), Math.round(s.length / 1024) + ' KB') }
mkdirSync(OUT, { recursive: true })

const EDGE = { microfinance: '#c08a4d', fmcg: '#d9a97c', service: '#7f9bd6', delivery: '#8d9ae0', inspection: '#7db596', pharma: '#949ee6', security: '#6b75a8' }
live = true
for (const k of Object.keys(EDGE)) {
  start()
  BLOCKS[k]()
  save(k, svg(-262, -190, 524, 460, slab(-0.4, -0.4, 12.8, 12.8, EDGE[k], 0.9) + ground.join('') + sorted()))
}
live = false
for (const [k, draw] of Object.entries(STEPS)) {
  start()
  draw()
  save('step-' + k, svg(-156, -86, 312, 250, slab(-0.25, -0.25, 7.5, 7.5, NAVY, 0.5) + ground.join('') + sorted()))
}

// The town: its roads, and each block apart, so Town.tsx can raise them one by one and drive traffic between the rows.
// Town.tsx places block [name, a, b] at grid (a * PITCH, b * PITCH).
start()
let roads = slab(-3, -3, 48, 48, '#3d49a8', 1.3) + onTop(-3, -3, 0, rect(0, 0, 48, 48, '#6c78b4'))
for (const c of [-1.5, 13.5, 28.5, 43.5]) for (let q = -1.5; q < 43; q += 2.5) roads += onTop(0, 0, 0, rect(c - 0.07, q, 0.14, 1.1, '#c3caec') + rect(q, c - 0.07, 1.1, 0.14, '#c3caec'))
save('town-roads', svg(-965, -230, 1930, 1230, roads))
for (const k of Object.keys(BLOCKS)) {
  start()
  BLOCKS[k]()
  save('town-' + k, svg(-262, -190, 524, 460, boxSvg(-0.25, -0.25, 12.5, 12.5, 0, 0.12, PAVE) + ground.join('') + sorted()))
}

// Traffic, each way along both axes, centred on the drawing's origin. "-back" drives away from the viewer.
const wheels = (at1, at2) => circ(at1, 1.62, 0.34, '#1d2447') + circ(at1, 1.62, 0.15, '#c9d0ea') + circ(at2, 1.62, 0.34, '#1d2447') + circ(at2, 1.62, 0.15, '#c9d0ea')
const vehicle = (name, draw) => { start(); draw(); save(name, svg(-75, -70, 150, 120, ground.join('') + sorted())) }
vehicle('van-i', () => van(-1.75, -0.8, 'i', WHITE, INDIGO))
vehicle('van-j', () => van(-0.8, -1.75, 'j', WHITE, CORAL))
const doors = rect(0.14, 0.14, 0.62, 1.1, '#d5dbf2') + rect(0.84, 0.14, 0.62, 1.1, '#d5dbf2') + rect(0.1, 1.32, 0.26, 0.17, CORAL) + rect(1.24, 1.32, 0.26, 0.17, CORAL)
vehicle('van-i-back', () => { shadow(-1.75, -0.8, 3.5, 1.6); add(-1.75, -0.8, 3.5, 1.6, 0, 2, boxSvg(-1.75, -0.8, 1, 1.6, 0.3, 1.15, GOLD, { L: rect(0.26, 0.12, 0.62, 0.42, SKY) }) + boxSvg(-0.75, -0.8, 2.5, 1.6, 0.3, 1.65, WHITE, { L: rect(0, 0.72, 2.5, 0.28, GOLD), R: doors }) + onLeft(-1.75, 0.8, 1.95, wheels(0.64, 2.88))) })
vehicle('van-j-back', () => { shadow(-0.8, -1.75, 1.6, 3.5); add(-0.8, -1.75, 1.6, 3.5, 0, 2, boxSvg(-0.8, -1.75, 1.6, 1, 0.3, 1.15, LEAF, { R: rect(0.12, 0.12, 0.62, 0.42, SKY) }) + boxSvg(-0.8, -0.75, 1.6, 2.5, 0.3, 1.65, WHITE, { R: rect(0, 0.72, 2.5, 0.28, LEAF), L: doors }) + onRight(0.8, 1.75, 1.95, wheels(0.62, 2.86))) })
vehicle('scooter-i', () => scooter(-1.1, 0, CORAL, { box: INDIGO, shirt: GOLD, helmet: NAVY }))
