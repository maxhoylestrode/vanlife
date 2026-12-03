import { describe, expect, it } from 'vitest'
import { computeWarnings, narrowestWalkway, worldFace } from './warnings'
import { catalog, makeItem, projectWith, van } from '@/test/helpers'
import { itemAABB } from './geometry'

const kinds = (items: Parameters<typeof projectWith>[0]) =>
  computeWarnings(projectWith(items), catalog).map((w) => w.kind)

describe('warnings', () => {
  it('is quiet for a tidy single cabinet on the floor', () => {
    const cab = makeItem('base-cabinet', { x: -620, y: 390, z: 3800 }, 90)
    expect(kinds([cab]).filter((k) => k !== 'rib-clash')).toEqual([])
  })
  it('flags intersecting items', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 3000 })
    const b = makeItem('base-cabinet', { x: 100, y: 390, z: 3000 })
    expect(kinds([a, b])).toContain('item-overlap')
  })
  it('flags items poking through the shell and the wheel arch', () => {
    expect(kinds([makeItem('base-cabinet', { x: -800, y: 390, z: 3000 })])).toContain('shell-overlap')
    expect(kinds([makeItem('base-cabinet', { x: -700, y: 390, z: 1600 })])).toContain('shell-overlap')
  })
  it('flags floating floor parts', () => {
    expect(kinds([makeItem('base-cabinet', { x: 0, y: 900, z: 3000 })])).toContain('mount-missing')
  })
  it('flags a tap with no sink', () => {
    expect(kinds([makeItem('tap', { x: 0, y: 900, z: 3000 })])).toContain('mount-missing')
  })
  it('accepts a tap on a sink unit or a worktop', () => {
    const sink = makeItem('sink-unit', { x: 0, y: 430, z: 3000 })
    const tapOnSink = { ...makeItem('tap', { x: 0, y: 950, z: 2824 }), parentId: sink.id }
    const mountWarnings = (items: Parameters<typeof projectWith>[0], id: string) =>
      computeWarnings(projectWith(items), catalog).filter(
        (w) => w.kind === 'mount-missing' && w.itemIds.includes(id),
      )
    expect(mountWarnings([sink, tapOnSink], tapOnSink.id)).toEqual([])
    const top = makeItem('worktop', { x: 0, y: 880, z: 2000 })
    const tapOnTop = { ...makeItem('tap', { x: 0, y: 989, z: 2000 }), parentId: top.id }
    expect(mountWarnings([top, tapOnTop], tapOnTop.id)).toEqual([])
    expect(mountWarnings([top, { ...tapOnTop, parentId: undefined }], tapOnTop.id)).toHaveLength(1)
  })
  it('flags wall parts not touching a wall', () => {
    expect(kinds([makeItem('wall-cabinet', { x: 0, y: 1500, z: 3000 })])).toContain('mount-missing')
  })
  it('flags short beds and low headroom', () => {
    const shortBed = makeItem('bed-platform', { x: 0, y: 800, z: 800 }, 0, { z: 1500, y: 1500 })
    const k = kinds([shortBed])
    expect(k).toContain('bed-length')
    expect(k).toContain('bed-headroom')
    const fine = makeItem('bed-platform', { x: 0, y: 475, z: 1000 }, 0, { y: 950, z: 1900 })
    expect(kinds([fine])).not.toContain('bed-length')
    expect(kinds([fine])).not.toContain('bed-headroom')
  })
  it('flags a narrow walkway but not a full dead end', () => {
    const left = makeItem('base-cabinet', { x: -620, y: 390, z: 3300 }, 90, { z: 600, x: 500 })
    const right = makeItem('base-cabinet', { x: 620, y: 390, z: 3300 }, 270, { z: 600, x: 500 })
    // 1740 wide minus two 500 deep cabinets leaves ~740: fine
    expect(kinds([left, right])).not.toContain('walkway')
    const fatLeft = makeItem('base-cabinet', { x: -500, y: 390, z: 3300 }, 90, { z: 600, x: 700 })
    const fatRight = makeItem('base-cabinet', { x: 500, y: 390, z: 3300 }, 270, { z: 600, x: 700 })
    const w = computeWarnings(projectWith([fatLeft, fatRight]), catalog).filter((x) => x.kind === 'walkway')
    expect(w.length).toBe(1)
    const g = narrowestWalkway(
      van,
      [fatLeft, fatRight].map((i) => ({ id: i.id, box: itemAABB(i) })),
    )
    expect(g!.gap).toBeLessThan(500)
  })
  it('flags items blocking the side door', () => {
    const blocker = makeItem('base-cabinet', { x: 700, y: 390, z: 2700 }, 270) // sliding door is on the left, +x
    expect(kinds([blocker])).toContain('door-blocked')
  })
  it('flags blocked door swing clearances', () => {
    const cab = makeItem('base-cabinet', { x: 0, y: 390, z: 300 }, 0)
    const blocker = makeItem('base-cabinet', { x: 0, y: 390, z: 650 }, 0)
    expect(kinds([cab, blocker])).toContain('clearance')
  })
  it('flags overweight builds', () => {
    const tanks = Array.from({ length: 16 }, (_, i) =>
      makeItem('water-tank-fresh', { x: 0, y: 150, z: 300 + i * 10 }, 0, { x: 900, y: 500, z: 600 }),
    )
    expect(kinds(tanks)).toContain('overweight')
  })
  it('respects dismissals', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 3000 })
    const b = {
      ...makeItem('base-cabinet', { x: 100, y: 390, z: 3000 }),
      dismissedWarnings: ['item-overlap' as const],
    }
    const w = computeWarnings(projectWith([a, b]), catalog).find((x) => x.kind === 'item-overlap')!
    expect(w.dismissed).toBe(true)
  })
  it('ignores hidden items', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 3000 })
    const b = { ...makeItem('base-cabinet', { x: 100, y: 390, z: 3000 }), hidden: true }
    expect(kinds([a, b])).not.toContain('item-overlap')
  })
  it('maps local faces to world faces by yaw', () => {
    expect(worldFace('z+', 0)).toBe('z+')
    expect(worldFace('z+', 90)).toBe('x+')
    expect(worldFace('z+', 270)).toBe('x-')
    expect(worldFace('z+', 180)).toBe('z-')
    expect(worldFace('z+', 33)).toBeNull()
    expect(worldFace('y+', 33)).toBe('y+')
  })
})

describe('warning ids', () => {
  it('never repeats an id, even when one item breaks several rules of the same kind', () => {
    // Wide item stuck through both the arch and the wall at the same time.
    const it = makeItem('bed-platform', { x: 0, y: 475, z: 1700 }, 0, { x: 2400, y: 950, z: 1900 })
    const ids = computeWarnings(projectWith([it]), catalog).map((w) => w.id)
    expect(new Set(ids).size).toBe(ids.length)
  })
})
