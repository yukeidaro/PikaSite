import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'
import { backendUrl, signIn } from './account'

test('trial workspace shows coarse results, exports only disclosed lots, and closes at expiry', async ({ page }) => {
  test.skip(!backendUrl(), 'needs a mock backend URL')
  test.setTimeout(240_000)
  const reports = process.env.CORRIDOR_TRIAL_REPORT_DIR
  const now = new Date()
  const expires = new Date(now.getTime() + 10 * 60_000)
  await page.clock.install({ time: now })
  await page.route('https://**/*', route => route.abort())
  await page.route('https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/**/*.pbf', route =>
    route.fulfill({ body: Buffer.alloc(0), headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route(/^https:\/\/cyberjapandata\.gsi\.go\.jp\/xyz\/(?:pale|std|seamlessphoto)\/\d+\/\d+\/\d+\.(?:png|jpg)$/, async route => {
    const file = new URL(route.request().url()).pathname.replace('/xyz/', '')
    const headers = { 'Access-Control-Allow-Origin': '*' }
    try {
      const body = await readFile(join('public/data/tiles', file))
      return route.fulfill({ body, contentType: file.endsWith('.jpg') ? 'image/jpeg' : 'image/png', headers })
    } catch (error) {
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return route.fulfill({ status: 404, headers })
      throw error
    }
  })
  const workspace = {
    id: '00000000-0000-4000-8000-000000000107', slug: 'trial-preview',
    name: { ja: '試用ワークスペース', en: 'Trial workspace' },
    settings: { corridor: { region: 'nagoya', line: 'chuo' }, disclosure: { mode: 'preview', previewTopN: 3 } },
  }
  await signIn(page, { workspaces: [workspace], memberships: [{ slug: workspace.slug, role: 'trial', expires_at: expires.toISOString(), expired: false }] })
  await page.addInitScript(() => localStorage.setItem('sitecheck:language:v1', 'ja'))
  await page.goto(`/?ws=${workspace.slug}`)
  const banner = page.getByTestId('workspace-trial')
  await expect(banner).toContainText(/試用期間: \d{4}年\d{1,2}月\d{1,2}日まで/)
  await expect(banner).toContainText('継続利用はお問い合わせください')
  await page.getByRole('button', { name: '沿線スキャン', exact: true }).click()
  const panel = page.getByRole('complementary', { name: /^(沿線スキャン|Corridor scan)$/i })
  await expect(panel.getByLabel('路線')).toHaveValue('chuo')
  await panel.getByLabel('対象区間').selectOption('regional')
  await panel.getByLabel('線路の片側幅（m）').fill('1000')
  await panel.getByRole('button', { name: 'スキャンする' }).click()
  const results = panel.getByTestId('corridor-results')
  const summary = results.getByTestId('corridor-summary')
  await expect(summary).toBeVisible({ timeout: 180_000 })
  await expect(summary).toContainText('除外件数（理由別）')
  await expect(results.getByTestId('corridor-progress')).toHaveText('開示候補 · 4', { timeout: 90_000 })
  const locked = results.getByTestId('corridor-locked')
  await expect(locked.first()).toContainText(/候補 #1 · .+ m².+ · 名古屋市昭和区/)
  await expect(locked.first()).toContainText('詳細は本契約後に開示')
  await expect(locked.first().getByRole('button')).toHaveCount(0)
  const group = results.locator('.corridor-cluster').first()
  await group.locator('summary').first().click()
  await expect(group.getByTestId('corridor-candidate')).toHaveCount(2)
  const candidate = group.locator('.corridor-candidate-details').first()
  await candidate.getByText('順位の根拠', { exact: true }).click()
  await expect(candidate.getByRole('img')).toBeVisible()
  await expect.poll(() => candidate.getByRole('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  const download = async (label: string) => {
    const [file] = await Promise.all([page.waitForEvent('download'), results.getByRole('button', { name: label, exact: true }).click()])
    return readFile(await file.path(), 'utf8')
  }
  const json = JSON.parse(await download('JSON'))
  expect(json.summary).toMatchObject({ candidate_count: 68, cluster_count: expect.any(Number) })
  expect(json.excluded_patches).toBeUndefined()
  const ids = json.candidates.map(({ id }: { id: number }) => id)
  expect(ids).toEqual([57, 10, 33, 53])
  const geojson = JSON.parse(await download('GeoJSON'))
  expect(geojson.summary).toEqual(json.summary)
  expect(geojson.features.map(({ properties }: { properties: { id: number } }) => properties.id)).toEqual(ids)
  const csv = await download('CSV')
  expect(csv.split('\r\n').slice(1).map(line => Number(line.split(',')[0].slice(1, -1)))).toEqual(ids)
  expect(csv).toContain('""candidate_count"":68')
  const sheets = await download('A4出力（開示分）')
  expect(sheets).toContain('スキャン集計')
  expect(sheets.match(/<article class="sheet">/g)).toHaveLength(ids.length)
  expect(sheets).toContain('data:image/jpeg;base64,')
  if (reports) {
    await locked.first().scrollIntoViewIfNeeded()
    await page.screenshot({ path: join(reports, 'J6-preview.png') })
    await summary.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await page.screenshot({ path: join(reports, 'J6-summary.png') })
  }
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await expect(banner).toContainText('Trial until')
  await expect(locked.first()).toContainText('Details available after contract')
  await page.clock.fastForward(11 * 60_000)
  await expect(page.getByRole('heading', { name: 'Your trial has ended' })).toBeVisible()
  await expect(panel).toHaveCount(0)
  await page.reload()
  await expect(page.getByRole('heading', { name: '試用期間が終了しました' })).toBeVisible()
  await expect(page.getByText('継続利用はお問い合わせください。')).toBeVisible()
  if (reports) await page.screenshot({ path: join(reports, 'J6-expired.png') })
})
