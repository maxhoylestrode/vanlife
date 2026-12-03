import { migrateProject } from '@/lib/migrate'
import type { Project } from '@/lib/types'
import { useProjectStore } from './project'
import { decodeProject } from '@/lib/share'

const CURRENT_KEY = 'vanlife.project.current.v1'
const LIBRARY_KEY = 'vanlife.library.v1'

export interface LibraryEntry {
  id: string
  name: string
  customer?: string
  updatedAt: string
  items: number
}

function readJSON<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJSON(key: string, value: unknown): boolean {
  try {
    localStorage.setItem(key, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

/** Load the share link in the URL, else the last autosaved project. Never throws. */
export function restoreProject(): { project: Project | null; error?: string; fromShare?: boolean } {
  if (typeof location !== 'undefined' && location.hash.startsWith('#share=')) {
    try {
      return { project: decodeProject(location.hash), fromShare: true }
    } catch (e) {
      return { project: null, error: (e as Error).message }
    }
  }
  const raw = readJSON<unknown>(CURRENT_KEY)
  if (!raw) return { project: null }
  try {
    return { project: migrateProject(raw) }
  } catch (e) {
    return { project: null, error: `Could not restore your last project: ${(e as Error).message}` }
  }
}

export function listLibrary(): LibraryEntry[] {
  return readJSON<LibraryEntry[]>(LIBRARY_KEY) ?? []
}

export function saveToLibrary(p: Project): boolean {
  const lib = listLibrary().filter((e) => e.id !== p.id)
  lib.unshift({ id: p.id, name: p.name, customer: p.customer, updatedAt: p.updatedAt, items: p.items.length })
  return writeJSON(`vanlife.project.${p.id}`, p) && writeJSON(LIBRARY_KEY, lib)
}

export function loadFromLibrary(id: string): Project {
  const raw = readJSON<unknown>(`vanlife.project.${id}`)
  if (!raw) throw new Error('That project is no longer in this browser')
  return migrateProject(raw)
}

export function deleteFromLibrary(id: string): void {
  try {
    localStorage.removeItem(`vanlife.project.${id}`)
  } catch {
    /* ignore */
  }
  writeJSON(
    LIBRARY_KEY,
    listLibrary().filter((e) => e.id !== id),
  )
}

/** Autosave the current project (debounced) and keep the library entry fresh. */
export function startAutosave(onError: (msg: string) => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  let dirty = false
  let warned = false
  const flush = () => {
    clearTimeout(timer)
    if (!dirty) return
    dirty = false
    const p = useProjectStore.getState().history.present
    const ok = writeJSON(CURRENT_KEY, p) && saveToLibrary(p)
    if (!ok && !warned) {
      warned = true
      onError('Autosave failed: browser storage is full or blocked. Export your project to keep it.')
    }
  }
  const unsub = useProjectStore.subscribe((s, prev) => {
    if (s.history.present === prev.history.present || s.tx) return
    dirty = true
    clearTimeout(timer)
    timer = setTimeout(flush, 400)
  })
  // Closing the tab inside the debounce window must not lose the last edit.
  const onHide = () => document.visibilityState === 'hidden' && flush()
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onHide)
  return () => {
    flush()
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', onHide)
    unsub()
  }
}

export function downloadText(filename: string, text: string, mime = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type: mime }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export const safeFilename = (s: string) =>
  s
    .trim()
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase() || 'project'
