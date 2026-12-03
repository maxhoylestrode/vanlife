import { describe, expect, it } from 'vitest'
import {
  aabbOverlap,
  faceZone,
  itemAABB,
  itemExtents,
  localisePolygon,
  mirrorItem,
  pointInPolygon,
  polygonArea,
  rotateXZ,
  worldPolygon,
} from './geometry'
import { makeItem } from '@/test/helpers'

describe('geometry', () => {
  it('swaps extents for quarter turns and expands for 45 degrees', () => {
    const e0 = itemExtents({ size: { x: 600, y: 800, z: 400 }, yaw: 0 })
    expect([e0.x, e0.z]).toEqual([600, 400])
    const e90 = itemExtents({ size: { x: 600, y: 800, z: 400 }, yaw: 90 })
    expect([e90.x, e90.z]).toEqual([400, 600])
    const e45 = itemExtents({ size: { x: 600, y: 800, z: 400 }, yaw: 45 })
    expect(e45.x).toBeCloseTo((600 + 400) / Math.SQRT2)
  })
  it('rotates local points like three.js rotation.y', () => {
    const [x, z] = rotateXZ(0, 1, 90)
    expect(x).toBeCloseTo(1)
    expect(z).toBeCloseTo(0)
  })
  it('treats touching boxes as not overlapping', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 250 })
    const b = { ...a, position: { ...a.position, x: 600 } }
    expect(aabbOverlap(itemAABB(a), itemAABB(b))).toBe(false)
    const c = { ...a, position: { ...a.position, x: 500 } }
    expect(aabbOverlap(itemAABB(a), itemAABB(c))).toBe(true)
  })
  it('builds a clearance zone off a face', () => {
    const z = faceZone({ min: { x: 0, y: 0, z: 0 }, max: { x: 10, y: 10, z: 10 } }, 'z+', 5)
    expect([z.min.z, z.max.z]).toEqual([10, 15])
  })
  it('mirrors position, yaw and polygon', () => {
    const it = {
      ...makeItem('base-cabinet', { x: 400, y: 390, z: 250 }, 90),
      polygon: [
        [-1, -2],
        [3, 4],
      ] as [number, number][],
    }
    const m = mirrorItem(it)
    expect(m.position.x).toBe(-400)
    expect(m.yaw).toBe(270)
    expect(m.polygon).toEqual([
      [1, -2],
      [-3, 4],
    ])
  })
  it('handles polygons', () => {
    const sq: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 200],
      [0, 200],
    ]
    expect(polygonArea(sq)).toBe(20000)
    expect(pointInPolygon([50, 50], sq)).toBe(true)
    expect(pointInPolygon([150, 50], sq)).toBe(false)
    const loc = localisePolygon(sq)
    expect([loc.cx, loc.cz, loc.w, loc.d]).toEqual([50, 100, 100, 200])
    const item = { ...makeItem('base-cabinet', { x: 50, y: 0, z: 100 }), polygon: loc.points }
    expect(worldPolygon(item)[0]).toEqual([0, 0])
  })
})
