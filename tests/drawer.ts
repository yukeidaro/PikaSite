import type { Page } from '@playwright/test'

/**
 * Since the 2026-12-08 UX pass the sample sites, the assumptions button and the
 * "external public services" switch live in the Sites drawer, which starts closed.
 * Open it when it is not already open, and hand the page back for chaining.
 */
export async function sites(page: Page) {
  const button = page.getByTestId('open-sites')
  if (await button.getAttribute('aria-expanded') !== 'true') await button.click()
  return page
}

/** The map "Display" menu (2D/3D, rotation, discipline buttons) is a popover opened from the map toolbar. */
export async function display(page: Page) {
  const menu = page.locator('#brief-display')
  if (!await menu.evaluate(element => element.matches(':popover-open')).catch(() => false)) await page.getByRole('button', { name: /^(表示|Display)$/ }).click()
  return page
}

/** The map "Layout" menu (layout editing) is a popover opened from the map toolbar. */
export async function layout(page: Page) {
  const menu = page.locator('#brief-layout')
  if (!await menu.evaluate(element => element.matches(':popover-open')).catch(() => false)) await page.getByRole('button', { name: /^(配置|Layout)$/ }).click()
  return page
}

/** Drawing tools (draw, rectangle, vertices, block pick) sit behind the "Select parcel" toggle. */
export async function parcelTools(page: Page) {
  const toggle = page.locator('.parcel-tools-toggle')
  if (await toggle.getAttribute('aria-expanded') !== 'true') await toggle.click()
  return page
}
