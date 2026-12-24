import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'

const address = '静岡県浜松市中央区南伊場町1-1'
const resultName = '静岡県浜松市中央区南伊場町１番'
const lawn = [[137.7110, 34.69845], [137.7120, 34.69874], [137.7130, 34.69839]]

async function open(page: Page) {
  // Recorded public GSI responses. Raster/OSM/A55 evidence still loads through the real app.
  await page.route('https://msearch.gsi.go.jp/**', route => {
    const query = new URL(route.request().url()).searchParams.get('q')
    return route.fulfill({ json: query === address
      ? [{ geometry: { type: 'Point', coordinates: [137.712906, 34.698795] }, properties: { title: resultName, addressCode: '' } }]
      : [] })
  })
  await page.route('https://mreversegeocoder.gsi.go.jp/**', route => route.fulfill({
    json: { results: { muniCd: '22138', lv01Nm: '南伊場町' } },
  }))
  await page.goto('/?workspace=map&lang=ja')
  await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
}

async function pick(page: Page) {
  const search = page.getByRole('textbox', { name: '住所・地名を検索' })
  await search.fill(address)
  const start = Date.now()
  await search.press('Enter')
  await page.getByRole('button', { name: resultName, exact: true }).click()
  return start
}

async function draw(page: Page) {
  await page.locator('.parcel-tools-toggle').click()
  await page.getByRole('group', { name: '区画を指定', exact: true }).getByRole('button', { name: '敷地を描く' }).click()
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-pitch', '0')
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
}

async function mapProjection(page: Page) {
  const map = page.getByTestId('map')
  // Status rows above the map come and go while late evidence arrives and change its height: measure once it has stopped changing.
  let last = ''
  await expect.poll(async () => {
    const now = JSON.stringify([await map.getAttribute('data-camera-bounds'), await map.boundingBox()])
    const same = now === last
    last = now
    return same
  }, { intervals: [700] }).toBe(true)
  const bounds = JSON.parse((await map.getAttribute('data-camera-bounds'))!) as [[number, number], [number, number]]
  const box = (await map.boundingBox())!
  const y = (lat: number) => Math.asinh(Math.tan(lat * Math.PI / 180))
  return { bounds, project: ([lon, lat]: number[]) => [
    box.x + (lon - bounds[0][0]) / (bounds[1][0] - bounds[0][0]) * box.width,
    box.y + (y(bounds[1][1]) - y(lat)) / (y(bounds[1][1]) - y(bounds[0][1])) * box.height,
  ] }
}

test('Hamamatsu address shows sourced evidence and a lawn triangle stays where drawn', async ({ page }) => {
  const errors: string[] = []
  let vectorRequests = 0
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/experimental_bvmap/**', route => { vectorRequests++; return route.fulfill({status: 503}) })
  await page.route(/\/(?:overpass\/api\/|api\/)interpreter\?/, route => route.fulfill({ status: 503 }))
  await open(page)
  const start = await pick(page)
  const facts = page.locator('.fact-grid')
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(facts).toContainText('工業地域')
  await expect(facts).toContainText('都市計画区域内 / 市街化区域')
  await expect(facts).toContainText('名称不明の変電所 · 直線距離・接続可否は要確認')
  await expect(facts).toContainText('0.5 m以上 3.0 m未満')
  await expect(page.getByTestId('metric-flood')).toContainText('最大 0.5 m以上 3.0 m未満')
  const elapsed = Date.now() - start
  console.log(`Hamamatsu: address submit to complete screening facts ${elapsed} ms`)
  expect(elapsed).toBeLessThan(10_000)
  await expect(page.locator('.toast')).toHaveCount(0)
  expect(vectorRequests).toBe(0)
  const reports = process.env.PIKA_DEMO_REPORTS
  if (reports) {
    await expect(page.locator('.map-loading')).toBeHidden()
    await page.screenshot({path:join(reports, 'E-screening.png')})
  }

  await page.getByRole('button', { name: '周辺と接続先', exact: true }).click()
  const station = page.getByTestId('nearest-station')
  await expect(station).toHaveText('名称不明の変電所')
  await expect(station).toHaveAttribute('title', '直線距離・接続可否は要確認')
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  const overview = await mapProjection(page)
  // Representative point of public OSM way 768786458.
  const [stationX, stationY] = overview.project([137.70302, 34.6931775])
  // The label is drawn again whenever evidence arrives.
  await expect.poll(async () => {
    const marker = await station.boundingBox()
    return marker && Math.max(Math.abs(marker.x + marker.width / 2 - stationX), Math.abs(marker.y - stationY - 7))
  }).toBeLessThan(3)
  if (reports) await page.screenshot({path:join(reports, 'E-grid.png')})

  await page.getByRole('button', { name: '敷地', exact: true }).click()
  await draw(page)
  const map = page.getByTestId('map')
  await expect(map).toHaveAttribute('data-basemap-loaded', 'true')
  const drawing = await mapProjection(page)
  for (const [i, point] of lawn.entries()) {
    const [x, y] = drawing.project(point)
    await page.mouse.click(x, y)
    await expect(page.locator('.draw-live')).toContainText(`${i + 1} 頂点`)
  }
  await expect(map).toHaveAttribute('data-camera-bounds', JSON.stringify(drawing.bounds))
  if (reports) await page.screenshot({path:join(reports, 'E-triangle.png')})
  await page.getByRole('button', { name: '描画を完了', exact: true }).click()
  const ring = await page.evaluate(() => {
    const id = new URL(location.href).searchParams.get('site')
    return JSON.parse(sessionStorage.getItem('pika:working:'+id) ?? 'null')?.polygon.geometry.coordinates[0]
  })
  expect(ring).toHaveLength(4)
  lawn.forEach(([lon, lat], index) => {
    expect(ring[index][0]).toBeCloseTo(lon, 4)
    expect(ring[index][1]).toBeCloseTo(lat, 4)
  })
  await page.getByRole('button', { name: 'この敷地を評価', exact: true }).click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  expect(errors).toEqual([])
})

test('changing to draw cancels an in-flight automatic site selection', async ({ page }) => {
  let release!: () => void
  const blocked = new Promise<void>(resolve => { release = resolve })
  await page.route('**/data/features/hamamatsu-window.geojson', async route => { await blocked; await route.continue() })
  await open(page)
  // Draw only once the download is really in flight: drawing earlier cancels the selection before it asks for the file.
  const inFlight = page.waitForRequest('**/data/features/hamamatsu-window.geojson')
  await pick(page)
  await expect(page.locator('.block-message')).toBeVisible()
  await inFlight
  await draw(page)
  const map = page.getByTestId('map')
  await map.locator('canvas').click({ position: { x: 400, y: 205 } })
  await expect(page.locator('.draw-live')).toContainText('1 頂点')
  const response = page.waitForResponse('**/data/features/hamamatsu-window.geojson')
  release()
  await (await response).finished()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await expect(page.locator('.draw-live')).toContainText('1 頂点')
  await expect(page.getByTestId('evaluation-result')).toHaveCount(0)
  await expect(page.locator('.block-message')).toHaveCount(0)
})
