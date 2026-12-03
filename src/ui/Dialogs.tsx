import { useEffect, useRef, useState } from 'react'
import { catalog } from '@/data/catalog'
import { useUI } from '@/store/ui'
import type { LightingPreset, TextureQuality } from '@/store/ui'
import { useProject, useProjectStore, getProject } from '@/store/project'
import { deleteFromLibrary, listLibrary, loadFromLibrary, saveToLibrary } from '@/store/persist'
import type { LibraryEntry } from '@/store/persist'
import { createExtrusion } from '@/tools/actions'
import { Btn, Modal, NumField, Toggle } from './kit'
import { newProject, openProject } from '@/app/exports'
import { polygonArea } from '@/lib/geometry'

const SHORTCUTS: [string, string][] = [
  ['V', 'Select tool'],
  ['M', 'Measure (ruler)'],
  ['P', 'Push/pull a box from a surface'],
  ['F', 'Draw a floorplan footprint'],
  ['1 2 3 4', 'Orbit, Walk, Top, Side camera'],
  ['Del', 'Delete selection'],
  ['Ctrl+Z / Ctrl+Y', 'Undo / redo'],
  ['Ctrl+C / Ctrl+V', 'Copy / paste'],
  ['Ctrl+D', 'Duplicate'],
  ['Ctrl+A', 'Select all'],
  ['Ctrl+S', 'Save project file'],
  ['R / Shift+R', 'Rotate 90 degrees'],
  ['X', 'Mirror across the centre line'],
  ['G / Shift+G', 'Group / ungroup'],
  ['L', 'Lock or unlock'],
  ['H / Shift+H', 'Hide / show all'],
  ['Arrows', 'Nudge by one grid step (Shift: 10x)'],
  ['Page Up / Down', 'Nudge up / down'],
  ['Shift+click', 'Add to selection'],
  ['Alt (while dragging)', 'Skip snapping'],
  ['E', 'Render'],
  ['Esc', 'Cancel, close, deselect'],
  ['?', 'This list'],
]

export function HelpDialog() {
  const close = () => useUI.getState().set({ helpOpen: false })
  return (
    <Modal title="Shortcuts and tips" onClose={close}>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-[13px]">
        {SHORTCUTS.map(([k, v]) => (
          <div key={k} className="contents">
            <dt>
              <kbd className="rounded border border-line bg-black/5 px-1.5 py-0.5 text-[11px] font-medium">
                {k}
              </kbd>
            </dt>
            <dd className="text-ink-soft">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-[12px] text-ink-soft">
        Dimensions are millimetres. Left and right are as seen from the driver's seat facing forward, so the
        sliding door is on the left. Warnings are advice only, nothing stops you building it your way.
      </p>
    </Modal>
  )
}

export function SettingsDialog() {
  const s = useUI((st) => st.settings)
  const up = useUI((st) => st.updateSettings)
  const close = () => useUI.getState().set({ settingsOpen: false })
  return (
    <Modal title="Settings" onClose={close}>
      <div className="space-y-4">
        <div>
          <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">Snapping</h3>
          <Toggle
            label="Snap to walls, ribs and other parts"
            checked={s.snapToObjects}
            onChange={(v) => up({ snapToObjects: v })}
          />
          <div className="mt-1 grid grid-cols-2 gap-3">
            <label className="text-[12px]">
              Grid
              <select
                value={s.gridMm}
                onChange={(e) => up({ gridMm: Number(e.target.value) })}
                className="mt-0.5 w-full rounded border border-line bg-white px-1.5 py-1"
              >
                {[0, 5, 10, 25, 50, 100].map((g) => (
                  <option key={g} value={g}>
                    {g ? `${g} mm` : 'Off'}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-[12px]">
              Angle snap
              <select
                value={s.angleStepDeg}
                onChange={(e) => up({ angleStepDeg: Number(e.target.value) })}
                className="mt-0.5 w-full rounded border border-line bg-white px-1.5 py-1"
              >
                {[0, 5, 15, 45, 90].map((g) => (
                  <option key={g} value={g}>
                    {g ? `${g} deg` : 'Free'}
                  </option>
                ))}
              </select>
            </label>
          </div>
        </div>
        <div>
          <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">Look</h3>
          <label className="block text-[12px]">
            Lighting
            <select
              value={s.lighting}
              onChange={(e) => up({ lighting: e.target.value as LightingPreset })}
              className="mt-0.5 w-full rounded border border-line bg-white px-1.5 py-1"
            >
              <option value="day">Daylight</option>
              <option value="evening">Evening</option>
              <option value="leds">LED strips at night</option>
            </select>
          </label>
          <label className="mt-2 block text-[12px]">
            Texture quality
            <select
              value={s.textureQuality}
              onChange={(e) => up({ textureQuality: e.target.value as TextureQuality })}
              className="mt-0.5 w-full rounded border border-line bg-white px-1.5 py-1"
            >
              <option value="1k">1K (bundled, fastest)</option>
              <option value="2k">2K (streams from Poly Haven)</option>
              <option value="4k">4K (streams from Poly Haven, heavy)</option>
            </select>
          </label>
          <Toggle
            label="Cutaway (hide the near wall and roof in orbit view)"
            checked={s.cutaway}
            onChange={(v) => up({ cutaway: v })}
          />
          <Toggle
            label="Detailed part models (off: simple shapes, lighter on slow machines)"
            checked={s.detailedModels}
            onChange={(v) => up({ detailedModels: v })}
          />
          <Toggle label="Shadows" checked={s.shadows} onChange={(v) => up({ shadows: v })} />
          <Toggle
            label="Ambient occlusion (slower, nicer contact shadows)"
            checked={s.ssao}
            onChange={(v) => up({ ssao: v })}
          />
          <Toggle
            label="Show dimensions on selection"
            checked={s.showDimensions}
            onChange={(v) => up({ showDimensions: v })}
          />
          <Toggle
            label="Show warning markers in 3D"
            checked={s.showWarningMarkers}
            onChange={(v) => up({ showWarningMarkers: v })}
          />
          <Toggle label="Show frame rate" checked={s.showStats} onChange={(v) => up({ showStats: v })} />
        </div>
        <div>
          <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">
            Warning thresholds
          </h3>
          <div className="grid grid-cols-1 gap-1">
            <NumField
              label=""
              title="Minimum walkway"
              value={s.minWalkwayMm}
              min={100}
              onCommit={(v) => up({ minWalkwayMm: v })}
            />
            <NumField
              label=""
              title="Minimum bed length"
              value={s.minBedLengthMm}
              min={1000}
              onCommit={(v) => up({ minBedLengthMm: v })}
            />
            <NumField
              label=""
              title="Minimum bed headroom"
              value={s.minBedHeadroomMm}
              min={300}
              onCommit={(v) => up({ minBedHeadroomMm: v })}
            />
          </div>
          <p className="mt-1 text-[11px] text-ink-soft">
            Walkway, bed length and bed headroom, in that order.
          </p>
        </div>
        <div>
          <h3 className="mb-1 text-[11px] font-semibold tracking-wider text-ink-soft uppercase">
            White label
          </h3>
          <label className="block text-[12px]">
            Name shown in the app and on quotes
            <input
              value={s.brandName}
              onChange={(e) => up({ brandName: e.target.value })}
              onKeyDown={(e) => e.stopPropagation()}
              className="mt-0.5 w-full rounded border border-line px-2 py-1"
            />
          </label>
          <label className="mt-2 flex items-center gap-2 text-[12px]">
            Accent colour
            <input
              type="color"
              value={s.brandAccent}
              onChange={(e) => up({ brandAccent: e.target.value })}
              className="h-6 w-10 cursor-pointer rounded border border-line"
            />
          </label>
        </div>
      </div>
    </Modal>
  )
}

export function ProjectsDialog() {
  const close = () => useUI.getState().set({ projectsOpen: false })
  const [lib, setLib] = useState<LibraryEntry[]>(() => listLibrary())
  const current = useProject((p) => p)
  const refresh = () => setLib(listLibrary())
  const [newVan, setNewVan] = useState(current.vanId)
  return (
    <Modal title="Projects" onClose={close}>
      <div className="mb-4 space-y-2 rounded-lg bg-black/[0.03] p-3">
        <label className="block text-[12px]">
          Customer (shown on the quote)
          <input
            value={current.customer ?? ''}
            onChange={(e) => {
              useProjectStore.getState().apply((p) => ({ ...p, customer: e.target.value || undefined }))
            }}
            onKeyDown={(e) => e.stopPropagation()}
            className="mt-0.5 w-full rounded border border-line bg-white px-2 py-1"
          />
        </label>
        <div className="flex flex-wrap gap-2">
          <Btn
            variant="solid"
            onClick={() => (
              saveToLibrary(getProject()),
              refresh(),
              useUI.getState().showToast('Saved to your library')
            )}
          >
            Save current
          </Btn>
          <select
            aria-label="Van for a new project"
            value={newVan}
            onChange={(e) => setNewVan(e.target.value)}
            className="min-w-0 max-w-52 rounded border border-line bg-white px-1.5 py-1 text-[12px]"
          >
            {Object.values(catalog.vans).map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </select>
          <Btn
            onClick={() => {
              newProject(newVan)
              close()
            }}
          >
            New project
          </Btn>
        </div>
        <p className="text-[11px] text-ink-soft">
          Projects are stored in this browser only. Use Export, Save project file to keep a copy or move it to
          another device.
        </p>
      </div>
      {!lib.length && <p className="text-ink-soft">No saved projects yet.</p>}
      <ul className="divide-y divide-line">
        {lib.map((e) => (
          <li key={e.id} className="flex items-center gap-2 py-2">
            <div className="min-w-0 flex-1">
              <div className="truncate font-medium">
                {e.name} {e.id === current.id && <span className="text-[11px] text-accent">(open)</span>}
              </div>
              <div className="text-[11px] text-ink-soft">
                {e.customer ? `${e.customer} · ` : ''}
                {e.items} items · {new Date(e.updatedAt).toLocaleString()}
              </div>
            </div>
            <Btn
              onClick={() => {
                try {
                  openProject(loadFromLibrary(e.id))
                  close()
                } catch (err) {
                  useUI.getState().showToast(`Could not open: ${(err as Error).message}`)
                }
              }}
            >
              Open
            </Btn>
            <Btn variant="danger" onClick={() => (deleteFromLibrary(e.id), refresh())}>
              Delete
            </Btn>
          </li>
        ))}
      </ul>
    </Modal>
  )
}

export function DrawHeightDialog() {
  const prompt = useUI((s) => s.drawHeightPrompt)
  const [h, setH] = useState(900)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.querySelector('input')?.focus(), [])
  if (!prompt) return null
  const world = prompt.points
  const area = polygonArea(world) / 1e6
  const close = () => useUI.getState().set({ drawHeightPrompt: null })
  return (
    <Modal title="How tall is it?" onClose={close}>
      <div ref={ref} className="space-y-3">
        <p className="text-[12px] text-ink-soft">
          Footprint of {world.length} corners, {area.toFixed(2)} m2. This becomes a solid unit you can resize
          and move like any other item.
        </p>
        <NumField label="" title="Height" value={h} min={20} max={2400} onCommit={setH} />
        <div className="flex justify-end gap-2">
          <Btn onClick={close}>Cancel</Btn>
          <Btn
            variant="solid"
            onClick={() => {
              createExtrusion(world, h)
              close()
              useUI.getState().setTool('select')
            }}
          >
            Create
          </Btn>
        </div>
      </div>
    </Modal>
  )
}

export function Toast() {
  const t = useUI((s) => s.toast)
  if (!t) return null
  return (
    <div
      role="status"
      className="pointer-events-none fixed bottom-12 left-1/2 z-50 max-w-[80vw] -translate-x-1/2 rounded-lg bg-ink px-4 py-2 text-[13px] text-white shadow-xl"
    >
      {t}
    </div>
  )
}

export { catalog }
