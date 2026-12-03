import { create } from 'zustand'
import { createHistory, pushHistory, redoHistory, undoHistory } from '@/lib/history'
import type { History } from '@/lib/history'
import { createProject } from '@/lib/ops'
import type { Project } from '@/lib/types'
import { DEFAULT_VAN_ID } from '@/data/catalog'

interface ProjectState {
  history: History<Project>
  /** Snapshot taken when a drag or resize began. While set, edits are previews and do not add undo steps. */
  tx: Project | null
  /** Single undo step. During a gesture it behaves like preview(). */
  apply: (fn: (p: Project) => Project) => void
  beginTx: () => void
  preview: (fn: (p: Project) => Project) => void
  /** Commit the gesture as exactly one undo step (no-op when nothing changed). */
  commitTx: () => void
  cancelTx: () => void
  undo: () => void
  redo: () => void
  /** Replace the whole project, e.g. new, open, import. Clears history. */
  load: (p: Project) => void
}

const stamp = (p: Project): Project => ({ ...p, updatedAt: new Date().toISOString() })

export const useProjectStore = create<ProjectState>((set, get) => ({
  history: createHistory(createProject(DEFAULT_VAN_ID)),
  tx: null,
  apply: (fn) => {
    const { history, tx } = get()
    const next = fn(history.present)
    if (next === history.present) return
    if (tx) set({ history: { ...history, present: next } })
    else set({ history: pushHistory(history, stamp(next)) })
  },
  beginTx: () => {
    const { tx, history } = get()
    if (!tx) set({ tx: history.present })
  },
  preview: (fn) => {
    const { history } = get()
    const next = fn(history.present)
    if (next !== history.present) set({ history: { ...history, present: next } })
  },
  commitTx: () => {
    const { tx, history } = get()
    if (!tx) return
    // A drag that ends where it began (or was snapped back) must not leave an empty undo step.
    if (history.present === tx || JSON.stringify(history.present) === JSON.stringify(tx)) {
      set({ tx: null, history: { ...history, present: tx } })
      return
    }
    const present = stamp(history.present)
    set({ tx: null, history: pushHistory({ ...history, present: tx }, present) })
  },
  cancelTx: () => {
    const { tx, history } = get()
    if (!tx) return
    set({ tx: null, history: { ...history, present: tx } })
  },
  undo: () => {
    if (get().tx) get().cancelTx()
    else set({ history: undoHistory(get().history) })
  },
  redo: () => set({ history: redoHistory(get().history) }),
  load: (p) => set({ history: createHistory(p), tx: null }),
}))

export const useProject = <T>(sel: (p: Project) => T): T => useProjectStore((s) => sel(s.history.present))
export const getProject = (): Project => useProjectStore.getState().history.present
