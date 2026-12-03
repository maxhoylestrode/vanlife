import * as THREE from 'three'
import { WebGLPathTracer } from 'three-gpu-pathtracer'
import { viewportApi } from '@/scene/Viewport'
import { PRESETS } from '@/scene/Lights'
import { useUI } from '@/store/ui'
import { catalog } from '@/data/catalog'
import { getProject } from '@/store/project'

export interface TraceOptions {
  container: HTMLElement
  targetSamples: number
  onProgress: (samples: number) => void
}

export interface TraceRun {
  stop: () => void
  savePng: () => Promise<void>
}

/** A small equirectangular sky. A gradient is enough to light a van interior through the cutaway. */
function skyTexture(
  zenith: THREE.Color,
  horizon: THREE.Color,
  ground: THREE.Color,
  gain: number,
): THREE.DataTexture {
  const w = 128
  const h = 64
  const data = new Float32Array(w * h * 4)
  const c = new THREE.Color()
  for (let y = 0; y < h; y++) {
    const t = y / (h - 1) // 0 top .. 1 bottom
    if (t < 0.5) c.copy(zenith).lerp(horizon, Math.pow(t * 2, 0.6))
    else c.copy(horizon).lerp(ground, Math.min(1, (t - 0.5) * 6))
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4
      data[i] = c.r * gain
      data[i + 1] = c.g * gain
      data[i + 2] = c.b * gain
      data[i + 3] = 1
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat, THREE.FloatType)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

/** Copy the real geometry into a clean scene. Overlays, handles and ghosts are basic-material meshes and lines, so skipping those leaves just the van and what is in it. */
function buildTraceScene(root: THREE.Object3D): THREE.Scene {
  const scene = new THREE.Scene()
  root.updateWorldMatrix(true, true)
  root.traverseVisible((o) => {
    const mesh = o as THREE.Mesh
    if (!mesh.isMesh || mesh.userData?.ignorePick) return
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    if (!mats.every((m) => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial)) return
    // Skip anything inside an ignorePick ancestor (ghost, previews)
    for (let p: THREE.Object3D | null = o.parent; p; p = p.parent) if (p.userData?.ignorePick) return
    const copy = new THREE.Mesh(mesh.geometry, mesh.material)
    copy.matrixAutoUpdate = false
    copy.matrix.copy(mesh.matrixWorld)
    copy.matrixWorld.copy(mesh.matrixWorld)
    scene.add(copy)
  })
  return scene
}

export async function startPathTrace(opts: TraceOptions): Promise<TraceRun> {
  const three = viewportApi.three
  if (!three) throw new Error('The 3D view is not ready yet')
  const live = three.camera
  if ((live as THREE.OrthographicCamera).isOrthographicCamera)
    throw new Error(
      'Rendering needs a perspective view. Switch to Orbit or Walk (keys 1 or 2) and try again.',
    )

  const { container, targetSamples, onProgress } = opts
  const width = Math.max(320, container.clientWidth)
  const height = Math.max(180, Math.round((width * 9) / 16))

  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(1)
  renderer.setSize(width, height)
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.domElement.style.cssText = 'width:100%;height:100%;display:block'
  container.replaceChildren(renderer.domElement)

  const preset = PRESETS[useUI.getState().settings.lighting]
  const scene = buildTraceScene(three.root)
  const van = catalog.vans[getProject().vanId]
  const L = (van?.dimensions.lengthMm ?? 4300) / 1000

  const day = useUI.getState().settings.lighting === 'day'
  const evening = useUI.getState().settings.lighting === 'evening'
  const env = skyTexture(
    new THREE.Color(day ? '#7fa6e0' : evening ? '#2c3057' : '#05060a'),
    new THREE.Color(day ? '#ffffff' : evening ? '#ff9a5a' : '#0a0d18'),
    new THREE.Color(day ? '#8a8f95' : evening ? '#2b2420' : '#030304'),
    day ? 3.2 : evening ? 1.6 : 0.4,
  )
  scene.environment = env
  scene.background = env
  scene.environmentIntensity = Math.max(0.15, preset.env)
  scene.backgroundIntensity = 1

  if (preset.sun.intensity > 0) {
    const sun = new THREE.DirectionalLight(preset.sun.colour, preset.sun.intensity * 2.2)
    sun.position.set(...preset.sun.pos)
    sun.target.position.set(0, 0, L / 2)
    scene.add(sun, sun.target)
  }
  if (preset.leds || evening) {
    for (const f of preset.leds ? [0.18, 0.4, 0.62, 0.84] : [0.5]) {
      const l = new THREE.PointLight('#ffd29a', preset.leds ? 9 : 6, 0, 2)
      l.position.set(0, 1.8, f * L)
      scene.add(l)
    }
  }

  const cam = (live as THREE.PerspectiveCamera).clone()
  cam.aspect = width / height
  cam.updateProjectionMatrix()
  cam.updateMatrixWorld(true)

  const tracer = new WebGLPathTracer(renderer)
  tracer.bounces = 5
  tracer.renderDelay = 0
  tracer.minSamples = 1
  tracer.fadeDuration = 0
  tracer.dynamicLowRes = false
  tracer.filterGlossyFactor = 0.4
  tracer.tiles.set(2, 2)
  await tracer.setSceneAsync(scene, cam)

  let raf = 0
  let stopped = false
  const tick = () => {
    if (stopped) return
    tracer.renderSample()
    onProgress(Math.floor(tracer.samples))
    if (tracer.samples >= targetSamples) {
      stopped = true
      return
    }
    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)

  return {
    stop: () => {
      stopped = true
      cancelAnimationFrame(raf)
      tracer.dispose()
      env.dispose()
      renderer.dispose()
    },
    savePng: async () => {
      const blob: Blob | null = await new Promise((res) => renderer.domElement.toBlob(res, 'image/png'))
      if (!blob) return
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `${
        getProject()
          .name.replace(/[^a-z0-9]+/gi, '-')
          .toLowerCase() || 'render'
      }-render.png`
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
  }
}
