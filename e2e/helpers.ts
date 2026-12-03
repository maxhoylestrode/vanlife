/* eslint-disable @typescript-eslint/no-explicit-any -- test hook is deliberately loosely typed */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

declare global {
  interface Window {
    __vanlife: {
      ui: { getState: () => Record<string, any>; setState: (p: object) => void }
      project: { getState: () => Record<string, any> }
      interaction: { getState: () => Record<string, any> }
      ops: Record<string, any>
      catalog: Record<string, any>
      sceneRoot: () => any
      setView: (pos: [number, number, number], target: [number, number, number]) => void
    }
  }
}

/** Fresh browser storage, app loaded, test hook ready. */
export async function openFresh(page: Page) {
  await page.goto('/')
  await page.evaluate(() => localStorage.clear())
  await page.reload()
  await page.waitForFunction(() => !!window.__vanlife)
  await expect(page.getByTestId('viewport')).toBeVisible()
}

export const items = (page: Page) =>
  page.evaluate(() => window.__vanlife.project.getState().history.present.items as any[])
export const selection = (page: Page) =>
  page.evaluate(() => window.__vanlife.ui.getState().selection as string[])

/** Add parts straight into the project, skipping the mouse, for tests about something other than placing. */
export async function addParts(
  page: Page,
  specs: {
    part: string
    pos: [number, number, number]
    yaw?: number
    size?: Partial<Record<'x' | 'y' | 'z', number>>
  }[],
) {
  await page.evaluate((specs) => {
    const { ops, catalog, project } = window.__vanlife
    const made = specs.map((s: any) => {
      const it = ops.itemFromPart(
        catalog.parts[s.part],
        { x: s.pos[0], y: s.pos[1], z: s.pos[2] },
        s.yaw ?? 0,
      )
      if (s.size) it.size = { ...it.size, ...s.size }
      return it
    })
    project.getState().apply((p: any) => ops.addItems(p, made))
  }, specs)
}

/** Top-view screen mapping at the default 1440x860 viewport (measured, see e2e notes in the README). */
export const top = {
  px: (x: number) => 675.5 - x * 0.1206,
  py: (z: number) => 698.2 - z * 0.1206,
}

/** Switch to the top view and wait until the orthographic camera has really replaced the old one. */
export async function topView(page: Page) {
  await page.keyboard.press('3')
  await page.waitForFunction(() => window.__vanlife.ui.getState().cameraMode === 'top')
  await page.waitForTimeout(700)
}

/** Names of every mesh in the 3D scene. */
export const meshNames = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    window.__vanlife.sceneRoot()?.traverse((o: any) => o.isMesh && out.push(o.name))
    return out as string[]
  })

/** Names of the meshes drawn for one placed item. */
export const itemMeshNames = (page: Page, id: string) =>
  page.evaluate((id) => {
    const out: string[] = []
    window.__vanlife.sceneRoot()?.traverse((o: any) => {
      if (o.userData?.itemId !== id) return
      o.traverse((m: any) => m.isMesh && out.push(m.name || '(unnamed)'))
    })
    return out as string[]
  }, id)
