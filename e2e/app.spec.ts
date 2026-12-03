import { expect, test } from '@playwright/test'
import { addParts, itemMeshNames, items, meshNames, openFresh, selection, top, topView } from './helpers'

test.describe('van planner', () => {
  test.beforeEach(async ({ page }) => {
    await openFresh(page)
  })

  test('loads with no console errors and a non-blank 3D view', async ({ page }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
    await page.reload()
    await page.waitForTimeout(2500)
    const shot = await page.getByTestId('viewport').screenshot()
    // A blank or single-colour canvas compresses to a tiny PNG, a lit van is far larger.
    expect(shot.length).toBeGreaterThan(20_000)
    expect(errors.filter((e) => !/GL Driver|deprecated/i.test(e))).toEqual([])
  })

  test('place a part by click, move it with undo and redo, resize it', async ({ page }) => {
    await topView(page) // top view, so screen positions are predictable
    await page.getByRole('button', { name: /Bed platform/ }).click()
    await page.mouse.move(top.px(0), top.py(2000))
    await page.mouse.move(top.px(0) + 1, top.py(2000) + 1, { steps: 3 })
    await page.mouse.click(top.px(0) + 1, top.py(2000) + 1)
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    expect(await items(page)).toHaveLength(1)

    // select + drag
    await page.mouse.click(top.px(0), top.py(2000))
    expect(await selection(page)).toHaveLength(1)
    const before = (await items(page))[0].position
    await page.mouse.move(top.px(0), top.py(2000))
    await page.mouse.down()
    await page.mouse.move(top.px(0) - 20, top.py(2000) - 40, { steps: 8 })
    await page.mouse.up()
    const moved = (await items(page))[0].position
    expect(moved.z).toBeGreaterThan(before.z + 200)

    // one drag is exactly one undo step
    await page.keyboard.press('Control+z')
    expect((await items(page))[0].position).toEqual(before)
    await page.keyboard.press('Control+y')
    expect((await items(page))[0].position).toEqual(moved)

    // resize: drag the cab-side handle outward
    const it = (await items(page))[0]
    const zEdge = it.position.z + it.size.z / 2
    await page.mouse.move(top.px(it.position.x), top.py(zEdge))
    await page.mouse.down()
    await page.mouse.move(top.px(it.position.x), top.py(zEdge) - 25, { steps: 6 })
    await page.mouse.up()
    expect((await items(page))[0].size.z).toBeGreaterThan(it.size.z + 100)
  })

  test('a drag that ends where it started leaves no undo step', async ({ page }) => {
    await addParts(page, [{ part: 'base-cabinet', pos: [0, 390, 2000] }])
    await topView(page)
    const n = () => page.evaluate(() => window.__vanlife.project.getState().history.past.length)
    const start = await n()
    await page.mouse.click(top.px(0), top.py(2000))
    await page.mouse.move(top.px(0), top.py(2000))
    await page.mouse.down()
    await page.mouse.move(top.px(0) + 30, top.py(2000), { steps: 4 })
    await page.mouse.move(top.px(0), top.py(2000), { steps: 4 })
    await page.mouse.up()
    expect(await n()).toBe(start)
  })

  test('warnings appear, can be dismissed, and never block', async ({ page }) => {
    // overlapping beds: warning, and the second one is still placed
    await addParts(page, [
      { part: 'bed-platform', pos: [0, 475, 2500] },
      { part: 'bed-platform', pos: [0, 475, 2600] },
    ])
    await expect(page.getByRole('tab', { name: /Warn \d/ })).toBeVisible()
    await page.getByRole('tab', { name: /Warn/ }).click()
    await expect(page.getByText('Items intersect')).toBeVisible()
    expect(await items(page)).toHaveLength(2)
    await page.getByRole('button', { name: 'Dismiss' }).first().click()
    await expect(page.getByText('Dismissed')).toBeVisible()
  })

  test('summary: weight, bill of materials and cut list update with the design', async ({ page }) => {
    await addParts(page, [{ part: 'base-cabinet', pos: [600, 390, 800], yaw: 270 }])
    await page.getByRole('tab', { name: 'Summary' }).click()
    await expect(page.getByText('Base cabinet').first()).toBeVisible()
    await expect(page.getByText(/of 1085 kg payload/)).toBeVisible()
    await expect(page.getByText(/Cut list/)).toBeVisible()
  })

  test('push/pull builds a custom box, typed height works', async ({ page }) => {
    await topView(page)
    await page.keyboard.press('p')
    await page.mouse.move(top.px(300), top.py(4000))
    await page.mouse.down()
    await page.mouse.move(top.px(-300), top.py(3600), { steps: 6 })
    await page.mouse.up()
    await page.keyboard.type('450')
    await page.keyboard.press('Enter')
    const all = await items(page)
    expect(all).toHaveLength(1)
    expect(all[0].kind).toBe('box')
    expect(all[0].size.y).toBe(450)
  })

  test('floorplan tool makes a polygon unit with the chosen height', async ({ page }) => {
    await topView(page)
    await page.keyboard.press('f')
    for (const [x, z] of [
      [-700, 800],
      [-100, 800],
      [-100, 1100],
      [-700, 1100],
    ] as const) {
      await page.mouse.click(top.px(x), top.py(z))
      await page.waitForTimeout(60)
    }
    await page.keyboard.press('Enter')
    await expect(page.getByRole('dialog', { name: 'How tall is it?' })).toBeVisible()
    await page.getByRole('button', { name: 'Create' }).click()
    const all = await items(page)
    expect(all).toHaveLength(1)
    expect(all[0].kind).toBe('extrusion')
    expect(all[0].polygon).toHaveLength(4)
  })

  test('walk mode: cannot walk through a tall unit or out of the van', async ({ page }) => {
    await addParts(page, [{ part: 'tall-cabinet', pos: [0, 800, 1500], size: { x: 1600 } }])
    await page.keyboard.press('2')
    await page.waitForTimeout(500)
    await page.keyboard.down('w')
    await page.waitForTimeout(2500)
    await page.keyboard.up('w')
    // No direct readout of the camera, so check the picture still shows an interior (not clipped through the wall).
    const shot = await page.getByTestId('viewport').screenshot()
    expect(shot.length).toBeGreaterThan(20_000)
  })

  test('export: CSV, project JSON and PDF download', async ({ page }) => {
    await addParts(page, [{ part: 'sink-unit', pos: [600, 430, 1400], yaw: 270 }])
    const get = async (menu: string) => {
      const [dl] = await Promise.all([
        page.waitForEvent('download'),
        page
          .getByRole('button', { name: 'Export' })
          .click()
          .then(() => page.getByRole('menuitem', { name: menu }).click()),
      ])
      return dl
    }
    const bom = await get('Bill of materials (CSV)')
    expect(bom.suggestedFilename()).toMatch(/-bom\.csv$/)
    const pdf = await get('Quote (PDF)')
    expect(pdf.suggestedFilename()).toMatch(/-quote\.pdf$/)
    const json = await get('Save project file (JSON)')
    expect(json.suggestedFilename()).toMatch(/\.vanlife\.json$/)
  })

  test('autosave survives a reload, and a share link opens the same design', async ({ page, context }) => {
    await addParts(page, [{ part: 'fridge-slot', pos: [-600, 410, 700], yaw: 90 }])
    // Autosave is debounced; wait until it has actually written rather than guessing a delay.
    await expect
      .poll(() =>
        page.evaluate(
          () => JSON.parse(localStorage.getItem('vanlife.project.current.v1') ?? '{}').items?.length,
        ),
      )
      .toBe(1)
    await page.reload()
    await page.waitForFunction(() => !!window.__vanlife)
    expect(await items(page)).toHaveLength(1)

    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    await page.getByRole('button', { name: 'Export' }).click()
    await page.getByRole('menuitem', { name: 'Copy share link' }).click()
    await page.waitForTimeout(300)
    const link = await page.evaluate(() => navigator.clipboard.readText())
    expect(link).toContain('#share=p1:')
    const other = await context.newPage()
    await other.goto(link)
    await other.evaluate(() => localStorage.removeItem('vanlife.project.current.v1'))
    await other.goto(link)
    await other.waitForFunction(() => !!window.__vanlife)
    expect(await items(other)).toHaveLength(1)
  })

  test('the default van draws its modelled shell, the simple-shell van still works', async ({ page }) => {
    const names = () => meshNames(page)
    await expect.poll(names, { timeout: 15_000 }).toContain('side_door_seal')
    expect(await names()).toEqual(expect.arrayContaining(['floor', 'wall_left', 'arch_left', 'ribs']))
    // The modelled exterior (cab, wheels) replaces the simple box cab.
    await expect.poll(names, { timeout: 15_000 }).toContain('cab_body')
    expect(await names()).toEqual(expect.arrayContaining(['glass_windscreen', 'wheel_tyres', 'bumper_front']))
    await page.getByRole('button', { name: 'Projects' }).click()
    await page.getByLabel('Van for a new project').selectOption('large-panel-van-lwb-high-gltf')
    await page.getByRole('button', { name: 'New project' }).click()
    await expect.poll(names).toContain('side_door_aperture')
    expect(await names()).not.toContain('side_door_seal')
  })

  test('parts draw their GLB model, and fall back to the simple shape if it fails', async ({ page }) => {
    const meshesOf = (id: string) => itemMeshNames(page, id)
    await addParts(page, [{ part: 'sink-unit', pos: [-600, 430, 1500], yaw: 90 }])
    const [sink] = await items(page)
    await expect.poll(() => meshesOf(sink.id), { timeout: 15_000 }).toContain('top')
    // Block one model: that part must still be drawn, with the procedural template.
    await page.route('**/models/parts/fridge-slot.glb', (r) => r.abort())
    const warnings: string[] = []
    page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()))
    await addParts(page, [{ part: 'fridge-slot', pos: [-600, 410, 2500], yaw: 90 }])
    const fridge = (await items(page))[1]
    await expect.poll(() => warnings.some((w) => w.includes('fridge-slot.glb'))).toBe(true)
    const drawn = await meshesOf(fridge.id)
    expect(drawn.length).toBeGreaterThan(2)
    expect(drawn).not.toContain('fridge_frame')
  })

  test('settings: white-label name shows in the top bar', async ({ page }) => {
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByLabel('Name shown in the app and on quotes').fill('Acme Vans')
    await page.keyboard.press('Escape')
    await expect(page.getByText('Acme Vans').first()).toBeVisible()
  })
})
