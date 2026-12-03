import { useUI } from '@/store/ui'
import { useInteraction } from '@/tools/state'
import { useProject } from '@/store/project'
import { catalog } from '@/data/catalog'
import { projectTotals } from '@/lib/mass-cost'
import { formatGBP } from '@/lib/bom'
import { useMemo } from 'react'
import { fmtKg } from './kit'

function hintFor(
  tool: string,
  mode: string,
  placing: string | null,
  drawing: boolean,
  ppPhase?: string,
  rulerStart?: boolean,
): string {
  if (mode === 'walk') return 'Walk: W A S D to move, drag to look, Shift to run. Press 1 to leave.'
  switch (tool) {
    case 'place':
      return `Placing ${placing ? (catalog.parts[placing]?.name ?? '') : ''}: click to drop, R rotates, hold Alt to skip snapping, Esc to cancel.`
    case 'pushpull':
      return ppPhase === 'extrude'
        ? 'Move the mouse to pull the box out and click, or type a height in mm and press Enter.'
        : 'Click and drag a rectangle on a wall, the floor or a panel, then pull it out.'
    case 'draw':
      return drawing
        ? 'Click to add corners, double-click or Enter to close, Backspace removes the last point.'
        : 'Top view works best: click the floor to start a footprint.'
    case 'ruler':
      return rulerStart
        ? 'Click the second point.'
        : 'Click two points to measure. Delete clears all rulers, Esc leaves.'
    default:
      return 'Click to select, drag to move, drag the handles to resize. Shift adds to the selection, drag empty space to box select.'
  }
}

export function StatusBar() {
  const tool = useUI((s) => s.tool)
  const mode = useUI((s) => s.cameraMode)
  const placing = useUI((s) => s.placingPartId)
  const draw = useInteraction((s) => s.draw)
  const pp = useInteraction((s) => s.pushpull)
  const rs = useInteraction((s) => s.rulerStart)
  const cursor = useInteraction((s) => s.cursorMm)
  const project = useProject((p) => p)
  const totals = useMemo(() => projectTotals(project, catalog), [project])
  const van = catalog.vans[project.vanId]
  const ghost = useInteraction((s) => s.ghost)
  return (
    <footer className="flex h-8 shrink-0 items-center gap-4 border-t border-line bg-white px-3 text-[12px] text-ink-soft">
      <span className="min-w-0 flex-1 truncate" role="status">
        {tool === 'place' && ghost && !ghost.valid && ghost.reason ? (
          <span className="text-red-600">{ghost.reason}. </span>
        ) : null}
        {hintFor(tool, mode, placing, !!draw, pp?.phase, !!rs)}
      </span>
      {cursor && tool !== 'select' && (
        <span className="tabular-nums">
          x {Math.round(cursor.x)} y {Math.round(cursor.y)} z {Math.round(cursor.z)}
        </span>
      )}
      <span className="tabular-nums">
        {fmtKg(totals.massKg)} / {van?.payloadKg ?? 0} kg
      </span>
      <span className="tabular-nums">{formatGBP(totals.cost)}</span>
    </footer>
  )
}
