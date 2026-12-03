import { catalog, DEFAULT_VAN_ID } from '@/data/catalog'
import { DEFAULT_SNAP } from '@/snapping/targets'
import type { SnapContext, SnapSettings } from '@/snapping/targets'
import { createProject, itemFromPart } from '@/lib/ops'
import type { PlacedItem, Project, Vec3 } from '@/lib/types'

export const van = catalog.vans[DEFAULT_VAN_ID]!

export function ctxFor(
  items: PlacedItem[] = [],
  settings: Partial<SnapSettings> = {},
  ignore: string[] = [],
): SnapContext {
  return {
    van,
    items,
    parts: catalog.parts,
    ignoreIds: new Set(ignore),
    settings: { ...DEFAULT_SNAP, ...settings },
  }
}

export function makeItem(partId: string, position: Vec3, yaw = 0, size?: Partial<Vec3>): PlacedItem {
  const part = catalog.parts[partId]!
  const it = itemFromPart(part, position, yaw)
  return { ...it, size: { ...it.size, ...size } }
}

export function projectWith(items: PlacedItem[]): Project {
  return { ...createProject(DEFAULT_VAN_ID), items }
}

export { catalog }
