import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { expect, test } from '@playwright/test'

const directory = process.env.CORRIDOR_EXPORT_DIR
test.skip(!directory, 'Set CORRIDOR_EXPORT_DIR to write the corridor evidence files.')
test.describe.configure({ mode: 'parallel', timeout: 600_000 })

for (const [city, lines] of Object.entries({ hamamatsu: ['shinkansen', 'main'], shizuoka: ['shinkansen', 'main'], nagoya: ['shinkansen', 'main', 'chuo'] })) {
  for (const line of lines) for (const stretch of ['station', 'regional']) {
    test(`${city} ${line} ${stretch}: export ranked public evidence`, async ({ page }) => {
      const out = resolve(directory!)
      await mkdir(out, { recursive: true })
      const prefix = `${city}-${line}-${stretch}`
      await page.addInitScript(() => {
        localStorage.setItem('sitecheck:external-services:v1', 'false')
        localStorage.setItem('sitecheck:language:v1', 'ja')
      })
      await page.goto('/?workspace=map')
      await page.getByRole('button', { name: '沿線スキャン', exact: true }).click()
      const panel = page.getByRole('complementary', { name: '沿線スキャン' })
      await panel.getByLabel('駅・地域').selectOption(city)
      await panel.getByLabel('路線').selectOption(line)
      await panel.getByLabel('対象区間').selectOption(stretch)
      await panel.getByLabel('線路の片側幅（m）').fill('1000')
      const start = Date.now()
      await panel.getByRole('button', { name: 'スキャンする' }).click()
      const results = panel.getByTestId('corridor-results')
      await expect(results).toBeVisible({ timeout: 240_000 })
      const scanDownload = page.waitForEvent('download')
      await results.getByRole('button', { name: 'JSON', exact: true }).click()
      const scan = JSON.parse(await readFile(await (await scanDownload).path(), 'utf8'))
      const expected = { city, track: line, regional: stretch === 'regional', width_m_each_side: 1000, candidate_mode: 'open' }
      expect(scan.metadata).toMatchObject(expected)
      console.log(`${prefix}: scan ${Date.now() - start} ms · unclassified ${scan.metadata.missing_fraction} · flood unclassified ${scan.metadata.flood_missing_fraction}`)
      const count = await results.getByTestId('corridor-candidate').count()
      if (count > 0) {
        const begun = Date.now()
        const assess = results.getByRole('button', { name: '上位候補を評価' })
        await assess.click()
        await expect(assess).toBeVisible({ timeout: 450_000 })
        await expect(results.getByRole('button', { name: '上位をまとめて出力' })).toBeEnabled()
        console.log(`${prefix}: assessment ${Date.now() - begun} ms · ${await results.getByTestId('corridor-progress').textContent()}`)
      }
      for (const [label, ext] of [['CSV', 'csv'], ['GeoJSON', 'geojson'], ['JSON', 'json'], ...(count ? [['上位をまとめて出力', 'html']] : [])]) {
        const download = page.waitForEvent('download')
        await results.getByRole('button', { name: label, exact: true }).click()
        await (await download).saveAs(join(out, `${prefix}.${ext}`))
      }
      const value = JSON.parse(await readFile(join(out, `${prefix}.json`), 'utf8'))
      expect(value.metadata).toMatchObject(expected)
      expect(value.metadata.assessment_errors).toEqual([])
      for (const candidate of value.candidates) {
        if (candidate.constrained) expect(candidate.constraints.length).toBeGreaterThan(0)
        if (candidate.traction_substation_osm_id) expect(candidate.substation_osm_id).not.toBe(candidate.traction_substation_osm_id)
        if (candidate.power !== null) {
          expect(candidate.substation_osm_id).toBe(candidate.power.assetId)
          expect(candidate.substation_m).toBe(candidate.power.straightKm === null ? null : candidate.power.straightKm * 1000)
        }
      }
      if (count) {
        expect(value.candidates[0]).toMatchObject({ proposal_rank: 1, owner_checked: false, open_land_type: expect.any(String) })
        expect(value.candidates.filter((candidate: { proposal_rank: number | null }) => candidate.proposal_rank !== null)).toHaveLength(Math.min(count, 15))
        const document = await readFile(join(out, `${prefix}.html`), 'utf8')
        expect(document).toContain('未確認事項')
        expect(document).toMatch(/@page\s*{\s*size:\s*A4/)
      }
      if (city === 'hamamatsu' && line === 'shinkansen' && stretch === 'station' && count) {
        const screenshot = process.env.CORRIDOR_SCREENSHOTS
        if (screenshot) {
          const name = process.env.CORRIDOR_ARTIFACT_PREFIX ?? 'J'
          const ranking = results.getByText('順位の根拠', { exact: true }).first()
          const group = ranking.locator('xpath=ancestor::details[@data-cluster]')
          if (await group.count()) await group.locator('summary').first().click()
          await ranking.click()
          await page.screenshot({ path: join(screenshot, `${name}-ranked.png`) })
          const print = await page.context().newPage()
          await print.setContent(await readFile(join(out, `${prefix}.html`), 'utf8'))
          await print.locator('article').nth(1).screenshot({ path: join(screenshot, `${name}-sheet.png`) })
          await print.emulateMedia({ media: 'print' })
          expect(await print.locator('article').first().evaluate(el => getComputedStyle(el).breakAfter)).toBe('page')
          const pdf = await print.pdf({ preferCSSPageSize: true, printBackground: true })
          const rawPdf = pdf.toString('latin1')
          expect(rawPdf).toMatch(/\/MediaBox \[0 0 59[45](?:\.\d+)? 84[12](?:\.\d+)?\]/)
          expect(rawPdf.match(/\/Type \/Page\b/g)).toHaveLength(await print.locator('article').count())
          await writeFile(join(out, `${prefix}.pdf`), pdf)
          await print.close()
        }
        await page.getByRole('button', { name: '英語に切り替え' }).click()
        const download = page.waitForEvent('download')
        await page.getByTestId('corridor-results').getByRole('button', { name: 'Export ranked sheets' }).click()
        await writeFile(join(out, `${prefix}.en.html`), await readFile(await (await download).path()))
      }
    })
  }
}
