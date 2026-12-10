import { expect, test } from '@playwright/test'

const PLAN = {
  version: 1, model: 'gpt-6.2-astra', replyLang: 'ja', understood: '海上・海底にデータセンターを建てられるかを知りたい。', siteKind: 'ocean', region: 'kitakyushu',
  regionNote: '海域のデータは北九州市 響灘の沖合だけなので、そこで評価します。', mw: null, facility: null,
  items: [
    { title: '水深・海底', why: 'ポッドを置ける水深か。', check: 'seabed', query: '響灘 水深' },
    { title: '漁業権・海域利用', why: '漁業権と重なるか。', check: 'sea_use', query: '響灘 漁業権' },
    { title: '陸揚げと送電網', why: 'ケーブルを陸揚げできるか。', check: 'grid', query: '北九州 変電所' },
  ],
}
const ANSWER = {
  version: 1, model: 'gpt-6.2-astra',
  answer: '海に建てることは構想としては可能です。響灘の沖合なら水深約30 mの海底にポッドを置ける試算ですが、漁業権と海域の占用許可が最初の関門です。',
  findings: [
    { index: 0, status: 'answered', result: '水深は約30 m（仮定）で、ポッドの設計範囲に入ります。' },
    { index: 1, status: 'open', result: '漁業権の範囲は公開データでは確定できません。' },
    { index: 2, status: 'partial', result: '陸揚げ候補はあるが、受電容量は電力会社の回答待ちです。' },
  ],
  inquiries: [
    { who: '北九州市漁業協同組合（想定）', channel: 'phone', purpose: '漁業権の範囲が非公開のため。', questions: ['この海域に漁業権は設定されていますか。', '海底設備の設置にどの協議が必要ですか。'] },
    { who: '北九州港の港湾管理者', channel: 'email', purpose: '海域占用の手続きを確かめるため。', questions: ['必要な占用許可を教えてください。'] },
  ],
  nextSteps: ['漁協に電話で相談する'],
}

test('with the research agent, a sea question is planned, researched with sources and answered', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  const asked: string[] = []
  await page.route('**/api/agent/status', route => route.fulfill({ json: { version: 1, enabled: true, model: 'gpt-6.2-astra', reason: null } }))
  await page.route('**/api/agent/research/plan', route => { asked.push('plan'); return route.fulfill({ json: PLAN }) })
  await page.route('**/api/agent/research/item', async route => {
    const body = route.request().postDataJSON()
    asked.push(`item:${body.item.check}`)
    await new Promise(resolve => setTimeout(resolve, 400))
    return route.fulfill({ json: { version: 1, model: 'gpt-6.2-astra', summary: `${body.item.title}について公式資料を確認しました。`, sources: [{ url: `https://example.go.jp/${body.item.check}`, title: `資料 ${body.item.check}` }] } })
  })
  await page.route('**/api/agent/research/answer', route => {
    const body = route.request().postDataJSON()
    asked.push(`answer:${body.site.kind}:${body.findings.length}`)
    return route.fulfill({ json: ANSWER })
  })
  await page.goto('/#agent')
  await page.getByTestId('agent-prompt').fill('海にデータセンター建てたいです。')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.locator('.agent-thread')).toContainText('海上・海底にデータセンターを建てられるかを知りたい。')
  await expect(page.locator('.agent-thread')).toContainText('響灘の沖合だけ')
  await expect(page.getByTestId('agent-step-item-0')).toBeVisible()
  await expect(page.locator('.agent-steps li.active')).not.toHaveCount(0)
  await expect(page.getByTestId('agent-answer')).toContainText('漁業権と海域の占用許可', { timeout: 40_000 })
  await expect(page.getByTestId('agent-finding-1')).toContainText('要問い合わせ')
  await expect(page.getByTestId('agent-finding-0').getByRole('link')).toHaveAttribute('href', 'https://example.go.jp/seabed')
  await expect(page.locator('.agent-site h3')).toHaveText('響灘 沖合')
  await expect(page.getByTestId('agent-ask-ai-0')).toContainText('漁業協同組合')
  expect(asked.slice(0, 1)).toEqual(['plan'])
  expect(asked.filter(a => a.startsWith('item:')).sort()).toEqual(['item:grid', 'item:sea_use', 'item:seabed'])
  expect(asked.at(-1)).toBe('answer:ocean:3')
  await page.getByTestId('agent-answer').scrollIntoViewIfNeeded()
  await page.screenshot({ path: `test-results/agent-research-ocean-${test.info().project.name}.png` })
  await page.getByTestId('agent-open-site').click()
  await expect(page.getByTestId('agent-prompt')).toHaveCount(0)
})

test('without the agent API, a sea request still reaches the sea-area sample and is summarized', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.goto('/#agent')
  await page.getByTestId('agent-prompt').fill('海にデータセンター建てたいです。')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-open-site')).toBeVisible({ timeout: 40_000 })
  await expect(page.locator('.agent-site h3')).toHaveText('響灘 沖合')
  await expect(page.getByTestId('agent-answer')).toContainText('海に建てる場合')
  await expect(page.getByTestId('agent-answer')).toContainText('AIに接続していない')
  await expect(page.getByTestId('agent-ask-fisheries')).toContainText('漁業協同組合')
})

test('the agent screen follows the device\'s light or dark setting', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/#agent')
  const home = page.getByTestId('agent-home')
  await expect(home).toHaveClass(/theme-light/)
  const light = await home.evaluate(el => getComputedStyle(el).backgroundColor)
  // There is no switch: the page changes with the device setting, also while it is open.
  await expect(page.getByTestId('agent-theme')).toHaveCount(0)
  await page.emulateMedia({ colorScheme: 'dark' })
  await expect(home).toHaveClass(/theme-dark/)
  await expect.poll(() => home.evaluate(el => getComputedStyle(el).backgroundColor)).not.toBe(light)
  await page.reload()
  await expect(page.getByTestId('agent-home')).toHaveClass(/theme-dark/)
  await page.emulateMedia({ colorScheme: 'light' })
  await expect(page.getByTestId('agent-home')).toHaveClass(/theme-light/)
})

test('an item the web search could not confirm says so politely', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  await page.route('**/api/agent/status', route => route.fulfill({ json: { version: 1, enabled: true, model: 'gpt-6.2-astra', reason: null } }))
  await page.route('**/api/agent/research/plan', route => route.fulfill({ json: { ...PLAN, items: PLAN.items.slice(0, 2) } }))
  await page.route('**/api/agent/research/item', route => route.fulfill({ status: 502, json: { error: 'invalid_output' } }))
  await page.route('**/api/agent/research/answer', route => route.fulfill({ status: 502, json: { error: 'upstream_error' } }))
  await page.goto('/#agent')
  await page.getByTestId('agent-prompt').fill('海にデータセンター建てたいです。')
  await page.getByTestId('agent-prompt').press('Enter')
  await expect(page.getByTestId('agent-finding-0')).toContainText('すみません、ウェブ上の公式情報では確認できませんでした', { timeout: 40_000 })
  await expect(page.getByTestId('agent-step-item-0')).toContainText('ウェブでは確認できず')
  await expect(page.getByTestId('agent-answer')).toContainText('すみません、AIの回答を確認できなかった')
  await expect(page.getByTestId('agent-ask-fisheries')).toBeVisible()
})

test('the Hokkaido and Chiba example questions replay a recorded AI run at once, labelled as saved', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('sitecheck:language:v1', 'ja'); localStorage.setItem('sitecheck:external-services:v1', 'false') })
  let calls = 0
  await page.route('**/api/agent/**', route => { calls++; return route.fallback() })
  for (const prompt of ['北海道に5MWのデータセンターを建てたい', '千葉の印西付近でコンテナ型データセンター']) {
    await page.goto('/#agent')
    const started = Date.now()
    await page.getByTestId('agent-prompt').fill(prompt)
    await page.getByTestId('agent-prompt').press('Enter')
    await expect(page.getByTestId('agent-answer')).toContainText('保存済みのAI調査結果', { timeout: 20_000 })
    expect(Date.now() - started).toBeLessThan(20_000)
    await expect(page.locator('.agent-findings > li').first().getByRole('link').first()).toHaveAttribute('href', /^https:\/\//)
    await expect(page.getByTestId('agent-step-plan')).toContainText('保存済み')
  }
  expect(calls).toBe(0)
})
