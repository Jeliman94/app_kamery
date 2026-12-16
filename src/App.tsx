import { useCallback, useEffect, useRef, useState } from 'react'
import Editor, { type Selection, type Tool } from './Editor'
import { cameraColor, emptyProject, normalizeAngle, rescaleProject, type Camera, type Project } from './model'
import { downloadJson, loadFromBrowser, readImageFile, readJsonFile, saveToBrowser } from './storage'

const TOOLS: { id: Tool; label: string; hint: string }[] = [
  { id: 'select', label: 'Vybrat', hint: 'Výběr a posun kamer, posun plátna tažením (V)' },
  { id: 'camera', label: 'Kamera', hint: 'Kliknutím umístíte kameru (K)' },
  { id: 'wall', label: 'Zeď', hint: 'Klikáním kreslíte zdi, Esc/pravé tlačítko ukončí, Shift = 45° (Z)' },
  { id: 'calibrate', label: 'Měřítko', hint: 'Označte dva body se známou vzdáleností (M)' },
]

type SaveState = 'loading' | 'saved' | 'saving' | 'error'

function NumField({
  label,
  value,
  unit,
  step = 1,
  min,
  max,
  onChange,
}: {
  label: string
  value: number
  unit: string
  step?: number
  min?: number
  max?: number
  onChange: (v: number) => void
}) {
  const [text, setText] = useState(String(value))
  const [focused, setFocused] = useState(false)
  // při psaní neprepisovat vstup zaokrouhlenou hodnotou
  const shown = focused ? text : String(Math.round(value * 100) / 100)
  return (
    <label className="field">
      <span>{label}</span>
      <span className="field-input">
        <input
          type="number"
          value={shown}
          step={step}
          min={min}
          max={max}
          onFocus={() => {
            setText(String(Math.round(value * 100) / 100))
            setFocused(true)
          }}
          onBlur={() => setFocused(false)}
          onChange={(e) => {
            setText(e.target.value)
            const v = parseFloat(e.target.value.replace(',', '.'))
            if (Number.isFinite(v)) {
              let c = v
              if (min !== undefined) c = Math.max(min, c)
              if (max !== undefined) c = Math.min(max, c)
              onChange(c)
            }
          }}
        />
        <em>{unit}</em>
      </span>
    </label>
  )
}

export default function App() {
  const [project, setProject] = useState<Project>(emptyProject)
  const [tool, setTool] = useState<Tool>('select')
  const [selection, setSelection] = useState<Selection>(null)
  const [fitToken, setFitToken] = useState(0)
  const [saveState, setSaveState] = useState<SaveState>('loading')
  const [error, setError] = useState<string | null>(null)
  const [calibPx, setCalibPx] = useState<number | null>(null)
  const [calibMeters, setCalibMeters] = useState('')
  const [confirmNew, setConfirmNew] = useState(false)
  const imageInput = useRef<HTMLInputElement>(null)
  const jsonInput = useRef<HTMLInputElement>(null)

  // načtení z prohlížeče
  useEffect(() => {
    loadFromBrowser()
      .then((p) => {
        if (p) {
          setProject(p)
          setFitToken((t) => t + 1)
        }
        setSaveState('saved')
      })
      .catch((e) => {
        setError(`Uložený projekt se nepodařilo načíst: ${e instanceof Error ? e.message : String(e)}`)
        setSaveState('saved')
      })
  }, [])

  // automatické ukládání
  useEffect(() => {
    if (saveState === 'loading') return
    setSaveState('saving')
    const t = setTimeout(() => {
      saveToBrowser(project)
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'))
    }, 400)
    return () => clearTimeout(t)
    // saveState záměrně není v závislostech
  }, [project]) // eslint-disable-line react-hooks/exhaustive-deps

  // klávesové zkratky nástrojů
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement
      if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return
      const map: Record<string, Tool> = { v: 'select', k: 'camera', z: 'wall', m: 'calibrate' }
      const next = map[e.key.toLowerCase()]
      if (next) setTool(next)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const onChange = useCallback((p: Project) => setProject(p), [])

  const selectedCamera = selection?.kind === 'camera' ? project.cameras.find((c) => c.id === selection.id) : undefined
  const selectedWall = selection?.kind === 'wall' ? project.walls.find((w) => w.id === selection.id) : undefined

  const updateCamera = (id: string, patch: Partial<Camera>) =>
    setProject((p) => ({ ...p, cameras: p.cameras.map((c) => (c.id === id ? { ...c, ...patch } : c)) }))

  const handleImage = async (file: File | undefined) => {
    if (!file) return
    try {
      const bg = await readImageFile(file)
      setProject((p) => ({ ...p, background: bg }))
      setFitToken((t) => t + 1)
      setError(null)
      setTool('calibrate')
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const handleJson = async (file: File | undefined) => {
    if (!file) return
    try {
      const p = await readJsonFile(file)
      setProject(p)
      setSelection(null)
      setFitToken((t) => t + 1)
      setError(null)
    } catch (e) {
      setError(`Import selhal: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  const applyCalibration = () => {
    const m = parseFloat(calibMeters.replace(',', '.'))
    if (!calibPx || !Number.isFinite(m) || m <= 0) {
      setError('Zadejte kladnou délku v metrech.')
      return
    }
    setProject((p) => rescaleProject(p, calibPx / m))
    setCalibPx(null)
    setCalibMeters('')
    setError(null)
    setTool('select')
  }

  const newProject = () => {
    if (!confirmNew) {
      setConfirmNew(true)
      setTimeout(() => setConfirmNew(false), 3000)
      return
    }
    setConfirmNew(false)
    setProject(emptyProject())
    setSelection(null)
    setFitToken((t) => t + 1)
  }

  const deleteSelection = () => {
    if (!selection) return
    setProject((p) =>
      selection.kind === 'camera'
        ? { ...p, cameras: p.cameras.filter((c) => c.id !== selection.id) }
        : { ...p, walls: p.walls.filter((w) => w.id !== selection.id) },
    )
    setSelection(null)
  }

  const activeHint = TOOLS.find((t) => t.id === tool)?.hint

  return (
    <div className="app">
      <header className="toolbar">
        <input
          className="project-name"
          value={project.name}
          onChange={(e) => setProject((p) => ({ ...p, name: e.target.value }))}
          aria-label="Název projektu"
        />
        <div className="group">
          <button onClick={() => imageInput.current?.click()}>Nahrát půdorys</button>
          <input
            ref={imageInput}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              handleImage(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </div>
        <div className="group tools" role="radiogroup" aria-label="Nástroj">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              className={tool === t.id ? 'active' : ''}
              title={t.hint}
              aria-pressed={tool === t.id}
              onClick={() => setTool(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="group">
          <button onClick={() => setFitToken((t) => t + 1)}>Přizpůsobit</button>
        </div>
        <div className="group right">
          <span className={`save-state ${saveState}`}>
            {saveState === 'saved' && 'Uloženo v prohlížeči'}
            {saveState === 'saving' && 'Ukládám…'}
            {saveState === 'loading' && 'Načítám…'}
            {saveState === 'error' && 'Uložení selhalo'}
          </span>
          <button onClick={() => downloadJson(project)}>Export JSON</button>
          <button onClick={() => jsonInput.current?.click()}>Import JSON</button>
          <input
            ref={jsonInput}
            type="file"
            accept="application/json,.json"
            hidden
            onChange={(e) => {
              handleJson(e.target.files?.[0])
              e.target.value = ''
            }}
          />
          <button className={confirmNew ? 'danger' : ''} onClick={newProject}>
            {confirmNew ? 'Opravdu smazat vše?' : 'Nový projekt'}
          </button>
        </div>
      </header>

      <main className="workspace">
        <Editor
          project={project}
          tool={tool}
          selection={selection}
          fitToken={fitToken}
          onChange={onChange}
          onSelect={setSelection}
          onCalibrationLine={(px) => setCalibPx(px)}
          calibrationPending={calibPx !== null}
        />

        <aside className="panel">
          {error && (
            <div className="error" role="alert">
              {error}
              <button className="link" onClick={() => setError(null)}>
                Zavřít
              </button>
            </div>
          )}

          <section>
            <h2>Nástroj: {TOOLS.find((t) => t.id === tool)?.label}</h2>
            <p className="hint">{activeHint}</p>
            {!project.background && (
              <p className="hint">Začněte tlačítkem „Nahrát půdorys“ (PNG, JPG, SVG). Kreslit lze i bez obrázku.</p>
            )}
          </section>

          <section>
            <h2>Měřítko</h2>
            {calibPx !== null ? (
              <form
                className="calib-form"
                onSubmit={(e) => {
                  e.preventDefault()
                  applyCalibration()
                }}
              >
                <p className="hint">Úsečka má {calibPx.toFixed(0)} px. Jaká je její skutečná délka?</p>
                <label className="field">
                  <span>Délka</span>
                  <span className="field-input">
                    <input
                      autoFocus
                      type="text"
                      inputMode="decimal"
                      value={calibMeters}
                      onChange={(e) => setCalibMeters(e.target.value)}
                      placeholder="např. 4,5"
                    />
                    <em>m</em>
                  </span>
                </label>
                <div className="row">
                  <button type="submit" className="primary">
                    Použít
                  </button>
                  <button type="button" onClick={() => setCalibPx(null)}>
                    Zrušit
                  </button>
                </div>
              </form>
            ) : (
              <>
                <p>
                  {project.pxPerMeter.toFixed(1)} px = 1 m{' '}
                  {project.scaleCalibrated ? (
                    <span className="badge ok">nastaveno</span>
                  ) : (
                    <span className="badge warn">výchozí, nenastaveno</span>
                  )}
                </p>
                {tool !== 'calibrate' && (
                  <button onClick={() => setTool('calibrate')}>Nastavit podle známé délky</button>
                )}
                {tool === 'calibrate' && <p className="hint">Klikněte na začátek a konec známé délky v půdorysu.</p>}
              </>
            )}
          </section>

          {selectedCamera && (
            <section>
              <h2>Kamera</h2>
              <label className="field">
                <span>Název</span>
                <input
                  value={selectedCamera.name}
                  onChange={(e) => updateCamera(selectedCamera.id, { name: e.target.value })}
                />
              </label>
              <NumField
                label="Směr"
                unit="°"
                value={selectedCamera.angleDeg}
                onChange={(v) => updateCamera(selectedCamera.id, { angleDeg: normalizeAngle(v) })}
              />
              <NumField
                label="Úhel záběru"
                unit="°"
                min={1}
                max={360}
                value={selectedCamera.fovDeg}
                onChange={(v) => updateCamera(selectedCamera.id, { fovDeg: v })}
              />
              <NumField
                label="Dosah"
                unit="m"
                step={0.5}
                min={0.1}
                value={selectedCamera.rangeM}
                onChange={(v) => updateCamera(selectedCamera.id, { rangeM: v })}
              />
              <NumField
                label="X"
                unit="m"
                step={0.1}
                value={selectedCamera.x}
                onChange={(v) => updateCamera(selectedCamera.id, { x: v })}
              />
              <NumField
                label="Y"
                unit="m"
                step={0.1}
                value={selectedCamera.y}
                onChange={(v) => updateCamera(selectedCamera.id, { y: v })}
              />
              <p className="hint">Směr a dosah můžete měnit i tažením bílého úchytu na konci osy záběru.</p>
              <button className="danger" onClick={deleteSelection}>
                Smazat kameru
              </button>
            </section>
          )}

          {selectedWall && (
            <section>
              <h2>Zeď</h2>
              <p>
                Délka{' '}
                {Math.hypot(selectedWall.x2 - selectedWall.x1, selectedWall.y2 - selectedWall.y1).toFixed(2)} m
              </p>
              <button className="danger" onClick={deleteSelection}>
                Smazat zeď
              </button>
            </section>
          )}

          <section>
            <h2>Kamery ({project.cameras.length})</h2>
            {project.cameras.length === 0 && <p className="hint">Zatím žádné. Zvolte nástroj Kamera a klikněte do plánu.</p>}
            <ul className="cam-list">
              {project.cameras.map((c) => (
                <li key={c.id}>
                  <button
                    className={selection?.id === c.id ? 'active' : ''}
                    onClick={() => {
                      setTool('select')
                      setSelection({ kind: 'camera', id: c.id })
                    }}
                  >
                    <span className="dot" style={{ background: cameraColor(c.id) }} />
                    {c.name}
                    <small>
                      {c.fovDeg.toFixed(0)}° · {c.rangeM.toFixed(1)} m
                    </small>
                  </button>
                </li>
              ))}
            </ul>
            <p className="hint">Zdí: {project.walls.length}</p>
          </section>

          <section className="shortcuts">
            <h2>Ovládání</h2>
            <ul>
              <li>Kolečko myši: přiblížení</li>
              <li>Tažení prázdného místa (Vybrat): posun plánu</li>
              <li>Delete: smazat vybraný prvek</li>
              <li>Esc: zrušit výběr / ukončit zeď</li>
              <li>V, K, Z, M: přepnutí nástroje</li>
            </ul>
          </section>
        </aside>
      </main>
    </div>
  )
}
