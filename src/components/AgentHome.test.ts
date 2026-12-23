import { describe, expect, it } from 'vitest'
import { addressIn, parseRequest, requestedPlace, sampleFor } from './AgentHome'

describe('agent request parsing', () => {
  it('reads capacity and region from English requests', () => {
    expect(parseRequest('I would like to make a 5 million W data center in Hokkaido')).toMatchObject({ mw: 5, region: 'ishikari', matched: true })
    expect(parseRequest('A 30 MW AI data center near Osaka')).toMatchObject({ mw: 30, mwStated:true, region: 'osaka' })
    expect(parseRequest('500 kW container site in Chiba')).toMatchObject({ mw: .5, region: 'inzai' })
  })
  it('reads Japanese units and place names', () => {
    expect(parseRequest('北海道に5MWのデータセンターを建てたい')).toMatchObject({ mw: 5, region: 'ishikari' })
    expect(parseRequest('福岡で500万Wのデータセンター')).toMatchObject({ mw: 5, region: 'kitakyushu' })
    expect(parseRequest('多摩に1万kW')).toMatchObject({ mw: 10, region: 'tama' })
  })
  it('passes requested facility types to the existing fit engine', () => {
    expect(parseRequest('5 MW container site in Hokkaido').facilityType).toBe('container')
    expect(parseRequest('印西に小規模データセンター')).toMatchObject({facilityType:'small',mwStated:false})
  })
  it('leaves an unbundled region unselected', () => {
    expect(parseRequest('underwater data center in Hiroshima').matched).toBe(false)
    expect(requestedPlace('広島で探して')).toBe('広島')
    expect(requestedPlace('Look for a site in Hiroshima')).toBe('Hiroshima')
    expect(parseRequest('広島の海底データセンター').matched).toBe(false)
    expect(parseRequest('오사카에 12메가와트 데이터센터').region).toBe('osaka')
    expect(parseRequest('a data center in Saitama').matched).toBe(false)
    expect(parseRequest('a data center in Hiroshima')).toMatchObject({ mw: 30, region: '', matched: false })
  })
  it('finds a written-out address outside the sample areas, so it can go to the address search', () => {
    expect(addressIn('静岡県浜松市中央区南伊場町1-1')).toBe('静岡県浜松市中央区南伊場町1-1')
    expect(addressIn('静岡県浜松市中央区南伊場町１－１で5MWのデータセンター')).toBe('静岡県浜松市中央区南伊場町1-1')
    expect(addressIn('静岡県浜松市中央区南伊場町1-1を評価して')).toBe('静岡県浜松市中央区南伊場町1-1')
    expect(addressIn('秋田県にかほ市平沢')).toBe('秋田県にかほ市平沢')
    expect(addressIn('広島で探して')).toBeUndefined()
    expect(addressIn('a data center in Hiroshima')).toBeUndefined()
  })
})

describe('sea and offshore requests', () => {
  it('routes sea, offshore and underwater requests to the sea-area sample', () => {
    expect(parseRequest('海にデータセンター建てたいです。')).toMatchObject({ siteKind: 'ocean', region: 'kitakyushu', matched: true })
    expect(parseRequest('洋上に10MWのデータセンター')).toMatchObject({ siteKind: 'ocean', mw: 10 })
    expect(parseRequest('An underwater data center')).toMatchObject({ siteKind: 'ocean' })
  })
  it('keeps Hokkaido, overseas and seaside land requests on land', () => {
    expect(parseRequest('北海道に5MWのデータセンターを建てたい')).toMatchObject({ siteKind: 'land', region: 'ishikari' })
    expect(parseRequest('海外の候補と比べたい')).toMatchObject({ siteKind: 'land' })
    expect(parseRequest('海沿いの土地に建てたい')).toMatchObject({ siteKind: 'land' })
  })

  it('opens the sample a request names, and no sample for an address that none covers', () => {
    const asked = '千葉県印西市鹿黒南でIT 10MW、2029年4月受電希望'
    expect(parseRequest(asked)).toMatchObject({ mw: 10, region: 'inzai', supplyDate: '2029-04-01' })
    expect(parseRequest('印西で10MW、2030年12月15日に受電したい').supplyDate).toBe('2030-12-15')
    expect(parseRequest('印西で10MW').supplyDate).toBe('')
    expect(sampleFor(asked, 'inzai')).toEqual({ sample: expect.objectContaining({ id: 'inzai-kaguro' }) })
    expect(sampleFor('白井市で10MWのデータセンター', 'inzai').sample?.id).toBe('shiroi')
    expect(sampleFor('Kaguro Minami, Inzai 10 MW', 'inzai').sample?.id).toBe('inzai-kaguro')
    // A region, a municipality alone or a general word still opens the region's first sample.
    for (const prompt of ['印西で10MW', '千葉県印西市に10MWのデータセンターを建てたい', '印西市の候補地を探して', '印西市周辺で30MW', '印西市10MW', 'A 30 MW site in Inzai'])
      expect(sampleFor(prompt, 'inzai'), prompt).toEqual({ sample: expect.objectContaining({ id: 'inzai-upland' }) })
    // A town or lot that no sample covers is handed to the address search, never swapped for another parcel.
    expect(sampleFor('千葉県印西市大森2364-2に20MW', 'inzai')).toEqual({ address: '千葉県印西市大森2364-2' })
    expect(sampleFor('印西市牧の原で30MWを検討', 'inzai')).toEqual({ address: '印西市牧の原' })
    expect(sampleFor('北海道石狩市新港南1丁目に5MW', 'ishikari')).toEqual({ address: '北海道石狩市新港南1丁目' })
    expect(sampleFor('北海道に5MWのデータセンターを建てたい', 'ishikari').sample?.id).toBe('ishikari')
  })

  it('sends an address outside the bundled municipalities to the map, even if its prefecture matches a sample region', () => {
    const prompt = '東京都江東区新木場'
    expect(sampleFor(prompt, parseRequest(prompt).region)).toEqual({ address: prompt })
    expect(sampleFor(`${prompt}で20MW`, 'tama')).toEqual({ address: prompt })
  })
})
