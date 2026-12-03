import { evaluate } from './expr'
import { itemVars, bodyMaterialId } from './mass-cost'
import { polygonBounds } from './geometry'
import type { Catalog, PlacedItem, SheetDef } from './types'

export interface Panel {
  itemId: string
  itemLabel: string
  name: string
  /** Longest side first. */
  length: number
  width: number
  thicknessMm: number
  qty: number
  sheetId: string
  note?: string
}

export interface PlacedPiece {
  x: number
  y: number
  w: number
  h: number
  label: string
}

export interface PackedSheet {
  pieces: PlacedPiece[]
}

export interface SheetPlan {
  sheet: SheetDef
  panels: Panel[]
  sheets: PackedSheet[]
  /** Fraction of bought sheet area covered by panels, 0..1. */
  utilisation: number
  /** Panels that had to be split because they exceed the sheet size. */
  splitCount: number
}

export const KERF_MM = 3

/** Panels for a placed item, from the part's cutList formulas or a default carcass for custom boxes. */
export function itemPanels(item: PlacedItem, cat: Catalog, label: string): Panel[] {
  const mk = (
    name: string,
    qty: number,
    a: number,
    b: number,
    t: number,
    sheetId: string,
    note?: string,
  ): Panel => ({
    itemId: item.id,
    itemLabel: label,
    name,
    qty,
    length: Math.round(Math.max(a, b)),
    width: Math.round(Math.min(a, b)),
    thicknessMm: t,
    sheetId,
    note,
  })
  if (item.kind === 'part' && item.partId) {
    const part = cat.parts[item.partId]
    if (!part?.cutList) return []
    const vars = itemVars(item)
    return part.cutList
      .map((c) => {
        const qty = Math.round(evaluate(c.qty, vars))
        return qty > 0
          ? mk(c.name, qty, evaluate(c.length, vars), evaluate(c.width, vars), c.thicknessMm, c.sheetId)
          : null
      })
      .filter((p): p is Panel => p !== null)
  }
  const sheetId = sheetForMaterial(bodyMaterialId(item, cat), cat)
  const { x: w, y: h, z: d } = item.size
  const t = 18
  if (item.kind === 'extrusion' && item.polygon) {
    const b = polygonBounds(item.polygon)
    const out: Panel[] = [
      mk('Top and bottom (bounding rectangle)', 2, b.w, b.d, t, sheetId, 'polygon footprint, cut to shape'),
    ]
    item.polygon.forEach(([x1, z1], i) => {
      const [x2, z2] = item.polygon![(i + 1) % item.polygon!.length] as [number, number]
      out.push(mk(`Side ${i + 1}`, 1, Math.hypot(x2 - x1, z2 - z1), h - 2 * t, t, sheetId))
    })
    return out
  }
  return [
    mk('Top and bottom', 2, w, d, t, sheetId),
    mk('Sides', 2, h - 2 * t, d, t, sheetId),
    mk('Front and back', 2, w - 2 * t, h - 2 * t, t, sheetId),
  ]
}

export function sheetForMaterial(materialId: string, cat: Catalog): string {
  const exact = Object.values(cat.sheets).find((s) => s.materialId === materialId && s.thicknessMm === 18)
  if (exact) return exact.id
  const mat = cat.materials[materialId]
  if (mat?.group === 'paint') return 'mdf-18'
  if (materialId === 'birch-ply' || materialId === 'oak' || materialId === 'walnut') return 'birch-18'
  return 'ply-18'
}

/** Split panels bigger than the sheet into strips that each fit. */
export function splitOversize(panels: Panel[], sheet: SheetDef): { panels: Panel[]; splits: number } {
  const out: Panel[] = []
  let splits = 0
  const maxL = Math.max(sheet.widthMm, sheet.heightMm)
  const maxW = Math.min(sheet.widthMm, sheet.heightMm)
  for (const p of panels) {
    if (p.length <= maxL && p.width <= maxW) {
      out.push(p)
      continue
    }
    // Cut the long side into equal strips until it fits, then the short side.
    const nL = Math.ceil(p.length / maxL)
    const nW = Math.ceil(p.width / maxW)
    const l = p.length / nL
    const w = p.width / nW
    splits += p.qty * (nL * nW - 1)
    out.push({
      ...p,
      length: Math.round(l),
      width: Math.round(w),
      qty: p.qty * nL * nW,
      note: `split into ${nL * nW} pieces`,
    })
  }
  return { panels: out, splits }
}

/**
 * Shelf packing. Pieces are laid along the sheet's long edge in rows (shelves). Sorted tallest first.
 * A basic estimate, good for deciding how many sheets to buy, not an optimal nesting.
 */
export function packShelf(
  pieces: { w: number; h: number; label: string }[],
  sheetW: number,
  sheetH: number,
  kerf = KERF_MM,
): PackedSheet[] {
  const items = pieces
    .map((p) => (p.w >= p.h ? { ...p } : { ...p, w: p.h, h: p.w }))
    .sort((a, b) => b.h - a.h || b.w - a.w)
  const sheets: PackedSheet[] = []
  type Shelf = { y: number; h: number; x: number }
  const shelves: Shelf[][] = []
  for (const it of items) {
    let placed = false
    for (let s = 0; s < sheets.length && !placed; s++) {
      const rows = shelves[s] as Shelf[]
      for (const row of rows) {
        if (it.h <= row.h && row.x + it.w <= sheetW) {
          ;(sheets[s] as PackedSheet).pieces.push({ x: row.x, y: row.y, w: it.w, h: it.h, label: it.label })
          row.x += it.w + kerf
          placed = true
          break
        }
      }
      if (!placed) {
        const last = rows[rows.length - 1]
        const nextY = last ? last.y + last.h + kerf : 0
        if (nextY + it.h <= sheetH && it.w <= sheetW) {
          rows.push({ y: nextY, h: it.h, x: it.w + kerf })
          ;(sheets[s] as PackedSheet).pieces.push({ x: 0, y: nextY, w: it.w, h: it.h, label: it.label })
          placed = true
        }
      }
    }
    if (!placed) {
      sheets.push({ pieces: [{ x: 0, y: 0, w: it.w, h: it.h, label: it.label }] })
      shelves.push([{ y: 0, h: it.h, x: it.w + kerf }])
    }
  }
  return sheets
}

export function buildCutList(
  items: PlacedItem[],
  cat: Catalog,
  labelOf: (it: PlacedItem) => string,
): SheetPlan[] {
  const bySheet = new Map<string, Panel[]>()
  for (const it of items) {
    if (it.hidden) continue
    for (const p of itemPanels(it, cat, labelOf(it))) {
      bySheet.set(p.sheetId, [...(bySheet.get(p.sheetId) ?? []), p])
    }
  }
  const plans: SheetPlan[] = []
  for (const [sheetId, rawPanels] of bySheet) {
    const sheet = cat.sheets[sheetId]
    if (!sheet) continue
    const { panels, splits } = splitOversize(rawPanels, sheet)
    const expanded = panels.flatMap((p) =>
      Array.from({ length: p.qty }, () => ({ w: p.length, h: p.width, label: `${p.itemLabel}: ${p.name}` })),
    )
    const packed = packShelf(
      expanded,
      Math.max(sheet.widthMm, sheet.heightMm),
      Math.min(sheet.widthMm, sheet.heightMm),
    )
    const used = expanded.reduce((a, p) => a + p.w * p.h, 0)
    const bought = packed.length * sheet.widthMm * sheet.heightMm
    plans.push({ sheet, panels, sheets: packed, utilisation: bought ? used / bought : 0, splitCount: splits })
  }
  return plans.sort((a, b) => a.sheet.name.localeCompare(b.sheet.name))
}

export function cutListCsv(plans: SheetPlan[]): string {
  const rows: string[][] = [
    ['Sheet material', 'Item', 'Part', 'Length mm', 'Width mm', 'Thickness mm', 'Qty', 'Note'],
  ]
  for (const plan of plans)
    for (const p of plan.panels)
      rows.push([
        plan.sheet.name,
        p.itemLabel,
        p.name,
        String(p.length),
        String(p.width),
        String(p.thicknessMm),
        String(p.qty),
        p.note ?? '',
      ])
  return toCsv(rows)
}

export function toCsv(rows: string[][]): string {
  return (
    rows
      .map((r) => r.map((c) => (/[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(','))
      .join('\n') + '\n'
  )
}
