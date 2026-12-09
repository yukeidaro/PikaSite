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
    expect(word(11,hazards([.38,.22]))).toBe('一部該当')
    expect(word(11,hazards([.7,.7]),{applies:true})).toBe('未確認')
    expect(word(11,hazards([.38],.8))).toBe('未確認')
    expect(word(11,hazards([1]))).toBe('全域該当')
  })
  it('groups repeated references by title, URL and JST day with distinct citing items',()=>{
    const ref = {title:'架空資料',url:'https://example.org/map',date:'2026-12-09T16:00:00Z'}
    const refs = screeningReferences([{...rows[0],sourceRefs:[ref,ref]},{...rows[5],sourceRefs:[{...ref,date:'2026-12-10'}, {...ref,date:'2026-12-11'}]}])
    expect(refs).toEqual([['1','架空資料 · https://example.org/map · 2026-12-10','01, 06'],['2','架空資料 · https://example.org/map · 2026-12-11','06']])
  })
  it('packages parseable Word parts with three survey tables, all 15 items and exact scope paragraphs',()=>{
    expect(surveyFilename('架空町',new Date('2026-12-09T16:00:00Z'),'docx')).toBe('初期スクリーニング報告書_架空町_20261210.docx')
    const blocks = screeningReport(site,evaluation,rows,{recipient:'A & B',project:'<架空>\n町\u0001',number:''},'ja',new Date('2026-12-09T16:00:00Z'))
    const parts = unzipSync(screeningDocx(blocks))
    expect(Object.keys(parts).sort()).toEqual(['[Content_Types].xml','_rels/.rels','word/_rels/document.xml.rels','word/document.xml','word/styles.xml'].sort())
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
