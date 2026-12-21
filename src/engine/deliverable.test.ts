import { surveyForm } from './surveyForm'
import { describe, expect, it } from 'vitest'
import { lineString } from '@turf/turf'
import { text, type Evaluation, type Site } from '../types'
import { addressLots, importedAddress, sitePlace } from './addressLots'
import { deliverableRows, exportSurvey } from './deliverable'
import { nearestFrontage } from './frontage'
import { emptyRecord } from './inquiries'
import { rectangle, revisedSite } from './geometry'
import { createTestFit } from './layout'
import { DEFAULTS } from '../config'

const site: Site = {id:'parcel-rural', name:text('候補地','Parcel'), location:text('所在地未確認','Unknown locality'), polygon:rectangle([133,35],80,80)}
const evaluation: Evaluation = {score:0, completeness:0, hazardCompleteness:0, verdict:'unknown', areaM2:6400, evaluatedAt:'2026-12-07',
  categories:[], evidenceWarnings:[], knockouts:[], fit:createTestFit(site.polygon, DEFAULTS), nearest66:null, nearest154:null, nearestSupply:null, nearestLine:null, nearestDc:null}
const rows = deliverableRows(site, evaluation, {}, {}, 'ja')

describe('customer survey deliverable', () => {
  it('keeps the requested row order and labels', () => {
    expect(rows.map(r => r.no)).toEqual(Array.from({length:15}, (_,i) => i+1))
    expect(rows.map(r => r.label)).toEqual([
      '用途地域','都市計画施設の有無','農地の指定状況（農地法）','森林区域の指定の有無（森林法）',
      '特定都市河川浸水被害対策法に基づく流域の指定状況','盛土規制法（宅地造成等工事規制区域または特定盛土等規制区域）',
      '埋蔵文化財の指定の有無','その他景観・自然保護関係に関する自治体独自の規制','建蔽率・容積率・防火または準防火地域',
      '前面道路の幅員・種類','ハザードの状況','最寄り変電所の名称・本件地からの距離','最寄り鉄塔から本件地までの距離','通信の状況','水道・下水道・ガスの設備の敷設状況',
    ])
  })
  it('uses generic offices and avoids positive designations without evidence', () => {
    expect(rows.slice(0,9).every(r => r.status === 'ask')).toBe(true)
    expect(rows[0].askWho).toBe('市町村の都市計画担当')
    expect(rows.every(r => !r.askWho.includes('印西'))).toBe(true)
  })
  it('carries unverified active fault coverage into hazard row 11 and the submission form', () => {
    expect(rows[10].value).toContain('活断層：未収録 — 確認')
    expect(rows[10].status).toBe('ask')
    expect(surveyForm(rows, 'ja').rows[10][3]).toContain('活断層：未収録 — 確認')
  })
  it('includes the current reply text and date and ignores a pre-boundary reply', () => {
    const heritage = {...emptyRecord(),status:'answered' as const,appliesTo:[7],date:'2026-12-07',answer:'担当者に資料を提出済み'}
    expect(deliverableRows(site,evaluation,{heritage},{},'ja')[6]).toMatchObject({status:'answered',value:heritage.answer,date:heritage.date})
    expect(deliverableRows(site,evaluation,{heritage:{...heritage,beforeBoundary:true}},{},'ja')[6].status).toBe('ask')
  })
  it('exports the header and 15 single-line records with an Excel BOM', () => {
    const csv = exportSurvey(rows,'ja')
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    expect(csv.split('\r\n')).toHaveLength(16)
    expect(csv.split('\n')).toHaveLength(16)
    expect(exportSurvey(rows,'ja',false).split('\r\n')[0]).toBe('番号\t項目\t状況\t内容\t確認先\tデータ取得日／回答日\t備考')
  })
  it('separates lot suffixes and preserves the wording after boundary edits', () => {
    expect(addressLots('…字山田123番4 ほか2筆')).toEqual({addressText:'…字山田',lotText:'123番4 ほか2筆'})
    expect(addressLots('…12-1,12-2,13-1,13-2')).toEqual({addressText:'…',lotText:'12-1,12-2,13-1,13-2'})
    expect(addressLots('東京都千代田区丸の内')).toBeNull()
    const address = addressLots('…字山田123番4 ほか2筆')!
    expect(revisedSite({...site,...address},site)).toMatchObject(address)
  })
  it('computes distance to the boundary and leaves undocumented road codes unknown', () => {
    const cross = lineString([[132.999,35],[133.001,35]], {rnkWidth:42,rdCtg:42})
    expect(nearestFrontage(site,[cross])).toEqual({metres:0,width:undefined,category:undefined})
    const known = lineString(cross.geometry.coordinates, {rnkWidth:'3m未満',rdCtg:'国道'})
    expect(nearestFrontage(site,[known])?.width?.ja).toBe('3m未満')
  })
})

it('uses the exact substation for road distance, and never labels a line as a tower', () => {
  const asset = {id:'node/1',name:'node/1',registeredName:null,voltage:null,km:2,coordinates:[133,35]}
  const e: Evaluation = {...evaluation, nearestSupply:asset, nearestLine:asset, candidates:[
    {kind:'substation',candidateId:'node/2',km:3,roadKm:5,straight:[],road:null,crossings:null},
  ]}
  const survey = deliverableRows(site,e,{},{},'ja')
  expect(survey[11].value).toContain('名称の登録なし（OSM）')
  expect(survey[11].value).not.toContain('5.00')
  expect(survey[12].value).toContain('鉄塔の位置は未確認（OpenStreetMapに鉄塔データなし）')
  expect(deliverableRows(site,{...e,nearestTower:{...asset,km:.125}},{},{},'ja')[12].value).toBe('0.13 km')
})

it('reports a single available zoning limit and keeps the fire zone unresolved', () => {
  const limits = deliverableRows(site,{...evaluation,zoningLimits:{far:120}},{},{},'ja')[8]
  expect(limits.status).toBe('partial')
  expect(limits.value).toContain('容積率 120%')
  expect(limits.value).toContain('防火・準防火は要確認')
})

it('separates an OSM failure, an empty search and a partial GSI line distance', () => {
  const failed = {...evaluation, powerFailed:true, gsiFailed:true}
  const unavailable = deliverableRows(site, failed, {}, {}, 'ja')
  for (const row of unavailable.slice(11,13)) expect(row.value).toBe('データを取得できませんでした（再試行できます）')
  expect(unavailable[12].basis).toContain('地理院の送電線データを取得できませんでした')
  expect(rows[11].value).toBe('未確認')
  const partial = deliverableRows(site, {...failed, gsiFailed:false, gsiLineKm:1.24}, {}, {}, 'ja')[12]
  expect(partial).toMatchObject({status:'partial', source:'国土地理院', value:'送電線まで 約1.2 km（国土地理院の地図データ。鉄塔の位置データなし）'})
})

it('sanitizes the CSV filename and uses the Japan calendar date', async () => {
  const {surveyFilename} = await import('./deliverable')
  expect(surveyFilename(' 候補/地 ',new Date('2026-12-07T16:00:00Z'))).toBe('調査成果表_候補_地_20261208.csv')
})

it('uses only selected rows for each reply and preserves public evidence elsewhere', async () => {
  const {surveyForm} = await import('./surveyForm')
  const record = {...emptyRecord(),status:'answered' as const,answer:'確認済み',who:'記録した窓口',date:'2026-12-07'}
  const survey = deliverableRows(site,evaluation,{planning:{...record,appliesTo:[2,9]}},{},'ja')
  expect(survey.filter(r => r.status === 'answered').map(r => r.no)).toEqual([2,9])
  expect(survey[0].note).toBe('この項目への回答なし')
  expect(deliverableRows(site,evaluation,{planning:record},{},'ja').filter(r => r.status === 'answered').map(r => r.no)).toEqual([])
  expect(deliverableRows(site,evaluation,{planning:{...record,appliesTo:[]}},{},'ja').some(r => r.status === 'answered')).toBe(false)
  const form = surveyForm(survey.map(r => r.no === 1 ? {...r,status:'partial',date:'2026-12-06'} : r),'ja')
  expect(form.owner).toBe('')
  expect(form.columns).toEqual(['№','調査項目','該当','調査結果','根拠法令・条項','確認先（部署・担当者・電話）','取得日／回答日','確認方法','備考'])
  expect(form.rows.map(r => r[1])).toEqual(rows.map(r => r.label))
  expect(form.rows.every(r => r.length === 9)).toBe(true)
  expect(form.rows[0].slice(5,8)).toEqual(['公開データ（窓口未確認）','2026-12-06','HP・公開地図'])
  for (const i of [1,8]) expect(form.rows[i].slice(5,8)).toEqual([record.who,record.date,'窓口・電話'])
})

it('keeps frontage failure, a touching road and two substation classes distinct', () => {
  const nearest = {id:'node/1',name:'fixture A',voltage:22000,coordinates:[133,35],km:1.25}
  const nearest66 = {...nearest,id:'node/2',name:'fixture B',voltage:66000,km:2.5}
  const result = {...evaluation,nearestSupply:nearest,nearest66}
  const survey = deliverableRows(site,result,{}, {frontage:{metres:0}}, 'ja')
  expect(survey[9].value).toContain('敷地に接する道路あり')
  expect(survey[9].value).not.toContain('0 m')
  expect(deliverableRows(site,result,{},{},'en')[9].value).toBe('Check with the office')
  for (const value of ['fixture A','22 kV','直線 1.25 km','fixture B','66 kV','直線 2.50 km']) expect(survey[11].value).toContain(value)
})

it('exports literal user text and merged header cells in an Excel-compatible table', async () => {
  const {surveyWorkbook} = await import('./surveyForm')
  const html = surveyWorkbook([['用地調査票'],['自由記入','=1+2 <tag> & "note"']],'ja')
  expect(html).toContain('<th colspan="9">用地調査票</th>')
  expect(html).toContain('<td colspan="6">\'=1+2 &lt;tag&gt; &amp; "note"</td>')
  expect(html.charCodeAt(0)).toBe(0xfeff)
})

it('prefers feature lots and keeps filename hints provisional', () => {
  const file = 'site2_東町中原字南_4筆.geojson'
  expect(importedAddress(file,file)).toEqual({addressText:'東町中原字南',lotText:'4筆',addressFromFile:true})
  const parts = importedAddress('東町中原字南 12-1,12-2,13-1,13-2',file)
  expect(parts.lotText).toBe('12-1,12-2,13-1,13-2')
  for (const prefix of ['山川県東町','山川県北郡東町']) expect(sitePlace({...site,...parts,reverseLocality:prefix+'中原'},'ja')).toBe(prefix+'中原字南 '+parts.lotText)
})

it('leaves a failed frontage result and method empty, even with a nearby OSM road', async () => {
  const {surveyForm} = await import('./surveyForm')
  const nearestRoad = {id:'way/1',name:'',coordinates:[133,35],voltage:null,km:.1}
  const row = surveyForm(deliverableRows(site,{...evaluation,nearestRoad},{},{},'ja'),'ja').rows[9]
  expect([row[3],row[6],row[7],row[8]]).toEqual(['','','','公開データ取得できず・要確認'])
})

it('applies only explicitly answered and selected rows', () => {
  const record = {...emptyRecord(),answer:'確認済み',comparison:'matches' as const,appliesTo:[2]}
  for (const status of ['asked','answered'] as const) {
    const survey = deliverableRows(site,evaluation,{planning:{...record,status}},{},'ja')
    expect(survey.filter(r=>r.status === 'answered').map(r=>r.no)).toEqual(status === 'asked' ? [] : [2])
  }
})

it('names the method a reply came by: email when a reply email was received, else office or phone', async () => {
  const {surveyForm} = await import('./surveyForm')
  const record = {...emptyRecord(),status:'answered' as const,answer:'確認済み',appliesTo:[2]}
  const method = (r: typeof record) => surveyForm(deliverableRows(site,evaluation,{planning:r},{},'ja'),'ja').rows[1][7]
  expect(method(record)).toBe('窓口・電話')
  expect(method({...record,history:[{at:'2026-12-10T00:00:00Z',kind:'received',text:'office@example.invalid'}]})).toBe('メール')
  // Sending an email alone does not make the reply an email reply.
  expect(method({...record,mailThreadId:'t',history:[{at:'2026-12-09T00:00:00Z',kind:'email',text:'office@example.invalid'}]})).toBe('窓口・電話')
})

it('limits procedure findings to positive evidence and honors an office reply', async () => {
  const {procedureRows} = await import('./surveyForm')
  const farmland = {...evaluation,farmland:{state:'detected' as const,areaM2:50}}
  expect(procedureRows(rows,evaluation)).toEqual([])
  expect(procedureRows(rows,farmland).map(r=>r.no)).toEqual([3])
  const answers = rows.map(r=>r.no === 3 || r.no === 4 ? {...r,status:'answered' as const,value:r.no === 3 ? '申請は必要ありません。' : '許可が必要です。'} : r)
  expect(procedureRows(answers,farmland).map(r=>r.no)).toEqual([4])
})

it('retains the county only when supplied, including after reopening an older import', async () => {
  const {combinedAddressName,restoreImport} = await import('./addressLots')
  const file = 'site2_東町中原字南_4筆.geojson'
  const merged = combinedAddressName(['東町中原字南 12-1','東町中原字南 12-2'],file)
  expect(merged).toBe('東町中原字南 12-1,12-2')
  const stem = file.replace('.geojson','')
  const legacy = {...site,name:text(file,file),addressText:stem,lotText:'',boundaryBasis:text(file+' · 全1区画のうち1番','')}
  expect(restoreImport(legacy)).toMatchObject({addressText:'東町中原字南',lotText:'4筆',addressFromFile:true})
  expect(importedAddress('ignored', 'site2_東町中原字南 12-1 ほか2筆_4筆.kml').lotText).toBe('12-1 ほか2筆')
  expect(sitePlace({...site,addressText:'山川県東町中原',reverseLocality:'山川県北郡東町中原'},'ja')).toBe('山川県北郡東町中原')
})

it('uses the same entered result, contact, date, method and note for sheet output', async () => {
  const {sheetValues,sheetCellKey} = await import('./surveyForm')
  const base = ['1','用途地域','','','','','2026-12-07','HP・公開地図','']
  const methods = ['HP・公開地図','窓口・電話','現地']
  const edits = Object.fromEntries([[2,'1'],[5,'記録した担当'],[6,'2026-12-08'],[7,'1,2'],[8,'記録した備考']].map(([col,v])=>[sheetCellKey(0,Number(col)),String(v)]))
  expect(sheetValues(base,0,edits,['有','無'],methods)).toEqual(['1','用途地域','□有 ☑無','','','記録した担当','2026-12-08','窓口・電話 / 現地','記録した備考'])
  expect(sheetValues(base,1,edits,['有','無'],methods)[7]).toBe('HP・公開地図')
})

it('lets a newer reply replace a hand edit it changes, and keeps edits it does not touch', async () => {
  const {sheetValues,sheetCellKey} = await import('./surveyForm')
  const methods = ['HP・公開地図','窓口・電話','現地','メール']
  const key = (col:number) => sheetCellKey(0,col)
  // Edited over the first reply: office A on 12/08.
  const edits = {[key(5)]:'A課 山田',[key(5)+'@']:'A課',[key(6)]:'2026-12-09',[key(6)+'@']:'2026-12-08',[key(8)]:'メモ',[key(8)+'@']:''}
  const first = ['1','用途地域','','','','A課','2026-12-08','窓口・電話','']
  expect(sheetValues(first,0,edits,['有','無'],methods)).toEqual(['1','用途地域','□有 □無','','','A課 山田','2026-12-09','窓口・電話','メモ'])
  // A later reply by email from office B: its office, date and method show; the unrelated note stays.
  const newer = ['1','用途地域','','','','B課','2026-12-14','メール','']
  expect(sheetValues(newer,0,edits,['有','無'],methods)).toEqual(['1','用途地域','□有 □無','','','B課','2026-12-14','メール','メモ'])
})

it('keeps measured road distance in results and missing width in notes', () => {
  const road = deliverableRows(site,evaluation,{},{frontage:{metres:24}},'ja')[9]
  expect(road.value).toBe('最寄りの道路まで約24 m / 幅員・種別は未確認')
  expect(road.note).toBeUndefined()
})

it('carries the fill estimate, public method and source into the sheet until an office answers',async()=>{
  const {surveyForm} = await import('./surveyForm')
  const fill = {state:'1',shares:{'1':1,'2':0,'9':0},outsideShare:0,notices:[],dates:[],metres:42} as const
  const result = {...evaluation,fill:{...fill,notices:[],dates:[]}}
  const survey = deliverableRows(site,result,{},{},'ja')
  expect(survey[5]).toMatchObject({status:'estimate',inquiryId:'fill'})
  expect(survey[5].value).toContain('区域の境界まで約42 m。窓口で確認')
  const sheet = surveyForm(survey,'ja').rows[5]
  expect(sheet[7]).toBe('HP・公開地図')
  expect(sheet[8]).toMatch(/出典\[\d+\]/)
  const reply = {...emptyRecord(),status:'answered' as const,answer:'窓口の回答',appliesTo:[6]}
  expect(deliverableRows(site,result,{fill:reply},{},'ja')[5]).toMatchObject({status:'answered',value:reply.answer})
})

it('maps A55 zoning, limits and fire designation into both survey outputs',async()=>{
  const {planningData,planningSource}=await import('./planningData')
  const {surveyForm}=await import('./surveyForm')
  const planning=planningData(site.polygon,{type:'FeatureCollection',features:[
    {...site.polygon,properties:{t:'youto',YoutoName:'商業地域',FAR:'400',BCR:'80'}},
    {...site.polygon,properties:{t:'bouka',AreaType:'防火地域'}},
  ]})
  const rows=deliverableRows(site,{...evaluation,planning},{},{frontage:{metres:1}},'ja')
  expect(rows[0].value).toContain('商業地域（敷地の100%）')
  expect(rows[8].value).toContain('建蔽率 80% / 容積率 400%')
  expect(rows[8].value).toContain('防火地域')
  const sheet=surveyForm(rows,'ja')
  for (const i of [0,8]) {
    expect(sheet.rows[i][7]).toBe('HP・公開地図')
    expect(sheet.references).toContainEqual(expect.stringContaining(planningSource))
    expect(sheet.rows[i][8]).toMatch(/出典\[\d+\]/)
  }
  expect(sheet.rows[9][3]).toBe('最寄りの道路まで約1 m / 幅員・種別は未確認')
})

it('keeps approximate land-use rows open until the office replies',()=>{
  const e:Evaluation={...evaluation,landUse:{state:'ready',layers:{6:{share:.8,years:['2002'],names:[]},13:{share:1,years:['2013'],names:['公園名']}}}}
  const mapped=deliverableRows(site,e,{}, {},'ja')
  expect(mapped[2]).toMatchObject({status:'partial',inquiryId:'farmland'})
  expect(mapped[2].value).toContain('一部が農用地区域（敷地の約80%）')
  expect(mapped[7]).toMatchObject({status:'partial',inquiryId:'ordinance'})
  expect(mapped[7].value).toContain('公園名')
  const sheet=surveyForm(mapped,'ja')
  for (const i of [2,7]) {
    expect(sheet.rows[i][7]).toBe('HP・公開地図')
    expect(sheet.rows[i][8]).toMatch(/出典\[\d+\]/)
    expect(sheet.rows[i][8]).not.toContain('https:')
  }
  const farmland={...emptyRecord(),status:'answered' as const,appliesTo:[3],answer:'窓口の回答'}
  expect(deliverableRows(site,e,{farmland},{},'ja')[2]).toMatchObject({status:'answered',value:farmland.answer})
})

it('marks decisive mapped fill zones and keeps indicative boundaries and office replies unchecked',()=>{
  const base = {shares:{'1':1,'2':0,'9':0}, outsideShare:0, notices:[], dates:[], retrievedAt:'2026-12-07T16:00:00Z'}
  const fill = {state:'1' as const,...base}
  const reply = {...emptyRecord(),status:'answered' as const,answer:'受付済み',appliesTo:[6],date:'2026-12-09',who:'担当課'}
  const inside = deliverableRows(site,{...evaluation,fill},{},{},'ja')
  const sheet = surveyForm(inside,'ja')
  expect(sheet.rows[5].slice(5,8)).toEqual(['公開データ（窓口未確認）','2026-12-08','HP・公開地図'])
  expect(sheet.rows[5][2]).toBe('☑有 □無')
  expect(sheet.rows[5][8]).toBe('出典[1]')
  expect(sheet.references[0]).toContain(inside[5].links[0])
  const near = deliverableRows(site,{...evaluation,fill:{...fill,metres:12}},{},{},'ja')
  expect(surveyForm(near,'ja').rows[5][2]).toBe('□有 □無')
  const outside = deliverableRows(site,{...evaluation,fill:{...base,state:'outside',outsideShare:1,shares:{'1':0,'2':0,'9':0}}},{},{},'ja')
  expect(surveyForm(outside,'ja').rows[5][2]).toBe('□有 ☑無')
  const answered = deliverableRows(site,{...evaluation,fill},{fill:reply},{},'ja')
  const answeredRow = surveyForm(answered,'ja').rows[5]
  expect(answeredRow[2]).toBe('□有 □無')
  expect(answeredRow.slice(5,8)).toEqual(['担当課','2026-12-09','窓口・電話'])
})

it('keeps the GSI empty-search finding and identifies plant equipment in the two languages',()=>{
  const nearestSupply={id:'node/1',name:'架空町発電所',voltage:null,coordinates:[133,35],km:.07}
  const result={...evaluation,nearestSupply,powerFailed:true,gsiLineKm:null}
  for (const lang of ['ja','en'] as const) {
    const survey=deliverableRows(site,result,{},{},lang)
    expect(survey[11].value).toContain(lang==='ja'?'発電所構内の変電設備':'Substation on power plant grounds')
    expect(survey[11].value.match(/0\.07 km/g)).toHaveLength(1)
    expect(survey[12].value).toContain(lang==='ja'?'約5 km以内に送電線の表示がありません':'within about 5 km')
  }
})

it('treats a small planning overlap as boundary contact and retains the planning classification',async()=>{
  const {bboxPolygon}=await import('@turf/turf')
  const {planningData}=await import('./planningData')
  const {coverageWord}=await import('./screeningReport')
  const parcel=bboxPolygon([140,35,140.001,35.001])
  const zoning=(w:number,e:number,name:string)=>({...bboxPolygon([w,34.99,e,35.01]),properties:{t:'youto' as const,YoutoName:name}})
  const classification={...parcel,properties:{t:'senbiki' as const,AreaType:'市街化区域'}}
  const minor=zoning(139.99,140.00001,'工業地域')
  for (const full of [true,false]) {
    const planning=planningData(parcel,{type:'FeatureCollection',features:[minor,classification,...(full?[zoning(140.00001,140.01,'商業地域')]:[])]})
    const result={...evaluation,planning}
    const row=deliverableRows(site,result,{},{},'ja')[0]
    expect(row.classification).toContain('市街化区域')
    expect(row.value).not.toContain('工業地域')
    expect(row.value).toContain('境界に接しています')
    expect(coverageWord(row,result,'ja')).toBe(full?'':'区域外')
  }
})

it('explains missing national planning coverage separately from the mapped regional evidence',()=>{
  const result={...evaluation,planning:{state:'missing' as const},zoningNames:text('工業地域','Industrial'),zoningLimits:{far:200}}
  const survey=deliverableRows(site,result,{},{},'ja')
  for (const i of [0,8]) {
    expect(survey[i].value).toContain('都市計画決定情報に当該市町村の収録なし')
    expect(survey[i].value).not.toMatch(/A55|A29/)
  }
  expect(survey[8].value).toContain('防火・準防火地域は未確認')
})
