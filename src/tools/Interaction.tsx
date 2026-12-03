import { useEffect, useRef } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { useThree } from '@react-three/fiber'
import { catalog } from '@/data/catalog'
import { getProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { useInteraction } from './state'
import { closestOnAxis, rayInMm, rayPlane, raycastRoot } from './pick'
import type { Pick } from './pick'
import { createBox, placeFromGhost } from './actions'
import { patchItem, withDescendants, withGroupMates } from '@/lib/ops'
import { aabbCentre, faceAxis, faceSign, itemAABB, itemExtents, v3, worldPolygon } from '@/lib/geometry'
import { moveEdge, moveVertex, withWorldPolygon } from '@/lib/poly'
import type { Pt } from '@/lib/geometry'
import { archBoxes, ceilingYAt, halfWidthMin, interiorHeight } from '@/lib/shell'
import { bestSnap, axisTargets } from '@/snapping/targets'
import type { SnapContext } from '@/snapping/targets'
import { snapPoint, solveFreeMove, solvePlacement } from '@/snapping/solve'
import type { Guide, Hit, Placement } from '@/snapping/solve'
import { canResize, resizeFace } from '@/snapping/resize'
import type { Axis, Face, PlacedItem, Vec3 } from '@/lib/types'

export function makeCtx(ignore: Iterable<string> = []): SnapContext {
  const p = getProject()
  const van = catalog.vans[p.vanId] ?? Object.values(catalog.vans)[0]
  if (!van) throw new Error('No van loaded')
  const settings = useUI.getState().settings
  return {
    van,
    items: p.items.filter((i) => !i.hidden),
    parts: catalog.parts,
    ignoreIds: new Set(ignore),
    settings,
  }
}

const CLICK_PX = 5

type Gesture =
  | {
      type: 'move'
      ids: string[]
      primary: string
      startPx: [number, number]
      started: boolean
      offset: Vec3
      starts: Map<string, Vec3>
      startYaw: number
    }
  | {
      type: 'resize'
      start: PlacedItem
      face: Face
      grab: number
      started: boolean
      startPx: [number, number]
    }
  | {
      type: 'poly'
      start: PlacedItem
      index: number
      part: 'vertex' | 'edge'
      world0: Pt[]
      grab: Pt
      startPx: [number, number]
      started: boolean
    }
  | { type: 'box'; x0: number; y0: number; additive: boolean }
  | { type: 'click'; startPx: [number, number]; what: 'place' | 'empty' | 'ruler' }
  | { type: 'pp-rect'; startPx: [number, number] }

const guidesFor = (axis: Axis, value: number, kind: Guide['kind'], item: PlacedItem): Guide => {
  const ext = itemExtents(item)
  const size = v3(ext.x, ext.y, ext.z)
  size[axis] = 0
  return { axis, value, kind, centre: { ...item.position, [axis]: value }, size }
}

export function Interaction({ rootRef }: { rootRef: RefObject<THREE.Group | null> }) {
  const { gl, camera, raycaster, controls, size } = useThree()
  const gesture = useRef<Gesture | null>(null)
  const sizeRef = useRef(size)
  sizeRef.current = size
  const controlsRef = useRef(controls)
  controlsRef.current = controls

  useEffect(() => {
    const el = gl.domElement
    const ndc = new THREE.Vector2()
    const root = () => rootRef.current as THREE.Group
    const setControls = (on: boolean) => {
      const c = controlsRef.current as unknown as { enabled?: boolean } | null
      if (c) c.enabled = on
    }
    const aim = (e: PointerEvent) => {
      const r = el.getBoundingClientRect()
      ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
    }
    const ui = () => useUI.getState()
    const it = () => useInteraction.getState()
    const dist = (a: [number, number], e: PointerEvent) => Math.hypot(e.clientX - a[0], e.clientY - a[1])
    const isOrtho = () => ui().cameraMode === 'top' || ui().cameraMode === 'side'

    const floorHit = (): Hit | null => {
      const p = rayPlane(rayInMm(raycaster, root()), 'y', 0)
      return p ? { point: p, surface: { kind: 'floor' } } : null
    }

    // ------------------------------------------------------------ placing
    const updateGhost = (e: PointerEvent) => {
      const partId = ui().placingPartId
      const part = partId ? catalog.parts[partId] : undefined
      if (!part) return
      aim(e)
      const pick = raycastRoot(raycaster, root(), { handles: false })
      const hit = pick?.kind === 'hit' ? pick.hit : floorHit()
      if (!hit) {
        it().set({ ghost: null, guides: [] })
        return
      }
      const placement = solvePlacement({
        mount: part.mount,
        parentTags: part.parentTags,
        tags: part.tags,
        orientToWall: part.orientToWall,
        defaultMountY: part.defaultMountY,
        size: { x: part.dims.x.default, y: part.dims.y.default, z: part.dims.z.default },
        manualYaw: ui().manualYaw,
        hit,
        ctx: makeCtx(),
      })
      const item: PlacedItem = {
        id: 'ghost',
        kind: 'part',
        partId: part.id,
        position: placement.position,
        size: { x: part.dims.x.default, y: part.dims.y.default, z: part.dims.z.default },
        yaw: placement.yaw,
        materials: Object.fromEntries(part.materialSlots.map((s) => [s.slot, { id: s.default }])),
        parentId: placement.parentId,
      }
      it().set({
        ghost: { item, valid: placement.valid, reason: placement.reason },
        guides: placement.guides,
        cursorMm: hit.point,
      })
    }

    // ------------------------------------------------------------ select / move
    const beginMove = (pick: Extract<Pick, { kind: 'hit' }>, itemId: string, e: PointerEvent) => {
      const proj = getProject()
      const sel = ui().selection
      let ids = sel.includes(itemId) ? sel : [itemId]
      if (e.shiftKey) {
        ui().toggleSelect(itemId)
        ids = ui().selection
        if (!ids.includes(itemId)) return
      } else if (!sel.includes(itemId)) {
        ui().select(ids)
      }
      ids = withGroupMates(proj, ids)
      const movable = ids.filter((id) => !proj.items.find((i) => i.id === id)?.locked)
      if (!movable.length) return
      const all = withDescendants(proj, movable)
      const primary = proj.items.find((i) => i.id === itemId)
      if (!primary) return
      const starts = new Map<string, Vec3>()
      for (const i of proj.items) if (all.has(i.id)) starts.set(i.id, { ...i.position })
      gesture.current = {
        type: 'move',
        ids: movable,
        primary: itemId,
        startPx: [e.clientX, e.clientY],
        started: false,
        offset: {
          x: primary.position.x - pick.hit.point.x,
          y: primary.position.y - pick.hit.point.y,
          z: primary.position.z - pick.hit.point.z,
        },
        starts,
        startYaw: primary.yaw,
      }
      useProjectStore.getState().beginTx()
      setControls(false)
    }

    const doMove = (g: Extract<Gesture, { type: 'move' }>) => {
      const proj = getProject()
      const primary = proj.items.find((i) => i.id === g.primary)
      if (!primary) return
      const all = new Set(g.starts.keys())
      const ctx = makeCtx(all)
      const part = primary.partId ? catalog.parts[primary.partId] : undefined
      const root0 = root()
      const pick = raycastRoot(raycaster, root0, { ignoreItems: all, handles: false })
      const ray = rayInMm(raycaster, root0)
      let placement: Placement
      if (g.ids.length === 1 && part && part.kind !== undefined) {
        const hitRaw = pick?.kind === 'hit' ? pick.hit : floorHit()
        if (!hitRaw) return
        const keepsYaw = !(part.orientToWall || part.mount === 'wall')
        placement = solvePlacement({
          mount: part.mount,
          parentTags: part.parentTags,
          tags: part.tags,
          orientToWall: part.orientToWall,
          defaultMountY: part.defaultMountY,
          size: primary.size,
          manualYaw: keepsYaw ? g.startYaw : 0,
          manualYawIsAbsolute: true,
          hit: {
            ...hitRaw,
            point: {
              x: hitRaw.point.x + g.offset.x,
              y: hitRaw.point.y + g.offset.y,
              z: hitRaw.point.z + g.offset.z,
            },
          },
          ctx,
        })
        if (!placement.valid)
          placement = {
            ...placement,
            position: g.starts.get(g.primary) as Vec3,
            yaw: primary.yaw,
            parentId: primary.parentId,
            guides: [],
          }
      } else {
        const plane = rayPlane(ray, 'y', (g.starts.get(g.primary) as Vec3).y)
        if (!plane) return
        placement = solveFreeMove(
          { ...primary, position: g.starts.get(g.primary) as Vec3, yaw: primary.yaw },
          { x: plane.x + g.offset.x, z: plane.z + g.offset.z },
          ctx,
        )
      }
      const start = g.starts.get(g.primary) as Vec3
      const d = {
        x: placement.position.x - start.x,
        y: placement.position.y - start.y,
        z: placement.position.z - start.z,
      }
      const pl = placement
      useProjectStore.getState().preview((p) => ({
        ...p,
        items: p.items.map((i) => {
          const s = g.starts.get(i.id)
          if (!s) return i
          if (i.id === g.primary)
            return {
              ...i,
              position: { x: s.x + d.x, y: s.y + d.y, z: s.z + d.z },
              yaw: pl.yaw,
              parentId: pl.parentId,
            }
          return { ...i, position: { x: s.x + d.x, y: s.y + d.y, z: s.z + d.z } }
        }),
      }))
      it().set({ guides: pl.guides })
    }

    // ------------------------------------------------------------ resize
    const beginResize = (face: Face, itemId: string, e: PointerEvent) => {
      const item = getProject().items.find((i) => i.id === itemId)
      if (!item || !canResize(item)) return
      const ray = rayInMm(raycaster, root())
      const axis = faceAxis(face)
      const t0 = closestOnAxis(ray, item.position, axis)
      const b = itemAABB(item)
      const coord = faceSign(face) > 0 ? b.max[axis] : b.min[axis]
      gesture.current = {
        type: 'resize',
        start: item,
        face,
        grab: t0 - coord,
        started: false,
        startPx: [e.clientX, e.clientY],
      }
      useProjectStore.getState().beginTx()
      setControls(false)
    }

    const doResize = (g: Extract<Gesture, { type: 'resize' }>) => {
      const axis = faceAxis(g.face)
      const t = closestOnAxis(rayInMm(raycaster, root()), g.start.position, axis)
      const ctx = makeCtx(withDescendants(getProject(), [g.start.id]))
      const res = resizeFace(g.start, g.face, t - g.grab, ctx)
      useProjectStore.getState().preview((p) =>
        patchItem(p, g.start.id, {
          position: res.position,
          size: res.size,
          polygon: res.polygon ?? g.start.polygon,
        }),
      )
      it().set({
        guides: res.snapped
          ? [
              guidesFor(axis, res.snapped.value, res.snapped.kind, {
                ...g.start,
                position: res.position,
                size: res.size,
              }),
            ]
          : [],
      })
    }

    // ------------------------------------------------------------ polygon editing
    const beginPoly = (itemId: string, index: number, part: 'vertex' | 'edge', e: PointerEvent) => {
      const item = getProject().items.find((i) => i.id === itemId)
      const p = rayPlane(rayInMm(raycaster, root()), 'y', 0)
      if (!item || item.locked || !p) return
      gesture.current = {
        type: 'poly',
        start: item,
        index,
        part,
        world0: worldPolygon(item),
        grab: [p.x, p.z],
        startPx: [e.clientX, e.clientY],
        started: false,
      }
      useProjectStore.getState().beginTx()
      setControls(false)
    }

    const doPoly = (g: Extract<Gesture, { type: 'poly' }>, alt: boolean) => {
      const p = rayPlane(rayInMm(raycaster, root()), 'y', 0)
      if (!p) return
      const dx = p.x - g.grab[0]
      const dz = p.z - g.grab[1]
      const grid = ui().settings.gridMm
      let next: Pt[]
      if (g.part === 'vertex') {
        const old = g.world0[g.index] as Pt
        const snapped = snapPoint({ x: old[0] + dx, y: 0, z: old[1] + dz }, ['x', 'z'], makeCtx([g.start.id]))
        next = moveVertex(g.world0, g.index, [snapped.point.x, snapped.point.z], !alt)
        it().set({ guides: snapped.guides })
      } else {
        const a = g.world0[g.index] as Pt
        const b = g.world0[(g.index + 1) % g.world0.length] as Pt
        const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1
        let delta = (dx * -(b[1] - a[1])) / len + (dz * (b[0] - a[0])) / len
        if (grid > 0) delta = Math.round(delta / grid) * grid
        next = moveEdge(g.world0, g.index, delta)
      }
      useProjectStore.getState().preview((pr) => patchItem(pr, g.start.id, withWorldPolygon(g.start, next)))
    }

    // ------------------------------------------------------------ push / pull
    const startRect = (pick: Extract<Pick, { kind: 'hit' }>) => {
      const ctx = makeCtx()
      const van = ctx.van
      const s = pick.hit.surface
      let face: Face = 'y+'
      let plane = 0
      let parentId: string | undefined
      const half = halfWidthMin(van, 0, interiorHeight(van) * 0.9)
      switch (s.kind) {
        case 'floor':
          break
        case 'wall_left':
          face = 'x-'
          plane = half
          break
        case 'wall_right':
          face = 'x+'
          plane = -half
          break
        case 'bulkhead':
          face = 'z-'
          plane = van.dimensions.lengthMm
          break
        case 'rear_doors':
          face = 'z+'
          plane = 0
          break
        case 'roof':
          face = 'y-'
          plane = ceilingYAt(van, pick.hit.point.x)
          break
        case 'arch': {
          const a = archBoxes(van).find((x) => x.side === s.side)
          plane = a ? a.box.max.y : 0
          break
        }
        case 'item': {
          const item = getProject().items.find((i) => i.id === s.itemId)
          const n = pick.faceNormal
          if (!item || !n) return
          const b = itemAABB(item)
          parentId = item.id
          if (Math.abs(n.y) > 0.7) {
            face = n.y > 0 ? 'y+' : 'y-'
            plane = n.y > 0 ? b.max.y : b.min.y
          } else if (Math.abs(n.x) > Math.abs(n.z)) {
            face = n.x > 0 ? 'x+' : 'x-'
            plane = n.x > 0 ? b.max.x : b.min.x
          } else {
            face = n.z > 0 ? 'z+' : 'z-'
            plane = n.z > 0 ? b.max.z : b.min.z
          }
          break
        }
      }
      const axis = faceAxis(face)
      const axes = (['x', 'y', 'z'] as Axis[]).filter((a) => a !== axis)
      const raw = { ...pick.hit.point, [axis]: plane } as Vec3
      const { point, guides } = snapPoint(raw, axes, ctx)
      it().set({
        pushpull: {
          phase: 'rect',
          face,
          plane,
          a: { ...point, [axis]: plane } as Vec3,
          b: { ...point, [axis]: plane } as Vec3,
          height: 0,
          parentId,
        },
        guides,
      })
    }

    const dragRect = () => {
      const pp = it().pushpull
      if (!pp || pp.phase !== 'rect') return
      const axis = faceAxis(pp.face)
      const axes = (['x', 'y', 'z'] as Axis[]).filter((a) => a !== axis)
      const p = rayPlane(rayInMm(raycaster, root()), axis, pp.plane)
      if (!p) return
      const { point, guides } = snapPoint(p, axes, makeCtx())
      it().set({ pushpull: { ...pp, b: { ...point, [axis]: pp.plane } as Vec3 }, guides })
    }

    const dragExtrude = (e?: PointerEvent) => {
      const pp = it().pushpull
      if (!pp || pp.phase !== 'extrude') return
      const axis = faceAxis(pp.face)
      const sign = faceSign(pp.face)
      const centre = { x: (pp.a.x + pp.b.x) / 2, y: (pp.a.y + pp.b.y) / 2, z: (pp.a.z + pp.b.z) / 2 }
      const ray = rayInMm(raycaster, root())
      let h: number
      if (pp.typed) {
        h = Number(pp.typed) || 0
      } else if (Math.abs(ray.dir[axis]) > 0.92 && pp.originPx !== undefined && e) {
        // Looking straight along the pull direction (e.g. the top view pulling up off the floor), so the
        // ray cannot measure it. Fall back to vertical mouse travel, one screen pixel at a time.
        const cam = camera as THREE.OrthographicCamera & THREE.PerspectiveCamera
        const h3 = sizeRef.current.height
        const mmPerPx = cam.isOrthographicCamera
          ? ((cam.top - cam.bottom) / cam.zoom / h3) * 1000
          : ((2 *
              Math.tan((cam.fov * Math.PI) / 360) *
              cam.position.distanceTo(
                new THREE.Vector3(centre.x, centre.y, centre.z).multiplyScalar(0.001),
              )) /
              h3) *
            1000
        h = (pp.originPx - e.clientY) * mmPerPx * (sign > 0 ? 1 : -1)
      } else {
        h = sign * (closestOnAxis(ray, centre, axis) - pp.plane)
      }
      const ctx = makeCtx()
      const far = pp.plane + sign * h
      const box = { min: { ...pp.a }, max: { ...pp.b } }
      for (const a of ['x', 'y', 'z'] as Axis[]) {
        box.min[a] = Math.min(pp.a[a], pp.b[a])
        box.max[a] = Math.max(pp.a[a], pp.b[a])
      }
      box.min[axis] = box.max[axis] = far
      const res = ctx.settings.snapToObjects
        ? bestSnap(far, 0, axisTargets(axis, box, ctx), ctx.settings.thresholdMm)
        : null
      if (pp.typed) {
        /* typed values are exact: no snapping */
      } else if (res) h = sign * (far + res.delta - pp.plane)
      else if (ctx.settings.gridMm > 0) h = Math.round(h / ctx.settings.gridMm) * ctx.settings.gridMm
      h = Math.min(4000, Math.max(0, h))
      it().set({
        pushpull: { ...pp, height: h },
        guides: res
          ? [{ axis, value: far + res.delta, kind: res.target.kind, centre, size: v3(0, 0, 0) }]
          : [],
      })
    }

    // ------------------------------------------------------------ draw
    const drawPoint = (e: PointerEvent): Pt | null => {
      const p = rayPlane(rayInMm(raycaster, root()), 'y', 0)
      if (!p) return null
      const ctx = makeCtx()
      const pts = it().draw?.points ?? []
      const last = pts[pts.length - 1]
      let axes: Axis[] = ['x', 'z']
      const raw = { ...p }
      if (last && !e.altKey) {
        if (Math.abs(p.x - last[0]) >= Math.abs(p.z - last[1])) {
          raw.z = last[1]
          axes = ['x']
        } else {
          raw.x = last[0]
          axes = ['z']
        }
      }
      const { point, guides } = snapPoint(raw, axes, ctx)
      it().set({ guides })
      return [point.x, point.z]
    }

    const finishDraw = () => {
      const d = it().draw
      if (!d || d.points.length < 3) return
      ui().set({ drawHeightPrompt: { points: d.points } })
      it().set({ draw: null, guides: [] })
    }

    // ------------------------------------------------------------ events
    const onDown = (e: PointerEvent) => {
      if (e.button !== 0 || ui().cameraMode === 'walk') return
      aim(e)
      const tool = ui().tool
      if (tool === 'select') {
        const pick = raycastRoot(raycaster, root())
        if (pick?.kind === 'handle') return beginResize(pick.face, pick.itemId, e)
        if (pick?.kind === 'poly') return beginPoly(pick.itemId, pick.index, pick.part, e)
        if (pick?.kind === 'hit' && pick.itemId) return beginMove(pick, pick.itemId, e)
        if (isOrtho() || e.shiftKey) {
          gesture.current = { type: 'box', x0: e.clientX, y0: e.clientY, additive: e.shiftKey }
          setControls(false)
          return
        }
        gesture.current = { type: 'click', startPx: [e.clientX, e.clientY], what: 'empty' }
      } else if (tool === 'place') {
        gesture.current = { type: 'click', startPx: [e.clientX, e.clientY], what: 'place' }
      } else if (tool === 'ruler') {
        gesture.current = { type: 'click', startPx: [e.clientX, e.clientY], what: 'ruler' }
      } else if (tool === 'pushpull') {
        const pp = it().pushpull
        if (pp?.phase === 'extrude') {
          if (pp.height >= 20) {
            createBox(pp.face, pp.plane, pp.a, pp.b, pp.height, pp.parentId)
            it().set({ pushpull: null, guides: [] })
          }
          return
        }
        const pick = raycastRoot(raycaster, root(), { handles: false })
        if (pick?.kind === 'hit') {
          startRect(pick)
          gesture.current = { type: 'pp-rect', startPx: [e.clientX, e.clientY] }
          setControls(false)
        }
      } else if (tool === 'draw') {
        const pt = drawPoint(e)
        if (!pt) return
        const d = it().draw
        if (
          d &&
          d.points.length >= 3 &&
          Math.hypot(pt[0] - (d.points[0] as Pt)[0], pt[1] - (d.points[0] as Pt)[1]) <
            Math.max(120, ui().settings.thresholdMm * 2)
        ) {
          finishDraw()
        } else {
          it().set({ draw: { points: [...(d?.points ?? []), pt], cursor: pt } })
        }
        setControls(false)
        gesture.current = { type: 'click', startPx: [e.clientX, e.clientY], what: 'empty' }
      }
    }

    const onMove = (e: PointerEvent) => {
      const mode = ui().cameraMode
      if (mode === 'walk') return
      const g = gesture.current
      aim(e)
      it().set({ dragging: g !== null && g.type !== 'click' })
      if (g?.type === 'move') {
        if (!g.started && dist(g.startPx, e) > CLICK_PX) g.started = true
        if (g.started) doMove(g)
        return
      }
      if (g?.type === 'resize') {
        if (!g.started && dist(g.startPx, e) > 2) g.started = true
        if (g.started) doResize(g)
        return
      }
      if (g?.type === 'poly') {
        if (!g.started && dist(g.startPx, e) > 2) g.started = true
        if (g.started) doPoly(g, e.altKey)
        return
      }
      if (g?.type === 'box') {
        const r = el.getBoundingClientRect()
        it().set({
          boxSelect: { x0: g.x0 - r.left, y0: g.y0 - r.top, x1: e.clientX - r.left, y1: e.clientY - r.top },
        })
        return
      }
      if (g?.type === 'pp-rect') return dragRect()
      const tool = ui().tool
      if (tool === 'place') return updateGhost(e)
      if (tool === 'pushpull') {
        if (it().pushpull?.phase === 'extrude') return dragExtrude(e)
        return
      }
      if (tool === 'draw') {
        const pt = drawPoint(e)
        if (pt) it().set({ draw: { points: it().draw?.points ?? [], cursor: pt } })
        return
      }
      if (tool === 'ruler') {
        const p = raycastRoot(raycaster, root(), { handles: false })
        const hit = p?.kind === 'hit' ? p.hit.point : rayPlane(rayInMm(raycaster, root()), 'y', 0)
        if (hit) {
          const { point, guides } = snapPoint(hit, ['x', 'y', 'z'], makeCtx())
          it().set({ rulerCursor: point, guides })
        }
        return
      }
      // plain hover
      const pick = raycastRoot(raycaster, root())
      if (pick?.kind === 'handle') {
        el.style.cursor = 'grab'
        it().set({ hoverFace: { itemId: pick.itemId, face: pick.face } })
      } else if (pick?.kind === 'poly') {
        el.style.cursor = 'move'
      } else {
        el.style.cursor = pick?.kind === 'hit' && pick.itemId ? 'pointer' : ''
        ui().setHover(pick?.kind === 'hit' ? (pick.itemId ?? null) : null)
        if (it().hoverFace) it().set({ hoverFace: null })
      }
    }

    const onUp = (e: PointerEvent) => {
      const g = gesture.current
      gesture.current = null
      setControls(true)
      it().set({ dragging: false })
      if (!g) return
      if (g.type === 'move' || g.type === 'resize' || g.type === 'poly') {
        useProjectStore.getState().commitTx()
        it().set({ guides: [] })
        return
      }
      if (g.type === 'box') {
        const rect = it().boxSelect
        it().set({ boxSelect: null })
        if (!rect || Math.hypot(rect.x1 - rect.x0, rect.y1 - rect.y0) < CLICK_PX) {
          if (!g.additive) ui().select([])
          return
        }
        const r = el.getBoundingClientRect()
        const minX = Math.min(rect.x0, rect.x1)
        const maxX = Math.max(rect.x0, rect.x1)
        const minY = Math.min(rect.y0, rect.y1)
        const maxY = Math.max(rect.y0, rect.y1)
        const hits = getProject().items.filter((i) => {
          if (i.hidden) return false
          const c = aabbCentre(itemAABB(i))
          const v = new THREE.Vector3(c.x, c.y, c.z)
          root().localToWorld(v)
          v.project(camera)
          const sx = ((v.x + 1) / 2) * r.width
          const sy = ((1 - v.y) / 2) * r.height
          return sx >= minX && sx <= maxX && sy >= minY && sy <= maxY
        })
        const ids = hits.map((h) => h.id)
        ui().select(g.additive ? [...new Set([...ui().selection, ...ids])] : ids)
        return
      }
      if (g.type === 'pp-rect') {
        const pp = it().pushpull
        if (pp && pp.phase === 'rect') {
          const axis = faceAxis(pp.face)
          const w = (['x', 'y', 'z'] as Axis[])
            .filter((a) => a !== axis)
            .map((a) => Math.abs(pp.b[a] - pp.a[a]))
          if (w.every((v) => v >= 20))
            it().set({
              pushpull: { ...pp, phase: 'extrude', height: 0, originPx: e.clientY, typed: undefined },
              guides: [],
            })
          else it().set({ pushpull: null, guides: [] })
        }
        return
      }
      if (g.type === 'click' && dist(g.startPx, e) <= CLICK_PX) {
        aim(e)
        if (g.what === 'place') {
          const gh = it().ghost
          const partId = ui().placingPartId
          if (gh && partId) {
            if (gh.valid) {
              placeFromGhost(partId, {
                position: gh.item.position,
                yaw: gh.item.yaw,
                extents: itemExtents(gh.item),
                guides: [],
                parentId: gh.item.parentId,
                valid: true,
              })
              ui().set({ tool: 'place' })
            } else if (gh.reason) ui().showToast(gh.reason)
          }
        } else if (g.what === 'ruler') {
          const p = raycastRoot(raycaster, root(), { handles: false })
          const hit = p?.kind === 'hit' ? p.hit.point : rayPlane(rayInMm(raycaster, root()), 'y', 0)
          if (hit) {
            const { point } = snapPoint(hit, ['x', 'y', 'z'], makeCtx())
            const start = it().rulerStart
            if (!start) it().set({ rulerStart: point })
            else {
              ui().set({ rulers: [...ui().rulers, { a: start, b: point }] })
              it().set({ rulerStart: null })
            }
          }
        } else if (ui().tool === 'select') {
          ui().select([])
        }
      }
    }

    const onContext = (e: Event) => {
      if (ui().tool !== 'select' || ui().cameraMode === 'walk') {
        // Right click cancels the active tool step, like Escape
        if (
          ui().tool === 'place' ||
          ui().tool === 'pushpull' ||
          ui().tool === 'draw' ||
          ui().tool === 'ruler'
        )
          e.preventDefault()
      }
    }

    const onDblClick = () => {
      if (ui().tool === 'draw') {
        const d = it().draw
        if (d && d.points.length >= 4) {
          // the double click already added a duplicate point; drop it
          it().set({ draw: { ...d, points: d.points.slice(0, -1) } })
          finishDraw()
        }
      }
    }

    el.addEventListener('pointerdown', onDown, { capture: true })
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    el.addEventListener('contextmenu', onContext)
    el.addEventListener('dblclick', onDblClick)
    return () => {
      el.removeEventListener('pointerdown', onDown, { capture: true })
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      el.removeEventListener('contextmenu', onContext)
      el.removeEventListener('dblclick', onDblClick)
    }
  }, [gl, camera, raycaster, rootRef])

  // Footprint height prompt result is applied from the UI; Enter closes an open polygon.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const d = useInteraction.getState().draw
      if (e.key === 'Enter' && d && d.points.length >= 3) {
        useUI.getState().set({ drawHeightPrompt: { points: d.points } })
        useInteraction.getState().set({ draw: null, guides: [] })
      }
      const pp = useInteraction.getState().pushpull
      if (pp?.phase === 'extrude' && useUI.getState().tool === 'pushpull') {
        if (/^[0-9]$/.test(e.key) || e.key === 'Backspace') {
          e.preventDefault()
          const cur = pp.typed ?? ''
          const typed = e.key === 'Backspace' ? cur.slice(0, -1) : (cur + e.key).slice(0, 5)
          useInteraction.getState().set({
            pushpull: { ...pp, typed: typed || undefined, height: typed ? Number(typed) : pp.height },
          })
          return
        }
        if (e.key === 'Enter' && pp.height >= 20) {
          createBox(pp.face, pp.plane, pp.a, pp.b, pp.height, pp.parentId)
          useInteraction.getState().set({ pushpull: null, guides: [] })
          return
        }
      }
      if (e.key === 'Backspace' && d && useUI.getState().tool === 'draw') {
        useInteraction.getState().set({ draw: { ...d, points: d.points.slice(0, -1) } })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return null
}
