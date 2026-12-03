import type { AABB, Axis, PlacedItem, VanModel } from '@/lib/types'
import { halfWidthMin, ceilingYMin } from '@/lib/shell'
import { itemAABB } from '@/lib/geometry'

export interface WallGaps {
  left: number
  right: number
  rear: number
  front: number
  floor: number
  roof: number
}

/** Distance from a box to each shell surface, mm. Negative means the box pokes through. */
export function gapsToShell(van: VanModel, b: AABB): WallGaps {
  const half = halfWidthMin(van, Math.max(0, b.min.y), b.max.y)
  return {
    // +x is the vehicle's left, -x its right (see types.ts)
    left: half - b.max.x,
    right: b.min.x + half,
    rear: b.min.z,
    front: van.dimensions.lengthMm - b.max.z,
    floor: b.min.y,
    roof: ceilingYMin(van, b.min.x, b.max.x) - b.max.y,
  }
}

export interface NeighbourGap {
  axis: Axis
  dir: 1 | -1
  gap: number
  otherId: string
}

/** Nearest other item along each horizontal direction whose footprint overlaps in the other axes. */
export function neighbourGaps(item: PlacedItem, others: PlacedItem[]): NeighbourGap[] {
  const b = itemAABB(item)
  const best = new Map<string, NeighbourGap>()
  for (const o of others) {
    if (o.id === item.id || o.hidden) continue
    const ob = itemAABB(o)
    for (const axis of ['x', 'z'] as const) {
      const a2: Axis = axis === 'x' ? 'z' : 'x'
      const overlapOther = Math.min(b.max[a2], ob.max[a2]) - Math.max(b.min[a2], ob.min[a2]) > 5
      const overlapY = Math.min(b.max.y, ob.max.y) - Math.max(b.min.y, ob.min.y) > 5
      if (!overlapOther || !overlapY) continue
      const plus = ob.min[axis] - b.max[axis]
      const minus = b.min[axis] - ob.max[axis]
      if (plus >= -1) upd(best, { axis, dir: 1, gap: plus, otherId: o.id })
      if (minus >= -1) upd(best, { axis, dir: -1, gap: minus, otherId: o.id })
    }
  }
  return [...best.values()]
}

function upd(m: Map<string, NeighbourGap>, g: NeighbourGap) {
  const k = `${g.axis}${g.dir}`
  const cur = m.get(k)
  if (!cur || g.gap < cur.gap) m.set(k, g)
}
