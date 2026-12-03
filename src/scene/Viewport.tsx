import { Suspense, useEffect, useRef } from 'react'
import * as THREE from 'three'
import { Canvas, useThree } from '@react-three/fiber'
import { PerformanceMonitor, Stats } from '@react-three/drei'
import { EffectComposer, N8AO, ToneMapping } from '@react-three/postprocessing'
import { ToneMappingMode } from 'postprocessing'
import { useUI } from '@/store/ui'
import { useInteraction } from '@/tools/state'
import { Interaction } from '@/tools/Interaction'
import { Shell } from './Shell'
import { Items, Ghost } from './Items'
import { Lights, PRESETS } from './Lights'
import { CameraRig } from './CameraRig'
import {
  DrawPreview,
  PlanLabels,
  PushPullPreview,
  ResizeHandles,
  RulerLayer,
  SelectionMeasure,
  SnapGuides,
  WarningMarkers,
} from './Overlays'

/** Escape hatch for UI code (screenshot, render dialog) that needs the live three.js objects. */
export const viewportApi: {
  three: {
    gl: THREE.WebGLRenderer
    scene: THREE.Scene
    camera: THREE.Camera
    root: THREE.Group
    /** The active camera controls (OrbitControls in orbit and flat views), if any. */
    controls: THREE.EventDispatcher | null
  } | null
  screenshot: () => Promise<Blob | null>
} = {
  three: null,
  screenshot: async () => {
    const t = viewportApi.three
    if (!t) return null
    t.gl.render(t.scene, t.camera)
    return new Promise((res) => t.gl.domElement.toBlob((b) => res(b), 'image/png'))
  },
}

function Bridge({ rootRef }: { rootRef: React.RefObject<THREE.Group | null> }) {
  const { gl, scene, camera, controls } = useThree()
  useEffect(() => {
    if (rootRef.current) viewportApi.three = { gl, scene, camera, root: rootRef.current, controls }
    return () => {
      viewportApi.three = null
    }
  }, [gl, scene, camera, controls, rootRef])
  return null
}

function Exposure() {
  const lighting = useUI((s) => s.settings.lighting)
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    gl.toneMappingExposure = PRESETS[lighting].exposure
  }, [gl, lighting])
  return null
}

function Scene({ rootRef }: { rootRef: React.RefObject<THREE.Group | null> }) {
  const ssao = useUI((s) => s.settings.ssao)
  const showWarn = useUI((s) => s.settings.showWarningMarkers)
  const showDims = useUI((s) => s.settings.showDimensions)
  const mode = useUI((s) => s.cameraMode)
  return (
    <>
      <CameraRig />
      <Lights />
      <Exposure />
      {/* The scene is authored in millimetres; everything visible lives under this scaled root. */}
      <group ref={rootRef} scale={0.001}>
        <Shell />
        <Items />
        <Ghost />
        <SnapGuides />
        <ResizeHandles />
        <PushPullPreview />
        <DrawPreview />
        <RulerLayer />
        {showDims && <SelectionMeasure />}
        {showDims && mode === 'top' && <PlanLabels />}
        {showWarn && <WarningMarkers />}
      </group>
      <Interaction rootRef={rootRef} />
      <Bridge rootRef={rootRef} />
      {ssao && (
        <EffectComposer multisampling={0}>
          <N8AO aoRadius={0.5} intensity={3.2} distanceFalloff={1.2} quality="medium" halfRes />
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      )}
    </>
  )
}

function BoxSelectOverlay() {
  const b = useInteraction((s) => s.boxSelect)
  const accent = useUI((s) => s.settings.brandAccent)
  if (!b) return null
  return (
    <div
      className="pointer-events-none absolute border"
      style={{
        left: Math.min(b.x0, b.x1),
        top: Math.min(b.y0, b.y1),
        width: Math.abs(b.x1 - b.x0),
        height: Math.abs(b.y1 - b.y0),
        borderColor: accent,
        background: `${accent}22`,
      }}
    />
  )
}

export function Viewport() {
  const rootRef = useRef<THREE.Group | null>(null)
  const showStats = useUI((s) => s.settings.showStats)
  const shadows = useUI((s) => s.settings.shadows)
  const ssao = useUI((s) => s.settings.ssao)
  const update = useUI((s) => s.updateSettings)
  return (
    <div className="relative h-full w-full" data-testid="viewport">
      <Canvas
        shadows={shadows ? 'percentage' : false}
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true, antialias: true, powerPreference: 'high-performance' }}
        onContextMenu={(e) => e.preventDefault()}
        onCreated={({ gl }) => {
          gl.toneMapping = THREE.ACESFilmicToneMapping
        }}
      >
        <PerformanceMonitor
          flipflops={2}
          onFallback={() => {
            // Two consecutive slow stretches: drop the expensive stuff rather than stutter.
            if (ssao) {
              update({ ssao: false })
              useUI.getState().showToast('Frame rate dropped, ambient occlusion switched off')
            }
          }}
        />
        <Suspense fallback={null}>
          <Scene rootRef={rootRef} />
        </Suspense>
        {showStats && <Stats />}
      </Canvas>
      <BoxSelectOverlay />
    </div>
  )
}
