import { memo, useEffect, useMemo } from 'react'
import * as THREE from 'three'
import { useShallow } from 'zustand/react/shallow'
import { useProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { useInteraction } from '@/tools/state'
import { deg2rad } from '@/lib/geometry'
import type { PlacedItem } from '@/lib/types'
import { ItemBody } from './parts'
import { noRaycast } from './Shell'

function Outline({ item, color, onTop }: { item: PlacedItem; color: string; onTop: boolean }) {
  const geo = useMemo(() => {
    const box = new THREE.BoxGeometry(item.size.x + 2, item.size.y + 2, item.size.z + 2)
    const e = new THREE.EdgesGeometry(box)
    box.dispose()
    return e
  }, [item.size.x, item.size.y, item.size.z])
  useEffect(() => () => geo.dispose(), [geo])
  return (
    <lineSegments geometry={geo} raycast={noRaycast} renderOrder={onTop ? 20 : 5}>
      <lineBasicMaterial color={color} depthTest={!onTop} transparent opacity={onTop ? 1 : 0.85} />
    </lineSegments>
  )
}

const ItemView = memo(function ItemView({ id }: { id: string }) {
  const item = useProject((p) => p.items.find((i) => i.id === id))
  const selected = useUI((s) => s.selection.includes(id))
  const hovered = useUI((s) => s.hoverId === id && s.tool === 'select')
  const accent = useUI((s) => s.settings.brandAccent)
  if (!item || item.hidden) return null
  return (
    <group
      position={[item.position.x, item.position.y, item.position.z]}
      rotation={[0, deg2rad(item.yaw), 0]}
      userData={{ itemId: id }}
    >
      <ItemBody item={item} />
      {selected && <Outline item={item} color={accent} onTop />}
      {hovered && !selected && <Outline item={item} color="#ffffff" onTop={false} />}
      {item.locked && selected && (
        <mesh position={[0, item.size.y / 2 + 40, 0]} raycast={noRaycast}>
          <sphereGeometry args={[18, 12, 12]} />
          <meshBasicMaterial color="#e11d48" />
        </mesh>
      )}
    </group>
  )
})

export function Items() {
  const ids = useProjectStore(useShallow((s) => s.history.present.items.map((i) => i.id)))
  return (
    <group>
      {ids.map((id) => (
        <ItemView key={id} id={id} />
      ))}
    </group>
  )
}

/** Translucent preview of the part being placed. Never picked. */
export function Ghost() {
  const ghost = useInteraction((s) => s.ghost)
  const tool = useUI((s) => s.tool)
  if (!ghost || tool !== 'place') return null
  const { item, valid } = ghost
  return (
    <group
      position={[item.position.x, item.position.y, item.position.z]}
      rotation={[0, deg2rad(item.yaw), 0]}
      userData={{ ignorePick: true }}
    >
      <ItemBody item={item} />
      <mesh raycast={noRaycast} renderOrder={15}>
        <boxGeometry args={[item.size.x + 6, item.size.y + 6, item.size.z + 6]} />
        <meshBasicMaterial
          color={valid ? '#22c55e' : '#ef4444'}
          transparent
          opacity={0.28}
          depthWrite={false}
        />
      </mesh>
    </group>
  )
}
