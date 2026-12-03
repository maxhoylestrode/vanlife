import { describe, expect, it } from 'vitest'
import { buildCatalog, catalog } from './catalog'
import { describeError, partSchema, vanSchema } from './schemas'
import vanJson from './vans/sprinter-l3h2.json'
import { itemVars } from '@/lib/mass-cost'
import { evaluate } from '@/lib/expr'
import { migrateProject } from '@/lib/migrate'
import { decodeProject, encodeProject } from '@/lib/share'
import { projectWith, makeItem } from '@/test/helpers'
import { SCHEMA_VERSION } from '@/lib/types'

describe('catalog data', () => {
  it('loads and cross-references', () => {
    expect(Object.keys(catalog.parts).length).toBeGreaterThanOrEqual(17)
    expect(Object.keys(catalog.materials).length).toBeGreaterThan(15)
  })
  it('every part has finite positive mass and cost at its default size', () => {
    for (const part of Object.values(catalog.parts)) {
      const vars = itemVars({
        size: { x: part.dims.x.default, y: part.dims.y.default, z: part.dims.z.default },
      })
      expect(evaluate(part.mass, vars), part.id).toBeGreaterThan(0)
      expect(evaluate(part.cost, vars), part.id).toBeGreaterThan(0)
    }
  })
  it('adding a van needs only JSON', () => {
    const second = {
      ...vanJson,
      id: 'second-van',
      name: 'Second van',
      dimensions: { ...vanJson.dimensions, lengthMm: 5000 },
    }
    const cat = buildCatalog({ a: vanJson, b: second }, {}, [], [])
    expect(Object.keys(cat.vans)).toEqual(['large-panel-van-lwb-high', 'second-van'])
  })
  it('gives readable errors for bad data', () => {
    const bad = {
      ...vanJson,
      profile: [
        [870, 0],
        [0, 0],
      ],
    }
    const res = vanSchema.safeParse(bad)
    expect(res.success).toBe(false)
    expect(describeError(res.error, 'Van file x.json')).toMatch(/profile/)
    const badPart = { ...JSON.parse(JSON.stringify(Object.values(catalog.parts)[0])), mass: 'w *' }
    expect(partSchema.safeParse(badPart).success).toBe(false)
  })
  it('flags every van field as verified, single-source or estimated', () => {
    for (const v of Object.values(catalog.vans)) expect(Object.keys(v.quality).length).toBeGreaterThan(5)
  })
})

describe('project files', () => {
  it('round-trips through JSON and a share link', () => {
    const p = projectWith([makeItem('base-cabinet', { x: 0, y: 390, z: 250 })])
    expect(migrateProject(JSON.parse(JSON.stringify(p))).items).toHaveLength(1)
    expect(decodeProject('#share=' + encodeProject(p))).toEqual(JSON.parse(JSON.stringify(p)))
  })
  it('rejects bad and future files with helpful messages', () => {
    expect(() => migrateProject({ schemaVersion: SCHEMA_VERSION + 1 })).toThrow(/newer version/)
    expect(() => migrateProject({ schemaVersion: SCHEMA_VERSION, id: 1 })).toThrow(/Invalid project file/)
    expect(() => migrateProject('nope')).toThrow()
    expect(() => decodeProject('hello')).toThrow(/share link/)
  })
})
