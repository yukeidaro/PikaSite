import { existsSync } from 'node:fs'
import type { Page } from '@playwright/test'

/**
 * Answers the GSI basemap requests from the tiles kept in this repository.
 * The published site holds no detailed basemap, so a map photo needs external services on.
 */
export async function serveBasemap(page: Page) {
  await page.route('https://cyberjapandata.gsi.go.jp/xyz/**', route => {
    const file = `public/data/tiles${new URL(route.request().url()).pathname.replace('/xyz/', '/')}`
    return existsSync(file) ? route.fulfill({ path: file, headers: { 'access-control-allow-origin': '*' } }) : route.fulfill({ status: 404 })
  })
}
