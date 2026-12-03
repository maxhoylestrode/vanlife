import type { AABB, Catalog, Face, PlacedItem, Project, Vec3, VanModel, WarningKind } from './types'
import { aabbOverlap, faceZone, isRightAngle, itemAABB, normaliseYaw, rotateXZ, v3 } from './geometry'
import { itemDisplayName } from './bom'
import { itemMassKg } from './mass-cost'
import { archBoxes, ceilingYMin, checkInsideShell, sideDoorZone, wallTargets } from './shell'

export interface WarningSettings {
  minWalkwayMm: number
  minBedLengthMm: number
  minBedHeadroomMm: number
}

export const DEFAULT_WARNING_SETTINGS: WarningSettings = {
  minWalkwayMm: 500,
  minBedLengthMm: 1800,
  minBedHeadroomMm: 700,
}

export interface Warning {
  /** Stable id: kind plus the item ids involved. */
  id: string
  kind: WarningKind
  severity: 'warn' | 'info'
  itemIds: string[]
  message: string
  /** Where to draw the scene marker, mm. */
  at: Vec3
  dismissed: boolean
}

const warningId = (kind: WarningKind, ids: string[]) => [kind, ...ids].join(':')

/** Map a part's local face to the world face it points at after rotation (right angles only). */
export function worldFace(local: Face, yaw: number): Face | null {
  if (local[0] === 'y') return local
  if (!isRightAngle(yaw)) return null
  const dir: [number, number] =
    local[0] === 'x' ? [local[1] === '+' ? 1 : -1, 0] : [0, local[1] === '+' ? 1 : -1]
  const [wx, wz] = rotateXZ(dir[0], dir[1], normaliseYaw(yaw))
  if (Math.abs(wx) > 0.5) return wx > 0 ? 'x+' : 'x-'
  return wz > 0 ? 'z+' : 'z-'
}

const isCutout = (it: PlacedItem, cat: Catalog) =>
  it.kind === 'part' && it.partId !== undefined && cat.parts[it.partId]?.kind === 'cutout'
const hasTag = (it: PlacedItem, cat: Catalog, tag: string) =>
  Boolean(it.partId && cat.parts[it.partId]?.tags.includes(tag))

function related(a: PlacedItem, b: PlacedItem, items: PlacedItem[]): boolean {
  const byId = new Map(items.map((i) => [i.id, i]))
  const chain = (x: PlacedItem): Set<string> => {
    const out = new Set<string>()
    let cur: PlacedItem | undefined = x
    while (cur?.parentId && !out.has(cur.parentId)) {
      out.add(cur.parentId)
      cur = byId.get(cur.parentId)
    }
    return out
  }
  return chain(a).has(b.id) || chain(b).has(a.id)
}

const centreOf = (b: AABB): Vec3 =>
  v3((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2)

/** Narrowest continuous gap across the van between items at walking height, along z. */
export function narrowestWalkway(
  van: VanModel,
  boxes: { id: string; box: AABB }[],
): { gap: number; z: number } | null {
  const L = van.dimensions.lengthMm
  const bandLo = 100
  const bandHi = 1100
  const relevant = boxes.filter((b) => b.box.min.y < bandHi && b.box.max.y > bandLo)
  let worst: { gap: number; z: number } | null = null
  for (let z = 25; z < L; z += 50) {
    const here = relevant.filter((b) => z > b.box.min.z && z < b.box.max.z)
    if (here.length === 0) continue
    const half = wallTargets(van, bandLo, bandHi, z, z)
    const lo = (half.neg[0] as { x: number }).x
    const hi = (half.pos[0] as { x: number }).x
    const spans = here
      .map((b) => [Math.max(lo, b.box.min.x), Math.min(hi, b.box.max.x)] as [number, number])
      .sort((a, b) => a[0] - b[0])
    let cursor = lo
    let maxGap = 0
    for (const [s, e] of spans) {
      maxGap = Math.max(maxGap, s - cursor)
      cursor = Math.max(cursor, e)
    }
    maxGap = Math.max(maxGap, hi - cursor)
    // A full blockage is a dead end, not a walkway, so only partial squeezes are reported.
    if (maxGap > 20 && (!worst || maxGap < worst.gap)) worst = { gap: maxGap, z }
  }
  return worst
}

export function computeWarnings(
  project: Project,
  cat: Catalog,
  settings: WarningSettings = DEFAULT_WARNING_SETTINGS,
): Warning[] {
  const van = cat.vans[project.vanId]
  if (!van) return []
  const items = project.items.filter((i) => !i.hidden)
  const out: Warning[] = []
  const nameOf = (it: PlacedItem) => itemDisplayName(it, cat)
  const dismissedFor = (kind: WarningKind, ids: string[]) =>
    ids.some((id) => items.find((i) => i.id === id)?.dismissedWarnings?.includes(kind))
  const push = (
    kind: WarningKind,
    itemIds: string[],
    message: string,
    at: Vec3,
    severity: 'warn' | 'info' = 'warn',
  ) => {
    const id = warningId(kind, itemIds)
    // One entry per kind and item set: a second hit (say both arch and wall) extends the first message.
    const existing = out.find((w) => w.id === id)
    if (existing) {
      if (!existing.message.includes(message))
        existing.message += `; ${message.charAt(0).toLowerCase()}${message.slice(1)}`
      return
    }
    out.push({ id, kind, severity, itemIds, message, at, dismissed: dismissedFor(kind, itemIds) })
  }

  const boxes = items.map((it) => ({ it, box: itemAABB(it), cutout: isCutout(it, cat) }))
  const arches = archBoxes(van)

  // Items vs shell, arches and ribs
  for (const { it, box, cutout } of boxes) {
    if (cutout) continue
    const check = checkInsideShell(van, box)
    if (!check.inside && check.depth > 8) {
      push(
        'shell-overlap',
        [it.id],
        `${nameOf(it)} pokes about ${Math.round(check.depth)} mm into the van shell`,
        centreOf(box),
      )
    }
    for (const a of arches) {
      if (aabbOverlap(box, a.box, 5)) {
        push('shell-overlap', [it.id], `${nameOf(it)} overlaps the ${a.side} wheel arch`, centreOf(box))
        break
      }
    }
    // Info: flat against bare wall where a rib sticks out
    const { neg, pos } = wallTargets(van, Math.max(0, box.min.y), box.max.y, box.min.z, box.max.z)
    const bareLeft = (neg[0] as { x: number }).x
    const bareRight = (pos[0] as { x: number }).x
    const hasRib = neg.length > 1
    if (hasRib && (Math.abs(box.min.x - bareLeft) < 3 || Math.abs(box.max.x - bareRight) < 3)) {
      push(
        'rib-clash',
        [it.id],
        `${nameOf(it)} sits flat on the wall where a rib sticks out. Pack it out or notch it.`,
        centreOf(box),
        'info',
      )
    }
  }

  // Item vs item
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i] as (typeof boxes)[number]
      const b = boxes[j] as (typeof boxes)[number]
      if (a.cutout || b.cutout) continue
      if (related(a.it, b.it, items)) continue
      if (aabbOverlap(a.box, b.box, 3)) {
        push(
          'item-overlap',
          [a.it.id, b.it.id],
          `${nameOf(a.it)} intersects ${nameOf(b.it)}`,
          centreOf(a.box),
        )
      }
    }
  }

  // Mounting rules
  for (const { it, box } of boxes) {
    const part = it.partId ? cat.parts[it.partId] : undefined
    if (!part) continue
    const at = centreOf(box)
    if (part.mount === 'floor' && !it.parentId && box.min.y > 5) {
      push(
        'mount-missing',
        [it.id],
        `${nameOf(it)} is meant to sit on the floor but is ${Math.round(box.min.y)} mm off it`,
        at,
      )
    } else if (part.mount === 'wall') {
      const { neg, pos } = wallTargets(van, Math.max(0, box.min.y), box.max.y, box.min.z, box.max.z)
      const L = van.dimensions.lengthMm
      const touching =
        neg.some((t) => Math.abs(box.min.x - t.x) < 15) ||
        pos.some((t) => Math.abs(box.max.x - t.x) < 15) ||
        Math.abs(box.min.z) < 15 ||
        Math.abs(box.max.z - L) < 15
      if (!touching)
        push('mount-missing', [it.id], `${nameOf(it)} needs a wall to mount on but is not touching one`, at)
    } else if (part.mount === 'ceiling') {
      const roof = ceilingYMin(van, box.min.x, box.max.x)
      if (Math.abs(box.max.y - roof) > 15)
        push('mount-missing', [it.id], `${nameOf(it)} needs the roof to mount on but is not touching it`, at)
    } else if (part.mount === 'item') {
      const parent = it.parentId ? items.find((p) => p.id === it.parentId) : undefined
      const ptags = parent?.partId ? (cat.parts[parent.partId]?.tags ?? []) : []
      if (!parent || !(part.parentTags ?? []).some((t) => ptags.includes(t))) {
        push(
          'mount-missing',
          [it.id],
          `${nameOf(it)} needs a ${(part.parentTags ?? []).join(' or ')} to sit on`,
          at,
        )
      }
    }
  }

  // Beds
  for (const { it, box } of boxes) {
    if (!hasTag(it, cat, 'bed')) continue
    const length = Math.max(box.max.x - box.min.x, box.max.z - box.min.z)
    if (length < settings.minBedLengthMm) {
      push(
        'bed-length',
        [it.id],
        `${nameOf(it)} is ${Math.round(length)} mm long, shorter than ${settings.minBedLengthMm} mm`,
        centreOf(box),
      )
    }
    let headroom = ceilingYMin(van, box.min.x, box.max.x) - box.max.y
    for (const o of boxes) {
      if (o.it.id === it.id || o.cutout) continue
      if (
        o.box.min.y >= box.max.y - 5 &&
        o.box.min.x < box.max.x &&
        o.box.max.x > box.min.x &&
        o.box.min.z < box.max.z &&
        o.box.max.z > box.min.z
      )
        headroom = Math.min(headroom, o.box.min.y - box.max.y)
    }
    if (headroom < settings.minBedHeadroomMm) {
      push(
        'bed-headroom',
        [it.id],
        `Only ${Math.round(headroom)} mm of headroom over ${nameOf(it)} (minimum ${settings.minBedHeadroomMm} mm)`,
        centreOf(box),
      )
    }
  }

  // Walkway
  const solid = boxes.filter((b) => !b.cutout).map((b) => ({ id: b.it.id, box: b.box }))
  const walk = narrowestWalkway(van, solid)
  if (walk && walk.gap < settings.minWalkwayMm) {
    const blockers = solid
      .filter((b) => walk.z > b.box.min.z && walk.z < b.box.max.z && b.box.min.y < 1100 && b.box.max.y > 100)
      .map((b) => b.id)
    push(
      'walkway',
      blockers,
      `Walkway narrows to ${Math.round(walk.gap)} mm (minimum ${settings.minWalkwayMm} mm)`,
      v3(0, 300, walk.z),
    )
  }

  // Side door
  if (van.doors.side.widthMm > 0) {
    const zone = sideDoorZone(van)
    for (const { it, box, cutout } of boxes) {
      if (cutout) continue
      if (aabbOverlap(box, zone, 5))
        push('door-blocked', [it.id], `${nameOf(it)} blocks the side door opening`, centreOf(box))
    }
  }

  // Part clearances
  for (const { it, box } of boxes) {
    const part = it.partId ? cat.parts[it.partId] : undefined
    if (!part) continue
    for (const c of part.clearances) {
      const wf = worldFace(c.face, it.yaw)
      if (!wf) continue
      const zone: AABB = faceZone(box, wf, c.depth)
      for (const o of boxes) {
        if (o.it.id === it.id || o.cutout || related(o.it, it, items)) continue
        if (aabbOverlap(zone, o.box, 5)) {
          push(
            'clearance',
            [it.id, o.it.id],
            `${nameOf(o.it)} blocks the ${c.name.toLowerCase()} of ${nameOf(it)}`,
            centreOf(zone),
            c.kind === 'access' ? 'info' : 'warn',
          )
          break
        }
      }
    }
  }

  // Weight
  let mass = 0
  for (const it of project.items) mass += itemMassKg(it, cat)
  if (mass > van.payloadKg) {
    push(
      'overweight',
      [],
      `Build weighs ${Math.round(mass)} kg, over the ${van.payloadKg} kg payload`,
      v3(0, van.dimensions.heightMm - 100, van.dimensions.lengthMm / 2),
    )
  }

  return out
}

export const WARNING_TITLES: Record<WarningKind, string> = {
  'item-overlap': 'Items intersect',
  'shell-overlap': 'Pokes into the van',
  'rib-clash': 'Rib in the way',
  walkway: 'Narrow walkway',
  'bed-length': 'Short bed',
  'bed-headroom': 'Low headroom',
  'door-blocked': 'Door blocked',
  clearance: 'Clearance blocked',
  overweight: 'Over payload',
  'mount-missing': 'Not mounted',
}
