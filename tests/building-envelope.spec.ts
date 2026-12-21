import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

test('sample envelope, active fault evidence and current layout export', async ({ page }) => {
  const reports = process.env.PIKASITE_SCREENSHOTS
  await page.route('https://**/*', route =>
    /^https:\/\/cyberjapandata\.gsi\.go\.jp\/xyz\/afm(?:\/|_spec\/)/.test(route.request().url()) ? route.continue() : route.abort())
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'true')
    window.print = () => document.body.setAttribute('data-print-invoked', 'true')
  })
  await page.goto('/?workspace=map&site=osaka&lang=ja')
  await expect(page.getByTestId('evaluation-result')).toBeVisible()

  await page.locator('#brief-hazards > summary').click()
  const fault = page.getByTestId('metric-activeFault')
  await expect(fault).toBeVisible()
  await expect(fault.locator('summary')).toContainText('活断層')
  await expect(fault.locator('summary')).toContainText(/表示あり|検出されず|未収録/)
  await page.getByRole('button', { name: '調査成果表・用地調査票', exact: true }).click()
  const survey = page.locator('.survey-sheet')
  await expect(survey.getByText('ハザードの状況', { exact: true })).toBeVisible()
  await expect(survey.locator('.survey-row', { hasText: 'ハザードの状況' }).locator('.survey-value')).toContainText('活断層')
  await page.keyboard.press('Escape')

  await page.getByTestId('open-layers').click()
  const layers = page.getByRole('dialog')
  await layers.locator('summary').filter({ hasText: /^災害$/ }).click()
  const mapTile = page.waitForResponse(response => /\/xyz\/afm\/(?:1[1-6])\/.*\.png$/.test(response.url()) && response.ok())
  const toggle = layers.getByRole('checkbox', { name: '活断層', exact: true })
  await toggle.check()
  await expect(toggle).toBeChecked()
  await mapTile
  await layers.locator('summary').filter({ hasText: /^ウェルカムゾーンマップ$/ }).click()
  await expect(layers.getByRole('link', { name: '関西 ↗', exact: true })).toHaveAttribute('href', /^https:\/\/www\.kansai-td\.co\.jp/)
  if (reports) await page.screenshot({ path: join(reports, 'C-layers.png') })
  await page.keyboard.press('Escape')
  await expect(page.locator('.maplibregl-ctrl-attrib a[href$="#afm"]')).toBeVisible()

  await page.locator('.panel-tabs').getByRole('button', { name: '配置案', exact: true }).click()
  const envelope = page.getByRole('region', { name: '建物規模の上限' })
  await expect(envelope).toContainText('受電容量ではありません')
  await expect(envelope).toContainText(/建物から見た[\s\S]+[0-9]\sMW/)
  await expect(envelope.locator('dl > div', { hasText: '指定建ぺい率' })).toContainText('要確認（自治体）')
  await envelope.getByRole('button', { name: '概念配置図', exact: true }).click()
  const plan = page.getByRole('dialog', { name: '概念配置図' })
  await expect(plan.getByRole('img', { name: '概念配置図' })).toBeVisible()
  await expect(plan).toContainText('建物外形寸法・建築面積')
  if (reports) await page.screenshot({ path: join(reports, 'C-plan.png') })

  const downloadPromise = page.waitForEvent('download')
  await plan.getByRole('button', { name: 'SVGを保存' }).click()
  const download = await downloadPromise
  const contents = await readFile(await download.path(), 'utf8')
  expect(download.suggestedFilename()).toBe('pikasite-site-plan.svg')
  expect(contents).toContain('data-part="parcel-dimensions"')
  expect(contents).toContain('境界セットバック')
  expect(await page.evaluate(svg => new DOMParser().parseFromString(svg, 'image/svg+xml').querySelector('parsererror') === null, contents)).toBe(true)

  await plan.getByRole('button', { name: 'A3印刷 / PDF保存' }).click()
  await expect(page.locator('body')).toHaveAttribute('data-print-invoked', 'true')
  const pdf = (await page.pdf({ preferCSSPageSize: true, printBackground: true })).toString('latin1')
  expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
  const mediaBox = pdf.match(/\/MediaBox\s*\[0 0 ([\d.]+) ([\d.]+)\]/)
  expect(Number(mediaBox?.[1])).toBeCloseTo(1191, -1)
  expect(Number(mediaBox?.[2])).toBeCloseTo(842, -1)

  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '英語に切り替え' }).click()
  await expect(page.getByRole('region', { name: 'Building envelope' })).toContainText('not grid capacity')

  await page.goto('/?workspace=map&site=sagamihara&lang=ja')
  await page.locator('.panel-tabs').getByRole('button', { name: '配置案', exact: true }).click()
  await expect(envelope.locator('dl')).toContainText('60%')
  await expect(envelope.locator('dl')).toContainText('200%')
  if (reports) {
    await envelope.evaluate(el => el.scrollIntoView({ block: 'start' }))
    await page.screenshot({ path: join(reports, 'C-envelope.png') })
  }
})
