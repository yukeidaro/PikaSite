import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import type { Geometry } from 'geojson'

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
  await page.goto('/?workspace=map')
  await page.getByRole('button', { name: '沿線スキャン', exact: true }).click()
})

test('screens the railway near Hamamatsu station, exports evidence and opens a parcel', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  const panel = page.getByRole('complementary', { name: '沿線スキャン' })
  await expect(panel.getByLabel('駅・地域')).toHaveValue('hamamatsu')
  await expect(panel.getByLabel('線路の片側幅（m）')).toHaveValue('200')
  await expect(panel.getByLabel('最小面積（m²）')).toHaveValue('1000')
  const start = panel.getByRole('button', { name: 'スキャンする' })
  await expect(start).toBeEnabled()
  const started = Date.now()
  await start.click()
  const results = page.getByTestId('corridor-results')
  await expect(results).toBeVisible()
  console.log(`Hamamatsu station scan: ${Date.now() - started} ms`)
  const cards = results.getByTestId('corridor-candidate')
  await expect(cards.first()).toContainText('所有者未確認')
  await expect(results.getByText('データ未収録', { exact: true })).toBeVisible()
  await results.getByLabel('並べ替え').selectOption('sortPower')
  await results.getByText(/出典・データ時点/).click()
  await expect(results.getByRole('link', { name: /洪水（想定最大規模）.*\d{4}-\d{2}-\d{2}/ })).toBeVisible()

  let exported: Geometry | undefined
  for (const format of ['CSV', 'GeoJSON']) {
    const received = page.waitForEvent('download')
    await results.getByRole('button', { name: format, exact: true }).click()
    const download = await received
    const content = await readFile(await download.path(), 'utf8')
    if (format === 'CSV') expect(content).toContain('所有者未確認')
    else {
      const data = JSON.parse(content)
      expect(data.type).toBe('FeatureCollection')
      expect(data.features.length).toBe(await cards.count())
      expect(data.features[0]).toMatchObject({ geometry: { type: 'Polygon' }, properties: { owner_checked: false } })
      expect(data.features[0].properties.area_m2).toBeGreaterThanOrEqual(1000)
      exported = data.features[0].geometry
    }
  }
  await results.getByText(/出典・データ時点/).click()
  if (process.env.CORRIDOR_ARTIFACTS && info.project.name === '1440x900') {
    await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
    await page.screenshot({ path: join(process.env.CORRIDOR_ARTIFACTS, 'B-hamamatsu-scan.png') })
  }
  await cards.first().click()
  await expect(panel).toHaveCount(0)
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  const opened = await page.evaluate(() => {
    const id = new URLSearchParams(location.search).get('site')
    return JSON.parse(sessionStorage.getItem(`pika:working:${id}`) ?? '{}').polygon?.geometry
  })
  expect(opened).toEqual(exported)
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await page.getByRole('button', { name: 'Corridor scan', exact: true }).click()
  await expect(page.getByTestId('corridor-candidate').first()).toContainText('Owner not checked')
  expect(errors).toEqual([])
})

test('marks uncovered stretches and accepts a manually drawn line', async ({ page }, info) => {
  test.setTimeout(90_000)
  const panel = page.getByRole('complementary', { name: '沿線スキャン' })
  const start = panel.getByRole('button', { name: 'スキャンする' })
  await panel.getByLabel('対象区間').selectOption('regional')
  await expect(start).toBeEnabled()
  const started = Date.now()
  await start.click()
  await expect(page.getByTestId('corridor-missing')).toContainText(/データ未収録 · (?:<)?\d+\.\d+%/, { timeout: 60_000 })
  console.log(`Hamamatsu full stretch scan (±200 m): ${Date.now() - started} ms · ${await page.getByTestId('corridor-missing').textContent()}`)
  if (process.env.CORRIDOR_ARTIFACTS && info.project.name === '1440x900') {
    await expect(page.getByTestId('map')).toHaveAttribute('data-basemap-loaded', 'true')
    await page.screenshot({ path: join(process.env.CORRIDOR_ARTIFACTS, 'B-regional-coverage.png') })
  }
  await panel.getByLabel('路線').selectOption('draw')
  const canvas = page.getByTestId('map').locator('canvas.maplibregl-canvas')
  const { width, height } = (await canvas.boundingBox())!
  await canvas.click({ position: { x: width / 2 - 45, y: height / 2 + 15 } })
  await canvas.click({ position: { x: width / 2 + 45, y: height / 2 - 15 } })
  await expect(start).toBeEnabled()
  await start.click()
  await expect(page.getByTestId('corridor-results')).toBeVisible()
  for (const [city, line] of [['shizuoka', 'main'], ['nagoya', 'chuo']]) {
    await panel.getByLabel('駅・地域').selectOption(city)
    await panel.getByLabel('路線').selectOption(line)
    await panel.getByLabel('対象区間').selectOption('station')
    await expect(start).toBeEnabled()
    await start.click()
    await expect(page.getByTestId('corridor-results')).toBeVisible()
  }
})

test('assesses and exports a shortlist with separate confidence and ownership', async ({ page }) => {
  test.setTimeout(90_000)
  const panel = page.getByRole('complementary', { name: '沿線スキャン' })
  await panel.getByRole('button', { name: 'スキャンする' }).click()
  const results = panel.getByTestId('corridor-results')
  await expect(results.getByLabel('評価件数')).toHaveValue('15')
  await results.getByLabel('評価件数').fill('1')
  await results.getByRole('button', { name: '上位候補を評価' }).click()
  await results.getByRole('button', { name: '中止', exact: true }).click()
  await expect(results.getByRole('button', { name: '上位候補を評価' })).toBeEnabled()
  await results.getByRole('button', { name: '上位候補を評価' }).click()
  await expect(results.getByTestId('corridor-progress')).toHaveText('提案順位 · 1', { timeout: 65_000 })
  await expect(results.getByTestId('corridor-candidate').first()).toContainText(/提案順位 1.*確度.*%.*所有者未確認/)
  const details = results.locator('.corridor-candidate-details').first()
  await details.getByText('順位の根拠', { exact: true }).click()
  await expect(details).toContainText('電力')
  const [download] = await Promise.all([page.waitForEvent('download'), details.getByRole('button', { name: '提案シート' }).click()])
  const html = await readFile(await download.path(), 'utf8')
  expect(html).toContain('未確認事項')
  expect(html).toMatch(/@page\s*{\s*size:\s*A4/)
  expect(html).toContain('data:image/jpeg;base64,')
  const [json] = await Promise.all([page.waitForEvent('download'), results.getByRole('button', { name: 'JSON', exact: true }).click()])
  const { metadata, candidates } = JSON.parse(await readFile(await json.path(), 'utf8'))
  expect(metadata.assessment_errors).toEqual([])
  expect(candidates[0].current_use).toHaveProperty('buildingShare')
})
