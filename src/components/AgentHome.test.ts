import { describe, expect, it } from 'vitest'
import { parseRequest, requestedPlace } from './AgentHome'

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
})
