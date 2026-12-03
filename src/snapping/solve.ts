import type { AABB, Axis, Mount, PlacedItem, Vec3 } from '@/lib/types'
import {
  aabbFromCentre,
  clamp,
  itemAABB,
  itemExtents,
  normaliseYaw,
  rotateXZ,
  roundTo,
  v3,
  AXES,
} from '@/lib/geometry'
import { archBoxes, ceilingYMin, halfWidthMin, wallTargets } from '@/lib/shell'
import { axisTargets, bestSnap } from './targets'
import type { SnapContext, TargetKind } from './targets'

export type SurfaceHit =
  | { kind: 'floor' | 'wall_left' | 'wall_right' | 'roof' | 'bulkhead' | 'rear_doors' }
  | { kind: 'arch'; side: 'left' | 'right' }
  | { kind: 'item'; itemId: string; topFace: boolean }

export interface Hit {
  point: Vec3
  surface: SurfaceHit
}

export interface Guide {
  axis: Axis
  value: number
  kind: TargetKind
  centre: Vec3
  size: Vec3
}

export interface Placement {
  position: Vec3
  yaw: number
  extents: Vec3
  guides: Guide[]
  parentId?: string
  valid: boolean
  reason?: string
}

export interface PlaceInput {
  mount: Mount
  parentTags?: string[]
  orientToWall?: boolean
  defaultMountY?: number
  /** Size in the item's own frame. */
  size: Vec3
  /** Rotation the user asked for, added on top of any automatic wall orientation. */
  manualYaw: number
  /** The placed part's own tags. A parent's snap point named after one of them is a mounting spot. */
  tags?: string[]
  /** manualYaw is already the item's full yaw (moving a placed item), not an extra turn. */
  manualYawIsAbsolute?: boolean
  hit: Hit
  ctx: SnapContext
}

// neg = the wall at -x (vehicle right), pos = the wall at +x (vehicle left). Yaw turns the item's local +z (its front) into the van.
type Wall = 'neg' | 'pos' | 'rear' | 'front'
const WALL_YAW: Record<Wall, number> = { neg: 90, pos: 270, front: 180, rear: 0 }

function nearestWall(p: Vec3, ctx: SnapContext, y: number): { wall: Wall; dist: number } {
  const half = halfWidthMin(ctx.van, Math.max(0, y - 200), y + 200)
  const cands: { wall: Wall; dist: number }[] = [
    { wall: 'neg', dist: p.x + half },
    { wall: 'pos', dist: half - p.x },
    { wall: 'rear', dist: p.z },
    { wall: 'front', dist: ctx.van.dimensions.lengthMm - p.z },
  ]
  return cands.reduce((a, b) => (b.dist < a.dist ? b : a))
}

/** Core: snap a box centre along the free axes. Returns the new centre and the guides that fired. */
export function snapBox(
  centre: Vec3,
  ext: Vec3,
  fixed: readonly Axis[],
  ctx: SnapContext,
  only?: PlacedItem[],
): { centre: Vec3; guides: Guide[] } {
  const c = { ...centre }
  const fired: Partial<Record<Axis, { value: number; kind: TargetKind }>> = {}
  const thr = ctx.settings.thresholdMm
  if (ctx.settings.snapToObjects || only) {
    for (let pass = 0; pass < 2; pass++) {
      const box = aabbFromCentre(c, ext)
      for (const axis of AXES) {
        if (fixed.includes(axis)) continue
        const res = bestSnap(c[axis], ext[axis] / 2, axisTargets(axis, box, ctx, only), thr)
        if (res) {
          c[axis] += res.delta
          fired[axis] = { value: res.target.pos, kind: res.target.kind }
        } else delete fired[axis]
      }
    }
  }
  if (ctx.settings.gridMm > 0) {
    for (const axis of AXES) {
      if (fixed.includes(axis) || fired[axis]) continue
      const min = c[axis] - ext[axis] / 2
      c[axis] += roundTo(min, ctx.settings.gridMm) - min
    }
  }
  const guides: Guide[] = []
  for (const axis of AXES) {
    const f = fired[axis]
    if (!f) continue
    const size = v3(ext.x, ext.y, ext.z)
    size[axis] = 0
    guides.push({ axis, value: f.value, kind: f.kind, centre: { ...c, [axis]: f.value }, size })
  }
  return { centre: c, guides }
}

function clampToShell(c: Vec3, ext: Vec3, ctx: SnapContext, free: readonly Axis[]): Vec3 {
  const L = ctx.van.dimensions.lengthMm
  const out = { ...c }
  if (free.includes('z')) out.z = clamp(out.z, ext.z / 2, Math.max(ext.z / 2, L - ext.z / 2))
  if (free.includes('x')) {
    const half = halfWidthMin(ctx.van, Math.max(0, out.y - ext.y / 2), out.y + ext.y / 2)
    const lim = Math.max(0, half - ext.x / 2)
    out.x = clamp(out.x, -lim, lim)
  }
  return out
}

/** Depth of the surface plane the item's back should touch on the given wall, for the item's band. */
function wallPlane(wall: Wall, box: AABB, ctx: SnapContext): number {
  if (wall === 'rear') return 0
  if (wall === 'front') return ctx.van.dimensions.lengthMm
  const { neg, pos } = wallTargets(ctx.van, Math.max(0, box.min.y), box.max.y, box.min.z, box.max.z)
  return wall === 'neg' ? Math.max(...neg.map((t) => t.x)) : Math.min(...pos.map((t) => t.x))
}

function placeOnWall(wall: Wall, input: PlaceInput, rawCentre: Vec3, yaw: number): Placement {
  const { ctx, size } = input
  const ext = itemExtents({ size, yaw })
  const wallAxis: Axis = wall === 'neg' || wall === 'pos' ? 'x' : 'z'
  const sign = wall === 'neg' || wall === 'rear' ? 1 : -1
  const c = clampToShell({ ...rawCentre }, ext, ctx, wallAxis === 'x' ? ['z'] : ['x'])
  const apply = (centre: Vec3): Vec3 => {
    const plane = wallPlane(wall, aabbFromCentre(centre, ext), ctx)
    return { ...centre, [wallAxis]: plane + (sign * ext[wallAxis]) / 2 }
  }
  let cur = apply(c)
  const snapped = snapBox(cur, ext, [wallAxis], ctx)
  cur = apply(snapped.centre)
  // y must not leave the van
  cur.y = clamp(
    cur.y,
    ext.y / 2,
    Math.max(ext.y / 2, ceilingYMin(ctx.van, cur.x - ext.x / 2, cur.x + ext.x / 2) - ext.y / 2),
  )
  return { position: cur, yaw, extents: ext, guides: snapped.guides, valid: true }
}

function wallFromSurface(hit: Hit, ctx: SnapContext, y: number): Wall {
  switch (hit.surface.kind) {
    case 'wall_left':
      return 'pos'
    case 'wall_right':
      return 'neg'
    case 'bulkhead':
      return 'front'
    case 'rear_doors':
      return 'rear'
    default:
      return nearestWall(hit.point, ctx, y).wall
  }
}

function placeOnFloor(input: PlaceInput, baseY = 0): Placement {
  const { ctx, size, hit } = input
  let autoYaw = 0
  if (input.orientToWall) {
    const near = nearestWall(hit.point, ctx, baseY + 400)
    if (near.dist <= size.z / 2 + 250) autoYaw = WALL_YAW[near.wall]
  }
  const yaw = normaliseYaw(autoYaw + input.manualYaw)
  const ext = itemExtents({ size, yaw })
  const raw = clampToShell(v3(hit.point.x, baseY + ext.y / 2, hit.point.z), ext, ctx, ['x', 'z'])
  const { centre, guides } = snapBox(raw, ext, ['y'], ctx)
  return { position: { ...centre, y: baseY + ext.y / 2 }, yaw, extents: ext, guides, valid: true }
}

function placeOnCeiling(input: PlaceInput): Placement {
  const { ctx, size, hit } = input
  const yaw = normaliseYaw(input.manualYaw)
  const ext = itemExtents({ size, yaw })
  const roofY = (x: number) => ceilingYMin(ctx.van, x - ext.x / 2, x + ext.x / 2)
  const raw = clampToShell(v3(hit.point.x, roofY(hit.point.x) - ext.y / 2, hit.point.z), ext, ctx, ['x', 'z'])
  const { centre, guides } = snapBox(raw, ext, ['y'], ctx)
  centre.y = roofY(centre.x) - ext.y / 2
  return { position: centre, yaw, extents: ext, guides, valid: true }
}

function parentAllows(parent: PlacedItem, input: PlaceInput): boolean {
  if (input.mount === 'any') return true
  const tags = (parent.partId && input.ctx.parts[parent.partId]?.tags) || []
  return (input.parentTags ?? []).some((t) => tags.includes(t))
}

/**
 * A mounting spot on the parent for this part: the parent's snap point named after one of the part's tags
 * (the sink unit's "tap" point, behind the basin), in world millimetres. The point's `at` is a fraction of
 * the parent's size in its own frame.
 */
export function mountSpot(parent: PlacedItem, input: Pick<PlaceInput, 'tags' | 'ctx'>): Vec3 | undefined {
  const def = parent.partId ? input.ctx.parts[parent.partId] : undefined
  const sp = def?.snapPoints.find((p) => (input.tags ?? []).includes(p.name))
  if (!sp) return undefined
  const [fx, fy, fz] = sp.at
  const [dx, dz] = rotateXZ(fx * parent.size.x, fz * parent.size.z, parent.yaw)
  return v3(parent.position.x + dx, parent.position.y + fy * parent.size.y, parent.position.z + dz)
}

function placeOnItem(parent: PlacedItem, input: PlaceInput): Placement {
  const { ctx, size, hit } = input
  const spot = mountSpot(parent, input)
  if (spot && ctx.settings.snapToObjects) {
    // A parent with a spot for this part takes it there wherever it is dropped on the parent's top (a tap
    // dropped on the basin goes behind it), facing the way the parent faces so a tap's spout is over the
    // basin. With object snapping off it goes where it is dropped.
    const yaw = normaliseYaw(input.manualYawIsAbsolute ? parent.yaw : parent.yaw + input.manualYaw)
    const ext = itemExtents({ size, yaw })
    const position = v3(spot.x, itemAABB(parent).max.y + ext.y / 2, spot.z)
    return { position, yaw, extents: ext, guides: [], parentId: parent.id, valid: true }
  }
  const yaw = normaliseYaw(input.manualYaw)
  const ext = itemExtents({ size, yaw })
  const pb = itemAABB(parent)
  const top = pb.max.y
  const fit = (v: number, lo: number, hi: number) =>
    hi - lo >= ext.x ? clamp(v, lo + ext.x / 2, hi - ext.x / 2) : (lo + hi) / 2
  const fitZ = (v: number, lo: number, hi: number) =>
    hi - lo >= ext.z ? clamp(v, lo + ext.z / 2, hi - ext.z / 2) : (lo + hi) / 2
  const raw = v3(fit(hit.point.x, pb.min.x, pb.max.x), top + ext.y / 2, fitZ(hit.point.z, pb.min.z, pb.max.z))
  const { centre, guides } = snapBox(raw, ext, ['y'], ctx, [parent])
  centre.x = fit(centre.x, pb.min.x, pb.max.x)
  centre.z = fitZ(centre.z, pb.min.z, pb.max.z)
  return { position: centre, yaw, extents: ext, guides, parentId: parent.id, valid: true }
}

/** Resolve where a part goes for the current cursor hit. Pure: no scene objects involved. */
export function solvePlacement(input: PlaceInput): Placement {
  const { hit, ctx, mount } = input
  const surf = hit.surface
  const item =
    surf.kind === 'item' ? ctx.items.find((i) => i.id === surf.itemId && !ctx.ignoreIds.has(i.id)) : undefined

  const fallback = (reason: string): Placement => ({
    ...placeOnFloor({ ...input, orientToWall: false }),
    valid: false,
    reason,
  })

  switch (mount) {
    case 'item': {
      if (!item || surf.kind !== 'item' || !surf.topFace)
        return fallback(`Needs a ${(input.parentTags ?? []).join(' or ')} to sit on`)
      if (!parentAllows(item, input))
        return fallback(`Only fits on a ${(input.parentTags ?? []).join(' or ')}`)
      return placeOnItem(item, input)
    }
    case 'floor':
      return placeOnFloor(input)
    case 'wall': {
      const yGuess =
        surf.kind === 'floor' || surf.kind === 'item'
          ? (input.defaultMountY ?? 1000)
          : hit.point.y - input.size.y / 2
      const wall = wallFromSurface(hit, ctx, yGuess)
      const yaw = normaliseYaw(WALL_YAW[wall] + input.manualYaw)
      const ext0 = itemExtents({ size: input.size, yaw })
      const baseY =
        surf.kind === 'floor' || surf.kind === 'item'
          ? (input.defaultMountY ?? 1000)
          : hit.point.y - ext0.y / 2
      const raw = v3(hit.point.x, baseY + ext0.y / 2, hit.point.z)
      return placeOnWall(wall, input, raw, yaw)
    }
    case 'ceiling':
      return placeOnCeiling(input)
    case 'any': {
      if (surf.kind === 'item' && item && surf.topFace) return placeOnItem(item, input)
      if (surf.kind === 'arch') {
        const arch = archBoxes(ctx.van).find((a) => a.side === surf.side)
        return placeOnFloor(input, arch ? arch.box.max.y : 0)
      }
      if (
        surf.kind === 'wall_left' ||
        surf.kind === 'wall_right' ||
        surf.kind === 'bulkhead' ||
        surf.kind === 'rear_doors'
      )
        return solvePlacement({ ...input, mount: 'wall' })
      if (surf.kind === 'roof') return placeOnCeiling(input)
      return placeOnFloor(input)
    }
  }
}

/** Move a free-form item (push/pull box or extrusion) on its current height plane, with snapping. */
export function solveFreeMove(
  item: PlacedItem,
  targetXZ: { x: number; z: number },
  ctx: SnapContext,
): Placement {
  const ext = itemExtents(item)
  const raw = clampToShell(v3(targetXZ.x, item.position.y, targetXZ.z), ext, ctx, ['x', 'z'])
  const { centre, guides } = snapBox(raw, ext, ['y'], ctx)
  return { position: { ...centre, y: item.position.y }, yaw: item.yaw, extents: ext, guides, valid: true }
}

/** Snap a bare point (ruler ends, rectangle corners, polygon vertices) to surfaces, edges and the grid. */
export function snapPoint(
  p: Vec3,
  axes: readonly Axis[],
  ctx: SnapContext,
): { point: Vec3; guides: Guide[] } {
  const c = { ...p }
  const guides: Guide[] = []
  const box = aabbFromCentre(c, v3(0, 0, 0))
  for (const axis of axes) {
    const res = ctx.settings.snapToObjects
      ? bestSnap(c[axis], 0, axisTargets(axis, box, ctx), ctx.settings.thresholdMm)
      : null
    if (res) {
      c[axis] += res.delta
      guides.push({ axis, value: res.target.pos, kind: res.target.kind, centre: { ...c }, size: v3(0, 0, 0) })
    } else if (ctx.settings.gridMm > 0) {
      c[axis] = roundTo(c[axis], ctx.settings.gridMm)
    }
  }
  return { point: c, guides }
}
