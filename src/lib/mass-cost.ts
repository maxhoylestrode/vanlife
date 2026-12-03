import { evaluate } from './expr'
import { polygonArea, polygonPerimeter } from './geometry'
import { surfaceAreasM2 } from './shell'
import type { Catalog, PlacedItem, Project, SurfaceFinish, SurfaceId } from './types'

export function itemVars(item: Pick<PlacedItem, 'size'>): Record<string, number> {
  const { x: w, y: h, z: d } = item.size
  return { w, h, d, vol: (w * h * d) / 1e9, area: (w * d) / 1e6 }
}

/** Area (m2) of 18 mm panels that make up a custom box or extrusion shell. */
export function customPanelAreaM2(item: PlacedItem): number {
  const { x: w, y: h, z: d } = item.size
  if (item.kind === 'extrusion' && item.polygon) {
    const top = polygonArea(item.polygon)
    return (2 * top + polygonPerimeter(item.polygon) * h) / 1e6
  }
  return (2 * (w * h + w * d + h * d)) / 1e6
}

const CUSTOM_THICKNESS = 18

export function bodyMaterialId(item: PlacedItem, cat: Catalog): string {
  return (
    item.materials.body?.id ??
    (item.partId ? cat.parts[item.partId]?.materialSlots[0]?.default : undefined) ??
    'plywood'
  )
}

export function itemMassKg(item: PlacedItem, cat: Catalog): number {
  if (item.kind === 'part' && item.partId) {
    const part = cat.parts[item.partId]
    return part ? evaluate(part.mass, itemVars(item)) : 0
  }
  const mat = cat.materials[bodyMaterialId(item, cat)]
  return customPanelAreaM2(item) * CUSTOM_THICKNESS * (mat?.kgPerM2PerMm ?? 0.6)
}

export function itemCost(item: PlacedItem, cat: Catalog): number {
  if (item.kind === 'part' && item.partId) {
    const part = cat.parts[item.partId]
    return part ? evaluate(part.cost, itemVars(item)) : 0
  }
  const mat = cat.materials[bodyMaterialId(item, cat)]
  return customPanelAreaM2(item) * (mat?.pricePerM2 ?? 14)
}

export interface SurfaceLine {
  surface: SurfaceId
  layerId: string
  kind: string
  materialId: string
  areaM2: number
  thicknessMm: number
  massKg: number
  cost: number
}

export function surfaceLines(project: Project, cat: Catalog): SurfaceLine[] {
  const van = cat.vans[project.vanId]
  if (!van) return []
  const areas = surfaceAreasM2(van)
  const out: SurfaceLine[] = []
  for (const [surface, finish] of Object.entries(project.surfaces) as [SurfaceId, SurfaceFinish][]) {
    for (const l of finish.layers) {
      const mat = cat.materials[l.materialId]
      const a = areas[surface]
      out.push({
        surface,
        layerId: l.id,
        kind: l.kind,
        materialId: l.materialId,
        areaM2: a,
        thicknessMm: l.thicknessMm,
        massKg: a * l.thicknessMm * (mat?.kgPerM2PerMm ?? 0),
        cost: a * (mat?.pricePerM2 ?? 0) * Math.max(1, l.kind === 'insulation' ? l.thicknessMm / 25 : 1),
      })
    }
  }
  return out
}

export interface Totals {
  massKg: number
  cost: number
  itemMassKg: number
  surfaceMassKg: number
}

export function projectTotals(project: Project, cat: Catalog): Totals {
  let itemMass = 0
  let cost = 0
  for (const it of project.items) {
    itemMass += itemMassKg(it, cat)
    cost += itemCost(it, cat)
  }
  let surfaceMass = 0
  for (const l of surfaceLines(project, cat)) {
    surfaceMass += l.massKg
    cost += l.cost
  }
  return { massKg: itemMass + surfaceMass, cost, itemMassKg: itemMass, surfaceMassKg: surfaceMass }
}
