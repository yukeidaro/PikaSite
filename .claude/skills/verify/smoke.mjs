// Opens the built site in a real browser, without login and with login required, and checks what a visitor meets first.
import { join } from 'node:path'
import { chromium } from '@playwright/test'

const [open, closed, screens] = process.argv.slice(2)
const problems = []
let checks = 0
function check(name, ok, detail = '') {
  checks += 1
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : ` ${detail}`}`)
  if (!ok) problems.push(name)
}

const browser = await chromium.launch({ args: process.platform === 'darwin' ? ['--use-angle=metal', '--enable-gpu'] : [] })
async function visit(address, { lang, width }, work) {
  const context = await browser.newContext({ viewport: { width, height: 900 } })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  // Only the built site answers. Nothing reaches an outside service.
  await page.route(url => url.origin !== new URL(address).origin && !['data:', 'blob:'].includes(url.protocol), route => route.abort())
  await page.addInitScript(value => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', value)
  }, lang)
  try {
    await work(page)
    const wider = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    check(`${lang} ${width}px: no sideways scrolling`, wider <= 1, `(${wider}px too wide)`)
    check(`${lang} ${width}px: no script errors`, errors.length === 0, errors[0])
  } catch (error) {
    check(`${lang} ${width}px finished`, false, error.message.split('\n')[0])
  }
  await context.close()
}

for (const [lang, width] of [['ja', 1440], ['en', 1440], ['ja', 390]]) {
  await visit(open, { lang, width }, async page => {
    await page.goto(`${open}/`)
    await page.locator('h1').first().waitFor({ timeout: 15000 })
    check(`${lang} ${width}px: the first screen opens`, true)
    await page.goto(`${open}/?workspace=map`)
    await page.getByTestId('map').waitFor({ timeout: 15000 })
    await page.locator('canvas').first().waitFor({ timeout: 15000 })
    check(`${lang} ${width}px: the map opens`, true)
    await page.screenshot({ path: join(screens, `map-${lang}-${width}.png`) })
    // Each main screen downloads its own code on first use, so open every one of them.
    await page.getByTestId('open-progress-nav').click()
    await page.getByTestId('office-progress').waitFor({ timeout: 10000 }).then(() => check(`${lang} ${width}px: Progress opens`, true),
      () => check(`${lang} ${width}px: Progress opens`, false))
    await page.screenshot({ path: join(screens, `progress-${lang}-${width}.png`) })
  })
}
for (const lang of ['ja', 'en']) {
  await visit(closed, { lang, width: 1440 }, async page => {
    for (const path of ['/', '/?workspace=map', '/?login=wrong-code']) {
      await page.goto(closed + path)
      await page.locator('.login-card').waitFor({ timeout: 15000 })
      check(`${lang}: signed out, ${path} shows only the login screen`, await page.getByTestId('map').count() === 0)
    }
    await page.screenshot({ path: join(screens, `login-${lang}.png`) })
  })
}
await browser.close()
console.log(problems.length ? `${problems.length} of ${checks} checks failed: ${problems.join('; ')}` : `${checks} checks passed`)
process.exit(problems.length ? 1 : 0)
