import { describe, expect, it } from 'vitest'
import { DOMParser } from '@xmldom/xmldom'
import { strFromU8, unzipSync } from 'fflate'
import { text, type Evaluation, type Site } from '../types'
import { deliverableRows, surveyFilename, type SurveyRow } from './deliverable'
import { coverageWord, scope, screeningReferences, screeningReport } from './screeningReport'
import { screeningDocx } from './screeningDocx'

const site = {id:'fiction',name:text('架空町','Fictional town'),location:text('架空町','Fictional town'),lotText:'412-3'} as Site
const evaluation = {categories:[],areaM2:1234.5} as unknown as Evaluation
const rows = deliverableRows(site,evaluation,{},{},'ja')
function word(no:number, evidence:unknown,patch:Partial<SurveyRow>={}) {
  return coverageWord({...rows[no-1],status:'partial',...patch},{...evaluation,...evidence as Partial<Evaluation>},'ja')
}
describe('screening report',()=>{
  it('requires zone evidence and respects boundary uncertainty and office status',()=>{
    const planning = (outside:number,metres?:number)=>({planning:{state:'ready',layers:{youto:{present:true,outside,metres}}}})
    expect(word(1,planning(.62))).toBe('一部該当（敷地の約38%）')
    expect(word(1,planning(0))).toBe('') // zone names and shares carry the answer
    expect(word(1,planning(1))).toBe('区域外')
    expect(word(1,planning(.62,0))).toContain('38%')
    expect(word(1,planning(1,0))).toBe('未確認')
    expect(word(1,planning(.62,2))).toBe('未確認')
    expect(word(6,{fill:{shares:{'1':1},outsideShare:0,metres:52}})).toBe('全域該当')
    expect(word(6,{fill:{shares:{},outsideShare:1,metres:30}})).toBe('区域外')
    expect(word(1,planning(0),{status:'ask',applies:true})).toBe('未確認')
    expect(word(6,{fill:{shares:{'9':0},outsideShare:.62}})).toContain('38%')
    expect(word(6,{fill:{shares:{'9':.1},outsideShare:0}})).toBe('未確認')
    expect(word(3,{landUse:{state:'ready',layers:{6:{share:.38}}}})).toBe('一部該当（敷地の約38%） · 農用地区域')
    for (const no of [10,12,13,14,15]) expect(word(no,{})).toBe('')
  })
  it('does not treat the fraction checked as the affected area or add overlapping hazard shares',()=>{
    const hazards = (shares:number[],knownFraction=1)=>({categories:[{metrics:['flood','surge','tsunami','debris','steep','landslip'].map((id,i)=>({id,knownFraction,affectedFraction:shares[i]??0,knownVerdict:shares[i]?'caution':'pass'}))}]})
    expect(word(11,hazards([],1))).toBe('区域外')
    expect(word(11,hazards([.38]))).toContain('38%')
    expect(word(11,hazards([.38,.22]))).toBe('一部該当（洪水・敷地の約38%）')
    expect(word(11,hazards([.7,.7]),{applies:true})).toContain('70%')
    expect(word(11,hazards([.38],.8))).toContain('38%')
    expect(word(11,hazards([1]))).toBe('全域該当（洪水）')
  })
  it('groups repeated references by title, URL and JST day with distinct citing items',()=>{
    const ref = {title:'架空資料',url:'https://example.org/map',date:'2026-12-09T16:00:00Z'}
    const refs = screeningReferences([{...rows[0],sourceRefs:[ref,ref]},{...rows[5],sourceRefs:[{...ref,date:'2026-12-10'}, {...ref,date:'2026-12-11'}]}])
    expect(refs).toEqual([['1','架空資料 · https://example.org/map · 2026年12月10日','01, 06'],['2','架空資料 · https://example.org/map · 2026年12月11日','06']])
  })
  it('packages parseable Word parts with three survey tables, all 15 items and exact scope paragraphs',()=>{
    expect(surveyFilename('架空町',new Date('2026-12-09T16:00:00Z'),'docx')).toBe('初期スクリーニング報告書_架空町_20261210.docx')
    const blocks = screeningReport(site,evaluation,rows,{recipient:'A & B',project:'<架空>\n町\u0001',number:''},'ja',new Date('2026-12-09T16:00:00Z'))
    const parts = unzipSync(screeningDocx(blocks))
    expect(Object.keys(parts).sort()).toEqual(['[Content_Types].xml','_rels/.rels','word/_rels/document.xml.rels','word/document.xml','word/styles.xml','word/settings.xml','docProps/core.xml'].sort())
    const parser = new DOMParser({onError:(_level,message)=>{throw Error(message)}})
    for (const part of Object.values(parts)) parser.parseFromString(strFromU8(part),'application/xml')
    const doc = parser.parseFromString(strFromU8(parts['word/document.xml']),'application/xml')
    const tables = Array.from(doc.getElementsByTagName('w:tbl'))
    expect(tables.map(table=>table.getElementsByTagName('w:tr').length)).toEqual([3,6,7,5,1])
    const names = tables.slice(1,4).flatMap(table=>Array.from(table.getElementsByTagName('w:tr')).slice(1).map(tr=>tr.getElementsByTagName('w:tc')[0].textContent?.slice(0,2)))
    expect(names).toEqual(rows.map(r=>String(r.no).padStart(2,'0')))
    const lines = Array.from(doc.getElementsByTagName('w:t'),n=>n.textContent)
    for (const value of ['A & B 御中','<架空>','町','2026年12月10日','都市計画・土地利用','規制区域・道路・ハザード','電力・通信・供給処理設備',...scope.map(p=>p.ja)]) expect(lines).toContain(value)
  })
})

it('distinguishes tiny mapped overlaps, full split designations and incomplete surveys',()=>{
  const fill=(outsideShare:number,metres?:number)=>({fill:{shares:{'9':0},outsideShare,metres}})
  expect(word(6,fill(.999))).toBe('一部該当（敷地の1%未満）')
  expect(word(6,fill(.001))).toBe('一部該当（敷地の99%超）')
  expect(word(6,fill(0,0))).toBe('全域該当')
  expect(word(6,fill(1-1e-10,20))).toBe('区域外')
  for (const outside of [0,1]) {
    const evidence={planning:{state:'ready',layers:{bouka:{present:true,outside,metres:outside?30:0}}}}
    expect(word(9,evidence)).toBe('防火・準防火地域：'+(outside?'区域外':'全域該当'))
  }
  for (const no of [3,8]) expect(word(no,{landUse:{state:'ready',layers:{}}})).toBe('区域外（概略図）')
  expect(word(6,fill(0),{status:'answered'})).toBe('')
  expect(word(1,{},{applies:true})).toBe('')
  for (const knownFraction of [1,.4,0]) {
    expect(word(1,{categories:[{metrics:[{id:'zoning',knownFraction}]}]})).toBe(knownFraction===1?'':knownFraction?'一部のみ判明':'未確認')
  }
  const metrics=[{id:'surge',knownFraction:.95,affectedFraction:.94},{id:'flood',knownFraction:1,affectedFraction:.5}]
  expect(word(11,{categories:[{metrics}]})).toBe('一部該当（高潮・敷地の約94%）')
  expect(word(11,{categories:[{metrics:[{id:'surge',knownFraction:.5,affectedFraction:0}]}]})).toBe('一部のみ判明')
})

it('records findings, questions, map dates and unresolved lot numbers in each report language',()=>{
  const result:Evaluation={...evaluation,fill:{state:'outside',shares:{'1':0,'2':0,'9':0},outsideShare:1,dates:['2025-04-01'],notices:[]},
    landUse:{state:'ready',retrievedAt:'2026-12-09T16:00:00Z',layers:{6:{share:.999,years:['2002'],names:[]}}}}
  for (const lang of ['ja','en'] as const) {
    const english=lang==='en'
    const survey=deliverableRows(site,result,{},{},lang)
    const blocks=screeningReport({...site,lotText:''},result,survey,{recipient:english?'Fixture 御中':'',number:'',project:''},lang,new Date('2026-12-10'))
    const content=blocks.flatMap(b=>b.kind==='table'?b.rows.flat():[b.value]).join('\n')
    expect(content).not.toContain('御中')
    expect(content.split('\n').filter(line=>/^(資料の精度：|Source accuracy:)/.test(line)).join(' ')).not.toMatch(/2015年度版|FY2015 edition/)
    for (const value of english?['effective 1 April 2025','lot number unidentified','Checked 10 December 2026','Retrieval date unknown','over 99%','MLIT agricultural regions (FY 2002)','Frontage road data could not be retrieved','To confirm: Check water']:['2025年4月1日施行','確認事項：光回線の引き込み可否・容量・別経路の有無','架空町（地番未特定）','確認日 2026年12月10日','（データ取得日不明）','大部分（99%超）が農用地区域','国土数値情報 農業地域（2002年度）','前面道路のデータを取得できませんでした','確認事項：上水道']) expect(content).toContain(value)
    expect(content.match(english?/Source accuracy:/g:/資料の精度：/g)).toHaveLength(2)
    expect(content).not.toMatch(/確認事項：未確認|確認日 —|Checked —|To confirm: Unverified/)
  }
})

it('declares Word settings and core properties and preserves the exact table width',()=>{
  const parts=unzipSync(screeningDocx([{kind:'title',value:'架空町 & Co.'},{kind:'table',widths:[33.333,33.333,33.334],header:true,rows:[['A','B','C'],['1','2','3']]}]))
  const xml=(part:string)=>strFromU8(parts[part])
  expect(xml('word/settings.xml')).toContain('w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"')
  expect(xml('docProps/core.xml')).toContain('<dc:title>架空町 &amp; Co.</dc:title>')
  expect(xml('word/_rels/document.xml.rels')).toContain('Target="settings.xml"')
  expect(xml('_rels/.rels')).toContain('Target="docProps/core.xml"')
  for (const part of ['/word/settings.xml','/docProps/core.xml']) expect(xml('[Content_Types].xml')).toContain('PartName="'+part+'"')
  const document=xml('word/document.xml')
  expect(document).toMatch(/<w:tblW[^>]+\/><w:tblBorders>.*?<\/w:tblBorders><w:tblLayout/)
  expect(document.match(/<w:cantSplit\/>/g)).toHaveLength(2)
  expect(document.match(/<w:tblHeader\/>/g)).toHaveLength(1)
  expect(Array.from(document.matchAll(/<w:gridCol w:w="(\d+)"\/>/g),m=>Number(m[1]))).toEqual([3133,3133,3134])
  expect(surveyFilename('Fiction__ town',new Date('2026-12-10'),'docx','en','R  _  10')).toBe('Initial_screening_report_Fiction_town_20261210_R_10.docx')
})

it('renders parcel-specific evidence in the planning, farmland, fill and utility rows',()=>{
  const empty={present:true,values:[],outside:1}
  const result={...evaluation,planning:{state:'ready',layers:{
    youto:{...empty,metres:16},bouka:empty,senbiki:{...empty,metres:16},
    tokei:{...empty,outside:0,values:[{name:'架空',share:1,properties:{TokeiName:'　'}}]}}},
    fill:{state:'missing'},nearestLine:{km:.07},nearestSupply:{id:'fixture',km:.2},
    candidates:[{kind:'substation',candidateId:'fixture',roadKm:.3}]} as unknown as Evaluation
  const survey=deliverableRows(site,result,{},{},'ja')
  const blocks=screeningReport(site,result,survey,{recipient:'',number:'',project:''},'ja',new Date('2026-12-10'))
  const cells=blocks.flatMap(b=>b.kind==='table'?b.rows:[])
  const cell=(no:string)=>cells.find(r=>r[0].startsWith(no+' '))!
  expect(cell('01')[1].match(/境界まで約16 m/g)).toHaveLength(1)
  expect(cell('01')[1]).toContain('区域区分の収録なし（敷地全体）')
  expect(cell('01')[1]).not.toMatch(/（\s*）/)
  expect(word(3,{landUse:{state:'ready',layers:{5:{share:1},6:{share:.2}}}})).toContain('約20%） · 農用地区域')
  // A sliver is too small for a percentage or an assertion that the entire site is outside.
  expect(word(3,{landUse:{state:'ready',layers:{5:{share:.01,sliver:true}}}})).toBe('境界付近・要確認')
  expect(word(3,{landUse:{state:'ready',layers:{5:{share:.8},6:{share:.01,sliver:true}}}})).toContain('約80%） · 農業地域')
  expect(cell('06')[1].match(/未確認/g)).toHaveLength(1)
  // No published zones for the municipality: the row must not look like public-data evidence.
  expect(cell('06')[2]).not.toContain('公開データ・窓口未確認')
  expect(cell('12')[1]).toContain('敷地内の想定受電位置から道路沿いの目安')
  expect(cell('13')[1]).toContain('約0.07 km')
  const regional={...evaluation,zoningLimits:{coverage:60,far:200},categories:[{metrics:[{id:'coverageFar',source:text('用途地域（2019年度）',''),detail:text('','')}]}]} as unknown as Evaluation
  expect(deliverableRows(site,regional,{},{},'ja')[8].value).toContain('用途地域（2019年度データ）では建蔽率 60% / 容積率 200%')
})
