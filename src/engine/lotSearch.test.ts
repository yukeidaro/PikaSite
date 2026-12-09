import {expect,it,vi} from 'vitest'
import {polygon} from '@turf/turf'
import {kanjiNumber,matchLots,parseLotQuery} from './lotSearch'
import {decodeTile,tilesAround,searchTiles} from './lotTiles'
import Pbf from 'pbf'
it('separates locality, known lots and unnamed lots',()=>{
  for(const value of ['412番3','４１２番地３','412ノ3','412の3','412－3','412ー3','412‐3'])
    expect(parseLotQuery('大字西山字中原'+value+' ほか7筆')).toMatchObject({lots:['412-3'],tokens:['西山','中原'],unknown:7})
  expect(parseLotQuery('31-1,31-2,32-1,32-2').lots).toEqual(['31-1','31-2','32-1','32-2'])
})
it('merges matching fragments and keeps neighbouring localities separate',()=>{
  const lot=(x:number,name:string)=>polygon([[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]],{大字名:name,地番:'412-3',大字コード:name,小字名:'中原'})
  const r=matchLots([lot(0,'森ケ丘'),lot(1,'森ケ丘'),lot(2,'東')],parseLotQuery('大字森ヶ丘字中原412-3,3'))
  expect(r.matches).toHaveLength(1);expect(r.matches[0].geometry.type).toBe('Polygon')
  expect(r.suggestions).toHaveLength(1);expect(r.missing).toEqual(['3'])
})
it('caps and orders nearby tiles',()=>{
  const tiles=tilesAround([140,35],50000,16)
  expect(tiles).toHaveLength(150)
  expect(tiles[0]).toEqual(tilesAround([140,35],0,16)[0])
})
it('decodes a hand-built fude polygon in geographic coordinates',async()=>{
  const f=new Pbf();f.writePackedVarint(2,[0,0]);f.writeVarintField(3,3);f.writePackedVarint(4,[9,0,0,26,20,0,0,20,19,0,15])
  const value=new Pbf();value.writeStringField(1,'412-3')
  const layer=new Pbf();layer.writeStringField(1,'fude');layer.writeBytesField(2,f.finish());layer.writeStringField(3,'地番');layer.writeBytesField(4,value.finish());layer.writeVarintField(15,2)
  const tile=new Pbf();tile.writeBytesField(3,layer.finish())
  const [lot]=await decodeTile(new Uint8Array(tile.finish()).buffer,1,1,1)
  expect(lot.properties.地番).toBe('412-3');expect(lot.geometry.type).toBe('Polygon');expect(lot.geometry.coordinates[0][0]).toEqual([0,0])
})
it('keeps a matching number in another municipality or a different aza as a suggestion',()=>{
  const parcel=polygon([[[0,0],[1,0],[0,1],[0,0]]],{大字名:'東',小字名:'西',地番:'1',市区町村コード:'00001'})
  expect(matchLots([parcel],parseLotQuery('大字西1')).matches).toEqual([])
  expect(matchLots([parcel],parseLotQuery('大字東1','00002')).suggestions).toEqual([parcel])
  expect(matchLots([parcel],parseLotQuery('字西1','00001')).matches).toEqual([parcel])
})

it('returns typed failures on cancellation and transport errors',async()=>{
  const query=parseLotQuery('大字東1')
  const failedFetch=vi.spyOn(globalThis,'fetch').mockRejectedValue(new TypeError('offline'))
  try {
    const aborted=AbortSignal.abort()
    expect(await searchTiles([0,0],0,query,aborted,()=>{})).toEqual({ok:false,error:'cancelled'})
    expect(failedFetch).not.toHaveBeenCalled()
    expect(await searchTiles([0,0],0,query,new AbortController().signal,()=>{})).toEqual({ok:false,error:'network'})
  } finally {failedFetch.mockRestore()}
})

it('treats 三丁目, 3丁目 and ３丁目 as the same locality',()=>{
  const f=(chome:string)=>({type:'Feature',properties:{市区町村名:'印西市',大字名:'鹿黒南',丁目名:chome,地番:'1-5'},geometry:{type:'Polygon',coordinates:[[[0,0],[1,0],[1,1],[0,0]]]}}) as unknown as Parameters<typeof matchLots>[0][number]
  for (const q of ['千葉県印西市鹿黒南三丁目1-5','千葉県印西市鹿黒南3丁目1-5']) {
    const r=matchLots([f('３丁目')],parseLotQuery(q))
    expect(r.matches).toHaveLength(1); expect(r.suggestions).toHaveLength(0)
  }
  expect(kanjiNumber('十二')).toBe(12); expect(kanjiNumber('二十')).toBe(20); expect(kanjiNumber('四')).toBe(4)
})

it('matches a lot whose sheet has no 小字名 when the 大字 matches, and keeps other 字 as suggestions',()=>{
  const lot=(x:number,oaza:string,aza:string)=>polygon([[[x,0],[x+1,0],[x+1,1],[x,1],[x,0]]],{市区町村名:'架空町',大字名:oaza,小字名:aza,地番:'412-3',大字コード:oaza,小字コード:aza})
  const r=matchLots([lot(0,'西山',''),lot(2,'東山','')],parseLotQuery('架空町西山字中原412番3'))
  expect(r.matches).toHaveLength(1); expect(r.suggestions).toHaveLength(1)
  const q=matchLots([lot(0,'西山','字中原'),lot(2,'西山','字南')],parseLotQuery('架空町西山字中原412-3'))
  expect(q.matches).toHaveLength(1); expect(q.suggestions).toHaveLength(1)
})
