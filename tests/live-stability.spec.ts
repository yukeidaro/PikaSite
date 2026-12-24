import { expect, test } from '@playwright/test'
import { builtFile } from './builtFiles'

// Live 2026-12-11/12: opening 調査成果表 sometimes replaced the whole workspace with
// 「画面を復旧できませんでした」. Its code is a separate chunk downloaded on first open; one failed
// download (busy network, or GitHub Pages swapping files during a deploy) reached the workspace boundary.
test.beforeEach(async ({ page }) => {
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
  })
})

// The file that holds 調査成果表, 検討書 and 窓口への確認.
const reports = async (page: import('@playwright/test').Page) => `**/assets/${await builtFile(page, 'inquiries-tab', 'report-document')}`

async function openSheet(page: import('@playwright/test').Page, failures: number) {
  let failed = 0
  await page.route(await reports(page), route => failed++ < failures ? route.abort('connectionreset') : route.continue())
  await page.goto('/?workspace=map&site=osaka')
  const open = page.locator('.panel-actions').getByRole('button', { name: /調査成果表/ })
  await expect(open).toBeEnabled({ timeout: 30_000 })
  await open.click()
  return () => failed
}

test('a dropped download of the survey sheet is retried and the sheet opens', async ({ page }) => {
  const failed = await openSheet(page, 2)
  await expect(page.locator('.survey-sheet')).toBeVisible()
  expect(failed()).toBeGreaterThanOrEqual(2)
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
})

test('a lasting download failure stays inside the sheet, and Retry recovers', async ({ page }) => {
  const failed = await openSheet(page, 4)
  const error = page.getByTestId('sheet-error')
  await expect(error).toContainText('地図と保存データはそのままです')
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  await expect(page.getByTestId('map')).toBeVisible()
  expect(failed()).toBeGreaterThanOrEqual(3)
  await error.getByRole('button', { name: '再試行' }).click()
  await expect(page.locator('.survey-sheet')).toBeVisible()
})

// The two crashes kept from 2026-12-11 (23:15 and 23:22 JST) each came seconds after a GitHub Pages deploy
// finished: the open page asked for the old chunk name of 窓口への確認 / the sheet's report tabs and got a 404.
test('a deploy during a session (old chunk now 404) stays inside 窓口への確認, and Retry recovers once the chunk is back', async ({ page }) => {
  let gone = true, asked = 0
  await page.route(await reports(page), route => { asked++; return gone ? route.fulfill({ status: 404, contentType: 'text/html', body: 'Not Found' }) : route.continue() })
  await page.goto('/?workspace=map&site=osaka')
  const tab = page.getByTestId('open-inquiries')
  await expect(tab).toBeVisible({ timeout: 30_000 })
  await tab.click()
  const error = page.getByTestId('sheet-error')
  await expect(error).toContainText('地図と保存データはそのままです', { timeout: 15_000 })
  await expect(error).toContainText('ページを再読み込みしてください')
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  await expect(page.getByTestId('map')).toBeVisible()
  await expect(page.locator('.app-header')).toBeVisible()
  expect(asked).toBeGreaterThanOrEqual(3)
  gone = false
  await error.getByRole('button', { name: '再試行' }).click()
  await expect(page.getByTestId('inquiries-tab')).toBeVisible()
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
})
