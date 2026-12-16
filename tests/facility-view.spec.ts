import { test, expect } from '@playwright/test'
import { signIn } from './account'

test.beforeEach(async ({page}) => {
  await signIn(page)
  await page.route('https://pikasite-voice.fly.dev/**', r => r.abort())
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1','false')
    localStorage.setItem('sitecheck:language:v1','en')
  })
  await page.goto('/?workspace=map&targetMw=30&targetStated=0&site=ishikari')
})

test('the close-up 3D view opens from 3D equipment, picks equipment and switches viewpoints', async ({page}, info) => {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.getByRole('button',{ name: '3D equipment',exact:true }).click()
  await page.getByTestId('open-facility-view').click()
  const dialog = page.getByRole('dialog',{ name: /Equipment close-up 3D/ })
  const canvas = dialog.getByTestId('facility-canvas').locator('canvas')
  await expect(canvas).toBeVisible()
  await expect(canvas).toHaveAttribute('data-ready','true')
  const box = await canvas.boundingBox()
  expect(box!.width).toBeGreaterThan(400)
  expect(box!.height).toBeGreaterThan(300)
  // The canvas shows the scene, not a blank frame.
  const shot = await canvas.screenshot()
  expect(new Set(shot.subarray(200, 20000)).size).toBeGreaterThan(40)

  const picker = dialog.getByRole('combobox',{ name: 'Choose equipment' })
  await picker.selectOption({ label: 'Standby generator 1' })
  await expect(dialog.getByTestId('facility-card')).toContainText('Standby generator 1')
  await expect(dialog.getByTestId('facility-card')).toContainText(' m')
  await picker.selectOption({ label: 'Data hall 1' })
  await expect(dialog.getByTestId('facility-card')).toContainText('IT ')

  const eye = dialog.getByTestId('facility-eye')
  await eye.click()
  await expect(eye).toHaveAttribute('aria-pressed','true')
  await expect(eye).toContainText('south side')
  await eye.click()
  await expect(eye).toContainText('west side')
  await dialog.getByRole('button',{ name: 'Overview',exact:true }).click()
  await expect(dialog.getByTestId('facility-card')).toHaveCount(0)
  await page.screenshot({ path: `test-results/facility-view-${info.project.name}.png` })

  await dialog.getByRole('button',{ name: 'Close',exact:true }).click()
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('site-lens')).toBeVisible()
  expect(errors).toEqual([])
})
