import { z } from 'zod'
import { assertFormula } from '@/lib/expr'
import { SCHEMA_VERSION } from '@/lib/types'
import type { MaterialDef, PartDef, Project, SheetDef, VanModel } from '@/lib/types'

const num = z.number().finite()
const vec3 = z.object({ x: num, y: num, z: num })
const face = z.enum(['x+', 'x-', 'y+', 'y-', 'z+', 'z-'])
const formula = z.string().superRefine((s, ctx) => {
  try {
    assertFormula(s)
  } catch (e) {
    ctx.addIssue({ code: 'custom', message: (e as Error).message })
  }
})
const dimRange = z
  .object({ min: num, max: num, step: num.positive(), default: num })
  .refine((d) => d.min <= d.default && d.default <= d.max && d.min <= d.max, {
    message: 'dimension range must satisfy min <= default <= max',
  })

export const materialSchema: z.ZodType<MaterialDef> = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  group: z.enum(['wood', 'paint', 'metal', 'floor', 'fabric', 'insulation', 'tile', 'rubber']),
  textureId: z.string().optional(),
  polyHavenId: z.string().optional(),
  baseColor: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  roughness: num.min(0).max(1),
  metalness: num.min(0).max(1),
  uvScaleMm: num.positive(),
  pricePerM2: num.nonnegative().optional(),
  kgPerM2PerMm: num.nonnegative().optional(),
})

export const sheetSchema: z.ZodType<SheetDef> = z.object({
  id: z.string().min(1),
  name: z.string(),
  materialId: z.string(),
  thicknessMm: num.positive(),
  widthMm: num.positive(),
  heightMm: num.positive(),
  price: num.nonnegative(),
})

export const partSchema: z.ZodType<PartDef> = z
  .object({
    id: z.string().min(1),
    name: z.string().min(1),
    category: z.enum(['sleeping', 'kitchen', 'storage', 'seating', 'water', 'electrical', 'openings']),
    description: z.string(),
    tags: z.array(z.string()),
    kind: z.enum(['item', 'cutout']),
    render: z.object({
      template: z.string(),
      model: z.string().min(1).optional(),
      params: z.record(z.string(), z.union([z.number(), z.string(), z.boolean()])).optional(),
    }),
    dims: z.object({ x: dimRange, y: dimRange, z: dimRange }),
    materialSlots: z.array(z.object({ slot: z.string(), label: z.string(), default: z.string() })),
    mount: z.enum(['floor', 'wall', 'ceiling', 'item', 'any']),
    defaultMountY: num.optional(),
    parentTags: z.array(z.string()).optional(),
    mass: formula,
    cost: formula,
    cutList: z
      .array(
        z.object({
          name: z.string(),
          qty: formula,
          length: formula,
          width: formula,
          thicknessMm: num.positive(),
          materialSlot: z.string(),
          sheetId: z.string(),
        }),
      )
      .optional(),
    snapPoints: z.array(
      z.object({
        name: z.string(),
        at: z.tuple([num.min(-0.5).max(0.5), num.min(-0.5).max(0.5), num.min(-0.5).max(0.5)]),
      }),
    ),
    clearances: z.array(
      z.object({
        name: z.string(),
        face,
        depth: num.positive(),
        kind: z.enum(['door-swing', 'access', 'headroom']),
      }),
    ),
    orientToWall: z.boolean().optional(),
    acceptsCutouts: z.boolean().optional(),
  })
  .refine((p) => p.mount !== 'item' || (p.parentTags && p.parentTags.length > 0), {
    message: 'parts with mount "item" must list parentTags',
  })

const quality = z.enum(['verified', 'single-source', 'estimated'])

export const vanSchema: z.ZodType<VanModel> = z
  .object({
    schemaVersion: z.literal(SCHEMA_VERSION),
    id: z.string().min(1),
    name: z.string().min(1),
    description: z.string(),
    shellGltf: z.string().optional(),
    exteriorGltf: z.string().optional(),
    dimensions: z.object({
      lengthMm: num.positive(),
      widthFloorMm: num.positive(),
      widthMaxMm: num.positive(),
      heightMm: num.positive(),
      wallTopMm: num.positive(),
      wheelbaseMm: num.positive(),
      variant: z.string(),
    }),
    profile: z.array(z.tuple([num.nonnegative(), num.nonnegative()])).min(3),
    wheelArches: z.array(
      z.object({
        side: z.enum(['left', 'right']),
        zStart: num.nonnegative(),
        length: num.positive(),
        height: num.positive(),
        intrusionMm: num.positive(),
      }),
    ),
    ribs: z.array(z.object({ z: num.nonnegative(), depthMm: num.positive(), widthMm: num.positive() })),
    doors: z.object({
      rear: z.object({ widthMm: num.nonnegative(), heightMm: num.nonnegative() }),
      side: z.object({
        side: z.enum(['left', 'right']),
        zStart: num.nonnegative(),
        widthMm: num.nonnegative(),
        heightMm: num.nonnegative(),
      }),
      bulkhead: z.object({ widthMm: num.nonnegative(), heightMm: num.nonnegative() }),
    }),
    payloadKg: num.positive(),
    unusableZones: z.array(z.object({ name: z.string(), min: vec3, max: vec3 })),
    quality: z.record(z.string(), quality),
    notes: z.array(z.string()),
  })
  .superRefine((v, ctx) => {
    const p = v.profile
    const first = p[0]
    const last = p[p.length - 1]
    if (!first || !last || first[1] !== 0)
      ctx.addIssue({ code: 'custom', message: 'profile must start at the floor (y = 0)' })
    if (last && last[0] !== 0)
      ctx.addIssue({ code: 'custom', message: 'profile must end on the centre line (x = 0)' })
    if (!p.some(([, y]) => y === v.dimensions.wallTopMm))
      ctx.addIssue({ code: 'custom', message: 'dimensions.wallTopMm must equal the y of a profile vertex' })
    for (let i = 1; i < p.length; i++) {
      if ((p[i] as [number, number])[1] <= (p[i - 1] as [number, number])[1])
        ctx.addIssue({ code: 'custom', message: 'profile y values must strictly increase' })
    }
  })

const itemSchema = z.object({
  id: z.string(),
  kind: z.enum(['part', 'box', 'extrusion']),
  partId: z.string().optional(),
  position: vec3,
  size: vec3,
  yaw: num,
  polygon: z.array(z.tuple([num, num])).optional(),
  materials: z.record(
    z.string(),
    z.object({ id: z.string(), tint: z.string().optional(), scale: num.optional() }),
  ),
  parentId: z.string().optional(),
  label: z.string().optional(),
  locked: z.boolean().optional(),
  hidden: z.boolean().optional(),
  groupId: z.string().optional(),
  cutouts: z.array(z.object({ face, u: num, v: num, w: num, h: num })).optional(),
  dismissedWarnings: z.array(z.string()).optional(),
})

const layerSchema = z.object({
  id: z.string(),
  kind: z.enum(['insulation', 'lining', 'flooring']),
  materialId: z.string(),
  thicknessMm: num.nonnegative(),
  tint: z.string().optional(),
})

export const projectSchema = z.object({
  schemaVersion: z.number().int(),
  id: z.string(),
  name: z.string(),
  customer: z.string().optional(),
  vanId: z.string(),
  items: z.array(itemSchema),
  surfaces: z.record(z.string(), z.object({ layers: z.array(layerSchema) })),
  notes: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
})

export type ParsedProject = z.infer<typeof projectSchema>

/** Format zod issues into one readable message. */
export function describeError(err: unknown, where: string): string {
  if (err instanceof z.ZodError) {
    return `${where}: ${err.issues.map((i) => `${i.path.join('.') || '(root)'} ${i.message}`).join('; ')}`
  }
  return `${where}: ${(err as Error).message}`
}

export function parseProject(raw: unknown): Project {
  const res = projectSchema.safeParse(raw)
  if (!res.success) throw new Error(describeError(res.error, 'Invalid project file'))
  return res.data as Project
}
