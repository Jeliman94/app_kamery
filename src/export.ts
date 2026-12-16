// Export půdorysu s pokrytím do PNG nebo PDF.
//
// Celá zpráva (půdorys, legenda, tabulka kamer) se kreslí do jednoho canvasu.
// PDF pak obsahuje tento obrázek – standardní písma jsPDF neumí českou diakritiku,
// takže text v PDF je součástí obrázku (nejde označit/kopírovat).

import { DORI_LEVELS, distanceForDensity } from './coverage'
import { cameraColor, type Project } from './model'

export interface CoverageStats {
  insideArea: number
  coveredArea: number
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'

function fmt(n: number, digits = 1): string {
  return n.toLocaleString('cs-CZ', { maximumFractionDigits: digits, minimumFractionDigits: digits })
}

export function buildReport(plan: HTMLCanvasElement, project: Project, stats: CoverageStats | null, showDori: boolean): HTMLCanvasElement {
  const W = Math.max(plan.width, 1400)
  const u = W / 1400 // jednotka velikosti písma/okrajů
  const pad = 40 * u
  const line = 26 * u
  const header = 90 * u
  const legendH = 50 * u
  const rows = project.cameras.length
  const tableH = rows ? line * (rows + 2) : 0
  const H = header + plan.height + pad + legendH + tableH + pad

  const cv = document.createElement('canvas')
  cv.width = W + pad * 2
  cv.height = H
  const ctx = cv.getContext('2d')!
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, cv.width, cv.height)
  ctx.fillStyle = '#111827'
  ctx.textBaseline = 'middle'

  // hlavička
  ctx.font = `bold ${28 * u}px ${FONT}`
  ctx.fillText(project.name || 'Projekt', pad, pad)
  ctx.font = `${15 * u}px ${FONT}`
  const info = [
    new Date().toLocaleDateString('cs-CZ'),
    `${project.cameras.length} kamer`,
    stats && stats.insideArea > 0
      ? `pokrytí ${fmt((100 * stats.coveredArea) / stats.insideArea, 0)} % (${fmt(stats.coveredArea, 0)} z ${fmt(stats.insideArea, 0)} m²), slepá místa ${fmt(stats.insideArea - stats.coveredArea, 0)} m²`
      : null,
    project.scaleCalibrated ? null : 'POZOR: měřítko není nastavené',
  ]
    .filter(Boolean)
    .join('  ·  ')
  ctx.fillStyle = '#4b5563'
  ctx.fillText(info, pad, pad + 34 * u)

  // půdorys
  ctx.drawImage(plan, pad, header)
  ctx.strokeStyle = '#d1d5db'
  ctx.lineWidth = 1
  ctx.strokeRect(pad, header, plan.width, plan.height)

  // legenda
  let y = header + plan.height + pad
  let x = pad
  ctx.font = `${14 * u}px ${FONT}`
  const swatch = (color: string, alpha: number, label: string) => {
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.fillRect(x, y - 8 * u, 16 * u, 16 * u)
    ctx.globalAlpha = 1
    ctx.fillStyle = '#111827'
    ctx.fillText(label, x + 22 * u, y)
    x += ctx.measureText(label).width + 50 * u
  }
  if (stats) swatch('#dc2626', 0.45, 'Slepé místo')
  if (showDori) for (const l of DORI_LEVELS) swatch(l.color, 0.5, `${l.label} ≥ ${l.ppm} px/m`)

  // tabulka kamer
  if (rows) {
    y += legendH
    const cols = [
      { t: 'Kamera', w: 260 },
      { t: 'Rozlišení', w: 140 },
      { t: 'Ohnisko', w: 110 },
      { t: 'Úhel', w: 90 },
      { t: 'Dosah', w: 100 },
      { t: 'Identifikace do', w: 160 },
      { t: 'Rozpoznání do', w: 160 },
      { t: 'Detekce do', w: 150 },
    ]
    ctx.font = `bold ${14 * u}px ${FONT}`
    x = pad
    for (const c of cols) {
      ctx.fillText(c.t, x, y)
      x += c.w * u
    }
    ctx.font = `${14 * u}px ${FONT}`
    for (const cam of project.cameras) {
      y += line
      const res = cam.resolutionPx
      const dist = (ppm: number) => (res ? `${fmt(Math.min(distanceForDensity(res, cam.fovDeg, ppm), cam.rangeM))} m` : '–')
      const cells = [
        cam.name,
        res ? `${res} px` : '–',
        cam.focalMm ? `${fmt(cam.focalMm)} mm` : '–',
        `${fmt(cam.fovDeg, 0)}°`,
        `${fmt(cam.rangeM)} m`,
        dist(250),
        dist(125),
        dist(25),
      ]
      x = pad
      cells.forEach((t, i) => {
        if (i === 0) {
          ctx.fillStyle = cameraColor(cam.id)
          ctx.beginPath()
          ctx.arc(x + 7 * u, y, 7 * u, 0, Math.PI * 2)
          ctx.fill()
          ctx.fillStyle = '#111827'
          ctx.fillText(t, x + 22 * u, y)
        } else ctx.fillText(t, x, y)
        x += cols[i].w * u
      })
    }
  }
  return cv
}

function safeName(name: string): string {
  // bez diakritiky – některé prohlížeče jinak název souboru zahodí
  const ascii = (name || 'projekt').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  return ascii.replace(/[^\w .-]+/g, '_').trim() || 'projekt'
}

function download(url: string, filename: string) {
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export function downloadPng(report: HTMLCanvasElement, project: Project) {
  report.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    download(url, `${safeName(project.name)}.png`)
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
}

/** PDF na A4 (na výšku nebo na šířku podle poměru stran), obrázek vycentrovaný s okrajem 10 mm. */
export async function downloadPdf(report: HTMLCanvasElement, project: Project) {
  const { jsPDF } = await import('jspdf')
  const landscape = report.width >= report.height
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'mm', format: 'a4' })
  const pw = doc.internal.pageSize.getWidth()
  const ph = doc.internal.pageSize.getHeight()
  const m = 10
  const k = Math.min((pw - 2 * m) / report.width, (ph - 2 * m) / report.height)
  const w = report.width * k
  const h = report.height * k
  doc.addImage(report.toDataURL('image/png'), 'PNG', (pw - w) / 2, (ph - h) / 2, w, h, undefined, 'FAST')
  doc.setProperties({ title: project.name })
  doc.save(`${safeName(project.name)}.pdf`)
}
