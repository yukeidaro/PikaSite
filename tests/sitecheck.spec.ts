import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import type { Sample } from '../src/types'

const SAMPLES: Sample[] = JSON.parse(readFileSync(new URL('../public/data/samples.json', import.meta.url), 'utf8'))

const errors = new WeakMap<Page, { kind: string; message: string }[]>()
test.beforeEach(async ({ page }, testInfo) => {
  if (!testInfo.tags.includes('@default-live')) await page.addInitScript(() => {
    if (localStorage.getItem('sitecheck:external-services:v1') === null) localStorage.setItem('sitecheck:external-services:v1', 'false')
  })
  const collected: { kind: string; message: string }[] = []
  errors.set(page, collected)
  page.on('console', message => { if (message.type() === 'error') collected.push({ kind: 'console', message: message.text() }) })
  page.on('pageerror', error => collected.push({ kind: 'page', message: error.message }))
})
test.afterEach(async ({ page }, testInfo) => {
  const collected = errors.get(page) ?? []
  expect(testInfo.title.includes('unavailable') ? collected.filter(error => error.kind === 'page') : collected).toEqual([])
})
async function english(page: Page) {
  if (await page.locator('html').getAttribute('lang') !== 'en') await page.getByRole('button', { name: 'Switch to English' }).click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
}
async function sample(page: Page, id = 'inzai-upland') {
  await page.getByTestId(`sample-${id}`).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
}
async function screenshot(page: Page, name: string, project: string) {
  await page.waitForTimeout(900)
  await page.screenshot({ path: `test-results/${name}-${project}.png` })
}

test('A1 A3 A4: one-click real evidence, traceable unknowns and contrasting flood verdicts', async ({ page }, testInfo) => {
  await page.goto('/')
  await screenshot(page, 'empty', testInfo.project.name)
  const started = Date.now()
  await page.getByTestId('sample-inzai-upland').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await expect(page.locator('.evaluation-panel')).not.toContainText('災害の根拠不足')
  await expect(page.getByTestId('hazard-coverage')).toHaveText('100%')
  expect(Date.now() - started).toBeLessThan(30_000)
  await expect(page.getByTestId('metric-flood')).toContainText('区域外')
  await page.getByTestId('metric-flood').locator('summary').click()
  await expect(page.getByTestId('metric-flood')).toContainText('自治体のハザードマップで確認')
  await expect(page.getByTestId('metric-flood')).toContainText('推定・公表モデル')
  await page.getByTestId('metric-flood').locator('summary').click()
  await page.getByTestId('metric-gridCapacity').locator('summary').click()
  await expect(page.getByTestId('metric-gridCapacity')).toContainText('電力会社への事前相談')
  await expect(page.getByTestId('metric-gridCapacity').getByRole('link')).toHaveAttribute('href', /openstreetmap/)
  await page.getByTestId('metric-substation66').locator('summary').click()
  await expect(page.getByTestId('metric-substation66')).toContainText('測地線距離')
  await page.locator('.panel-scroll').evaluate(element => { element.scrollTop = 0 })
  await screenshot(page, 'upland-ja', testInfo.project.name)
  await sample(page, 'inzai-river')
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'fail')
  await expect(page.getByTestId('top-reasons').locator('p.fail')).toContainText('過半')
  await expect(page.locator('.evaluation-panel')).not.toContainText('災害の根拠不足')
  await expect(page.getByTestId('hazard-coverage')).toHaveText('100%')
  await page.getByTestId('metric-flood').locator('summary').click()
  await expect(page.getByTestId('metric-flood')).toContainText('3.00–<5.00m')
  await expect(page.getByTestId('metric-flood')).toContainText('公式RGB')
  await page.getByRole('button', { name: '地図レイヤー', exact: true }).click()
  await page.getByRole('checkbox', { name: '洪水 · 最大規模' }).check()
  await expect(page.locator('.flood-legend').first()).toBeVisible()
  await page.locator('.panel-scroll').evaluate(element => { element.scrollTop = 0 })
  await screenshot(page, 'river-flood-ja', testInfo.project.name)
})

test('A2: draw, edit and delete vertices, then evaluate in under ten seconds', async ({ page }, testInfo) => {
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await page.getByRole('button', { name: 'Draw parcel', exact: true }).click()
  const box = await page.getByTestId('map').boundingBox()
  if (!box) throw new Error('Map has no dimensions')
  for (const [x, y] of [[.56, .52], [.85, .52], [.85, .70], [.56, .70]]) {
    await page.getByTestId('map').click({ position: { x: box.width * x, y: box.height * y } })
  }
  await expect(page.locator('.draw-live strong')).not.toHaveText('— ha')
  await page.getByRole('button', { name: 'Finish parcel', exact: true }).click()
  await page.getByRole('button', { name: 'Edit vertices', exact: true }).click()
  await expect(page.locator('.vertex-row')).toHaveCount(4)
  await page.getByRole('button', { name: 'Remove Vertex 4', exact: true }).click()
  await expect(page.locator('.vertex-row')).toHaveCount(3)
  const coordinate = page.getByRole('spinbutton', { name: 'Vertex 1 longitude', exact: true })
  const original = Number(await coordinate.inputValue())
  await coordinate.fill((original + .00001).toFixed(6))
  await coordinate.press('Tab')
  await page.locator('.vertex-editor').getByRole('button', { name: 'Close', exact: true }).click()
  const started = Date.now()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible({ timeout: 10_000 })
  expect(Date.now() - started).toBeLessThan(10_000)
  await expect(page.locator('.panel-title h1')).toHaveText(/^Parcel \d+ · [\d.]+ ha$/)
  await screenshot(page, 'drawn-parcel-en', testInfo.project.name)
})

test('A5 A8 A10: assumption edits update MW and extrusion concept, with keyboard-safe bilingual dialogs', async ({ page }, testInfo) => {
  await page.goto('/')
  await page.getByRole('button', { name: '前提を編集', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await english(page)
  await sample(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-rackKw').fill('1')
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  const original = Number(await page.getByTestId('headline-mw').innerText())
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-floors').fill('4')
  await page.getByRole('button', { name: 'AI · 30 kW', exact: true }).click()
  await page.getByTestId('assumption-targetMw').fill('500')
  await expect(page.getByTestId('headline-mw')).not.toHaveText(original.toFixed(1))
  await screenshot(page, 'assumptions-en', testInfo.project.name)
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  const changed = Number(await page.getByTestId('headline-mw').innerText())
  expect(changed).toBeGreaterThan(original)
  expect(changed).toBeLessThan(original * 120)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await expect(page.getByTestId('fit-mw')).toContainText(changed.toFixed(1))
  await expect(page.locator('.fit-details')).toContainText('Target exceeds this concept layout')
  await page.locator('.discipline-buttons').getByRole('button', { name: 'Power', exact: true }).click()
  await expect(page.locator('.discipline-buttons').getByRole('button', { name: 'Power', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.module-label.dimmed').first()).toHaveCSS('opacity', '1')
  await screenshot(page, 'test-fit-power-en', testInfo.project.name)
  const bounds = await page.locator('.workspace-grid').evaluate(element => ({ width: element.scrollWidth, viewport: innerWidth }))
  expect(bounds.width).toBeLessThanOrEqual(bounds.viewport)
  await expect(page.locator('.panel-actions')).toBeInViewport()
  await expect(page.locator('.drawing-toolbar')).toBeInViewport()
})

test('A6: both languages print the A4 report and its appendix and copy the actual utility draft', async ({ page, context }, testInfo) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/')
  await sample(page)
  for (const lang of ['ja', 'en'] as const) {
    if (lang === 'en') await english(page)
    await page.locator('.panel-actions').getByRole('button', { name: lang === 'ja' ? '検討書を開く' : 'Open report', exact: true }).click()
    await expect(page.locator('.report-map img')).toBeVisible()
    await page.getByRole('button', { name: lang === 'ja' ? '印刷 / PDF' : 'Print / PDF', exact: true }).click()
    const pdf = await page.pdf({ path: `test-results/report-${lang}-${testInfo.project.name}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
    await screenshot(page, `report-${lang}`, testInfo.project.name)
    await page.getByRole('button', { name: lang === 'ja' ? '電力会社への相談案' : 'Utility draft', exact: true }).click()
    await expect(page.locator('.draft-text')).toBeVisible()
    await expect(page.locator('.draft-text')).toHaveValue(lang === 'ja' ? /電力会社の指定や接続可能性を示すものではありません/ : /NOT a utility-designated/)
    await page.getByRole('button', { name: lang === 'ja' ? '文面をコピー' : 'Copy draft', exact: true }).click()
    await expect(page.getByText(lang === 'ja' ? 'コピーしました' : 'Copied', { exact: true })).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('.draft-text').inputValue())
    if (lang === 'en') await screenshot(page, 'utility-draft-en', testInfo.project.name)
    await page.getByRole('dialog').getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close', exact: true }).first().click()
  }
})

test('A7: three real candidates survive reload and can be compared and sorted', async ({ page }, testInfo) => {
  await page.goto('/')
  await english(page)
  for (const id of ['inzai-upland', 'inzai-river', 'ishikari']) {
    await sample(page, id)
    await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
    await expect(page.getByText('Candidate saved to shortlist', { exact: true })).toBeVisible()
  }
  await page.reload()
  await english(page)
  await expect(page.locator('.count-badge')).toHaveText('3')
  await page.getByRole('button', { name: 'Compare sites 3', exact: true }).click()
  await expect(page.locator('.comparison-table thead th')).toHaveCount(4)
  await page.getByRole('combobox', { name: 'Sort by' }).selectOption('capacity')
  await expect(page.locator('.comparison-table')).toContainText('Inzai · riverside sample')
  await expect(page.locator('.comparison-table')).toContainText('Ishikari · sample parcel')
  await screenshot(page, 'comparison-en', testInfo.project.name)
  await page.locator('.comparison-table').getByRole('button', { name: 'Open on map' }).first().click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
})

test('all demo regions and layer controls are usable without console errors', async ({ page }, testInfo) => {
  await page.goto('/')
  await english(page)
  for (const item of SAMPLES) {
    await sample(page, item.id)
    await expect(page.locator('.panel-title h1')).toHaveText(item.en)
    await expect(page.getByTestId('metric-substation66')).not.toContainText('Regional power data unavailable')
  }
  await page.getByRole('button', { name: 'Map layers', exact: true }).click()
  for (const name of ['Storm surge', 'Tsunami', 'Landslide', 'Power lines', 'Substations', 'Data centers']) {
    const checkbox = page.getByRole('checkbox', { name, exact: true })
    await checkbox.setChecked(!await checkbox.isChecked())
  }
  await expect(page.getByRole('checkbox', { name: 'Storm surge', exact: true })).toBeChecked()
  await screenshot(page, 'layers-en', testInfo.project.name)
  await page.getByRole('button', { name: 'Data & provenance', exact: true }).click()
  await expect(page.getByRole('link', { name: 'Original tile URLs, response codes and dates' })).toHaveAttribute('href', '/data/tile-manifest.json')
})

test('unavailable public data stays explicitly unknown and API failures do not crash the app', async ({ page }) => {
  await page.route('**/data/inzai.geojson', route => route.fulfill({ status: 503, body: 'Unavailable' }))
  await page.route('**/data/tiles/dem/**', route => route.fulfill({ status: 503, body: 'Unavailable' }))
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ status: 503, body: 'Unavailable' }))
  await page.goto('/')
  await english(page)
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('Enter an address or place name.', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.getByRole('spinbutton', { name: 'Rectangle area' }).fill('0')
  await expect(page.getByRole('button', { name: 'Place at center', exact: true })).toBeDisabled()
  await page.getByRole('spinbutton', { name: 'Rectangle area' }).fill('0.5')
  await expect(page.getByRole('button', { name: 'Place at center', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Inzai')
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.getByText('Address service unavailable. Select directly on the map.', { exact: true })).toBeVisible()
  await sample(page)
  await expect(page.getByTestId('metric-substation66')).toContainText('Unknown')
  await page.getByTestId('metric-substation66').locator('summary').click()
  await expect(page.getByTestId('metric-substation66')).toContainText('503')
  await expect(page.getByTestId('metric-terrain')).toContainText('Unknown')
  await expect(page.getByTestId('metric-gridCapacity')).toContainText('Unknown')
  await expect(page.locator('.power-coverage-notice')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Switch to 2D', exact: true })).toHaveAttribute('aria-pressed', 'false')
})

async function framed(page: Page) {
  const map = page.getByTestId('map')
  await expect(map).toHaveAttribute('data-camera-moving', 'false')
  await expect.poll(async () => map.evaluate(element => {
    const points = JSON.parse((element as HTMLElement).dataset.parcelScreen ?? '[]') as number[][]
    const bounds = element.getBoundingClientRect()
    return points.length > 3 && points.every(([x, y]) => x >= 5 && x <= bounds.width - 5 && y >= 5 && y <= bounds.height - 5)
  })).toBe(true)
  const ratio = Number(await map.getAttribute('data-campus-width'))
  expect(ratio).toBeGreaterThan(.38)
  expect(ratio).toBeLessThan(.62)
  expect(Number(await map.getAttribute('data-camera-pitch'))).toBeCloseTo(58)
}

test('neutral map clicks inspect rather than replace the parcel; warm and fast switching keep 3D framed', async ({ page }, testInfo) => {
  await page.goto('/')
  await english(page)
  for (const id of ['inzai-upland', 'inzai-river', 'inzai-upland']) {
    await sample(page, id)
    await framed(page)
  }
  const result = await page.getByTestId('headline-mw').innerText()
  await page.getByTestId('map').click({ position: { x: 75, y: 250 } })
  await expect(page.locator('.panel-title h1')).toHaveText('Inzai · upland sample')
  await expect(page.getByTestId('headline-mw')).toHaveText(result)
  await page.locator('.module-label:visible').first().click()
  await expect(page.locator('.module-inspection')).toBeVisible()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  for (const id of ['inzai-river', 'inzai-upland', 'inzai-river']) {
    await page.getByTestId(`sample-${id}`).click()
    await page.waitForTimeout(70)
  }
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'fail')
  await framed(page)
  await expect(page.getByTestId('water-volume')).toContainText('3–5 m')
  await page.getByRole('button', { name: 'Surroundings and connections', exact: true }).click()
  await expect(page.locator('.connection-caption')).toBeVisible()
  await page.getByRole('button', { name: 'Site', exact: true }).click()
  await framed(page)
  await compactResultsAndLabels(page, true)
  await page.screenshot({ path: `test-results/round1b-riverside-3d-${testInfo.project.name}.png` })
  await sample(page)
  await framed(page)
  await compactResultsAndLabels(page, false)
  await page.screenshot({ path: `test-results/round1b-upland-3d-${testInfo.project.name}.png` })
})

async function compactResultsAndLabels(page: Page, knockedOut: boolean) {
  const reasons = page.getByTestId('top-reasons').locator('p')
  expect(await reasons.count()).toBeGreaterThan(0)
  expect(await reasons.count()).toBeLessThanOrEqual(3)
  const layout = await page.locator('.module-label:visible').evaluateAll(elements => {
    const rects = elements.map(element => element.getBoundingClientRect())
    return {
      count: rects.length,
      overlap: rects.some((a, i) => rects.some((b, j) => i < j && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top)),
      oneLine: elements.every(element => !element.textContent?.includes('\n')),
    }
  })
  expect(layout.count).toBeGreaterThan(3)
  expect(layout.overlap).toBe(false)
  expect(layout.oneLine).toBe(true)
  const compact = await page.locator('.grid-consult-line').evaluate(element => ({ width: element.clientWidth, content: element.scrollWidth, height: element.clientHeight }))
  expect(compact.content).toBeLessThanOrEqual(compact.width)
  expect(compact.height).toBeLessThan(45)
  await expect(page.locator('.grid-consult-line').getByRole('button', { name: 'Prepare utility consultation' })).toBeVisible()
  await expect(page.locator('.result-overview .evidence-warning,.result-overview .blockers,.hero-blocker')).toHaveCount(0)
  if (knockedOut) {
    await expect(reasons.first()).toHaveClass('fail')
    await expect(page.locator('.score-caption')).toHaveText('Reference score')
    const sizes = await page.getByTestId('score').evaluate(element => {
      const reason = document.querySelector('.top-reasons .fail')!
      return { score: parseFloat(getComputedStyle(element).fontSize), reasonWeight: Number(getComputedStyle(reason).fontWeight) }
    })
    expect(sizes.score).toBeLessThan(30)
    expect(sizes.reasonWeight).toBeGreaterThanOrEqual(600)
    await expect(page.getByTestId('water-volume')).toBeInViewport()
    const contained = await page.getByTestId('water-volume').evaluate(element => {
      const label = element.getBoundingClientRect()
      const map = document.querySelector('[data-testid="map"]')!.getBoundingClientRect()
      return label.left >= map.left && label.right <= map.right && label.top >= map.top && label.bottom <= map.bottom
    })
    expect(contained).toBe(true)
  }
}

test('report reframes the evaluated parcel after an unrelated address search and retains all hazards and terrain', async ({ page }, testInfo) => {
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: [{ geometry: { coordinates: [135.55, 34.854] }, properties: { title: 'Osaka search fixture', addressCode: '' } }] }))
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Osaka')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Osaka search fixture' }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-map')).toHaveAttribute('data-site-id', 'inzai-upland')
  for (const id of ['flood', 'surge', 'tsunami', 'debris', 'steep', 'landslip', 'terrain']) await expect(page.locator(`[data-metric-id="${id}"]`)).toBeVisible()
  const boundaryPixels = await page.locator('.report-map img').evaluate(image => {
    const canvas = document.createElement('canvas')
    canvas.width = (image as HTMLImageElement).naturalWidth; canvas.height = (image as HTMLImageElement).naturalHeight
    const context = canvas.getContext('2d')!
    context.drawImage(image as HTMLImageElement, 0, 0)
    const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
    let count = 0
    for (let i = 0; i < pixels.length; i += 4) if (Math.abs(pixels[i] - 18) < 8 && Math.abs(pixels[i + 1] - 87) < 8 && Math.abs(pixels[i + 2] - 79) < 8) count++
    return count
  })
  expect(boundaryPixels).toBeGreaterThan(250)
  await page.screenshot({ path: `test-results/round1-report-reframed-${testInfo.project.name}.png` })
})

test('cancelled shared flood transport retains evidence for the next river evaluation', async ({ page }) => {
  await page.route('**/data/tiles/flood/16/**', async route => {
    await new Promise(resolve => setTimeout(resolve, 600))
    await route.continue()
  })
  await page.goto('/')
  await english(page)
  await page.getByTestId('sample-inzai-river').click()
  await page.waitForTimeout(100)
  await page.getByTestId('sample-inzai-upland').click()
  await page.waitForTimeout(100)
  await page.getByTestId('sample-inzai-river').click()
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'fail')
  await expect(page.getByTestId('top-reasons').locator('p.fail')).toContainText('flood depths ≥3 m')
  await expect(page.getByTestId('metric-flood')).toContainText('3.00–<5.00m')
})

test('unavailable slow visible flood transport cannot bypass the ten-second evaluation deadline', async ({ page }) => {
  let pending = 0
  await page.route('**/data/tiles/flood/16/**', () => { pending++ })
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: [{ geometry: { coordinates: [140.159, 35.864] }, properties: { title: 'River deadline fixture', addressCode: '' } }] }))
  await page.goto('/')
  await english(page)
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.getByRole('button', { name: 'Map layers', exact: true }).click()
  await page.getByRole('checkbox', { name: 'Flood · maximum', exact: true }).check()
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('River')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'River deadline fixture' }).click()
  await expect.poll(() => pending).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  const start = Date.now()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible({ timeout: 9500 })
  expect(Date.now() - start).toBeLessThan(10_000)
  await expect(page.getByTestId('metric-flood')).toContainText('Unknown')
  await expect(page.getByTestId('evaluation-result')).not.toHaveAttribute('data-verdict', 'pass')
  await page.unrouteAll({ behavior: 'ignoreErrors' })
})

test('editing a sample forks its identity and invalidates locality; toasts never block evaluation', async ({ page }) => {
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.getByRole('button', { name: 'Edit vertices', exact: true }).click()
  const longitude = page.getByRole('spinbutton', { name: 'Vertex 1 longitude', exact: true })
  await longitude.fill('140.130000')
  await longitude.press('Tab')
  await expect(page.locator('.panel-title h1')).toHaveText(/^Parcel \d+ · [\d.]+ ha$/)
  await expect(page.locator('.location-line')).toContainText('address unverified')
  await page.locator('.vertex-editor').getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await expect(page.locator('.count-badge')).toHaveText('2')
  await page.getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  await expect(page.getByText('Parcel ready. Evaluate this site to see results.', { exact: true })).toBeVisible()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
})

test('comparison warns on different saved assumptions and malformed storage recovers', async ({ page }) => {
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-floors').fill('1')
  await page.getByTestId('assumption-rackKw').fill('1')
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  await sample(page, 'inzai-river')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.getByRole('button', { name: 'Compare sites 2', exact: true }).click()
  await expect(page.getByTestId('assumptions-differ')).toContainText('not a like-for-like comparison')
  await expect(page.locator('.comparison-table')).toContainText('1F · 1 kW/rack')
  await page.evaluate(() => {
    const key = 'sitecheck:shortlist:v1'
    const data = JSON.parse(localStorage.getItem(key)!)
    delete data.sites[0].evaluation.fit.itMw
    localStorage.setItem(key, JSON.stringify(data))
  })
  await page.reload()
  await english(page)
  await expect(page.getByText('Saved data could not be read. Check the browser storage data.', { exact: true })).toBeVisible()
  await expect(page.locator('.count-badge')).toHaveText('1')
  await sample(page)
})

test('bundled mode sends no external coordinates, address lookup is explicit and map controls are bilingual', async ({ page, request }) => {
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  const external: string[] = []
  page.on('request', request => { const url = new URL(request.url()); if (url.protocol.startsWith('http') && url.hostname !== '127.0.0.1') external.push(request.url()) })
  await page.goto('/')
  await expect(page.getByRole('button', { name: '拡大', exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: '縮小', exact: true })).toBeVisible()
  await english(page)
  await expect(page.getByRole('button', { name: 'Zoom in', exact: true })).toBeVisible()
  await sample(page)
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await page.getByRole('button', { name: 'Utility draft', exact: true }).click()
  await expect(page.getByRole('button', { name: 'Look up location', exact: true })).toBeDisabled()
  await expect(page.locator('.draft-content')).toContainText('Location unverified')
  expect(external).toEqual([])
  const headers = await request.get('/')
  expect(headers.headers()['content-security-policy']).toContain("frame-ancestors 'none'")
  const geometry = await request.get('/data/inzai.geojson', { headers: { 'Accept-Encoding': 'gzip' } })
  expect(geometry.headers()['content-encoding']).toBe('gzip')
  const manifest = await request.get('/data/tile-manifest.json', { headers: { 'Accept-Encoding': 'gzip' } })
  expect(manifest.headers()['content-encoding']).toBe('gzip')
  expect(Object.keys((await manifest.json()).tiles).length).toBeGreaterThan(0)
})

test('external services default on, and both on/off choices persist across reloads', { tag: '@default-live' }, async ({ page }) => {
  await page.goto('/')
  await english(page)
  const toggle = page.getByRole('checkbox', { name: 'Enable external public services', exact: true })
  await expect(toggle).toBeChecked()
  await expect(page.locator('.privacy-disclosure')).toContainText('GSI / hazard portal')
  await toggle.uncheck()
  await page.reload()
  await english(page)
  await expect(toggle).not.toBeChecked()
  await toggle.check()
  await page.reload()
  await english(page)
  await expect(toggle).toBeChecked()
  await toggle.uncheck()
  await expect(page.locator('.privacy-disclosure')).toContainText(/no external requests/i)
})

test('unavailable reverse geocoding never claims a verified address', async ({ page }) => {
  await page.route('https://mreversegeocoder.gsi.go.jp/**', route => route.fulfill({ status: 503, body: 'Unavailable' }))
  await page.goto('/')
  await english(page)
  await sample(page)
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await page.getByRole('button', { name: 'Utility draft', exact: true }).click()
  await page.getByRole('button', { name: 'Look up location', exact: true }).click()
  await expect(page.locator('.draft-content')).toContainText('Address lookup unavailable')
  await expect(page.locator('.draft-text')).toHaveValue(/Location check: Unverified/)
  await expect(page.locator('.draft-content .notice')).not.toContainText('Locality checked')
})

test('completed evaluation stages appear in order for a visible two-second progression', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const seen = new Map<string, number>()
    const observer = new MutationObserver(() => {
      for (const step of document.querySelectorAll<HTMLElement>('.loading-step.complete')) {
        if (step.dataset.stage && !seen.has(step.dataset.stage)) seen.set(step.dataset.stage, performance.now())
      }
      document.documentElement.dataset.stageHistory = JSON.stringify([...seen])
      if (document.querySelector('[data-testid="evaluation-result"]')) observer.disconnect()
    })
    observer.observe(document.body, { childList: true, subtree: true, attributes: true })
  })
  const started = Date.now()
  await sample(page)
  expect(Date.now() - started).toBeGreaterThanOrEqual(1750)
  const steps: [string, number][] = JSON.parse((await page.locator('html').getAttribute('data-stage-history'))!)
  expect(steps.map(([name]) => name)).toEqual(['power', 'hazards', 'site', 'regulation', 'fit'])
  expect(steps[4][1] - steps[0][1]).toBeGreaterThan(1300)
})

async function secondaryContrast(page: Page) {
  const measurements = await page.evaluate(() => {
    const selectors = '.language-separator,.sidebar-heading .eyebrow,.panel-title .eyebrow,.sample-number,.sample-card small,.sidebar-footer>span,.score-number>span,.headline-stats small,.category-score small,.concept-badge,.metric-label,.tag,.capacity-hero>span,.capacity-hero small,.fit-values dt,.field-label small,.default-value,.number-input>span,.report-kicker,.report-small,.report-map figcaption,.report-table td,.report-assumptions>div'
    const rgb = (color: string) => color.match(/[\d.]+/g)!.map(Number)
    const luminance = (color: number[]) => color.slice(0, 3).map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i], 0)
    return [...document.querySelectorAll<HTMLElement>(selectors)].filter(element => element.checkVisibility()).map(element => {
      const ancestors: Element[] = []
      for (let parent: Element | null = element; parent; parent = parent.parentElement) ancestors.unshift(parent)
      let background = [255, 255, 255]
      for (const parent of ancestors) {
        const [r, g, b, alpha = 1] = rgb(getComputedStyle(parent).backgroundColor)
        background = [r, g, b].map((v, i) => v * alpha + background[i] * (1 - alpha))
      }
      const style = getComputedStyle(element)
      const foreground = rgb(style.color)
      const light = [luminance(foreground), luminance(background)].sort((a, b) => a - b)
      return { label: `${element.className}: ${element.textContent?.slice(0, 35)}`, ratio: (light[1] + .05) / (light[0] + .05), size: parseFloat(style.fontSize) }
    })
  })
  expect(measurements.length).toBeGreaterThan(10)
  expect(measurements.filter(item => item.ratio < 4.5 || item.size < 11)).toEqual([])
}

test('secondary labels meet AA and the adverse riverside report remains two readable pages', async ({ page }, testInfo) => {
  await page.goto('/')
  await english(page)
  await sample(page, 'inzai-river')
  await secondaryContrast(page)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await secondaryContrast(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await secondaryContrast(page)
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).first().click()
  for (const lang of ['en', 'ja'] as const) {
    if (lang === 'ja') await page.getByRole('button', { name: '日本語に切り替え' }).click()
    await page.locator('.panel-actions').getByRole('button', { name: lang === 'ja' ? '検討書を開く' : 'Open report', exact: true }).click()
    await expect(page.locator('.report-map img')).toBeVisible()
    await secondaryContrast(page)
    const pdf = await page.pdf({ path: `test-results/round1-riverside-report-${lang}-${testInfo.project.name}.pdf`, format: 'A4', printBackground: true, preferCSSPageSize: true })
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
    await page.getByRole('dialog').getByRole('button', { name: lang === 'ja' ? '閉じる' : 'Close', exact: true }).first().click()
  }
})
