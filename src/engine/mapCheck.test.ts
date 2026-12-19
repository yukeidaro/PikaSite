import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { bboxPolygon } from '@turf/turf'
import { text, type Site, type WaterCheck } from '../types'
import { boundaryGeoJson, eadasLink, waterQuestion } from './mapCheck'
import { waterDirectory, waterDesk } from './waterDesk'
import { boundaryRecords, hasRecordedAnswer } from './inquiryAnswers'
import { emptyRecord } from './inquiries'

const site:Site={name:text('非公開','Private'),location:text('未確認','Unknown'),id:'check-1',polygon:bboxPolygon([140,35,140.002,35.002])}
const directory=JSON.parse(readFileSync('public/data/water-directory.json','utf8'))
const water:WaterCheck={supplier:'試験市水道局',main:'yes',position:'北側',diameter:'150',connection:'conditional'}

describe('manual ledger and EADAS checks',()=>{
  it('routes to each prefecture without including the address in the link',()=>{
    const all=Array.from({length:47},(_,i)=>waterDirectory({...site,municipalityCode:String(i+1).padStart(2,'0')+'999'},directory))
    expect(new Set(all.map(d=>d.url)).size).toBe(47)
    expect(all.every(d=>d.label && d.url.startsWith('https://www.j-lis.go.jp/spd/map-search/') && !d.utility)).toBe(true)
    expect(waterDirectory(site,directory).url).toMatch(/cms_1069.html$/)
    expect(waterDirectory({...site,addressText:'福岡県福岡市南区試験町1-2'},directory).utility?.[1]).toContain('city.fukuoka')
    expect(waterDirectory({...site,addressText:'北海道石狩市試験町1-2',municipalityCode:'40101'},directory).utility?.[1]).toContain('kitakyushu')
    expect(waterDirectory({...site,addressText:'兵庫県神戸市中央区'},directory).utility?.[1]).toContain('kobe-wb')
    expect(waterDesk({...site,municipalityCode:'12231'},'ja').suppliers).toHaveLength(3)
  })
  it('does not imply a pipe location, a provider or an automatic inquiry',()=>{
    expect(waterQuestion({...water,supplier:''},'ja')).toContain('給水事業者')
    expect(waterQuestion({...water,diameter:''},'ja')).toContain('口径')
    expect(waterQuestion({...water,diameter:''},'ja')).not.toContain('位置')
    expect(waterQuestion({...water,main:'no',diameter:'',position:'',connection:''},'ja')).not.toMatch(/口径|位置/)
    expect(waterQuestion(water,'ja')).toBe('')
  })
  it('discards stale map checks on boundary edits while flagging earlier office replies',()=>{
    const mapCheck={date:'2026-12-19',source:'test',memo:'test',water}
    const services={...emptyRecord(),mapCheck}
    const forest={...emptyRecord(),status:'answered' as const,answer:'OK',mapCheck:{...mapCheck,water:undefined}}
    const saved={site,inquiries:{services,forest}}
    expect(hasRecordedAnswer(services)).toBe(false)
    expect(boundaryRecords(saved,structuredClone(site)).services.mapCheck).toEqual(mapCheck)
    const next=boundaryRecords(saved,{...site,polygon:bboxPolygon([140,35,140.003,35.003])})
    expect(next.services.mapCheck).toBeUndefined()
    expect(next.forest.mapCheck).toBeUndefined()
    expect(next.forest.beforeBoundary).toBe(true)
    expect(next.forest.answer).toBe('OK')
    expect(services.mapCheck).toBe(mapCheck)
  })
  it('preserves holes without exporting metadata, rejects unrelated or credentialed URLs',()=>{
    const polygon=structuredClone(site.polygon)
    polygon.properties={name:'private'}
    polygon.geometry.coordinates.push(bboxPolygon([140.0001,35.0001,140.0002,35.0002]).geometry.coordinates[0].reverse())
    const json=JSON.parse(boundaryGeoJson({...site,polygon}))
    expect(json.features).toEqual([{type:'Feature',properties:{},geometry:polygon.geometry}])
    expect(eadasLink('https://eadas.env.go.jp/eiadb/webgis/?x=1')).toBeTruthy()
    for (const input of ['javascript:alert(1)','https://eadas.env.go.jp.evil.invalid/eiadb/','https://x:y@eadas.env.go.jp/eiadb/','https://eadas.env.go.jp@evil.invalid/eiadb/']) expect(eadasLink(input)).toBeUndefined()
  })
})
