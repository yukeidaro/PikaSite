import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { booleanPointInPolygon } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'

test('groups nearby readjustment lots and exports utility and railway power separately', async ({ page }) => {
  test.setTimeout(150_000)
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
  await page.goto('/?workspace=map')
  await page.getByRole('button', { name: '沿線スキャン', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '沿線スキャン' })
  await panel.getByLabel('駅・地域').selectOption('hamamatsu')
  await panel.getByLabel('路線').selectOption('main')
  await panel.getByLabel('対象区間').selectOption('regional')
  await panel.getByLabel('線路の片側幅（m）').fill('1000')
  await panel.getByRole('button', { name: 'スキャンする' }).click()
  const results = page.getByTestId('corridor-results')
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    results.getByRole('button', { name: 'GeoJSON', exact: true }).click({ timeout: 120_000 }),
  ])
  const data = JSON.parse(await readFile(await download.path(), 'utf8'))
  type Lot = { id: number; area_m2: number; open_land_cluster_id: number | null; readjustment_district_id: number | null }
  const lots: Feature<Polygon, Lot>[] = data.features
  const lot = lots.find(candidate => booleanPointInPolygon([137.88490, 34.71961], candidate))
  expect(lot?.properties).toMatchObject({ substation_osm_id: 'way/427103831', traction_substation_osm_id: 'way/427119069',
    readjustment_district_id: expect.any(Number), open_land_cluster_id: expect.any(Number), substation_voltage_tag: null })
  const members = lots.filter(feature => feature.properties.open_land_cluster_id === lot!.properties.open_land_cluster_id)
  expect(members.length).toBeGreaterThanOrEqual(4)
  expect(new Set(members.map(f => f.properties.readjustment_district_id)).size).toBe(1)
  const total = members.reduce((sum, f) => sum + f.properties.area_m2, 0)
  const cluster = results.locator(`[data-cluster="${lot!.properties.open_land_cluster_id}"]`)
  const summary = cluster.locator('summary').first()
  await expect(summary).toHaveText(`まとまった空地群 · ${Math.round(total).toLocaleString('ja')} m² · ${members.length} 区画`)
  const cards = cluster.getByTestId('corridor-candidate')
  const card = cards.filter({ hasText: `候補 ${lot!.properties.id} ·` })
  await expect(card).toBeHidden()
  await summary.click()
  await expect(card).toContainText(/一般系統の変電所まで .*way\/427103831/)
  await expect(card).toContainText(/鉄道事業者の変電所 1\.\d+ km/)
  if (process.env.CORRIDOR_CLUSTER_SCREENSHOTS) {
    await card.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.CORRIDOR_CLUSTER_SCREENSHOTS, 'J5-cluster.png') })
  }
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await expect(summary).toContainText('Cluster of open land')
  await expect(cards.filter({ hasText: `Area ${lot!.properties.id} ·` })).toContainText('Railway traction substation')
})
