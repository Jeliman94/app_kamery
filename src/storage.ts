// Ukládání projektu do prohlížeče (IndexedDB – na rozdíl od localStorage
// unese i velké obrázky půdorysu) a import/export JSON.

import { parseProject, type Project } from './model'

const DB_NAME = 'kamery'
const STORE = 'projects'
const KEY = 'current'

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function withStore<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb()
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode)
      const req = fn(tx.objectStore(STORE))
      tx.oncomplete = () => resolve(req.result)
      tx.onerror = () => reject(tx.error)
      tx.onabort = () => reject(tx.error)
    })
  } finally {
    db.close()
  }
}

export async function saveToBrowser(p: Project): Promise<void> {
  await withStore('readwrite', (s) => s.put(JSON.stringify(p), KEY))
}

export async function loadFromBrowser(): Promise<Project | null> {
  const raw = await withStore<string | undefined>('readonly', (s) => s.get(KEY))
  if (!raw) return null
  return parseProject(JSON.parse(raw))
}

export function downloadJson(p: Project): void {
  const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  // název souboru bez diakritiky – některé prohlížeče jinak název zahodí
  const safe =
    p.name
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .replace(/[^A-Za-z0-9_-]+/g, '_') || 'projekt'
  a.href = url
  a.download = `${safe}.kamery.json`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function readJsonFile(file: File): Promise<Project> {
  const text = await file.text()
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    throw new Error('Soubor není platný JSON.')
  }
  return parseProject(data)
}

export function readImageFile(file: File): Promise<{ dataUrl: string; widthPx: number; heightPx: number }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Soubor se nepodařilo načíst.'))
    reader.onload = () => {
      const dataUrl = reader.result as string
      const img = new Image()
      img.onload = () => resolve({ dataUrl, widthPx: img.naturalWidth || 1000, heightPx: img.naturalHeight || 1000 })
      img.onerror = () => reject(new Error('Soubor není podporovaný obrázek (PNG, JPG, SVG, WebP).'))
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
  })
}
