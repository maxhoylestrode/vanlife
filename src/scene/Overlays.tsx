import { useMemo, useRef } from 'react'
import type { ReactNode } from 'react'
import * as THREE from 'three'
import { useFrame, useThree } from '@react-three/fiber'
import { Html, Line } from '@react-three/drei'
import { catalog } from '@/data/catalog'
import { useProject } from '@/store/project'
import { useUI } from '@/store/ui'
import { useInteraction } from '@/tools/state'
import { computeWarnings } from '@/lib/warnings'
import { gapsToShell } from '@/snapping/measure'
import { itemAABB, worldPolygon } from '@/lib/geometry'
import { canResize } from '@/snapping/resize'
import { noRaycast } from './Shell'
import type { Face, PlacedItem, Vec3 } from '@/lib/types'
import type { Guide } from '@/snapping/solve'

const FACES: Face[] = ['x+', 'x-', 'y+', 'y-', 'z+', 'z-']

/** Keeps its children about `px` screen pixels in size, whatever the zoom or distance. */
function ScreenSized({ at, px, children }: { at: Vec3; px: number; children: ReactNode }) {
  const ref = useRef<THREE.Group>(null)
  const { camera, size } = useThree()
  const tmp = useMemo(() => new THREE.Vector3(), [])
  useFrame(() => {
    const g = ref.current
    if (!g) return
    let mmPerPx: number
    if ((camera as THREE.OrthographicCamera).isOrthographicCamera) {
      const oc = camera as THREE.OrthographicCamera
      mmPerPx = ((oc.top - oc.bottom) / oc.zoom / size.height) * 1000
    } else {
      tmp.set(at.x * 0.001, at.y * 0.001, at.z * 0.001)
      const dist = camera.position.distanceTo(tmp)
      const fov = ((camera as THREE.PerspectiveCamera).fov * Math.PI) / 180
      mmPerPx = ((2 * Math.tan(fov / 2) * dist) / size.height) * 1000
    }
    g.scale.setScalar(Math.max(mmPerPx * px, 0.001))
  })
  return (
    <group ref={ref} position={[at.x, at.y, at.z]}>
      {children}
    </group>
  )
}

export function ResizeHandles() {
  const selection = useUI((s) => s.selection)
  const tool = useUI((s) => s.tool)
  const mode = useUI((s) => s.cameraMode)
  const accent = useUI((s) => s.settings.brandAccent)
  const hover = useInteraction((s) => s.hoverFace)
  const item = useProject((p) =>
    selection.length === 1 ? p.items.find((i) => i.id === selection[0]) : undefined,
  )
  if (!item || tool !== 'select' || mode === 'walk' || item.hidden || !canResize(item)) return null
  if (item.kind === 'extrusion') return <PolygonHandles item={item} />
  const b = itemAABB(item)
  const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 }
  return (
    <group userData={{ ignoreSelf: true }}>
      {FACES.filter((f) => {
        // In a flat view the handle for the face that points at the camera would sit on top of the item
        // and block grabbing it, so only offer faces that are edge-on.
        if (mode === 'top') return f[0] !== 'y'
        if (mode === 'side') return f[0] !== 'x'
        return true
      }).map((f) => {
        const axis = f[0] as 'x' | 'y' | 'z'
        const at = { ...c, [axis]: f[1] === '+' ? b.max[axis] : b.min[axis] } as Vec3
        const hot = hover?.itemId === item.id && hover.face === f
        return (
          <ScreenSized key={f} at={at} px={hot ? 8 : 6}>
            <mesh userData={{ handle: { face: f, itemId: item.id } }} renderOrder={999}>
              <sphereGeometry args={[1, 16, 12]} />
              <meshBasicMaterial color={hot ? '#ffffff' : accent} depthTest={false} transparent />
            </mesh>
          </ScreenSized>
        )
      })}
    </group>
  )
}

function PolygonHandles({ item }: { item: PlacedItem }) {
  const mode = useUI((s) => s.cameraMode)
  const accent = useUI((s) => s.settings.brandAccent)
  const poly = worldPolygon(item)
  const y = item.position.y + item.size.y / 2 + 4
  const faces =
    mode === 'top' ? null : (
      <>
        {(['y+'] as Face[]).map((f) => (
          <ScreenSized key={f} at={{ x: item.position.x, y, z: item.position.z }} px={6}>
            <mesh userData={{ handle: { face: f, itemId: item.id } }} renderOrder={999}>
              <sphereGeometry args={[1, 16, 12]} />
              <meshBasicMaterial color={accent} depthTest={false} transparent />
            </mesh>
          </ScreenSized>
        ))}
      </>
    )
  if (mode !== 'top') return faces
  return (
    <group>
      {faces}
      {poly.map(([x, z], i) => (
        <ScreenSized key={`v${i}`} at={{ x, y, z }} px={6}>
          <mesh userData={{ poly: { itemId: item.id, index: i, part: 'vertex' } }} renderOrder={999}>
            <sphereGeometry args={[1, 12, 10]} />
            <meshBasicMaterial color="#ffffff" depthTest={false} transparent />
          </mesh>
          <mesh scale={1.35} raycast={noRaycast} renderOrder={998}>
            <sphereGeometry args={[1, 12, 10]} />
            <meshBasicMaterial color={accent} depthTest={false} transparent />
          </mesh>
        </ScreenSized>
      ))}
      {poly.map(([x, z], i) => {
        const [x2, z2] = poly[(i + 1) % poly.length] as [number, number]
        return (
          <ScreenSized key={`e${i}`} at={{ x: (x + x2) / 2, y, z: (z + z2) / 2 }} px={5}>
            <mesh userData={{ poly: { itemId: item.id, index: i, part: 'edge' } }} renderOrder={999}>
              <boxGeometry args={[1.6, 1.6, 1.6]} />
              <meshBasicMaterial color={accent} depthTest={false} transparent />
            </mesh>
          </ScreenSized>
        )
      })}
    </group>
  )
}

const GUIDE_COLOURS: Record<string, string> = {
  wall: '#14b8a6',
  rib: '#14b8a6',
  floor: '#14b8a6',
  roof: '#14b8a6',
  bulkhead: '#14b8a6',
  arch: '#a855f7',
  door: '#eab308',
  item: '#f97316',
  centre: '#ec4899',
  grid: '#94a3b8',
}

export function SnapGuides() {
  const guides = useInteraction((s) => s.guides)
  return (
    <group userData={{ ignorePick: true }}>
      {guides.map((g, i) => (
        <GuideView key={`${g.axis}${i}`} g={g} />
      ))}
    </group>
  )
}

function GuideView({ g }: { g: Guide }) {
  const colour = GUIDE_COLOURS[g.kind] ?? '#14b8a6'
  const pad = 140
  const [w, h] =
    g.axis === 'x' ? [g.size.z, g.size.y] : g.axis === 'y' ? [g.size.x, g.size.z] : [g.size.x, g.size.y]
  const rot: [number, number, number] =
    g.axis === 'x' ? [0, Math.PI / 2, 0] : g.axis === 'y' ? [-Math.PI / 2, 0, 0] : [0, 0, 0]
  const empty = w + h === 0
  return (
    <group position={[g.centre.x, g.centre.y, g.centre.z]} rotation={rot}>
      {empty ? (
        <ScreenSized at={{ x: 0, y: 0, z: 0 }} px={5}>
          <mesh raycast={noRaycast} renderOrder={30}>
            <ringGeometry args={[0.8, 1.2, 20]} />
            <meshBasicMaterial color={colour} depthTest={false} side={THREE.DoubleSide} />
          </mesh>
        </ScreenSized>
      ) : (
        <mesh raycast={noRaycast} renderOrder={30}>
          <planeGeometry args={[w + pad, h + pad]} />
          <meshBasicMaterial
            color={colour}
            transparent
            opacity={0.22}
            depthTest={false}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}
    </group>
  )
}

const label =
  'pointer-events-none select-none whitespace-nowrap rounded bg-slate-900/85 px-1.5 py-0.5 text-[11px] font-medium text-white shadow'

/** Live dimensions of the selection and its gaps to the van walls. */
export function SelectionMeasure() {
  const selection = useUI((s) => s.selection)
  const show = useUI((s) => s.settings.showDimensions)
  const item = useProject((p) =>
    selection.length === 1 ? p.items.find((i) => i.id === selection[0]) : undefined,
  )
  const vanId = useProject((p) => p.vanId)
  if (!item || !show || item.hidden) return null
  const van = catalog.vans[vanId]
  if (!van) return null
  const b = itemAABB(item)
  const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2, z: (b.min.z + b.max.z) / 2 }
  const gaps = gapsToShell(van, b)
  const lines: { from: Vec3; to: Vec3; text: string }[] = []
  const add = (from: Vec3, to: Vec3, gap: number) => {
    if (gap > 1) lines.push({ from, to, text: `${Math.round(gap)}` })
  }
  add({ x: b.max.x, y: c.y, z: c.z }, { x: b.max.x + gaps.left, y: c.y, z: c.z }, gaps.left)
  add({ x: b.min.x, y: c.y, z: c.z }, { x: b.min.x - gaps.right, y: c.y, z: c.z }, gaps.right)
  add({ x: c.x, y: c.y, z: b.min.z }, { x: c.x, y: c.y, z: b.min.z - gaps.rear }, gaps.rear)
  add({ x: c.x, y: c.y, z: b.max.z }, { x: c.x, y: c.y, z: b.max.z + gaps.front }, gaps.front)
  add({ x: c.x, y: b.min.y, z: c.z }, { x: c.x, y: b.min.y - gaps.floor, z: c.z }, gaps.floor)
  return (
    <group userData={{ ignorePick: true }}>
      {lines.map((l, i) => (
        <group key={i}>
          <Line
            points={[
              [l.from.x, l.from.y, l.from.z],
              [l.to.x, l.to.y, l.to.z],
            ]}
            color="#38bdf8"
            lineWidth={1}
            dashed
            dashSize={30}
            gapSize={20}
            depthTest={false}
          />
          <Html
            style={{ pointerEvents: 'none' }}
            position={[(l.from.x + l.to.x) / 2, (l.from.y + l.to.y) / 2, (l.from.z + l.to.z) / 2]}
            center
            zIndexRange={[20, 0]}
          >
            <div className={label}>{l.text}</div>
          </Html>
        </group>
      ))}
      <Html style={{ pointerEvents: 'none' }} position={[b.max.x, b.max.y, b.min.z]} zIndexRange={[20, 0]}>
        <div className={`${label} translate-x-2 -translate-y-2 bg-sky-700/90`}>
          {Math.round(item.size.x)} x {Math.round(item.size.y)} x {Math.round(item.size.z)} mm
        </div>
      </Html>
    </group>
  )
}

/** Plan-view dimension labels on every item. */
export function PlanLabels() {
  const mode = useUI((s) => s.cameraMode)
  const show = useUI((s) => s.settings.showDimensions)
  const items = useProject((p) => p.items)
  if (!show || (mode !== 'top' && mode !== 'side') || items.length > 60) return null
  return (
    <group userData={{ ignorePick: true }}>
      {items
        .filter((i) => !i.hidden)
        .map((i) => {
          const b = itemAABB(i)
          const text =
            mode === 'top'
              ? `${Math.round(b.max.x - b.min.x)} x ${Math.round(b.max.z - b.min.z)}`
              : `${Math.round(b.max.z - b.min.z)} x ${Math.round(b.max.y - b.min.y)}`
          const pos: [number, number, number] =
            mode === 'top'
              ? [(b.min.x + b.max.x) / 2, b.max.y + 2, (b.min.z + b.max.z) / 2]
              : [(b.min.x + b.max.x) / 2 + 900, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2]
          return (
            <Html style={{ pointerEvents: 'none' }} key={i.id} position={pos} center zIndexRange={[10, 0]}>
              <div className="pointer-events-none select-none whitespace-nowrap rounded bg-white/80 px-1 text-[10px] font-medium text-slate-700 shadow-sm">
                {text}
              </div>
            </Html>
          )
        })}
    </group>
  )
}

export function WarningMarkers() {
  const project = useProject((p) => p)
  const settings = useUI((s) => s.settings)
  const dragging = useInteraction((s) => s.dragging)
  const warnings = useMemo(
    () => (dragging ? [] : computeWarnings(project, catalog, settings)),
    [project, settings, dragging],
  )
  if (!settings.showWarningMarkers) return null
  const live = warnings.filter((w) => !w.dismissed && w.severity === 'warn').slice(0, 30)
  // Marker sits on the top corner of the first item involved, so the middle of an item stays clickable.
  const anchor = (w: (typeof live)[number], n: number): Vec3 => {
    const it = project.items.find((i) => i.id === w.itemIds[0])
    if (!it) return { x: w.at.x, y: w.at.y + 40, z: w.at.z }
    const b = itemAABB(it)
    return { x: b.max.x - 70 - n * 90, y: b.max.y + 40, z: b.max.z - 70 }
  }
  const perItem = new Map<string, number>()
  return (
    <group userData={{ ignorePick: true }}>
      {live.map((w) => {
        const key = w.itemIds[0] ?? w.id
        const n = perItem.get(key) ?? 0
        perItem.set(key, n + 1)
        const p = anchor(w, n)
        return (
          <Html key={w.id} position={[p.x, p.y, p.z]} center zIndexRange={[15, 0]}>
            <button
              title={w.message}
              onClick={() => {
                useUI.getState().select(w.itemIds)
                useUI.getState().setRightTab('warnings')
              }}
              className="flex h-4 w-4 items-center justify-center rounded-full bg-amber-500 text-[10px] font-bold text-white shadow ring-2 ring-white hover:scale-110"
            >
              !
            </button>
          </Html>
        )
      })}
    </group>
  )
}

export function RulerLayer() {
  const rulers = useUI((s) => s.rulers)
  const start = useInteraction((s) => s.rulerStart)
  const cursor = useInteraction((s) => s.rulerCursor)
  const tool = useUI((s) => s.tool)
  const all = [...rulers.map((r) => ({ ...r, live: false }))]
  if (tool === 'ruler' && start && cursor) all.push({ a: start, b: cursor, live: true })
  return (
    <group userData={{ ignorePick: true }}>
      {all.map((r, i) => {
        const len = Math.hypot(r.b.x - r.a.x, r.b.y - r.a.y, r.b.z - r.a.z)
        const mid: [number, number, number] = [(r.a.x + r.b.x) / 2, (r.a.y + r.b.y) / 2, (r.a.z + r.b.z) / 2]
        return (
          <group key={i}>
            <Line
              points={[
                [r.a.x, r.a.y, r.a.z],
                [r.b.x, r.b.y, r.b.z],
              ]}
              color={r.live ? '#fde047' : '#facc15'}
              lineWidth={2}
              depthTest={false}
            />
            {[r.a, r.b].map((p, k) => (
              <ScreenSized key={k} at={p} px={4}>
                <mesh raycast={noRaycast} renderOrder={40}>
                  <sphereGeometry args={[1, 10, 8]} />
                  <meshBasicMaterial color="#facc15" depthTest={false} />
                </mesh>
              </ScreenSized>
            ))}
            <Html style={{ pointerEvents: 'none' }} position={mid} center zIndexRange={[25, 0]}>
              <div className="pointer-events-none select-none whitespace-nowrap rounded bg-yellow-400 px-1.5 py-0.5 text-[11px] font-bold text-slate-900 shadow">
                {Math.round(len)} mm
                <span className="ml-1 font-normal opacity-70">
                  ({Math.round(Math.abs(r.b.x - r.a.x))}, {Math.round(Math.abs(r.b.y - r.a.y))},{' '}
                  {Math.round(Math.abs(r.b.z - r.a.z))})
                </span>
              </div>
            </Html>
          </group>
        )
      })}
    </group>
  )
}

export function PushPullPreview() {
  const pp = useInteraction((s) => s.pushpull)
  const accent = useUI((s) => s.settings.brandAccent)
  if (!pp) return null
  const axis = pp.face[0] as 'x' | 'y' | 'z'
  const sign = pp.face[1] === '+' ? 1 : -1
  const size = { x: Math.abs(pp.b.x - pp.a.x), y: Math.abs(pp.b.y - pp.a.y), z: Math.abs(pp.b.z - pp.a.z) }
  const centre = { x: (pp.a.x + pp.b.x) / 2, y: (pp.a.y + pp.b.y) / 2, z: (pp.a.z + pp.b.z) / 2 }
  const h = pp.phase === 'extrude' ? pp.height : 1
  size[axis] = Math.max(h, 1)
  centre[axis] = pp.plane + (sign * size[axis]) / 2
  const ok = pp.phase === 'rect' || pp.height >= 20
  return (
    <group userData={{ ignorePick: true }}>
      <mesh position={[centre.x, centre.y, centre.z]} raycast={noRaycast} renderOrder={12}>
        <boxGeometry args={[size.x, size.y, size.z]} />
        <meshBasicMaterial color={ok ? accent : '#ef4444'} transparent opacity={0.4} depthWrite={false} />
      </mesh>
      <Html
        style={{ pointerEvents: 'none' }}
        position={[centre.x, centre.y, centre.z]}
        center
        zIndexRange={[25, 0]}
      >
        <div className={label}>
          {Math.round(size.x)} x {Math.round(size.y)} x {Math.round(size.z)} mm
          {pp.phase === 'rect' ? ' (release, then pull)' : ' (click to place)'}
        </div>
      </Html>
    </group>
  )
}

export function DrawPreview() {
  const draw = useInteraction((s) => s.draw)
  const tool = useUI((s) => s.tool)
  const accent = useUI((s) => s.settings.brandAccent)
  if (tool !== 'draw' || !draw) return null
  const pts = [...draw.points, ...(draw.cursor ? [draw.cursor] : [])]
  if (pts.length < 2) {
    return null
  }
  const line = pts.map(([x, z]) => [x, 6, z] as [number, number, number])
  return (
    <group userData={{ ignorePick: true }}>
      <Line points={line} color={accent} lineWidth={3} depthTest={false} />
      {draw.points.map(([x, z], i) => (
        <ScreenSized key={i} at={{ x, y: 6, z }} px={5}>
          <mesh raycast={noRaycast} renderOrder={40}>
            <sphereGeometry args={[1, 10, 8]} />
            <meshBasicMaterial color={i === 0 ? '#22c55e' : '#ffffff'} depthTest={false} />
          </mesh>
        </ScreenSized>
      ))}
      {draw.cursor && draw.points.length > 0 && (
        <Html
          style={{ pointerEvents: 'none' }}
          position={[
            (draw.cursor[0] + (draw.points[draw.points.length - 1] as [number, number])[0]) / 2,
            6,
            (draw.cursor[1] + (draw.points[draw.points.length - 1] as [number, number])[1]) / 2,
          ]}
          center
          zIndexRange={[25, 0]}
        >
          <div className={label}>
            {Math.round(
              Math.hypot(
                draw.cursor[0] - (draw.points[draw.points.length - 1] as [number, number])[0],
                draw.cursor[1] - (draw.points[draw.points.length - 1] as [number, number])[1],
              ),
            )}{' '}
            mm
          </div>
        </Html>
      )}
    </group>
  )
}
