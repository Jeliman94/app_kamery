import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { Stage, Layer, Image as KImage, Line, Circle, Group, Text, Rect } from 'react-konva'
import type Konva from 'konva'
import useImage from 'use-image'
import {
  CAMERA_DEFAULTS,
  cameraColor,
  EMPTY_CANVAS_PX,
  newId,
  normalizeAngle,
  type Camera,
  type Project,
  type Wall,
} from './model'
import { BLIND_PX_PER_CELL, DORI_LEVELS, distanceForDensity, visibilityPolygon } from './coverage'

export type Tool = 'select' | 'camera' | 'wall' | 'calibrate'
export type Selection = { kind: 'camera' | 'wall'; id: string } | null

interface Pt {
  x: number
  y: number
}

export interface EditorHandle {
  /**
   * Vykreslí půdorys (bez výběru a mřížky) do canvasu, nejdelší strana ~`maxPx`.
   * Bez podkladového obrázku se ořízne na zdi a kamery, s obrázkem se exportuje celý.
   */
  exportPlan: (maxPx?: number) => Promise<HTMLCanvasElement>
}

interface Props {
  ref?: Ref<EditorHandle>
  project: Project
  /** Zobrazit slepá místa (canvas: 1 px = 1 buňka mřížky). */
  blindSpots: { canvas: HTMLCanvasElement; cell: number } | null
  /** Zobrazit zóny hustoty pixelů (DORI). */
  showDori: boolean
  tool: Tool
  selection: Selection
  /** Změní se, když se má pohled přizpůsobit obrázku. */
  fitToken: number
  onChange: (p: Project) => void
  onSelect: (s: Selection) => void
  /** Kalibrace: uživatel označil dva body, vzdálenost v pixelech obrázku. */
  onCalibrationLine: (pxLength: number) => void
  calibrationPending: boolean
}

/** Přichytí bod k násobkům 45° vůči počátku. */
function snapAngle(from: Pt, to: Pt): Pt {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const len = Math.hypot(dx, dy)
  const step = Math.PI / 4
  const a = Math.round(Math.atan2(dy, dx) / step) * step
  return { x: from.x + Math.cos(a) * len, y: from.y + Math.sin(a) * len }
}

export default function Editor({
  ref,
  project,
  blindSpots,
  showDori,
  tool,
  selection,
  fitToken,
  onChange,
  onSelect,
  onCalibrationLine,
  calibrationPending,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<Konva.Stage>(null)
  const [size, setSize] = useState({ width: 800, height: 600 })
  const [measured, setMeasured] = useState(false)
  const [view, setView] = useState({ scale: 1, x: 0, y: 0 })
  const [image] = useImage(project.background?.dataUrl ?? '')
  const [pointer, setPointer] = useState<Pt | null>(null)
  const [wallStart, setWallStart] = useState<Pt | null>(null)
  const [calib, setCalib] = useState<Pt[]>([])
  /** Při exportu: měřítko výstupu (výstupní px na px obrázku), jinak null. */
  const [exportScale, setExportScale] = useState<number | null>(null)
  const exporting = exportScale !== null

  const ppm = project.pxPerMeter
  const extent = project.background
    ? { width: project.background.widthPx, height: project.background.heightPx }
    : EMPTY_CANVAS_PX
  /** Velikost v obrazových px, která na obrazovce odpovídá `n` px. */
  const sp = (n: number) => n / (exportScale ?? view.scale)

  /** Oblast exportu v px obrázku. */
  const exportArea = () => {
    const full = { x: 0, y: 0, width: extent.width, height: extent.height }
    if (project.background) return full
    const xs: number[] = []
    const ys: number[] = []
    for (const w of project.walls) {
      xs.push(w.x1, w.x2)
      ys.push(w.y1, w.y2)
    }
    for (const c of project.cameras) {
      const r = project.walls.length ? 0 : c.rangeM
      xs.push(c.x - r, c.x + r)
      ys.push(c.y - r, c.y + r)
    }
    if (!xs.length) return full
    const m = 1 // okraj 1 m
    const x0 = Math.max(0, (Math.min(...xs) - m) * ppm)
    const y0 = Math.max(0, (Math.min(...ys) - m) * ppm)
    const x1 = Math.min(extent.width, (Math.max(...xs) + m) * ppm)
    const y1 = Math.min(extent.height, (Math.max(...ys) + m) * ppm)
    return x1 - x0 > 10 && y1 - y0 > 10 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : full
  }

  useImperativeHandle(ref, () => ({
    exportPlan: async (maxPx = 3000) => {
      const stage = stageRef.current
      if (!stage) throw new Error('Plátno není připravené.')
      const area = exportArea()
      const outScale = Math.min(4, maxPx / Math.max(area.width, area.height))
      // popisky a čáry v exportu velké jako na obrazovce široké ~1400 px
      const f = Math.max(1, (Math.max(area.width, area.height) * outScale) / 1400)
      setExportScale(outScale / f)
      // počkat, než se překreslí tloušťky čar pro export
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))
      try {
        return stage.toCanvas({
          x: view.x + area.x * view.scale,
          y: view.y + area.y * view.scale,
          width: area.width * view.scale,
          height: area.height * view.scale,
          pixelRatio: outScale / view.scale,
        })
      } finally {
        setExportScale(null)
      }
    },
  }))

  /** Polygony viditelnosti (v px obrázku) a zóny DORI pro každou kameru. */
  const fovShapes = useMemo(
    () =>
      project.cameras.map((c) => {
        const toPx = (pts: number[]) => pts.map((v) => v * ppm)
        const zones =
          showDori && c.resolutionPx
            ? DORI_LEVELS.map((lvl) => {
                const d = distanceForDensity(c.resolutionPx!, c.fovDeg, lvl.ppm)
                return d > 0.05 ? { id: lvl.id, color: lvl.color, pts: toPx(visibilityPolygon(c, project.walls, Math.min(d, c.rangeM))) } : null
              }).filter((z) => z !== null)
            : []
        return { id: c.id, pts: toPx(visibilityPolygon(c, project.walls)), zones }
      }),
    [project.cameras, project.walls, ppm, showDori],
  )

  // velikost plátna podle kontejneru
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }))
    ro.observe(el)
    setSize({ width: el.clientWidth, height: el.clientHeight })
    setMeasured(true)
    return () => ro.disconnect()
  }, [])

  // přizpůsobit pohled obrázku
  useEffect(() => {
    const pad = 40
    const s = Math.min((size.width - pad * 2) / extent.width, (size.height - pad * 2) / extent.height)
    const scale = s > 0 ? s : 1
    setView({
      scale,
      x: (size.width - extent.width * scale) / 2,
      y: (size.height - extent.height * scale) / 2,
    })
    // záměrně jen při změně fitToken / prvním změření plátna
  }, [fitToken, measured]) // eslint-disable-line react-hooks/exhaustive-deps

  // zrušit rozpracované kreslení při změně nástroje
  useEffect(() => {
    setWallStart(null)
    setCalib([])
  }, [tool])

  useEffect(() => {
    if (!calibrationPending) setCalib([])
  }, [calibrationPending])

  // klávesy
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') return
      if (e.key === 'Escape') {
        setWallStart(null)
        if (!calibrationPending) setCalib([])
        onSelect(null)
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selection) {
        e.preventDefault()
        if (selection.kind === 'camera') {
          onChange({ ...project, cameras: project.cameras.filter((c) => c.id !== selection.id) })
        } else {
          onChange({ ...project, walls: project.walls.filter((w) => w.id !== selection.id) })
        }
        onSelect(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [project, selection, onChange, onSelect, calibrationPending])

  /** Poloha ukazatele v obrazových pixelech. */
  const imagePointer = (): Pt | null => stageRef.current?.getRelativePointerPosition() ?? null

  /** Přichycení ke koncovým bodům existujících zdí (v px obrázku). */
  const snapToEndpoints = (p: Pt): Pt => {
    const tol = sp(10)
    let best: Pt | null = null
    let bestD = tol
    for (const w of project.walls) {
      for (const q of [
        { x: w.x1 * ppm, y: w.y1 * ppm },
        { x: w.x2 * ppm, y: w.y2 * ppm },
      ]) {
        const d = Math.hypot(q.x - p.x, q.y - p.y)
        if (d < bestD) {
          bestD = d
          best = q
        }
      }
    }
    return best ?? p
  }

  const wallPoint = (raw: Pt, shift: boolean): Pt => {
    let p = snapToEndpoints(raw)
    if (shift && wallStart && p === raw) p = snapAngle(wallStart, raw)
    return p
  }

  const handleWheel = (e: Konva.KonvaEventObject<WheelEvent>) => {
    e.evt.preventDefault()
    const stage = stageRef.current
    if (!stage) return
    const pos = stage.getPointerPosition()
    if (!pos) return
    const factor = e.evt.deltaY > 0 ? 1 / 1.1 : 1.1
    const scale = Math.min(20, Math.max(0.05, view.scale * factor))
    const wx = (pos.x - view.x) / view.scale
    const wy = (pos.y - view.y) / view.scale
    setView({ scale, x: pos.x - wx * scale, y: pos.y - wy * scale })
  }

  const handleStageClick = (e: Konva.KonvaEventObject<MouseEvent>) => {
    if (e.evt.button !== 0) return
    const p = imagePointer()
    if (!p) return
    const clickedEmpty = e.target === e.target.getStage() || e.target.name() === 'background'

    if (tool === 'select') {
      if (clickedEmpty) onSelect(null)
      return
    }
    if (tool === 'camera') {
      const cam: Camera = {
        id: newId('cam'),
        name: `Kamera ${project.cameras.length + 1}`,
        x: p.x / ppm,
        y: p.y / ppm,
        ...CAMERA_DEFAULTS,
      }
      onChange({ ...project, cameras: [...project.cameras, cam] })
      onSelect({ kind: 'camera', id: cam.id })
      return
    }
    if (tool === 'wall') {
      const q = wallPoint(p, e.evt.shiftKey)
      if (!wallStart) {
        setWallStart(q)
        return
      }
      if (Math.hypot(q.x - wallStart.x, q.y - wallStart.y) < sp(3)) return
      const wall: Wall = {
        id: newId('wall'),
        x1: wallStart.x / ppm,
        y1: wallStart.y / ppm,
        x2: q.x / ppm,
        y2: q.y / ppm,
      }
      onChange({ ...project, walls: [...project.walls, wall] })
      setWallStart(q)
      return
    }
    if (tool === 'calibrate') {
      if (calib.length >= 2) return
      const pts = [...calib, p]
      setCalib(pts)
      if (pts.length === 2) {
        const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
        if (d < 1) {
          setCalib([])
          return
        }
        onCalibrationLine(d)
      }
    }
  }

  const handleContextMenu = (e: Konva.KonvaEventObject<PointerEvent>) => {
    e.evt.preventDefault()
    setWallStart(null)
  }

  const handleMouseMove = (e: Konva.KonvaEventObject<MouseEvent>) => {
    const p = imagePointer()
    if (!p) return
    setPointer(tool === 'wall' ? wallPoint(p, e.evt.shiftKey) : p)
  }

  const updateCamera = (id: string, patch: Partial<Camera>) => {
    onChange({ ...project, cameras: project.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)) })
  }

  const gridLines = useMemo(() => {
    // mřížka po 1 m (výraznější po 5 m), jen když není příliš hustá
    if (exporting || ppm * view.scale < 6) return []
    const lines: { pts: number[]; major: boolean }[] = []
    const w = extent.width
    const h = extent.height
    for (let m = 0; m * ppm <= w; m++) lines.push({ pts: [m * ppm, 0, m * ppm, h], major: m % 5 === 0 })
    for (let m = 0; m * ppm <= h; m++) lines.push({ pts: [0, m * ppm, w, m * ppm], major: m % 5 === 0 })
    return lines
  }, [ppm, view.scale, extent.width, extent.height, exporting])

  const cursor = tool === 'select' ? 'default' : 'crosshair'

  return (
    <div ref={containerRef} className="editor" style={{ cursor }}>
      <Stage
        ref={stageRef}
        width={size.width}
        height={size.height}
        scaleX={view.scale}
        scaleY={view.scale}
        x={view.x}
        y={view.y}
        draggable={tool === 'select'}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) setView((v) => ({ ...v, x: e.target.x(), y: e.target.y() }))
        }}
        onWheel={handleWheel}
        onClick={handleStageClick}
        onMouseMove={handleMouseMove}
        onContextMenu={handleContextMenu}
      >
        <Layer>
          <Rect
            name="background"
            x={0}
            y={0}
            width={extent.width}
            height={extent.height}
            fill="#ffffff"
            shadowColor="#000"
            shadowOpacity={0.15}
            shadowBlur={sp(12)}
          />
          {image && project.background && (
            <KImage
              name="background"
              image={image}
              width={project.background.widthPx}
              height={project.background.heightPx}
            />
          )}
          {gridLines.map((l, i) => (
            <Line
              key={i}
              points={l.pts}
              stroke={l.major ? 'rgba(0,0,0,0.18)' : 'rgba(0,0,0,0.07)'}
              strokeWidth={sp(1)}
              listening={false}
            />
          ))}
        </Layer>

        <Layer>
          {/* slepá místa (pod zornými poli) */}
          {blindSpots && (
            <KImage
              image={blindSpots.canvas}
              x={0}
              y={0}
              width={(blindSpots.canvas.width / BLIND_PX_PER_CELL) * blindSpots.cell * ppm}
              height={(blindSpots.canvas.height / BLIND_PX_PER_CELL) * blindSpots.cell * ppm}
              imageSmoothingEnabled={false}
              listening={false}
            />
          )}

          {/* zorná pole oříznutá zdmi – pod vším ostatním, neblokují klikání */}
          {fovShapes.map((f) => {
            const color = cameraColor(f.id)
            const sel = !exporting && selection?.id === f.id
            return (
              <Group key={`fov-${f.id}`} listening={false}>
                <Line
                  points={f.pts}
                  closed
                  fill={color}
                  opacity={f.zones.length ? 0.12 : sel ? 0.3 : 0.18}
                  stroke={color}
                  strokeWidth={sp(1)}
                />
                {f.zones.map((z) => (
                  <Line key={z.id} points={z.pts} closed fill={z.color} opacity={0.16} />
                ))}
                {sel && f.zones.length > 0 && <Line points={f.pts} closed stroke={color} strokeWidth={sp(2)} />}
              </Group>
            )
          })}

          {/* zdi */}
          {project.walls.map((w) => {
            const sel = !exporting && selection?.kind === 'wall' && selection.id === w.id
            return (
              <Line
                key={w.id}
                points={[w.x1 * ppm, w.y1 * ppm, w.x2 * ppm, w.y2 * ppm]}
                stroke={sel ? '#f59e0b' : '#111827'}
                strokeWidth={sp(sel ? 5 : 4)}
                lineCap="round"
                hitStrokeWidth={sp(14)}
                listening={tool === 'select'}
                onClick={(e) => {
                  e.cancelBubble = true
                  onSelect({ kind: 'wall', id: w.id })
                }}
              />
            )
          })}

          {/* rozpracovaná zeď */}
          {tool === 'wall' && wallStart && pointer && (
            <>
              <Line
                points={[wallStart.x, wallStart.y, pointer.x, pointer.y]}
                stroke="#111827"
                strokeWidth={sp(3)}
                dash={[sp(8), sp(6)]}
                listening={false}
              />
              <Text
                x={(wallStart.x + pointer.x) / 2 + sp(6)}
                y={(wallStart.y + pointer.y) / 2 + sp(6)}
                text={`${(Math.hypot(pointer.x - wallStart.x, pointer.y - wallStart.y) / ppm).toFixed(2)} m`}
                fontSize={sp(13)}
                fill="#111827"
                listening={false}
              />
            </>
          )}

          {/* kalibrační úsečka */}
          {calib.length > 0 && (
            <>
              <Line
                points={[
                  calib[0].x,
                  calib[0].y,
                  calib[1]?.x ?? pointer?.x ?? calib[0].x,
                  calib[1]?.y ?? pointer?.y ?? calib[0].y,
                ]}
                stroke="#e11d48"
                strokeWidth={sp(2)}
                dash={[sp(6), sp(4)]}
                listening={false}
              />
              {calib.map((p, i) => (
                <Circle key={i} x={p.x} y={p.y} radius={sp(5)} fill="#e11d48" listening={false} />
              ))}
            </>
          )}

          {/* kamery */}
          {project.cameras.map((c) => {
            const sel = !exporting && selection?.kind === 'camera' && selection.id === c.id
            const color = cameraColor(c.id)
            const cx = c.x * ppm
            const cy = c.y * ppm
            const rad = (c.angleDeg * Math.PI) / 180
            const hx = cx + Math.cos(rad) * c.rangeM * ppm
            const hy = cy + Math.sin(rad) * c.rangeM * ppm
            return (
              <Group key={c.id}>
                {sel && (
                  <Line points={[cx, cy, hx, hy]} stroke={color} strokeWidth={sp(1.5)} dash={[sp(5), sp(4)]} listening={false} />
                )}
                <Group
                  x={cx}
                  y={cy}
                  draggable={tool === 'select'}
                  listening={tool === 'select'}
                  onMouseDown={(e) => {
                    e.cancelBubble = true
                    onSelect({ kind: 'camera', id: c.id })
                  }}
                  onClick={(e) => (e.cancelBubble = true)}
                  onDragMove={(e) => {
                    e.cancelBubble = true
                    updateCamera(c.id, { x: e.target.x() / ppm, y: e.target.y() / ppm })
                  }}
                  onDragEnd={(e) => (e.cancelBubble = true)}
                >
                  <Circle radius={sp(9)} fill={color} stroke={sel ? '#f59e0b' : '#fff'} strokeWidth={sp(sel ? 3 : 2)} />
                  <Line
                    points={[0, 0, Math.cos(rad) * sp(16), Math.sin(rad) * sp(16)]}
                    stroke={color}
                    strokeWidth={sp(3)}
                    lineCap="round"
                  />
                  <Text text={c.name} x={sp(12)} y={sp(-22)} fontSize={sp(13)} fill="#111827" fontStyle="bold" />
                </Group>
                {sel && tool === 'select' && (
                  <Circle
                    x={hx}
                    y={hy}
                    radius={sp(7)}
                    fill="#fff"
                    stroke={color}
                    strokeWidth={sp(2.5)}
                    draggable
                    onMouseDown={(e) => (e.cancelBubble = true)}
                    onClick={(e) => (e.cancelBubble = true)}
                    onMouseEnter={(e) => {
                      const s = e.target.getStage()
                      if (s) s.container().style.cursor = 'grab'
                    }}
                    onMouseLeave={(e) => {
                      const s = e.target.getStage()
                      if (s) s.container().style.cursor = ''
                    }}
                    onDragMove={(e) => {
                      e.cancelBubble = true
                      const dx = e.target.x() - cx
                      const dy = e.target.y() - cy
                      const range = Math.max(0.1, Math.hypot(dx, dy) / ppm)
                      updateCamera(c.id, {
                        angleDeg: Math.round(normalizeAngle((Math.atan2(dy, dx) * 180) / Math.PI) * 10) / 10,
                        rangeM: Math.round(range * 100) / 100,
                      })
                    }}
                    onDragEnd={(e) => (e.cancelBubble = true)}
                  />
                )}
              </Group>
            )
          })}
        </Layer>
      </Stage>
      <div className="editor-status">
        {pointer && `${(pointer.x / ppm).toFixed(2)} m, ${(pointer.y / ppm).toFixed(2)} m · `}
        zoom {Math.round(view.scale * 100)} %
      </div>
    </div>
  )
}
