import { useEffect, useMemo, useRef, useState } from 'react'
import { Stage, Layer, Image as KImage, Line, Circle, Group, Wedge, Text, Rect } from 'react-konva'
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

export type Tool = 'select' | 'camera' | 'wall' | 'calibrate'
export type Selection = { kind: 'camera' | 'wall'; id: string } | null

interface Pt {
  x: number
  y: number
}

interface Props {
  project: Project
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
  project,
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

  const ppm = project.pxPerMeter
  const extent = project.background
    ? { width: project.background.widthPx, height: project.background.heightPx }
    : EMPTY_CANVAS_PX
  /** Velikost v obrazových px, která na obrazovce odpovídá `n` px. */
  const sp = (n: number) => n / view.scale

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
    if (ppm * view.scale < 6) return []
    const lines: { pts: number[]; major: boolean }[] = []
    const w = extent.width
    const h = extent.height
    for (let m = 0; m * ppm <= w; m++) lines.push({ pts: [m * ppm, 0, m * ppm, h], major: m % 5 === 0 })
    for (let m = 0; m * ppm <= h; m++) lines.push({ pts: [0, m * ppm, w, m * ppm], major: m % 5 === 0 })
    return lines
  }, [ppm, view.scale, extent.width, extent.height])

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
          {/* zorná pole – pod vším ostatním, neblokují klikání */}
          {project.cameras.map((c) => (
            <Wedge
              key={`fov-${c.id}`}
              x={c.x * ppm}
              y={c.y * ppm}
              radius={c.rangeM * ppm}
              angle={c.fovDeg}
              rotation={c.angleDeg - c.fovDeg / 2}
              fill={cameraColor(c.id)}
              opacity={selection?.id === c.id ? 0.3 : 0.18}
              stroke={cameraColor(c.id)}
              strokeWidth={sp(1)}
              listening={false}
            />
          ))}

          {/* zdi */}
          {project.walls.map((w) => {
            const sel = selection?.kind === 'wall' && selection.id === w.id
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
            const sel = selection?.kind === 'camera' && selection.id === c.id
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
