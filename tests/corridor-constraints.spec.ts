import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('explains an announced plan and liquefaction on the card, sheet and exports', async ({ page }) => {
  test.setTimeout(240_000)
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
  await page.goto('/?workspace=map')
  await page.getByRole('button', { name: '沿線スキャン', exact: true }).click()
  const panel = page.getByRole('complementary', { name: '沿線スキャン' })
  await panel.getByLabel('駅・地域').selectOption('shizuoka')
  await panel.getByLabel('路線').selectOption('main')
  await panel.getByLabel('対象区間').selectOption('regional')
  await panel.getByLabel('線路の片側幅（m）').fill('600')
  await panel.getByRole('button', { name: 'スキャンする' }).click()
  const results = panel.getByTestId('corridor-results')
  const sounding = results.getByRole('listitem').filter({ has: page.getByRole('link', { name: /サウンディング調査結果を公表/ }) }).first()
  const card = sounding.getByTestId('corridor-candidate')
  await expect(card).toContainText('公的な活用計画あり', { timeout: 160_000 })
  await sounding.getByRole('button', { name: 'この候補を評価' }).click()
  await expect(results.getByTestId('corridor-progress')).toHaveText('提案順位 · 1', { timeout: 60_000 })
  await expect(card).toContainText(/液状化.*PL \d/)
  await expect(card).toContainText(/OSM (node|way|relation)\/\d+/)
  const download = async (label: string) => {
    const next = page.waitForEvent('download')
    await results.getByRole('button', { name: label, exact: true }).click()
    return readFile(await (await next).path(), 'utf8')
  }
  const json = JSON.parse(await download('JSON'))
  const candidate = json.candidates[0]
  expect(candidate).toMatchObject({ constrained: true, constraints: expect.arrayContaining(['publicPlan', 'liquefaction']),
    public_plans: expect.arrayContaining([expect.objectContaining({ status: 'soundingResults', publishedOn: '2024-02-26' })]) })
  expect(candidate.substation_m).toBe(candidate.power.straightKm * 1000)
  expect(candidate.substation_osm_id).toBe(candidate.power.assetId)
  const [header, firstRecord] = (await download('CSV')).split(/\r?\n/, 2)
  expect(header).toContain('"constraints"')
  expect(firstRecord.includes(JSON.stringify(candidate.constraints).replaceAll('"', '""'))).toBe(true)
  const html = await download('上位をまとめて出力')
  const sheet = await page.context().newPage()
  await sheet.setContent(html)
  const article = sheet.locator('article').nth(1)
  await expect(article).toContainText('公的な活用計画あり')
  await expect(article).toContainText(candidate.substation_osm_id)
  await expect(article.getByRole('link', { name: /サウンディング調査結果を公表/ })).toHaveAttribute('href', candidate.public_plans.find((plan: { status: string }) => plan.status === 'soundingResults').source)
  if (process.env.CORRIDOR_SCREENSHOTS) {
    await sounding.scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(process.env.CORRIDOR_SCREENSHOTS, 'J3-ranked.png') })
    await article.screenshot({ path: join(process.env.CORRIDOR_SCREENSHOTS, 'J3-sheet.png') })
  }
  const pdf = await sheet.pdf({ preferCSSPageSize: true })
  expect(pdf.toString('latin1').match(/\/Type \/Page\b/g)).toHaveLength(2)
  await sheet.close()
})
