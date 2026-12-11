import { expect, test } from '@playwright/test'
import { signIn } from './account'

// Needs a build made with VITE_REQUIRE_LOGIN=1 and a backend address. Run with PIKA_E2E_REQUIRE_LOGIN=1 against such a build.
test.skip(!process.env.PIKA_E2E_REQUIRE_LOGIN, 'needs a build with login required')

test.beforeEach(async ({ page }) => {
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
})

test('signed out, every address shows only the login screen', async ({ page }) => {
  for (const path of ['/', '/?workspace=map']) {
    await page.goto(path)
    const card = page.locator('.login-card')
    await expect(card).toContainText('Send login link')
    await expect(card).toContainText('the login link also registers you')
    await expect(card.getByRole('button', { name: 'Return to demo' })).toHaveCount(0)
    await expect(page.getByTestId('open-sites')).toHaveCount(0)
  }
})

test('someone who signed up on their own gets in without an invitation', async ({ page }) => {
  await signIn(page, { plan: null })
  await page.goto('/?workspace=map')
  await expect(page.getByTestId('open-progress-nav')).toBeVisible()
  await expect(page.locator('.login-card')).toHaveCount(0)
  await page.locator('.account-header summary').first().click()
  await expect(page.locator('.account-header section').first()).toContainText('tester@example.invalid')
  await expect(page.locator('.account-header section').first()).not.toContainText('No plan assigned')
  // Progress opens straight away: there is no login notice once signed in.
  await page.getByTestId('open-progress-nav').click()
  await expect(page.getByTestId('office-progress')).toBeVisible()
})
