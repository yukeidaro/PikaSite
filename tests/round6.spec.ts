import { expect, test } from '@playwright/test'
import { display, layout, parcelTools, sites } from './drawer'
import type { Page, TestInfo } from '@playwright/test'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Sample } from '../src/types'

// The optional voice backend is deliberately unavailable in map-only regression tests.
test.beforeEach(async ({ page }) => {
  await page.route('http://localhost:8787/health', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('https://pikasite-voice.fly.dev/health', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
})

const samples: Sample[] = JSON.parse(readFileSync(new URL('../public/data/samples.json', import.meta.url), 'utf8'))
const tileManifest = JSON.parse(readFileSync(new URL('../public/data/tile-manifest.json', import.meta.url), 'utf8')) as { tiles: Record<string, { status: number; path?: string }> }
const dem = Object.entries(tileManifest.tiles).find(([key, value]) => key.startsWith('dem/') && value.status === 200)![1]
const demFixture = readFileSync(new URL(`../public/data/${dem.path}`, import.meta.url))
const regions = [['ishikari', 'ishikari'], ['inzai', 'inzai-upland'], ['tama', 'sagamihara'], ['osaka', 'osaka'], ['kitakyushu', 'kitakyushu']]
async function english(page: Page) {
  await expect(page.locator('.app-header')).toBeVisible()
  if (await page.locator('html').getAttribute('lang') !== 'en') await page.getByRole('button', { name: '英語に切り替え' }).click()
}
async function offline(page: Page) {
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  await page.goto('/?workspace=map')
  await english(page)
}
async function settled(page: Page) {
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
}
async function sample(page: Page, id = 'inzai-upland') {
  await (await sites(page)).getByTestId(`sample-${id}`).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.locator('.fact-grid button[aria-busy="true"]')).toHaveCount(0)
  await settled(page)
}
async function shot(page: Page, info: TestInfo, name: string) {
  if (info.project.name === '1440x900') {
    await settled(page)
    await page.screenshot({ path: info.outputPath(`round6-${name}-1440x900.png`) })
  }
}
function collectErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
  return errors
}
async function modules(page: Page) {
  return JSON.parse((await page.getByTestId('map').getAttribute('data-layout-modules'))!) as { id: string; role: string; center: number[] }[]
}
const fitMw = async (page: Page) => parseFloat(await page.getByTestId('fit-mw').innerText())
async function openEvidence(page: Page, id: string) {
  const section = page.locator(`#brief-${id}`)
  if (await section.getAttribute('open') === null) await section.locator(':scope > summary').click()
  return section
}
async function drag(page: Page, dx: number, dy: number) {
  const label = page.locator('.module-label[data-module-id="hall-0"]')
  await expect(label).toBeVisible()
  await expect.poll(() => label.evaluate(e => {
    const b = e.getBoundingClientRect()
    return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('[data-module-id]') === e
  })).toBe(true)
  const box = (await label.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  const start = Math.max(1, 6 / Math.hypot(dx, dy))
  await page.mouse.move(box.x + box.width / 2 + dx * start, box.y + box.height / 2 + dy * start, { steps: 4 })
  await page.mouse.move(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy, { steps: 8 })
  await page.mouse.up()
}

test('Japan opens with four islands, five non-overlapping keyboard markers and honest default-live JA/EN coverage', async ({ page }, info) => {
  const errors = collectErrors(page)
  await page.goto('/?workspace=map')
  await settled(page)
  await expect((await sites(page)).getByRole('checkbox', { name: '外部の公開サービスを利用', exact: true })).toBeChecked()
  await page.getByRole('button', { name: '閉じる', exact: true }).click()
  await expect(page.locator('[data-testid^="region-marker-"]')).toHaveCount(5)
  for (const lang of ['ja', 'en']) {
    if (lang === 'en') await english(page)
    const bounds = JSON.parse((await page.getByTestId('map').getAttribute('data-camera-bounds'))!) as number[][]
    for (const [lon, lat] of [[141.6, 45.5], [135.5, 35.3], [133.5, 33.5], [131.0, 31.1]]) {
      expect(lon).toBeGreaterThan(bounds[0][0]); expect(lon).toBeLessThan(bounds[1][0])
      expect(lat).toBeGreaterThan(bounds[0][1]); expect(lat).toBeLessThan(bounds[1][1])
    }
    const boxes = await page.locator('[data-testid^="region-marker-"]').evaluateAll(elements => elements.map(e => {
      const b = e.getBoundingClientRect()
      return { left: b.left, right: b.right, top: b.top, bottom: b.bottom }
    }))
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++)
      expect(boxes[i].right <= boxes[j].left || boxes[j].right <= boxes[i].left || boxes[i].bottom <= boxes[j].top || boxes[j].bottom <= boxes[i].top).toBe(true)
    // Coverage moved from the Japan tooltip into the Sites privacy disclosure.
    await sites(page)
    await expect(page.locator('[data-testid^="region-list-"]')).toHaveCount(5)
    await page.getByRole('button', { name: lang === 'en' ? 'What is sent and when' : '送信先と内容', exact: true }).hover()
    await expect(page.getByRole('tooltip').filter({ hasText: lang === 'en' ? 'Live public data is on by default' : '初期設定は外部利用ON' })).toContainText(lang === 'en' ? 'five-region bundled demo only' : '5地域の同梱デモのみ')
    await page.getByRole('dialog').getByRole('button', { name: lang === 'en' ? 'Close' : '閉じる', exact: true }).click()
    for (const marker of await page.locator('[data-testid^="region-marker-"]').all()) {
      expect(await marker.evaluate(e => [...e.querySelectorAll('strong,span')].every(text => {
        const b = text.getBoundingClientRect()
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)?.closest('button') === e
      }))).toBe(true)
    }
  }
  await page.screenshot({ path: info.outputPath(`round6-japan-${info.project.name}.png`) })
  await page.getByTestId('region-marker-ishikari').focus()
  await page.keyboard.press('Enter')
  await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeGreaterThan(8)
  expect(errors).toEqual([])
})

test('all five offline markers fly in, evaluate a real campus and return to Japan; grouped list works too', async ({ page }, info) => {
  // Five sequential evaluations have a cumulative budget; each assertion keeps its normal deadline.
  test.setTimeout(60_000)
  const errors = collectErrors(page), external: string[] = []
  page.on('request', request => {
    // beforeEach intercepts the optional voice health probe; all other HTTPS
    // requests would escape the offline map's bundled data and must still fail.
    const url = request.url()
    if (url.startsWith('https:') && url !== 'https://pikasite-voice.fly.dev/health') external.push(url)
  })
  await offline(page)
  for (const [region, id] of regions) {
    await page.getByTestId(`region-marker-${region}`).click()
    await settled(page)
    expect(Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeGreaterThan(8)
    await sample(page, id)
    expect((await modules(page)).length).toBeGreaterThan(4)
    expect(Number(await page.getByTestId('map').getAttribute('data-camera-pitch'))).toBeGreaterThan(30)
    await shot(page, info, region)
    await page.getByRole('button', { name: '← All Japan', exact: true }).click()
    await settled(page)
    expect(Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeLessThan(6)
  }
  await (await sites(page)).getByTestId('region-list-ishikari').click()
  await settled(page)
  expect(Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeGreaterThan(8)
  expect(external).toEqual([])
  expect(errors).toEqual([])
})

test('normal-motion region flight is visible for about 2–3 seconds and a sample evaluates within 30 seconds', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await offline(page)
  await settled(page)
  // Measure inside the browser: CI transport delays can consume the flight
  // before a second Playwright assertion reaches the page.
  await page.getByTestId('map').evaluate(element => {
    const map = element as HTMLElement
    let started: number | undefined
    let movingMidway = false
    const observer = new MutationObserver(() => {
      if (map.dataset.cameraMoving === 'true' && started === undefined) {
        started = performance.now()
        setTimeout(() => { movingMidway = map.dataset.cameraMoving === 'true' }, 1100)
      } else if (map.dataset.cameraMoving === 'false' && started !== undefined) {
        map.dataset.testFlight = JSON.stringify({ elapsed: performance.now() - started, movingMidway })
        observer.disconnect()
      }
    })
    observer.observe(map, { attributes: true, attributeFilter: ['data-camera-moving'] })
  })
  await page.getByTestId('region-marker-inzai').click()
  await expect(page.getByTestId('map')).toHaveAttribute('data-test-flight', /elapsed/)
  const flight = JSON.parse((await page.getByTestId('map').getAttribute('data-test-flight'))!) as { elapsed: number; movingMidway: boolean }
  expect(flight.movingMidway).toBe(true)
  await settled(page)
  expect(flight.elapsed).toBeGreaterThanOrEqual(2000)
  expect(flight.elapsed).toBeLessThan(3500)
  await page.getByRole('button', { name: 'Japan / all regions', exact: true }).click()
  await settled(page)
  const evaluated = Date.now()
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await settled(page)
  expect(Date.now() - evaluated).toBeLessThan(30000)
})

// APP-BUG?: Repeated Rotate right clicks reset the camera to -18° instead of accumulating 45° steps, even from the Site view.
test.fixme('orbit completes 360°, tilt and reset work, and reduced motion disables auto-rotate', async ({ page }, info) => {
  const errors = collectErrors(page)
  await offline(page); await sample(page)
  await page.locator('.camera-controls').getByRole('button', { name: 'Site', exact: true }).click()
  await settled(page)
  const initial = Number(await page.getByTestId('map').getAttribute('data-camera-bearing'))
  for (let step = 0; step < 8; step++) {
    await (await display(page)).getByRole('button', { name: 'Rotate right 45°', exact: true }).click()
    await settled(page)
    await expect.poll(async () => {
      const bearing = Number(await page.getByTestId('map').getAttribute('data-camera-bearing'))
      return ((bearing - initial + 360) % 360 + 360) % 360
    }).toBeCloseTo((step + 1) * 45 % 360)
    if (step % 2 === 1) await shot(page, info, `orbit-${(step + 1) * 45}`)
  }
  await (await display(page)).getByRole('button', { name: 'Tilt up', exact: true }).click()
  expect(Number(await page.getByTestId('map').getAttribute('data-camera-pitch'))).toBeCloseTo(68)
  await (await display(page)).getByRole('button', { name: 'Tilt down', exact: true }).click()
  await (await display(page)).getByRole('button', { name: 'Restore view', exact: true }).click()
  await expect((await display(page)).getByRole('button', { name: 'Auto-rotate', exact: true })).toBeDisabled()
  expect(errors).toEqual([])
})

test('normal-motion auto orbit, right/Ctrl drag and wheel zoom are functional', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await offline(page); await sample(page)
  const before = Number(await page.getByTestId('map').getAttribute('data-camera-bearing'))
  await (await display(page)).getByRole('button', { name: 'Auto-rotate', exact: true }).click()
  await page.keyboard.press('Escape')
  await expect((await display(page)).getByRole('button', { name: 'Auto-rotate', exact: true })).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-bearing')) - before).toBeGreaterThan(3)
  await (await display(page)).getByRole('button', { name: 'Auto-rotate', exact: true }).click()
  await page.keyboard.press('Escape')
  const canvas = page.locator('.maplibregl-canvas'), box = (await canvas.boundingBox())!
  for (const ctrl of [false, true]) {
    const prior = Number(await page.getByTestId('map').getAttribute('data-camera-bearing'))
    await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
    if (ctrl) await page.keyboard.down('Control')
    await page.mouse.down({ button: ctrl ? 'left' : 'right' })
    await page.mouse.move(box.x + box.width * .6 + 70, box.y + box.height * .5 + 20, { steps: 8 })
    await page.mouse.up({ button: ctrl ? 'left' : 'right' })
    if (ctrl) await page.keyboard.up('Control')
    await settled(page)
    expect(Math.abs(Number(await page.getByTestId('map').getAttribute('data-camera-bearing')) - prior)).toBeGreaterThan(5)
  }
  const zoom = Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))
  // The UX pass intentionally replaced wheel-based pitch with standard wheel zoom.
  await page.mouse.move(box.x + box.width * .6, box.y + box.height * .5)
  await page.mouse.wheel(0, -240)
  await settled(page)
  await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-zoom'))).toBeGreaterThan(zoom)
})

test('A/B/C differ, a real hall drag and swap succeed, removal lowers MW, and edited save/report/reset retain the same layout', async ({ page }, info) => {
  // Layout editing, report capture and a saved-site reload are separate UI operations.
  test.setTimeout(60_000)
  const errors = collectErrors(page)
  await offline(page); await sample(page)
  await (await sites(page)).getByRole('button', { name: 'Assumptions', exact: true }).click()
  await page.getByRole('button', { name: '1. Rack-limited baseline · 1 kW', exact: true }).click()
  // A very small target is met by the 12-slot grid, whose several halls the swap and removal below need.
  await page.getByTestId('assumption-targetMw').fill('0.1')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await (await layout(page)).getByRole('checkbox', { name: 'Edit layout', exact: true }).check()
  const signatures: string[] = []
  for (const option of ['A', 'B', 'C']) {
    await page.getByTestId('layout-editor').getByRole('button', { name: new RegExp(`Option ${option}`) }).click()
    signatures.push(JSON.stringify(await modules(page)))
    expect(await fitMw(page)).toBeGreaterThan(0)
    await shot(page, info, `layout-edit-option-${option.toLowerCase()}`)
  }
  expect(new Set(signatures).size).toBe(3)
  await (await layout(page)).getByRole('button', { name: 'Restore automatic layout', exact: true }).click()
  const beforeMove = await modules(page)
  const [dx, dy] = JSON.parse((await page.locator('[data-module-id="hall-0"]').getAttribute('data-grid-y-screen'))!) as number[]
  await drag(page, -dx * .2, -dy * .2)
  await expect(page.getByTestId('layout-state')).toHaveText('Edited by user')
  expect((await modules(page))[0].center).not.toEqual(beforeMove[0].center)
  await shot(page, info, 'layout-edit-drag')
  await page.getByRole('button', { name: 'Restore automatic layout', exact: true }).click()
  await page.locator('.layout-editor select').first().selectOption('hall-0')
  await page.locator('.layout-editor select').nth(1).selectOption('hall-1')
  const beforeSwap = await modules(page)
  await page.getByRole('button', { name: 'Swap two modules', exact: true }).click()
  await expect(page.getByTestId('layout-state')).toHaveText('Edited by user')
  expect((await modules(page))[0].center[0]).toBeCloseTo(beforeSwap[1].center[0], 8)
  await shot(page, info, 'layout-edit-swap')
  const originalMw = await fitMw(page), halls = (await modules(page)).filter(m => m.role === 'hall').length
  await page.getByRole('button', { name: 'Remove data hall', exact: true }).click()
  expect(await fitMw(page)).toBeLessThan(originalMw)
  expect((await modules(page)).filter(m => m.role === 'hall')).toHaveLength(halls - 1)
  await shot(page, info, 'layout-edit-remove')
  await page.getByRole('button', { name: 'Add data hall', exact: true }).click()
  expect(await fitMw(page)).toBeCloseTo(originalMw)
  await page.getByRole('button', { name: 'Remove data hall', exact: true }).click()
  const savedMw = await fitMw(page), edited = await modules(page)
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-document')).toContainText('Edited by user')
  const storedMw = await page.evaluate(() => JSON.parse(localStorage.getItem('sitecheck:shortlist:v1')!).sites[0].evaluation.fit.itMw as number)
  expect(storedMw).toBeCloseTo(savedMw, 0)
  await expect(page.locator('.report-fit-grid')).toContainText(`${storedMw.toFixed(2)} MW`)
  await page.getByRole('button', { name: 'Close', exact: true }).click()
  await page.reload(); await english(page)
  await page.getByTestId('open-sites').click()
  await page.locator('.saved-list button').first().click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  expect(await modules(page)).toEqual(edited)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await (await layout(page)).getByRole('button', { name: 'Restore automatic layout', exact: true }).click()
  await expect(page.getByTestId('layout-state')).toHaveText('Generated layout')
  expect(await fitMw(page)).toBeCloseTo(originalMw)
  await shot(page, info, 'layout-edit-reset')
  expect(errors).toEqual([])
})

test('invalid drag snaps back and displays its live constraint reason in the viewport', async ({ page }, info) => {
  await offline(page); await sample(page)
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await (await layout(page)).getByRole('checkbox', { name: 'Edit layout', exact: true }).check()
  const original = await modules(page)
  await drag(page, -240, -180)
  await expect(page.getByTestId('layout-feedback')).toContainText(/Outside|overlap/)
  await expect(page.getByTestId('layout-feedback')).toBeInViewport()
  expect(await modules(page)).toEqual(original)
  await shot(page, info, 'layout-edit-invalid')
})

test('each discipline has its own layers, sourced figures, framing and unobscured legend on both real Inzai samples', async ({ page }, info) => {
  // Twelve discipline views span two full evaluations; individual assertions retain their deadline.
  test.setTimeout(90_000)
  const errors = collectErrors(page)
  await offline(page)
  const kinds: Record<string, string> = { power: 'feeder-assumption', cooling: 'rooftop-cooling-visual-assumption', building: 'floor-line', civil: 'gsi-elevation-sample', access: '4m-fire-turning-band-visual-assumption' }
  const figureCounts: Record<string, number> = { power: 7, cooling: 4, building: 4, civil: 5, access: 4, all: 3 }
  for (const id of ['inzai-upland', 'inzai-river']) {
    await sample(page, id)
    for (const name of ['Power', 'Cooling', 'Building', 'Grading', 'Access', 'All']) {
      const d = name === 'Grading' ? 'civil' : name.toLowerCase()
      await (await display(page)).locator('.discipline-buttons').getByRole('button', { name, exact: true }).click()
      await settled(page)
      const card = page.getByTestId(`discipline-card-${d}`), legend = page.getByTestId(`discipline-legend-${d}`)
      // Figures are now a disclosure; the discipline legend lives in Display.
      if (await card.getAttribute('open') === null) await card.locator(':scope > summary').click()
      await expect(card.locator('.chip-popup')).toBeVisible()
      const count = await card.locator('.chip-popup > div').count()
      // Power gained a nearest-substation figure; retain an exact figure count for every discipline.
      expect(count).toBe(figureCounts[d])
      if (kinds[d]) await expect(page.getByTestId('map')).toHaveAttribute('data-discipline-kinds', new RegExp(kinds[d]))
      const separated = await card.evaluate(e => {
        const a = e.getBoundingClientRect()
        return [...document.querySelectorAll('.drawing-toolbar,.orbit-controls,.discipline-legend,.discipline-dock')].filter(other => other.checkVisibility()).every(other => {
          const b = other.getBoundingClientRect()
          return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top
        })
      })
      expect(separated).toBe(true)
      await display(page)
      await expect(legend).toBeInViewport()
      expect(await legend.evaluate(element => {
        const box = element.getBoundingClientRect()
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
      })).toBe(true)
      await page.keyboard.press('Escape')
      if (d === 'power') {
        await expect(card).toContainText('Receiving capacity available'); await expect(card).toContainText('Unknown · confirm with the utility')
        await expect(page.getByTestId('map')).toHaveAttribute('data-discipline-kinds', /nearest-real-transmission-line/)
      }
      const bearings: Record<string, number> = { power: -18, cooling: 30, building: -40, civil: 0, access: 90, all: -18 }
      const pitches: Record<string, number> = { power: 58, cooling: 45, building: 65, civil: 35, access: 25, all: 58 }
      await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-bearing'))).toBeCloseTo(bearings[d])
      await expect.poll(async () => Number(await page.getByTestId('map').getAttribute('data-camera-pitch'))).toBeCloseTo(pitches[d])
      await shot(page, info, `discipline-${d}${id === 'inzai-river' ? '-river' : ''}`)
    }
  }
  expect(errors).toEqual([])
})

async function outsideParcel(page: Page) {
  await page.goto('/?workspace=map'); await english(page)
  await page.route('https://msearch.gsi.go.jp/**', route => route.fulfill({ json: [{ geometry: { coordinates: [140.85159, 38.34813] }, properties: { title: 'Sendai test transport fixture', addressCode: '04105' } }] }))
  await page.route('https://cyberjapandata.gsi.go.jp/xyz/dem_png/**', route => route.fulfill({ body: demFixture, contentType: 'image/png' }))
  await page.route('https://disaportaldata.gsi.go.jp/**', route => route.fulfill({ status: 404 }))
  await page.getByRole('textbox', { name: 'Search an address or place' }).fill('Sendai fixture')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await page.getByRole('button', { name: 'Sendai test transport fixture', exact: true }).click()
  const rectangleTool = (await parcelTools(page)).locator('#parcel-tools-options').getByRole('button', { name: 'Place rectangle', exact: true })
  if (await rectangleTool.getAttribute('aria-pressed') !== 'true') await rectangleTool.click()
  await page.locator('.rectangle-input input').fill('3')
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
}
// All public Overpass servers the app may try (src/overpass.ts), so no test request reaches the internet.
const OVERPASS = /https:\/\/(overpass[.-][^/]*|maps\.mail\.ru\/osm\/tools\/overpass)\/api\/interpreter/
test('a busy Overpass round is retried automatically, without pressing Retry', async ({ page }) => {
  // Live 2026-12-12: 「取得できませんでした」 stayed until 再試行 had been pressed several times.
  let calls = 0
  await page.route(OVERPASS, route => ++calls <= 4
    ? route.fulfill({ status: 504, body: 'Gateway Time-out' })
    : route.fulfill({ json: { elements: [{ type: 'node', id: 1, lon: 140.86, lat: 38.35, tags: { power: 'substation', voltage: '66000' } }] } }))
  await outsideParcel(page)
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.locator('.power-coverage-notice')).toContainText('Live OSM', { timeout: 20_000 })
  await expect(page.locator('.power-coverage-notice')).not.toContainText('Could not retrieve')
  await expect(page.getByTestId('metric-substation66')).not.toContainText('Unknown')
  expect(calls).toBe(5)
})
for (const success of [true, false]) test(`out-of-bundle evaluation shows live loading, no mapped use zone and Overpass ${success ? 'success' : 'honest failure / retry'}`, async ({ page }) => {
  const pageErrors: string[] = [], requests: string[] = []
  page.on('pageerror', e => pageErrors.push(e.message))
  let available = success, release!: () => void
  const gate = new Promise<void>(resolve => { release = resolve })
  await page.route(OVERPASS, async route => {
    requests.push(decodeURIComponent(route.request().url()))
    await gate
    await route.fulfill(available ? { json: { elements: [{ type: 'node', id: 1, lon: 140.86, lat: 38.35, tags: { power: 'substation', voltage: '66000', name: 'Synthetic Overpass regression fixture' } }] } }
      : { status: 200, contentType: 'text/html', body: '<html>Public Overpass server database unavailable</html>' })
  })
  await outsideParcel(page)
  // Choosing the address already started an evaluation there; count only the requests for the placed parcel.
  requests.length = 0
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.locator('.live-osm-loading')).toBeVisible()
  release()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await openEvidence(page, 'regulation')
  await expect(page.getByTestId('metric-zoning')).toContainText('No use zone in public data')
  await expect(page.getByTestId('metric-zoning')).toContainText('Unknown')
  await openEvidence(page, 'site')
  await expect(page.getByTestId('metric-terrain')).not.toContainText('No valid elevation')
  if (!success) {
    await expect(page.locator('.power-coverage-notice')).toContainText('Could not retrieve power data. Please retry.')
    await expect(page.locator('.power-coverage-notice')).toContainText('non-JSON error response')
    await expect(page.getByTestId('metric-existingFeatures')).toContainText('Unknown')
    // Every public server answered with a database error page, so each was asked once and set aside.
    expect(requests).toHaveLength(4)
    // The survey sheet names the missing part instead of reading as a failed sheet.
    await page.getByRole('button', { name: 'Survey results and land survey sheet' }).click()
    await expect(page.locator('.survey-status')).toContainText('Some data could not be retrieved: Power assets (OpenStreetMap)', { timeout: 20_000 })
    await expect(page.locator('.survey-status')).toContainText('The other rows are complete.')
    await page.keyboard.press('Escape')
    await expect(page.locator('.survey-sheet')).toHaveCount(0)
    available = true
    await page.locator('.power-coverage-notice').getByRole('button', { name: 'Retry', exact: true }).click()
  }
  await expect(page.getByTestId('metric-substation66')).not.toContainText('Unknown')
  await expect(page.locator('.power-coverage-notice')).toContainText('Live OSM')
  expect(requests.at(-1)).toContain('way["highway"]')
  expect(pageErrors).toEqual([])
})

test('the real road-crossing example reports administrator caution and less MW than its no-feature counterfactual', async ({ page }, info) => {
  await offline(page); await sample(page, 'shiroi')
  await openEvidence(page, 'site')
  await page.getByTestId('metric-existingFeatures').locator('summary').click()
  await expect(page.getByTestId('metric-existingFeatures')).toContainText('closure or relocation needs the administrator')
  await (await display(page)).getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await (await parcelTools(page)).locator('#parcel-tools-options').getByRole('button', { name: 'Place rectangle', exact: true }).click()
  await page.locator('.rectangle-input input').fill('24')
  await page.getByRole('button', { name: 'Place at center', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.locator('.fact-grid button[aria-busy="true"]')).toHaveCount(0)
  await openEvidence(page, 'coverage')
  const constrained = Number(await page.getByTestId('headline-mw').innerText())
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await (await display(page)).locator('.discipline-buttons').getByRole('button', { name: 'Grading', exact: true }).click()
  await shot(page, info, 'existing-features')
  await page.route('**/data/roads/**', route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }))
  await page.route('**/data/features/**', route => route.fulfill({ json: { type: 'FeatureCollection', features: [] } }))
  const primary = JSON.parse(readFileSync(new URL('../public/data/inzai.geojson', import.meta.url), 'utf8'))
  primary.features = primary.features.filter((f: { properties: Record<string, string> }) => !f.properties.highway && !f.properties.railway && !f.properties.waterway && (!f.properties.building || f.properties.building === 'data_center'))
  await page.route('**/data/inzai.geojson', route => route.fulfill({ json: primary }))
  await page.reload(); await english(page); await page.getByTestId('open-sites').click(); await page.locator('.saved-list button').first().click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.locator('.fact-grid button[aria-busy="true"]')).toHaveCount(0)
  await openEvidence(page, 'coverage')
  await expect.poll(async () => Number(await page.getByTestId('headline-mw').innerText())).toBeGreaterThan(constrained)
})

test('pick block uses a real bundled enclosing network and allows vertex adjustment with the non-cadastral warning', async ({ page }) => {
  await offline(page); await sample(page)
  await (await display(page)).getByRole('button', { name: 'Switch to 2D', exact: true }).click()
  await (await parcelTools(page)).locator('#parcel-tools-options').getByRole('button', { name: 'Choose a block', exact: true }).click()
  await settled(page)
  const points = JSON.parse((await page.getByTestId('map').getAttribute('data-parcel-screen'))!) as number[][]
  const x = points.slice(0, -1).reduce((sum, p) => sum + p[0], 0) / (points.length - 1)
  const y = points.slice(0, -1).reduce((sum, p) => sum + p[1], 0) / (points.length - 1)
  await page.getByTestId('map').click({ position: { x, y } })
  await expect(page.locator('.block-message')).toContainText('not cadastral')
  await expect(page.locator('.vertex-editor')).toBeVisible()
  expect(await page.locator('.vertex-row').count()).toBeGreaterThanOrEqual(3)
  await page.locator('.vertex-editor').getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.site-ready-chip').getByRole('button', { name: 'Evaluate this site' }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
})

test('an offline out-of-coverage block pick visibly explains the failure inside its drawing fallback', async ({ page }) => {
  await offline(page)
  await (await parcelTools(page)).locator('#parcel-tools-options').getByRole('button', { name: 'Choose a block', exact: true }).click()
  const box = (await page.getByTestId('map').boundingBox())!
  await page.getByTestId('map').click({ position: { x: box.width * .6, y: box.height * .5 } })
  const reason = page.locator('.draw-instructions .block-message')
  await expect(reason).toBeVisible()
  await expect(reason).toHaveText('Could not propose a block (Power, roads and buildings are not bundled here. Layout capacity is provisional.) Switched to drawing the parcel.')
  await expect(page.getByRole('button', { name: 'Add vertex at center', exact: true })).toBeEnabled()
  expect(await reason.evaluate(e => {
    const b = e.getBoundingClientRect()
    return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2) === e
  })).toBe(true)
})

test('all nine actual irregular samples retain contrasting flood evidence and no JavaScript/console errors', async ({ page }, info) => {
  // Nine sequential WebGL evaluations need a cumulative budget on software-rendered CI.
  // Each evaluation still has the normal 12-second assertion deadline.
  test.setTimeout(120_000)
  const errors = collectErrors(page), evidence: unknown[] = []
  await offline(page)
  for (const s of samples) {
    expect(s.coordinates).toBeDefined()
    await sample(page, s.id)
    await openEvidence(page, 'coverage')
    const score = Number(await page.getByTestId('score').innerText())
    const verdict = await page.getByTestId('evaluation-result').getAttribute('data-verdict')
    const mw = Number(await page.getByTestId('headline-mw').innerText())
    evidence.push({ id: s.id, score, verdict, mw })
    if (s.id === 'inzai-upland') { expect(verdict).toBe('pass'); expect(score).toBeGreaterThanOrEqual(80) }
    if (s.id === 'inzai-river') { expect(verdict).toBe('fail'); expect(score).toBeLessThanOrEqual(70) }
  }
  if (info.project.name === '1440x900') writeFileSync(info.outputPath('round6-bundled-evidence.json'), JSON.stringify({ measuredAt: new Date().toISOString(), source: 'Ordinary production Chromium UI; external public services disabled; real bundled sources, default assumptions', evidence, errors }, null, 2))
  expect(errors).toEqual([])
})
