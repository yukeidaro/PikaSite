import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { sites } from './drawer'

async function openMatching(page: Page, lang: 'ja' | 'en' = 'ja') {
  await (await sites(page)).getByRole('button', { name: lang === 'ja' ? '候補地を比較 (2)' : 'Compare sites (2)', exact: true }).click()
  await page.getByRole('button', { name: lang === 'ja' ? '要件マッチング' : 'Requirement matching', exact: true }).click()
}

test('matches two saved samples with a persisted profile, evidence, and CSV export', async ({ page, baseURL }, testInfo) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  await page.route(url => url.protocol.startsWith('http') && url.origin !== baseURL, route => route.abort())
  await page.goto('/?workspace=map&lang=ja')
  for (const id of ['inzai-upland', 'inzai-river']) {
    await (await sites(page)).getByTestId(`sample-${id}`).click()
    await expect(page.getByTestId('evaluation-result')).toBeVisible()
    await page.getByRole('button', { name: '候補地を保存', exact: true }).click()
    await expect(page.getByText('比較リストに保存しました', { exact: true })).toBeVisible()
  }
  await openMatching(page)
  await page.getByRole('button', { name: '要件プロファイルを追加', exact: true }).click()
  const editor = page.getByRole('dialog', { name: '要件プロファイルを追加' })
  await editor.getByLabel('プロファイル名').fill('一次選定')
  await editor.getByLabel('受電期限（今日からの月数）').fill('12')
  await editor.getByLabel('光回線の帯域 (Gbps)').fill('100')
  await editor.getByLabel('希望エリア').selectOption('kanto')
  await editor.getByLabel('許容する洪水浸水深の区分').selectOption('0')
  await editor.getByRole('button', { name: '保存', exact: true }).click()

  const matrix = page.getByRole('table', { name: '要件マトリクス' })
  const upland = matrix.getByRole('row').filter({ hasText: '高台' })
  const river = matrix.getByRole('row').filter({ hasText: '利根' })
  await expect(matrix.getByRole('row')).toHaveCount(3)
  await expect(upland).toContainText('不適合 0・要確認 2')
  await expect(river).toContainText('不適合 1・要確認 2')
  const top = page.getByRole('list', { name: '不適合が少ない順、同数なら要確認が少ない順' })
  await expect(top.getByRole('listitem').first()).toContainText('高台')
  await expect(top.getByRole('listitem')).toHaveCount(2)

  await upland.getByRole('button', { name: '候補地の確認値' }).click()
  const evidence = page.getByRole('dialog', { name: /^候補地の確認値/ })
  await evidence.getByLabel('光回線の帯域 (Gbps)').fill('100')
  await evidence.getByRole('button', { name: '保存', exact: true }).click()
  await expect(upland).toContainText('不適合 0・要確認 1')
  const screenshot = testInfo.project.name === '1440x900' ? process.env.PIKA_MATCH_SCREENSHOTS : undefined
  if (screenshot) await page.screenshot({ path: `${screenshot}-matrix.png` })

  await upland.getByRole('button', { name: /一次選定/ }).click()
  const details = page.getByRole('dialog', { name: /高台.*一次選定/ })
  await expect(details.getByRole('row').filter({ hasText: '光回線の帯域' })).toContainText('100 Gbps（候補地の入力値）')
  await expect(details.getByRole('row').filter({ hasText: '受電期限' })).toContainText('要確認')
  if (screenshot) await page.screenshot({ path: `${screenshot}-reasons.png` })
  await details.getByRole('button', { name: '閉じる', exact: true }).click()
  await upland.getByRole('button', { name: '近くの既存DC' }).click()
  const dc = page.getByRole('dialog', { name: '既存DCまでの直線距離（参考）' })
  for (const label of ['東京圏', '名古屋圏', '大阪圏']) {
    await expect(dc.locator('dl > div').filter({ hasText: label })).toContainText('km')
  }
  await expect(dc.getByText('実際の接続先・回線経路は要確認。', { exact: false })).toBeVisible()
  if (screenshot) await page.screenshot({ path: `${screenshot}-dc.png` })
  await dc.getByRole('button', { name: '閉じる', exact: true }).click()

  const downloadEvent = page.waitForEvent('download')
  await page.getByRole('button', { name: 'CSVで書き出す', exact: true }).click()
  const download = await downloadEvent
  const csv = await readFile(await download.path(), 'utf8')
  expect(csv).toContain('"候補地","一次選定"')
  expect(csv).toContain('不適合 1・要確認 2')

  await page.goto('/?workspace=map&lang=en')
  await openMatching(page, 'en')
  const english = page.getByRole('table', { name: 'Requirement matrix' })
  await expect(english.getByRole('row').filter({ hasText: 'upland' })).toContainText('0 fail · 1 confirm')
  await expect(page.getByRole('heading', { name: 'Top pairs' })).toBeVisible()
  await english.getByRole('button', { name: /Edit profile.*一次選定/ }).click()
  const edit = page.getByRole('dialog', { name: 'Edit requirement profile' })
  await edit.getByLabel('Profile name').fill('Shortlist')
  await edit.getByRole('button', { name: 'Save', exact: true }).click()
  await english.getByRole('button', { name: /Edit profile.*Shortlist/ }).click()
  await edit.getByRole('button', { name: 'Remove', exact: true }).click()
  await edit.getByRole('button', { name: 'Confirm deletion', exact: true }).click()
  await expect(english.getByRole('button', { name: /Edit profile.*Shortlist/ })).toHaveCount(0)
  expect(errors).toEqual([])
})
