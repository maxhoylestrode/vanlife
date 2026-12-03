import { useEffect } from 'react'
import { useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { resetInteraction, useInteraction } from '@/tools/state'
import {
  copySelection,
  deleteSelection,
  duplicateSelection,
  groupSelection,
  mirrorSelection,
  nudge,
  pasteClipboard,
  rotateSelection,
  selectAll,
  showAll,
  toggleHidden,
  toggleLock,
  ungroupSelection,
} from '@/tools/actions'
import { exportProjectJson } from './exports'

const isTyping = (t: EventTarget | null) => {
  const el = t as HTMLElement | null
  return !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
}

export function useHotkeys() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return
      const ui = useUI.getState()
      const store = useProjectStore.getState()
      const key = e.key.toLowerCase()
      const mod = e.ctrlKey || e.metaKey
      const walking = ui.cameraMode === 'walk'

      if (e.key === 'Escape') {
        store.cancelTx()
        resetInteraction()
        if (ui.helpOpen || ui.settingsOpen || ui.renderOpen || ui.projectsOpen) {
          ui.set({ helpOpen: false, settingsOpen: false, renderOpen: false, projectsOpen: false })
        } else if (ui.drawHeightPrompt) ui.set({ drawHeightPrompt: null })
        else if (ui.tool !== 'select') ui.setTool('select')
        else ui.select([])
        return
      }

      if (mod) {
        if (key === 'z') {
          e.preventDefault()
          if (e.shiftKey) store.redo()
          else store.undo()
        } else if (key === 'y') {
          e.preventDefault()
          store.redo()
        } else if (key === 'c') copySelection()
        else if (key === 'v') pasteClipboard()
        else if (key === 'd') {
          e.preventDefault()
          duplicateSelection()
        } else if (key === 'a') {
          e.preventDefault()
          selectAll()
        } else if (key === 's') {
          e.preventDefault()
          exportProjectJson()
        }
        return
      }

      // While pulling a box, digits are a typed height, not camera shortcuts.
      if (useInteraction.getState().pushpull?.phase === 'extrude') return

      // Camera modes work everywhere.
      const cams = { '1': 'orbit', '2': 'walk', '3': 'top', '4': 'side' } as const
      if (key in cams) {
        ui.setCameraMode(cams[key as keyof typeof cams])
        return
      }
      if (key === '?' || (e.key === '/' && e.shiftKey)) {
        ui.set({ helpOpen: !ui.helpOpen })
        return
      }
      if (key === 'e') {
        ui.set({ renderOpen: true })
        return
      }
      if (walking) return // WASD and friends belong to the walk controller

      switch (key) {
        case 'v':
          ui.setTool('select')
          break
        case 'm':
          ui.setTool('ruler')
          break
        case 'p':
          ui.setTool('pushpull')
          break
        case 'f':
          ui.setTool('draw')
          break
        case 'delete':
        case 'backspace':
          if (ui.tool === 'select') deleteSelection()
          else if (ui.tool === 'ruler') ui.set({ rulers: [] })
          break
        case 'r':
          if (ui.tool === 'place') ui.rotatePlacing(e.shiftKey ? -90 : 90)
          else rotateSelection(e.shiftKey ? -90 : 90)
          break
        case 'x':
          mirrorSelection()
          break
        case 'g':
          if (e.shiftKey) ungroupSelection()
          else groupSelection()
          break
        case 'l':
          toggleLock()
          break
        case 'h':
          if (e.shiftKey) {
            showAll()
          } else toggleHidden()
          break
        case 'arrowleft':
        case 'arrowright':
        case 'arrowup':
        case 'arrowdown':
        case 'pageup':
        case 'pagedown': {
          if (!ui.selection.length) return
          e.preventDefault()
          const step = (ui.settings.gridMm || 10) * (e.shiftKey ? 10 : 1)
          // Matches the top view: right on screen is the vehicle's right (-x), up is toward the cab (+z).
          if (key === 'arrowleft') nudge({ x: step, y: 0, z: 0 })
          if (key === 'arrowright') nudge({ x: -step, y: 0, z: 0 })
          if (key === 'arrowup') nudge({ x: 0, y: 0, z: step })
          if (key === 'arrowdown') nudge({ x: 0, y: 0, z: -step })
          if (key === 'pageup') nudge({ x: 0, y: step, z: 0 })
          if (key === 'pagedown') nudge({ x: 0, y: -step, z: 0 })
          break
        }
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
