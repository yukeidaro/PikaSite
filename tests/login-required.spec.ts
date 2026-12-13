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

// What the app notes about a visit. A browser driven by automation notes nothing, so these tests present as an ordinary one.
const notedSteps = async (page: import('@playwright/test').Page) => {
  const seen: Record<string, unknown>[] = []
  page.on('request', request => { if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/pikasite_events')) seen.push(request.postDataJSON()) })
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false }))
  return seen
}
const steps = (seen: Record<string, unknown>[]) => seen.map(row => row.kind === 'screen' ? `screen ${row.screen}` : row.kind)

test('the login screen says what is recorded and that emails may follow', async ({ page }) => {
  await page.goto('/')
  const notice = page.getByTestId('login-notice')
  await expect(notice).toContainText('screens opened and actions taken')
  await expect(notice).toContainText('We may email you about PikaSite')
  await expect(notice).toContainText('hello@jinai.md')
})

test('seeing the login screen and asking for the email are noted, without the address', async ({ page }) => {
  await signIn(page, { plan: null, stored: false })
  const seen = await notedSteps(page)
  await page.goto('/?utm_source=deck')
  await expect.poll(() => steps(seen)).toEqual(['login_view'])
  await page.locator('.login-card input[type=email]').fill('tester@example.invalid')
  await page.getByRole('button', { name: 'Send login link' }).click()
  await expect.poll(() => steps(seen)).toEqual(['login_view', 'login_request'])
  expect(seen[0]).toEqual({ kind: 'login_view', screen: null, visitor: expect.stringMatching(/^[0-9a-f-]{36}$/), lang: 'en', app_version: expect.any(String), referrer: null, source: 'deck' })
  expect(seen[1].visitor).toBe(seen[0].visitor)
  expect(JSON.stringify(seen)).not.toContain('tester@')
})

test('finishing login and each screen opened afterwards are noted', async ({ page }) => {
  await signIn(page, { plan: null, stored: false })
  const seen = await notedSteps(page)
  await page.goto('/?workspace=map&login=one-time-code')
  await page.getByTestId('open-login-link').click()
  await page.getByTestId('open-progress-nav').click()
  await expect(page.getByTestId('office-progress')).toBeVisible()
  await expect.poll(() => steps(seen)).toEqual(['login_view', 'login_link', 'login_done', 'app_open', 'screen map', 'screen progress'])
  // The same browser keeps one visitor id from the login screen through to the workspace.
  expect(new Set(seen.map(row => row.visitor)).size).toBe(1)
})

test('a browser driven by automation notes nothing', async ({ page }) => {
  await signIn(page, { plan: null })
  const seen: unknown[] = []
  page.on('request', request => { if (new URL(request.url()).pathname.endsWith('/pikasite_events')) seen.push(request.url()) })
  await page.goto('/?workspace=map')
  await page.getByTestId('open-progress-nav').click()
  await expect(page.getByTestId('office-progress')).toBeVisible()
  expect(seen).toEqual([])
})

test('a request running in one tab is not stopped by another open tab of the same account', async ({ page, context }) => {
  // The conversation is saved per account, so a second tab sees every step the first one saves.
  const other = await context.newPage()
  await other.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await other.addInitScript(() => { localStorage.setItem('sitecheck:external-services:v1', 'false'); localStorage.setItem('sitecheck:language:v1', 'en') })
  await signIn(other)
  await signIn(page)
  await other.goto('/#agent')
  await expect(other.getByTestId('agent-home')).toBeVisible()
  await page.goto('/#agent')
  await page.getByTestId('agent-prompt').fill('A 2 MW data center in Inzai')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('agent-home').getByRole('alert')).toHaveCount(0)
  // The other tab never showed the unfinished run as failed, and shows the finished one.
  await expect(other.getByTestId('agent-open-site')).toBeVisible()
  await expect(other.getByTestId('agent-home').getByRole('alert')).toHaveCount(0)
})
