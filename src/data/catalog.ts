import type { Catalog, MaterialDef, PartDef, SheetDef, VanModel } from '@/lib/types'
import { describeError, materialSchema, partSchema, sheetSchema, vanSchema } from './schemas'
import materialsJson from './materials.json'
import sheetsJson from './sheets.json'

// Drop-in data: add a JSON file to src/data/vans or src/data/parts and it is picked up here.
const vanFiles = import.meta.glob('./vans/*.json', { eager: true, import: 'default' })
const partFiles = import.meta.glob('./parts/*.json', { eager: true, import: 'default' })

function load<T extends { id: string }>(
  files: Record<string, unknown>,
  schema: { parse(v: unknown): T },
  kind: string,
) {
  const out: Record<string, T> = {}
  for (const [path, raw] of Object.entries(files)) {
    try {
      const parsed = schema.parse(raw)
      if (out[parsed.id]) throw new Error(`duplicate id "${parsed.id}"`)
      out[parsed.id] = parsed
    } catch (e) {
      throw new Error(describeError(e, `${kind} file ${path}`), { cause: e })
    }
  }
  return out
}

export function buildCatalog(
  vanRaw: Record<string, unknown>,
  partRaw: Record<string, unknown>,
  materialRaw: unknown[],
  sheetRaw: unknown[],
): Catalog {
  const vans = load<VanModel>(vanRaw, vanSchema, 'Van')
  const parts = load<PartDef>(partRaw, partSchema, 'Part')
  const materials: Record<string, MaterialDef> = {}
  for (const m of materialRaw) {
    try {
      const p = materialSchema.parse(m)
      materials[p.id] = p
    } catch (e) {
      throw new Error(describeError(e, 'Material'), { cause: e })
    }
  }
  const sheets: Record<string, SheetDef> = {}
  for (const s of sheetRaw) {
    try {
      const p = sheetSchema.parse(s)
      sheets[p.id] = p
    } catch (e) {
      throw new Error(describeError(e, 'Sheet'), { cause: e })
    }
  }
  // Cross-references: every material and sheet a part names must exist.
  for (const part of Object.values(parts)) {
    for (const slot of part.materialSlots) {
      if (!materials[slot.default])
        throw new Error(`Part "${part.id}" slot "${slot.slot}" uses unknown material "${slot.default}"`)
    }
    for (const c of part.cutList ?? []) {
      if (!sheets[c.sheetId]) throw new Error(`Part "${part.id}" cut list uses unknown sheet "${c.sheetId}"`)
    }
  }
  if (Object.keys(vans).length === 0) throw new Error('No vans found in src/data/vans')
  return { vans, parts, materials, sheets }
}

export const catalog: Catalog = buildCatalog(
  vanFiles as Record<string, unknown>,
  partFiles as Record<string, unknown>,
  materialsJson as unknown[],
  sheetsJson as unknown[],
)

/** The bundled Sprinter-class van (modelled shell) when present, else the first van file. */
export const DEFAULT_VAN_ID = (
  catalog.vans['large-panel-van-lwb-high'] ? 'large-panel-van-lwb-high' : Object.keys(catalog.vans)[0]
) as string
