import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

test('paste three registry candidates, screen and save them, then open an answer', async ({ page, context }, info) => {
  await page.route('https://**/*', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
  await page.clock.setFixedTime(new Date('2026-12-21T19:00:00+09:00'))
  await page.goto('/?workspace=map')
  await page.getByTestId('open-sites').click()
  await page.getByRole('button', { name: '一括取込' }).click()
  const dialog = page.getByRole('dialog', { name: '一括取込' })
  const screenshot = async (suffix: string) => {
    if (process.env.BULK_REPORT_DIR && info.project.name === '1440x900') {
      await page.screenshot({ path: join(process.env.BULK_REPORT_DIR, `A-${suffix}.png`) })
    }
  }
  const input = dialog.getByRole('textbox', { name: '候補地一覧を貼り付け' })
  const address = '徳島県板野郡板野町大寺字郡頭'
  const list = [
    '候補地名\t所在地\t地番\t回答容量\t最短受電時期\t回答日\t回線数\t電柱番号（1回線目）',
    `サンプルA\t${address}\t84-1\t２．４ MW\t2027-04\t2026-05-01\t２\tA-1`,
    `サンプルB\t${address}\t84-2\t5000 kW\t2027-10\t2026-12-03\t1`,
    `サンプルC\t${address}\t85-1\t3 MW\t2028-02\t2026-10-05\t2`,
  ].join('\n')
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate(value => navigator.clipboard.writeText(value), list)
  await input.click()
  await input.press('ControlOrMeta+V')
  const preview = dialog.getByRole('table', { name: '取込プレビュー' })
  await expect(preview.locator('tbody tr')).toHaveCount(3)
  await expect(preview.getByRole('cell', { name: '2400', exact: true })).toBeVisible()
  await dialog.getByText('一括評価の設定', { exact: true }).click()
  await dialog.getByRole('checkbox', { name: '住宅との離隔（自主基準）' }).check()
  await screenshot('preview')
  await dialog.getByRole('button', { name: '一括評価して保存' }).click()
  const results = dialog.getByRole('table', { name: '一括評価結果' })
  await expect(dialog.getByRole('status')).toContainText('保存済み 3', { timeout: 30000 })
  await expect(results.locator('tbody tr')).toHaveCount(3)
  await expect(results.getByText('古い回答・再確認')).toHaveCount(1)
  const [download] = await Promise.all([page.waitForEvent('download'), dialog.getByRole('button', { name: 'CSVで書き出す' }).click()])
  const csv = await readFile((await download.path())!, 'utf8')
  expect(csv).toContain('"2400"')
  expect(csv).toContain('"サンプルC"')
  await results.getByRole('button', { name: '回答容量（kW）' }).click()
  await expect(results.locator('tbody tr').nth(1)).toContainText('サンプルC')
  await screenshot('results')
  const search = dialog.getByRole('searchbox')
  await search.fill('サンプルA')
  await expect(results.locator('tbody tr')).toHaveCount(1)
  await results.getByRole('button', { name: 'サンプルA' }).click()
  await expect(page.getByTestId('imported-power-answer')).toContainText('2026-05-01付の電力会社回答（入力情報）')
  await expect(page.getByTestId('imported-power-answer')).toContainText('古い回答・再確認')
  await screenshot('workspace')
  await page.getByRole('button', { name: '調査成果表・用地調査票', exact: true }).click()
  await expect(page.locator('.survey-sheet').getByText('2026-05-01付の電力会社回答（入力情報）').first()).toBeVisible()
  await page.reload()
  await expect(page.getByTestId('imported-power-answer')).toContainText('2,400 kW')
})

test('a fictional list with power answers flows into the comparison by region, energization and fiber', async ({ page }, info) => {
  await page.route('https://**/*', route => route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
  await page.clock.setFixedTime(new Date('2026-12-21T19:00:00+09:00'))
  await page.goto('/?workspace=map')
  await page.getByTestId('open-sites').click()
  await page.getByRole('button', { name: '一括取込' }).click()
  const dialog = page.getByRole('dialog', { name: '一括取込' })
  const address = '徳島県板野郡板野町大寺字郡頭'
  // Fictional rows: two power lines with pole tags on one, one line on the other.
  await dialog.getByRole('textbox', { name: '候補地一覧を貼り付け' }).fill([
    '候補地名\t所在地\t地番\t回答容量\t最短受電時期\t回答日\t回線数\t電柱番号（1回線目）\t電柱番号（2回線目）',
    `架空X\t${address}\t84-1\t20 MW\t2028-04\t2026-03-01\t2\tX-101\tX-202`,
    `架空Y\t${address}\t85-1\t6 MW\t2027-09\t2026-11-20\t1\tY-1`,
  ].join('\n'))
  await expect(dialog.getByRole('table', { name: '取込プレビュー' }).locator('tbody tr')).toHaveCount(2)
  await dialog.getByRole('button', { name: '一括評価して保存' }).click()
  await expect(dialog.getByRole('status')).toContainText('保存済み 2', { timeout: 30000 })
  await dialog.getByRole('button', { name: '架空X' }).click()
  await expect(page.getByTestId('imported-power-answer')).toContainText('古い回答・再確認')
  await page.getByTestId('open-sites').click()
  await page.getByRole('button', { name: '候補地を比較 (2)', exact: true }).click()
  const table = page.locator('.comparison-dialog .comparison-table')
  await expect(table).toContainText('四国 · 徳島県')
  await expect(table).toContainText('20,000 kW / 2028-04 / 2回線')
  await expect(table).toContainText('6,000 kW / 2027-09 / 1回線')
  await expect(table.locator('.stale-answer')).toHaveCount(1)
  await page.locator('.comparison-dialog').getByRole('combobox').selectOption('energization')
  await expect(table.locator('thead th').nth(1)).toContainText('架空Y')
  if (process.env.BULK_REPORT_DIR && info.project.name === '1440x900') await page.screenshot({ path: join(process.env.BULK_REPORT_DIR, 'A-compare.png') })
})
