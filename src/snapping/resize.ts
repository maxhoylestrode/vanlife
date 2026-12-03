import type { Axis, Face, PartDef, PlacedItem } from '@/lib/types'
import {
  clamp,
  faceAxis,
  faceSign,
  isRightAngle,
  itemAABB,
  normaliseYaw,
  polygonBounds,
  roundTo,
} from '@/lib/geometry'
import type { Pt } from '@/lib/geometry'
import { axisTargets, bestSnap } from './targets'
import type { SnapContext, TargetKind } from './targets'

export const BOX_LIMITS = { min: 20, max: 4500, step: 10 }

export interface ResizeResult {
  position: PlacedItem['position']
  size: PlacedItem['size']
  polygon?: Pt[]
  snapped?: { kind: TargetKind; value: number }
}

/** Which of the item's local axes a world axis maps to (right-angle yaw only). */
export function localAxisFor(world: Axis, yaw: number): Axis {
  if (world === 'y') return 'y'
  const quarter = Math.round(normaliseYaw(yaw) / 90) % 2
  return quarter === 0 ? world : world === 'x' ? 'z' : 'x'
}

export function canResize(item: PlacedItem): boolean {
  return isRightAngle(item.yaw) && !item.locked
}

export function sizeLimits(item: PlacedItem, parts: Record<string, PartDef>, local: Axis) {
  const part = item.partId ? parts[item.partId] : undefined
  if (part) return part.dims[local]
  return { min: BOX_LIMITS.min, max: BOX_LIMITS.max, step: BOX_LIMITS.step, default: item.size[local] }
}

/**
 * Drag one face of an item to `desired` (world coordinate on that face's axis). The opposite face stays put.
 * The dragged face snaps to walls, arches and neighbouring faces, then to the grid, then clamps to the part's range.
 */
export function resizeFace(item: PlacedItem, face: Face, desired: number, ctx: SnapContext): ResizeResult {
  const axis = faceAxis(face)
  const sign = faceSign(face)
  const local = localAxisFor(axis, item.yaw)
  const lim = sizeLimits(item, ctx.parts, local)
  const box = itemAABB(item)
  const fixedFace = sign > 0 ? box.min[axis] : box.max[axis]

  let pos = desired
  let snapped: ResizeResult['snapped']
  if (ctx.settings.snapToObjects) {
    // Treat the dragged face as a zero-thickness box so only that face matches targets.
    const probe = { min: { ...box.min }, max: { ...box.max } }
    probe.min[axis] = sign > 0 ? fixedFace : pos
    probe.max[axis] = sign > 0 ? pos : fixedFace
    const targets = axisTargets(axis, probe, { ...ctx, ignoreIds: new Set([...ctx.ignoreIds, item.id]) })
      .filter((t) => t.align !== 'centre')
      .map((t) => ({ ...t, align: sign > 0 ? ('max' as const) : ('min' as const) }))
    const res = bestSnap(pos, 0, targets, ctx.settings.thresholdMm)
    if (res) {
      pos += res.delta
      snapped = { kind: res.target.kind, value: res.target.pos }
    }
  }
  if (!snapped && ctx.settings.gridMm > 0) pos = roundTo(pos, ctx.settings.gridMm)

  let newSize = sign > 0 ? pos - fixedFace : fixedFace - pos
  const hasSnapTarget = Boolean(snapped)
  if (!hasSnapTarget)
    newSize = roundTo(newSize, Math.min(lim.step, ctx.settings.gridMm > 0 ? ctx.settings.gridMm : lim.step))
  newSize = clamp(newSize, lim.min, lim.max)

  const worldMin = sign > 0 ? fixedFace : fixedFace - newSize
  const worldMax = sign > 0 ? fixedFace + newSize : fixedFace
  const position = { ...item.position, [axis]: (worldMin + worldMax) / 2 }
  const size = { ...item.size, [local]: newSize }
  const out: ResizeResult = { position, size, snapped }
  if (item.polygon) {
    const b = polygonBounds(item.polygon)
    const sx = local === 'x' ? newSize / (b.w || 1) : 1
    const sz = local === 'z' ? newSize / (b.d || 1) : 1
    out.polygon = item.polygon.map(([x, z]) => [x * sx, z * sz] as Pt)
  }
  return out
}
