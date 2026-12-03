import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { catalog } from './catalog'
import { axisMap } from '@/scene/partModel'
import { drawerFronts } from '@/scene/drawers'

// Checks the Blender-made GLBs in public/models against the JSON data, without a GL context: only the
// glTF JSON chunk is read. Regenerate with `python tools/blender/build_all.py` if these fail.

const PUBLIC = join(__dirname, '..', '..', 'public')

interface Gltf {
  scenes: { extras?: Record<string, unknown> }[]
  nodes: {
    name?: string
    mesh?: number
    extras?: Record<string, unknown>
    translation?: number[]
    rotation?: number[]
    scale?: number[]
    matrix?: number[]
    children?: number[]
  }[]
  meshes: { primitives: { attributes: Record<string, number>; material?: number }[] }[]
  accessors: { min?: number[]; max?: number[] }[]
  materials?: { name?: string; doubleSided?: boolean; alphaMode?: string }[]
}

function readGltf(path: string): Gltf {
  const buf = readFileSync(path)
  expect(buf.readUInt32LE(0)).toBe(0x46546c67) // "glTF"
  const len = buf.readUInt32LE(12)
  return JSON.parse(buf.subarray(20, 20 + len).toString('utf8')) as Gltf
}

function nodeBounds(g: Gltf, n: Gltf['nodes'][number]) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const p of g.meshes[n.mesh as number]?.primitives ?? []) {
    const acc = g.accessors[p.attributes.POSITION as number]
    for (let i = 0; i < 3; i++) {
      lo[i] = Math.min(lo[i] as number, (acc?.min?.[i] ?? Infinity) * 1000)
      hi[i] = Math.max(hi[i] as number, (acc?.max?.[i] ?? -Infinity) * 1000)
    }
  }
  return { lo, hi }
}

const modelParts = Object.values(catalog.parts).filter((p) => p.render.model)

describe('part models', () => {
  it('every bundled part has a model', () => {
    expect(modelParts.length).toBe(Object.keys(catalog.parts).length)
  })

  for (const part of modelParts) {
    it(`${part.id}: file, size, slots and extents match the part JSON`, () => {
      const file = join(PUBLIC, (part.render.model as string).replace(/^\//, ''))
      expect(existsSync(file), file).toBe(true)
      expect(statSync(file).size).toBeLessThan(400 * 1024)
      const g = readGltf(file)
      const extras = g.scenes[0]?.extras ?? {}
      expect(JSON.parse(extras.vl_size as string)).toEqual([
        part.dims.x.default,
        part.dims.y.default,
        part.dims.z.default,
      ])
      const keep = JSON.parse(extras.vl_keep as string) as Record<string, [number, number][]>
      for (const [ax, iv] of Object.entries(keep)) {
        const half = part.dims[ax as 'x' | 'y' | 'z'].default / 2
        for (const [a, b] of iv) {
          expect(a).toBeGreaterThanOrEqual(-half - 1e-6)
          expect(b).toBeLessThanOrEqual(half + 1e-6)
          expect(b).toBeGreaterThan(a)
        }
      }
      const slots = new Set([...part.materialSlots.map((s) => s.slot), 'tint'])
      const lo = [Infinity, Infinity, Infinity]
      const hi = [-Infinity, -Infinity, -Infinity]
      for (const n of g.nodes) {
        // Transforms are baked in, the app relies on identity nodes.
        expect(n.translation ?? [0, 0, 0]).toEqual([0, 0, 0])
        expect(n.rotation ?? [0, 0, 0, 1]).toEqual([0, 0, 0, 1])
        expect(n.scale ?? [1, 1, 1]).toEqual([1, 1, 1])
        expect(n.matrix).toBeUndefined()
        if (n.extras?.vl_slot) expect(slots.has(n.extras.vl_slot as string), `${n.name} slot`).toBe(true)
        if (n.mesh === undefined) continue
        const b = nodeBounds(g, n)
        for (let i = 0; i < 3; i++) {
          lo[i] = Math.min(lo[i] as number, b.lo[i] as number)
          hi[i] = Math.max(hi[i] as number, b.hi[i] as number)
        }
      }
      // The model fills its default box; hardware may stick out a little (handles, brackets, grates, and a
      // tap or pillows above the top).
      const dims = [part.dims.x.default, part.dims.y.default, part.dims.z.default]
      dims.forEach((d, i) => {
        expect(lo[i] as number, `${part.id} axis ${i} min`).toBeLessThanOrEqual(-d / 2 + 2)
        expect(hi[i] as number, `${part.id} axis ${i} max`).toBeGreaterThanOrEqual(d / 2 - 2)
        expect(lo[i] as number, `${part.id} axis ${i} min`).toBeGreaterThanOrEqual(-d / 2 - 160)
        expect(hi[i] as number, `${part.id} axis ${i} max`).toBeLessThanOrEqual(d / 2 + (i === 1 ? 130 : 60))
      })
    })
  }

  it('all bundled models together stay under 8 MB', () => {
    let total = 0
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f)
        if (statSync(p).isDirectory()) walk(p)
        else if (f.endsWith('.glb')) total += statSync(p).size
      }
    }
    walk(join(PUBLIC, 'models'))
    expect(total).toBeLessThan(8 * 1024 * 1024)
  })
})

describe('drawer unit model', () => {
  const part = catalog.parts['drawer-unit']!
  const g = readGltf(join(PUBLIC, (part.render.model as string).replace(/^\//, '')))
  const keepY = (JSON.parse(g.scenes[0]?.extras?.vl_keep as string) as Record<string, [number, number][]>).y
  const H = part.dims.y.default
  const fronts = g.nodes
    .filter((n) => /^drawer_front_\d$/.test(n.name ?? ''))
    .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? ''))
    .map((n) => nodeBounds(g, n))
  it('has three separate fronts', () => {
    expect(fronts).toHaveLength(3)
  })
  for (const h of [part.dims.y.min, H, 1000, part.dims.y.max]) {
    it(`fronts stay equal with 3 mm gaps at ${h} mm high and match the procedural template`, () => {
      const map = axisMap(H, h, keepY)
      const ys = fronts.map((b) => [map(b.lo[1] as number), map(b.hi[1] as number)] as const)
      const heights = ys.map(([a, b]) => b - a)
      for (const fh of heights) expect(fh).toBeCloseTo(heights[0] as number, 3)
      for (let i = 1; i < ys.length; i++) expect((ys[i]![0] - ys[i - 1]![1]) as number).toBeCloseTo(3, 3)
      const tpl = drawerFronts(h)
      ys.forEach(([a, b], i) => {
        expect(a).toBeCloseTo(tpl[i]![0], 3)
        expect(b).toBeCloseTo(tpl[i]![1], 3)
      })
    })
  }
  it('anchors one handle at the middle of each front', () => {
    const anchors = g.nodes
      .filter((n) => n.extras?.vl_rigid)
      .map((n) => (n.extras?.vl_anchor as string).split(',').map(Number)[1] as number)
      .sort((a, b) => a - b)
    const mids = drawerFronts(H).map(([a, b]) => (a + b) / 2)
    expect(anchors).toHaveLength(3)
    anchors.forEach((y, i) => expect(y).toBeCloseTo(mids[i] as number, 1))
    // The anchors sit in the stretchy band of each front, so they stay centred when the height changes.
    const map = axisMap(H, 1000, keepY)
    const tpl = drawerFronts(1000)
    anchors.forEach((y, i) => expect(map(y)).toBeCloseTo((tpl[i]![0] + tpl[i]![1]) / 2, 3))
  })
})

describe('van shell models', () => {
  const required = [
    'floor',
    'wall_left',
    'wall_right',
    'roof',
    'bulkhead',
    'rear_doors',
    'arch_left',
    'arch_right',
  ]
  for (const van of Object.values(catalog.vans).filter((v) => v.shellGltf)) {
    it(`${van.id}: named surfaces, size and extents match the van JSON`, () => {
      const file = join(PUBLIC, (van.shellGltf as string).replace(/^\//, ''))
      expect(statSync(file).size).toBeLessThan(5 * 1024 * 1024)
      const g = readGltf(file)
      const names = g.nodes.map((n) => n.name?.toLowerCase())
      for (const r of required) expect(names).toContain(r)
      const d = van.dimensions
      for (const n of g.nodes) {
        if (n.mesh === undefined) continue
        const b = nodeBounds(g, n)
        expect(b.lo[0] as number).toBeGreaterThanOrEqual(-d.widthMaxMm / 2 - 10)
        expect(b.hi[0] as number).toBeLessThanOrEqual(d.widthMaxMm / 2 + 10)
        expect(b.lo[1] as number).toBeGreaterThanOrEqual(-1)
        expect(b.hi[1] as number).toBeLessThanOrEqual(d.heightMm + 1)
        expect(b.lo[2] as number).toBeGreaterThanOrEqual(-1)
        expect(b.hi[2] as number).toBeLessThanOrEqual(d.lengthMm + 1)
      }
      const floor = g.nodes.find((n) => n.name === 'floor') as Gltf['nodes'][number]
      const fb = nodeBounds(g, floor)
      expect(fb.hi[2] as number).toBeCloseTo(d.lengthMm, 0)
      expect(fb.hi[1] as number).toBeCloseTo(0, 3)
      const roof = g.nodes.find((n) => n.name === 'roof') as Gltf['nodes'][number]
      expect(nodeBounds(g, roof).hi[1] as number).toBeCloseTo(d.heightMm, 0)
      // Named surfaces carry UVs for real-world texture tiling.
      for (const r of required.slice(0, 6)) {
        const n = g.nodes.find((x) => x.name === r) as Gltf['nodes'][number]
        expect(g.meshes[n.mesh as number]?.primitives[0]?.attributes.TEXCOORD_0).toBeDefined()
      }
      // Single-sided materials: the orbit cutaway depends on back-face culling of the decoration too.
      for (const m of g.materials ?? []) expect(m.doubleSided ?? false).toBe(false)
    })
  }
})

describe('van exterior models', () => {
  for (const van of Object.values(catalog.vans).filter((v) => v.exteriorGltf)) {
    it(`${van.id}: exterior stays out of the load area and matches the van JSON`, () => {
      const file = join(PUBLIC, (van.exteriorGltf as string).replace(/^\//, ''))
      expect(statSync(file).size).toBeLessThan(620 * 1024)
      const g = readGltf(file)
      const names = g.nodes.map((n) => n.name ?? '')
      for (const r of [
        'cab_body',
        'glass_windscreen',
        'wheel_tyres',
        'wheel_rims',
        'bumper_front',
        'mirrors',
      ])
        expect(names).toContain(r)
      const L = van.dimensions.lengthMm
      const groundY = -620
      for (const n of g.nodes) {
        expect(n.translation ?? [0, 0, 0]).toEqual([0, 0, 0])
        expect(n.scale ?? [1, 1, 1]).toEqual([1, 1, 1])
        if (n.mesh === undefined) continue
        const b = nodeBounds(g, n)
        const name = n.name ?? ''
        // Nothing may wrap the load area (the cutaway looks through its near wall): a mesh is either on
        // the outside of the load area and hidden with the cutaway (cargo_*), ahead of the bulkhead, below
        // the floor line (skirts, wheels, arch lips), on the shell's wheel arch boxes or behind the rear doors.
        const onArch = van.wheelArches.every(
          (a) =>
            (b.hi[1] as number) <= a.height + 1 &&
            (b.lo[2] as number) >= a.zStart - 1 &&
            (b.hi[2] as number) <= a.zStart + a.length + 1,
        )
        if (!name.startsWith('cargo_')) {
          const ok =
            (b.lo[2] as number) >= L - 1 || (b.hi[1] as number) <= 260 || (b.hi[2] as number) <= 1 || onArch
          expect(ok, `${name} reaches into the load area`).toBe(true)
        }
        // Nothing below the ground (tyres may sink a few millimetres so no gap shows).
        expect(b.lo[1] as number, name).toBeGreaterThanOrEqual(groundY - 10)
        // Within mirror reach of the body.
        expect(Math.abs(b.lo[0] as number), name).toBeLessThan(van.dimensions.widthMaxMm / 2 + 330)
        expect(Math.abs(b.hi[0] as number), name).toBeLessThan(van.dimensions.widthMaxMm / 2 + 330)
      }
      // The cab meets the shell at the bulkhead and is never wider than it there.
      const cab = nodeBounds(g, g.nodes.find((n) => n.name === 'cab_body') as Gltf['nodes'][number])
      expect(cab.lo[2] as number).toBeCloseTo(L, 0)
      expect(cab.hi[1] as number).toBeCloseTo(van.dimensions.heightMm, 0)
      // Tyres touch the ground and sit on the axles given by the arches and the wheelbase.
      const tyres = nodeBounds(g, g.nodes.find((n) => n.name === 'wheel_tyres') as Gltf['nodes'][number])
      expect(tyres.lo[1] as number).toBeGreaterThan(groundY - 10)
      expect(tyres.lo[1] as number).toBeLessThanOrEqual(groundY)
      const arch = van.wheelArches[0] as (typeof van.wheelArches)[number]
      const rearAxle = arch.zStart + arch.length / 2
      const frontAxle = rearAxle + van.dimensions.wheelbaseMm
      expect(((tyres.lo[2] as number) + (tyres.hi[2] as number)) / 2).toBeCloseTo(
        (rearAxle + frontAxle) / 2,
        -1,
      )
      // Glass is separable by name and transparent; everything is single-sided.
      g.nodes
        .filter((n) => n.name?.includes('glass') && n.name !== 'mirror_glass')
        .forEach((n) => {
          const mat = g.meshes[n.mesh as number]?.primitives[0]?.material as number
          expect(g.materials?.[mat]?.alphaMode, n.name).toBe('BLEND')
        })
      for (const m of g.materials ?? []) expect(m.doubleSided ?? false).toBe(false)
    })
  }
})
