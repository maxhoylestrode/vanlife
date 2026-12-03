import * as THREE from 'three'
import type { Face, Vec3 } from '@/lib/types'
import type { Hit } from '@/snapping/solve'

// Raycast helpers. The scene root is scaled 0.001 (mm to metres), so points are converted back to mm here.

export type Pick =
  | { kind: 'handle'; face: Face; itemId: string }
  | { kind: 'poly'; itemId: string; index: number; part: 'vertex' | 'edge' }
  | { kind: 'hit'; hit: Hit; itemId?: string; faceNormal?: Vec3 }

interface Tags {
  handle?: { face: Face; itemId: string }
  poly?: { itemId: string; index: number; part: 'vertex' | 'edge' }
  itemId?: string
  surface?: string
  side?: 'left' | 'right'
  ignorePick?: boolean
}

function tagsOf(obj: THREE.Object3D): Tags {
  const out: Tags = {}
  let o: THREE.Object3D | null = obj
  while (o) {
    const u = o.userData as Tags
    if (u.ignorePick) out.ignorePick = true
    if (!out.handle && u.handle) out.handle = u.handle
    if (!out.poly && u.poly) out.poly = u.poly
    if (!out.itemId && u.itemId) out.itemId = u.itemId
    if (!out.surface && u.surface) {
      out.surface = u.surface
      out.side = u.side
    }
    o = o.parent
  }
  return out
}

export function raycastRoot(
  raycaster: THREE.Raycaster,
  root: THREE.Object3D,
  opts: { ignoreItems?: ReadonlySet<string>; handles?: boolean } = {},
): Pick | null {
  const hits = raycaster.intersectObject(root, true)
  // Handles are drawn on top of everything, so they win over nearer geometry.
  if (opts.handles !== false) {
    for (const h of hits) {
      if (!h.object.visible) continue
      const t = tagsOf(h.object)
      if (t.handle) return { kind: 'handle', face: t.handle.face, itemId: t.handle.itemId }
      if (t.poly) return { kind: 'poly', ...t.poly }
    }
  }
  for (const h of hits) {
    if (!h.object.visible) continue
    const t = tagsOf(h.object)
    if (t.ignorePick) continue
    if (t.handle || t.poly) continue
    const point = root.worldToLocal(h.point.clone())
    const p: Vec3 = { x: point.x, y: point.y, z: point.z }
    if (t.itemId) {
      if (opts.ignoreItems?.has(t.itemId)) continue
      const n = h.face
        ? h.face.normal.clone().transformDirection(h.object.matrixWorld)
        : new THREE.Vector3(0, 1, 0)
      return {
        kind: 'hit',
        itemId: t.itemId,
        faceNormal: { x: n.x, y: n.y, z: n.z },
        hit: { point: p, surface: { kind: 'item', itemId: t.itemId, topFace: n.y > 0.7 } },
      }
    }
    if (t.surface === 'arch')
      return { kind: 'hit', hit: { point: p, surface: { kind: 'arch', side: t.side ?? 'left' } } }
    if (t.surface) return { kind: 'hit', hit: { point: p, surface: { kind: t.surface as 'floor' } } }
  }
  return null
}

/** The pointer ray in mm, in the root's local space. */
export function rayInMm(raycaster: THREE.Raycaster, root: THREE.Object3D): { origin: Vec3; dir: Vec3 } {
  const o = root.worldToLocal(raycaster.ray.origin.clone())
  const d = raycaster.ray.direction
  return { origin: { x: o.x, y: o.y, z: o.z }, dir: { x: d.x, y: d.y, z: d.z } }
}

/** Where the ray crosses the plane axis = value (mm), or null if parallel or behind. */
export function rayPlane(
  ray: { origin: Vec3; dir: Vec3 },
  axis: 'x' | 'y' | 'z',
  value: number,
): Vec3 | null {
  const dn = ray.dir[axis]
  if (Math.abs(dn) < 1e-6) return null
  const t = (value - ray.origin[axis]) / dn
  if (t < 0) return null
  return { x: ray.origin.x + ray.dir.x * t, y: ray.origin.y + ray.dir.y * t, z: ray.origin.z + ray.dir.z * t }
}

/** Parameter (mm along the axis) of the point on an axis-aligned line closest to the ray. */
export function closestOnAxis(
  ray: { origin: Vec3; dir: Vec3 },
  through: Vec3,
  axis: 'x' | 'y' | 'z',
): number {
  const d1 = ray.dir
  const d2 = { x: 0, y: 0, z: 0, [axis]: 1 } as Vec3
  const w = { x: ray.origin.x - through.x, y: ray.origin.y - through.y, z: ray.origin.z - through.z }
  const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z
  const a = dot(d1, d1)
  const b = dot(d1, d2)
  const c = dot(d2, d2)
  const d = dot(d1, w)
  const e = dot(d2, w)
  const denom = a * c - b * b
  if (Math.abs(denom) < 1e-9) return through[axis]
  const s = (a * e - b * d) / denom
  return through[axis] + s
}
