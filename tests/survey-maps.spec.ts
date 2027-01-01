import { expect, test, type Page } from '@playwright/test'
import { serveBasemap } from './basemap'

test.beforeEach(async ({page})=>{
  await page.route('https://**/*',route=>route.abort())
  await page.addInitScript(()=>{
    localStorage.setItem('sitecheck:external-services:v1','false')
    localStorage.setItem('sitecheck:language:v1','ja')
  })
})

const button=(page:Page,name:string)=>page.getByRole('button',{name,exact:true})
test('survey maps workflow finds the four Itano lots with external data off and flags incomplete searches',async({page})=>{
  const remote:string[]=[]
  page.on('request',request=>{if(/msearch\.gsi|habs\.rad/.test(request.url()))remote.push(request.url())})
  await page.goto('/?workspace=map')
  const input=page.locator('.address-search input')
  const panel=page.locator('.registry-panel')
  const numbers=['84-1','84-2','85-1','85-2']
  await input.fill('徳島県板野郡板野町大寺字郡頭'+numbers.join('、'))
  await input.press('Enter')
  const checked=panel.locator('label:has(input:checked)')
  await expect(checked).toHaveCount(4)
  for(const [i,n] of numbers.entries()) await expect(checked.nth(i)).toContainText('字郡頭 '+n)
  await expect(panel.locator('fieldset')).toHaveCount(1)
  await expect(panel).not.toContainText('未確認')
  await panel.getByLabel('地番（複数可・カンマ区切り）').fill('84-1,9999999')
  await panel.getByRole('button',{name:'地番で区画を探す'}).click()
  await expect(panel).toContainText('9999999 · 未確認')
  await expect(checked).toHaveCount(1)
  await expect(panel).not.toContainText('見つかりませんでした')
  await button(page,'この区画で評価する').click()
  await button(page,'調査成果表・用地調査票').click()
  await button(page,'根拠図').click()
  const location=page.locator('.evidence-map')
  await expect(location.locator('header')).toContainText('字郡頭 84-1')
  await expect(location).not.toContainText('9999999')
  // No detailed basemap is published, so without external services the map says so and cannot be printed.
  await expect(location).toContainText('斜線')
  await expect(button(page,'この図を印刷')).toBeDisabled()
  expect(remote).toEqual([])
})

async function openSheet(page:Page) {
  await serveBasemap(page)
  await page.addInitScript(()=>localStorage.setItem('sitecheck:external-services:v1','true'))
  await page.goto('/?workspace=map&site=inzai-kaguro')
  await button(page,'調査成果表・用地調査票').click()
  await expect(page.locator('.survey-sheet')).toBeVisible()
}

test('survey maps handle a failed forest cell, retry, and keep the same parcel at every layer',async({page})=>{
  let fail=true
  await page.route('**/data/forest/12/*.bin',route=>fail?route.fulfill({status:503}):route.continue())
  await openSheet(page)
  const forest=page.locator('.survey-row').nth(3)
  await expect(forest).toContainText('森林図を取得できませんでした')
  await forest.locator('summary').click()
  await forest.getByRole('button',{name:'根拠図で照合'}).click()
  const sheet=page.locator('.evidence-map')
  await expect(sheet.locator('h1')).toContainText('森林')
  await expect(button(page,'この図を印刷')).toBeDisabled()
  fail=false
  await sheet.getByRole('button',{name:'再試行'}).click()
  await expect(sheet).toContainText('2015年度版の概略図')
  await expect(button(page,'この図を印刷')).toBeEnabled()
  await expect(sheet.locator('.evidence-legend')).not.toContainText('民有林')
  const frame=sheet.locator('.evidence-frame')
  const outline=async()=>sheet.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>{
    const data=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data
    const boundary=[]
    for(let i=0;i<data.length;i+=4) if(data[i]===225 && data[i+1]===29 && data[i+2]===72) boundary.push(i)
    return [boundary.length,boundary[0],boundary.at(-1)]
  })
  const pixels=await outline()
  expect(pixels[0]).toBeGreaterThan(500)
  for(const name of ['位置図','用途地域','農地','ハザード']){
    await button(page,name).click()
    await expect(frame).toHaveAttribute('aria-busy','false')
    expect(await outline()).toEqual(pixels)
    if(name==='農地') await expect(sheet).toContainText('境界付近・要確認')
  }
  await expect(sheet).not.toContainText('想定区域外')
  await page.getByLabel('災害の種類').selectOption('steep')
  await expect(sheet.locator('h1')).toContainText('急傾斜地の崩壊')
  await button(page,'周辺も見る').click()
  await expect(frame).toHaveAttribute('aria-busy','false')
  expect((await outline())[0]).toBeLessThan(pixels[0]!)
})

test('survey maps append one printable page without changing saved attachment selections',async({page},info)=>{
  await openSheet(page)
  await button(page,'用地調査票（提出用）').click()
  const print=button(page,'印刷')
  await expect(print).toBeEnabled()
  const pages=async(name:string)=>{
    const pdf=await page.pdf({path:info.outputPath(name+'.pdf'),format:'A4',preferCSSPageSize:true,printBackground:true})
    return pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)!.length
  }
  const count=await pages('sheet')
  const location=page.getByRole('checkbox',{name:'位置図',exact:true})
  await expect(location).not.toBeChecked()
  await page.getByLabel('印刷に位置図を添付').check()
  await expect(location).toBeChecked()
  await expect(print).toBeEnabled()
  await expect(page.locator('#location-sheet canvas')).toBeVisible()
  expect(await pages('sheet-with-map')).toBe(count+1)
  await page.getByLabel('印刷に位置図を添付').uncheck()
  await expect(location).not.toBeChecked()
  await expect(page.locator('#location-sheet')).toHaveCount(0)
})

test('survey maps workflow copies only the edited inquiry body for web forms',async({page,context})=>{
  await context.grantPermissions(['clipboard-read','clipboard-write'])
  await openSheet(page)
  await button(page,'窓口への問い合わせメール').click()
  const first=page.locator('.office-mail-item').first()
  await first.locator('details summary').first().click()
  await first.locator('textarea').fill('対象地の指定について確認させてください。')
  await first.getByRole('button',{name:'問い合わせフォーム用に本文をコピー'}).click()
  expect(await page.evaluate(()=>navigator.clipboard.readText())).toBe('対象地の指定について確認させてください。')
})

test('survey maps show the parcel map inside the farmland row and save a captioned image',async({page})=>{
  await openSheet(page)
  const farm=page.locator('.survey-row').nth(2)
  await farm.locator('summary').click()
  const thumb=farm.locator('.evidence-thumb')
  await expect(thumb.locator('.evidence-frame')).toHaveAttribute('aria-busy','false')
  await expect(thumb).toContainText('対象地')
  await expect(thumb).toContainText('取得日')
  const outline=await thumb.locator('canvas').evaluate((canvas:HTMLCanvasElement)=>{
    const data=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data
    let n=0
    for(let i=0;i<data.length;i+=4) if(data[i]===225 && data[i+1]===29 && data[i+2]===72) n++
    return n
  })
  expect(outline).toBeGreaterThan(500)
  // Closing the row removes the map so a long table does not keep drawing every layer.
  await farm.locator('summary').click()
  await expect(thumb).toHaveCount(0)
  await farm.locator('summary').click()
  await farm.getByRole('button',{name:'根拠図で照合'}).click()
  const sheet=page.locator('.evidence-map')
  await expect(sheet.locator('.evidence-frame')).toHaveAttribute('aria-busy','false')
  const [download]=await Promise.all([page.waitForEvent('download'),button(page,'画像で保存').click()])
  const file=await download.path()
  const {readFileSync}=await import('node:fs')
  const png=readFileSync(file)
  expect(png.subarray(1,4).toString()).toBe('PNG')
  // The caption is drawn below the 1000×550 map, so the image is taller than the map alone.
  expect(png.readUInt32BE(16)).toBe(1000)
  expect(png.readUInt32BE(20)).toBeGreaterThan(650)
})
