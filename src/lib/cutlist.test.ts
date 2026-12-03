import { describe, expect, it } from 'vitest'
import { buildCutList, cutListCsv, packShelf, splitOversize } from './cutlist'
import type { Panel } from './cutlist'
import { catalog, makeItem } from '@/test/helpers'
import { itemDisplayName } from './bom'

describe('shelf packing', () => {
  it('fits several pieces on one sheet', () => {
    const sheets = packShelf(
      [
        { w: 1200, h: 600, label: 'a' },
        { w: 1200, h: 600, label: 'b' },
        { w: 600, h: 600, label: 'c' },
      ],
      2440,
      1220,
    )
    expect(sheets).toHaveLength(1)
  })
  it('opens a second sheet when needed', () => {
    const big = Array.from({ length: 3 }, (_, i) => ({ w: 2400, h: 1200, label: `p${i}` }))
    expect(packShelf(big, 2440, 1220)).toHaveLength(3)
  })
  it('never overlaps or leaves the sheet', () => {
    const pieces = Array.from({ length: 40 }, (_, i) => ({
      w: 300 + ((i * 37) % 500),
      h: 200 + ((i * 53) % 400),
      label: String(i),
    }))
    const sheets = packShelf(pieces, 2440, 1220)
    for (const s of sheets) {
      for (const p of s.pieces) {
        expect(p.x + p.w).toBeLessThanOrEqual(2440)
        expect(p.y + p.h).toBeLessThanOrEqual(1220)
      }
      for (let i = 0; i < s.pieces.length; i++)
        for (let j = i + 1; j < s.pieces.length; j++) {
          const a = s.pieces[i]!
          const b = s.pieces[j]!
          const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
          expect(overlap).toBe(false)
        }
    }
    expect(sheets.reduce((n, s) => n + s.pieces.length, 0)).toBe(40)
  })
  it('splits panels larger than a sheet', () => {
    const sheet = catalog.sheets['ply-18']!
    const panel: Panel = {
      itemId: 'x',
      itemLabel: 'Big',
      name: 'Deck',
      length: 3000,
      width: 1500,
      thicknessMm: 18,
      qty: 1,
      sheetId: 'ply-18',
    }
    const { panels, splits } = splitOversize([panel], sheet)
    expect(splits).toBeGreaterThan(0)
    for (const p of panels) {
      expect(p.length).toBeLessThanOrEqual(2440)
      expect(p.width).toBeLessThanOrEqual(1220)
    }
  })
})

describe('cut list from items', () => {
  it('evaluates part cut list formulas', () => {
    const cab = makeItem('base-cabinet', { x: 0, y: 390, z: 250 })
    const plans = buildCutList([cab], catalog, (i) => itemDisplayName(i, catalog))
    const ply18 = plans.find((p) => p.sheet.id === 'ply-18')!
    const sides = ply18.panels.find((p) => p.name === 'Side panels')!
    expect(sides.qty).toBe(2)
    expect(sides.length).toBe(780)
    expect(sides.width).toBe(500)
    expect(ply18.sheets.length).toBeGreaterThanOrEqual(1)
    expect(cutListCsv(plans)).toContain('Side panels')
  })
  it('gives a sensible drawer unit cut list at its smallest and largest sizes', () => {
    const part = catalog.parts['drawer-unit']!
    const sheets = Object.values(catalog.sheets)
    for (const pick of ['min', 'max'] as const) {
      const size = { x: part.dims.x[pick], y: part.dims.y[pick], z: part.dims.z[pick] }
      const unit = makeItem('drawer-unit', { x: 0, y: size.y / 2, z: 1000 }, 0, size)
      const plans = buildCutList([unit], catalog, (i) => itemDisplayName(i, catalog))
      const panels = plans.flatMap((p) => p.panels)
      const byName = (n: string) => panels.find((p) => p.name === n)!
      expect(byName('Drawer front').qty, pick).toBe(3)
      expect(byName('Drawer box sides').qty).toBe(6)
      expect(byName('Drawer box front and back').qty).toBe(6)
      expect(byName('Drawer base').qty).toBe(3)
      // Three fronts plus two 3 mm gaps fill the height above the 82 mm plinth and below a 2 mm reveal
      // (the cut list rounds to whole mm).
      const front = byName('Drawer front')
      expect(Math.abs(Math.min(front.length, front.width) * 3 + 6 - (size.y - 84))).toBeLessThanOrEqual(1.5)
      // The drawer boxes fit inside the carcass and under their fronts.
      const box = byName('Drawer box front and back')
      expect(Math.max(box.length, box.width)).toBeLessThan(size.x - 36)
      expect(Math.min(box.length, box.width)).toBeLessThan(Math.min(front.length, front.width))
      expect(Math.max(byName('Drawer box sides').length, byName('Drawer box sides').width)).toBeLessThan(
        size.z,
      )
      for (const p of panels) {
        expect(p.length, p.name).toBeGreaterThan(0)
        expect(p.width, p.name).toBeGreaterThan(0)
        expect(
          sheets.some((s) => s.id === p.sheetId),
          p.sheetId,
        ).toBe(true)
      }
      for (const plan of plans) expect(plan.splitCount, plan.sheet.id).toBe(0)
    }
  })
  it('makes panels for custom boxes', () => {
    const box = {
      ...makeItem('base-cabinet', { x: 0, y: 0, z: 0 }),
      kind: 'box' as const,
      partId: undefined,
      materials: { body: { id: 'plywood' } },
      size: { x: 800, y: 400, z: 600 },
    }
    const plans = buildCutList([box], catalog, () => 'Box')
    expect(plans[0]!.panels.length).toBe(3)
  })
  it('skips hidden items', () => {
    const cab = { ...makeItem('base-cabinet', { x: 0, y: 390, z: 250 }), hidden: true }
    expect(buildCutList([cab], catalog, () => 'x')).toHaveLength(0)
  })
})
