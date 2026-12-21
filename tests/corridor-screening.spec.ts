import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { booleanPointInPolygon } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon } from 'geojson'

test('filters mapped grounds and strips and flags published land readjustment areas', async ({ page }) => {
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
  const results = panel.getByTestId('corridor-results')
  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 120_000 }),
    results.getByRole('button', { name: 'GeoJSON', exact: true }).click({ timeout: 120_000 }),
  ])
  const scan = JSON.parse(await readFile(await download.path(), 'utf8'))
  const counts = scan.metadata.exclusion_counts
  expect((counts.school ?? 0) + (counts.likelySchool ?? 0)).toBeGreaterThan(0)
  expect(counts.narrow).toBeGreaterThan(0)
  expect(scan.excluded_patches.narrow).toHaveLength(counts.narrow)
  const label = '区画整理地区内（保留地等の可能性・要確認）'
  const features: Feature<Polygon | MultiPolygon, { id: number; readjustment: string | null }>[] = scan.features
  expect(features.some(candidate => booleanPointInPolygon([137.85477, 34.71195], candidate))).toBe(false)
  const preserved = features.find(candidate => booleanPointInPolygon([137.88490, 34.71961], candidate))
  expect(preserved?.properties.readjustment).toBe(label)
  const card = results.getByTestId('corridor-candidate').filter({ hasText: `候補 ${preserved?.properties.id} ·` })
  const group = card.locator('xpath=ancestor::details[@data-cluster]')
  if (await group.count()) await group.locator('summary').first().click()
  const badge = card.getByText(label, { exact: true })
  await expect(badge).toBeVisible()
  if (process.env.CORRIDOR_SCREENSHOTS) {
    await badge.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.CORRIDOR_SCREENSHOTS, 'J4-readjustment.png') })
  }
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await expect(page.getByTestId('corridor-results').getByTestId('corridor-candidate').filter({ hasText: `Area ${preserved?.properties.id} ·` })
    .getByText('In a land readjustment district (may include reserve land; verify)', { exact: true })).toBeVisible()
})
