// Plain, serialisable data types. Everything is millimetres / kilograms / GBP.
// Axis convention (see docs/van-shell-spec.md):
//   x = across the van, 0 at the centre line. Facing the cab (+z) with y up, +x is the vehicle's LEFT
//       (nearside in the UK), so the 'left' wall is at +x and the 'right' wall is at -x.
//   y = up from the finished-floor datum (floor top = 0)
//   z = along the van, 0 at the rear doors, increasing toward the cab bulkhead

export const SCHEMA_VERSION = 1

export interface Vec3 {
  x: number
  y: number
  z: number
}
export type Axis = 'x' | 'y' | 'z'
/** Rotation about the vertical axis, degrees, 0 <= yaw < 360. */
export type Yaw = number
export type Face = 'x+' | 'x-' | 'y+' | 'y-' | 'z+' | 'z-'

export interface AABB {
  min: Vec3
  max: Vec3
}

// ---------------------------------------------------------------- materials
export type MaterialGroup = 'wood' | 'paint' | 'metal' | 'floor' | 'fabric' | 'insulation' | 'tile' | 'rubber'

export interface MaterialDef {
  id: string
  name: string
  group: MaterialGroup
  /** Folder under /textures holding diff.jpg, nor.jpg, arm.jpg. Absent for plain-colour materials. */
  textureId?: string
  /** Poly Haven asset id used to stream 2K/4K sets at runtime. Absent when no CORS-enabled CDN exists. */
  polyHavenId?: string
  baseColor: string
  roughness: number
  metalness: number
  /** Real-world size of one texture repeat, in mm. */
  uvScaleMm: number
  /** Price per m2 when used as a sheet or surface finish. */
  pricePerM2?: number
  /** Mass per m2 per mm of thickness, for surface layers and sheet goods. */
  kgPerM2PerMm?: number
}

export interface MaterialRef {
  id: string
  tint?: string
  scale?: number
}

// -------------------------------------------------------------------- parts
export type PartCategory =
  'sleeping' | 'kitchen' | 'storage' | 'seating' | 'water' | 'electrical' | 'openings'

export interface DimRange {
  min: number
  max: number
  step: number
  default: number
}

export interface SnapPointDef {
  name: string
  /** Position as a fraction of the item size, each -0.5..0.5 from the centre. */
  at: [number, number, number]
}

export interface ClearanceDef {
  name: string
  face: Face
  depth: number
  kind: 'door-swing' | 'access' | 'headroom'
}

export interface CutListEntry {
  name: string
  /** Expressions over w,h,d (mm), see lib/expr. */
  qty: string
  length: string
  width: string
  thicknessMm: number
  materialSlot: string
  /** Sheet material id used to buy this panel, e.g. ply-18. */
  sheetId: string
}

export type Mount = 'floor' | 'wall' | 'ceiling' | 'item' | 'any'

export interface PartDef {
  id: string
  name: string
  category: PartCategory
  description: string
  tags: string[]
  kind: 'item' | 'cutout'
  /**
   * template: the procedural look. model: optional GLB (root-relative URL) drawn instead, made by
   * tools/blender/build_parts.py; the template stays the fallback.
   */
  render: { template: string; model?: string; params?: Record<string, number | string | boolean> }
  /** x = width, y = height, z = depth, in the part's own (unrotated) frame. */
  dims: { x: DimRange; y: DimRange; z: DimRange }
  materialSlots: { slot: string; label: string; default: string }[]
  mount: Mount
  /** Wall-mounted parts: default height of the item's underside above the floor. */
  defaultMountY?: number
  /** Parts with mount 'item' only accept a parent carrying one of these tags. */
  parentTags?: string[]
  mass: string
  cost: string
  cutList?: CutListEntry[]
  snapPoints: SnapPointDef[]
  clearances: ClearanceDef[]
  /** Turns the item to face into the van when it is placed near a wall. */
  orientToWall?: boolean
  /** True when the part is a panel that can take rectangular cutouts. */
  acceptsCutouts?: boolean
}

export interface SheetDef {
  id: string
  name: string
  materialId: string
  thicknessMm: number
  widthMm: number
  heightMm: number
  price: number
}

// --------------------------------------------------------------------- vans
export type Quality = 'verified' | 'single-source' | 'estimated'

export interface VanModel {
  schemaVersion: number
  id: string
  name: string
  description: string
  /** Optional glTF shell. Without it a procedural shell is generated from this data. */
  shellGltf?: string
  /** Optional decorative exterior (cab, wheels, bumpers, lights). Without it simple boxes are drawn. */
  exteriorGltf?: string
  dimensions: {
    lengthMm: number
    widthFloorMm: number
    widthMaxMm: number
    heightMm: number
    /** Height where the side walls end and the roof curve starts. Must match a profile vertex. */
    wallTopMm: number
    wheelbaseMm: number
    variant: string
  }
  /** Half cross-section from the floor edge up to the roof centre line: [halfWidth, y] pairs. */
  profile: [number, number][]
  wheelArches: {
    side: 'left' | 'right'
    zStart: number
    length: number
    height: number
    intrusionMm: number
  }[]
  ribs: { z: number; depthMm: number; widthMm: number }[]
  doors: {
    rear: { widthMm: number; heightMm: number }
    side: { side: 'left' | 'right'; zStart: number; widthMm: number; heightMm: number }
    bulkhead: { widthMm: number; heightMm: number }
  }
  payloadKg: number
  unusableZones: { name: string; min: Vec3; max: Vec3 }[]
  quality: Record<string, Quality>
  notes: string[]
}

// ------------------------------------------------------------------ project
export type ItemKind = 'part' | 'box' | 'extrusion'

export interface Cutout {
  face: Face
  /** Centre of the hole, offset from the face centre along the face's first/second axis. */
  u: number
  v: number
  w: number
  h: number
}

export type WarningKind =
  | 'item-overlap'
  | 'shell-overlap'
  | 'rib-clash'
  | 'walkway'
  | 'bed-length'
  | 'bed-headroom'
  | 'door-blocked'
  | 'clearance'
  | 'overweight'
  | 'mount-missing'

export interface PlacedItem {
  id: string
  kind: ItemKind
  partId?: string
  /** Centre of the item's axis-aligned bounding box in world mm. */
  position: Vec3
  /** Size in the item's own frame. World extents come from the rotated bounding box. */
  size: Vec3
  yaw: Yaw
  /** Extrusion footprint: points relative to the bounding-box centre, local x/z. */
  polygon?: [number, number][]
  materials: Record<string, MaterialRef>
  parentId?: string
  label?: string
  locked?: boolean
  hidden?: boolean
  groupId?: string
  cutouts?: Cutout[]
  dismissedWarnings?: WarningKind[]
}

export type SurfaceId = 'floor' | 'wall_left' | 'wall_right' | 'roof' | 'bulkhead' | 'rear_doors'

export interface SurfaceLayer {
  id: string
  kind: 'insulation' | 'lining' | 'flooring'
  materialId: string
  thicknessMm: number
  tint?: string
}

export interface SurfaceFinish {
  layers: SurfaceLayer[]
}

export interface Project {
  schemaVersion: number
  id: string
  name: string
  customer?: string
  vanId: string
  items: PlacedItem[]
  surfaces: Partial<Record<SurfaceId, SurfaceFinish>>
  notes: string
  createdAt: string
  updatedAt: string
}

// ------------------------------------------------------------------ catalog
export interface Catalog {
  vans: Record<string, VanModel>
  parts: Record<string, PartDef>
  materials: Record<string, MaterialDef>
  sheets: Record<string, SheetDef>
}
