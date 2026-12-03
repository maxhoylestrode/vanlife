import type { PlacedItem } from './types'
import { localisePolygon, worldPolygon } from './geometry'
import type { Pt } from './geometry'

/** True when every edge is horizontal or vertical (within 1 mm). */
export function isRectilinear(poly: Pt[]): boolean {
  return poly.every(([x1, z1], i) => {
    const [x2, z2] = poly[(i + 1) % poly.length] as Pt
    return Math.abs(x1 - x2) < 1 || Math.abs(z1 - z2) < 1
  })
}

/** Move one vertex. For rectilinear polygons the neighbours slide with it so edges stay axis-aligned. */
export function moveVertex(poly: Pt[], index: number, to: Pt, keepOrthogonal: boolean): Pt[] {
  const n = poly.length
  const out = poly.map((p) => [...p] as Pt)
  const prev = (index + n - 1) % n
  const next = (index + 1) % n
  const old = poly[index] as Pt
  if (keepOrthogonal && isRectilinear(poly)) {
    for (const nb of [prev, next]) {
      const p = poly[nb] as Pt
      if (Math.abs(p[0] - old[0]) < 1) (out[nb] as Pt)[0] = to[0]
      else if (Math.abs(p[1] - old[1]) < 1) (out[nb] as Pt)[1] = to[1]
    }
  }
  out[index] = [to[0], to[1]]
  return out
}

/** Slide edge `index` (between vertex index and index+1) along its normal by `delta` mm. */
export function moveEdge(poly: Pt[], index: number, delta: number): Pt[] {
  const n = poly.length
  const a = poly[index] as Pt
  const b = poly[(index + 1) % n] as Pt
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
  const nx = -(b[1] - a[1]) / len
  const nz = (b[0] - a[0]) / len
  const out = poly.map((p) => [...p] as Pt)
  out[index] = [a[0] + nx * delta, a[1] + nz * delta]
  out[(index + 1) % n] = [b[0] + nx * delta, b[1] + nz * delta]
  return out
}

/** Apply an edited world-space polygon back to an extrusion item. Any rotation is baked into the points. */
export function withWorldPolygon(
  item: PlacedItem,
  world: Pt[],
): Pick<PlacedItem, 'position' | 'size' | 'polygon' | 'yaw'> {
  const loc = localisePolygon(world)
  return {
    position: { x: loc.cx, y: item.position.y, z: loc.cz },
    size: { x: loc.w, y: item.size.y, z: loc.d },
    polygon: loc.points,
    yaw: 0,
  }
}

export { worldPolygon }
