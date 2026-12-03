import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { OrbitControls, OrthographicCamera, PerspectiveCamera } from '@react-three/drei'
import { catalog } from '@/data/catalog'
import { getProject, useProject } from '@/store/project'
import { useUI } from '@/store/ui'
import { archBoxes, halfWidthMin } from '@/lib/shell'
import { itemAABB } from '@/lib/geometry'

const EYE_HEIGHT_MM = 1650
const RADIUS_MM = 230

function useVan() {
  const vanId = useProject((p) => p.vanId)
  return catalog.vans[vanId] ?? Object.values(catalog.vans)[0]
}

/** Fit the orthographic view to the van whenever it is (re)created or the viewport resizes. */
function useOrthoFit(lengthM: number, along: 'z' | 'both') {
  const { camera, size, invalidate } = useThree()
  useEffect(() => {
    const cam = camera as THREE.OrthographicCamera
    if (!cam.isOrthographicCamera) return
    cam.zoom = Math.min(size.height / (lengthM * 1.5), along === 'both' ? size.width / 3.2 : size.width / (lengthM * 1.5))
    cam.updateProjectionMatrix()
    invalidate()
  }, [camera, size.width, size.height, lengthM, along, invalidate])
}

function OrbitRig({ lengthM }: { lengthM: number }) {
  return (
    <>
      <PerspectiveCamera makeDefault position={[3.9, 3.0, -2.9]} fov={48} near={0.05} far={300} />
      <OrbitControls
        makeDefault
        target={[0, 0.85, lengthM / 2]}
        enableDamping
        dampingFactor={0.12}
        minDistance={0.8}
        maxDistance={30}
        maxPolarAngle={Math.PI * 0.495}
        mouseButtons={{ LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN }}
      />
    </>
  )
}

function OrthoRig({ lengthM, mode }: { lengthM: number; mode: 'top' | 'side' }) {
  const top = mode === 'top'
  const cam = useRef<THREE.OrthographicCamera>(null)
  const position = useMemo<[number, number, number]>(() => (top ? [0, 30, lengthM / 2] : [-30, 1, lengthM / 2]), [top, lengthM])
  return (
    <>
      <OrthographicCamera ref={cam} makeDefault position={position} up={top ? [0, 0, 1] : [0, 1, 0]} near={0.1} far={200} zoom={120} />
      <OrbitControls
        makeDefault
        enableRotate={false}
        target={top ? [0, 0, lengthM / 2] : [0, 1, lengthM / 2]}
        enableDamping={false}
        screenSpacePanning
        mouseButtons={{ LEFT: -1 as unknown as THREE.MOUSE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN }}
      />
      <Fit lengthM={lengthM} />
    </>
  )
}

function Fit({ lengthM }: { lengthM: number }) {
  useOrthoFit(lengthM, 'z')
  return null
}

const keys = new Set<string>()

/** First-person walk: WASD or arrows to move, drag to look, collides with the shell and built items. */
function WalkRig() {
  const van = useVan()
  const { camera, gl } = useThree()
  const yaw = useRef(0)
  const pitch = useRef(0)
  const pos = useRef({ x: 0, z: 650 })
  const drag = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const el = gl.domElement
    const down = (e: PointerEvent) => {
      drag.current = { x: e.clientX, y: e.clientY }
      el.setPointerCapture(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      if (!drag.current) return
      yaw.current -= (e.clientX - drag.current.x) * 0.0045
      pitch.current = THREE.MathUtils.clamp(pitch.current - (e.clientY - drag.current.y) * 0.0045, -1.2, 1.2)
      drag.current = { x: e.clientX, y: e.clientY }
    }
    const up = () => (drag.current = null)
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest('input, textarea, select')) return
      keys.add(e.key.toLowerCase())
    }
    const ku = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase())
    el.addEventListener('pointerdown', down)
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    window.addEventListener('keydown', kd)
    window.addEventListener('keyup', ku)
    yaw.current = Math.PI
    return () => {
      el.removeEventListener('pointerdown', down)
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      window.removeEventListener('keydown', kd)
      window.removeEventListener('keyup', ku)
      keys.clear()
    }
  }, [gl])

  useFrame((_, dt) => {
    if (!van) return
    const speed = (keys.has('shift') ? 2.8 : 1.4) * 1000 * Math.min(dt, 0.05)
    const fwd = (keys.has('w') || keys.has('arrowup') ? 1 : 0) - (keys.has('s') || keys.has('arrowdown') ? 1 : 0)
    const strafe = (keys.has('d') ? 1 : 0) - (keys.has('a') ? 1 : 0)
    const turn = (keys.has('arrowleft') ? 1 : 0) - (keys.has('arrowright') ? 1 : 0)
    yaw.current += turn * dt * 1.6
    if (fwd || strafe) {
      // camera forward in world (x, z): yaw 0 looks down -z, yaw PI looks down +z (toward the cab)
      const fx = -Math.sin(yaw.current)
      const fz = -Math.cos(yaw.current)
      const dx = (fx * fwd + -fz * strafe) * speed
      const dz = (fz * fwd + fx * strafe) * speed
      const boxes = getProject().items.filter((i) => !i.hidden && itemAABB(i).min.y < EYE_HEIGHT_MM - 150 && itemAABB(i).max.y > 150).map(itemAABB)
      const arches = archBoxes(van).map((a) => a.box)
      const blocked = (x: number, z: number) => {
        const half = halfWidthMin(van, 100, 1500) - RADIUS_MM
        if (Math.abs(x) > half || z < RADIUS_MM || z > van.dimensions.lengthMm - RADIUS_MM) return true
        return [...boxes, ...arches].some((b) => x > b.min.x - RADIUS_MM && x < b.max.x + RADIUS_MM && z > b.min.z - RADIUS_MM && z < b.max.z + RADIUS_MM)
      }
      if (!blocked(pos.current.x + dx, pos.current.z)) pos.current.x += dx
      if (!blocked(pos.current.x, pos.current.z + dz)) pos.current.z += dz
    }
    camera.position.set(pos.current.x / 1000, EYE_HEIGHT_MM / 1000, pos.current.z / 1000)
    camera.rotation.order = 'YXZ'
    camera.rotation.set(pitch.current, yaw.current, 0)
  })
  return <PerspectiveCamera makeDefault position={[0, EYE_HEIGHT_MM / 1000, 0.65]} fov={72} near={0.03} far={100} />
}

export function CameraRig() {
  const mode = useUI((s) => s.cameraMode)
  const van = useVan()
  const lengthM = (van?.dimensions.lengthMm ?? 4300) / 1000
  if (mode === 'walk') return <WalkRig />
  if (mode === 'top' || mode === 'side') return <OrthoRig key={mode} lengthM={lengthM} mode={mode} />
  return <OrbitRig lengthM={lengthM} />
}
