import { expect, test, type Page } from '@playwright/test'
import { signIn } from './account'
import { sites } from './drawer'

// Needs a build made with VITE_GOOGLE_CLIENT_ID set (any value): Google and Gmail are replaced by local stand-ins here,
// so nothing is sent and no real account is used. Run with PIKA_E2E_GOOGLE=1 against such a build.
test.skip(!process.env.PIKA_E2E_GOOGLE, 'needs a build with a Google client ID')

const SENDER = 'sender@example.invalid'
const OFFICE = 'office@example.invalid'

async function mockGmail(page: Page) {
  const drafts: {raw:string; threadId?:string}[] = []
  let sent = 0
  const calls: string[] = []
  let replied = false
  // Progress belongs to an account.
  await signIn(page)
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('https://gmail.googleapis.com/**', async route => {
    const request = route.request(), path = new URL(request.url()).pathname.replace('/gmail/v1/users/me', '')
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    calls.push(`${request.method()} ${path}`)
    expect(request.headers().authorization).toBe('Bearer test-token')
    if (path === '/profile') return route.fulfill({ json: { emailAddress: SENDER }, headers })
    if (path === '/drafts') drafts.push(request.postDataJSON().message)
    if (path === '/drafts') return route.fulfill({ json: { id: 'draft-1', message: { id: 'message-0' } }, headers })
    if (path === '/drafts/send') return route.fulfill({ json: { id: ++sent === 1 ? 'message-1' : 'message-3', threadId: 'thread-1', labelIds: ['SENT'] }, headers })
    if (path === '/threads/thread-1') return route.fulfill({ headers, json: { id: 'thread-1', messages: [
      { id: 'message-1', internalDate: '1797000000000', snippet: 'Preliminary inquiry', payload: { headers: [{ name: 'From', value: SENDER }] } },
      ...(replied ? [{ id: 'message-2', internalDate: '1797003600000', snippet: 'Thank you for your inquiry. Please bring a site plan.', payload: { headers: [{ name: 'From', value: `City planning <${OFFICE}>` }, { name:'Message-ID', value:'<office-message@example.invalid>' }] } }] : []),
      ...(sent > 1 ? [{ id: 'message-3', internalDate: '1797003700000', payload: { headers: [{ name: 'From', value: SENDER }] } }] : []),
    ] } })
    return route.fulfill({ status: 404, json: {}, headers })
  })
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
    // Stand-in for Google's sign-in window: hand back a token for exactly the scopes that were asked for.
    const open = window.open.bind(window)
    window.open = (url, ...rest) => {
      const target = new URL(String(url), location.href)
      if (target.hostname !== 'accounts.google.com') return open(url, ...rest)
      ;(window as unknown as { asked: string[] }).asked = [...((window as unknown as { asked?: string[] }).asked ?? []), target.searchParams.get('scope') ?? '']
      setTimeout(() => {
        const channel = new BroadcastChannel('pika-google-oauth')
        channel.postMessage({ state: target.searchParams.get('state'), token: 'test-token', expiresIn: '3600', scope: target.searchParams.get('scope'), error: null })
        channel.close()
      }, 30)
      return {} as Window
    }
  })
  return { calls, drafts, receive: () => { replied = true } }
}

test('an office email is sent from the card after a confirm step, and a reply found later becomes a next action', async ({ page }) => {
  const { calls, receive } = await mockGmail(page)
  await page.goto('/?workspace=map')
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await page.getByTestId('open-inquiries').click()
  const planning = page.getByTestId('inquiry-planning')
  await planning.locator('> summary').click()
  await planning.getByRole('button', { name: 'Email', exact: true }).click()
  const dialog = planning.getByRole('dialog')

  // Nothing can be sent before signing in; the mail app stays available.
  await expect(dialog.getByRole('button', { name: 'Send this email' })).toHaveCount(0)
  await expect(dialog.getByRole('link', { name: 'Open mail app' })).toBeVisible()
  await dialog.getByRole('textbox', { name: 'To', exact: true }).fill(OFFICE)
  await dialog.getByRole('button', { name: 'Sign in with Google' }).click()
  await expect(dialog).toContainText(`Sending from ${SENDER}`)
  expect(await page.evaluate(() => (window as unknown as { asked: string[] }).asked)).toEqual(['https://www.googleapis.com/auth/gmail.compose'])

  await dialog.getByRole('textbox', { name: 'Subject', exact: true }).fill('Test subject for the planning desk')
  await dialog.getByRole('button', { name: 'Save draft to site' }).click()
  await expect(planning.locator('> summary .reply-status')).toHaveText('Not asked')
  await page.locator('.lens-tools button').last().click()
  await page.getByTestId('contact-planning').click()
  await expect(page.getByTestId('inbox-message').locator('.inquiry-track')).toHaveAttribute('data-stage','0')
  await page.getByRole('button', {name:'View saved draft'}).click()
  await expect(page.getByTestId('mail-preview')).toContainText('Test subject for the planning desk')
  await expect(page.getByTestId('mail-preview')).toContainText(OFFICE)
  await page.keyboard.press('Escape')
  await planning.getByRole('button', { name: 'Email', exact: true }).click()
  await dialog.getByRole('button', { name: 'Send this email' }).click()
  // The confirm step repeats who gets it; only its Send button sends.
  expect(calls.filter(call => call.startsWith('POST'))).toEqual([])
  await expect(dialog.getByTestId('mail-confirm')).toContainText(OFFICE)
  await expect(dialog.getByTestId('mail-confirm')).toContainText('Test subject for the planning desk')
  await dialog.getByRole('button', { name: 'Send', exact: true }).click()
  await expect(dialog.getByRole('status')).toContainText('Sent')
  expect(calls.filter(call => call.startsWith('POST'))).toEqual(['POST /drafts', 'POST /drafts/send'])
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
  await expect(planning.locator('> summary .reply-status')).toHaveText('In progress')
  await planning.getByTestId('history-planning').locator('summary').click()
  await expect(planning.getByTestId('history-planning')).toContainText(`Email sent · ${OFFICE}`)

  await page.locator('.lens-tools button').last().click()
  await page.getByTestId('contact-planning').click()
  const lens = page.getByTestId('inbox-message')
  await expect(lens.locator('.inquiry-track')).toHaveAttribute('data-stage','1')
  await expect(lens).toContainText('Awaiting email')
  await expect(lens).toContainText(OFFICE)
  await lens.getByRole('button',{name:'View sent email'}).click()
  await expect(lens.getByTestId('mail-preview')).toContainText('Test subject for the planning desk')
  await page.getByTestId('back-to-board').click()
  await page.getByTestId('show-site-status').click()
  // Progress: the email is tracked; checking asks for the read permission only now.
  const status = page.getByTestId('site-status')
  await expect(status.getByTestId('status-waiting').getByTestId('status-row-planning')).toBeVisible()
  const ai = status.getByTestId('status-ai')
  await expect(ai).toContainText('1 sent emails tracked')
  await ai.getByRole('button', { name: 'Check for replies' }).click()
  await expect(ai).toContainText('Checked 1, 0 replies')
  expect(await page.evaluate(() => (window as unknown as { asked: string[] }).asked[1])).toBe('https://www.googleapis.com/auth/gmail.compose https://www.googleapis.com/auth/gmail.readonly')
  await expect(status.getByTestId('status-todo').getByTestId('status-row-planning')).toHaveCount(0)

  receive()
  await page.getByTestId('contact-planning').click()
  await page.getByTestId('inbox-sync').getByRole('button', { name: 'Check for replies' }).click()
  await expect(lens).toContainText('Please bring a site plan.')
  await expect(lens).toContainText('awaiting review')
  await expect(lens.locator('.inquiry-track')).toHaveAttribute('data-stage','2')
  await page.getByTestId('back-to-board').click()
  await page.getByTestId('show-site-status').click()
  await expect(ai).toContainText('Checked 1, 1 replies')
  const todo = status.getByTestId('status-todo').getByTestId('status-row-planning')
  await expect(todo.locator('summary')).toContainText('A reply email has arrived. Read it and record the reply')
  await todo.locator('summary').click()
  await expect(todo).toContainText('Please bring a site plan.')
  await expect(todo).toContainText('has not been recorded as the office’s answer')
  await expect(todo.getByRole('link', { name: /Open in Gmail/ })).toHaveAttribute('href', /authuser=sender%40example\.invalid#all\/thread-1$/)
  // The app did not decide anything by itself.
  await expect(todo.locator('summary .reply-status')).toHaveText('In progress')
  await expect(status.getByTestId('status-tiles')).toContainText('Answered0/')
  expect(calls.filter(call => call.includes('/threads/'))).toEqual(['GET /threads/thread-1', 'GET /threads/thread-1'])
  await expect(status.getByTestId('status-tiles')).toContainText('Waiting0')
  await page.getByTestId('contact-planning').click()
  await expect(lens).toContainText('Reply received')
  await lens.getByRole('button',{name:'Review and record reply'}).click()
  await expect(planning).toContainText('Please bring a site plan.')
  expect(calls.filter(call => call.startsWith('POST'))).toEqual(['POST /drafts', 'POST /drafts/send'])
  await page.screenshot({ path: `test-results/gmail-direct-${test.info().project.name}.png` })
})

test('delegation prepares a draft, requires approval for each round, and replies in the original thread', async ({page}) => {
  const { calls, drafts, receive } = await mockGmail(page)
  await page.clock.install()
  await page.goto('/?workspace=map&targetMw=30&targetStated=0&site=ishikari')
  await page.getByTestId('evaluation-result').waitFor()
  await page.getByTestId('open-progress-nav').click()
  await page.getByTestId('track-planning').click()
  const panel = page.getByTestId('agent-panel')
  const review = page.getByTestId('agent-review')
  const buttons = (name:string) => panel.getByRole('button',{name,exact:true})
  const posts = () => calls.filter(c => c.startsWith('POST'))
  await page.getByTestId('delegate-mail').click()
  await expect(panel.locator('[data-spinning=true]')).toBeVisible()
  await buttons('Stop').click()
  await expect(panel).toHaveCount(0)
  await page.getByTestId('delegate-mail').click()
  await buttons('Review and edit draft').click()
  await expect(review.getByLabel('Message')).toHaveValue(/Ishikari/)
  await review.getByLabel('To',{exact:true}).fill(OFFICE)
  await buttons('Connect Gmail').click()
  await buttons('Review before sending').click()
  expect(posts()).toEqual([])
  await buttons('Approve and send').click()
  await expect(panel).toContainText('Waiting for the office')
  expect(posts()).toHaveLength(2)
  receive()
  const sync = page.getByTestId('inbox-sync').getByRole('button',{name:'Check for replies'})
  // No click to fetch this reply. The foreground agent polls delegated threads.
  await page.clock.fastForward(61_000)
  await expect(panel).toContainText('Draft ready for approval')
  await buttons('Review and edit draft').click()
  await expect(review.getByLabel('Message')).toHaveValue(/preliminary plan/)
  await expect(review.getByLabel('To',{exact:true})).toHaveValue(OFFICE)
  await buttons('Review before sending').click()
  expect(posts()).toHaveLength(2)
  await buttons('Approve and send').click()
  await expect(panel).toContainText('Waiting for the office')
  expect(drafts[1].threadId).toBe('thread-1')
  expect(Buffer.from(drafts[1].raw,'base64url').toString()).toContain('In-Reply-To: <office-message@example.invalid>')
  await sync.click()
  await expect(page.getByTestId('inbox-sync')).toContainText('Checked 1, 0 replies')
  await buttons('Stop').click()
  await expect(panel).toHaveCount(0)
  expect(posts()).toHaveLength(4)
})
