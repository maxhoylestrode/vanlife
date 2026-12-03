import { describe, expect, it } from 'vitest'
import { bomCsv, buildBom } from './bom'
import { itemMassKg, projectTotals, surfaceLines } from './mass-cost'
import { setSurfaceLayer } from './ops'
import { catalog, makeItem, projectWith } from '@/test/helpers'

describe('mass, cost and BOM', () => {
  it('computes part mass from formulas', () => {
    const tank = makeItem('water-tank-fresh', { x: 0, y: 150, z: 300 })
    // 4 kg shell + 0.6 x 0.3 x 0.4 = 72 L at 0.9 kg/L
    expect(itemMassKg(tank, catalog)).toBeCloseTo(4 + 72 * 0.9, 1)
  })
  it('merges identical items into quantities', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 250 })
    const b = makeItem('base-cabinet', { x: 700, y: 390, z: 250 })
    const lines = buildBom(projectWith([a, b]), catalog)
    expect(lines).toHaveLength(1)
    expect(lines[0]!.qty).toBe(2)
    expect(lines[0]!.cost).toBeCloseTo(lines[0]!.unitCost * 2)
  })
  it('totals match the sum of the lines', () => {
    const p = projectWith([
      makeItem('base-cabinet', { x: 0, y: 390, z: 250 }),
      makeItem('leisure-battery', { x: 0, y: 100, z: 900 }),
    ])
    const lines = buildBom(p, catalog)
    const t = projectTotals(p, catalog)
    expect(t.cost).toBeCloseTo(lines.reduce((a, l) => a + l.cost, 0))
    expect(t.massKg).toBeCloseTo(lines.reduce((a, l) => a + l.massKg, 0))
  })
  it('adds surface finishes by area', () => {
    const p = setSurfaceLayer(projectWith([]), 'floor', {
      id: 'a',
      kind: 'flooring',
      materialId: 'vinyl',
      thicknessMm: 6,
    })
    const l = surfaceLines(p, catalog)
    expect(l).toHaveLength(1)
    expect(l[0]!.areaM2).toBeGreaterThan(7)
    expect(l[0]!.cost).toBeGreaterThan(100)
  })
  it('exports quoted CSV', () => {
    const p = projectWith([
      { ...makeItem('base-cabinet', { x: 0, y: 390, z: 250 }), label: 'Galley, left "unit"' },
    ])
    const csv = bomCsv(buildBom(p, catalog))
    expect(csv).toContain('"Galley, left ""unit"""')
    expect(csv.split('\n')[0]).toContain('Category')
    expect(csv).toContain('TOTAL')
  })
})
