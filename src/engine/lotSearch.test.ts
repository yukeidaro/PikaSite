import {PMTiles} from 'pmtiles'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'
import {MissingLotMessages} from '../components/LotLookup'
import {addressRegion,geocoderLocality,lotSearchPlaceLabel} from './addressLots'
import {describe,expect,it,vi} from 'vitest'
import {polygon} from '@turf/turf'
import {confidence,uncheckedAza,kanjiNumber,matchLots,parseLotQuery} from './lotSearch'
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
    expect(await searchTiles([0,0],0,query,new AbortController().signal,()=>{})).toEqual({ok:false,error:'network',badTiles:3})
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

it('uses the registry municipality and folds locality spelling on both sides',()=>{
  for (const [city,oaza,address] of [
    ['架空郡架空町','架空','架空県架空郡架空町字架空'],
    ['架村郡架空村','字架空','架空村字架空'],
    ['架町市','架空','架空県架町市大字架空'],
    ['架市市','架空','架空県架市市架空'],
    ['架ケ崎市','架空六条','架ヶ崎市架空6条'],
    ['架カ之町','架空２０線','架ヵノ町架空二十線'],
    ['架空町','架空十二地割','架空町架空12地割'],
  ]) expect(confidence({市区町村名:city,大字名:oaza},parseLotQuery(address))).toBe('exact')
  expect(geocoderLocality('架空町字架空')).toBe('架空町架空')
  const sheet={市区町村名:'架町市',大字名:'架町'}
  expect(uncheckedAza(sheet,'架町市大字架町')).toBe(false)
  expect(uncheckedAza(sheet,'架町市大字架町字架空')).toBe(true)
  expect(confidence({...sheet,丁目名:'３丁目'},parseLotQuery('架町市字架町三丁目'))).toBe('exact')
})

it('keeps the entire municipality for regional display',()=>{
  for(const [district,city] of [['','架町市'],['','架市市'],['','架日市市'],['架市郡','架市町'],['架村郡','架空村']]){
    const prefix='架空県'+district+city
    expect(addressRegion(prefix+'大字架空')).toMatchObject({municipality:city,prefix})
  }
})

it('parses prefixed and compound lot numbers in the address and panel fields',()=>{
  for(const sep of ['番地の','番の','の','ノ']){
    expect(parseLotQuery('架空町架空837'+sep+'6')).toMatchObject({addressText:'架空町架空',lots:['837-6']})
  }
  for(const prefix of ['甲','乙','丙','丁','戊','ト','ノ']){
    expect(parseLotQuery('架空町架之内'+prefix+'837番6')).toMatchObject({addressText:'架空町架之内',lots:[prefix+'837-6']})
    expect(parseLotQuery(prefix+'837-6')).toMatchObject({addressText:'',lots:[prefix+'837-6']})
  }
  expect(parseLotQuery('837番地').lots).toEqual(['837'])
})

function parcelTile(aza:string,oaza='架空') {
  const f=new Pbf(), layer=new Pbf(), tile=new Pbf()
  layer.writeStringField(1,'fude')
  const tags:number[]=[]
  Object.entries({大字名:oaza,小字名:aza,地番:'837'}).forEach(([key,value],i)=>{
    const encoded=new Pbf()
    encoded.writeStringField(1,value)
    layer.writeStringField(3,key)
    layer.writeBytesField(4,encoded.finish())
    tags.push(i,i)
  })
  f.writePackedVarint(2,tags);f.writeVarintField(3,3)
  f.writePackedVarint(4,[9,20,20,26,20,0,0,20,19,0,15])
  layer.writeBytesField(2,f.finish());layer.writeVarintField(15,2)
  tile.writeBytesField(3,layer.finish())
  return {data:new Uint8Array(tile.finish()).buffer}
}

it('keeps reading after an unnamed aza and skips a corrupt tile between candidates',async()=>{
  const read=vi.spyOn(PMTiles.prototype,'getZxy').mockResolvedValue(undefined)
    .mockResolvedValueOnce(parcelTile('架北')).mockResolvedValueOnce({data:Uint8Array.of(255).buffer})
    .mockResolvedValueOnce(parcelTile('架南'))
  try {
    const result=await searchTiles([130,32],1000,parseLotQuery('大字架空837'),new AbortController().signal,()=>{})
    expect(result).toMatchObject({ok:true,badTiles:1,ambiguous:['837'],missing:[]})
    expect(result.ok && result.matches.map(f=>f.properties.小字名)).toEqual(['架北','架南'])
    expect(read.mock.calls.at(-1)?.[0]).toBe(14)
  } finally {read.mockRestore()}
})

it('descends on missing tiles and continues past a successfully decoded near match',async()=>{
  const read=vi.spyOn(PMTiles.prototype,'getZxy').mockResolvedValueOnce(undefined).mockResolvedValue(parcelTile('架北','架西'))
  try {
    const result=await searchTiles([135,34],0,parseLotQuery('大字架空837'),new AbortController().signal,()=>{})
    expect(read.mock.calls.map(([z])=>z)).toEqual([16,15,14])
    expect(result).toMatchObject({ok:true,missing:['837'],suggestions:[{properties:{地番:'837'}}]})
  } finally {read.mockRestore()}
})

it('identifies each geocoder place in the lot action and explains each missing number',()=>{
  for(const place of ['架北町架空','架南町架空'])
    expect(lotSearchPlaceLabel(place,'架空','837')).toContain(place)
  const suggestion=polygon([[[0,0],[1,0],[0,1],[0,0]]],{地番:'８３７'})
  const html=renderToStaticMarkup(createElement(MissingLotMessages,{missing:['837','838'],suggestions:[suggestion],lang:'ja'}))
  expect(html).toContain('837 · 所在地が一致しませんでした。下の候補に同じ地番があります。所在地を確認して選んでください。')
  expect(html).toContain('838 · 検索した範囲に')
})

it('keeps kana place names intact and accepts isolated kana lot prefixes',()=>{
  for (const place of ['中トマム','字ニセコ','字ルベシベ']) {
    const addressText='架空町'+place
    expect(parseLotQuery(addressText+'837')).toMatchObject({addressText,lots:['837']})
  }
  expect(parseLotQuery('架空町字ト837')).toMatchObject({addressText:'架空町字',lots:['ト837']})
})

it('retains separate aza candidates found at coarser zooms after a near match',async()=>{
  const read=vi.spyOn(PMTiles.prototype,'getZxy').mockImplementation(async z=>
    z===16 ? parcelTile('架北','架西') : parcelTile(z===15?'架北':'架南'))
  try {
    const result=await searchTiles([137,34],0,parseLotQuery('大字架空837'),new AbortController().signal,()=>{})
    expect(result).toMatchObject({ok:true,missing:[],ambiguous:['837']})
  } finally {read.mockRestore()}
})

it('reports an entirely empty archive lookup as a retrieval failure',async()=>{
  const read=vi.spyOn(PMTiles.prototype,'getZxy').mockResolvedValue(undefined)
  try {
    expect(await searchTiles([138,34],0,parseLotQuery('大字架空837'),new AbortController().signal,()=>{}))
      .toEqual({ok:false,error:'network',badTiles:0})
  } finally {read.mockRestore()}
})

it('reaches a distant tile outside the fine zoom search window',async()=>{
  const center=[136,36], distant=[136.040,36]
  const [[targetX,targetY]]=tilesAround(distant,0,15)
  expect(tilesAround(center,1800,16)).not.toContainEqual(tilesAround(distant,0,16)[0])
  const read=vi.spyOn(PMTiles.prototype,'getZxy').mockImplementation(async(z,x,y)=>
    z===15 && x===targetX && y===targetY ? parcelTile('') : z===16 ? parcelTile('','架西') : undefined)
  try {
    const result=await searchTiles(center,1800,parseLotQuery('大字架空837'),new AbortController().signal,()=>{})
    expect(result).toMatchObject({ok:true,missing:[],ambiguous:[],matches:[{properties:{大字名:'架空'}}]})
    expect(read.mock.calls.at(-1)?.[0]).toBe(15)
  } finally {read.mockRestore()}
})

describe('one-katakana 大字', () => {
  it('reads 架空市イ4653 as 大字イ with lot 4653', () => {
    const q = parseLotQuery('千葉県架空市イ4653')
    expect(q.addressText).toBe('千葉県架空市イ')
    expect(q.lots).toEqual(['4653'])
    expect(parseLotQuery('架空市イ4653番地').lots).toEqual(['4653'])
  })
  it('keeps a katakana lot prefix when a locality comes before it', () => {
    expect(parseLotQuery('架空郡架空町大字架空字架空ト379').lots).toEqual(['ト379'])
    expect(parseLotQuery('ト379').lots).toEqual(['ト379'])
  })
})

