import type { PlacedItem, VanModel } from './types'
import { archBoxes, halfWidthMin } from './shell'
import { itemAABB } from './geometry'

export const EYE_HEIGHT_MM = 1650
export const BODY_RADIUS_MM = 230
/** Items that start above knee height or end below it do not stop you walking past. */
const KNEE_MM = 150

/** True when a standing person (a circle of `radius`, approximated by a square) at (x, z) would be inside the shell or an object. */
export function walkBlocked(
  van: VanModel,
  items: readonly PlacedItem[],
  x: number,
  z: number,
  radius = BODY_RADIUS_MM,
  eye = EYE_HEIGHT_MM,
): boolean {
  const half = halfWidthMin(van, 100, eye) - radius
  if (Math.abs(x) > half || z < radius || z > van.dimensions.lengthMm - radius) return true
  const solids = [
    ...items
      .filter((i) => !i.hidden)
      .map(itemAABB)
      .filter((b) => b.min.y < eye - KNEE_MM && b.max.y > KNEE_MM),
    ...archBoxes(van).map((a) => a.box),
  ]
  return solids.some(
    (b) => x > b.min.x - radius && x < b.max.x + radius && z > b.min.z - radius && z < b.max.z + radius,
  )
}

/** Move by (dx, dz) and slide along obstacles: try each axis on its own when the diagonal is blocked. */
export function walkStep(
  van: VanModel,
  items: readonly PlacedItem[],
  from: { x: number; z: number },
  dx: number,
  dz: number,
): { x: number; z: number } {
  let { x, z } = from
  if (!walkBlocked(van, items, x + dx, z + dz)) return { x: x + dx, z: z + dz }
  if (!walkBlocked(van, items, x + dx, z)) x += dx
  if (!walkBlocked(van, items, x, z + dz)) z += dz
  return { x, z }
}
