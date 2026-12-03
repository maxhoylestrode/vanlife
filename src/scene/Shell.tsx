import { Component, Suspense, useEffect, useMemo } from 'react'
import type { ReactNode } from 'react'
import * as THREE from 'three'
import { useGLTF } from '@react-three/drei'
import { catalog } from '@/data/catalog'
import { useProject } from '@/store/project'
import { useUI } from '@/store/ui'
import type { SurfaceId, SurfaceLayer, VanModel } from '@/lib/types'
import { getMaterial, plainMaterial } from './materials'
import { buildShellGeometries, SHELL_NODES } from './shellGeo'
import { resolveAssetUrl } from './partModel'
import { exteriorMeshFlags } from './exterior'

export const noRaycast = () => null

/** Ground level in millimetres (the finished floor is y = 0). */
const GROUND_Y = -620

const DEFAULT_FINISH: Record<SurfaceId, string> = {
  floor: '#6c7075',
  wall_left: '#d4d6d8',
  wall_right: '#d4d6d8',
  roof: '#dcdedf',
  bulkhead: '#c4c7ca',
  rear_doors: '#c4c7ca',
}

/** The layer that is visible on a surface: the top lining/flooring, else insulation if that is all there is. */
export function visibleLayer(layers: SurfaceLayer[] | undefined): SurfaceLayer | undefined {
  if (!layers?.length) return undefined
  return [...layers].reverse().find((l) => l.kind !== 'insulation') ?? layers[layers.length - 1]
}

function useSurfaceMaterial(surface: SurfaceId, side: THREE.Side): THREE.Material {
  const layers = useProject((p) => p.surfaces[surface]?.layers)
  const quality = useUI((s) => s.settings.textureQuality)
  const layer = visibleLayer(layers)
  return useMemo(() => {
    if (layer) return getMaterial({ id: layer.materialId, tint: layer.tint }, quality, side)
    const m = plainMaterial(DEFAULT_FINISH[surface], { roughness: 0.75 }).clone()
    m.side = side
    return m
  }, [layer, quality, side, surface])
}

function SurfaceMesh({
  surface,
  geometry,
  side,
}: {
  surface: SurfaceId
  geometry: THREE.BufferGeometry
  side: THREE.Side
}) {
  const material = useSurfaceMaterial(surface, side)
  return <mesh geometry={geometry} material={material} name={surface} userData={{ surface }} receiveShadow />
}

class GltfBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    console.warn('Van shell glTF failed to load, using the procedural shell instead.', err)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/** glTF shell: node names follow docs/van-shell-spec.md. Units are metres in the file, millimetres here. */
function GltfShell({ url }: { url: string }) {
  const gltf = useGLTF(url)
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene])
  const quality = useUI((s) => s.settings.textureQuality)
  const layersByNode = useProject((p) => p.surfaces)
  const cutaway = useUI((s) => s.settings.cutaway)
  useEffect(() => {
    // Same free cutaway as the procedural shell: needs outward-facing normals (see docs/van-shell-spec.md).
    const side = cutaway ? THREE.BackSide : THREE.DoubleSide
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      const name = mesh.name.toLowerCase()
      if ((SHELL_NODES as readonly string[]).includes(name)) {
        const surface = name as SurfaceId
        const layer = visibleLayer(layersByNode[surface]?.layers)
        mesh.material = layer
          ? getMaterial({ id: layer.materialId, tint: layer.tint }, quality, side)
          : Object.assign(plainMaterial(DEFAULT_FINISH[surface], { roughness: 0.75 }).clone(), { side })
        mesh.userData.surface = surface
        mesh.receiveShadow = true
      } else if (name.startsWith('arch_')) {
        mesh.material = plainMaterial('#8a8f95', { roughness: 0.7 })
        mesh.userData.surface = 'arch'
        mesh.userData.side = name.endsWith('left') ? 'left' : 'right'
      } else {
        // Decoration (ribs, seals, trims): drawn with its authored material, never picked.
        mesh.raycast = noRaycast
        mesh.receiveShadow = true
      }
    })
  }, [scene, layersByNode, quality, cutaway])
  return <primitive object={scene} scale={1000} />
}

function ProceduralShell({ van }: { van: VanModel }) {
  const cutaway = useUI((s) => s.settings.cutaway)
  const geos = useMemo(() => buildShellGeometries(van), [van])
  useEffect(
    () => () => {
      Object.values(geos.surfaces).forEach((g) => g.dispose())
      geos.arches.forEach((a) => a.geometry.dispose())
      geos.ribs?.dispose()
      geos.doorAperture.geometry.dispose()
    },
    [geos],
  )
  const side = cutaway ? THREE.BackSide : THREE.DoubleSide
  const arch = plainMaterial('#8d9298', { roughness: 0.7 })
  const rib = plainMaterial('#b8bcc0', { roughness: 0.6 })
  const door = plainMaterial('#e0a93b', { opacity: 0.22, roughness: 1 })
  return (
    <group>
      {SHELL_NODES.map((n) => (
        <SurfaceMesh key={n} surface={n} geometry={geos.surfaces[n]} side={side} />
      ))}
      {geos.arches.map((a) => (
        <mesh
          key={a.side}
          name={`arch_${a.side}`}
          geometry={a.geometry}
          material={arch}
          position={a.centre}
          userData={{ surface: 'arch', side: a.side }}
          castShadow
          receiveShadow
        />
      ))}
      {geos.ribs && (
        <mesh name="ribs" geometry={geos.ribs} material={rib} raycast={noRaycast} receiveShadow />
      )}
      <mesh
        name="side_door_aperture"
        geometry={geos.doorAperture.geometry}
        material={door}
        position={geos.doorAperture.position}
        rotation={[0, geos.doorAperture.rotationY, 0]}
        raycast={noRaycast}
      />
    </group>
  )
}

let fadeTex: THREE.CanvasTexture | null = null
/** Radial alpha so the ground dissolves into the background instead of ending in a hard horizon line. */
function groundFade(): THREE.Texture {
  if (fadeTex) return fadeTex
  const c = document.createElement('canvas')
  c.width = c.height = 256
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const grad = g.createRadialGradient(128, 128, 0, 128, 128, 128)
  grad.addColorStop(0, '#fff')
  grad.addColorStop(0.3, '#fff')
  grad.addColorStop(0.6, '#888')
  grad.addColorStop(1, '#000')
  g.fillStyle = grad
  g.fillRect(0, 0, 256, 256)
  fadeTex = new THREE.CanvasTexture(c)
  return fadeTex
}

/** Ground plane with a soft edge. Decorative only, never picked. */
function Ground({ van }: { van: VanModel }) {
  return (
    <mesh
      position={[0, GROUND_Y - 1, van.dimensions.lengthMm / 2]}
      rotation={[-Math.PI / 2, 0, 0]}
      receiveShadow
      raycast={noRaycast}
    >
      <planeGeometry args={[40000, 40000]} />
      <meshStandardMaterial color="#e6e3dc" roughness={1} alphaMap={groundFade()} transparent />
    </mesh>
  )
}

/** Simple cab box and cylinder wheels: drawn when the van has no exterior model, while it loads or if it fails. */
function ProceduralExterior({ van }: { van: VanModel }) {
  const L = van.dimensions.lengthMm
  const body = plainMaterial('#4b5057', { roughness: 0.5, metalness: 0.2 })
  const tyre = plainMaterial('#1d1f22', { roughness: 0.9 })
  const glass = plainMaterial('#9fb7c9', { roughness: 0.15, metalness: 0.1, opacity: 0.55 })
  const axleZ = van.wheelArches[0] ? van.wheelArches[0].zStart + van.wheelArches[0].length / 2 : 1600
  const half = van.dimensions.widthMaxMm / 2
  return (
    <group name="van-exterior-simple">
      {/* Starts a little ahead of the bulkhead so its shadow does not fight with the bulkhead surface. */}
      <mesh position={[0, 380, L + 960]} material={body} raycast={noRaycast} castShadow>
        <boxGeometry args={[half * 2 + 80, 1900, 1800]} />
      </mesh>
      <mesh position={[0, 1180, L + 1800]} rotation={[0.45, 0, 0]} material={glass} raycast={noRaycast}>
        <boxGeometry args={[half * 2 - 120, 700, 30]} />
      </mesh>
      {[-1, 1].flatMap((s) =>
        [axleZ, axleZ + van.dimensions.wheelbaseMm].map((z) => (
          <mesh
            key={`${s}-${z}`}
            position={[s * (half + 150), GROUND_Y + 390, z]}
            rotation={[0, 0, Math.PI / 2]}
            material={tyre}
            raycast={noRaycast}
            castShadow
          >
            <cylinderGeometry args={[390, 390, 250, 24]} />
          </mesh>
        )),
      )}
    </group>
  )
}

class ExteriorBoundary extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch(err: unknown) {
    console.warn('Van exterior glTF failed to load, drawing simple shapes instead.', err)
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children
  }
}

/**
 * Modelled exterior: cab ahead of the bulkhead, wheels, bumpers, lights and trim, in the shell's axes
 * (metres in the file). Never picked. `cargo_*` meshes sit on the outside of the load-area walls and are
 * hidden with the cutaway, see exteriorMeshFlags.
 */
function GltfExterior({ url }: { url: string }) {
  const gltf = useGLTF(url)
  const scene = useMemo(() => gltf.scene.clone(true), [gltf.scene])
  const cutaway = useUI((s) => s.settings.cutaway)
  useEffect(() => {
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh
      if (!mesh.isMesh) return
      const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
      const flags = exteriorMeshFlags(
        mesh.name,
        mats.some((m) => m.transparent),
        cutaway,
      )
      mesh.raycast = noRaycast
      mesh.visible = flags.visible
      mesh.castShadow = flags.castShadow
      mesh.receiveShadow = flags.receiveShadow
    })
  }, [scene, cutaway])
  return <primitive object={scene} scale={1000} name="van-exterior" />
}

/** Cab, wheels and ground so the van reads as a van from outside. Decorative only, never picked. */
function VanContext({ van }: { van: VanModel }) {
  const simple = <ProceduralExterior van={van} />
  return (
    <group>
      <Ground van={van} />
      {van.exteriorGltf ? (
        <ExteriorBoundary fallback={simple}>
          <Suspense fallback={simple}>
            <GltfExterior url={resolveAssetUrl(van.exteriorGltf)} />
          </Suspense>
        </ExteriorBoundary>
      ) : (
        simple
      )}
    </group>
  )
}

export function Shell() {
  const vanId = useProject((p) => p.vanId)
  const van = catalog.vans[vanId] ?? Object.values(catalog.vans)[0]
  if (!van) return null
  const procedural = <ProceduralShell van={van} />
  return (
    <group>
      {van.shellGltf ? (
        <GltfBoundary fallback={procedural}>
          <Suspense fallback={procedural}>
            <GltfShell url={resolveAssetUrl(van.shellGltf)} />
          </Suspense>
        </GltfBoundary>
      ) : (
        procedural
      )}
      <VanContext van={van} />
    </group>
  )
}
