import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import { App } from '@/app/App'

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

// Test hook: lets Playwright read app state. Dev builds only, stripped from production.
if (import.meta.env.DEV) {
  void Promise.all([
    import('@/store/ui'),
    import('@/store/project'),
    import('@/tools/state'),
    import('@/lib/ops'),
    import('@/data/catalog'),
    import('@/dev/exportShell'),
    import('@/scene/Viewport'),
  ]).then(([ui, project, inter, ops, cat, dev, viewport]) => {
    ;(window as unknown as Record<string, unknown>).__vanlife = {
      ui: ui.useUI,
      project: project.useProjectStore,
      interaction: inter.useInteraction,
      ops,
      catalog: cat.catalog,
      /** The 3D scene root (millimetre group), for tests that inspect what is drawn. */
      sceneRoot: () => viewport.viewportApi.three?.root ?? null,
      /** Point the orbit camera (metres) for screenshots. */
      setView: (pos: [number, number, number], target: [number, number, number]) => {
        const t = viewport.viewportApi.three
        if (!t) return
        t.camera.position.set(...pos)
        const c = t.controls as unknown as { target?: { set: (...v: number[]) => void }; update?: () => void }
        c?.target?.set(...target)
        c?.update?.()
      },
      dev: {
        exportShellGlb: async (vanId: string) => {
          const buf = await dev.exportShellGlb(cat.catalog.vans[vanId] as never)
          let bin = ''
          new Uint8Array(buf).forEach((b) => (bin += String.fromCharCode(b)))
          return btoa(bin)
        },
      },
    }
  })
}
