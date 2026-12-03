import { useEffect, useMemo, useRef } from 'react'
import * as THREE from 'three'
import { Environment, Lightformer } from '@react-three/drei'
import { useUI } from '@/store/ui'
import type { LightingPreset } from '@/store/ui'
import { catalog } from '@/data/catalog'
import { useProject } from '@/store/project'

interface Preset {
  /** Sky gradient used for reflections and ambient light: zenith, horizon, ground bounce. */
  sky: [string, string, string]
  background: string
  exposure: number
  env: number
  envColour: string
  sun: { colour: string; intensity: number; pos: [number, number, number] }
  ambient: number
  leds: boolean
}

export const PRESETS: Record<LightingPreset, Preset> = {
  day: {
    sky: ['#4a82c4', '#e9e3d6', '#5d5346'],
    background: '#dfe6ec',
    exposure: 0.92,
    env: 1.0,
    envColour: '#ffffff',
    sun: { colour: '#fff1dc', intensity: 2.3, pos: [4.2, 5.2, -1.2] },
    ambient: 0.35,
    leds: false,
  },
  evening: {
    sky: ['#2f3d66', '#ff9a5c', '#3b2a2a'],
    background: '#2b2f3d',
    exposure: 0.9,
    env: 0.35,
    envColour: '#ffb98a',
    sun: { colour: '#ff9d57', intensity: 1.1, pos: [-5, 2.4, 3] },
    ambient: 0.12,
    leds: false,
  },
  leds: {
    sky: ['#0d1020', '#222a44', '#101015'],
    background: '#15171d',
    exposure: 1.1,
    env: 0.12,
    envColour: '#c4cbe8',
    sun: { colour: '#ffffff', intensity: 0, pos: [0, 5, 0] },
    ambient: 0.1,
    leds: true,
  },
}

export const backgroundFor = (p: LightingPreset) => PRESETS[p].background

/** Directional sun aimed at the middle of the van, cab included, with a shadow frustum fitted to it. */
function Sun({ preset, length, shadows }: { preset: Preset; length: number; shadows: boolean }) {
  const ref = useRef<THREE.DirectionalLight>(null)
  const target = useMemo(() => new THREE.Object3D(), [])
  const [dx, dy, dz] = preset.sun.pos
  // The cab adds about 2.6 m ahead of the load area and the rear bumper about 0.1 m behind it.
  const mid = length / 2 + 1.25
  useEffect(() => {
    target.position.set(0, 0.8, mid)
    target.updateMatrixWorld()
    if (ref.current) ref.current.shadow.needsUpdate = true
  }, [target, mid])
  return (
    <>
      <primitive object={target} />
      <directionalLight
        ref={ref}
        target={target}
        color={preset.sun.colour}
        intensity={preset.sun.intensity}
        position={[dx, dy, mid + dz]}
        castShadow={shadows}
        shadow-mapSize={[4096, 4096]}
        shadow-bias={-0.0003}
        shadow-normalBias={0.015}
        shadow-radius={3}
        shadow-camera-left={-4.6}
        shadow-camera-right={4.6}
        shadow-camera-top={4.6}
        shadow-camera-bottom={-4.6}
        shadow-camera-near={0.5}
        shadow-camera-far={24}
      />
    </>
  )
}

/** Vertical sky gradient painted on the inside of a sphere, rendered into the environment map. */
function SkyDome({ colours }: { colours: [string, string, string] }) {
  const mat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        uniforms: {
          top: { value: new THREE.Color(colours[0]) },
          mid: { value: new THREE.Color(colours[1]) },
          bottom: { value: new THREE.Color(colours[2]) },
        },
        vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
        fragmentShader: `uniform vec3 top; uniform vec3 mid; uniform vec3 bottom; varying vec3 vDir;
          void main(){
            float h = vDir.y;
            vec3 c = h > 0.0 ? mix(mid, top, pow(clamp(h, 0.0, 1.0), 0.55)) : mix(mid, bottom, pow(clamp(-h, 0.0, 1.0), 0.45));
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    [colours],
  )
  useEffect(() => () => mat.dispose(), [mat])
  return (
    <mesh material={mat} scale={60}>
      <sphereGeometry args={[1, 32, 16]} />
    </mesh>
  )
}

export function Lights() {
  const lighting = useUI((s) => s.settings.lighting)
  const shadows = useUI((s) => s.settings.shadows)
  const vanId = useProject((p) => p.vanId)
  const van = catalog.vans[vanId]
  const L = (van?.dimensions.lengthMm ?? 4300) / 1000
  const P = PRESETS[lighting]
  const ledZs = [0.18, 0.4, 0.62, 0.84].map((f) => f * L)
  return (
    <>
      <color attach="background" args={[P.background]} />
      <ambientLight intensity={P.ambient} />
      <Environment resolution={256} environmentIntensity={P.env} background={false} key={lighting}>
        <SkyDome colours={P.sky} />
        {/* A big soft box overhead, a small hard "sun" and two window-ish side panels give metals and varnish something to reflect. */}
        <Lightformer
          form="rect"
          intensity={1.4}
          color={P.envColour}
          position={[0, 7, 2]}
          rotation-x={Math.PI / 2}
          scale={[16, 16, 1]}
        />
        {P.sun.intensity > 0 && (
          <Lightformer
            form="circle"
            intensity={P.sun.intensity * 6}
            color={P.sun.colour}
            position={[P.sun.pos[0] * 2, P.sun.pos[1] * 2, P.sun.pos[2] * 2]}
            scale={4}
            target={[0, 0, 0]}
          />
        )}
        <Lightformer
          form="rect"
          intensity={0.9}
          color={P.envColour}
          position={[-7, 3, 2]}
          rotation-y={Math.PI / 2}
          scale={[10, 4, 1]}
        />
        <Lightformer
          form="rect"
          intensity={0.9}
          color={P.envColour}
          position={[7, 3, 2]}
          rotation-y={-Math.PI / 2}
          scale={[10, 4, 1]}
        />
      </Environment>
      {P.sun.intensity > 0 && <Sun preset={P} length={L} shadows={shadows} />}
      {P.leds &&
        ledZs.map((z) => (
          <pointLight
            key={z}
            color="#ffd29a"
            intensity={2.6}
            distance={3.4}
            decay={1.6}
            position={[0, 1.8, z]}
          />
        ))}
      {lighting === 'evening' && (
        <pointLight color="#ffc78a" intensity={1.6} distance={4} decay={1.6} position={[0, 1.75, L * 0.5]} />
      )}
    </>
  )
}
