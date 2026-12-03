import { catalog } from '@/data/catalog'
import { buildBom, bomCsv, itemDisplayName } from '@/lib/bom'
import { buildCutList, cutListCsv } from '@/lib/cutlist'
import { getProject, useProjectStore } from '@/store/project'
import { downloadText, safeFilename } from '@/store/persist'
import { useUI } from '@/store/ui'
import { migrateProject } from '@/lib/migrate'
import { shareUrl } from '@/lib/share'
import { createProject } from '@/lib/ops'
import { DEFAULT_VAN_ID } from '@/data/catalog'
import { viewportApi } from '@/scene/Viewport'
import { resetInteraction } from '@/tools/state'

const toast = (m: string) => useUI.getState().showToast(m)
const base = () => safeFilename(getProject().name)

export function exportProjectJson() {
  downloadText(`${base()}.vanlife.json`, JSON.stringify(getProject(), null, 2), 'application/json')
}

export function exportBomCsv() {
  downloadText(`${base()}-bom.csv`, bomCsv(buildBom(getProject(), catalog)), 'text/csv')
}

export function exportCutListCsv() {
  const p = getProject()
  const plans = buildCutList(p.items, catalog, (it) => itemDisplayName(it, catalog))
  downloadText(`${base()}-cutlist.csv`, cutListCsv(plans), 'text/csv')
}

export async function exportScreenshot() {
  const blob = await viewportApi.screenshot()
  if (!blob) return toast('Nothing to capture yet')
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${base()}.png`
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export async function copyShareLink() {
  const url = shareUrl(getProject())
  try {
    await navigator.clipboard.writeText(url)
    toast(`Share link copied (${Math.round(url.length / 1000)} kB). Anyone with it can open this design.`)
  } catch {
    window.prompt('Copy this share link', url)
  }
  return url
}

export function newProject(vanId = getProject().vanId || DEFAULT_VAN_ID) {
  useProjectStore.getState().load(createProject(vanId))
  useUI.getState().select([])
  resetInteraction()
}

export function openProject(p: ReturnType<typeof getProject>) {
  useProjectStore.getState().load(p)
  useUI.getState().select([])
  resetInteraction()
}

export function importProjectFile() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.json,application/json'
  input.onchange = async () => {
    const f = input.files?.[0]
    if (!f) return
    try {
      openProject(migrateProject(JSON.parse(await f.text())))
      toast(`Opened ${f.name}`)
    } catch (e) {
      toast(`Could not open that file: ${(e as Error).message}`)
    }
  }
  input.click()
}
