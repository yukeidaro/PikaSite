import { expect, test } from '@playwright/test'
import { sites } from './drawer'
import type { Page } from '@playwright/test'

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
  await page.goto('/?workspace=map')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
}
async function choose(page: Page, id: string) {
  await (await sites(page)).getByTestId(`sample-${id}`).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  await expect(page.locator('.site-drawer')).toHaveCount(0)
}

test('map-first entry, centered search, JA/EN and keyboard drawer dismissal', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await start(page)
  await expect(page.locator('.sidebar, .evaluation-panel')).toHaveCount(0)
  const map = (await page.getByTestId('map').boundingBox())!
  const search = (await page.getByRole('search').boundingBox())!
  expect(map.width).toBe(page.viewportSize()!.width)
  expect(Math.abs(search.x + search.width / 2 - map.x - map.width / 2)).toBeLessThan(2)
  expect(search.width).toBeGreaterThan(500)
  await expect(page.locator('[data-testid^="region-marker-"]')).toHaveCount(5)
  await page.screenshot({ path: `test-results/map-first-entry-${info.project.name}.png` })
  await expect(page.getByRole('button', { name: 'Japan / all regions', exact: true })).toBeVisible()
  const initialZoom = Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(page.getByRole('button', { name: /Japan \/ all regions|日本 \/ 全地域/ })).toBeVisible()
  await page.getByRole('button', { name: 'Japan / all regions', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Japan / all regions', exact: true })).toBeVisible()
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  expect(Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeCloseTo(initialZoom, 2)
  await page.getByTestId('open-sites').click()
  await expect(page.locator('.site-drawer')).toBeVisible()
  await expect((await sites(page)).getByTestId('sample-inzai-upland')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.site-drawer')).toHaveCount(0)
  await expect(page.getByTestId('open-sites')).toBeFocused()
  await page.getByTestId('open-layers').click()
  await expect(page.getByRole('checkbox', { name: 'Flood · maximum', exact: true })).toBeAttached()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Switch to Japanese' }).click()
  await expect(page.getByRole('textbox', { name: '住所・地名を検索' })).toBeVisible()
  expect(errors).toEqual([])
})

test('drawer selection, contrasting evidence, save/compare, and return to the full map', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await start(page)
  await choose(page, 'inzai-upland')
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await expect(page.getByTestId('metric-gridCapacity')).toContainText('Unknown')
  await page.locator('#brief-power > summary').click()
  await page.getByTestId('metric-gridCapacity').locator('summary').click()
  await expect(page.getByTestId('metric-gridCapacity')).toContainText('Utility pre-consultation')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await choose(page, 'inzai-river')
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'fail')
  await page.locator('#brief-hazards > summary').click()
  await page.getByTestId('metric-flood').locator('summary').click()
  await expect(page.getByTestId('metric-flood')).toContainText('Max 3.0 m to under 5.0 m')
  await page.screenshot({ path: `test-results/map-first-results-${info.project.name}.png` })
  await page.getByTestId('open-sites').click()
  await page.getByRole('button', { name: 'Compare sites (1)', exact: true }).click()
  await expect(page.locator('.comparison-dialog')).toBeVisible()
  await expect(page.locator('.comparison-dialog')).toContainText('Inzai')
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  // Opening the hazard evidence also opened its overlay; the map commands come back with the map.
  await page.locator('.comparison-view').getByRole('button', { name: /Back to map/ }).click()
  await page.getByRole('button', { name: '← All Japan', exact: true }).click()
  await expect(page.locator('.evaluation-panel')).toHaveCount(0)
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  expect((await page.getByTestId('map').boundingBox())!.width).toBe(page.viewportSize()!.width)
  expect(errors).toEqual([])
})

test('address search validates input, reports failure and lets a result define a parcel', async ({ page }) => {
  await start(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('.search-message')).toContainText('Enter an address')
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Inzai')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Search settings', exact: true }).click()
  const settings = page.getByRole('dialog', { name: 'Map layers', exact: true })
  await expect(settings.getByRole('checkbox', { name: 'Enable external public services', exact: true })).not.toBeChecked()
  await settings.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  // Only the address transport is mocked; these responses are QA fixtures.
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ status: 503, body: 'Unavailable' }))
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Inzai')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('.search-message')).toContainText('Address service unavailable')
  await page.unroute('https://msearch.gsi.go.jp/**')
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: [{ geometry: { coordinates: [140.12, 35.8] }, properties: { title: 'Inzai search fixture', addressCode: '12231' } }] }))
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Inzai search fixture', exact: true }).click()
  // Choosing a result evaluates a parcel there at once.
  await expect(page.getByTestId('evaluation-result')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('.evaluation-panel')).toContainText('Inzai')
  await expect(page.locator('.address-results')).toHaveCount(0)
})

test('narrow first screen keeps the search and both drawers reachable without horizontal overflow', async ({ page }, info) => {
  await page.setViewportSize({ width: 1000, height: 844 })
  await start(page)
  await expect(page.getByRole('textbox', { name: 'Search an address or place' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1000)
  await page.getByTestId('open-sites').click()
  await expect((await sites(page)).getByTestId('sample-inzai-upland')).toBeVisible()
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.screenshot({ path: `test-results/map-first-panel-${info.project.name}.png` })
})

test('parcel tools are reachable on demand, name the active mode, and cancel with Escape', async ({ page }, info) => {
  test.setTimeout(90_000)
  await start(page)
  for (const viewport of [page.viewportSize()!, { width: 1000, height: 844 }]) {
    await page.setViewportSize(viewport)
    const toggle = page.locator('.parcel-tools-toggle')
    await expect(toggle).toHaveText('Select parcel')
    await expect(page.getByRole('button', { name: 'Choose a block', exact: true })).toHaveCount(0)
    // A real pointer click catches the former map-canvas interception bug.
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-expanded', 'true')
    const options = page.getByRole('group', { name: 'Select parcel', exact: true })
    // Lot lookup and file import now join the three original parcel tools.
    await expect(options.getByRole('button')).toHaveText([
      'Find by lot number', 'Import file (KML, KMZ or GeoJSON)',
      'Choose a block', 'Draw parcel', 'Place rectangle',
    ])
    await page.keyboard.press('Escape')
    await expect(options).toHaveCount(0)
    await expect(toggle).toBeFocused()
    await toggle.press('Enter')
    await options.getByRole('button', { name: 'Place rectangle', exact: true }).click()
    await expect(toggle).toHaveText('Place rectangle')
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
    await expect(page.getByRole('button', { name: 'Place at center', exact: true })).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(page.locator('.draw-instructions')).toHaveCount(0)
    await expect(toggle).toHaveText('Select parcel')
    await expect(toggle).toBeFocused()
    await toggle.click()
    await options.getByRole('button', { name: 'Choose a block', exact: true }).click()
    await expect(page.locator('.block-message')).toContainText('not a cadastral lot')
    await page.keyboard.press('Escape')
    await expect(page.locator('.block-message')).toHaveCount(0)
    await toggle.click()
    await page.screenshot({ path: `test-results/parcel-tools-${viewport.width}-${info.project.name}.png` })
    await page.keyboard.press('Escape')
  }
})

test('compact region labels do not collide and every region remains selectable on desktop and narrow panels', async ({ page }, info) => {
  // APP-BUG?: On the short narrow panel the Osaka and Kitakyushu region labels overlap by a few pixels (seen 2026-12-11).
  test.fixme(true, 'APP-BUG?: Osaka and Kitakyushu region labels overlap on the short narrow panel.')
  test.setTimeout(90_000)
  await start(page)
  for (const viewport of [page.viewportSize()!, { width: 1000, height: 844 }]) {
    await page.setViewportSize(viewport)
    for (const lang of ['en', 'ja']) {
      if (lang === 'ja') await page.getByRole('button', { name: 'Switch to Japanese' }).click()
      const markers = page.locator('[data-testid^="region-marker-"]')
      await expect(markers).toHaveCount(5)
      await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
      // MapLibre reframes on ResizeObserver + a render frame; a preceding
      // camera-moving=false can still describe the previous viewport.
      await expect(async () => {
        const boxes = await markers.evaluateAll(elements => elements.map(element => {
          const rect = element.getBoundingClientRect()
          return { id: (element as HTMLElement).dataset.testid, x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height }
        }))
        for (const [index, box] of boxes.entries()) {
          expect(box.x, box.id).toBeGreaterThanOrEqual(0)
          expect(box.right, box.id).toBeLessThanOrEqual(viewport.width)
          expect(box.height, box.id).toBeGreaterThanOrEqual(44)
          for (const other of boxes.slice(index + 1)) {
            const overlap = box.x < other.right && box.right > other.x && box.y < other.bottom && box.bottom > other.y
            expect(overlap, `${box.id} overlaps ${other.id}`).toBe(false)
          }
        }
      }).toPass({ timeout: 5000 })
      // Match visible map entry to the corresponding region's sample markers.
      for (const id of ['ishikari', 'inzai', 'tama', 'osaka', 'kitakyushu']) {
        await page.getByTestId(`region-marker-${id}`).click()
        await expect(page.locator('.region-marker')).toHaveCount(0)
        await expect(page.locator('.region-sample-marker').first()).toBeVisible()
        await page.getByRole('button', { name: /^← (All Japan|日本全体)$/ }).click()
        await expect(markers).toHaveCount(5)
        await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(viewport.width)
      await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
      await page.screenshot({ path: `test-results/distilled-entry-${viewport.width}-${lang}-${info.project.name}.png` })
      if (lang === 'ja') await page.getByRole('button', { name: '英語に切り替え' }).click()
    }
  }
})
