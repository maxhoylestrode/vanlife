import * as THREE from 'three'
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js'
import { buildShellGeometries, SHELL_NODES } from '@/scene/shellGeo'
import type { VanModel } from '@/lib/types'

/**
 * Dev tool: write the procedural shell out as a GLB that follows docs/van-shell-spec.md.
 * It is the quickest way to get a correctly named, correctly scaled starting point to model over,
 * and it doubles as the sample file that proves the glTF pipeline end to end.
 * Run from the browser console in dev: `await __vanlife.dev.exportShellGlb('<van id>')`.
 */
export async function exportShellGlb(van: VanModel): Promise<ArrayBuffer> {
  const geos = buildShellGeometries(van)
  const scene = new THREE.Scene()
  const mm = (g: THREE.BufferGeometry) => g.clone().scale(0.001, 0.001, 0.001)
  const mat = new THREE.MeshStandardMaterial({ color: '#cccccc', roughness: 0.8 })

  for (const name of SHELL_NODES) {
    const m = new THREE.Mesh(mm(geos.surfaces[name]), mat)
    m.name = name
    scene.add(m)
  }
  for (const a of geos.arches) {
    const m = new THREE.Mesh(mm(a.geometry), mat)
    m.name = `arch_${a.side}`
    m.position.copy(a.centre).multiplyScalar(0.001)
    scene.add(m)
  }
  if (geos.ribs) {
    const m = new THREE.Mesh(mm(geos.ribs), mat)
    m.name = 'ribs'
    scene.add(m)
  }

  const out = await new GLTFExporter().parseAsync(scene, { binary: true })
  return out as ArrayBuffer
}
