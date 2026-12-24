import { expect, test, type Page } from '@playwright/test'
import { sites } from './drawer'

/**
 * A tab left open while a new version is published: code the tab has not downloaded yet is gone from the
 * server. On 2026-12-13 this showed 「画面を復旧できませんでした」 when a new parcel was added in such a tab.
 * Every asset not loaded before `stale()` answers 404; `published` says whether the server now has a newer version.
 */
async function open(page: Page) {
  const loaded = new Set<string>()
  page.on('response', response => { if (response.url().includes('/assets/')) loaded.add(response.url()) })
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
  await page.goto('/?workspace=map')
  await expect(page.getByTestId('map')).toBeVisible()
  await expect(page.getByTestId('open-sites')).toBeVisible()
  await page.waitForLoadState('networkidle')
  return async function stale(published: boolean) {
    const before = new Set(loaded)
    await page.route('**/assets/**', route => before.has(route.request().url()) ? route.continue()
      : route.fulfill({ status: 404, contentType: 'text/html', body: '<!doctype html><title>404</title>' }))
    if (published) await page.route(url => url.pathname === '/' && !url.search, route => route.request().resourceType() === 'fetch'
      ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><script type="module" src="/assets/index-NEWER.js"></script>' })
      : route.continue())
  }
}

const openReport = (page: Page) => page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()

test('a tab left open across a new version still evaluates a site and says to reload', async ({ page }) => {
  const stale = await open(page)
  await stale(true)
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.getByTestId('updated-notice')).toContainText('PikaSite has been updated. Reload the page')
  await expect(page.getByTestId('updated-notice').getByRole('button', { name: 'Reload' })).toBeVisible()
  // The feedback form is downloaded with the page, so it still opens.
  await page.locator('.feedback-launch').first().click()
  await expect(page.locator('.feedback-panel')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.feedback-panel')).toHaveCount(0)
  // The report is not: its failure stays in its own window and says to reload.
  await openReport(page)
  await expect(page.getByRole('dialog').getByTestId('sheet-error')).toContainText('The map and your saved data are unchanged')
  await expect(page.getByRole('dialog').getByTestId('sheet-error')).toContainText('reload the page')
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  await expect(page.getByTestId('map')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog').getByTestId('sheet-error')).toHaveCount(0)
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
})

test('a failed download on the current version does not claim an update', async ({ page }) => {
  const stale = await open(page)
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await stale(false)
  await openReport(page)
  await expect(page.getByRole('dialog').getByTestId('sheet-error')).toBeVisible()
  await expect(page.locator('.workspace-recovery')).toHaveCount(0)
  await expect(page.getByTestId('updated-notice')).toHaveCount(0)
})
