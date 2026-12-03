import type { AABB, Axis, Face, PlacedItem, Vec3 } from './types'

export const v3 = (x = 0, y = 0, z = 0): Vec3 => ({ x, y, z })
export const add = (a: Vec3, b: Vec3): Vec3 => v3(a.x + b.x, a.y + b.y, a.z + b.z)
export const sub = (a: Vec3, b: Vec3): Vec3 => v3(a.x - b.x, a.y - b.y, a.z - b.z)
export const AXES: Axis[] = ['x', 'y', 'z']

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))
export const roundTo = (v: number, step: number) => (step > 0 ? Math.round(v / step) * step : v)
export const deg2rad = (d: number) => (d * Math.PI) / 180
export const normaliseYaw = (d: number) => ((d % 360) + 360) % 360
export const isRightAngle = (yaw: number) => Math.abs(normaliseYaw(yaw) % 90) < 1e-6

/** Local (lx, lz) to world offset, matching three.js rotation.y = yaw. */
export function rotateXZ(lx: number, lz: number, yawDeg: number): [number, number] {
  const t = deg2rad(yawDeg)
  const c = Math.cos(t)
  const s = Math.sin(t)
  return [lx * c + lz * s, -lx * s + lz * c]
}

/** World extents of the item's rotated bounding box. */
export function itemExtents(item: Pick<PlacedItem, 'size' | 'yaw'>): Vec3 {
  const t = deg2rad(item.yaw)
  const c = Math.abs(Math.cos(t))
  const s = Math.abs(Math.sin(t))
  const snap = (n: number) => (Math.abs(n) < 1e-9 ? 0 : Math.abs(n - 1) < 1e-9 ? 1 : n)
  const cc = snap(c)
  const ss = snap(s)
  return v3(item.size.x * cc + item.size.z * ss, item.size.y, item.size.x * ss + item.size.z * cc)
}

export function aabbFromCentre(centre: Vec3, extents: Vec3): AABB {
  return {
    min: v3(centre.x - extents.x / 2, centre.y - extents.y / 2, centre.z - extents.z / 2),
    max: v3(centre.x + extents.x / 2, centre.y + extents.y / 2, centre.z + extents.z / 2),
  }
}

export const itemAABB = (item: PlacedItem): AABB => aabbFromCentre(item.position, itemExtents(item))

export function aabbCentre(b: AABB): Vec3 {
  return v3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2)
}

/** Overlap depth on each axis (positive when overlapping). */
export function overlapDepth(a: AABB, b: AABB): Vec3 {
  return v3(
    Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x),
    Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y),
    Math.min(a.max.z, b.max.z) - Math.max(a.min.z, b.min.z),
  )
}

/** True when the boxes overlap by more than `tol` mm on every axis (touching faces do not count). */
export function aabbOverlap(a: AABB, b: AABB, tol = 2): boolean {
  const d = overlapDepth(a, b)
  return d.x > tol && d.y > tol && d.z > tol
}

export function expandAABB(b: AABB, by: number): AABB {
  return {
    min: v3(b.min.x - by, b.min.y - by, b.min.z - by),
    max: v3(b.max.x + by, b.max.y + by, b.max.z + by),
  }
}

/** Box extruded outwards from one face of `b`, spanning the face. */
export function faceZone(b: AABB, face: Face, depth: number): AABB {
  const out: AABB = { min: { ...b.min }, max: { ...b.max } }
  const axis = face[0] as Axis
  if (face[1] === '+') {
    out.min[axis] = b.max[axis]
    out.max[axis] = b.max[axis] + depth
  } else {
    out.max[axis] = b.min[axis]
    out.min[axis] = b.min[axis] - depth
  }
  return out
}

// ------------------------------------------------------------------ polygons
export type Pt = [number, number]

export function polygonBounds(poly: Pt[]) {
  let minX = Infinity
  let minZ = Infinity
  let maxX = -Infinity
  let maxZ = -Infinity
  for (const [x, z] of poly) {
    minX = Math.min(minX, x)
    maxX = Math.max(maxX, x)
    minZ = Math.min(minZ, z)
    maxZ = Math.max(maxZ, z)
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    w: maxX - minX,
    d: maxZ - minZ,
    cx: (minX + maxX) / 2,
    cz: (minZ + maxZ) / 2,
  }
}

export function polygonArea(poly: Pt[]): number {
  let a = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i] as Pt
    const [x2, z2] = poly[(i + 1) % poly.length] as Pt
    a += x1 * z2 - x2 * z1
  }
  return Math.abs(a) / 2
}

export function polygonPerimeter(poly: Pt[]): number {
  let p = 0
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i] as Pt
    const [x2, z2] = poly[(i + 1) % poly.length] as Pt
    p += Math.hypot(x2 - x1, z2 - z1)
  }
  return p
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i] as Pt
    const [xj, zj] = poly[j] as Pt
    if (zi > p[1] !== zj > p[1] && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) inside = !inside
  }
  return inside
}

/** Re-centre a world polygon around its bounding box and return centre + local points. */
export function localisePolygon(world: Pt[]): { cx: number; cz: number; points: Pt[]; w: number; d: number } {
  const b = polygonBounds(world)
  return { cx: b.cx, cz: b.cz, w: b.w, d: b.d, points: world.map(([x, z]) => [x - b.cx, z - b.cz] as Pt) }
}

/** Polygon of an extrusion item in world coordinates. */
export function worldPolygon(item: PlacedItem): Pt[] {
  const poly = item.polygon
  if (!poly) return []
  return poly.map(([lx, lz]) => {
    const [dx, dz] = rotateXZ(lx, lz, item.yaw)
    return [item.position.x + dx, item.position.z + dz] as Pt
  })
}

// ---------------------------------------------------------------- transforms
/** Mirror an item left/right across x = 0 (or a given plane). */
export function mirrorItem(item: PlacedItem, planeX = 0): PlacedItem {
  const next: PlacedItem = {
    ...item,
    position: { ...item.position, x: 2 * planeX - item.position.x },
    yaw: normaliseYaw(-item.yaw),
  }
  if (item.polygon) next.polygon = item.polygon.map(([x, z]) => [-x, z] as Pt)
  return next
}

export const faceAxis = (f: Face): Axis => f[0] as Axis
export const faceSign = (f: Face): 1 | -1 => (f[1] === '+' ? 1 : -1)
