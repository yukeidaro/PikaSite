import { expect, test, type Page } from '@playwright/test'
import { display, sites } from './drawer'
import type { VoiceRequest } from '../src/engine/voiceCalls'
import type { MunicipalData } from '../src/types'

test.beforeEach(async ({ page }) => {
  // Never depend on or create sessions against the deployed voice provider.
  await page.route('https://pikasite-voice.fly.dev/**', route => route.fulfill({ json: { ok: false }, headers: { 'Access-Control-Allow-Origin': '*' } }))
})

async function openInquiries(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('sitecheck:external-services:v1', 'false')
    localStorage.setItem('sitecheck:language:v1', 'en')
  })
  await page.goto('/?workspace=map')
  await page.getByTestId('open-sites').click()
  await (await sites(page)).getByTestId('sample-inzai-upland').click()
  await page.getByTestId('open-inquiries').click()
  const fire = page.getByTestId('inquiry-fire')
  await expect(fire).toContainText('0476-46-9974')
  return fire
}

test('confirmed demo call polls a live transcript and is kept as a call record, not as an office reply', async ({ page }) => {
  const requests: VoiceRequest[] = []
  let health = 0, polls = 0, hangups = 0, answerAvailable = false
  const reply = { question_id: 'fire-1', answer: 'Demo participant requested a site outline.', matches_prediction: 'differs', note: 'Test fixture, not an office reply.' }
  const transcript = [{ speaker: 'office', text: 'Demo participant: please bring a site outline.', t: Date.now() }]
  await page.route('http://localhost:8787/**', async route => {
    const req = route.request(), path = new URL(req.url()).pathname
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (path === '/health') {
      health++
      return route.fulfill({ json: { ok: true }, headers })
    }
    if (path === '/calls' && req.method() === 'POST') {
      requests.push(req.postDataJSON())
      return route.fulfill({ status: 201, json: { callId: 'demo-call', officeJoinUrl: 'http://localhost:8787/office?room=mock' }, headers })
    }
    if (path === '/calls/demo-call/end' && req.method() === 'POST') {
      hangups++
      return route.fulfill({ json: {
        status: 'ended', transcript,
        answers: [reply],
        summary: 'Mock call summary.', next_steps: ['Prepare a site outline.'], error: null,
      }, headers })
    }
    if (path === '/calls/demo-call') {
      polls++
      return route.fulfill({ json: { status: 'in_progress', transcript, answers: answerAvailable ? [reply] : [], summary: '', next_steps: [], error: null }, headers })
    }
    return route.fulfill({ status: 404, headers })
  })
  const fire = await openInquiries(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await expect.poll(() => health).toBeGreaterThanOrEqual(2)
  const call = fire.getByRole('button', { name: 'Try the AI call (demo, no dialing)', exact: true })
  await call.click()
  let dialog = page.getByRole('dialog', { name: 'Start demo call' })
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await expect(dialog).toContainText('0476-46-9974')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(requests).toHaveLength(0)
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await call.click()
  await dialog.getByRole('button', { name: 'Start demo call', exact: true }).click()
  dialog = page.getByRole('dialog', { name: 'AI agent call (demo)', exact: true })
  await expect(dialog).toContainText('No real office is called.')
  await expect(dialog.getByTestId('voice-transcript')).toContainText(transcript[0].text)
  const mapUpdate = page.getByTestId('inquiry-map-update')
  await expect(mapUpdate).toHaveAttribute('data-state', 'listening')
  await expect(mapUpdate).toContainText('3 still open')
  await dialog.getByText('Answer details & changes').click()
  await expect(dialog.getByTestId('inquiry-update')).toContainText('Learning from the call')
  await expect(dialog.getByTestId('inquiry-update')).toContainText('3 still open')
  await page.screenshot({ path: 'test-results/map-call-before.png' })
  answerAvailable = true
  await expect(dialog.getByTestId('inquiry-update')).toContainText('1 Changed')
  await expect(dialog.getByTestId('inquiry-update')).not.toContainText('Saved as a call record')
  await expect(mapUpdate).toContainText(reply.answer)
  await expect(mapUpdate).not.toHaveClass(/is-saved/)
  await expect(page.locator('.inquiry-parcel-glow')).toHaveAttribute('d', /^M/)
  await page.screenshot({ path: 'test-results/map-call-live.png' })
  await dialog.getByRole('button', { name: 'Copy office join link' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe('http://localhost:8787/office?room=mock')
  await expect.poll(() => polls).toBeGreaterThanOrEqual(2)
  expect(requests).toHaveLength(1)
  expect(requests[0]).toMatchObject({ office: '印西地区消防組合消防本部', division: '予防課 建築設備係', language: 'en' })
  expect(requests[0].site.parcel_area_m2).toBeGreaterThan(0)
  expect(requests[0].questions.map(q => q.id)).toEqual(['fire-1', 'fire-2', 'fire-3'])
  await dialog.getByRole('button', { name: 'Hang up' }).click()
  await expect(dialog).toContainText('Mock call summary.')
  const visual = dialog.getByTestId('inquiry-update')
  await expect(visual).toContainText('Demo call recorded')
  await expect(visual).toContainText('Saved as a call record')
  await expect(visual).toContainText('1 Changed')
  await expect(visual).toContainText('2 still open')
  await expect(visual.getByTestId('information-update-fire-1').locator('.inquiry-update-before')).toContainText(requests[0].questions[0].prediction!)
  await expect(visual.getByTestId('information-update-fire-1').locator('.inquiry-update-after')).toContainText('Demo participant requested a site outline.')
  await expect(visual.getByTestId('information-update-fire-2')).toContainText('Previous information is unchanged.')
  await expect(mapUpdate).toHaveAttribute('data-state', 'saved')
  await expect(mapUpdate).toHaveClass(/is-saved/)
  await page.screenshot({ path: 'test-results/map-call-saved.png' })
  await visual.screenshot({ path: 'test-results/call-information-update.png' })
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(visual).toBeVisible()
  expect(await visual.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await visual.evaluate(element => element.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: 'test-results/call-information-update-mobile.png' })
  await expect(mapUpdate).toBeVisible()
  await expect.poll(async () => {
    const pinBox = (await page.getByTestId('inquiry-map-pin').locator('.inquiry-site-pulse').boundingBox())!
    const dockBox = (await dialog.boundingBox())!
    return pinBox.y + pinBox.height - dockBox.y
  }).toBeLessThan(0)
  await page.screenshot({ path: 'test-results/map-call-mobile.png' })
  await page.setViewportSize(viewport)
  expect(hangups).toBe(1)
  await dialog.getByRole('button', { name: 'View the call record' }).click()
  // A demo call never answers the inquiry.
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await expect(mapUpdate).toHaveAttribute('data-state', 'saved')
  await expect(fire.getByTestId('inquiry-update')).toContainText('2 still open')
  await expect(fire.getByTestId('information-update-fire-1').locator('.inquiry-update-before')).toContainText(requests[0].questions[0].prediction!)
  await expect(fire).toContainText('Demo participant requested a site outline')
  await expect(fire.getByText('Confirmed by recorded answer', { exact: true })).toHaveCount(0)
  await expect(fire).toContainText('not a real office reply')
  // Replies now update the working site; explicit Save candidate owns shortlist failure/retry.
  await page.evaluate(() => {
    const set = Storage.prototype.setItem
    Storage.prototype.setItem = function (key, value) {
      if (key === 'sitecheck:shortlist:v1') {
        Storage.prototype.setItem = set
        throw new DOMException('Test storage capacity', 'QuotaExceededError')
      }
      return set.call(this, key, value)
    }
  })
  const save = page.getByRole('button', { name: 'Save candidate', exact: true })
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Could not save.' })).toBeVisible()
  expect(await page.evaluate(() => localStorage.getItem('sitecheck:shortlist:v1'))).toBeNull()
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await save.click()
  await expect(page.getByRole('status').filter({ hasText: 'Candidate saved to shortlist' })).toBeVisible()
  await expect(page.getByRole('status').filter({ hasText: 'Could not save.' })).toHaveCount(0)
  await page.reload()
  await page.getByTestId('open-sites').click()
  await page.locator('.saved-list button').first().click()
  await page.getByTestId('open-inquiries').click()
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await expect(mapUpdate).toHaveAttribute('data-state', 'saved')
  await expect(fire.getByTestId('inquiry-update')).toContainText('2 still open')
  await expect(fire.getByTestId('information-update-fire-1').locator('.inquiry-update-before')).toContainText(requests[0].questions[0].prediction!)
  const pinBefore = await page.getByTestId('inquiry-map-pin').getAttribute('style')
  const mapBox = await page.getByTestId('map').boundingBox()
  await page.mouse.move(mapBox!.x + mapBox!.width * .8, mapBox!.y + mapBox!.height * .6)
  await page.mouse.down()
  await page.mouse.move(mapBox!.x + mapBox!.width * .8 + 45, mapBox!.y + mapBox!.height * .6 + 30, { steps: 8 })
  await page.mouse.up()
  await expect(page.getByTestId('inquiry-map-pin')).not.toHaveAttribute('style', pinBefore!)
  const storedBeforeReplay = await page.evaluate(() => localStorage.getItem('sitecheck:shortlist:v1'))
  await mapUpdate.getByRole('button', { name: 'Replay map update' }).click()
  await expect(mapUpdate).toHaveAttribute('data-state', 'replay')
  await expect(mapUpdate).toContainText('3 still open')
  await expect(mapUpdate).toContainText(reply.answer)
  await expect(mapUpdate).toHaveAttribute('data-state', 'saved')
  expect(await page.evaluate(() => localStorage.getItem('sitecheck:shortlist:v1'))).toBe(storedBeforeReplay)
  await expect(page.getByRole('search')).toBeHidden()
  await mapUpdate.getByRole('button', { name: 'Hide map update' }).click()
  await expect(page.getByRole('search')).toBeVisible()
  await (await display(page)).getByRole('button', { name: 'Call update on map' }).click()
  await page.getByRole('button', { name: 'Display', exact: true }).click()
  await expect(mapUpdate).toHaveAttribute('data-state', 'saved')
  await expect(page.getByRole('search')).toBeHidden()
  const stored = await page.evaluate(() => localStorage.getItem('sitecheck:shortlist:v1'))
  expect(stored).toContain('Mock call summary.')
  expect(stored).toContain('"comparison":"differs"')
  expect(stored).not.toContain('officeJoinUrl')
  await page.getByRole('button', { name: 'Switch to Japanese' }).click()
  await expect(fire.getByTestId('inquiry-update')).toContainText('デモ通話を記録しました')
  await expect(fire.getByTestId('inquiry-update')).toContainText('2 未確認')
})

test('unavailable voice never dials the office; packets print to one A4 page and manual tags reach the report', async ({ page }) => {
  await page.route('http://localhost:8787/health', route => route.fulfill({ status: 503, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => document.addEventListener('click', event => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href^="tel:"]') : null
    if (anchor) {
      event.preventDefault()
      sessionStorage.setItem('observed-handoff', anchor.getAttribute('href') ?? '')
    }
  }, true))
  const fire = await openInquiries(page)
  await expect(fire).toContainText('Contact as printed in')
  await expect(fire).toContainText('2026-12-05')
  await expect(fire.getByRole('button', { name: 'Email', exact: true })).toHaveCount(0)
  await expect(fire.getByRole('link', { name: 'Check the official page for an email address' })).toBeVisible()
  await fire.getByText('Details for reference', { exact: true }).click()
  await fire.getByText('General rules as quoted', { exact: true }).click()
  await expect(fire).toContainText('(retrieved 2026-12-05) — confirm with the office')
  await expect(fire).not.toContainText('does not apply')

  await expect(fire.getByRole('button', { name: 'Try the AI call (demo, no dialing)' })).toBeDisabled()
  await expect(fire.getByRole('button', { name: 'Copy phone number' })).toBeEnabled()
  await expect(page.locator('a[href^="tel:"]')).toHaveCount(0)
  expect(await page.evaluate(() => sessionStorage.getItem('observed-handoff'))).toBeNull()
  await fire.getByRole('button', { name: 'Record reply' }).click()
  await fire.getByTestId('inquiry-status-fire').selectOption('answered')
  const completed = 'Practitioner demo entry: ask about review of the battery grouping.'
  await fire.getByTestId('inquiry-answer-fire').fill(completed)
  await expect(fire.getByText('Confirmed by recorded answer', { exact: true })).toHaveCount(0)
  // The comparison with public data is optional: a reply saves without it.
  await fire.getByRole('button', { name: 'Save reply' }).click()
  await expect(fire.locator('.reply-status')).toHaveText('Answered')
  await fire.getByRole('button', { name: 'Record reply' }).click()
  await fire.getByLabel('Comparison with public data (optional)').selectOption('new_info')
  await fire.getByRole('button', { name: 'Save reply' }).click()
  await expect(fire.locator('.reply-status')).toHaveText('Answered')
  await expect(fire.getByText('Confirmed by recorded answer', { exact: true })).toBeVisible()
  await page.locator('.panel-actions').getByRole('button', { name: 'Open report', exact: true }).click()
  const appendix = page.locator('.inquiry-appendix')
  await expect(appendix).toContainText('Public-data predictions and screening context')
  await expect(appendix).toContainText('New information not in the app')
  await expect(appendix).toContainText('Confirmed by recorded answer')
  await appendix.getByText('Regulatory sources — Inzai City', { exact: true }).click()
  await expect(appendix.getByRole('link', { name: 'verification-fire.md' })).toBeVisible()
  await expect(appendix.getByRole('link', { name: 'verification-development.md' })).toBeVisible()
  await expect(appendix.getByRole('link', { name: 'verification-utilities.md' })).toBeVisible()
  const report = await page.pdf({ preferCSSPageSize: true })
  expect(report.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length).toBeGreaterThanOrEqual(await page.locator('.report-document > .report-page').count())
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).click()

  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const utility = page.getByTestId('inquiry-utility')
  await utility.locator('summary').first().click()
  await utility.getByRole('button', { name: 'Packet', exact: true }).click()
  const packet = page.getByRole('dialog', { name: 'Stakeholder packet preview' })
  await packet.getByLabel('Requested energization date').fill('2028-04-01')
  await expect(packet).toContainText('2028-04-01')
  await expect(packet).toContainText('OpenStreetMap candidates only')
  await expect(packet).not.toContainText('battery separation')
  await packet.getByRole('button', { name: 'Copy packet' }).click()
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain('Requested energization date: 2028-04-01')
  await page.emulateMedia({ media: 'print' })
  await expect(packet.getByText('PikaSite stakeholder packet', { exact: true })).toBeVisible()
  const utilityPdf = await page.pdf({ preferCSSPageSize: true })
  expect(utilityPdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
  await page.emulateMedia({ media: null })
  await packet.getByRole('button', { name: 'Close', exact: true }).click()
  await page.getByRole('button', { name: 'Switch to Japanese' }).click()
  await fire.getByRole('button', { name: '窓口別資料', exact: true }).click()
  const jaPacket = page.getByRole('dialog', { name: '窓口別資料のプレビュー' })
  await expect(jaPacket.getByRole('img', { name: '敷地・設備の概念配置図' })).toBeVisible()
  await expect(jaPacket).toContainText('事前相談用・未送信')
  await page.emulateMedia({ media: 'print' })
  await expect(jaPacket.getByRole('img', { name: '敷地・設備の概念配置図' })).toBeVisible()
  const firePdf = await page.pdf({ preferCSSPageSize: true })
  expect(firePdf.toString('latin1').match(/\/Type\s*\/Page\b/g)).toHaveLength(1)
})

test('email confirmation shows and hands off the complete unsent draft when a sourced address is available', async ({ page }) => {
  const reservedFixture = ['not-an-office', 'example.invalid'].join('@')
  await page.route('**/data/municipal/inzai.json', async route => {
    const response = await route.fetch()
    const json: MunicipalData = await response.json()
    const office = json.offices.find(office => office.id === 'fire-0')!
    office.email = reservedFixture
    office.sources[0].quotes.push(reservedFixture)
    await route.fulfill({ response, json })
  })
  await page.route('http://localhost:8787/health', route => route.abort())
  await page.addInitScript(() => document.addEventListener('click', event => {
    const anchor = event.target instanceof Element ? event.target.closest('a[href^="mailto:"]') : null
    if (anchor) {
      event.preventDefault()
      sessionStorage.setItem('observed-email', anchor.getAttribute('href') ?? '')
    }
  }, true))
  const fire = await openInquiries(page)
  const email = fire.getByRole('button', { name: 'Email', exact: true })
  await email.click()
  const dialog = page.getByRole('dialog', { name: `Prepare an email to ${reservedFixture}?` })
  await expect(dialog.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused()
  await expect(dialog).toContainText('PikaSite stakeholder packet')
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click()
  expect(await page.evaluate(() => sessionStorage.getItem('observed-email'))).toBeNull()
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await email.click()
  await dialog.getByRole('link', { name: 'Open mail app' }).click()
  const observed = new URL((await page.evaluate(() => sessionStorage.getItem('observed-email')))!)
  expect(observed.protocol).toBe('mailto:')
  expect(observed.pathname).toBe(reservedFixture)
  expect(observed.searchParams.get('subject')).toContain('Fire preliminary check')
  expect(observed.searchParams.get('body')).toContain('Questions for the office:')
  // A mailto link only opens a draft. It cannot verify an external send.
  await expect(fire.locator('.reply-status')).toHaveText('Not asked')
  await email.click()
  await expect(page.getByRole('dialog').getByLabel('To',{exact:true})).toHaveValue(reservedFixture)
})
