import type { AABB, SurfaceId, Vec3, VanModel } from './types'
import { v3 } from './geometry'

/** Half cross-section as [halfWidth, y] pairs, floor edge to roof centre. */
type Profile = VanModel['profile']

/** Half-width of the interior at height y (linear between profile points). */
export function halfWidthAt(van: VanModel, y: number): number {
  const p: Profile = van.profile
  const first = p[0] as [number, number]
  const last = p[p.length - 1] as [number, number]
  if (y <= first[1]) return first[0]
  if (y >= last[1]) return last[0]
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1] as [number, number]
    const b = p[i] as [number, number]
    if (y <= b[1]) {
      const t = (y - a[1]) / (b[1] - a[1])
      return a[0] + (b[0] - a[0]) * t
    }
  }
  return last[0]
}

/** Narrowest half-width over the height band [y0, y1]. Convex profile, so the minimum is at an end or a vertex. */
export function halfWidthMin(van: VanModel, y0: number, y1: number): number {
  let m = Math.min(halfWidthAt(van, y0), halfWidthAt(van, y1))
  for (const [x, y] of van.profile) if (y > y0 && y < y1) m = Math.min(m, x)
  return m
}

export function interiorHeight(van: VanModel): number {
  return (van.profile[van.profile.length - 1] as [number, number])[1]
}

/** Roof height above floor at lateral position |x|; 0 when |x| is outside the van. */
export function ceilingYAt(van: VanModel, x: number): number {
  const ax = Math.abs(x)
  const p = van.profile
  // Index of the widest point; the roof is everything after it.
  let widest = 0
  for (let i = 0; i < p.length; i++)
    if ((p[i] as [number, number])[0] > (p[widest] as [number, number])[0]) widest = i
  const wPt = p[widest] as [number, number]
  if (ax > wPt[0]) return 0
  for (let i = widest + 1; i < p.length; i++) {
    const a = p[i - 1] as [number, number]
    const b = p[i] as [number, number]
    if (ax >= b[0]) {
      const t = a[0] === b[0] ? 0 : (ax - a[0]) / (b[0] - a[0])
      return a[1] + (b[1] - a[1]) * t
    }
  }
  return interiorHeight(van)
}

/** Lowest roof height over the lateral band [x0, x1] (roof is lowest toward the walls). */
export function ceilingYMin(van: VanModel, x0: number, x1: number): number {
  return Math.min(
    ceilingYAt(van, Math.max(Math.abs(x0), Math.abs(x1))),
    ceilingYAt(van, Math.min(Math.abs(x0), Math.abs(x1))),
  )
}

/** +1 for the vehicle's left (x > 0), -1 for the right. See the axis convention in types.ts. */
export const sideSign = (side: 'left' | 'right'): 1 | -1 => (side === 'left' ? 1 : -1)

export interface ArchBox {
  side: 'left' | 'right'
  box: AABB
}

export function archBoxes(van: VanModel): ArchBox[] {
  return van.wheelArches.map((a) => {
    const half = halfWidthMin(van, 0, a.height)
    const sign = sideSign(a.side)
    const outer = sign * half
    const inner = sign * (half - a.intrusionMm)
    return {
      side: a.side,
      box: {
        min: v3(Math.min(outer, inner), 0, a.zStart),
        max: v3(Math.max(outer, inner), a.height, a.zStart + a.length),
      },
    }
  })
}

/** Zone in front of the side sliding door that should stay clear so the door stays usable. */
export function sideDoorZone(van: VanModel): AABB {
  const d = van.doors.side
  const sign = sideSign(d.side)
  const wall = sign * halfWidthAt(van, d.heightMm / 2)
  const inner = wall - sign * 500
  return {
    min: v3(Math.min(wall, inner), 0, d.zStart),
    max: v3(Math.max(wall, inner), d.heightMm, d.zStart + d.widthMm),
  }
}

export interface WallTarget {
  x: number
  kind: 'wall' | 'rib'
}

/** Positions of the -x (vehicle right) and +x (vehicle left) surfaces seen by an item spanning the given bands. */
export function wallTargets(van: VanModel, y0: number, y1: number, z0: number, z1: number) {
  const half = halfWidthMin(van, y0, y1)
  const neg: WallTarget[] = [{ x: -half, kind: 'wall' }]
  const pos: WallTarget[] = [{ x: half, kind: 'wall' }]
  for (const r of van.ribs) {
    if (z1 > r.z - r.widthMm / 2 && z0 < r.z + r.widthMm / 2) {
      neg.push({ x: -half + r.depthMm, kind: 'rib' })
      pos.push({ x: half - r.depthMm, kind: 'rib' })
    }
  }
  return { neg, pos }
}

export function polylineLength(points: [number, number][]): number {
  let l = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1] as [number, number]
    const b = points[i] as [number, number]
    l += Math.hypot(b[0] - a[0], b[1] - a[1])
  }
  return l
}

/** Profile points split at the wall-top vertex: `wall` runs floor to wall top, `roof` runs wall top to centre line. */
export function splitProfile(van: VanModel): { wall: [number, number][]; roof: [number, number][] } {
  const top = van.dimensions.wallTopMm
  const idx = van.profile.findIndex(([, y]) => y >= top)
  const cut = idx < 0 ? van.profile.length - 1 : idx
  return { wall: van.profile.slice(0, cut + 1), roof: van.profile.slice(cut) }
}

/** Surface areas in m2, from the cross-section profile. Wheel arches and openings are not deducted. */
export function surfaceAreasM2(van: VanModel): Record<SurfaceId, number> {
  const p = van.profile
  const L = van.dimensions.lengthMm
  const { wall, roof } = splitProfile(van)
  const m2 = (a: number) => a / 1e6
  let cross = 0
  for (let i = 1; i < p.length; i++) {
    const [x0, y0] = p[i - 1] as [number, number]
    const [x1, y1] = p[i] as [number, number]
    cross += ((x0 + x1) / 2) * (y1 - y0)
  }
  return {
    floor: m2(L * 2 * (p[0] as [number, number])[0]),
    wall_left: m2(L * polylineLength(wall)),
    wall_right: m2(L * polylineLength(wall)),
    roof: m2(L * 2 * polylineLength(roof)),
    bulkhead: m2(2 * cross),
    rear_doors: m2(2 * cross),
  }
}

export interface ShellCheck {
  inside: boolean
  /** How far the box pokes into the wall/roof, mm. */
  depth: number
}

/** Is the box inside the van's interior cross-section and length? */
export function checkInsideShell(van: VanModel, b: AABB): ShellCheck {
  const halfNeeded = Math.max(Math.abs(b.min.x), Math.abs(b.max.x))
  const available = halfWidthMin(van, Math.max(0, b.min.y), Math.min(interiorHeight(van), b.max.y))
  let depth = Math.max(0, halfNeeded - available)
  depth = Math.max(
    depth,
    b.max.y - interiorHeight(van),
    -b.min.y,
    b.max.z - van.dimensions.lengthMm,
    -b.min.z,
  )
  return { inside: depth <= 1, depth: Math.max(0, depth) }
}

export function shellExtents(van: VanModel): Vec3 {
  return v3(van.dimensions.widthMaxMm, interiorHeight(van), van.dimensions.lengthMm)
}
