import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { area, bboxPolygon } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import { fieldValue, fieldWindow, localFields } from './fieldMap'
import { waterDesk } from './waterDesk'
import { text, type Site } from '../types'

const read=(name:string)=>readFileSync('public/data/fields/'+name)
const index=JSON.parse(read('index.json').toString())
const site:Site={name:text('対象地','Site'),location:text('不明','Unknown'),polygon:bboxPolygon([134.462,34.138,134.463,34.139]),id:'parcel-test'}

describe('2026 field reference data',()=>{
  it('keeps incomplete windows distinct from 0 m²',()=>{
    expect(fieldWindow(index,[134.462,34.138,134.463,34.139])).toBe('36-itano')
    expect(fieldWindow(index,[134.462,34.138,135,34.139])).toBeUndefined()
    expect(fieldValue('outside','ja')).not.toContain('0 m²')
    expect(fieldValue('failed','en')).not.toContain('0 m²')
    for(const [key,bounds] of Object.entries(index)){
      const data=JSON.parse(gunzipSync(read(key+'.bin')).toString())
      expect(data.bounds).toEqual(bounds)
      expect(data.rows.length).toBeGreaterThan(0)
    }
  })

  it('sums clipped paddy and field areas, excluding holes',()=>{
    const box=[140,35,140.002,35.001]
    const ring=[140000000,35000000,1000,0,0,1000,-1000,0,0,-1000]
    const hole=[140000100,35000100,0,800,800,0,0,-800,-800,0]
    const {status}=localFields({bounds:box,rows:[[100,[ring,hole]],[200,[[140001000,...ring.slice(1)]]]]},box,bboxPolygon([140,35,140.0015,35.001]))
    const full=area(bboxPolygon([140,35,140.001,35.001]))
    expect(status.rice/full).toBeCloseTo(.36,5)
    expect(status.other/full).toBeCloseTo(.5,5)
  })

  it('finds fields in the Itano extract near the survey lots',()=>{
    const data=JSON.parse(gunzipSync(read('36-itano.bin')).toString())
    const {fields,status}=localFields(data,[134.46,34.137,134.465,34.14],site.polygon)
    expect(fields.length).toBeGreaterThan(2)
    expect(status.other+status.rice).toBeGreaterThan(0)
    expect(status.other+status.rice).toBeLessThanOrEqual(area(site.polygon))
  })
})

it('routes water requests by city without treating the viewer as pipe evidence',()=>{
  expect(waterDesk({...site,municipalityCode:'12231'},'ja').links).toHaveLength(2)
  expect(waterDesk({...site,municipalityCode:'36404'},'ja').note).toContain('088-672-6004')
  expect(waterDesk({...site,municipalityCode:'01206'},'ja').note).toContain('閲覧申込')
  expect(waterDesk({...site,municipalityCode:'39201'},'en').links[0][1]).toContain('city.kochi')
  expect(waterDesk(site,'ja').links).toEqual([])
})
