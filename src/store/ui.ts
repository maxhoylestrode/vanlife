import { create } from 'zustand'
import { DEFAULT_SNAP } from '@/snapping/targets'
import type { SnapSettings } from '@/snapping/targets'
import { DEFAULT_WARNING_SETTINGS } from '@/lib/warnings'
import type { WarningSettings } from '@/lib/warnings'
import type { Face, SurfaceId, Vec3 } from '@/lib/types'

export type Tool = 'select' | 'place' | 'pushpull' | 'draw' | 'ruler'
export type CameraMode = 'orbit' | 'walk' | 'top' | 'side'
export type LightingPreset = 'day' | 'evening' | 'leds'
export type TextureQuality = '1k' | '2k' | '4k'
export type RightTab = 'properties' | 'warnings' | 'summary' | 'surfaces'

export interface Settings extends SnapSettings, WarningSettings {
  lighting: LightingPreset
  textureQuality: TextureQuality
  cutaway: boolean
  /** Draw parts from their modelled GLBs (off: simple procedural shapes). */
  detailedModels: boolean
  shadows: boolean
  ssao: boolean
  showDimensions: boolean
  showStats: boolean
  showWarningMarkers: boolean
  brandName: string
  brandAccent: string
}

export const DEFAULT_SETTINGS: Settings = {
  ...DEFAULT_SNAP,
  ...DEFAULT_WARNING_SETTINGS,
  lighting: 'day',
  textureQuality: '1k',
  cutaway: true,
  detailedModels: true,
  shadows: true,
  ssao: false,
  showDimensions: true,
  showStats: false,
  showWarningMarkers: true,
  brandName: 'Vanlife Planner',
  brandAccent: '#d9772b',
}

const SETTINGS_KEY = 'vanlife.settings.v1'

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) return { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<Settings>) }
  } catch {
    /* storage blocked or corrupt: fall back to defaults */
  }
  return DEFAULT_SETTINGS
}

export interface Ruler {
  a: Vec3
  b: Vec3
}

export interface PushPullTarget {
  /** Plane the rectangle is drawn on: the surface's inward-facing normal and its coordinate. */
  face: Face
  plane: number
  surface: SurfaceId | 'item'
  itemId?: string
}

interface UIState {
  tool: Tool
  cameraMode: CameraMode
  selection: string[]
  hoverId: string | null
  placingPartId: string | null
  /** Extra rotation the user applied while placing (added to automatic wall orientation). */
  manualYaw: number
  settings: Settings
  rightTab: RightTab
  helpOpen: boolean
  settingsOpen: boolean
  renderOpen: boolean
  projectsOpen: boolean
  rulers: Ruler[]
  toast: string | null
  /** Pending footprint-draw height prompt. */
  drawHeightPrompt: { points: [number, number][] } | null

  setTool: (t: Tool) => void
  setCameraMode: (m: CameraMode) => void
  select: (ids: string[]) => void
  toggleSelect: (id: string) => void
  setHover: (id: string | null) => void
  startPlacing: (partId: string) => void
  stopPlacing: () => void
  rotatePlacing: (deg: number) => void
  updateSettings: (patch: Partial<Settings>) => void
  setRightTab: (t: RightTab) => void
  set: (patch: Partial<UIState>) => void
  showToast: (msg: string) => void
}

let toastTimer: ReturnType<typeof setTimeout> | undefined

export const useUI = create<UIState>((set, get) => ({
  tool: 'select',
  cameraMode: 'orbit',
  selection: [],
  hoverId: null,
  placingPartId: null,
  manualYaw: 0,
  settings: loadSettings(),
  rightTab: 'properties',
  helpOpen: false,
  settingsOpen: false,
  renderOpen: false,
  projectsOpen: false,
  rulers: [],
  toast: null,
  drawHeightPrompt: null,

  setTool: (tool) =>
    set({ tool, placingPartId: tool === 'place' ? get().placingPartId : null, manualYaw: 0 }),
  setCameraMode: (cameraMode) => set({ cameraMode }),
  select: (selection) => set({ selection }),
  toggleSelect: (id) => {
    const cur = get().selection
    set({ selection: cur.includes(id) ? cur.filter((s) => s !== id) : [...cur, id] })
  },
  setHover: (hoverId) => set({ hoverId }),
  startPlacing: (placingPartId) => set({ tool: 'place', placingPartId, manualYaw: 0, selection: [] }),
  stopPlacing: () => set({ tool: 'select', placingPartId: null, manualYaw: 0 }),
  rotatePlacing: (deg) => set({ manualYaw: (((get().manualYaw + deg) % 360) + 360) % 360 }),
  updateSettings: (patch) => {
    const settings = { ...get().settings, ...patch }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings))
    } catch {
      /* ignore */
    }
    set({ settings })
  },
  setRightTab: (rightTab) => set({ rightTab }),
  set: (patch) => set(patch),
  showToast: (toast) => {
    set({ toast })
    clearTimeout(toastTimer)
    toastTimer = setTimeout(() => set({ toast: null }), 3200)
  },
}))
