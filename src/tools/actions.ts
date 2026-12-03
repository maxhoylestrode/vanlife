import { catalog } from '@/data/catalog'
import { getProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import {
  addItems,
  duplicateItems,
  groupItems,
  itemFromPart,
  mapItems,
  mirrorItems,
  moveItems,
  removeItems,
  rotateItems,
  uid,
  ungroupItems,
  withDescendants,
  withGroupMates,
} from '@/lib/ops'
import type { Face, PlacedItem, Vec3 } from '@/lib/types'
import { localisePolygon } from '@/lib/geometry'
import type { Pt } from '@/lib/geometry'
import type { Placement } from '@/snapping/solve'

const apply = (fn: Parameters<ReturnType<typeof useProjectStore.getState>['apply']>[0]) =>
  useProjectStore.getState().apply(fn)

/** Selected ids expanded to whole groups. */
export function selectedWithGroups(): string[] {
  const { selection } = useUI.getState()
  return withGroupMates(getProject(), selection)
}

export function placeFromGhost(partId: string, placement: Placement): PlacedItem | null {
  const part = catalog.parts[partId]
  if (!part || !placement.valid) return null
  const item = itemFromPart(part, placement.position, placement.yaw, placement.parentId)
  apply((p) => addItems(p, [item]))
  useUI.getState().select([item.id])
  return item
}

export function deleteSelection() {
  const ids = selectedWithGroups().filter((id) => !getProject().items.find((i) => i.id === id)?.locked)
  if (!ids.length) return
  apply((p) => removeItems(p, ids))
  useUI.getState().select([])
}

export function nudge(d: Vec3) {
  const ids = selectedWithGroups()
  if (!ids.length) return
  apply((p) => moveItems(p, ids, d))
}

export function rotateSelection(deg: number) {
  const ids = selectedWithGroups()
  if (ids.length) apply((p) => rotateItems(p, ids, deg))
}

export function mirrorSelection() {
  const ids = selectedWithGroups()
  if (ids.length) apply((p) => mirrorItems(p, ids, false))
}

export function duplicateSelection() {
  const ids = selectedWithGroups()
  if (!ids.length) return
  const step = Math.max(useUI.getState().settings.gridMm, 50) * 4
  const before = getProject()
  const { project, newIds } = duplicateItems(before, ids, { x: step, y: 0, z: 0 })
  apply(() => project)
  useUI.getState().select(newIds)
}

let clipboard: PlacedItem[] = []

export function copySelection() {
  const all = withDescendants(getProject(), selectedWithGroups())
  clipboard = getProject().items.filter((i) => all.has(i.id))
  if (clipboard.length)
    useUI.getState().showToast(`Copied ${clipboard.length} item${clipboard.length > 1 ? 's' : ''}`)
}

export function pasteClipboard() {
  if (!clipboard.length) return
  const idMap = new Map(clipboard.map((i) => [i.id, uid()]))
  const offset = Math.max(useUI.getState().settings.gridMm, 50) * 4
  const copies = clipboard.map((i) => ({
    ...i,
    id: idMap.get(i.id) as string,
    parentId: i.parentId && idMap.has(i.parentId) ? idMap.get(i.parentId) : undefined,
    position: { x: i.position.x + offset, y: i.position.y, z: i.position.z + offset },
    locked: false,
  }))
  apply((p) => addItems(p, copies))
  useUI.getState().select(copies.map((c) => c.id))
}

export function groupSelection() {
  const ids = useUI.getState().selection
  if (ids.length > 1) {
    apply((p) => groupItems(p, ids))
    useUI.getState().showToast('Grouped')
  }
}

export function ungroupSelection() {
  const ids = useUI.getState().selection
  if (ids.length) apply((p) => ungroupItems(p, ids))
}

export function toggleLock() {
  const ids = selectedWithGroups()
  const items = getProject().items.filter((i) => ids.includes(i.id))
  const lock = !items.every((i) => i.locked)
  if (ids.length) apply((p) => mapItems(p, ids, (i) => ({ ...i, locked: lock })))
}

export function toggleHidden(ids = selectedWithGroups()) {
  if (!ids.length) return
  const items = getProject().items.filter((i) => ids.includes(i.id))
  const hide = !items.every((i) => i.hidden)
  apply((p) => mapItems(p, ids, (i) => ({ ...i, hidden: hide })))
  if (hide) useUI.getState().select([])
}

export function showAll() {
  apply((p) => ({ ...p, items: p.items.map((i) => (i.hidden ? { ...i, hidden: false } : i)) }))
}

export function selectAll() {
  useUI.getState().select(
    getProject()
      .items.filter((i) => !i.hidden)
      .map((i) => i.id),
  )
}

export function renameItem(id: string, label: string) {
  apply((p) => mapItems(p, [id], (i) => ({ ...i, label: label || undefined })))
}

export function dismissWarning(itemIds: string[], kind: import('@/lib/types').WarningKind, dismiss: boolean) {
  const targets = itemIds.length ? [itemIds[0] as string] : []
  if (!targets.length) return
  apply((p) =>
    mapItems(p, targets, (i) => {
      const cur = new Set(i.dismissedWarnings ?? [])
      if (dismiss) cur.add(kind)
      else cur.delete(kind)
      return { ...i, dismissedWarnings: cur.size ? [...cur] : undefined }
    }),
  )
}

/** Build a custom box from a push/pull gesture. `face` is the direction it grows. */
export function createBox(
  face: Face,
  plane: number,
  a: Vec3,
  b: Vec3,
  height: number,
  parentId?: string,
): PlacedItem {
  const axis = face[0] as 'x' | 'y' | 'z'
  const sign = face[1] === '+' ? 1 : -1
  const size = { x: Math.abs(b.x - a.x), y: Math.abs(b.y - a.y), z: Math.abs(b.z - a.z) }
  const centre = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: (a.z + b.z) / 2 }
  size[axis] = height
  centre[axis] = plane + (sign * height) / 2
  const item: PlacedItem = {
    id: uid(),
    kind: 'box',
    position: centre,
    size,
    yaw: 0,
    materials: { body: { id: 'plywood' } },
    parentId,
    label: undefined,
  }
  apply((p) => addItems(p, [item]))
  useUI.getState().select([item.id])
  return item
}

/** Build an extrusion from a footprint polygon drawn in the top view. */
export function createExtrusion(world: Pt[], height: number, materialId = 'plywood'): PlacedItem {
  const loc = localisePolygon(world)
  const item: PlacedItem = {
    id: uid(),
    kind: 'extrusion',
    position: { x: loc.cx, y: height / 2, z: loc.cz },
    size: { x: loc.w, y: height, z: loc.d },
    yaw: 0,
    polygon: loc.points,
    materials: { body: { id: materialId } },
  }
  apply((p) => addItems(p, [item]))
  useUI.getState().select([item.id])
  return item
}
