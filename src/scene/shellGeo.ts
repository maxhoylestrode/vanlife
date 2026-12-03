import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { SurfaceId, VanModel } from '@/lib/types'
import { archBoxes, sideDoorZone, splitProfile } from '@/lib/shell'

// Procedural van interior, generated from the van JSON. Faces point OUTWARD and are drawn with
// BackSide, so from outside the near walls vanish (a free cutaway) and from inside every wall shows.
// Node names match docs/van-shell-spec.md so a modelled glTF can replace this with no code change.

export const SHELL_NODES = [
  'floor',
  'wall_left',
  'wall_right',
  'roof',
  'bulkhead',
  'rear_doors',
] as const satisfies readonly SurfaceId[]

interface Builder {
  pos: number[]
  uv: number[]
  idx: number[]
}

const newBuilder = (): Builder => ({ pos: [], uv: [], idx: [] })

function quad(b: Builder, p: [number, number, number][], uvs: [number, number][], outward: THREE.Vector3) {
  const base = b.pos.length / 3
  for (const q of p) b.pos.push(...q)
  for (const u of uvs) b.uv.push(...u)
  const v = p.map((q) => new THREE.Vector3(...q))
  const n = new THREE.Vector3()
    .subVectors(v[1] as THREE.Vector3, v[0] as THREE.Vector3)
    .cross(new THREE.Vector3().subVectors(v[2] as THREE.Vector3, v[0] as THREE.Vector3))
  if (n.dot(outward) >= 0) b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
  else b.idx.push(base, base + 2, base + 1, base, base + 3, base + 2)
}

function finish(b: Builder): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(b.pos, 3))
  g.setAttribute('uv', new THREE.Float32BufferAttribute(b.uv, 2))
  g.setIndex(b.idx)
  g.computeVertexNormals()
  return g
}

/** Side wall strip(s) along z for one side (+1 = +x/left, -1 = -x/right). */
function sideStrips(b: Builder, pts: [number, number][], side: 1 | -1, L: number) {
  let run = 0
  for (let i = 1; i < pts.length; i++) {
    const [x0, y0] = pts[i - 1] as [number, number]
    const [x1, y1] = pts[i] as [number, number]
    const len = Math.hypot(x1 - x0, y1 - y0)
    const out = new THREE.Vector3(side * (y1 - y0), -(x1 - x0), 0).normalize()
    quad(
      b,
      [
        [side * x0, y0, 0],
        [side * x0, y0, L],
        [side * x1, y1, L],
        [side * x1, y1, 0],
      ],
      [
        [0, run / 1000],
        [L / 1000, run / 1000],
        [L / 1000, (run + len) / 1000],
        [0, (run + len) / 1000],
      ],
      out,
    )
    run += len
  }
}

function crossSection(van: VanModel, z: number, outwardZ: 1 | -1): THREE.BufferGeometry {
  const ring: [number, number][] = [
    ...van.profile.map(([x, y]) => [x, y] as [number, number]),
    ...[...van.profile]
      .reverse()
      .slice(1)
      .map(([x, y]) => [-x, y] as [number, number]),
  ]
  const shape = new THREE.Shape(ring.map(([x, y]) => new THREE.Vector2(x, y)))
  const g = new THREE.ShapeGeometry(shape)
  // ShapeGeometry faces +z when counter-clockwise; make the faces point outwardZ.
  const pos = g.attributes.position as THREE.BufferAttribute
  const uv = g.attributes.uv as THREE.BufferAttribute
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, pos.getX(i) / 1000, pos.getY(i) / 1000)
    pos.setZ(i, z)
  }
  const n = new THREE.Vector3()
  const a = new THREE.Vector3(pos.getX(0), pos.getY(0), 0)
  const bb = new THREE.Vector3(pos.getX(1), pos.getY(1), 0)
  const c = new THREE.Vector3(pos.getX(2), pos.getY(2), 0)
  n.subVectors(bb, a).cross(new THREE.Vector3().subVectors(c, a))
  const wantFlip = n.z * outwardZ < 0
  if (wantFlip && g.index) {
    const index = g.index
    for (let i = 0; i < index.count; i += 3) {
      const t = index.getX(i)
      index.setX(i, index.getX(i + 2))
      index.setX(i + 2, t)
    }
  }
  g.computeVertexNormals()
  return g
}

export interface ShellGeometries {
  surfaces: Record<(typeof SHELL_NODES)[number], THREE.BufferGeometry>
  arches: { side: 'left' | 'right'; geometry: THREE.BufferGeometry; centre: THREE.Vector3 }[]
  ribs: THREE.BufferGeometry | null
  doorAperture: { geometry: THREE.BufferGeometry; position: THREE.Vector3; rotationY: number }
}

export function buildShellGeometries(van: VanModel): ShellGeometries {
  const L = van.dimensions.lengthMm
  const { wall, roof } = splitProfile(van)

  const floor = newBuilder()
  const xf = (van.profile[0] as [number, number])[0]
  quad(
    floor,
    [
      [-xf, 0, 0],
      [xf, 0, 0],
      [xf, 0, L],
      [-xf, 0, L],
    ],
    [
      [-xf / 1000, 0],
      [xf / 1000, 0],
      [xf / 1000, L / 1000],
      [-xf / 1000, L / 1000],
    ],
    new THREE.Vector3(0, -1, 0),
  )

  const left = newBuilder()
  sideStrips(left, wall, 1, L)
  const right = newBuilder()
  sideStrips(right, wall, -1, L)
  const roofB = newBuilder()
  sideStrips(roofB, roof, 1, L)
  sideStrips(roofB, roof, -1, L)

  const arches = archBoxes(van).map((a) => {
    const size = new THREE.Vector3(
      a.box.max.x - a.box.min.x,
      a.box.max.y - a.box.min.y,
      a.box.max.z - a.box.min.z,
    )
    const centre = new THREE.Vector3(
      (a.box.min.x + a.box.max.x) / 2,
      (a.box.min.y + a.box.max.y) / 2,
      (a.box.min.z + a.box.max.z) / 2,
    )
    return { side: a.side, geometry: new THREE.BoxGeometry(size.x, size.y, size.z), centre }
  })

  // Ribs: thin hoops following the wall and roof profile at each rib position.
  const ribParts: THREE.BufferGeometry[] = []
  for (const r of van.ribs) {
    const segs = [...wall, ...roof.slice(1)]
    for (const side of [1, -1] as const) {
      for (let i = 1; i < segs.length; i++) {
        const [x0, y0] = segs[i - 1] as [number, number]
        const [x1, y1] = segs[i] as [number, number]
        const len = Math.hypot(x1 - x0, y1 - y0)
        const g = new THREE.BoxGeometry(r.depthMm, len, r.widthMm)
        // World-space direction of this segment on this side, and the wall's outward normal.
        const dx = (side * (x1 - x0)) / len
        const dy = (y1 - y0) / len
        g.rotateZ(Math.atan2(dy, dx) - Math.PI / 2)
        const outX = side * dy
        const outY = -side * dx
        g.translate(
          (side * (x0 + x1)) / 2 - (outX * r.depthMm) / 2,
          (y0 + y1) / 2 - (outY * r.depthMm) / 2,
          r.z,
        )
        ribParts.push(g)
      }
    }
  }
  const ribs = ribParts.length ? mergeGeometries(ribParts.map((g) => g.toNonIndexed())) : null

  const zone = sideDoorZone(van)
  const sign = van.doors.side.side === 'left' ? 1 : -1
  const dw = van.doors.side.widthMm
  const dh = van.doors.side.heightMm
  const wallX = sign > 0 ? zone.max.x : zone.min.x
  const doorGeo = new THREE.PlaneGeometry(dw, dh)

  return {
    surfaces: {
      floor: finish(floor),
      wall_left: finish(left),
      wall_right: finish(right),
      roof: finish(roofB),
      bulkhead: crossSection(van, L, 1),
      rear_doors: crossSection(van, 0, -1),
    },
    arches,
    ribs,
    doorAperture: {
      geometry: doorGeo,
      position: new THREE.Vector3(wallX - sign * 2, dh / 2, van.doors.side.zStart + dw / 2),
      rotationY: sign > 0 ? -Math.PI / 2 : Math.PI / 2,
    },
  }
}
