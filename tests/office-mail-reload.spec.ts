import { expect, test, type Page } from '@playwright/test'
import { signIn } from './account'
import { sites } from './drawer'

// Needs a build made with VITE_GOOGLE_CLIENT_ID set (any value): Google and Gmail are replaced by local stand-ins here,
// so nothing is sent and no real account is used. Run with PIKA_E2E_GOOGLE=1 against such a build.
test.skip(!process.env.PIKA_E2E_GOOGLE, 'needs a build with a Google client ID')

const SENDER = 'sender@example.invalid'
const OFFICE = 'office@example.invalid'

async function openMails(page: Page) {
  await page.getByRole('button', { name: '調査成果表・用地調査票' }).click()
  await page.getByRole('button', { name: '窓口への問い合わせメール', exact: true }).click()
  await expect(page.locator('.office-mail-item').first()).toBeVisible()
}

test('sent and saved office emails stay marked after a reload, and saving again reuses the same Gmail draft', async ({ page }) => {
  const calls: string[] = []
  let drafts = 0
  await signIn(page)
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('https://gmail.googleapis.com/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/gmail/v1/users/me', '')
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    calls.push(`${request.method()} ${path}`)
    if (path === '/profile') return route.fulfill({ json: { emailAddress: SENDER }, headers })
    if (path === '/drafts' && request.method() === 'POST') { drafts++; return route.fulfill({ json: { id: `draft-${drafts}`, message: { id: `message-${drafts}` } }, headers }) }
    // draft-2 was deleted in Gmail; the others still exist.
    const put = /^\/drafts\/(draft-\d+)$/.exec(path)
    if (put && request.method() === 'PUT') return put[1] === 'draft-2' ? route.fulfill({ status: 404, json: {}, headers }) : route.fulfill({ json: { id: put[1], message: { id: put[1] + '-v2' } }, headers })
    if (path === '/drafts/send') return route.fulfill({ json: { id: 'sent-1', threadId: 'thread-1', labelIds: ['SENT'] }, headers })
    return route.fulfill({ status: 404, json: {}, headers })
  })
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'ja')
    const open = window.open.bind(window)
    window.open = (url, ...rest) => {
      const target = new URL(String(url), location.href)
      if (target.hostname !== 'accounts.google.com') return open(url, ...rest)
      setTimeout(() => {
        const channel = new BroadcastChannel('pika-google-oauth')
        channel.postMessage({ state: target.searchParams.get('state'), token: 'test-token', expiresIn: '3600', scope: target.searchParams.get('scope'), error: null })
        channel.close()
      }, 30)
      return {} as Window
    }
  })
  await page.goto('/?workspace=map')
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await openMails(page)
  const items = page.locator('.office-mail-item')
  const count = await items.count()
  expect(count).toBeGreaterThan(3)
  await page.getByRole('button', { name: /Googleでサインイン/ }).click()
  await expect(page.locator('.office-mail-google')).toContainText(SENDER)

  // Every email becomes a draft; then only the first one is sent.
  for (let i = 0; i < count; i++) if (!await items.nth(i).locator('input[type=checkbox]').isChecked()) await items.nth(i).locator('input[type=checkbox]').check()
  await page.getByRole('button', { name: 'Gmailの下書きにする' }).click()
  await expect(page.locator('.office-mail-setup [role=status]')).toContainText(`下書きを${count}件`)
  for (let i = 1; i < count; i++) await items.nth(i).locator('input[type=checkbox]').uncheck()
  await items.first().getByRole('textbox', { name: '宛先' }).fill(OFFICE)
  await page.getByRole('button', { name: '送信する…' }).click()
  await page.getByRole('button', { name: '1件を送信する' }).click()
  await expect(page.locator('.office-mail-setup [role=status]')).toContainText('1件を送信しました')
  // The draft made earlier is the one sent: no second copy.
  expect(calls.filter(c => c !== 'GET /profile')).toEqual([...Array(count).fill('POST /drafts'), 'PUT /drafts/draft-1', 'POST /drafts/send'])

  // After a reload (the Google sign-in is gone), the marks are still there and the sent email cannot be chosen again.
  await page.reload()
  await openMails(page)
  await expect(items.first().locator('.office-mail-done')).toHaveText('送信済み')
  await expect(items.first().locator('input[type=checkbox]')).toBeDisabled()
  for (let i = 1; i < count; i++) await expect(items.nth(i).locator('.office-mail-done')).toHaveText('下書きあり')
  await expect(page.locator('.office-mail-setup .survey-actions span')).toHaveText('選んだメール 0件（宛先あり 0件）')

  // Saving again refreshes the existing drafts; a draft deleted in Gmail is made again.
  await page.getByRole('button', { name: /Googleでサインイン/ }).click()
  await expect(page.locator('.office-mail-google')).toContainText(SENDER)
  await items.nth(1).locator('input[type=checkbox]').check()
  await items.nth(2).locator('input[type=checkbox]').check()
  calls.length = 0
  await page.getByRole('button', { name: 'Gmailの下書きにする' }).click()
  await expect(page.locator('.office-mail-setup [role=status]')).toContainText('下書きを2件')
  expect(calls.filter(c => c !== 'GET /profile')).toEqual(['PUT /drafts/draft-2', 'POST /drafts', 'PUT /drafts/draft-3'])
  await expect(items.nth(1).locator('.office-mail-done')).toContainText('下書きあり')
})
