import { describe, expect, it } from 'vitest'
import { solvePlacement } from './solve'
import type { Hit } from './solve'
import { catalog, ctxFor, makeItem, van } from '@/test/helpers'
import { itemAABB } from '@/lib/geometry'
import { halfWidthMin } from '@/lib/shell'

const floorHit = (x: number, z: number): Hit => ({ point: { x, y: 0, z }, surface: { kind: 'floor' } })

function place(
  partId: string,
  hit: Hit,
  opts: { items?: ReturnType<typeof makeItem>[]; grid?: number; manualYaw?: number; snap?: boolean } = {},
) {
  const part = catalog.parts[partId]!
  return solvePlacement({
    mount: part.mount,
    parentTags: part.parentTags,
    orientToWall: part.orientToWall,
    defaultMountY: part.defaultMountY,
    size: { x: part.dims.x.default, y: part.dims.y.default, z: part.dims.z.default },
    manualYaw: opts.manualYaw ?? 0,
    hit,
    ctx: ctxFor(opts.items ?? [], { gridMm: opts.grid ?? 0, snapToObjects: opts.snap ?? true }),
  })
}

describe('placement snapping', () => {
  it('sits floor parts on the floor and snaps to the rear wall', () => {
    const p = place('base-cabinet', floorHit(0, 270))
    const box = { min: p.position.z - p.extents.z / 2, y: p.position.y - p.extents.y / 2 }
    expect(box.y).toBeCloseTo(0)
    expect(box.min).toBeCloseTo(0) // flush with rear doors plane (z = 0)
    expect(p.guides.some((g) => g.axis === 'z')).toBe(true)
  })

  it('snaps to the side wall and turns to face into the van', () => {
    const p = place('base-cabinet', floorHit(-800, 2500))
    expect(p.yaw).toBe(90)
    const b = { min: p.position.x - p.extents.x / 2 }
    // wall or rib face, within a rib depth of the wall plane
    const wall = -halfWidthMin(van, 0, 780)
    expect(b.min).toBeGreaterThanOrEqual(wall - 0.5)
    expect(b.min).toBeLessThanOrEqual(wall + 25)
  })

  it('snaps to the right wall facing the other way', () => {
    const p = place('base-cabinet', floorHit(800, 3000))
    expect(p.yaw).toBe(270)
  })

  it('snaps edge to edge against a neighbour', () => {
    const a = makeItem('base-cabinet', { x: 0, y: 390, z: 2800 })
    // cursor is the centre: a 500 deep cabinet centred at 3310 starts at 3060, 10 mm from a's front face at 3050
    const p = place('base-cabinet', floorHit(0, 3310), { items: [a] })
    expect(p.yaw).toBe(0)
    expect(p.position.z - p.extents.z / 2).toBeCloseTo(itemAABB(a).max.z)
  })

  it('refuses to put a wall cabinet in mid air: it goes on a wall', () => {
    const p = place('wall-cabinet', floorHit(0, 2000))
    expect(p.valid).toBe(true)
    expect(Math.abs(p.position.x)).toBeGreaterThan(600) // pushed to a wall, not floating in the middle
    expect(p.position.y - p.extents.y / 2).toBeCloseTo(1300, -1)
  })

  it('puts roof vents on the roof', () => {
    const p = place('roof-vent', { point: { x: 0, y: 1900, z: 2000 }, surface: { kind: 'roof' } })
    // flat vent sits at the lowest roof point under its footprint (the roof is curved)
    expect(p.position.y + p.extents.y / 2).toBeGreaterThan(1960)
    expect(p.position.y + p.extents.y / 2).toBeLessThanOrEqual(1974)
  })

  it('only mounts a tap on a sink unit', () => {
    const sink = makeItem('sink-unit', { x: 0, y: 430, z: 2800 })
    const cab = makeItem('base-cabinet', { x: 0, y: 390, z: 2800 })
    const onSink = place(
      'tap',
      { point: { x: 0, y: 860, z: 2800 }, surface: { kind: 'item', itemId: sink.id, topFace: true } },
      { items: [sink] },
    )
    expect(onSink.valid).toBe(true)
    expect(onSink.parentId).toBe(sink.id)
    expect(onSink.position.y - onSink.extents.y / 2).toBeCloseTo(itemAABB(sink).max.y)
    const onCab = place(
      'tap',
      { point: { x: 0, y: 780, z: 2800 }, surface: { kind: 'item', itemId: cab.id, topFace: true } },
      { items: [cab] },
    )
    expect(onCab.valid).toBe(false)
    expect(onCab.reason).toMatch(/sink/)
    const onFloor = place('tap', floorHit(0, 2000))
    expect(onFloor.valid).toBe(false)
  })

  it('snaps to the grid when no object is near', () => {
    const q = place(
      'shelf',
      { point: { x: -873, y: 1000, z: 1234 }, surface: { kind: 'wall_left' } },
      { grid: 50 },
    )
    expect(Math.abs((q.position.z - q.extents.z / 2) % 50)).toSatisfy((v: number) => v < 0.01 || v > 49.99)
  })

  it('keeps objects inside the van length', () => {
    const p = place('base-cabinet', floorHit(0, 99999))
    expect(p.position.z + p.extents.z / 2).toBeLessThanOrEqual(van.dimensions.lengthMm + 0.5)
  })

  it('snaps the top of an item onto a wheel arch', () => {
    const p = place('battery-placeholder' in catalog.parts ? 'x' : 'leisure-battery', {
      point: { x: -800, y: 380, z: 1600 },
      surface: { kind: 'arch', side: 'left' },
    })
    expect(p.position.y - p.extents.y / 2).toBeCloseTo(380)
  })

  it('rotation offsets add to the automatic wall orientation', () => {
    const p = place('base-cabinet', floorHit(-800, 2500), { manualYaw: 180 })
    expect(p.yaw).toBe(270)
  })
})
