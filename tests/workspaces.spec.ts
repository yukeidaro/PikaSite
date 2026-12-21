import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'
import { backendUrl, signIn, type ProjectMocks, type WorkspaceMock } from './account'
import { sites } from './drawer'

const alpha: WorkspaceMock = {
  id: '00000000-0000-4000-8000-000000000101', slug: 'example',
  name: { ja: 'サンプル企業', en: 'Example Co.' },
  settings: {
    focus: { center: [137.734, 34.703], zoom: 13 },
    note: 'Example screening workspace',
    tools: ['corridor', 'matching', 'welcome'],
    corridor: { region: 'nagoya', line: 'chuo' },
    seed: {
      candidatesCsv: '候補地名,所在地,地番\nDemo candidate,徳島県板野郡板野町大寺字郡頭,84-1',
      requirementProfiles: [{ id: 'demo', name: 'Demo profile', locations: ['36'], checks: [] }],
    },
  },
}
const beta: WorkspaceMock = {
  id: '00000000-0000-4000-8000-000000000102', slug: 'other',
  name: { ja: '別のサンプル企業', en: 'Other Example Co.' },
}
const chip = (page: Page) => page.locator('.app-header .workspace-chip')
const saved = (page: Page) => page.locator('.saved-list')
const close = (page: Page) => page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()
async function switchTo(page: Page, slug: string) {
  const account = page.locator('.header-actions > .account-header')
  await account.locator('summary').click()
  await Promise.all([page.waitForEvent('load'), account.getByLabel('Workspace', { exact: true }).selectOption(slug)])
}

test.beforeEach(async ({ page }) => {
  test.skip(!backendUrl(), 'needs the mock Supabase address')
  await page.route('https://**/*', route => route.abort())
  await page.addInitScript(() => localStorage.setItem('sitecheck:external-services:v1', 'false'))
})

test('switches tenants, explicitly imports a demo, and opens an authorized workspace link', async ({ page }, info) => {
  const projects: ProjectMocks = new Map()
  await signIn(page, { workspaces: [alpha, beta], projects })
  const screenshot = async (label: string) => {
    if (process.env.WORKSPACE_REPORT_DIR && info.project.name === '1440x900') {
      await page.screenshot({ path: join(process.env.WORKSPACE_REPORT_DIR, `W-${label}.png`) })
    }
  }
  await page.goto('/?workspace=map&lang=en')
  await expect(page.getByTestId('open-sites')).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
  await switchTo(page, alpha.slug)
  await expect(chip(page)).toHaveText(alpha.name.en)
  await expect(page.locator('.maplibregl-ctrl-scale')).toHaveText(/\d+\s+m$/)
  await sites(page)
  const tools = page.getByRole('region', { name: 'Tools for this workspace' })
  await expect(tools.getByRole('button')).toHaveText(['Corridor scan', 'Requirement matching', 'Welcome-zone maps', 'Load demo candidates'])
  expect(projects.get(alpha.id)?.has('pika:requirement-profile:demo')).toBe(false)
  await expect(saved(page)).toHaveCount(0)
  await screenshot('tools')
  await tools.getByRole('button', { name: 'Corridor scan' }).click()
  await expect(page.getByLabel('Station / region')).toHaveValue('nagoya')
  await expect(page.getByLabel('Railway')).toHaveValue('chuo')
  await sites(page)
  await tools.getByRole('button', { name: 'Load demo candidates' }).click()
  const batch = page.getByRole('dialog', { name: 'Bulk import' })
  await expect(batch.getByRole('status')).toContainText('Saved 1', { timeout: 30000 })
  await screenshot('demo-results')
  await close(page)
  await switchTo(page, beta.slug)
  await expect(chip(page)).toHaveText(beta.name.en)
  expect(projects.get(alpha.id)?.has('pika:requirement-profile:demo')).toBe(true)
  expect([...(projects.get(alpha.id)?.keys() ?? [])].filter(key => key.startsWith('site:'))).toHaveLength(1)
  await sites(page)
  await expect(saved(page)).toHaveCount(0)
  await page.getByTestId('sample-inzai-upland').click()
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  await switchTo(page, '')
  await sites(page)
  await expect(chip(page)).toHaveCount(0)
  await expect(saved(page)).toHaveCount(0)
  await close(page)
  await switchTo(page, beta.slug)
  await page.goto('/?workspace=map&lang=en')
  await expect(chip(page)).toHaveText(beta.name.en)
  await sites(page)
  await expect(saved(page)).toContainText('Inzai')
  await expect(saved(page)).not.toContainText('Demo candidate')
  await page.goto('/?ws=example&lang=en')
  await expect(chip(page)).toHaveText(alpha.name.en)
  await sites(page)
  await expect(saved(page)).toContainText('Demo candidate')
  await expect(saved(page)).not.toContainText('Inzai')
  await expect(tools.getByRole('button', { name: 'Load demo candidates' })).toHaveCount(0)
  await tools.getByRole('button', { name: 'Requirement matching' }).click()
  await expect(page.getByRole('button', { name: /Edit profile.*Demo profile/ })).toBeVisible()
  await screenshot('matching')
  await page.goto('/?ws=not-a-member&workspace=map&lang=en')
  await expect(page.getByTestId('open-sites')).toBeVisible()
  await expect(chip(page)).toHaveCount(0)
})

test('a missing workspace table still lets the signed-in user save in Personal', async ({ page }) => {
  const projects: ProjectMocks = new Map()
  await signIn(page, { workspaces: 'error', projects })
  await page.goto('/?ws=example&workspace=map&lang=en')
  await sites(page)
  await expect(chip(page)).toHaveCount(0)
  await page.getByTestId('sample-inzai-upland').click()
  await page.getByRole('button', { name: 'Save candidate', exact: true }).click()
  const account = page.locator('.header-actions > .account-header')
  await account.locator('summary').click()
  await expect(account.getByLabel('Workspace', { exact: true })).toHaveCount(0)
  await expect(account.getByRole('status')).toHaveText('Saved to cloud')
  expect([...projects.values()].flatMap(rows => [...rows.keys()])).toContain('site:inzai-upland')
  await page.reload()
  await sites(page)
  await expect(saved(page)).toContainText('Inzai')
})
