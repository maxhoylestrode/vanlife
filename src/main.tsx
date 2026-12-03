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
  ]).then(([ui, project, inter, ops, cat, dev]) => {
    ;(window as unknown as Record<string, unknown>).__vanlife = {
      ui: ui.useUI,
      project: project.useProjectStore,
      interaction: inter.useInteraction,
      ops,
      catalog: cat.catalog,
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
