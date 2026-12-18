import { describe, expect, it } from 'vitest'
import { bboxPolygon, featureCollection } from '@turf/turf'
import index from '../../public/data/landuse/index.json'
import { farmHint, landUseData, landValue, type LandFile } from './landUseData'

const site=bboxPolygon([135,35,135.01,35.01])
function zone(l:LandFile['features'][number]['properties']['l'],w=135,e=135.01,y='2002',n?:string) {
  return bboxPolygon([w,35,e,35.01],{properties:{l,y,n}})
}
const run=(...features:LandFile['features'])=>landUseData(site,featureCollection(features))
describe('land use screening',()=>{
  it('uses all licensed prefectures',()=>{
    expect(Object.keys(index.prefectures)).toHaveLength(46)
    expect(index.prefectures).not.toHaveProperty('33')
  })
  it('distinguishes an agricultural region from designated land',()=>{
    expect(landValue(run(zone(5)),true,'ja')).toContain('農業地域の内側・農用地区域の外（2002年度時点の概略図）')
    expect(farmHint(run(zone(5)))?.ja).toContain('農業地域に入っている')
  })
  it('dissolves overlaps, retaining individual years and names',()=>{
    const r=run(zone(6,135,135.008),zone(6,135,135.008,'2003'),zone(13,135,135.01,'2013','公園名'))
    expect(landValue(r,true,'ja')).toContain('一部が農用地区域（敷地の約80%）（2002・2003年度時点の概略図）')
    expect(landValue(r,false,'ja')).toContain('特別保護地区の内側（公園名）')
    expect(farmHint(r)?.ja).not.toContain('%')
  })
  it('keeps the boundary and creation year for a sliver below both thresholds',()=>{
    const small=bboxPolygon([135,35,135.001,35.001])
    const r=landUseData(small,featureCollection([zone(5,134.99,135.000014),zone(11,134.99,135.000014)]))
    expect(landValue(r,true,'ja')).toContain('境界付近・要確認（2002年度時点の概略図）。農業地域とわずかに重なります')
    expect(landValue(r,false,'ja')).toContain('境界付近・要確認（2002年度時点の概略図）')
    const edge=landUseData(small,featureCollection([zone(5),zone(6,134.99,135.000014)]))
    expect(landValue(edge,true,'ja')).not.toContain('農用地区域の外')
    expect(landValue(edge,true,'en')).toContain('overlaps the edge')
    expect(landValue(run(zone(5,135,135.00014)),true,'ja')).toContain('一部が農業地域（敷地の約1%）')
    expect(landValue(run(zone(11,135,135.0096)),false,'ja')).toContain('一部が自然公園地域（敷地の約96%）（2002年度時点の概略図）')
  })
  it('reports distances under 100 m for unoccupied layers',()=>{
    const r=run(zone(11,135.0107,135.02),zone(12,135.012,135.02))
    if (r.state!=='ready') throw Error()
    expect(r.layers[11]?.metres).toBeGreaterThan(50)
    expect(r.layers[11]?.metres).toBeLessThan(100)
    expect(r.layers[12]?.metres).toBeUndefined()
  })
  it('distinguishes outside from missing and failed',()=>{
    expect(landValue(run(),false,'ja')).toContain('自然公園地域・自然保全地域の外（2015年度版')
    expect(landValue(landUseData(site,null),true,'ja')).toBe('岡山県は公開データの利用条件により未収録')
    expect(landValue(landUseData(site,undefined),false,'ja')).toBe('取得できませんでした')
  })
})
