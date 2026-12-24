import { builtFile } from './builtFiles'
import { expect, test } from '@playwright/test'
import { display, parcelTools, sites } from './drawer'
import type { Page } from '@playwright/test'
import type { SavedSite } from '../src/types'
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false')) })

const failures = new WeakMap<Page, string[]>()
test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  failures.set(page, errors)
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  page.on('pageerror', error => errors.push(error.message))
})
test.afterEach(async ({ page }) => { expect(failures.get(page)).toEqual([]) })
const english = async (page: Page) => { if (await page.locator('html').getAttribute('lang') !== 'en') await page.getByRole('button', { name: '英語に切り替え' }).click() }
async function sample(page: Page, id = 'inzai-upland') {
  await (await sites(page)).getByTestId(`sample-${id}`).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
}
const shot = (page: Page, name: string, project: string) => page.screenshot({ path: `test-results/round2-${name}-${project}.png` })

test('drawing owns label clicks, Escape works from controls, and dimming survives map movement', async ({ page }, info) => {
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page)
  await (await display(page)).locator('.discipline-buttons').getByRole('button', { name: 'Power', exact: true }).click()
  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(page.locator('.module-label.dimmed').first()).toHaveCSS('opacity', '1')
  await (await display(page)).getByRole('button', { name: 'Fit to parcel', exact: true }).click()
  await page.getByRole('button', { name: 'Display', exact: true }).click()
  await shot(page, 'discipline', info.project.name)
  const map = page.getByTestId('map')
  const box = (await map.boundingBox())!
  const position = await page.locator('.module-label:visible').evaluateAll(elements => {
    const map = document.querySelector('[data-testid="map"]')!.getBoundingClientRect()
    const candidates = elements.map(element => element.getBoundingClientRect())
    const label = candidates.find(rect => rect.top > map.top + 300 && rect.bottom < map.bottom - 270 && rect.right < map.right - 90) ?? candidates[0]
    return { x: label.x + label.width / 2 - map.x, y: label.y + label.height / 2 - map.y }
  })
  await (await parcelTools(page)).getByRole('button', { name: 'Draw parcel', exact: true }).click()
  await map.click({ position })
  await expect(page.locator('.draw-live')).toContainText('1 vertex')
  for (const [x, y] of [[position.x + 65, position.y], [position.x + 65, position.y + 65], [position.x, position.y + 65]]) {
    expect(x).toBeLessThan(box.width)
    await map.click({ position: { x, y } })
  }
  await expect(page.locator('.draw-live')).toContainText('4 vertices')
  await expect(page.locator('.module-inspection')).toHaveCount(0)
  await page.getByRole('button', { name: 'Finish parcel', exact: true }).click()
  await (await parcelTools(page)).getByRole('button', { name: 'Edit vertices', exact: true }).click()
  await expect(page.locator('.vertex-row')).toHaveCount(4)
  const longitude = page.getByRole('spinbutton', { name: 'Vertex 1 longitude', exact: true })
  await longitude.fill('181')
  await longitude.press('Tab')
  await expect(longitude).toHaveAttribute('aria-invalid', 'true')
  await expect(page.locator('.vertex-editor')).toContainText('Enter a longitude from')
  await expect(page.locator('.panel-title h1')).toHaveText(/^Parcel \d+ · [\d.]+ ha$/)
  await page.keyboard.press('Escape')
  await (await parcelTools(page)).getByRole('button', { name: 'Draw parcel', exact: true }).click()
  await expect(page.locator('.draw-instructions')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.draw-instructions')).toHaveCount(0)
})

test('overview fits both named connection endpoints; flood labels and attribution remain unobscured after resize', async ({ page }, info) => {
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page, 'inzai-river')
  await page.getByRole('button', { name: 'Surroundings and connections', exact: true }).click()
  await expect(page.getByTestId('supply-endpoint')).toBeVisible()
  await expect(page.getByTestId('tap-endpoint')).toBeVisible()
  await expect(page.locator('.connection-caption')).toContainText('Straight line')
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  const frame = await page.getByTestId('map').evaluate(element => {
    const map = element as HTMLElement
    const points = JSON.parse(map.dataset.connectionScreen ?? '[]') as number[][]
    return { points, width: map.clientWidth, height: map.clientHeight, pitch: Number(map.dataset.cameraPitch) }
  })
  expect(frame.pitch).toBe(0)
  expect(frame.points).toHaveLength(4)
  for (const [x, y] of frame.points) {
    expect(x).toBeGreaterThan(50); expect(x).toBeLessThan(frame.width - 50)
    // The toolbar and legend moved; retain edge clearance and check actual label overlap below.
    expect(y).toBeGreaterThan(50); expect(y).toBeLessThan(frame.height - 50)
  }
  for (const endpoint of [page.getByTestId('supply-endpoint'), page.getByTestId('tap-endpoint')]) {
    await expect(endpoint).toBeInViewport({ ratio: 1 })
    // The labels are drawn again whenever evidence arrives.
    await expect.poll(() => endpoint.evaluate(element => {
      const rect = element.getBoundingClientRect()
      return element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    })).toBe(true)
  }
  await shot(page, 'overview', info.project.name)
  await page.getByRole('button', { name: 'Map layers', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Flood · maximum', exact: true }).check()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.locator('.overlay-coverage-note')).toBeVisible()
  await expect.poll(() => page.locator('.map-layer-notes').evaluate(element => {
    const notes = element.getBoundingClientRect()
    const label = document.querySelector('[data-testid="supply-endpoint"]')!.getBoundingClientRect()
    const key = document.querySelector('.map-layout-key')!.getBoundingClientRect()
    const explanation = document.querySelector('.overlay-coverage-note')!.getBoundingClientRect()
    const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
    return !overlaps(label, notes) && !overlaps(explanation, key)
  })).toBe(true)
  await shot(page, 'overview-hazard', info.project.name)
  await page.getByRole('button', { name: 'Site', exact: true }).click()
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.getByTestId('water-volume')).toBeInViewport()
  expect(await page.getByTestId('water-volume').evaluate(element => {
    const rect = element.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2)
    return !!hit && (element === hit || element.contains(hit))
  })).toBe(true)
  const overlap = await page.locator('.maplibregl-ctrl-attrib').evaluate(element => {
    // Discipline controls became a popover; its on-map summary must not cover attribution.
    const a = element.getBoundingClientRect(), b = document.querySelector('.map-bottom-stack > .discipline-card')!.getBoundingClientRect()
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  })
  expect(overlap).toBe(false)
  await page.getByRole('checkbox', { name: 'Concept flood volume', exact: true }).uncheck()
  await expect(page.getByTestId('water-volume')).toHaveCount(0)
  await page.getByRole('checkbox', { name: 'Concept flood volume', exact: true }).check()
  await expect(page.getByTestId('water-volume')).toBeVisible()
  await shot(page, 'river-resized', info.project.name)
})

test('exclusive-residential rejection and terrain reasons wrap without hiding decisive words', async ({ page }, info) => {
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page, 'tama')
  await page.locator('#brief-reasons > summary').click()
  await expect(page.getByTestId('top-reasons').locator('p').first()).toHaveText('Exclusive residential zoning')
  const complete = await page.getByTestId('top-reasons').locator('p > span:last-child').evaluateAll(elements => elements.every(element => {
    const style = getComputedStyle(element)
    return style.whiteSpace !== 'nowrap' && style.textOverflow !== 'ellipsis' && element.scrollHeight <= element.clientHeight && element.scrollWidth <= element.clientWidth
  }))
  expect(complete).toBe(true)
  await shot(page, 'rejection-reasons', info.project.name)
})

test('partial zoning is disclosed, long plans print with the survey appendix, and copy state belongs to the exact draft', async ({ page, context }, info) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  let lookups = 0
  await page.route('https://mreversegeocoder.gsi.go.jp/**', route => route.fulfill({ json: { results: { muniCd: '12231', lv01Nm: `Location lookup fixture ${++lookups}` } } }))
  await page.goto('/?workspace=map')
  await (await sites(page)).getByRole('checkbox', { name: '外部の公開サービスを利用', exact: true }).check()
  await sample(page)
  await page.locator('#brief-regulation > summary').click()
  await page.getByTestId('metric-zoning').locator('summary').click()
  await expect(page.getByTestId('metric-zoning')).toContainText('用途地域の指定なし（公開データ上）')
  await (await sites(page)).getByRole('button', { name: '前提を編集', exact: true }).click()
  const plan = 'Phase 1: 10MW; Phase 2: 20MW; confirm utility allocation and dates.\n'.repeat(30)
  await page.getByRole('textbox', { name: '段階的な増設計画', exact: true }).fill(plan)
  await page.getByTestId('assumption-floors').fill('6.5')
  await page.getByTestId('assumption-pue').click()
  await expect(page.getByTestId('assumption-pue')).toBeFocused()
  await page.getByRole('dialog').getByRole('button', { name: '閉じる', exact: true }).first().click()
  for (const lang of ['ja', 'en'] as const) {
    if (lang === 'en') await english(page)
    await page.locator('.panel-actions').getByRole('button', { name: lang === 'ja' ? '検討書を開く' : 'Open report', exact: true }).click()
    await expect(page.locator('.report-plan-appendix')).toBeVisible()
    for (const id of ['dc', 'road', 'fiber', 'zoning']) await expect(page.locator(`.report-table [data-metric-id="${id}"]`)).toBeVisible()
    await expect(page.locator('.report-location')).toContainText(lang === 'ja' ? '緯度' : 'Latitude')
    await page.emulateMedia({ media: 'print' })
    const map = await page.locator('.report-map img').evaluate(element => {
      const image = element as HTMLImageElement
      return { aspect: image.naturalWidth / image.naturalHeight, height: image.getBoundingClientRect().height, fit: getComputedStyle(image).objectFit }
    })
    expect(map.aspect).toBe(3.75)
    expect(map.height).toBeGreaterThanOrEqual(264)
    expect(map.height).toBeLessThanOrEqual(265)
    expect(map.fit).toBe('cover')
    await page.emulateMedia({ media: null })
    const pdf = await page.pdf({ path: `test-results/round2-long-plan-${lang}-${info.project.name}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
    await shot(page, `report-${lang}`, info.project.name)
    await page.getByRole('button', { name: lang === 'ja' ? '電力会社への相談案' : 'Utility draft', exact: true }).click()
    const textarea = page.locator('.draft-text')
    expect(await textarea.inputValue()).toContain(plan.trim())
    await page.getByRole('button', { name: lang === 'ja' ? '文面をコピー' : 'Copy draft', exact: true }).click()
    await expect(page.getByText(lang === 'ja' ? 'コピーしました' : 'Copied', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: lang === 'ja' ? '所在地を調べ直す' : 'Check location again', exact: true }).click()
    await expect(page.getByText(lang === 'ja' ? '文面を更新しました。もう一度コピーしてください。' : 'Draft updated. Copy again.', { exact: true })).toBeVisible()
    await expect(page.getByText(lang === 'ja' ? 'コピーしました' : 'Copied', { exact: true })).toHaveCount(0)
    await page.getByRole('button', { name: lang === 'ja' ? '文面をコピー' : 'Copy draft', exact: true }).click()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await textarea.inputValue())
    await page.getByRole('dialog').getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close', exact: true }).first().click()
  }
})

// Each regional bilingual workflow has its own deadline; all six reports remain covered.
for (const id of ['tama', 'osaka', 'kitakyushu']) test(`regional rejection reports retain evidence and long expansion plans in bilingual A4 reports · ${id}`, async ({ page }, info) => {
  await page.goto('/?workspace=map')
  await (await sites(page)).getByRole('button', { name: '前提を編集', exact: true }).click()
  await page.getByRole('textbox', { name: '段階的な増設計画', exact: true }).fill('Phase 1: initial load; Phase 2: expansion after utility approval.\n'.repeat(30))
  await page.getByRole('dialog').getByRole('button', { name: '閉じる', exact: true }).first().click()
  await english(page)
  await sample(page, id)
  for (const lang of ['en', 'ja'] as const) {
    if (lang === 'ja') await page.getByRole('button', { name: 'Switch to Japanese', exact: true }).click()
    await page.locator('.panel-actions').getByRole('button', { name: lang === 'ja' ? '検討書を開く' : 'Open report', exact: true }).click()
    await expect(page.locator('.report-map img')).toBeVisible()
    for (const metric of ['terrain', 'zoning', 'dc', 'road', 'fiber']) await expect(page.locator(`[data-metric-id="${metric}"]`)).toBeVisible()
    const pdf = await page.pdf({ path: `test-results/round2-regional-${id}-${lang}-${info.project.name}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
    await page.getByRole('dialog').getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close', exact: true }).first().click()
  }
})

test('invalid successful GeoJSON keeps the workspace usable; one bad save cannot erase the good shortlist', async ({ page }, info) => {
  test.setTimeout(60_000)
  let broken = true
  await page.route('**/data/inzai.geojson', async route => broken ? route.fulfill({ json: { type: 'FeatureCollection', features: [null] } }) : route.continue())
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page)
  await page.locator('#brief-power > summary').click()
  await page.getByTestId('metric-substation66').locator('summary').click()
  await expect(page.getByTestId('metric-substation66')).toContainText('Could not load bundled power data.')
  await expect(page.locator('.app-header')).toBeVisible()
  await shot(page, 'invalid-data-recovery', info.project.name)
  broken = false
  await sample(page)
  await expect(page.getByTestId('metric-substation66')).not.toContainText('Unknown')
  for (const id of ['inzai-upland', 'inzai-river']) {
    await sample(page, id)
    await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  }
  await page.evaluate(() => {
    const key = 'sitecheck:shortlist:v1'
    const data = JSON.parse(localStorage.getItem(key)!)
    delete data.sites[0].evaluation.fit.itMw
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await english(page)
  // The header badge moved to the comparison action in the Sites drawer.
  await expect((await sites(page)).getByRole('button', { name: 'Compare sites (1)', exact: true })).toBeVisible()
  await sample(page, 'ishikari')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await expect((await sites(page)).getByRole('button', { name: 'Compare sites (2)', exact: true })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('sitecheck:shortlist:v1:recovery'))).toContain('"inzai-upland"')
  await page.reload()
  await english(page)
  await expect((await sites(page)).getByRole('button', { name: 'Compare sites (2)', exact: true })).toBeVisible()
  await sample(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await (await sites(page)).getByRole('button', { name: 'Compare sites (3)', exact: true }).click()
  await expect(page.locator('.comparison-table tbody tr').filter({ has: page.getByRole('rowheader', { name: 'INITIAL SCREENING', exact: true }) })).toContainText('flood depths ≥3 m')
  await page.locator('.comparison-table-wrap').evaluate(element => { element.scrollTop = element.scrollHeight; element.scrollLeft = 120 })
  const sticky = await page.locator('.comparison-table thead th').evaluateAll(elements => elements.every(element => {
    const rect = element.getBoundingClientRect(), parent = element.closest('.comparison-table-wrap')!.getBoundingClientRect()
    return rect.top >= parent.top && rect.top < parent.top + 5
  }))
  expect(sticky).toBe(true)
  await shot(page, 'comparison-sticky', info.project.name)
})

test('unexpected React render failure stays inside the report and leaves the map and saved candidates intact', async ({ page }, info) => {
  await page.route(`**/assets/${await builtFile(page, 'inquiries-tab', 'report-document')}`, async route => {
    const response = await route.fetch(), original = await response.text()
    const body = original.replace('Report:function(', 'Report:function(){throw new Error("Workspace render regression fixture")},unusedReport:function(')
    expect(body).not.toBe(original)
    await route.fulfill({ response, body })
  })
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  // The broken view is contained in its own window; the workspace itself keeps running.
  await expect(page.getByTestId('sheet-error')).toContainText('This view could not be shown. The map and your saved data are unchanged.')
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  await expect(page.locator('.app-header')).toBeVisible()
  const errors = failures.get(page)!
  expect(errors.length).toBeGreaterThan(0)
  expect(errors.every(error => error.includes('Workspace render regression fixture'))).toBe(true)
  errors.length = 0
  await shot(page, 'workspace-recovery', info.project.name)
  // Retry renders the same broken view again and is still contained.
  await page.getByTestId('sheet-error').getByRole('button', { name: 'Retry', exact: true }).click()
  await expect(page.getByTestId('sheet-error')).toBeVisible()
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  errors.length = 0
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('sheet-error')).toHaveCount(0)
  await expect((await sites(page)).getByRole('button', { name: 'Compare sites (1)', exact: true })).toBeVisible()
})

test('unbundled offshore coordinates stay unverified and use a flagged flat-site assumption', async ({ page }, info) => {
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: [{ geometry: { coordinates: [139.9805, 35.6] }, properties: { title: 'Tokyo Bay coordinate regression fixture', addressCode: '' } }] }))
  await page.goto('/?workspace=map')
  await english(page)
  await (await sites(page)).getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search an address or place', exact: true }).fill('Tokyo Bay coordinates')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Tokyo Bay coordinate regression fixture' }).click()
  await (await sites(page)).getByRole('checkbox', { name: 'Enable external public services', exact: true }).uncheck()
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await (await parcelTools(page)).getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site', exact: true }).click()
  await expect(page.getByTestId('evaluation-result')).not.toHaveAttribute('data-verdict', 'pass')
  await expect(page.getByTestId('metric-landValidity')).toContainText('terrain unknown')
  const headlineMw = Number(await page.getByTestId('headline-mw').innerText())
  expect(Number.isFinite(headlineMw)).toBe(true)
  expect(headlineMw).toBeGreaterThanOrEqual(0)
  await expect(page.locator('.capacity-bottleneck').last()).toContainText('Flat, serviced')
  await shot(page, 'offshore', info.project.name)
})

test('per-yard N+1 capacity and regional bus voltage reach the visible fit and draft', async ({ page }, info) => {
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page)
  await (await sites(page)).getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-floors').fill('6')
  await page.getByTestId('assumption-rackKw').fill('60')
  await page.getByTestId('assumption-generatorAreaM2').fill('110')
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click()
  expect(Number(await page.getByTestId('headline-mw').innerText())).toBeLessThanOrEqual(25.4)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await expect(page.locator('.fit-details')).toContainText('Electrical N+1 / switchgear / thermal space')
  await expect(page.locator('.fit-details')).toContainText('Whole units use 2:1 yard envelopes')
  await shot(page, 'per-yard-capacity', info.project.name)
  await (await sites(page)).getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-generatorAreaM2').fill('100')
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click()
  await sample(page, 'ishikari')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  const { nearest, voltage, supplyKw } = await page.evaluate(() => {
    const saved = JSON.parse(localStorage.getItem('sitecheck:shortlist:v1')!) as { sites: SavedSite[] }
    return { nearest: saved.sites[0].evaluation.nearestSupply, voltage: saved.sites[0].evaluation.fit.voltage, supplyKw: saved.sites[0].evaluation.fit.supplyKw }
  })
  expect(nearest).not.toBeNull()
  await expect(page.locator('.fit-details')).toContainText(voltage)
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await page.getByRole('button', { name: 'Utility draft', exact: true }).click()
  const draft = await page.locator('.draft-text').inputValue()
  const candidate = draft.match(/Nearby substation candidate: .+ \(([\d.]+) kV/)
  // The whole parcel could take 50 MW or more, which is a 187 kV connection in Hokkaido. No target is stated, so the draft asks for that whole load.
  expect(supplyKw).toBeGreaterThanOrEqual(50000)
  expect(voltage).toBe('187 kV')
  expect(draft).toContain('Requested voltage: 187 kV')
  if (nearest?.voltage) expect(candidate?.[1]).toBe(String(nearest.voltage / 1000))
  else expect(draft).toContain('(voltage unknown,')
  if (nearest?.outsideGuide) expect(draft).toContain('outside the indicative demand-voltage guide, not excluded')
})

test('cold 5 Mbps evaluation retains complete bundled evidence inside the ten-second deadline', async ({ page, context }) => {
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  const session = await context.newCDPSession(page)
  await session.send('Network.enable')
  await session.send('Network.setCacheDisabled', { cacheDisabled: true })
  await session.send('Network.emulateNetworkConditions', { offline: false, latency: 70, downloadThroughput: 5_000_000 / 8, uploadThroughput: 1_000_000 / 8 })
  await page.goto('/?workspace=map')
  await english(page)
  const started = Date.now()
  await sample(page, 'osaka')
  expect(Date.now() - started).toBeLessThan(10_000)
  await expect(page.getByTestId('metric-substation66')).not.toContainText('Unknown')
  await expect(page.getByTestId('hazard-coverage')).toHaveText('100%')
  await expect(page.getByTestId('metric-zoning')).not.toContainText('request failed')
})

test('known bundled power is not discarded when its transfer exceeds the old six-second cutoff', async ({ page }) => {
  await page.route('**/data/tama.geojson', async route => {
    await new Promise(resolve => setTimeout(resolve, 6600))
    await route.continue()
  })

  await page.goto('/?workspace=map')
  await english(page)
  const started = Date.now()
  await (await sites(page)).getByTestId('sample-tama').click()
  await expect(page.getByRole('status').filter({ hasText: 'Reading the evidence' })).toBeVisible()
  await expect(page.getByTestId('evaluation-result')).toBeVisible({ timeout: 10_000 })
  expect(Date.now() - started).toBeLessThan(10_000)
  await expect(page.getByTestId('metric-substation66')).not.toContainText('Unknown')
})

test('a corrupt successful flood tile recovers on reevaluation without reloading the application', async ({ page }) => {
  let corrupt = true
  await page.route('**/data/tiles/flood/16/**', route => corrupt ? route.fulfill({ contentType: 'image/png', body: 'Corrupt image regression fixture' }) : route.continue())
  await page.goto('/?workspace=map')
  await english(page)
  await sample(page, 'inzai-river')
  await expect(page.getByTestId('metric-flood')).toContainText('Unknown')
  corrupt = false
  await sample(page, 'inzai-river')
  await expect(page.getByTestId('metric-flood')).toContainText('Max 3.0 m to under 5.0 m')
  await expect(page.getByTestId('hazard-coverage')).toHaveText('100%')
})

test('preview deployment sends real CSP headers and static HTML carries the matching meta policy', async ({ request }) => {
  const response = await request.get('/')
  expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  expect(response.headers()['referrer-policy']).toBe('no-referrer')
  const html = await response.text()
  expect(html).toContain('http-equiv="Content-Security-Policy"')
  expect(html).toContain("object-src 'none'; base-uri 'none'")
  const geometry = await request.get('/data/osaka.geojson', { headers: { 'Accept-Encoding': 'gzip' } })
  expect(geometry.headers()['content-encoding']).toBe('gzip')
  expect(geometry.headers()['vary']).toContain('Accept-Encoding')
  expect(Number(geometry.headers()['content-length'] ?? 0)).toBeLessThan(700_000)
})
