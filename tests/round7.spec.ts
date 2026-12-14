import { expect, test, type Page } from '@playwright/test'
import { sites } from './drawer'
import { writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'

async function screenshot(page: Page, path: string) {
  const image = PNG.sync.read(await page.screenshot())
  for (let index = 0; index < image.data.length; index++) if (index % 4 !== 3) image.data[index] &= 252
  const bytes = PNG.sync.write(image, { colorType: 2, deflateLevel: 9 })
  expect(bytes.length).toBeLessThan(1_000_000)
  writeFileSync(path, bytes)
}

test('Inzai inquiries, genuine drafts and saved replies persist; modular type changes the real 3D fit', async ({ page }, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  await page.goto('/?workspace=map')
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toHaveAttribute('data-verdict', 'pass')
  await page.getByTestId('open-inquiries').click()
  await expect(page.getByTestId('inquiry-fire')).toContainText('印西地区消防組合消防本部')
  await expect(page.getByTestId('inquiries-tab')).toContainText('never calls or emails an office')
  const fire = page.getByTestId('inquiry-fire')
  await fire.getByText('Email text (copy to use, never sent automatically)', { exact: true }).click()
  const draft = await fire.getByRole('textbox', { name: 'Fire preliminary check / equipment siting email', exact: true }).inputValue()
  expect(draft).toMatch(/Location: Inzai · upland sample \/ Latitude [\d.]+, longitude [\d.]+ \/ Inzai, Chiba/)
  // Office-specific drafts now give fire equipment quantities; kVA belongs to the utility draft.
  expect(draft).toMatch(/Equipment: \d+ generators, \d+ transformers/)
  expect(draft).toContain('MW')
  const utility = page.getByTestId('inquiry-utility')
  if (await utility.getAttribute('open') === null) await utility.locator(':scope > summary').click()
  await utility.getByText('Email text (copy to use, never sent automatically)', { exact: true }).click()
  expect(await utility.getByRole('textbox', { name: / email$/ }).inputValue()).toMatch(/Requested supply: [\d.]+kVA/)
  await utility.getByText('Email text (copy to use, never sent automatically)', { exact: true }).click()
  await fire.getByRole('button', { name: 'Record reply' }).click()
  await page.getByTestId('inquiry-status-fire').selectOption('answered')
  await page.getByTestId('inquiry-answer-fire').fill('Demo record — confirm final battery specifications; not an official reply.')
  await fire.getByLabel('Comparison with public data (optional)').selectOption('new_info')
  await fire.getByRole('button', { name: 'Save reply' }).click()
  await fire.getByText('Email text (copy to use, never sent automatically)', { exact: true }).click()
  await expect(page.getByTestId('inquiry-progress')).toContainText('1 of')
  if (info.project.name === '1440x900') {
    await page.locator('.panel-scroll').evaluate(panel => {
      const inquiries = panel.querySelector('.inquiries')!
      panel.scrollTop += inquiries.getBoundingClientRect().top - panel.getBoundingClientRect().top - 45
    })
    await screenshot(page, info.outputPath('round7-inquiries-1440x900.png'))
  }
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await page.reload()
  await page.getByTestId('open-sites').click()
  await page.locator('.saved-list button').first().click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  await page.getByTestId('open-inquiries').click()
  await fire.getByRole('button', { name: 'Record reply' }).click()
  await expect(page.getByTestId('inquiry-status-fire')).toHaveValue('answered')
  await expect(page.getByTestId('inquiry-answer-fire')).toHaveValue('Demo record — confirm final battery specifications; not an official reply.')
  await fire.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('button', { name: 'Layout plan', exact: true }).click()
  const campusMw = await page.getByTestId('fit-mw').innerText()
  const campusGeometry = await page.getByTestId('map').getAttribute('data-layout-modules')
  await page.getByTestId('facility-type').selectOption('container')
  await expect(page.getByTestId('module-count')).toContainText('modules fit')
  await expect.poll(() => page.getByTestId('fit-mw').innerText()).not.toBe(campusMw)
  await expect.poll(() => page.getByTestId('map').getAttribute('data-layout-modules')).not.toBe(campusGeometry)
  expect(parseFloat(await page.getByTestId('fit-mw').innerText())).toBeGreaterThan(0)
  await expect(page.getByTestId('map')).toHaveAttribute('data-camera-moving', 'false')
  if (info.project.name === '1440x900') await screenshot(page, info.outputPath('round7-container-1440x900.png'))
  await page.getByRole('button', { name: 'Changes since save · Save again', exact: true }).click()
  await (await sites(page)).getByRole('button', { name: /Compare sites/ }).click()
  await expect(page.locator('.comparison-table')).toContainText('1 of')
  await expect(page.locator('.comparison-table')).toContainText('Container / modular')
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  await expect(page.locator('.report-page').first()).toContainText('Container / modular')
  await expect(page.locator('.report-page').nth(1)).toContainText('generic modules × 250kW')
  await expect(page.locator('.inquiry-appendix')).toContainText('Regulatory sources — Inzai City')
  await page.emulateMedia({ media: 'print' })
  const pdf = await page.pdf({ format: 'A4', preferCSSPageSize: true })
  expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
  await page.emulateMedia({ media: null })
  await page.getByRole('checkbox', { name: 'Print inquiry / regulatory source appendix (adds pages)' }).check()
  await expect(page.locator('.inquiry-appendix .regulatory-sources')).toHaveAttribute('open', '')
  expect(errors).toEqual([])
})

test('the power question opens the utility application forms and guide', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
  await page.goto('/?workspace=map')
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await expect(page.getByTestId('evaluation-result')).toBeVisible()
  const apply = page.getByTestId('power-apply')
  await apply.locator('summary').click()
  await expect(apply).toContainText('Demand-side connection study')
  await expect(apply.getByRole('link', { name: /Application guide/ })).toBeVisible()
})
