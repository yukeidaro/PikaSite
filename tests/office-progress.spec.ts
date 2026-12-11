import { expect, test } from '@playwright/test'
import { sites } from './drawer'

test.beforeEach(async ({ page }) => {
  // Never depend on or create sessions against the deployed voice provider.
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
})

test('an office result, next action and due date show on the card, the cross-site board and the report', async ({ page }) => {
  await page.goto('/?workspace=map')
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await page.getByTestId('open-inquiries').click()
  const planning = page.getByTestId('inquiry-planning')
  await planning.locator('> summary').click()
  await page.getByTestId('record-reply-planning').click()

  // Choosing the office's conclusion marks the inquiry answered; the usual reply checks still apply.
  await page.getByTestId('inquiry-outcome-planning').selectOption('ok')
  await expect(page.getByTestId('inquiry-status-planning')).toHaveValue('answered')
  await page.getByTestId('inquiry-answer-planning').fill('Synthetic test reply: office use is allowed.')
  await page.getByLabel('Comparison with public data (required for replies)').selectOption('new_info')
  await page.getByTestId('inquiry-next-planning').fill('Book the prior consultation')
  await page.getByTestId('inquiry-due-planning').fill('2020-01-15')
  // The prefecture is recorded on its own line and can disagree with the city.
  await page.getByTestId('prefecture-outcome-planning').selectOption('ng')
  await page.getByRole('button', { name: 'Save reply' }).click()

  await expect(planning.locator('> summary .outcome-chip')).toHaveText(['Overdue', 'Not allowed'])
  await expect(planning.locator('> summary .reply-status')).toHaveText('Answered')
  await expect(page.getByTestId('next-action-planning')).toContainText('Book the prior consultation · Due 2020-01-15')
  const history = page.getByTestId('history-planning')
  await expect(history.locator('summary')).toHaveText('History (3)')
  await history.locator('summary').click()
  await expect(history.locator('li')).toContainText(['Prefecture result: Not allowed', 'Result: Allowed', 'Status: Answered'])
  await expect(page.getByTestId('inquiries-tab').locator('h2')).toContainText('Not allowed 1 · Overdue 1')

  await page.getByTestId('open-progress').click()
  const board = page.getByTestId('office-progress')
  await expect(board.getByTestId('progress-total')).toContainText('1 sites · Not allowed 1 · Overdue 1')
  const row = board.getByTestId('progress-site-inzai-upland')
  await expect(row.locator('h3')).toContainText('Not saved')
  await expect(row.locator('.progress-stuck li')).toHaveCount(1)
  await expect(row.locator('.progress-stuck')).toContainText('Not allowed · Overdue (2020-01-15) · Next: Book the prior consultation')
  const total = await row.locator('tbody tr').count()
  expect(total).toBeGreaterThan(10)
  await board.getByLabel('Needs attention only').check()
  await expect(row.locator('tbody tr')).toHaveCount(1)
  await expect(row.locator('tbody tr')).toContainText('Pref.: Not allowed')

  // The topic opens that office's card on the site.
  await row.locator('tbody tr').getByRole('button').click()
  await expect(board).toBeHidden()
  await expect(planning).toBeInViewport()

  // The Progress tab gives this site's whole picture, and each line opens into what was recorded.
  await page.getByTestId('open-status').click()
  const status = page.getByTestId('site-status')
  await expect(status.getByTestId('status-tiles')).toContainText('Answered1/')
  await expect(status.getByTestId('status-tiles').locator('.alert')).toContainText('Refused1')
  const todo = status.getByTestId('status-todo')
  const stuck = todo.getByTestId('status-row-planning')
  await expect(stuck.locator('summary')).toContainText('Book the prior consultation')
  await expect(stuck.locator('summary .outcome-chip')).toHaveText(['Overdue', 'Not allowed'])
  await stuck.locator('summary').click()
  await expect(stuck).toContainText('Synthetic test reply: office use is allowed.')
  await expect(stuck).toContainText('Prefecture result: Not allowed')
  await todo.getByTestId('status-not-asked').locator('> summary').click()
  await todo.getByTestId('status-row-utility').locator('summary').click()
  await expect(todo.getByTestId('status-row-utility')).toContainText('What to ask this office')
  await expect(status.getByTestId('status-waiting')).toContainText('No office reply is outstanding.')
  await expect(status.getByTestId('status-ai')).toContainText('PikaSite never contacts an office on its own.')
  await expect(status.getByTestId('status-recent').locator('li')).toHaveCount(3)
  await status.getByTestId('status-screening').locator('summary').click()
  await status.getByRole('button', { name: 'See the evidence' }).click()
  await expect(status).toBeHidden()
  await page.getByTestId('open-status').click()
  await status.getByTestId('status-all').locator('> summary').click()
  await status.getByTestId('status-all').getByTestId('status-row-planning').locator('summary').click()
  await status.getByTestId('status-all').getByRole('button', { name: 'Open this office to record' }).click()
  await expect(planning).toBeInViewport()

  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  const summary = page.getByTestId('report-progress')
  await expect(summary).toContainText('Not allowed 1')
  await expect(summary.locator('li')).toHaveCount(1)
  await expect(page.locator('.inquiry-appendix')).toContainText('Prefecture result: Not allowed')
  await expect(page.locator('.inquiry-appendix')).toContainText('Next action: Book the prior consultation · Due 2020-01-15')
})

test('the board is reachable from the sites drawer and explains itself when nothing is saved', async ({ page }) => {
  await page.goto('/?workspace=map')
  await (await sites(page)).getByTestId('open-office-progress').click()
  const board = page.getByTestId('office-progress')
  await expect(board.getByTestId('progress-total')).toContainText('0 sites')
  await expect(board).toContainText('No sites yet')
  await expect(board.getByRole('button', { name: 'Export CSV' })).toBeDisabled()
})
