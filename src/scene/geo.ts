import * as THREE from 'three'
import type { Axis, Cutout, Face } from '@/lib/types'

// Geometry builders. All dimensions are mm; UVs are in metres so a texture repeat of
// 1000 / uvScaleMm tiles the texture at its real-world size regardless of the object's size.

/** Box with real-world UVs. */
export function boxGeo(w: number, h: number, d: number): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d)
  const uv = g.attributes.uv as THREE.BufferAttribute
  // BoxGeometry face order: +x, -x, +y, -y, +z, -z. Each face has 4 vertices.
  const dims: [number, number][] = [
    [d, h],
    [d, h],
    [w, d],
    [w, d],
    [w, h],
    [w, h],
  ]
  for (let f = 0; f < 6; f++) {
    const [du, dv] = dims[f] as [number, number]
    for (let v = 0; v < 4; v++) {
      const i = f * 4 + v
      uv.setXY(i, (uv.getX(i) * du) / 1000, (uv.getY(i) * dv) / 1000)
    }
  }
  return g
}

/** Rewrite positions/normals so shape-space (u, v, w) maps onto world axes (uAxis, vAxis, wAxis). */
function permute(g: THREE.BufferGeometry, u: Axis, v: Axis, w: Axis): THREE.BufferGeometry {
  const pos = g.attributes.position as THREE.BufferAttribute
  const nor = g.attributes.normal as THREE.BufferAttribute | undefined
  const map = (a: THREE.BufferAttribute) => {
    for (let i = 0; i < a.count; i++) {
      const s = [a.getX(i), a.getY(i), a.getZ(i)]
      const out: Record<Axis, number> = { x: 0, y: 0, z: 0 }
      out[u] = s[0] as number
      out[v] = s[1] as number
      out[w] = s[2] as number
      a.setXYZ(i, out.x, out.y, out.z)
    }
    a.needsUpdate = true
  }
  map(pos)
  if (nor) map(nor)
  // An odd permutation of the axes mirrors the mesh, so flip triangle winding to keep faces pointing outward.
  const idx = (a: Axis) => (a === 'x' ? 0 : a === 'y' ? 1 : 2)
  const even = ['012', '120', '201'].includes(`${idx(u)}${idx(v)}${idx(w)}`)
  if (!even && g.index) {
    const index = g.index
    for (let i = 0; i < index.count; i += 3) {
      const t = index.getX(i)
      index.setX(i, index.getX(i + 2))
      index.setX(i + 2, t)
    }
    index.needsUpdate = true
  }
  g.computeBoundingBox()
  return g
}

const FACE_AXES: Record<Axis, [Axis, Axis]> = { x: ['z', 'y'], y: ['x', 'z'], z: ['x', 'y'] }

/** A slab of size w x h x d with rectangular holes cut straight through along the face's axis. */
export function slabWithCutouts(
  size: { x: number; y: number; z: number },
  cutouts: Cutout[],
): THREE.BufferGeometry {
  const face = (cutouts[0] as Cutout).face as Face
  const axis = face[0] as Axis
  const [uAxis, vAxis] = FACE_AXES[axis]
  const du = size[uAxis]
  const dv = size[vAxis]
  const depth = size[axis]
  const shape = new THREE.Shape()
  shape.moveTo(-du / 2, -dv / 2)
  shape.lineTo(du / 2, -dv / 2)
  shape.lineTo(du / 2, dv / 2)
  shape.lineTo(-du / 2, dv / 2)
  shape.closePath()
  for (const c of cutouts.filter((c) => c.face === face)) {
    const hole = new THREE.Path()
    const x0 = Math.max(-du / 2 + 1, c.u - c.w / 2)
    const x1 = Math.min(du / 2 - 1, c.u + c.w / 2)
    const y0 = Math.max(-dv / 2 + 1, c.v - c.h / 2)
    const y1 = Math.min(dv / 2 - 1, c.v + c.h / 2)
    if (x1 - x0 < 2 || y1 - y0 < 2) continue
    hole.moveTo(x0, y0)
    hole.lineTo(x0, y1)
    hole.lineTo(x1, y1)
    hole.lineTo(x1, y0)
    hole.closePath()
    shape.holes.push(hole)
  }
  const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false })
  g.translate(0, 0, -depth / 2)
  const out = permute(g, uAxis, vAxis, axis)
  scaleUV(out)
  return out
}

function scaleUV(g: THREE.BufferGeometry) {
  const uv = g.attributes.uv as THREE.BufferAttribute | undefined
  if (!uv) return
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 1000, uv.getY(i) / 1000)
}

/** Prism from a footprint polygon (local x/z, mm, centred) extruded up by `height`, centred on its own height. */
export function extrusionGeo(polygon: [number, number][], height: number): THREE.BufferGeometry {
  // Shape (u, v, extrude w) maps to world (x, z, y), so the polygon's (x, z) is used directly.
  const shape = new THREE.Shape(polygon.map(([x, z]) => new THREE.Vector2(x, z)))
  const g = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false })
  g.translate(0, 0, -height / 2)
  const out = permute(g, 'x', 'z', 'y')
  scaleUV(out)
  return out
}

export const edgesOf = (g: THREE.BufferGeometry) => new THREE.EdgesGeometry(g, 20)
