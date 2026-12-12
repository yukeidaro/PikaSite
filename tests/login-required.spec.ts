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

// The login email points at this site, with a one-time code in the address.
const codesPresented = (page: import('@playwright/test').Page) => {
  const seen: unknown[] = []
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/auth/v1/verify')) seen.push(request.postDataJSON()) })
  return seen
}

test('a login link opened where nobody asked for it waits for a click, then signs in', async ({ page }) => {
  await signIn(page, { plan: null, stored: false })
  const seen = codesPresented(page)
  await page.goto('/?workspace=map&login=one-time-code')
  const button = page.getByTestId('open-login-link')
  await expect(button).toBeVisible()
  // The code is gone from the address bar and has not been used up by merely opening the page.
  expect(new URL(page.url()).search).toBe('?workspace=map')
  expect(seen).toEqual([])
  await button.click()
  await expect(page.getByTestId('open-progress-nav')).toBeVisible()
  expect(seen).toEqual([expect.objectContaining({ token_hash: 'one-time-code', type: 'email' })])
})

test('a login link opened in the browser that asked for it signs in without another click', async ({ page }) => {
  await signIn(page, { plan: null, stored: false })
  await page.addInitScript(() => localStorage.setItem('pikasite:login-requested:v1', String(Date.now())))
  const seen = codesPresented(page)
  await page.goto('/?login=one-time-code')
  await expect(page.locator('.account-header summary').first()).toBeVisible()
  await expect(page.locator('.login-card')).toHaveCount(0)
  expect(seen).toEqual([expect.objectContaining({ token_hash: 'one-time-code', type: 'email' })])
  expect(await page.evaluate(() => localStorage.getItem('pikasite:login-requested:v1'))).toBeNull()
})

test('a login link that was already used says so and offers a new one', async ({ page }) => {
  await signIn(page, { plan: null, stored: false, link: 'used' })
  await page.goto('/?login=one-time-code')
  await page.getByTestId('open-login-link').click()
  await expect(page.getByTestId('login-link-failed')).toContainText('expired or was already used')
  await expect(page.locator('.login-card')).toContainText('Send login link')
  await expect(page.getByTestId('open-progress-nav')).toHaveCount(0)
})

test('asking for a login email is remembered in this browser', async ({ page }) => {
  await signIn(page, { plan: null, stored: false })
  await page.goto('/')
  await page.locator('.login-card input[type=email]').fill('tester@example.invalid')
  await page.getByRole('button', { name: 'Send login link' }).click()
  await expect(page.locator('.login-card')).toContainText('Check your email.')
  expect(Number(await page.evaluate(() => localStorage.getItem('pikasite:login-requested:v1')))).toBeGreaterThan(Date.now() - 60_000)
})
