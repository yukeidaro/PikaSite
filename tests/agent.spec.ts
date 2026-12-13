import { expect, test } from '@playwright/test'

test('agent first screen runs a Hokkaido request and hands off to the map', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'en'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.goto('/#agent')
  await expect(page.getByTestId('agent-home')).toBeVisible()
  const english = page.getByRole('button', { name: 'English', exact: true })
  if (await english.count()) await english.click()
  await page.getByTestId('agent-prompt').fill('I would like to make a 5 million W data center in Hokkaido')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.locator('.agent-say')).toContainText('5 MW in Ishikari / Hokkaido')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30_000 })
  await expect(page.getByTestId('agent-ask-power')).toContainText('MVA')
  await expect(page.getByTestId('agent-ask-zoning')).toContainText('Who')
  await page.getByTestId('agent-open-site').click()
  await expect(page.getByTestId('agent-prompt')).toHaveCount(0)
  await expect(page.locator('.app-header')).not.toHaveAttribute('inert', '')
})

test('default entry shows Yu’s animated agents without an API key and keeps the composer stable', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'en'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.goto('/')
  await expect(page.locator('.site-atmosphere canvas')).toHaveAttribute('data-painted', 'true')
  await expect(page.getByTestId('agent-home')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where will you build your next data center?')
  // The entry header keeps only sign-in (when a backend is configured) and the map button:
  // language and light/dark follow the visitor's device, so there are no switches for them.
  await expect(page.getByTestId('agent-open-map')).toBeVisible()
  await expect(page.locator('.agent-top-actions').getByRole('button', { name: /^(English|日本語|Dark mode|Light|ダークモード|ライト)$/ })).toHaveCount(0)
  await expect(page.locator('.agent-top-actions').getByRole('link')).toHaveCount(0)
  const entryActions = await page.locator('.agent-top-actions').getByRole('button').allTextContents()
  const initial = await page.locator('.agent-composer').boundingBox()
  // A link can ask for a language; the composer keeps its size in Japanese.
  await page.goto('/?lang=ja')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('次のデータセンターを、どこに建てますか？')
  expect((await page.locator('.agent-composer').boundingBox())!.height).toBe(initial!.height)
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Where will you build your next data center?')
  await expect(page.locator('.agent-modes, .agent-reach, .agent-suggest')).toHaveCount(0)
  await page.getByTestId('agent-prompt').fill('5 MW in Hokkaido')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.locator('.agent-graph line.live')).toHaveCount(1)
  // A step can finish between resolving line.live and evaluating that element.
  // Observe selection, animation and same-line movement together in the page.
  const moved = await page.evaluate(() => new Promise<boolean>(resolve => {
    const seen = new WeakMap<Element, string>()
    const deadline = performance.now() + 12_000
    const sample = () => {
      for (const line of document.querySelectorAll('.agent-graph line.live')) {
        const style = getComputedStyle(line)
        if (style.animationName !== 'agent-flow') continue
        const offset = style.strokeDashoffset
        if (seen.has(line) && seen.get(line) !== offset) { resolve(true); return }
        seen.set(line, offset)
      }
      if (performance.now() >= deadline) { resolve(false); return }
      requestAnimationFrame(sample)
    }
    sample()
  }))
  expect(moved, 'an active agent-flow line visibly advances between frames').toBe(true)
  await page.screenshot({ path: `test-results/team-agent-motion-${info.project.name}.png` })
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.agent-graph .node.done')).toHaveCount(4)
  await expect(page.locator('.agent-outreach > li')).toHaveCount(4)
  await expect(page.locator('.agent-outreach')).not.toContainText('Awaiting reply')
  await expect(page.locator('.agent-outreach')).not.toContainText('Call scheduled')
  await expect(page.locator('.agent-note')).toContainText('drafted, not sent')
  await expect(page.locator('.agent-follow').getByRole('link', { name: 'Web research', exact: true })).toHaveAttribute('href', '/?workspace=research')
  await page.getByRole('button', { name: '+ New search', exact: true }).click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // Reset restores the entry actions; language/theme switches were removed.
  await expect(page.locator('.agent-top-actions').getByRole('button')).toHaveText(entryActions)
  await page.goto('/?workspace=research')
  await expect(page.locator('.pika-composer')).toBeVisible()
})

test('a container prompt reaches the map with the requested facility and capacity', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'en'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.goto('/#agent')
  await page.getByTestId('agent-prompt').fill('5 MW container data center in Hokkaido')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30000 })
  await page.getByTestId('agent-open-site').click()
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await expect(page.getByTestId('facility-type')).toHaveValue('container')
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
})


test('the team interpretation API supplies region and target to the real screening engine', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'en'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.route('**/api/agent/status', route => route.fulfill({ json: { version: 1, enabled: true, model: 'gpt-6.2-astra', reason: null } }))
  await page.route('**/api/agent/research/plan', route => route.fulfill({ status: 503, json: { error: 'Research unavailable in interpreter fallback fixture' } }))
  await page.route('**/api/agent/interpret', route => route.fulfill({ json: { version: 1, model: 'gpt-6.2-astra', replyLang: 'ko', commands: [{ type: 'screen', region: 'osaka', mw: 12 }] } }))
  await page.goto('/')
  await page.getByTestId('agent-prompt').fill('오사카에 12메가와트 데이터센터')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30000 })
  await expect(page.locator('.agent-site h3')).toContainText('Ibaraki')
  await expect(page.locator('.agent-thread')).toContainText('12 MW')
})

test('a screened candidate can be saved and reopened after refreshing the map handoff', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:language:v1', 'en')
    localStorage.setItem('sitecheck:external-services:v1', 'false')
  })
  await page.goto('/?iteration=impeccable#agent')
  await page.getByTestId('agent-prompt').fill('5 MW container data center in Hokkaido')
  await page.getByTestId('agent-prompt').press('Enter')
  await page.getByTestId('agent-open-site').click({ timeout: 30000 })
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.reload()
  await page.getByTestId('open-sites').click()
  await page.locator('.saved-list button').first().click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  await expect(page.getByTestId('facility-type')).toHaveValue('container')
  await expect(page.locator('.fit-details')).toContainText('5 MW')
  await expect(page).toHaveURL(/iteration=impeccable/)
  await page.getByTestId('open-agent').click()
  await page.reload()
  await expect(page.getByTestId('agent-prompt')).toBeVisible()
})

test('a named town opens its own sample with the requested date, and an address no sample covers goes to the address search', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.goto('/#agent')
  // An address outside the samples is never answered with another parcel.
  await page.getByTestId('agent-prompt').fill('千葉県印西市大森2364-2に20MW、2030年10月受電希望')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.locator('.agent-say').last()).toContainText('「千葉県印西市大森2364-2」は収録済みのサンプル区画にありません')
  await expect(page.getByTestId('agent-open-site')).toHaveCount(0)
  await page.getByTestId('agent-find-address').click()
  await expect(page.getByTestId('agent-prompt')).toHaveCount(0)
  await expect(page.locator('.address-search input')).toHaveValue('千葉県印西市大森2364-2')
  await expect(page.getByTestId('evaluation-result')).toHaveCount(0)

  await page.goto('/#agent')
  await page.reload()
  await page.getByTestId('agent-prompt').fill('千葉県印西市鹿黒南でIT 10MW、2029年4月受電希望')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 30_000 })
  await page.getByTestId('agent-open-site').click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await expect(page.locator('body')).toContainText('鹿黒南')
  // The requested date travels with the request into the site's plan.
  await page.locator('.panel-actions').getByRole('button', { name: '検討書を開く', exact: true }).click()
  await expect(page.locator('.report-plan')).toContainText('2029-04-01')
})
