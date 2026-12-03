import { create } from 'zustand'
import type { Face, PlacedItem, Vec3 } from '@/lib/types'
import type { Guide } from '@/snapping/solve'
import type { Pt } from '@/lib/geometry'

// Transient interaction state: ghosts, guides, in-progress gestures. Never saved, never undoable.

export interface Ghost {
  item: PlacedItem
  valid: boolean
  reason?: string
}

export interface PushPullState {
  phase: 'rect' | 'extrude'
  /** Direction the new box grows (into the van). */
  face: Face
  /** Coordinate of the drawn-on plane along the face axis. */
  plane: number
  a: Vec3
  b: Vec3
  height: number
  parentId?: string
}

interface InteractionState {
  ghost: Ghost | null
  guides: Guide[]
  dragging: boolean
  hoverFace: { itemId: string; face: Face } | null
  pushpull: PushPullState | null
  draw: { points: Pt[]; cursor: Pt | null } | null
  boxSelect: { x0: number; y0: number; x1: number; y1: number } | null
  rulerStart: Vec3 | null
  rulerCursor: Vec3 | null
  hint: string
  cursorMm: Vec3 | null
  set: (patch: Partial<Omit<InteractionState, 'set'>>) => void
}

export const useInteraction = create<InteractionState>((set) => ({
  ghost: null,
  guides: [],
  dragging: false,
  hoverFace: null,
  pushpull: null,
  draw: null,
  boxSelect: null,
  rulerStart: null,
  rulerCursor: null,
  hint: '',
  cursorMm: null,
  set: (patch) => set(patch),
}))

export const resetInteraction = () =>
  useInteraction.getState().set({
    ghost: null,
    guides: [],
    dragging: false,
    hoverFace: null,
    pushpull: null,
    draw: null,
    boxSelect: null,
    rulerStart: null,
    rulerCursor: null,
  })
