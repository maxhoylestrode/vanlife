import { describe, expect, it } from 'vitest'
import {
  archBoxes,
  ceilingYAt,
  ceilingYMin,
  checkInsideShell,
  halfWidthAt,
  halfWidthMin,
  surfaceAreasM2,
} from './shell'
import { van } from '@/test/helpers'

describe('van shell maths', () => {
  it('interpolates the wall profile', () => {
    expect(halfWidthAt(van, 0)).toBe(870)
    expect(halfWidthAt(van, 850)).toBeCloseTo(893.5)
    expect(halfWidthAt(van, 5000)).toBe(0)
    expect(halfWidthMin(van, 0, 1900)).toBeLessThan(870.1)
  })
  it('finds roof height over the width', () => {
    expect(ceilingYAt(van, 0)).toBe(1974)
    expect(ceilingYAt(van, 820)).toBeCloseTo(1800)
    expect(ceilingYAt(van, 2000)).toBe(0)
    expect(ceilingYMin(van, -800, 800)).toBeLessThan(ceilingYMin(van, -100, 100))
  })
  it('puts wheel arches against both walls', () => {
    const a = archBoxes(van)
    expect(a).toHaveLength(2)
    const left = a.find((x) => x.side === 'left')!
    expect(left.box.max.x).toBeCloseTo(870) // vehicle left is +x
    expect(left.box.max.x - left.box.min.x).toBeCloseTo(218)
  })
  it('flags boxes that poke out', () => {
    expect(
      checkInsideShell(van, { min: { x: -400, y: 0, z: 100 }, max: { x: 400, y: 800, z: 600 } }).inside,
    ).toBe(true)
    expect(
      checkInsideShell(van, { min: { x: -900, y: 0, z: 100 }, max: { x: 400, y: 800, z: 600 } }).inside,
    ).toBe(false)
    expect(
      checkInsideShell(van, { min: { x: -100, y: 0, z: 100 }, max: { x: 100, y: 2100, z: 600 } }).inside,
    ).toBe(false)
  })
  it('computes surface areas in a sane range', () => {
    const a = surfaceAreasM2(van)
    expect(a.floor).toBeGreaterThan(7)
    expect(a.floor).toBeLessThan(8.2)
    expect(a.roof).toBeGreaterThan(a.floor)
  })
})
