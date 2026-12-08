import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import { gzipSync } from 'node:zlib'
import { rectangle } from '../src/engine/geometry'
import type { Sample, SavedSite } from '../src/types'

declare global {
  interface Window { reportLongTasks: number[] }
}
test.beforeEach(async ({ page }) => { await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false')) })
const samples: Sample[] = JSON.parse(readFileSync(new URL('../public/data/samples.json', import.meta.url), 'utf8'))
async function start(page: Page, id = 'inzai-upland') {
  await page.goto('/')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await page.getByTestId(`sample-${id}`).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
}
function errors(page: Page) {
  const seen: string[] = []
  page.on('pageerror', error => seen.push(error.message))
  page.on('console', message => { if (message.type() === 'error') seen.push(message.text()) })
  return seen
}
const close = (page: Page) => page.getByRole('dialog').locator('.dialog-heading').getByRole('button', { name: 'Close', exact: true }).click()

test('cold shell and initial basemap use uniformly native contiguous tiles and bilingual attribution', async ({ page }, info) => {
  const seen = errors(page)
  const tiles: string[] = []
  page.on('request', request => { if (/\/data\/tiles\/pale\//.test(request.url())) tiles.push(new URL(request.url()).pathname) })
  const network = await page.context().newCDPSession(page)
  await network.send('Network.enable')
  await network.send('Network.emulateNetworkConditions', { offline: false, latency: 100, downloadThroughput: 200000, uploadThroughput: 200000 })
  const started = performance.now()
  await page.goto('/')
  await expect(page.getByTestId('sample-inzai-upland')).toBeVisible()
  expect(performance.now() - started).toBeLessThan(5000)
  await expect(page.locator('.maplibregl-canvas')).toBeVisible()
  await expect.poll(() => tiles.length).toBeGreaterThan(0)
  await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
  await expect(page.locator('.toast')).toHaveCount(0)
  await expect(page.locator('.map-view-tools')).toHaveCount(0)
  const manifest = JSON.parse(readFileSync(new URL('../public/data/tile-index.json', import.meta.url), 'utf8'))
  for (const path of tiles) {
    expect(path).toMatch(/\/pale\/[4-7]\//)
    expect(manifest.tiles[path.replace('/data/tiles/', '').replace('.png', '')][0]).toBe(200)
  }
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('国土地理院')
  await page.getByRole('button', { name: 'Switch to English' }).click()
  await expect(page.locator('.maplibregl-ctrl-attrib')).toContainText('Geospatial Information Authority of Japan')
  await expect(page.locator('.maplibregl-ctrl-attrib')).not.toContainText('国土地理院')
  await expect(page.locator('.empty-panel')).toContainText('printable report')
  const shell = await page.locator('script[type="module"]').getAttribute('src')
  const response = await page.request.get(shell!)
  expect(gzipSync(await response.body()).length).toBeLessThan(250000)
  await page.screenshot({ path: `test-results/round5-initial-${info.project.name}.png` })
  await network.detach()
  expect(seen).toEqual([])
})

test('malformed successful searches stay in search-specific recovery and recover without workspace errors', async ({ page }) => {
  const seen = errors(page)
  await start(page)
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  const entry = { geometry: { coordinates: [140.12, 35.8] }, properties: { title: 'Valid result fixture', addressCode: '12231' } }
  let payload: unknown = []
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: payload }))
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page.locator('.search-message')).toContainText('Enter an address')
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill(' ')
  await expect(page.locator('.search-message')).toContainText('Enter an address')
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Inzai')
  await expect(page.locator('.search-message')).toHaveCount(0)
  for (payload of [{}, [{ ...entry, properties: { title: {}, addressCode: '12231' } }], [{ ...entry, geometry: { coordinates: [140, 100] } }]]) {
    await page.getByRole('button', { name: 'Search', exact: true }).click()
    await expect(page.locator('.search-message')).toContainText('Address service unavailable')
    await expect(page.locator('.address-results, .workspace-recovery')).toHaveCount(0)
    await expect(page.getByTestId('evaluation-result')).toBeVisible()
  }
  payload = [entry]
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Valid result fixture', exact: true }).click()
  await expect(page.locator('.draw-instructions')).toBeVisible()
  expect(seen).toEqual([])
})

test('reverse geocoder rejects empty and wrongly typed successful payloads without locality verification', async ({ page }) => {
  const seen = errors(page)
  await start(page)
  await page.getByRole('checkbox', { name: 'Enable external public services', exact: true }).check()
  let payload: unknown = { results: {} }
  await page.route('https://mreversegeocoder.gsi.go.jp/**', route => route.fulfill({ json: payload }))
  await page.getByRole('button', { name: 'Prepare utility consultation', exact: true }).click()
  for (payload of [{ results: {} }, { results: { lv01Nm: 1, muniCd: '12231' } }, { results: { lv01Nm: 'Test', muniCd: 12231 } }]) {
    await page.getByRole('button', { name: 'Look up location', exact: true }).click()
    await expect(page.locator('.draft-content')).toContainText('Address lookup unavailable')
    await expect(page.locator('.draft-text')).toHaveValue(/Location check: Unverified/)
    await expect(page.locator('.draft-text')).not.toHaveValue(/undefined/)
    await expect(page.locator('.draft-content')).not.toContainText('Locality checked with GSI')
  }
  payload = { results: { lv01Nm: 'Valid locality fixture', muniCd: '12231' } }
  await page.getByRole('button', { name: 'Look up location', exact: true }).click()
  await expect(page.locator('.draft-content')).toContainText('Locality checked with GSI')
  expect(seen).toEqual([])
})

test('native cartographic camera is 2D north-up and notifications never cover map controls', async ({ page }, info) => {
  await start(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await expect(page.locator('.toast')).toBeVisible()
  const controls = await page.locator('.drawing-toolbar button, .map-view-tools button, .camera-controls button').evaluateAll(elements => {
    const toast = document.querySelector('.toast')!.getBoundingClientRect()
    return elements.map(element => {
      const rect = element.getBoundingClientRect()
      return rect.top >= toast.bottom && rect.left >= 0 && rect.right <= innerWidth
    })
  })
  expect(controls.every(Boolean)).toBe(true)
  await page.getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await page.getByRole('button', { name: 'Switch to 3D', exact: true }).click()
  await page.getByRole('button', { name: 'Map layers', exact: true }).click()
  for (const name of ['Light', 'Standard']) {
    await page.getByRole('button', { name, exact: true }).click()
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('map')).toHaveAttribute('data-camera-pitch', '0')
    await expect(page.getByTestId('map')).toHaveAttribute('data-camera-bearing', '0')
    expect(Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeLessThanOrEqual(15)
  }
  await page.screenshot({ path: `test-results/round5-cartographic-${info.project.name}.png` })
  const zoomIn = page.getByRole('button', { name: 'Zoom in', exact: true })
  await expect(async () => {
    if (await zoomIn.isEnabled()) await zoomIn.click()
    await expect(zoomIn).toBeDisabled({ timeout: 500 })
  }).toPass({ timeout: 8000, intervals: [300, 500] })
  await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeCloseTo(17, 4)
  await expect(page.locator('.cartographic-note')).toContainText('Maximum cartographic detail')
  await page.locator('.cartographic-note').click()
  await expect(page.getByRole('button', { name: 'Aerial', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect(zoomIn).toBeEnabled()
})

test('slow-tile warning remains visible while camera controls are actionable', async ({ page }) => {
  await page.route('**/data/tiles/**', async route => { await new Promise(resolve => setTimeout(resolve, 12000)); await route.continue().catch(() => {}) })
  await start(page, 'inzai-river')
  await expect(page.locator('.toast')).toContainText('Some map tiles are unavailable')
  await page.getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-pitch', '0')
  await expect(page.locator('.toast')).toBeVisible()
  const top = (await page.locator('.toast').boundingBox())!
  const tool = (await page.locator('.map-view-tools').boundingBox())!
  expect(tool.y).toBeGreaterThanOrEqual(top.y + top.height)
})

test('flood blockers accompany hypothetical capacity, copied drafts and visible clipboard recovery', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await start(page, 'inzai-river')
  await expect(page.locator('.headline-stats')).toContainText('Layout capacity — site blocked')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.locator('.header-actions').getByRole('button', { name: 'Compare sites' }).click()
  await expect(page.locator('.comparison-table')).toContainText('Evaluation date')
  await expect(page.locator('.comparison-table')).toContainText('Layout capacity — site blocked')
  await close(page)
  await page.getByRole('button', { name: 'Prepare utility consultation', exact: true }).click()
  await expect(page.locator('.draft-text')).toHaveValue(/Screening verdict: Challenging/)
  await expect(page.locator('.draft-text')).toHaveValue(/More than half of the site overlaps mapped flood/)
  await expect(page.locator('.draft-text')).toHaveValue(/hypothetical layout capacity/)
  await page.getByRole('button', { name: 'Copy draft', exact: true }).click()
  await expect(page.locator('.copy-feedback')).toHaveText('Copied')
  await expect(page.locator('.copy-feedback')).toBeInViewport()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await page.locator('.draft-text').inputValue())
  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')) }))
  await page.getByRole('button', { name: 'Copy draft', exact: true }).click()
  await expect(page.locator('.copy-feedback')).toContainText('copy manually')
  await expect(page.locator('.copy-feedback')).toBeInViewport()
})

test('maximum-length CJK and unbroken names wrap on screen and fit the cover in bilingual adverse reports', async ({ page }, info) => {
  const seen = errors(page)
  await start(page, 'inzai-river')
  await page.getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.locator('.rectangle-input input').fill('100')
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  const viewport = page.viewportSize()!
  for (const name of ['候補地一次評価'.repeat(15).slice(0, 100), 'A'.repeat(100)]) {
    await page.getByRole('textbox', { name: 'Candidate name (editable before saving)' }).fill(name)
    expect(await page.locator('.panel-title h1').evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
    for (const lang of ['en', 'ja']) {
      if (lang === 'ja') await page.getByRole('button', { name: '日本語に切り替え' }).click()
      await page.locator('.panel-actions').getByRole('button', { name: lang === 'en' ? 'Open report' : '検討書を開く', exact: true }).click()
      await expect(page.locator('.report-map img')).toBeVisible()
      await page.emulateMedia({ media: 'print' })
      await page.setViewportSize({ width: 703, height: 1032 })
      await expect.poll(() => page.locator('.report-sources p').first().evaluate(e => getComputedStyle(e).fontSize)).toBe('12px')
      expect(await page.locator('.report-page h1').first().evaluate(e => e.scrollWidth <= e.clientWidth)).toBe(true)
      await expect.poll(async () => page.locator('.report-summary').evaluate(e => e.getBoundingClientRect().bottom - e.closest('article')!.getBoundingClientRect().top)).toBeLessThan(1032)
      const kind = name.startsWith('A') ? 'unbroken' : 'cjk'
      const pdf = await page.pdf({ path: `test-results/round5-${kind}-${lang}-${info.project.name}.pdf`, format: 'A4', preferCSSPageSize: true, printBackground: true })
      expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
      await page.emulateMedia({ media: null })
      await page.setViewportSize(viewport)
      await page.getByRole('dialog').getByRole('button', { name: lang === 'en' ? 'Close' : '閉じる', exact: true }).click()
    }
    await page.getByRole('button', { name: 'Switch to English' }).click()
  }
  expect(seen).toEqual([])
})

test('mixed zoning and voltage alternatives are caveated rather than exclusive eligibility filters', async ({ page }) => {
  const upland = samples.find(s => s.id === 'inzai-upland')!
  const parcel = rectangle(upland.center, upland.width, upland.height)
  const [sw, se, ne] = parcel.geometry.coordinates[0]
  const edge = sw[0] + (se[0] - sw[0]) * .025
  const zone = (left: number, right: number, code: number) => ({ type: 'Feature', properties: { A29_004: code }, geometry: { type: 'Polygon', coordinates: [[[left, sw[1]], [right, sw[1]], [right, ne[1]], [left, ne[1]], [left, sw[1]]]] } })
  await page.route('**/data/zoning.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [zone(sw[0], edge, 1), zone(edge, se[0], 10)] } }))
  await page.route('**/data/inzai.geojson', route => route.fulfill({ json: { type: 'FeatureCollection', features: [
    { type: 'Feature', properties: { power: 'substation', voltage: '66000', name: 'Alternative 66kV fixture' }, geometry: { type: 'Point', coordinates: upland.center } },
    { type: 'Feature', properties: { power: 'line', voltage: '66000' }, geometry: { type: 'LineString', coordinates: [sw, ne] } },
  ] } }))
  await start(page)
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'caution')
  await expect(page.getByTestId('top-reasons')).toContainText('confirm majority-zone rule with the municipality')
  await page.getByTestId('metric-zoning').locator('summary').click()
  await expect(page.getByTestId('metric-zoning')).toContainText('coverage is ≥80%')
  await expect(page.getByTestId('metric-zoning')).toContainText('exceeds 50%')
  await page.getByTestId('metric-route').locator('summary').click()
  await expect(page.getByTestId('metric-route')).toContainText('Alternative 66kV fixture')
  await expect(page.getByTestId('metric-route')).toContainText('outside the indicative demand-voltage guide retained')
})

test('density controls distinguish the capacity-change demo from unchanged AI presets and disclose cooling/access gaps', async ({ page }) => {
  await start(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await expect(page.getByTestId('density-demo')).toContainText('Start here to see capacity change')
  await expect(page.getByTestId('density-no-change')).toBeVisible()
  const before = await page.getByTestId('headline-mw').textContent()
  await page.getByRole('button', { name: 'AI · 30 kW', exact: true }).click()
  await expect(page.getByTestId('headline-mw')).toHaveText(before!)
  await page.getByRole('button', { name: '1. Rack-limited baseline · 1 kW', exact: true }).click()
  const low = Number(await page.getByTestId('headline-mw').textContent())
  await page.getByRole('button', { name: '2. Higher density · 10 kW', exact: true }).click()
  expect(Number(await page.getByTestId('headline-mw').textContent())).toBeGreaterThan(low)
  await close(page)
  await page.locator('.discipline-buttons').getByRole('button', { name: 'Cooling', exact: true }).click()
  await expect(page.locator('.discipline-dock')).toContainText('Cooling redundancy / unit-out')
  await page.locator('.discipline-buttons').getByRole('button', { name: 'Access', exact: true }).click()
  await expect(page.locator('.discipline-dock')).toContainText(/Provisional gate \/ access spur|No boundary access spur found/)
  await expect(page.locator('.discipline-dock')).toContainText('Turning / loading area is NOT allocated')
})

test('report capture has a bounded main-thread cost, reuses identical images and invalidates changed assumptions', async ({ page }, info) => {
  await start(page)
  await page.evaluate(() => {
    const tasks: number[] = []
    window.reportLongTasks = tasks
    new PerformanceObserver(list => tasks.push(...list.getEntries().map(e => e.duration))).observe({ type: 'longtask', buffered: false })
  })
  const started = performance.now()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-map img')).toBeVisible()
  const cold = performance.now() - started
  const first = await page.locator('.report-map img').getAttribute('src')
  await close(page)
  const warmStarted = performance.now()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-map img')).toBeVisible()
  const warm = performance.now() - warmStarted
  expect(await page.locator('.report-map img').getAttribute('src')).toBe(first)
  const tasks = await page.evaluate(() => window.reportLongTasks)
  expect(Math.max(0, ...tasks)).toBeLessThan(1000)
  expect(warm).toBeLessThan(1000)
  writeFileSync(`test-results/round5-report-timing-${info.project.name}.json`, JSON.stringify({ coldMs: cold, warmMs: warm, longTasksMs: tasks }, null, 2))
  await close(page)
  await page.locator('.header-actions').getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByTestId('assumption-setbackM').fill('20')
  await close(page)
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-map img')).toBeVisible()
  expect(await page.locator('.report-map img').getAttribute('src')).not.toBe(first)
})

test('real bundled Inzai evidence retains Promising upland and a materially lower Challenging riverside score', async ({ page }, info) => {
  const seen = errors(page)
  await start(page)
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  const upland = Number(await page.getByTestId('score').textContent())
  await page.getByTestId('sample-inzai-river').click()
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'fail')
  const river = Number(await page.getByTestId('score').textContent())
  expect(upland - river).toBeGreaterThanOrEqual(15)
  await expect(page.getByTestId('top-reasons')).toContainText('Majority of site in flood depths ≥3 m')
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('sitecheck:shortlist:v1')!)) as { sites: SavedSite[] }
  writeFileSync(`test-results/round5-inzai-evidence-${info.project.name}.json`, JSON.stringify(saved, null, 2))
  await page.screenshot({ path: `test-results/round5-riverside-${info.project.name}.png` })
  expect(seen).toEqual([])
})

test('Kaguro survey sheet fits A4 rows and the report leads with its summary', async ({page}, info)=>{
  await page.goto('/?workspace=map&targetMw=30&targetStated=0&site=inzai-kaguro')
  const actions = page.locator('.panel-actions')
  await actions.getByRole('button',{name:'調査成果表・用地調査票'}).click()
  await page.getByRole('button',{name:'用地調査票（提出用）'}).click()
  await expect(page.locator('.land-form').getByRole('button',{name:'印刷',exact:true})).toBeEnabled()
  await page.setViewportSize({width:703,height:1032})
  await page.emulateMedia({media:'print'})
  const heights = await page.locator('.sheet-grid tbody tr').evaluateAll(rows=>rows.map(row=>({
    item:row.querySelector('th')?.textContent,
    mm:row.getBoundingClientRect().height*25.4/96,
  })))
  const tallest = heights.reduce((a,b)=>a.mm>b.mm?a:b)
  const sheet = await page.pdf({path:info.outputPath('survey.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true})
  expect(tallest.mm).toBeLessThanOrEqual(297/4)
  await page.emulateMedia({media:'screen'})
  await page.getByRole('dialog').getByRole('button',{name:'閉じる',exact:true}).first().click()
  await actions.getByRole('button',{name:'検討書を開く'}).click()
  await expect(page.locator('.report-page').first().locator('.report-summary')).toBeVisible()
  await expect(page.locator('.report-toolbar button').filter({hasText:'印刷'})).toBeEnabled()
  const report = await page.pdf({path:info.outputPath('report.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true})
  const pages = (pdf:Buffer)=>pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length
  await info.attach('print measurements',{contentType:'application/json',body:JSON.stringify({sheetPages:pages(sheet),reportPages:pages(report),tallest})})
})
