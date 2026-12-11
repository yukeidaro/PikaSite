import { expect, test } from '@playwright/test'
import { backendUrl } from './account'
import { sites } from './drawer'

test.beforeEach(async ({ page }) => {
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
})

test('without an account, Progress asks to sign in instead of opening', async ({ page }) => {
  test.skip(!backendUrl(), 'this build has no login')
  await page.goto('/?workspace=map')
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  // Progress sits in the header next to Map layers, and the side panel has no Progress tab.
  await expect(page.locator('.workspace-nav button')).toHaveText(['Sites', 'Map layers', 'Progress'])
  await expect(page.locator('.panel-tabs')).not.toContainText('Progress')

  await page.getByTestId('open-progress-nav').click()
  const notice = page.getByTestId('progress-login-required')
  await expect(notice).toContainText('kept in your account')
  await expect(notice).toContainText('saved on this device only')
  await expect(page.getByTestId('office-progress')).toHaveCount(0)
  await notice.getByRole('button', { name: 'Close' }).click()
  await expect(notice).toBeHidden()

  // The other entries lead to the same notice.
  await (await sites(page)).getByTestId('open-office-progress').click()
  await expect(notice).toBeVisible()
  await notice.getByRole('button', { name: 'Close' }).click()
  await page.getByTestId('open-inquiries').click()
  await page.getByTestId('open-progress').click()
  await expect(notice).toBeVisible()

  // Its button goes to the login screen; the office record stays usable without an account.
  await notice.getByTestId('progress-login').click()
  await expect(page.locator('.login-card')).toContainText('Send login link')
  await page.getByRole('button', { name: 'Return to demo' }).click()
  await expect(page.getByTestId('open-progress-nav')).toBeVisible()
})
