import { Environment, Lightformer } from '@react-three/drei'
import { useUI } from '@/store/ui'
import type { LightingPreset } from '@/store/ui'
import { catalog } from '@/data/catalog'
import { useProject } from '@/store/project'

interface Preset {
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
    background: '#dfe6ec',
    exposure: 1.0,
    env: 1.15,
    envColour: '#ffffff',
    sun: { colour: '#fff4e0', intensity: 2.4, pos: [3, 7, -2] },
    ambient: 0.35,
    leds: false,
  },
  evening: {
    background: '#2b2f3d',
    exposure: 0.9,
    env: 0.35,
    envColour: '#ffb98a',
    sun: { colour: '#ff9d57', intensity: 1.1, pos: [-5, 2.4, 3] },
    ambient: 0.12,
    leds: false,
  },
  leds: {
    background: '#15171d',
    exposure: 1.1,
    env: 0.12,
    envColour: '#8aa0ff',
    sun: { colour: '#ffffff', intensity: 0, pos: [0, 5, 0] },
    ambient: 0.1,
    leds: true,
  },
}

export const backgroundFor = (p: LightingPreset) => PRESETS[p].background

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
      <Environment resolution={128} environmentIntensity={P.env} background={false}>
        <Lightformer
          form="rect"
          intensity={2.2}
          color={P.envColour}
          position={[0, 6, 2]}
          rotation-x={Math.PI / 2}
          scale={[14, 14, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.2}
          color={P.envColour}
          position={[-6, 3, 2]}
          rotation-y={Math.PI / 2}
          scale={[10, 5, 1]}
        />
        <Lightformer
          form="rect"
          intensity={1.2}
          color={P.envColour}
          position={[6, 3, 2]}
          rotation-y={-Math.PI / 2}
          scale={[10, 5, 1]}
        />
        <Lightformer
          form="rect"
          intensity={0.8}
          color={P.envColour}
          position={[0, 3, -7]}
          scale={[10, 5, 1]}
        />
      </Environment>
      {P.sun.intensity > 0 && (
        <directionalLight
          color={P.sun.colour}
          intensity={P.sun.intensity}
          position={P.sun.pos}
          target-position={[0, 0, L / 2]}
          castShadow={shadows}
          shadow-mapSize={[2048, 2048]}
          shadow-bias={-0.0004}
          shadow-normalBias={0.02}
          shadow-radius={5}
          shadow-camera-left={-4}
          shadow-camera-right={4}
          shadow-camera-top={4}
          shadow-camera-bottom={-4}
          shadow-camera-near={0.5}
          shadow-camera-far={20}
        />
      )}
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
