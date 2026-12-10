import { expect, test, type Page, type Route } from '@playwright/test'

const baseBrief = { country: 'Japan', location: null, budget: null, power: null, timeline: null }
const focus = { label: 'Inzai, Chiba', longitude: 140.133, latitude: 35.811, zoom: 10, layer: 'base', move: true }
// Transport fixtures exercise the actual UI. They are not live AI / web-search evidence.
async function start(page: Page, connected = true) {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'en'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.route('**/api/status', route => route.fulfill({ json: { connected } }))
  await page.goto('/?workspace=research')
}
async function send(page: Page, message: string) {
  await page.locator('.pika-composer textarea').fill(message)
  await page.getByRole('button', { name: 'Send message', exact: true }).click()
}
test('entry is composer-first, stable in both languages at desktop and panel widths', async ({ page }, info) => {
  await start(page)
  for (const width of [page.viewportSize()!.width, 1000]) {
    await page.setViewportSize({ width, height: 844 })
    const first = await page.locator('.pika-composer').boundingBox()
    await expect(page.getByTestId('research-map')).toHaveCount(0)
    await expect(page.locator('.composer-suggestions, .welcome-footnote, .welcome-intro p, .explore-map')).toHaveCount(0)
    await expect(page.locator('.pika-brand img')).toHaveAttribute('src', '/pika.svg')
    await page.getByRole('button', { name: 'Switch to Japanese' }).click()
    const second = await page.locator('.pika-composer').boundingBox()
    expect(second!.height).toBe(first!.height)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.getByRole('button', { name: '英語に切り替え' }).click()
    await page.screenshot({ path: `test-results/conversation-entry-${width}-${info.project.name}.png` })
  }
})
test('missing connection keeps the draft and never fabricates a reply', async ({ page }) => {
  await start(page, false)
  let sent = 0
  await page.route('**/api/chat', route => { sent++; return route.abort() })
  await send(page, 'Japan')
  await expect(page.getByRole('dialog', { name: 'AI connection' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('.pika-composer textarea')).toHaveValue('Japan')
  await expect(page.locator('.chat-message')).toHaveCount(0)
  expect(sent).toBe(0)
})
test('country then location reveals the real map; a failed request preserves draft and history', async ({ page }, info) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await start(page)
  let round = 0
  await page.route('**/api/chat', route => {
    round++
    if (round === 3) return route.fulfill({ status: 429, json: { error: 'API quota fixture. Retry later.' } })
    return route.fulfill({ json: { message: round === 1 ? 'Which city in Japan?' : 'What is your total budget?', brief: { ...baseBrief, location: round === 2 ? 'Inzai' : null }, map: { ...focus, label: round === 1 ? 'Japan' : focus.label, zoom: round === 1 ? 4 : 10 }, ready: false, gaps: [] } })
  })
  await send(page, 'Japan'); await expect(page.getByRole('log')).toContainText('Which city in Japan?')
  await expect(page.getByTestId('research-map')).toHaveCount(0)
  await send(page, 'Inzai'); await expect(page.getByTestId('research-map')).toHaveAttribute('data-map-ready', 'true')
  await expect(page.getByRole('link', { name: 'Open parcel workspace' })).toHaveAttribute('href', '/?workspace=map&focus=140.133,35.811')
  await page.screenshot({ path: `test-results/conversation-map-fixture-${info.project.name}.png` })
  await send(page, 'USD 50 million'); await expect(page.getByRole('alert')).toContainText('API quota fixture')
  await expect(page.locator('.pika-composer textarea')).toHaveValue('USD 50 million')
  await expect(page.locator('.chat-message')).toHaveCount(4)
  await page.reload(); await expect(page.getByRole('log')).toContainText('What is your total budget?')
  await page.setViewportSize({ width: 1000, height: 844 })
  await expect(page.locator('.conversation-pane')).toBeVisible()
  await expect(page.getByTestId('research-map')).toBeVisible()
  await page.screenshot({ path: `test-results/conversation-map-panel-fixture-${info.project.name}.png` })
  await expect(page.locator('.pika-composer')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(1000)
  expect(errors).toEqual([])
})
test('research shows cited evidence, failures stay unknown, retry excludes completed topics', async ({ page }, info) => {
  await start(page)
  const brief = { ...baseBrief, location: 'Inzai', budget: 'USD 50m', power: '10MW', timeline: '2029' }
  await page.route('**/api/chat', route => route.fulfill({ json: { message: 'The brief is ready. Shall I research?', brief, map: focus, ready: true, gaps: ['Available capacity?', 'Planning permission?'] } }))
  let requests = 0
  await page.route('**/api/research', route => {
    requests++
    const topics = requests === 1 ? ['power', 'planning', 'risk'] : route.request().postDataJSON().topics
    if (requests > 1) expect(topics).toEqual(['risk'])
    const events = topics.map((id: string) => ({ type: 'task', id, name: id, question: `Check ${id}`, layer: 'base', status: id === 'risk' && requests === 1 ? 'failed' : 'researched', answer: id === 'risk' && requests === 1 ? undefined : 'Test fixture: **capacity unknown**. See [GSI](https://www.gsi.go.jp/).', error: 'Test fixture: source unavailable.', sources: [{ title: 'GSI fixture source', url: 'https://www.gsi.go.jp/' }] }))
    return route.fulfill({ contentType: 'text/event-stream', body: [...events, { type: 'done' }].map(e => `data: ${JSON.stringify(e)}\n\n`).join('') })
  })
  await send(page, 'Japan, Inzai, USD 50m, 10MW, 2029')
  await page.getByRole('button', { name: 'Research missing information' }).click()
  await expect(page.locator('.research-title')).toContainText('2 / 3')
  await page.locator('.task-failed summary').click()
  await expect(page.locator('.task-failed')).toContainText('Still to confirm')
  await page.getByRole('button', { name: 'Retry unfinished research' }).click()
  await expect(page.locator('.task-researched')).toHaveCount(3)
  await page.locator('.research-task').first().locator('summary').click()
  await expect(page.getByRole('link', { name: 'GSI fixture source' }).first()).toHaveAttribute('href', 'https://www.gsi.go.jp/')
  await expect(page.locator('.research-task-body p').getByRole('link', { name: 'GSI', exact: true }).first()).toBeVisible()
  await page.screenshot({ path: `test-results/conversation-research-fixture-${info.project.name}.png` })
  expect(requests).toBe(2)
  await page.getByRole('button', { name: 'New conversation' }).click()
  await page.getByRole('button', { name: 'Cancel', exact: true }).click()
  await expect(page.locator('.research-task')).toHaveCount(3)
  await page.getByRole('button', { name: 'New conversation' }).click()
  await page.getByRole('button', { name: 'Start new', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Where will you build your next data center?' })).toBeVisible()
})
test('search form and button never grow on Japanese language switch', async ({ page }) => {
  await start(page, false)
  await page.goto('/?workspace=map')
  for (const width of [page.viewportSize()!.width, 1000]) {
    await page.setViewportSize({ width, height: 844 })
    const before = await page.locator('.address-search').boundingBox()
    const buttonBefore = await page.locator('.search-submit').boundingBox()
    await page.getByRole('button', { name: 'Switch to Japanese' }).click()
    expect((await page.locator('.address-search').boundingBox())!.height).toBe(before!.height)
    // The compact toolbar replaced the 44px button; switching language must not resize it.
    expect((await page.locator('.search-submit').boundingBox())!.height).toBe(buttonBefore!.height)
    await expect(page.locator('.search-submit')).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.getByRole('button', { name: '英語に切り替え' }).click()
  }
})

test('first pending message announces progress and can be stopped without adding a fake reply', async ({ page }) => {
  await start(page)
  let pending: Route | undefined
  await page.route('**/api/chat', route => { pending = route })
  await send(page, 'Japan')
  await expect(page.getByRole('status')).toHaveText('Pika is thinking…')
  await expect(page.getByRole('button', { name: 'Stop', exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Stop', exact: true }).click()
  await pending?.abort().catch(() => {})
  await expect(page.locator('.pika-composer textarea')).toBeEnabled()
  await expect(page.locator('.pika-composer textarea')).toHaveValue('Japan')
  await expect(page.locator('.chat-message')).toHaveCount(0)
})
