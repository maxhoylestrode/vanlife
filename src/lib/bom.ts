import { itemCost, itemMassKg, surfaceLines } from './mass-cost'
import { toCsv } from './cutlist'
import type { Catalog, PlacedItem, Project, SurfaceId } from './types'

export interface BomLine {
  category: string
  name: string
  qty: number
  dims: string
  materials: string
  unitMassKg: number
  unitCost: number
  massKg: number
  cost: number
}

export const itemDisplayName = (item: PlacedItem, cat: Catalog): string =>
  item.label?.trim() ||
  (item.partId ? cat.parts[item.partId]?.name : undefined) ||
  (item.kind === 'extrusion' ? 'Custom unit (footprint)' : 'Custom panel box')

const CATEGORY_LABEL: Record<string, string> = {
  sleeping: 'Sleeping',
  kitchen: 'Kitchen',
  storage: 'Storage',
  seating: 'Seating',
  water: 'Water',
  electrical: 'Electrical',
  openings: 'Openings',
  custom: 'Custom builds',
  surfaces: 'Surface finishes',
}
export const categoryLabel = (c: string) => CATEGORY_LABEL[c] ?? c

export function itemCategory(item: PlacedItem, cat: Catalog): string {
  return (item.partId && cat.parts[item.partId]?.category) || 'custom'
}

function materialSummary(item: PlacedItem, cat: Catalog): string {
  const ids = Object.entries(item.materials)
  return ids.map(([, m]) => cat.materials[m.id]?.name ?? m.id).join(', ')
}

/** BOM lines, grouped by category. Identical items (same part, size and materials) are merged into one line. */
export function buildBom(project: Project, cat: Catalog): BomLine[] {
  const merged = new Map<string, BomLine>()
  for (const it of project.items) {
    const category = itemCategory(it, cat)
    const name = itemDisplayName(it, cat)
    const dims = `${Math.round(it.size.x)} x ${Math.round(it.size.y)} x ${Math.round(it.size.z)}`
    const materials = materialSummary(it, cat)
    const key = [category, name, dims, materials].join('|')
    const m = itemMassKg(it, cat)
    const c = itemCost(it, cat)
    const line = merged.get(key)
    if (line) {
      line.qty += 1
      line.massKg += m
      line.cost += c
    } else {
      merged.set(key, {
        category,
        name,
        qty: 1,
        dims,
        materials,
        unitMassKg: m,
        unitCost: c,
        massKg: m,
        cost: c,
      })
    }
  }
  const SURF: Record<SurfaceId, string> = {
    floor: 'Floor',
    wall_left: 'Left wall',
    wall_right: 'Right wall',
    roof: 'Roof',
    bulkhead: 'Bulkhead',
    rear_doors: 'Rear doors',
  }
  for (const l of surfaceLines(project, cat)) {
    merged.set(`surf|${l.surface}|${l.layerId}`, {
      category: 'surfaces',
      name: `${SURF[l.surface]}: ${l.kind}`,
      qty: 1,
      dims: `${l.areaM2.toFixed(2)} m2 x ${l.thicknessMm} mm`,
      materials: cat.materials[l.materialId]?.name ?? l.materialId,
      unitMassKg: l.massKg,
      unitCost: l.cost,
      massKg: l.massKg,
      cost: l.cost,
    })
  }
  const order = Object.keys(CATEGORY_LABEL)
  return [...merged.values()].sort(
    (a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name),
  )
}

export function bomCsv(lines: BomLine[]): string {
  const rows: string[][] = [
    [
      'Category',
      'Item',
      'Qty',
      'Dimensions mm',
      'Materials',
      'Unit mass kg',
      'Unit cost GBP',
      'Total mass kg',
      'Total cost GBP',
    ],
  ]
  for (const l of lines)
    rows.push([
      categoryLabel(l.category),
      l.name,
      String(l.qty),
      l.dims,
      l.materials,
      l.unitMassKg.toFixed(2),
      l.unitCost.toFixed(2),
      l.massKg.toFixed(2),
      l.cost.toFixed(2),
    ])
  const mass = lines.reduce((a, l) => a + l.massKg, 0)
  const cost = lines.reduce((a, l) => a + l.cost, 0)
  rows.push(['', 'TOTAL', '', '', '', '', '', mass.toFixed(2), cost.toFixed(2)])
  return toCsv(rows)
}

export const formatGBP = (n: number) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }).format(n)
