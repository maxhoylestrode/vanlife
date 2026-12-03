import type { AABB, Axis, PartDef, PlacedItem, VanModel } from '@/lib/types'
import { itemAABB } from '@/lib/geometry'
import { archBoxes, ceilingYMin, wallTargets } from '@/lib/shell'

export type TargetKind =
  'wall' | 'rib' | 'arch' | 'floor' | 'roof' | 'bulkhead' | 'door' | 'item' | 'centre' | 'grid'

export interface SnapSettings {
  /** Grid step in mm, 0 = off. */
  gridMm: number
  /** Rotation step in degrees, 0 = free rotation. */
  angleStepDeg: number
  /** Master switch for snapping to surfaces and other parts. */
  snapToObjects: boolean
  /** Pull distance in mm. */
  thresholdMm: number
}

export const DEFAULT_SNAP: SnapSettings = {
  gridMm: 10,
  angleStepDeg: 90,
  snapToObjects: true,
  thresholdMm: 40,
}

/**
 * A snap target on one axis. `align` says which feature of the moving box lines up with `pos`:
 * its min face, max face, both faces (either may match), or its centre.
 */
export interface Target {
  pos: number
  align: 'min' | 'max' | 'both' | 'centre'
  kind: TargetKind
  sourceId?: string
}

export interface SnapContext {
  van: VanModel
  items: PlacedItem[]
  parts: Record<string, PartDef>
  /** Item ids to ignore (the one being moved, plus anything attached to it). */
  ignoreIds: ReadonlySet<string>
  settings: SnapSettings
}

const NEIGHBOUR_MARGIN = 150

function overlapsBand(a0: number, a1: number, b0: number, b1: number, margin = NEIGHBOUR_MARGIN) {
  return a1 > b0 - margin && a0 < b1 + margin
}

const other = (axis: Axis): [Axis, Axis] =>
  axis === 'x' ? ['y', 'z'] : axis === 'y' ? ['x', 'z'] : ['x', 'y']

/** Targets for one axis given the box we are trying to place (centre already guessed). */
export function axisTargets(axis: Axis, box: AABB, ctx: SnapContext, only?: PlacedItem[]): Target[] {
  const { van } = ctx
  const out: Target[] = []
  const [a1, a2] = other(axis)

  if (!only) {
    if (axis === 'x') {
      const { neg, pos } = wallTargets(van, Math.max(0, box.min.y), box.max.y, box.min.z, box.max.z)
      for (const t of neg) out.push({ pos: t.x, align: 'min', kind: t.kind })
      for (const t of pos) out.push({ pos: t.x, align: 'max', kind: t.kind })
      out.push({ pos: 0, align: 'centre', kind: 'centre' })
    } else if (axis === 'y') {
      out.push({ pos: 0, align: 'min', kind: 'floor' })
      out.push({ pos: ceilingYMin(van, box.min.x, box.max.x), align: 'max', kind: 'roof' })
    } else {
      out.push({ pos: 0, align: 'min', kind: 'bulkhead' })
      out.push({ pos: van.dimensions.lengthMm, align: 'max', kind: 'bulkhead' })
      const d = van.doors.side
      if (d.widthMm > 0) {
        out.push({ pos: d.zStart, align: 'both', kind: 'door' })
        out.push({ pos: d.zStart + d.widthMm, align: 'both', kind: 'door' })
      }
    }
    for (const a of archBoxes(van)) {
      // An arch is a target only when the box overlaps it on the two other axes.
      const near =
        overlapsBand(box.min[a1], box.max[a1], a.box.min[a1], a.box.max[a1], 0) &&
        overlapsBand(box.min[a2], box.max[a2], a.box.min[a2], a.box.max[a2], 0)
      if (!near) continue
      if (axis === 'y') {
        out.push({ pos: a.box.max.y, align: 'min', kind: 'arch' })
      } else {
        out.push({ pos: a.box.min[axis], align: 'max', kind: 'arch' })
        out.push({ pos: a.box.max[axis], align: 'min', kind: 'arch' })
      }
    }
  }

  const pool = only ?? ctx.items
  for (const it of pool) {
    if (ctx.ignoreIds.has(it.id) || it.hidden) continue
    const b = itemAABB(it)
    if (
      !overlapsBand(box.min[a1], box.max[a1], b.min[a1], b.max[a1]) ||
      !overlapsBand(box.min[a2], box.max[a2], b.min[a2], b.max[a2])
    )
      continue
    out.push({ pos: b.min[axis], align: 'both', kind: 'item', sourceId: it.id })
    out.push({ pos: b.max[axis], align: 'both', kind: 'item', sourceId: it.id })
    out.push({ pos: (b.min[axis] + b.max[axis]) / 2, align: 'centre', kind: 'item', sourceId: it.id })
  }
  return out
}

export interface SnapResult {
  delta: number
  target: Target
  /** Which feature of the moving box matched. */
  feature: 'min' | 'max' | 'centre'
}

const PRIORITY: Record<TargetKind, number> = {
  wall: 0,
  floor: 0,
  roof: 0,
  bulkhead: 0,
  rib: 1,
  arch: 1,
  door: 2,
  item: 3,
  centre: 4,
  grid: 5,
}

/** Find the closest target within threshold for a box spanning [c - half, c + half]. */
export function bestSnap(c: number, half: number, targets: Target[], threshold: number): SnapResult | null {
  let best: SnapResult | null = null
  const consider = (feature: 'min' | 'max' | 'centre', value: number, t: Target) => {
    const delta = t.pos - value
    if (Math.abs(delta) > threshold) return
    if (
      !best ||
      Math.abs(delta) < Math.abs(best.delta) - 0.01 ||
      (Math.abs(Math.abs(delta) - Math.abs(best.delta)) <= 0.01 &&
        PRIORITY[t.kind] < PRIORITY[best.target.kind])
    ) {
      best = { delta, target: t, feature }
    }
  }
  for (const t of targets) {
    if (t.align === 'min' || t.align === 'both') consider('min', c - half, t)
    if (t.align === 'max' || t.align === 'both') consider('max', c + half, t)
    if (t.align === 'centre') consider('centre', c, t)
  }
  return best
}
