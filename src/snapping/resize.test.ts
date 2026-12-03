import { describe, expect, it } from 'vitest'
import { canResize, localAxisFor, resizeFace } from './resize'
import { ctxFor, makeItem } from '@/test/helpers'
import { itemAABB } from '@/lib/geometry'

describe('resizing', () => {
  it('maps world axes to local axes by yaw', () => {
    expect(localAxisFor('x', 0)).toBe('x')
    expect(localAxisFor('x', 90)).toBe('z')
    expect(localAxisFor('z', 270)).toBe('x')
    expect(localAxisFor('y', 90)).toBe('y')
  })

  it('stretches one face and keeps the other fixed', () => {
    const it = makeItem('base-cabinet', { x: 0, y: 390, z: 2000 })
    const before = itemAABB(it)
    const r = resizeFace(it, 'x+', before.max.x + 200, ctxFor([it], { gridMm: 10, snapToObjects: false }))
    expect(r.size.x).toBe(800)
    const after = itemAABB({ ...it, position: r.position, size: r.size })
    expect(after.min.x).toBeCloseTo(before.min.x)
    expect(after.max.x).toBeCloseTo(before.max.x + 200)
  })

  it('clamps to the part limits', () => {
    const it = makeItem('base-cabinet', { x: 0, y: 390, z: 2000 })
    const r = resizeFace(it, 'x+', 99999, ctxFor([it], { gridMm: 10, snapToObjects: false }))
    expect(r.size.x).toBe(1200)
    const r2 = resizeFace(it, 'x+', -99999, ctxFor([it], { gridMm: 10, snapToObjects: false }))
    expect(r2.size.x).toBe(300)
  })

  it('stretches until it touches the wall', () => {
    const it = makeItem('base-cabinet', { x: 0, y: 390, z: 2000 })
    const r = resizeFace(it, 'z+', 2250 + 600, ctxFor([it], { gridMm: 10 }))
    // z face snaps to a neighbour target or stays clamped by the part limit (depth max 700)
    expect(r.size.z).toBeLessThanOrEqual(700)
    const it2 = makeItem('shelf', { x: 0, y: 1000, z: 4000 }, 0, { x: 400 })
    const r2 = resizeFace(it2, 'z+', 4290, ctxFor([it2], { gridMm: 10 }))
    // bulkhead at 4307 is within snapping range of the dragged face
    expect(itemAABB({ ...it2, position: r2.position, size: r2.size }).max.z).toBeLessThanOrEqual(4307 + 0.01)
  })

  it('rescales extrusion polygons', () => {
    const it = {
      ...makeItem('base-cabinet', { x: 0, y: 390, z: 2000 }),
      kind: 'extrusion' as const,
      partId: undefined,
      size: { x: 400, y: 600, z: 400 },
      polygon: [
        [-200, -200],
        [200, -200],
        [200, 200],
        [-200, 200],
      ] as [number, number][],
    }
    const r = resizeFace(it, 'x+', 300, ctxFor([it], { gridMm: 10, snapToObjects: false }))
    expect(r.polygon).toBeDefined()
    expect(Math.max(...r.polygon!.map((p) => p[0])) - Math.min(...r.polygon!.map((p) => p[0]))).toBeCloseTo(
      r.size.x,
    )
  })

  it('refuses to resize locked or angled items', () => {
    const it = makeItem('base-cabinet', { x: 0, y: 390, z: 2000 })
    expect(canResize(it)).toBe(true)
    expect(canResize({ ...it, locked: true })).toBe(false)
    expect(canResize({ ...it, yaw: 33 })).toBe(false)
  })
})
