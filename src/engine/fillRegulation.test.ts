import { readFileSync } from 'node:fs'
import { describe,it,expect } from 'vitest'
import { bboxPolygon, featureCollection, multiPolygon, polygon } from '@turf/turf'
import { fillRegulation,type FillData } from './fillRegulation'

const box = (west:number,east:number,south=34,north=34.01)=>bboxPolygon([west,south,east,north])
function zone(w:number,e:number,k:'1'|'2'|'9') {
  return {...box(w,e),properties:{m:'',n:'',k,no:'test notice',d:'2025-01-01'}}
}
const site = box(135,135.01,34.002,34.008)
const run = (...zones:FillData['features'])=>fillRegulation(site,featureCollection(zones))
describe('fill regulation',()=>{
  it('dissolves adjacent boundaries and duplicate areas of the same kind',()=>{
    const result = run(zone(134.99,135.005,'1'),zone(135.005,135.03,'1'),zone(135.005,135.03,'1'))
    expect(result).toMatchObject({state:'1',metres:undefined,notices:['test notice'],dates:['2025-01-01']})
  })
  it('measures both shares across a boundary',()=>{
    const result = run(zone(134.99,135.005,'2'),zone(135.005,135.03,'1'))
    expect(result).toMatchObject({state:'both',metres:0})
    if ('shares' in result) expect(result.shares['1']).toBeCloseTo(.5,6)
  })
  it('measures a nearby outer edge',()=>{
    const result = run(zone(134.9995,135.02,'2'))
    expect(result.state).toBe('2')
    expect('metres' in result && result.metres).toBeCloseTo(46,0)
  })
  it('separates partial, outside, unknown kind, missing coverage and failure',()=>{
    expect(run(zone(135.003,135.03,'1')).state).toBe('partial')
    expect(run(zone(135.02,135.03,'2')).state).toBe('outside')
    expect(run(zone(134.99,135.03,'9')).state).toBe('unspecified')
    expect(fillRegulation(site,null).state).toBe('missing')
    expect(fillRegulation(site,undefined).state).toBe('failed')
  })
  it('measures separate parcels by area and respects holes',()=>{
    const left = box(134.998,134.999,34.002,34.008)
    const right = box(135.001,135.004,34.002,34.008)
    const site = multiPolygon([left.geometry.coordinates,right.geometry.coordinates])
    const result = fillRegulation(site,featureCollection([zone(135,135.02,'1')]))
    expect(result.state).toBe('partial')
    if ('shares' in result) expect(result.shares['1']).toBeCloseTo(.75,6)
    const outer = zone(134.99,135.02,'1')
    const hole = box(134.997,135,34.001,34.009)
    const withHole = polygon([...outer.geometry.coordinates,...hole.geometry.coordinates],outer.properties)
    expect(fillRegulation(left,featureCollection([withHole])).state).toBe('outside')
  })
  it('ships the published index for 43 prefectures',()=>{
    const index = JSON.parse(readFileSync('public/data/fill/index.json','utf8'))
    expect(Object.keys(index.prefectures)).toHaveLength(43)
    expect(index.prefectures['01'].municipalities.length).toBeGreaterThan(0)
    for (const pp of ['02','37','41','47']) expect(index.prefectures[pp]).toBeUndefined()
  })
})
