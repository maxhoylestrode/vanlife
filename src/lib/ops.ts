// Pure project mutations. Every editing action in the app is one of these, which keeps
// undo/redo trivial (each returns a new Project sharing unchanged items by reference).
import { SCHEMA_VERSION } from './types'
import type { Catalog, PartDef, PlacedItem, Project, SurfaceId, SurfaceLayer, Vec3 } from './types'
import { mirrorItem, normaliseYaw } from './geometry'

export const uid = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID().slice(0, 12)
    : Math.random().toString(36).slice(2, 14)

export function createProject(vanId: string, name = 'My conversion'): Project {
  const now = new Date().toISOString()
  return {
    schemaVersion: SCHEMA_VERSION,
    id: uid(),
    name,
    vanId,
    items: [],
    surfaces: {},
    notes: '',
    createdAt: now,
    updatedAt: now,
  }
}

export function itemFromPart(part: PartDef, position: Vec3, yaw: number, parentId?: string): PlacedItem {
  return {
    id: uid(),
    kind: 'part',
    partId: part.id,
    position,
    size: { x: part.dims.x.default, y: part.dims.y.default, z: part.dims.z.default },
    yaw,
    materials: Object.fromEntries(part.materialSlots.map((s) => [s.slot, { id: s.default }])),
    parentId,
  }
}

export const addItems = (p: Project, items: PlacedItem[]): Project => ({
  ...p,
  items: [...p.items, ...items],
})

export function patchItem(p: Project, id: string, patch: Partial<PlacedItem>): Project {
  let changed = false
  const items = p.items.map((i) => {
    if (i.id !== id) return i
    changed = true
    return { ...i, ...patch }
  })
  return changed ? { ...p, items } : p
}

export function mapItems(p: Project, ids: readonly string[], fn: (i: PlacedItem) => PlacedItem): Project {
  const set = new Set(ids)
  return { ...p, items: p.items.map((i) => (set.has(i.id) ? fn(i) : i)) }
}

/** Ids of an item and everything mounted on it, recursively. */
export function withDescendants(p: Project, ids: readonly string[]): Set<string> {
  const out = new Set(ids)
  let grew = true
  while (grew) {
    grew = false
    for (const i of p.items) {
      if (i.parentId && out.has(i.parentId) && !out.has(i.id)) {
        out.add(i.id)
        grew = true
      }
    }
  }
  return out
}

/** Items in the same group as any id given, plus the ids themselves. */
export function withGroupMates(p: Project, ids: readonly string[]): string[] {
  const groups = new Set(p.items.filter((i) => ids.includes(i.id) && i.groupId).map((i) => i.groupId))
  return p.items.filter((i) => ids.includes(i.id) || (i.groupId && groups.has(i.groupId))).map((i) => i.id)
}

/** Move items (and whatever is mounted on them). Locked items stay put. */
export function moveItems(p: Project, ids: readonly string[], d: Vec3): Project {
  const all = withDescendants(p, ids)
  return {
    ...p,
    items: p.items.map((i) =>
      all.has(i.id) && !i.locked
        ? { ...i, position: { x: i.position.x + d.x, y: i.position.y + d.y, z: i.position.z + d.z } }
        : i,
    ),
  }
}

/** Delete items. Anything mounted on a deleted item stays but loses its parent (and will show a warning). */
export function removeItems(p: Project, ids: readonly string[]): Project {
  const gone = new Set(ids)
  return {
    ...p,
    items: p.items
      .filter((i) => !gone.has(i.id))
      .map((i) => (i.parentId && gone.has(i.parentId) ? { ...i, parentId: undefined } : i)),
  }
}

export function duplicateItems(
  p: Project,
  ids: readonly string[],
  offset: Vec3,
): { project: Project; newIds: string[] } {
  const src = withDescendants(p, ids)
  const idMap = new Map<string, string>()
  const groupMap = new Map<string, string>()
  const copies: PlacedItem[] = []
  for (const i of p.items) {
    if (!src.has(i.id)) continue
    idMap.set(i.id, uid())
  }
  for (const i of p.items) {
    if (!src.has(i.id)) continue
    let groupId = i.groupId
    if (groupId) {
      if (!groupMap.has(groupId)) groupMap.set(groupId, uid())
      groupId = groupMap.get(groupId)
    }
    copies.push({
      ...i,
      id: idMap.get(i.id) as string,
      parentId: i.parentId ? (idMap.get(i.parentId) ?? i.parentId) : undefined,
      groupId,
      locked: false,
      position: { x: i.position.x + offset.x, y: i.position.y + offset.y, z: i.position.z + offset.z },
      dismissedWarnings: undefined,
    })
  }
  return { project: addItems(p, copies), newIds: copies.map((c) => c.id) }
}

/** Mirror items left/right about x = 0. Selected set is mirrored about its own centre line when `aroundSelection`. */
export function mirrorItems(p: Project, ids: readonly string[], aroundSelection = false): Project {
  const all = withDescendants(p, ids)
  let plane = 0
  if (aroundSelection) {
    const xs = p.items.filter((i) => all.has(i.id)).map((i) => i.position.x)
    plane = xs.length ? (Math.min(...xs) + Math.max(...xs)) / 2 : 0
  }
  return { ...p, items: p.items.map((i) => (all.has(i.id) && !i.locked ? mirrorItem(i, plane) : i)) }
}

export function rotateItems(p: Project, ids: readonly string[], deg: number): Project {
  return mapItems(p, ids, (i) => (i.locked ? i : { ...i, yaw: normaliseYaw(i.yaw + deg) }))
}

export function groupItems(p: Project, ids: readonly string[]): Project {
  const gid = uid()
  return mapItems(p, ids, (i) => ({ ...i, groupId: gid }))
}

export function ungroupItems(p: Project, ids: readonly string[]): Project {
  return mapItems(p, withGroupMates(p, ids), (i) => ({ ...i, groupId: undefined }))
}

// ------------------------------------------------------------------ surfaces
export function setSurfaceLayer(p: Project, surface: SurfaceId, layer: SurfaceLayer): Project {
  const cur = p.surfaces[surface]?.layers ?? []
  // One layer per kind per surface: replace if the kind exists.
  const layers = cur.some((l) => l.kind === layer.kind)
    ? cur.map((l) => (l.kind === layer.kind ? layer : l))
    : [...cur, layer]
  return { ...p, surfaces: { ...p.surfaces, [surface]: { layers } } }
}

export function removeSurfaceLayer(p: Project, surface: SurfaceId, kind: SurfaceLayer['kind']): Project {
  const layers = (p.surfaces[surface]?.layers ?? []).filter((l) => l.kind !== kind)
  const surfaces = { ...p.surfaces }
  if (layers.length) surfaces[surface] = { layers }
  else delete surfaces[surface]
  return { ...p, surfaces }
}

export function layerMaterialDefault(
  kind: SurfaceLayer['kind'],
  cat: Catalog,
): { materialId: string; thicknessMm: number } {
  const fallback = Object.keys(cat.materials)[0] as string
  switch (kind) {
    case 'insulation':
      return { materialId: cat.materials['foam'] ? 'foam' : fallback, thicknessMm: 25 }
    case 'flooring':
      return { materialId: cat.materials['vinyl'] ? 'vinyl' : fallback, thicknessMm: 6 }
    default:
      return { materialId: cat.materials['birch-ply'] ? 'birch-ply' : fallback, thicknessMm: 6 }
  }
}
