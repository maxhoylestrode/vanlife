import { useEffect, useRef, useState } from 'react'
import { useProject, useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import type { CameraMode, Tool } from '@/store/ui'
import { Btn, cx } from './kit'
import {
  copyShareLink,
  exportBomCsv,
  exportCutListCsv,
  exportProjectJson,
  exportScreenshot,
  importProjectFile,
  newProject,
} from '@/app/exports'

const CAMERAS: { id: CameraMode; label: string; key: string }[] = [
  { id: 'orbit', label: 'Orbit', key: '1' },
  { id: 'walk', label: 'Walk', key: '2' },
  { id: 'top', label: 'Top', key: '3' },
  { id: 'side', label: 'Side', key: '4' },
]

const TOOLS: { id: Tool; label: string; key: string; title: string }[] = [
  { id: 'select', label: 'Select', key: 'V', title: 'Select, move and resize' },
  { id: 'ruler', label: 'Measure', key: 'M', title: 'Ruler: click two points' },
  {
    id: 'pushpull',
    label: 'Push/Pull',
    key: 'P',
    title: 'Draw a rectangle on a surface, then pull it into a box',
  },
  { id: 'draw', label: 'Floorplan', key: 'F', title: 'Draw a polygon footprint, then give it a height' },
]

function Segmented<T extends string>({
  items,
  value,
  onChange,
}: {
  items: { id: T; label: string; key: string; title?: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div className="flex rounded-lg bg-black/5 p-0.5" role="group">
      {items.map((i) => (
        <button
          key={i.id}
          title={`${i.title ?? i.label} (${i.key})`}
          aria-pressed={value === i.id}
          onClick={() => onChange(i.id)}
          className={cx(
            'rounded-md px-2.5 py-1 text-[12px] font-medium transition-colors',
            value === i.id ? 'bg-white text-ink shadow-sm' : 'text-ink-soft hover:text-ink',
          )}
        >
          {i.label}
        </button>
      ))}
    </div>
  )
}

function ExportMenu() {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const close = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('pointerdown', close)
    return () => window.removeEventListener('pointerdown', close)
  }, [open])
  const run = (fn: () => unknown) => () => {
    setOpen(false)
    void fn()
  }
  const items: [string, () => unknown][] = [
    ['Screenshot (PNG)', exportScreenshot],
    ['Bill of materials (CSV)', exportBomCsv],
    ['Cut list (CSV)', exportCutListCsv],
    ['Quote (PDF)', async () => (await import('@/app/quote')).exportQuotePdf()],
    ['Copy share link', copyShareLink],
    ['Save project file (JSON)', exportProjectJson],
    ['Open project file...', importProjectFile],
  ]
  return (
    <div className="relative" ref={ref}>
      <Btn variant="solid" onClick={() => setOpen(!open)} aria-expanded={open} aria-haspopup="menu">
        Export
      </Btn>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-40 mt-1 w-56 rounded-lg border border-line bg-white py-1 shadow-xl"
        >
          {items.map(([label, fn]) => (
            <button
              key={label}
              role="menuitem"
              onClick={run(fn)}
              className="block w-full px-3 py-1.5 text-left text-[13px] hover:bg-black/5"
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function TopBar() {
  const name = useProject((p) => p.name)
  const canUndo = useProjectStore((s) => s.history.past.length > 0 || !!s.tx)
  const canRedo = useProjectStore((s) => s.history.future.length > 0)
  const brand = useUI((s) => s.settings.brandName)
  const camera = useUI((s) => s.cameraMode)
  const tool = useUI((s) => (s.tool === 'place' ? 'select' : s.tool))
  const ui = useUI.getState

  return (
    <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-white px-3">
      <div className="flex items-center gap-2">
        <span className="inline-block h-5 w-5 rounded bg-accent" aria-hidden />
        <span className="text-[14px] font-semibold tracking-tight">{brand}</span>
      </div>
      <input
        aria-label="Project name"
        value={name}
        onChange={(e) => useProjectStore.getState().apply((p) => ({ ...p, name: e.target.value }))}
        onKeyDown={(e) => e.stopPropagation()}
        className="w-44 rounded-md border border-transparent px-2 py-1 text-[13px] font-medium hover:border-line focus:border-line"
      />
      <div className="flex items-center">
        <Btn onClick={() => useProjectStore.getState().undo()} disabled={!canUndo} title="Undo (Ctrl+Z)">
          Undo
        </Btn>
        <Btn onClick={() => useProjectStore.getState().redo()} disabled={!canRedo} title="Redo (Ctrl+Y)">
          Redo
        </Btn>
      </div>
      <Segmented items={CAMERAS} value={camera} onChange={(m) => ui().setCameraMode(m)} />
      <Segmented items={TOOLS} value={tool} onChange={(t) => ui().setTool(t)} />
      <div className="ml-auto flex items-center gap-1">
        <Btn onClick={() => ui().set({ projectsOpen: true })}>Projects</Btn>
        <Btn onClick={() => ui().set({ renderOpen: true })} title="Render (E)">
          Render
        </Btn>
        <Btn onClick={() => ui().set({ settingsOpen: true })}>Settings</Btn>
        <Btn onClick={() => ui().set({ helpOpen: true })} title="Shortcuts (?)" aria-label="Help">
          ?
        </Btn>
        <ExportMenu />
      </div>
    </header>
  )
}

export { newProject }
