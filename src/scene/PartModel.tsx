import { Component, Suspense, useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import * as THREE from 'three'
import { useGLTF } from '@react-three/drei'
import { catalog } from '@/data/catalog'
import { useUI } from '@/store/ui'
import type { PartDef, PlacedItem } from '@/lib/types'
import { getMaterial, plainMaterial } from './materials'
import { buildEntryGeometry, modelUrlForItem, prepareModel } from './partModel'
import type { PreparedModel } from './partModel'

// Draws a part from its Blender-made GLB (see partModel.ts for how resizing works). The procedural
// template is the fallback while the file loads, if it fails, and whenever the model cannot show what
// the item needs (cutouts in a worktop).

const prepared = new WeakMap<THREE.Object3D, PreparedModel>()
const warned = new Set<string>()

function usePrepared(url: string, part: PartDef): PreparedModel {
  const gltf = useGLTF(url)
  let p = prepared.get(gltf.scene)
  if (!p) {
    p = prepareModel(gltf.scene, {
      x: part.dims.x.default,
      y: part.dims.y.default,
      z: part.dims.z.default,
    })
    prepared.set(gltf.scene, p)
  }
  return p
}

function ModelMeshes({ item, part, url }: { item: PlacedItem; part: PartDef; url: string }) {
  const model = usePrepared(url, part)
  const quality = useUI((s) => s.settings.textureQuality)
  const { x, y, z } = item.size
  const geos = useMemo(
    () => model.entries.map((e) => buildEntryGeometry(model, e, { x, y, z })),
    [model, x, y, z],
  )
  useEffect(() => () => geos.forEach((g) => g.dispose()), [geos])
  const tint = part.render.params?.color
  const mats = useMemo(
    () =>
      model.entries.map((e) => {
        if (!e.slot) return e.material
        if (e.slot === 'tint')
          return typeof tint === 'string' ? plainMaterial(tint, { roughness: 0.55 }) : e.material
        return getMaterial(item.materials[e.slot], quality)
      }),
    [model, item.materials, quality, tint],
  )
  return (
    <group name="part-model">
      {model.entries.map((e, i) => (
        <mesh
          key={e.name + i}
          name={e.name}
          geometry={geos[i]}
          material={mats[i]}
          castShadow={!e.transparent}
          receiveShadow
        />
      ))}
    </group>
  )
}

class ModelBoundary extends Component<
  { url: string; fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    if (warned.has(this.props.url)) return
    warned.add(this.props.url)
    console.warn(`Part model ${this.props.url} failed to load, drawing the simple shape instead.`, err)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** The part's GLB with the procedural template as the loading and error fallback. */
export function WithPartModel({ item, fallback }: { item: PlacedItem; fallback: ReactNode }) {
  const enabled = useUI((s) => s.settings.detailedModels)
  const url = modelUrlForItem(item, catalog.parts, enabled)
  const part = item.partId ? catalog.parts[item.partId] : undefined
  if (!url || !part) return <>{fallback}</>
  return (
    <ModelBoundary key={url} url={url} fallback={fallback}>
      <Suspense fallback={fallback}>
        <ModelMeshes item={item} part={part} url={url} />
      </Suspense>
    </ModelBoundary>
  )
}
