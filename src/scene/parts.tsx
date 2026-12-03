import { memo, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { catalog } from '@/data/catalog'
import { useUI } from '@/store/ui'
import type { PlacedItem } from '@/lib/types'
import { boxGeo, extrusionGeo, slabWithCutouts } from './geo'
import { drawerFronts } from './drawers'
import { getMaterial, plainMaterial } from './materials'
import { WithPartModel } from './PartModel'

type V3 = [number, number, number]

/** A box mesh with real-world UVs. Geometry is created per size and disposed on unmount. */
function B({ s, p = [0, 0, 0], m, cast = true }: { s: V3; p?: V3; m: THREE.Material; cast?: boolean }) {
  const [sx, sy, sz] = s
  const geo = useMemo(() => boxGeo(Math.max(sx, 0.5), Math.max(sy, 0.5), Math.max(sz, 0.5)), [sx, sy, sz])
  useEffect(() => () => geo.dispose(), [geo])
  return <mesh geometry={geo} material={m} position={p} castShadow={cast} receiveShadow />
}

function Cyl({ r, h, p, m, rot }: { r: number; h: number; p: V3; m: THREE.Material; rot?: V3 }) {
  return (
    <mesh position={p} rotation={rot} material={m} castShadow>
      <cylinderGeometry args={[r, r, h, 20]} />
    </mesh>
  )
}

function useSlot(item: Pick<PlacedItem, 'materials' | 'partId'>, slot: string): THREE.Material {
  const quality = useUI((s) => s.settings.textureQuality)
  const ref = item.materials[slot]
  return useMemo(() => getMaterial(ref, quality), [ref, quality])
}

const steel = () => plainMaterial('#c7ccd1', { roughness: 0.3, metalness: 0.9 })
const dark = () => plainMaterial('#1f2226', { roughness: 0.45 })

interface Dims {
  w: number
  h: number
  d: number
}

function Cabinet({ item, w, h, d, topSlab = 0 }: Dims & { item: PlacedItem; topSlab?: number }) {
  const body = useSlot(item, 'body')
  const front = useSlot(item, 'front')
  const params = item.partId ? catalog.parts[item.partId]?.render.params : undefined
  const bodyH = h - topSlab
  const n = Math.max(1, Math.ceil(w / 600))
  const dw = w / n
  const doorH = (params?.tall ? Math.min(bodyH, 1000) : bodyH) - 4
  return (
    <group>
      <B s={[w, bodyH, d - 18]} p={[0, -topSlab / 2, -9]} m={body} />
      {Array.from({ length: n }, (_, i) => {
        const x = -w / 2 + dw * (i + 0.5)
        return (
          <group key={i}>
            <B s={[dw - 4, bodyH - 4, 18]} p={[x, -topSlab / 2, d / 2 - 9]} m={front} />
            <B
              s={[10, Math.min(140, doorH * 0.35), 14]}
              p={[
                x + (i % 2 === 0 ? dw / 2 - 30 : -dw / 2 + 30),
                (params?.wall ? -bodyH / 2 + 80 : bodyH / 2 - 100) - topSlab / 2,
                d / 2 + 5,
              ]}
              m={steel()}
              cast={false}
            />
          </group>
        )
      })}
    </group>
  )
}

function Drawers({ item, w, h, d }: Dims & { item: PlacedItem }) {
  const body = useSlot(item, 'body')
  const front = useSlot(item, 'front')
  return (
    <group>
      <B s={[w, h, d - 18]} p={[0, 0, -9]} m={body} />
      {drawerFronts(h).map(([yb, yt], i) => {
        const y = (yb + yt) / 2
        return (
          <group key={i}>
            <B s={[w - 4, yt - yb, 18]} p={[0, y, d / 2 - 9]} m={front} />
            <B s={[Math.min(190, w * 0.5), 12, 14]} p={[0, y, d / 2 + 7]} m={steel()} cast={false} />
          </group>
        )
      })}
    </group>
  )
}

function Slab({ item, w, h, d, slot, y = 0 }: Dims & { item: PlacedItem; slot: string; y?: number }) {
  const m = useSlot(item, slot)
  const cut = item.cutouts?.length ? item.cutouts : undefined
  const geo = useMemo(
    () => (cut ? slabWithCutouts({ x: w, y: h, z: d }, cut) : boxGeo(w, h, d)),
    [cut, w, h, d],
  )
  useEffect(() => () => geo.dispose(), [geo])
  return <mesh geometry={geo} material={m} position={[0, y, 0]} castShadow receiveShadow />
}

function Burners({ y, w, d, r }: { y: number; w: number; d: number; r: number }) {
  return (
    <>
      {[-1, 1].map((s) => (
        <group key={s}>
          <Cyl r={r} h={6} p={[s * w * 0.22, y, -d * 0.1]} m={steel()} />
          <Cyl r={r * 0.45} h={10} p={[s * w * 0.22, y + 4, -d * 0.1]} m={dark()} />
        </group>
      ))}
    </>
  )
}

function Bed({ item, w, h, d }: Dims & { item: PlacedItem }) {
  const body = useSlot(item, 'body')
  const mattress = useSlot(item, 'mattress')
  const mH = 150
  const frameH = h - mH - 18
  return (
    <group>
      <B s={[w, mH, d]} p={[0, h / 2 - mH / 2, 0]} m={mattress} />
      <B s={[w, 18, d]} p={[0, h / 2 - mH - 9, 0]} m={body} />
      {[-1, 1].map((s) => (
        <group key={s}>
          <B s={[12, frameH, d]} p={[s * (w / 2 - 6), -h / 2 + frameH / 2, 0]} m={body} />
          <B s={[w - 24, frameH, 12]} p={[0, -h / 2 + frameH / 2, s * (d / 2 - 6)]} m={body} />
        </group>
      ))}
    </group>
  )
}

function Template({ item }: { item: PlacedItem }) {
  const part = item.partId ? catalog.parts[item.partId] : undefined
  const { x: w, y: h, z: d } = item.size
  const body = useSlot(item, 'body')
  const front = useSlot(item, 'front')
  const topMat = useSlot(item, 'top')
  const cushion = useSlot(item, 'cushion')
  const colour = (part?.render.params?.color as string | undefined) ?? '#888'

  if (item.kind === 'extrusion' && item.polygon) return <Extrusion item={item} />
  if (item.kind === 'box') return <Slab item={item} w={w} h={h} d={d} slot="body" />

  switch (part?.render.template) {
    case 'cabinet':
      return <Cabinet item={item} w={w} h={h} d={d} />
    case 'drawers':
      return <Drawers item={item} w={w} h={h} d={d} />
    case 'shelf':
      return (
        <group>
          <B s={[w, h, d]} m={body} />
          {[-1, 1].map((s) => (
            <B key={s} s={[12, 90, Math.min(d, 120)]} p={[s * (w / 2 - 60), -h / 2 - 45, 0]} m={steel()} />
          ))}
        </group>
      )
    case 'worktop':
      return <Slab item={item} w={w} h={h} d={d} slot="body" />
    case 'sink':
      return (
        <group>
          <Cabinet item={item} w={w} h={h} d={d} topSlab={38} />
          <B s={[w, 38, d]} p={[0, h / 2 - 19, 0]} m={topMat} />
          {/* Basin only, set forward: the Tap part snaps onto the deck behind it (its "tap" snap point). */}
          <B s={[w * 0.68, 8, d * 0.56]} p={[0, h / 2 + 3, d * 0.06]} m={steel()} cast={false} />
          <B
            s={[w * 0.6, 4, d * 0.46]}
            p={[0, h / 2 + 7, d * 0.06]}
            m={plainMaterial('#9aa0a6', { roughness: 0.25, metalness: 0.9 })}
            cast={false}
          />
        </group>
      )
    case 'hob':
      return (
        <group>
          <Cabinet item={item} w={w} h={h} d={d} topSlab={38} />
          <B s={[w, 38, d]} p={[0, h / 2 - 19, 0]} m={topMat} />
          <B s={[w * 0.78, 5, d * 0.74]} p={[0, h / 2 + 2, 0]} m={dark()} cast={false} />
          <Burners y={h / 2 + 7} w={w * 0.78} d={d * 0.74} r={Math.min(w, d) * 0.12} />
        </group>
      )
    case 'hobtop':
      return (
        <group>
          <B s={[w, h, d]} m={dark()} />
          <Burners y={h / 2 + 3} w={w} d={d} r={Math.min(w, d) * 0.15} />
        </group>
      )
    case 'fridge':
      return (
        <group>
          <B s={[w, h, d - 40]} p={[0, 0, -20]} m={body} />
          <B s={[w - 30, h - 40, 40]} p={[0, 0, d / 2 - 20]} m={front} />
          <B s={[12, h * 0.4, 18]} p={[w / 2 - 50, 0, d / 2 + 8]} m={steel()} cast={false} />
        </group>
      )
    case 'bench':
      return (
        <group>
          <B s={[w, h - 60, d]} p={[0, -30, 0]} m={body} />
          <B s={[w - 16, 60, d - 16]} p={[0, h / 2 - 30, 0]} m={cushion} />
        </group>
      )
    case 'tank':
      return (
        <group>
          <B s={[w, h, d]} m={plainMaterial(colour, { roughness: 0.5 })} />
          <Cyl r={22} h={50} p={[w / 2 - 50, h / 2 + 25, 0]} m={dark()} />
        </group>
      )
    case 'battery':
      return (
        <group>
          <B s={[w, h, d]} m={plainMaterial('#2a3b4d', { roughness: 0.5 })} />
          <Cyl r={11} h={14} p={[-w / 3, h / 2 + 7, 0]} m={plainMaterial('#c0392b')} />
          <Cyl r={11} h={14} p={[w / 3, h / 2 + 7, 0]} m={dark()} />
        </group>
      )
    case 'inverter':
      return (
        <group>
          <B s={[w, h, d]} m={plainMaterial('#6d7a85', { roughness: 0.4, metalness: 0.6 })} />
          <B s={[w * 0.8, 4, d * 0.9]} p={[0, h / 2 + 2, 0]} m={dark()} cast={false} />
          <B
            s={[14, 14, 4]}
            p={[w / 2 - 30, 0, d / 2 + 2]}
            m={plainMaterial('#3ddc84', { emissive: '#3ddc84' })}
            cast={false}
          />
        </group>
      )
    case 'fusebox':
      return (
        <group>
          <B s={[w, h, d]} m={plainMaterial('#e8e8e6', { roughness: 0.5 })} />
          <B s={[w * 0.85, h * 0.6, 4]} p={[0, 0, d / 2 + 2]} m={dark()} cast={false} />
        </group>
      )
    case 'tap':
      return (
        <group>
          <Cyl r={w / 2} h={h * 0.7} p={[0, -h / 2 + h * 0.35, 0]} m={steel()} />
          <B s={[w * 0.5, w * 0.5, d]} p={[0, h * 0.2, d / 2 - w / 4]} m={steel()} />
        </group>
      )
    case 'window':
      return (
        <group>
          <B s={[w, 30, d]} p={[0, h / 2 - 15, 0]} m={body} />
          <B s={[w, 30, d]} p={[0, -h / 2 + 15, 0]} m={body} />
          <B s={[30, h - 60, d]} p={[-w / 2 + 15, 0, 0]} m={body} />
          <B s={[30, h - 60, d]} p={[w / 2 - 15, 0, 0]} m={body} />
          <B
            s={[w - 60, h - 60, 6]}
            m={plainMaterial('#a8c4d6', { roughness: 0.05, metalness: 0.1, opacity: 0.35 })}
            cast={false}
          />
        </group>
      )
    case 'vent':
      return (
        <group>
          <B s={[w, 12, d]} p={[0, -h / 2 + 6, 0]} m={plainMaterial('#f2f2f0')} />
          <B
            s={[w * 0.78, h - 12, d * 0.78]}
            p={[0, 6, 0]}
            m={plainMaterial('#fafaf8', { roughness: 0.4 })}
          />
        </group>
      )
    case 'bed':
      return <Bed item={item} w={w} h={h} d={d} />
    default:
      return <B s={[w, h, d]} m={body} />
  }
}

function Extrusion({ item }: { item: PlacedItem }) {
  const m = useSlot(item, 'body')
  const geo = useMemo(
    () => extrusionGeo(item.polygon as [number, number][], item.size.y),
    [item.polygon, item.size.y],
  )
  useEffect(() => () => geo.dispose(), [geo])
  return <mesh geometry={geo} material={m} castShadow receiveShadow />
}

/** The part's modelled GLB when it has one (procedural template while loading or if it fails). */
function Body({ item }: { item: PlacedItem }) {
  return <WithPartModel item={item} fallback={<Template item={item} />} />
}

export const ItemBody = memo(Body, (a, b) => a.item === b.item)
