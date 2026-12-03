import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import {
  axisMap,
  buildEntryGeometry,
  cleanIntervals,
  modelUrlForItem,
  partModelUrl,
  prepareModel,
  repeatCount,
  resolveAssetUrl,
  rigidScale,
} from './partModel'
import type { ModelEntry, PreparedModel } from './partModel'

describe('model url resolution', () => {
  it('prefixes root-relative paths with the deploy base and leaves others alone', () => {
    expect(resolveAssetUrl('/models/parts/a.glb', '/')).toBe('/models/parts/a.glb')
    expect(resolveAssetUrl('/models/parts/a.glb', '/sub/')).toBe('/sub/models/parts/a.glb')
    expect(resolveAssetUrl('/models/parts/a.glb', '/sub')).toBe('/sub/models/parts/a.glb')
    expect(resolveAssetUrl('https://cdn.example/a.glb', '/sub/')).toBe('https://cdn.example/a.glb')
    expect(resolveAssetUrl('models/a.glb', '/sub/')).toBe('models/a.glb')
  })
  it('gives no url for parts without a model', () => {
    expect(partModelUrl(undefined)).toBeUndefined()
    expect(partModelUrl({ render: { template: 'cabinet' } })).toBeUndefined()
    expect(partModelUrl({ render: { template: 'cabinet', model: '/m.glb' } }, '/x/')).toBe('/x/m.glb')
  })
  it('falls back to the procedural template when switched off, for cutouts and for custom boxes', () => {
    const parts = { w: { render: { template: 'worktop', model: '/models/parts/worktop.glb' } } }
    const item = { kind: 'part' as const, partId: 'w' }
    expect(modelUrlForItem(item, parts, true, '/')).toBe('/models/parts/worktop.glb')
    expect(modelUrlForItem(item, parts, false, '/')).toBeUndefined()
    expect(
      modelUrlForItem({ ...item, cutouts: [{ face: 'y+', u: 0, v: 0, w: 100, h: 100 }] }, parts, true, '/'),
    ).toBeUndefined()
    expect(modelUrlForItem({ kind: 'box' }, parts, true, '/')).toBeUndefined()
    expect(modelUrlForItem({ kind: 'part', partId: 'missing' }, parts, true, '/')).toBeUndefined()
  })
})

describe('axis remap (3D nine-slice)', () => {
  it('is the identity at the authored size', () => {
    const m = axisMap(600, 600, [[-300, -240]])
    expect(m(-123)).toBe(-123)
  })
  it('keeps edge zones at their size and stretches the middle', () => {
    const m = axisMap(600, 1200, [
      [-300, -240],
      [240, 300],
    ])
    expect(m(-300)).toBeCloseTo(-600)
    expect(m(-240)).toBeCloseTo(-540)
    expect(m(240)).toBeCloseTo(540)
    expect(m(300)).toBeCloseTo(600)
    expect(m(0)).toBeCloseTo(0)
    // a point 10 mm inside the right face stays 10 mm inside it
    expect(m(290)).toBeCloseTo(590)
  })
  it('keeps an inner zone (a sink hole) the same size', () => {
    const m = axisMap(600, 900, [
      [-300, -270],
      [-200, 200],
      [270, 300],
    ])
    expect(m(200) - m(-200)).toBeCloseTo(400)
    expect(m(0)).toBeCloseTo(0)
  })
  it('scales uniformly when the keep zones no longer fit', () => {
    const m = axisMap(600, 300, [
      [-300, -100],
      [100, 300],
    ])
    expect(m(300)).toBeCloseTo(150)
    expect(m(-100)).toBeCloseTo(-50)
  })
  it('keeps the offset of points that stick out of the box (handles)', () => {
    const m = axisMap(500, 700, [[200, 250]])
    expect(m(280)).toBeCloseTo(380)
    expect(m(-260)).toBeCloseTo(-360)
  })
  it('cleans keep intervals: sorts, clips and merges', () => {
    expect(
      cleanIntervals(
        [
          [100, 400],
          [-500, -200],
          [-250, -100],
        ],
        600,
      ),
    ).toEqual([
      [-300, -100],
      [100, 300],
    ])
  })
})

describe('repeat and rigid pieces', () => {
  it('counts door modules with the cut list formula', () => {
    expect(repeatCount('ceil(w/600)', { x: 600, y: 1, z: 1 })).toBe(1)
    expect(repeatCount('ceil(w/600)', { x: 1200, y: 1, z: 1 })).toBe(2)
    expect(repeatCount('ceil(w/600)', { x: 1210, y: 1, z: 1 })).toBe(3)
    expect(repeatCount('w *', { x: 600, y: 1, z: 1 })).toBe(1)
    expect(repeatCount(undefined, { x: 6000, y: 1, z: 1 })).toBe(1)
  })
  it('shrinks a rigid piece only along axes where it is a sizeable part of the model', () => {
    const from = { x: 600, y: 800, z: 500 }
    const hob = { min: { x: -250, y: 0, z: -190 }, max: { x: 250, y: 30, z: 190 } }
    const handle = { min: { x: 260, y: 200, z: 250 }, max: { x: 272, y: 360, z: 290 } }
    expect(rigidScale(hob, from, { x: 450, y: 800, z: 500 })).toBeCloseTo(0.75)
    expect(rigidScale(hob, from, { x: 900, y: 800, z: 500 })).toBe(1)
    expect(rigidScale(handle, from, { x: 600, y: 800, z: 300 })).toBe(1)
    expect(rigidScale(handle, from, { x: 600, y: 400, z: 500 })).toBeCloseTo(0.5)
  })

  const quad = (
    x0: number,
    x1: number,
  ): Pick<ModelEntry, 'position' | 'normal' | 'index' | 'min' | 'max'> => ({
    position: new Float32Array([x0, 0, 0, x1, 0, 0, x1, 10, 0, x0, 10, 0]),
    normal: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    index: new Uint32Array([0, 1, 2, 0, 2, 3]),
    min: { x: x0, y: 0, z: 0 },
    max: { x: x1, y: 10, z: 0 },
  })
  const model = (entries: ModelEntry[]): PreparedModel => ({
    size: { x: 600, y: 10, z: 10 },
    keep: { x: [], y: [], z: [] },
    keepRepeat: {
      x: [
        [-300, -250],
        [250, 300],
      ],
      y: [],
      z: [],
    },
    entries,
  })
  const mat = new THREE.MeshStandardMaterial()

  it('repeats door modules across the width and mirrors every other one', () => {
    const door: ModelEntry = {
      ...quad(-298, 298),
      name: 'door',
      rigid: false,
      slot: 'front',
      repeatCount: 'ceil(w/600)',
      material: mat,
      transparent: false,
    }
    const m = model([door])
    const g = buildEntryGeometry(m, door, { x: 1200, y: 10, z: 10 })
    expect(g.attributes.position?.count).toBe(8)
    g.computeBoundingBox()
    expect(g.boundingBox?.min.x).toBeCloseTo(-598)
    expect(g.boundingBox?.max.x).toBeCloseTo(598)
    // Mirrored copy keeps its triangles facing +z.
    const pos = g.attributes.position as THREE.BufferAttribute
    const idx = g.index as THREE.BufferAttribute
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)].map((i) =>
        new THREE.Vector3().fromBufferAttribute(pos, i),
      ) as [THREE.Vector3, THREE.Vector3, THREE.Vector3]
      const n = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a))
      expect(n.z).toBeGreaterThan(0)
    }
    expect(g.attributes.uv).toBeDefined()
    g.dispose()
  })
  it('moves a rigid piece with its anchor and never stretches it', () => {
    const knob: ModelEntry = {
      ...quad(200, 240),
      name: 'knob',
      rigid: true,
      anchor: { x: 220, y: 5, z: 0 },
      material: mat,
      transparent: false,
    }
    const m: PreparedModel = { ...model([knob]), keep: { x: [[180, 300]], y: [], z: [] } }
    const g = buildEntryGeometry(m, knob, { x: 900, y: 10, z: 10 })
    g.computeBoundingBox()
    // The knob is in the right-hand keep zone, so its 60 mm gap to the right face is unchanged.
    expect(g.boundingBox?.max.x).toBeCloseTo(390)
    expect((g.boundingBox?.max.x ?? 0) - (g.boundingBox?.min.x ?? 0)).toBeCloseTo(40)
    expect(g.attributes.uv).toBeUndefined()
    g.dispose()
  })
})

describe('prepareModel', () => {
  it('reads sizes, keep zones and mesh roles from glTF extras and converts to mm', () => {
    const scene = new THREE.Group()
    scene.userData = {
      vl_size: '[600, 780, 500]',
      vl_keep: JSON.stringify({ x: [[-300, -240]] }),
    }
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.78, 0.5), new THREE.MeshStandardMaterial())
    mesh.name = 'body'
    mesh.userData = { vl_slot: 'body' }
    const h = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.1, 0.02), new THREE.MeshStandardMaterial())
    h.userData = { vl_rigid: true, vl_anchor: '266,279,250' }
    scene.add(mesh, h)
    const p = prepareModel(scene, { x: 1, y: 1, z: 1 })
    expect(p.size).toEqual({ x: 600, y: 780, z: 500 })
    expect(p.keep.x).toEqual([[-300, -240]])
    expect(p.keepRepeat.x).toEqual([[-300, -240]])
    expect(p.entries[0]?.slot).toBe('body')
    expect(p.entries[0]?.max.x).toBeCloseTo(300)
    expect(p.entries[1]?.rigid).toBe(true)
    expect(p.entries[1]?.anchor).toEqual({ x: 266, y: 279, z: 250 })
  })
  it('uses the fallback size when the file has no extras', () => {
    const p = prepareModel(new THREE.Group(), { x: 1, y: 2, z: 3 })
    expect(p.size).toEqual({ x: 1, y: 2, z: 3 })
    expect(p.entries).toEqual([])
  })
})
