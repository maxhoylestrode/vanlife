import { useEffect } from 'react'
import { restoreProject, startAutosave } from '@/store/persist'
import { useProjectStore } from '@/store/project'
import { useUI } from '@/store/ui'
import { Viewport } from '@/scene/Viewport'
import { TopBar } from '@/ui/TopBar'
import { PartsPanel } from '@/ui/PartsPanel'
import { RightPanel } from '@/ui/RightPanel'
import { StatusBar } from '@/ui/StatusBar'
import { DrawHeightDialog, HelpDialog, ProjectsDialog, SettingsDialog, Toast } from '@/ui/Dialogs'
import { RenderDialog } from '@/ui/RenderDialog'
import { useHotkeys } from './hotkeys'

// Restore once, before the first render, so there is no flash of an empty project.
const restored = restoreProject()
if (restored.project) useProjectStore.getState().load(restored.project)

export function App() {
  useHotkeys()
  const accent = useUI((s) => s.settings.brandAccent)
  const brand = useUI((s) => s.settings.brandName)
  const { helpOpen, settingsOpen, renderOpen, projectsOpen, drawHeightPrompt } = useUI()

  useEffect(() => {
    document.documentElement.style.setProperty('--accent', accent)
  }, [accent])
  useEffect(() => {
    document.title = brand
  }, [brand])
  useEffect(() => {
    if (restored.error) useUI.getState().showToast(restored.error)
    else if (restored.fromShare)
      useUI.getState().showToast('Opened a shared design. Your own project is untouched until you save.')
    return startAutosave((m) => useUI.getState().showToast(m))
  }, [])

  return (
    <div className="flex h-full flex-col">
      <TopBar />
      <div className="flex min-h-0 flex-1">
        <PartsPanel />
        <main className="relative min-w-0 flex-1 bg-canvas">
          <Viewport />
        </main>
        <RightPanel />
      </div>
      <StatusBar />
      {helpOpen && <HelpDialog />}
      {settingsOpen && <SettingsDialog />}
      {projectsOpen && <ProjectsDialog />}
      {renderOpen && <RenderDialog />}
      {drawHeightPrompt && <DrawHeightDialog />}
      <Toast />
    </div>
  )
}
