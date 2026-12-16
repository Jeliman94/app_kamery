// Datový model projektu.
//
// Souřadnice: všechny polohy jsou v METRECH, počátek (0,0) je levý horní roh
// obrázku půdorysu, osa x vpravo, osa y DOLŮ (stejně jako v obrázku a v Konvě).
// Úhly ve stupních: 0° = směr +x (vpravo), kladný úhel se otáčí PO směru
// hodinových ručiček (protože osa y míří dolů).

export const PROJECT_FORMAT = 'kamery-project'
export const PROJECT_VERSION = 1

export interface Background {
  /** Obrázek půdorysu jako data URL (PNG/JPG/SVG/WebP). */
  dataUrl: string
  widthPx: number
  heightPx: number
}

/** Zeď jako úsečka v metrech. */
export interface Wall {
  id: string
  x1: number
  y1: number
  x2: number
  y2: number
}

export interface Camera {
  id: string
  name: string
  /** Poloha v metrech. */
  x: number
  y: number
  /** Směr osy záběru ve stupních (0 = vpravo, po směru hodin). */
  angleDeg: number
  /** Horizontální úhel záběru (FOV) ve stupních. */
  fovDeg: number
  /** Dosah v metrech. */
  rangeM: number
}

export interface Project {
  format: typeof PROJECT_FORMAT
  version: typeof PROJECT_VERSION
  name: string
  background: Background | null
  /** Měřítko: kolik pixelů obrázku odpovídá jednomu metru. */
  pxPerMeter: number
  /** true, jakmile uživatel měřítko nastavil podle známé délky. */
  scaleCalibrated: boolean
  walls: Wall[]
  cameras: Camera[]
}

/** Výchozí měřítko, dokud uživatel nekalibruje (předpoklad: 50 px = 1 m). */
export const DEFAULT_PX_PER_METER = 50

/** Plocha pro kreslení bez obrázku, v pixelech. */
export const EMPTY_CANVAS_PX = { width: 2000, height: 1500 }

export const CAMERA_DEFAULTS = {
  angleDeg: 0,
  fovDeg: 90,
  rangeM: 10,
}

const CAMERA_COLORS = ['#2563eb', '#dc2626', '#16a34a', '#9333ea', '#ea580c', '#0891b2', '#ca8a04', '#db2777']

/** Barva kamery odvozená z jejího id, aby se neměnila po smazání jiné kamery. */
export function cameraColor(id: string): string {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  return CAMERA_COLORS[Math.abs(h) % CAMERA_COLORS.length]
}

export function newId(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 10)}`
}

export function emptyProject(): Project {
  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: 'Nový projekt',
    background: null,
    pxPerMeter: DEFAULT_PX_PER_METER,
    scaleCalibrated: false,
    walls: [],
    cameras: [],
  }
}

export function normalizeAngle(deg: number): number {
  const a = deg % 360
  return a < 0 ? a + 360 : a
}

export function distance(x1: number, y1: number, x2: number, y2: number): number {
  return Math.hypot(x2 - x1, y2 - y1)
}

/**
 * Změní měřítko a přepočítá polohy kamer a zdí tak, aby zůstaly na stejném
 * místě obrázku. Dosah kamer (fyzická vlastnost) zůstává v metrech.
 */
export function rescaleProject(p: Project, newPxPerMeter: number): Project {
  const k = p.pxPerMeter / newPxPerMeter
  return {
    ...p,
    pxPerMeter: newPxPerMeter,
    scaleCalibrated: true,
    walls: p.walls.map((w) => ({
      ...w,
      x1: w.x1 * k,
      y1: w.y1 * k,
      x2: w.x2 * k,
      y2: w.y2 * k,
    })),
    cameras: p.cameras.map((c) => ({ ...c, x: c.x * k, y: c.y * k })),
  }
}

// ---------- validace při importu ----------

function isNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v)
}

function isStr(v: unknown): v is string {
  return typeof v === 'string'
}

export function parseProject(data: unknown): Project {
  if (!data || typeof data !== 'object') throw new Error('Soubor neobsahuje objekt projektu.')
  const d = data as Record<string, unknown>
  if (d.format !== PROJECT_FORMAT) throw new Error('Neznámý formát souboru (chybí "format": "kamery-project").')
  if (d.version !== PROJECT_VERSION) throw new Error(`Nepodporovaná verze ${String(d.version)}.`)
  if (!isNum(d.pxPerMeter) || d.pxPerMeter <= 0) throw new Error('Neplatné měřítko pxPerMeter.')

  let background: Background | null = null
  if (d.background != null) {
    const b = d.background as Record<string, unknown>
    if (!isStr(b.dataUrl) || !b.dataUrl.startsWith('data:image/') || !isNum(b.widthPx) || !isNum(b.heightPx)) {
      throw new Error('Neplatný obrázek půdorysu.')
    }
    background = { dataUrl: b.dataUrl, widthPx: b.widthPx, heightPx: b.heightPx }
  }

  const walls = Array.isArray(d.walls) ? d.walls : []
  const cameras = Array.isArray(d.cameras) ? d.cameras : []

  return {
    format: PROJECT_FORMAT,
    version: PROJECT_VERSION,
    name: isStr(d.name) ? d.name : 'Projekt',
    background,
    pxPerMeter: d.pxPerMeter,
    scaleCalibrated: d.scaleCalibrated === true,
    walls: walls.map((w: Record<string, unknown>, i: number) => {
      if (![w.x1, w.y1, w.x2, w.y2].every(isNum)) throw new Error(`Neplatná zeď č. ${i + 1}.`)
      return {
        id: isStr(w.id) ? w.id : newId('wall'),
        x1: w.x1 as number,
        y1: w.y1 as number,
        x2: w.x2 as number,
        y2: w.y2 as number,
      }
    }),
    cameras: cameras.map((c: Record<string, unknown>, i: number) => {
      if (![c.x, c.y, c.angleDeg, c.fovDeg, c.rangeM].every(isNum)) throw new Error(`Neplatná kamera č. ${i + 1}.`)
      return {
        id: isStr(c.id) ? c.id : newId('cam'),
        name: isStr(c.name) ? c.name : `Kamera ${i + 1}`,
        x: c.x as number,
        y: c.y as number,
        angleDeg: normalizeAngle(c.angleDeg as number),
        fovDeg: Math.min(360, Math.max(1, c.fovDeg as number)),
        rangeM: Math.max(0.1, c.rangeM as number),
      }
    }),
  }
}
