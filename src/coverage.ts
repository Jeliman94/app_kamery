// Výpočet pokrytí: stínění zorného pole zdmi, slepá místa a hustota pixelů.
//
// Vše v metrech, stejné souřadnice jako model (x vpravo, y dolů, úhly po směru hodin).
//
// PŘEDPOKLADY (zjednodušení první verze):
// - Každá zeď je neprůhledná v celé výšce a délce (dveře ani okna se neuvažují).
// - Pokrytí je 2D: výška montáže, sklon kamery a mrtvá zóna pod kamerou se nepočítají.
// - „Vnitřek“ budovy (oblast, kde hledáme slepá místa) se odhaduje: bod je uvnitř,
//   když paprsky do většiny směrů narazí na zeď. Bez zdí se bere celá plocha.

import type { Camera, Wall } from './model'

export interface Pt {
  x: number
  y: number
}

const EPS = 1e-9

/** Vzdálenost od (ox,oy) ve směru (dx,dy) (jednotkový vektor) k nejbližší zdi, nebo Infinity. */
export function castRay(ox: number, oy: number, dx: number, dy: number, walls: Wall[], maxT = Infinity): number {
  let best = maxT
  for (const w of walls) {
    const ex = w.x2 - w.x1
    const ey = w.y2 - w.y1
    const den = dx * ey - dy * ex
    if (Math.abs(den) < EPS) continue
    const fx = w.x1 - ox
    const fy = w.y1 - oy
    const t = (fx * ey - fy * ex) / den
    const u = (fx * dy - fy * dx) / den
    if (t > 1e-6 && u >= -1e-9 && u <= 1 + 1e-9 && t < best) best = t
  }
  return best
}

/** Protíná úsečka a→b nějakou zeď? (konce úsečky se nepočítají) */
function blocked(ax: number, ay: number, bx: number, by: number, walls: Wall[]): boolean {
  const dx = bx - ax
  const dy = by - ay
  for (const w of walls) {
    const ex = w.x2 - w.x1
    const ey = w.y2 - w.y1
    const den = dx * ey - dy * ex
    if (Math.abs(den) < EPS) continue
    const fx = w.x1 - ax
    const fy = w.y1 - ay
    const t = (fx * ey - fy * ex) / den
    const u = (fx * dy - fy * dx) / den
    if (t > 1e-6 && t < 1 - 1e-6 && u >= 0 && u <= 1) return true
  }
  return false
}

const DEG = Math.PI / 180

/** Rozdíl úhlů v radiánech do intervalu (-π, π]. */
function angleDiff(a: number, b: number): number {
  let d = (a - b) % (2 * Math.PI)
  if (d > Math.PI) d -= 2 * Math.PI
  if (d <= -Math.PI) d += 2 * Math.PI
  return d
}

/**
 * Polygon viditelné části zorného pole kamery (ve metrech), oříznutý zdmi a dosahem.
 * `rangeM` lze předat menší než dosah kamery (pro zóny hustoty pixelů).
 * Vrací plochý seznam [x0, y0, x1, y1, …] vhodný pro Konva Line.
 */
export function visibilityPolygon(cam: Camera, walls: Wall[], rangeM = cam.rangeM): number[] {
  const full = cam.fovDeg >= 360
  const half = (Math.min(cam.fovDeg, 360) / 2) * DEG
  const axis = cam.angleDeg * DEG
  const start = axis - half
  const span = 2 * half

  // vzorkování oblouku po ~0,5° + paprsky těsně kolem koncových bodů zdí
  const steps = Math.max(2, Math.ceil(cam.fovDeg / 0.5))
  const angles: number[] = []
  for (let i = 0; i <= steps; i++) angles.push(start + (span * i) / steps)
  const near: Wall[] = []
  for (const w of walls) {
    // jen zdi, které mohou zasahovat do dosahu
    const d = distPointSegment(cam.x, cam.y, w)
    if (d > rangeM) continue
    near.push(w)
    for (const [px, py] of [
      [w.x1, w.y1],
      [w.x2, w.y2],
    ]) {
      const a = Math.atan2(py - cam.y, px - cam.x)
      for (const off of [-1e-4, 0, 1e-4]) {
        const rel = angleDiff(a + off, start)
        const r = rel < 0 ? rel + 2 * Math.PI : rel
        if (full || r <= span) angles.push(start + r)
      }
    }
  }
  angles.sort((a, b) => a - b)

  const pts: number[] = full ? [] : [cam.x, cam.y]
  for (const a of angles) {
    const dx = Math.cos(a)
    const dy = Math.sin(a)
    const t = castRay(cam.x, cam.y, dx, dy, near, rangeM)
    pts.push(cam.x + dx * t, cam.y + dy * t)
  }
  return pts
}

function distPointSegment(px: number, py: number, w: Wall): number {
  const ex = w.x2 - w.x1
  const ey = w.y2 - w.y1
  const len2 = ex * ex + ey * ey
  let t = len2 > 0 ? ((px - w.x1) * ex + (py - w.y1) * ey) / len2 : 0
  t = Math.max(0, Math.min(1, t))
  return Math.hypot(px - (w.x1 + t * ex), py - (w.y1 + t * ey))
}

/** Vidí kamera bod (x,y)? */
export function cameraSees(cam: Camera, x: number, y: number, walls: Wall[]): boolean {
  const dx = x - cam.x
  const dy = y - cam.y
  const d = Math.hypot(dx, dy)
  if (d > cam.rangeM) return false
  if (cam.fovDeg < 360 && d > EPS) {
    const diff = Math.abs(angleDiff(Math.atan2(dy, dx), cam.angleDeg * DEG))
    if (diff > (cam.fovDeg / 2) * DEG) return false
  }
  return !blocked(cam.x, cam.y, x, y, walls)
}

// ---------- hustota pixelů (DORI podle ČSN EN 62676-4) ----------

export const DORI_LEVELS = [
  { id: 'identify', label: 'Identifikace', ppm: 250, color: '#15803d' },
  { id: 'recognize', label: 'Rozpoznání', ppm: 125, color: '#65a30d' },
  { id: 'observe', label: 'Pozorování', ppm: 62, color: '#ca8a04' },
  { id: 'detect', label: 'Detekce', ppm: 25, color: '#ea580c' },
] as const

/** Šířka záběru ve vzdálenosti d (m). Pro rybí oko (≥ 180°) délka oblouku. */
function sceneWidth(fovDeg: number, d: number): number {
  return fovDeg < 180 ? 2 * d * Math.tan((fovDeg / 2) * DEG) : d * fovDeg * DEG
}

/** Hustota pixelů (px/m) ve vzdálenosti d. */
export function pixelDensity(resolutionPx: number, fovDeg: number, d: number): number {
  return resolutionPx / sceneWidth(fovDeg, Math.max(d, 1e-6))
}

/** Největší vzdálenost (m), kde kamera ještě dosahuje dané hustoty. */
export function distanceForDensity(resolutionPx: number, fovDeg: number, ppm: number): number {
  return resolutionPx / ppm / sceneWidth(fovDeg, 1)
}

// ---------- ohnisko ----------

/** Šířka čipu 1/2,8" (nejběžnější u IP kamer), mm. */
export const DEFAULT_SENSOR_WIDTH_MM = 5.57

export function fovFromFocal(focalMm: number, sensorWidthMm = DEFAULT_SENSOR_WIDTH_MM): number {
  return (2 * Math.atan(sensorWidthMm / (2 * focalMm))) / DEG
}

export function focalFromFov(fovDeg: number, sensorWidthMm = DEFAULT_SENSOR_WIDTH_MM): number {
  return sensorWidthMm / (2 * Math.tan((Math.min(fovDeg, 179) / 2) * DEG))
}

// ---------- mřížka pokrytí a slepá místa ----------

export interface CoverageGrid {
  /** Velikost buňky v metrech. */
  cell: number
  cols: number
  rows: number
  /** Pro každou buňku: 0 = mimo budovu, 1 = slepé místo, 2 = pokryto. */
  state: Uint8Array
  insideArea: number
  coveredArea: number
}

const INSIDE_RAYS = 16
const INSIDE_MIN_HITS = 13

/** Mapa „vnitřku“ (závisí jen na zdech, počítá se zvlášť kvůli rychlosti). */
export function insideMask(widthM: number, heightM: number, walls: Wall[], cell: number): Uint8Array {
  const cols = Math.ceil(widthM / cell)
  const rows = Math.ceil(heightM / cell)
  const mask = new Uint8Array(cols * rows)
  if (walls.length === 0) return mask.fill(1)
  const dirs: [number, number][] = []
  for (let i = 0; i < INSIDE_RAYS; i++) {
    const a = (2 * Math.PI * (i + 0.5)) / INSIDE_RAYS
    dirs.push([Math.cos(a), Math.sin(a)])
  }
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = (c + 0.5) * cell
      const y = (r + 0.5) * cell
      let hits = 0
      for (let i = 0; i < dirs.length; i++) {
        if (castRay(x, y, dirs[i][0], dirs[i][1], walls) < Infinity) hits++
        if (hits + (dirs.length - i - 1) < INSIDE_MIN_HITS) break
      }
      if (hits >= INSIDE_MIN_HITS) mask[r * cols + c] = 1
    }
  }
  return mask
}

/** Zvolí velikost buňky tak, aby mřížka měla nejvýš ~40 000 buněk (min. 0,1 m). */
export function chooseCell(widthM: number, heightM: number): number {
  const c = Math.sqrt((widthM * heightM) / 40000)
  return Math.max(0.1, Math.ceil(c * 20) / 20)
}

export function coverageGrid(
  widthM: number,
  heightM: number,
  walls: Wall[],
  cameras: Camera[],
  cell: number,
  mask: Uint8Array,
): CoverageGrid {
  const cols = Math.ceil(widthM / cell)
  const rows = Math.ceil(heightM / cell)
  const state = new Uint8Array(cols * rows)
  let inside = 0
  let covered = 0
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      if (!mask[i]) continue
      inside++
      const x = (c + 0.5) * cell
      const y = (r + 0.5) * cell
      let seen = false
      for (const cam of cameras) {
        if (cameraSees(cam, x, y, walls)) {
          seen = true
          break
        }
      }
      state[i] = seen ? 2 : 1
      if (seen) covered++
    }
  }
  return { cell, cols, rows, state, insideArea: inside * cell * cell, coveredArea: covered * cell * cell }
}

/** Kolik px canvasu připadá na jednu buňku (ostré hrany i při zvětšení v exportu). */
export const BLIND_PX_PER_CELL = 4

/** Canvas s červeně vybarvenými slepými místy (BLIND_PX_PER_CELL × BLIND_PX_PER_CELL px na buňku). */
export function blindSpotCanvas(g: CoverageGrid): HTMLCanvasElement {
  const k = BLIND_PX_PER_CELL
  const cv = document.createElement('canvas')
  cv.width = g.cols * k
  cv.height = g.rows * k
  const ctx = cv.getContext('2d')
  if (!ctx) return cv
  ctx.fillStyle = 'rgba(220, 38, 38, 0.43)'
  for (let r = 0; r < g.rows; r++) {
    for (let c = 0; c < g.cols; c++) {
      if (g.state[r * g.cols + c] === 1) ctx.fillRect(c * k, r * k, k, k)
    }
  }
  return cv
}
