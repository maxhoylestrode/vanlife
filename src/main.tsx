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
  void Promise.all([import('@/store/ui'), import('@/store/project'), import('@/tools/state')]).then(
    ([ui, project, inter]) => {
      ;(window as unknown as Record<string, unknown>).__vanlife = {
        ui: ui.useUI,
        project: project.useProjectStore,
        interaction: inter.useInteraction,
      }
    },
  )
}
