import * as THREE from 'three'
import { catalog } from '@/data/catalog'
import type { MaterialDef, MaterialRef } from '@/lib/types'
import type { TextureQuality } from '@/store/ui'

// Materials are shared by (material, tint, scale, quality) and textures load lazily the first
// time something using them is drawn. Nothing is fetched up front.

const loader = new THREE.TextureLoader()
const texCache = new Map<string, THREE.Texture>()
const matCache = new Map<string, THREE.MeshPhysicalMaterial>()
const failedHiRes = new Set<string>()

const PH = 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg'

type MapKind = 'diff' | 'nor' | 'arm'

function textureUrl(def: MaterialDef, kind: MapKind, quality: TextureQuality): string {
  const id = def.textureId as string
  if (quality !== '1k' && def.polyHavenId && !failedHiRes.has(def.polyHavenId)) {
    const name = kind === 'nor' ? 'nor_gl' : kind
    return `${PH}/${quality}/${def.polyHavenId}/${def.polyHavenId}_${name}_${quality}.jpg`
  }
  return `${import.meta.env.BASE_URL}textures/${id}/${kind}.jpg`
}

function getTexture(
  def: MaterialDef,
  kind: MapKind,
  quality: TextureQuality,
  repeat: number,
  onLoad: () => void,
): THREE.Texture {
  const url = textureUrl(def, kind, quality)
  const key = `${url}@${repeat.toFixed(4)}`
  const cached = texCache.get(key)
  if (cached) return cached
  const tex = loader.load(
    url,
    () => onLoad(),
    undefined,
    () => {
      // Streamed hi-res set failed (offline, blocked): remember and fall back to the bundled 1K set.
      if (quality !== '1k' && def.polyHavenId) failedHiRes.add(def.polyHavenId)
    },
  )
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(repeat, repeat)
  tex.colorSpace = kind === 'diff' ? THREE.SRGBColorSpace : THREE.NoColorSpace
  tex.anisotropy = 4
  texCache.set(key, tex)
  return tex
}

export function getMaterial(
  ref: MaterialRef | undefined,
  quality: TextureQuality = '1k',
  side: THREE.Side = THREE.FrontSide,
): THREE.MeshPhysicalMaterial {
  const def = ref ? catalog.materials[ref.id] : undefined
  const fallback = catalog.materials['plywood'] as MaterialDef
  const d = def ?? fallback
  const key = [d.id, ref?.tint ?? '', ref?.scale ?? 1, quality, side].join('|')
  const hit = matCache.get(key)
  if (hit) return hit
  const m = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color(ref?.tint ?? d.baseColor),
    roughness: d.roughness,
    metalness: d.metalness,
    side,
  })
  applyFinish(m, d)
  if (d.textureId) {
    const repeat = 1000 / (d.uvScaleMm * (ref?.scale ?? 1))
    const refresh = () => {
      m.needsUpdate = true
    }
    m.map = getTexture(d, 'diff', quality, repeat, refresh)
    m.normalMap = getTexture(d, 'nor', quality, repeat, refresh)
    m.roughnessMap = getTexture(d, 'arm', quality, repeat, refresh)
    m.normalScale.set(1.2, 1.2)
    m.aoMap = null
    m.metalnessMap = d.metalness > 0 ? m.roughnessMap : null
    m.roughness = 1
  }
  matCache.set(key, m)
  return m
}

/** Free GPU memory for textures and materials, e.g. when the quality setting changes. */
export function disposeMaterialCaches() {
  for (const t of texCache.values()) t.dispose()
  for (const m of matCache.values()) m.dispose()
  texCache.clear()
  matCache.clear()
}

/** Surface response by material family: sealed wood and painted board catch a soft sheen, fabric a soft rim, metal is left to the environment. */
function applyFinish(m: THREE.MeshPhysicalMaterial, d: MaterialDef) {
  switch (d.group) {
    case 'wood':
      m.clearcoat = 0.22
      m.clearcoatRoughness = 0.5
      break
    case 'paint':
      m.clearcoat = 0.35
      m.clearcoatRoughness = 0.35
      break
    case 'floor':
    case 'tile':
      m.clearcoat = 0.12
      m.clearcoatRoughness = 0.6
      break
    case 'fabric':
      m.sheen = 0.8
      m.sheenRoughness = 0.6
      m.sheenColor = new THREE.Color('#ffffff')
      break
    default:
      break
  }
}

const plain = new Map<string, THREE.MeshPhysicalMaterial>()
/** Untextured utility material (hardware, glass, appliances). */
export function plainMaterial(
  color: string,
  opts: { roughness?: number; metalness?: number; opacity?: number; emissive?: string } = {},
) {
  const key = JSON.stringify([color, opts])
  let m = plain.get(key)
  if (!m) {
    m = new THREE.MeshPhysicalMaterial({
      color,
      roughness: opts.roughness ?? 0.6,
      metalness: opts.metalness ?? 0,
      transparent: opts.opacity !== undefined && opts.opacity < 1,
      opacity: opts.opacity ?? 1,
      emissive: opts.emissive ?? '#000000',
    })
    // Glass and polished metal pick up crisp reflections, plain painted plastic stays matte.
    if (opts.opacity !== undefined && opts.opacity < 1) {
      m.clearcoat = 1
      m.clearcoatRoughness = 0.05
      m.ior = 1.5
    } else if ((opts.metalness ?? 0) > 0.5) {
      m.envMapIntensity = 1.3
    }
    plain.set(key, m)
  }
  return m
}
