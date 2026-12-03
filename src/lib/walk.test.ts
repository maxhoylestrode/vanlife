import { describe, expect, it } from 'vitest'
import { van, makeItem } from '@/test/helpers'
import { walkBlocked, walkStep } from './walk'

describe('walk collision', () => {
  const v = van
  it('allows standing in the open middle of the van', () => {
    expect(walkBlocked(v, [], 0, 1500)).toBe(false)
  })
  it('blocks leaving through the walls and ends', () => {
    expect(walkBlocked(v, [], 2000, 1500)).toBe(true)
    expect(walkBlocked(v, [], 0, -50)).toBe(true)
    expect(walkBlocked(v, [], 0, v.dimensions.lengthMm + 50)).toBe(true)
  })
  it('is blocked by a tall item and by the wheel arch', () => {
    const wall = makeItem('base-cabinet', { x: 0, y: 500, z: 2000 }, 0, { x: 1500, y: 1000, z: 400 })
    expect(walkBlocked(v, [wall], 0, 2000)).toBe(true)
    expect(walkBlocked(v, [wall], 0, 1400)).toBe(false)
    const arch = v.wheelArches[0]!
    const sign = arch.side === 'left' ? 1 : -1
    expect(walkBlocked(v, [], sign * 800, arch.zStart + arch.length / 2)).toBe(true)
  })
  it('does not stop you at items you could step over or that hang overhead', () => {
    const mat = makeItem('base-cabinet', { x: 0, y: 40, z: 2000 }, 0, { x: 800, y: 80, z: 800 })
    expect(walkBlocked(v, [mat], 0, 2000)).toBe(false)
    const overhead = makeItem('base-cabinet', { x: 0, y: 1900, z: 2000 }, 0, { x: 800, y: 200, z: 800 })
    expect(walkBlocked(v, [overhead], 0, 2000)).toBe(false) // underside at 1800 clears a 1650 eye
    const lowWallCab = makeItem('base-cabinet', { x: 0, y: 1650, z: 2000 }, 0, { x: 800, y: 400, z: 800 })
    expect(walkBlocked(v, [lowWallCab], 0, 2000)).toBe(true) // underside at 1450 would hit your head
  })
  it('slides along a wall instead of sticking', () => {
    const wall = makeItem('base-cabinet', { x: 0, y: 500, z: 2000 }, 0, { x: 1500, y: 1000, z: 400 })
    const next = walkStep(v, [wall], { x: 0, z: 1400 }, 100, 300)
    expect(next.z).toBeLessThan(1500)
    expect(next.x).toBeGreaterThan(0)
  })
})
