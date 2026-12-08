import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { rectangle } from '../src/engine/geometry'
import type { Sample } from '../src/types'

const samples: Sample[] = JSON.parse(readFileSync(new URL('../public/data/samples.json', import.meta.url), 'utf8'))
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false')) })
const upland = samples.find(sample => sample.id === 'inzai-upland')!
const english = (page: Page) => page.getByRole('button', { name: 'Switch to English' }).click()
async function sample(page: Page) {
  await page.getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
}

test('drawing interrupts a live camera transition, hides stale results and recovers the actual camera', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto('/')
  await english(page)
  await sample(page)
  await expect(page.getByRole('button', { name: 'Switch to 2D', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await page.getByRole('button', { name: 'Draw parcel', exact: true }).click()
  await expect(page.locator('.drawing-panel')).toContainText('Previous results and equipment are hidden')
  await expect(page.locator('.panel-actions, .module-label, .discipline-buttons')).toHaveCount(0)
  await expect(page.locator('.draw-live')).toContainText('0 vertices')
  const map = page.getByTestId('map')
  const box = (await map.boundingBox())!
  for (const [x, y] of [[.56, .52], [.85, .52], [.85, .70], [.56, .70]]) {
    await map.click({ position: { x: box.width * x, y: box.height * y } })
  }
  await expect(page.locator('.draw-live')).toContainText('4 vertices')
  await page.getByRole('button', { name: 'Finish parcel', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect.poll(async () => Number(await map.getAttribute('data-camera-pitch'))).toBeCloseTo(58)
  await expect(map).toHaveAttribute('data-site-id', /^parcel-/)
  await page.getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await expect.poll(async () => Number(await map.getAttribute('data-camera-pitch'))).toBe(0)
  expect(errors).toEqual([])
})

test('cartography respects source detail and Civil / Access never cover the legend', async ({ page }, info) => {
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('button', { name: 'Map layers', exact: true }).click()
  const contrast = await page.locator('.layer-row input:not(:checked) + .switch').first().evaluate(element => {
    const luminance = (color: string) => {
      const rgb = color.match(/[\d.]+/g)!.slice(0, 3).map(Number).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
      return rgb[0] * .2126 + rgb[1] * .7152 + rgb[2] * .0722
    }
    let surface = element.parentElement!
    while (getComputedStyle(surface).backgroundColor === 'rgba(0, 0, 0, 0)' && surface.parentElement) surface = surface.parentElement
    const track = luminance(getComputedStyle(element).backgroundColor)
    const background = luminance(getComputedStyle(surface).backgroundColor)
    const thumb = luminance(getComputedStyle(element, '::after').backgroundColor)
    return [background, thumb].map(value => (Math.max(value, track) + .05) / (Math.min(value, track) + .05))
  })
  expect(Math.min(...contrast)).toBeGreaterThanOrEqual(3)
  await expect(page.getByRole('button', { name: 'Aerial', exact: true })).toHaveAttribute('aria-pressed', 'true')
  for (const name of ['Light', 'Standard']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-source-maxzoom', '18')
    const zoom = Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))
    expect(zoom).toBeLessThanOrEqual(17)
    await expect(page.locator('.cartographic-note')).toBeVisible()
  }
  await page.getByRole('button', { name: 'Site', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Aerial', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('checkbox', { name: 'Flood · maximum', exact: true }).check()
  for (const name of ['Grading', 'Access']) {
    await page.locator('.discipline-buttons').getByRole('button', { name, exact: true }).click()
    const bounds = await page.locator('.map-layout-key').evaluate(element => {
      const key = element.getBoundingClientRect()
      const dock = document.querySelector('.discipline-dock')!.getBoundingClientRect()
      const map = document.querySelector('[data-testid="map"]')!.getBoundingClientRect()
      return { gap: dock.top - key.bottom, inside: key.left >= map.left && dock.bottom <= map.bottom - 30 }
    })
    expect(bounds.gap).toBeGreaterThanOrEqual(10)
    expect(bounds.inside).toBe(true)
    await page.screenshot({ path: `test-results/round4-${name.toLowerCase()}-${info.project.name}.png` })
  }
  const category = page.locator('.category-card').filter({ has: page.getByTestId('metric-substation66') })
  await expect(category.locator('.category-heading')).toBeInViewport()
})

test('tile-index outage has bounded retries, no uncaught exceptions, unknown evidence and explicit recovery', async ({ page }) => {
  const errors: string[] = []
  let requests = 0
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/data/tile-index.json', route => { requests++; return route.abort('failed') })
  await page.goto('/')
  await english(page)
  await sample(page)
  await expect(page.getByTestId('evaluation-result')).not.toHaveAttribute('data-verdict', 'pass')
  await expect(page.getByTestId('metric-flood')).toContainText('Unknown')
  await expect(page.locator('.toast')).toContainText('Some map tiles are unavailable')
  expect(requests).toBeLessThanOrEqual(5)
  expect(errors).toEqual([])
  await page.unroute('**/data/tile-index.json')
  await page.locator('.toast').getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await expect(page.getByTestId('metric-flood')).toContainText('Outside published assumed area')
  expect(errors).toEqual([])
})

test('large accepted drawn parcels retain all evidence on two readable bilingual A4 pages', async ({ page }, info) => {
  await page.goto('/')
  await english(page)
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
  await page.getByTestId('region-marker-inzai').click()
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  await page.locator('.maplibregl-canvas').focus()
  await page.keyboard.press('-')
  await page.getByRole('button', { name: 'Draw parcel', exact: true }).click()
  const box = (await page.getByTestId('map').boundingBox())!
  for (const [x, y] of [[.56, .46], [.86, .46], [.86, .72], [.56, .72]]) {
    await page.getByTestId('map').click({ position: { x: box.width * x, y: box.height * y } })
  }
  expect(Number((await page.locator('.draw-live strong').innerText()).replace(' ha', ''))).toBeGreaterThan(1000)
  await page.getByRole('button', { name: 'Finish parcel', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  const viewport = page.viewportSize()!
  for (const lang of ['en', 'ja']) {
    if (lang === 'ja') await page.getByRole('button', { name: '日本語に切り替え' }).click()
    await page.locator('.panel-actions').getByRole('button', { name: lang === 'en' ? 'Open report' : '検討書を開く', exact: true }).click()
    await expect(page.locator('.report-map img')).toBeVisible()
    await page.emulateMedia({ media: 'print' })
    await page.setViewportSize({ width: 703, height: 1032 })
    await expect.poll(() => page.locator('.report-sources p').first().evaluate(element => getComputedStyle(element).fontSize)).toBe('12px')
    for (const id of ['flood', 'surge', 'tsunami', 'debris', 'steep', 'landslip', 'terrain', 'zoning']) {
      await expect(page.locator(`[data-metric-id="${id}"]`)).toBeVisible()
    }
    const pages = await page.locator('.report-page:not(.survey-sheet)').evaluateAll(elements => elements.map(element => ({
      width: element.scrollWidth,
      minFont: Math.min(...[...element.querySelectorAll('p, td, th, span, a, b, strong, small')].filter(e => e.textContent?.trim() && e.getBoundingClientRect().height > 0).map(e => parseFloat(getComputedStyle(e).fontSize))),
    })))
    for (const article of pages) { expect(article.width).toBeLessThanOrEqual(703); expect(article.minFont).toBeGreaterThanOrEqual(12) }
    const pdf = await page.pdf({ path: `test-results/round4-large-${lang}-${info.project.name}.pdf`, format: 'A4', preferCSSPageSize: true, printBackground: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
    await page.emulateMedia({ media: null })
    await page.setViewportSize(viewport)
    await page.getByRole('dialog').getByRole('button', { name: lang === 'en' ? 'Close' : '閉じる', exact: true }).click()
  }
})

test('a FAR-rejected fit hides every campus affordance without claiming physical impossibility', async ({ page }) => {
  const zone = rectangle(upland.center, 3000, 3000)
  zone.properties = { A29_004: 10, A29_006: 60, A29_007: 60 }
  await page.route('**/data/zoning.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [zone] } }))
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-floors').fill('6')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.locator('.rectangle-input input').fill('2.5')
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('headline-mw')).toHaveText('0.0')
  await expect(page.locator('.module-label, .discipline-buttons, .map-layout-key')).toHaveCount(0)
  await expect(page.locator('.no-layout')).toBeVisible()
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await expect(page.locator('.fit-details')).toContainText('concept-search limit, not proof')
})

test('invalid drafts reset, AI potential changes, cooling allocation and saved language remain honest', async ({ page }) => {
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-rackKw').fill('0')
  await page.getByTestId('assumption-pue').fill('')
  await page.getByRole('button', { name: 'Restore defaults', exact: true }).click()
  await expect(page.getByTestId('assumption-rackKw')).toHaveValue('10')
  await expect(page.getByTestId('assumption-pue')).toHaveValue('1.3')
  await expect(page.locator('.assumption-field input[aria-invalid="true"]')).toHaveCount(0)
  const before = await page.getByTestId('scenario-rack-mw').innerText()
  await page.getByRole('button', { name: 'AI · 60 kW', exact: true }).click()
  await expect(page.getByTestId('scenario-rack-mw')).not.toHaveText(before)
  await page.getByTestId('assumption-hallShare').fill('20')
  await page.keyboard.press('Escape')
  const cooling = page.locator('.module-label[aria-label^="Cooling"]')
  await expect(cooling).toHaveCount(2)
  const labels = await cooling.evaluateAll(elements => elements.map(element => element.getAttribute('aria-label')!))
  const load = labels.reduce((sum, label) => sum + Number(label.match(/([\d.]+) MW/)![1]), 0)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  const receiving = await page.locator('.fit-values > div').filter({ has: page.getByText('Peak receiving demand', { exact: true }) }).locator('dd').innerText()
  expect(Math.abs(load - Number(receiving.replace(/[^\d]/g, '')) / 1000)).toBeLessThan(.11)
  expect(labels.every(label => label.includes('allocated load (estimated)'))).toBe(true)
  await expect(page.locator('.fit-details')).toContainText('Fuel autonomy')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.evaluate(() => {
    const key = 'sitecheck:shortlist:v1'
    const data = JSON.parse(localStorage.getItem(key)!)
    const bad = structuredClone(data.sites[0])
    bad.site.id = 'malformed-warning'
    bad.evaluation.fit.platformWarning = { en: {}, ja: {} }
    data.sites.push(bad)
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.locator('.count-badge')).toHaveText('1')
  await page.getByRole('button', { name: 'Compare sites 1', exact: true }).click()
  await expect(page.locator('.comparison-table')).toBeVisible()
  await expect(page.locator('.comparison-blockers')).toHaveCSS('font-size', '12px')
  expect(await page.locator('.comparison-blockers').evaluate(element => getComputedStyle(element).fontFamily)).not.toContain('mono')
  await expect(page.locator('.scenario-summary details')).toHaveCSS('font-size', '12px')
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
})
