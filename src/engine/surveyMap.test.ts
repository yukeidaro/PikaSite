import { readFileSync, readdirSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { bboxPolygon, polygon } from '@turf/turf'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { decodeForest, forestCells, forestSource, forestValue, loadForest, measureForest } from './forest'
import { height, surveyFrame, tilesForFrame, width } from './surveyMap'
import { deliverableRows, exportSurvey } from './deliverable'
import { surveyForm } from './surveyForm'
import { emptyRecord } from './inquiries'
import { worldPixel } from '../data'
import type { Evaluation, Site } from '../types'

const parcel=bboxPolygon([140.249,35.249,140.251,35.251])
const forest=(layer:8|9|10,w:number,e:number)=>bboxPolygon([w,35.248,e,35.253],{properties:{layer,year:'2012'}})
const date='2026-12-18T01:00:00Z'
afterEach(()=>vi.unstubAllGlobals())

describe('forest map evidence',()=>{
  it('reads all licensed indexes and a real Kochi cell, preserving ring closure and axes',()=>{
    const root='public/data/forest/'
    const codes=readdirSync(root).filter(c=>/^\d\d$/.test(c))
    expect(codes).toHaveLength(46)
    expect(codes).not.toContain('33')
    for (const code of codes) {
      const dir=root+code+'/'
      const index=JSON.parse(readFileSync(dir+'index.json','utf8'))
      expect(index.layers).toEqual([8,9,10])
      expect(readdirSync(dir).filter(f=>f.endsWith('.bin')).sort()).toEqual(index.cells.map((v:string)=>v+'.bin').sort())
    }
    const features=decodeForest(JSON.parse(gunzipSync(readFileSync(root+'39/534-134.bin')).toString()))
    expect(features.length).toBeGreaterThan(0)
    for (const f of features) for (const ring of f.geometry.coordinates) {
      expect(ring[0]).toEqual(ring.at(-1))
      expect(ring.every(([x,y])=>x>=133.5 && x<=133.75 && y>=33.5 && y<=33.75)).toBe(true)
    }
  })
  it('includes all four cells at a seam and rejects broken ring deltas',()=>{
    const keys=['560-140','560-141','561-140','561-141','562-141']
    expect(forestCells([140.249,35.249,140.251,35.251],keys)).toEqual(keys.slice(0,4))
    expect(()=>decodeForest([[9,'2013',[[1,2,3]]]])).toThrow()
  })
  it('does not count a hole and distinguishes references, slivers and missing layers',()=>{
    const hole=polygon([bboxPolygon([140,35,141,36]).geometry.coordinates[0],
      bboxPolygon([140.24,35.24,140.26,35.26]).geometry.coordinates[0].reverse()],{layer:8 as const,year:'2011'})
    const r=measureForest(parcel,[hole,forest(9,140.249,140.25),forest(10,140.250999,140.26)],[8,9,10],date)
    expect(r).toMatchObject({hits:[9],fringe:true,years:['2012']})
    expect(forestValue(r,'ja')).toContain('境界付近')
    expect(forestValue(measureForest(parcel,[],[9],date),'ja')).toContain('国有林・保安林は未収録')
  })
  it('excludes Okayama before fetching and never substitutes an empty file on failure',async()=>{
    const request=vi.fn().mockResolvedValueOnce(Response.json({layers:[9],cells:['560-140']})).mockResolvedValueOnce(new Response(null,{status:404}))
    vi.stubGlobal('fetch',request)
    const signal=new AbortController().signal
    expect(await loadForest(parcel,'33',signal)).toEqual({state:'missing'})
    expect(request).not.toHaveBeenCalled()
    request.mockResolvedValueOnce(Response.json({layers:[9],cells:['530-110']}))
    await expect(loadForest(parcel,'12',signal)).rejects.toThrow()
    expect(await loadForest(parcel,'12',signal)).toEqual({state:'unknown'})
  })
  it('cites the source and date on row 4 without marking an answer or overriding a reply',()=>{
    const site={polygon:parcel} as Site, evaluation={categories:[]} as unknown as Evaluation
    const forestData=measureForest(parcel,[forest(10,140.249,140.26)],[8,9,10],date)
    const rows=deliverableRows(site,evaluation,{}, {forest:forestData},'ja')
    expect(rows[3]).toMatchObject({status:'partial',date})
    expect(rows[3].applies).toBeUndefined()
    expect(surveyForm(rows,'ja').rows[3][3]).toContain('保安林と重なり')
    expect(exportSurvey(rows,'ja')).toContain(forestSource)
    const reply={...emptyRecord(),status:'answered' as const,answer:'森林担当からの回答',appliesTo:[4]}
    expect(deliverableRows(site,evaluation,{forest:reply},{forest:forestData},'ja')[3]).toMatchObject({status:'answered',value:reply.answer})
    for (const state of ['failed','unknown','missing'] as const) {
      const r=deliverableRows(site,evaluation,{},{forest:{state}},'ja')[3]
      expect(r.status).toBe('ask')
      expect(r.value).not.toMatch(/区域外|見当たりません/)
      expect(r.sourceRefs).toEqual([])
    }
  })
})

it('registers aerial tiles, overzoomed hazards and parcel vertices in one frame at both scales',()=>{
  for (const wide of [false,true]) {
    const frame=surveyFrame(parcel,wide)
    for (const z of [frame.z,Math.min(16,frame.z)]) {
      const tiles=tilesForFrame(frame,z)
      expect(tiles.length).toBeLessThanOrEqual(20)
      for (const p of parcel.geometry.coordinates[0]) {
        const [x,y]=frame.project(p)
        expect(x).toBeGreaterThan(0)
        expect(y).toBeGreaterThan(0)
        expect(x).toBeLessThan(width)
        expect(y).toBeLessThan(height)
        const [a,b]=worldPixel(p,z)
        const tile=tiles.find(t=>t.x===Math.floor(a/256) && t.y===Math.floor(b/256))!
        expect(tile.left+(a%256)/256*tile.size).toBeCloseTo(x,5)
        expect(tile.top+(b%256)/256*tile.size).toBeCloseTo(y,5)
      }
    }
  }
})
