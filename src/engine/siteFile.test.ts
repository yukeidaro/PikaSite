import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { DOMParser } from '@xmldom/xmldom'
import { strToU8, zipSync } from 'fflate'
import { combinedSite, exportKml, parseSite, readSite, siteFileMessage } from './siteFile'
import { text, type Evaluation } from '../types'

const ring = [[140, 35], [140.002, 35], [140.002, 35.002], [140, 35]]
const polygon = (altitude: boolean) => '<Polygon><outerBoundaryIs><LinearRing><coordinates>' +
  ring.map(point => (altitude ? [...point, 25] : point).join(',')).join(' ') +
  '</coordinates></LinearRing></outerBoundaryIs></Polygon>'
const kml = (geometry: string) => '<kml><Document><Placemark>' + geometry + '</Placemark></Document></kml>'
beforeAll(() => vi.stubGlobal('DOMParser', DOMParser))
afterAll(() => vi.unstubAllGlobals())
describe('site file import', () => {
  it.each([true, false])('reads a KML polygon; includes altitude %s', altitude => {
    expect(parseSite(kml(polygon(altitude)), 'kml')[0].shape.geometry.coordinates).toEqual([ring])
  })
  it('lists each polygon in mixed KML geometry', () => {
    const mixed = '<MultiGeometry><Point><coordinates>140,35</coordinates></Point>' + polygon(false) + polygon(true) + '</MultiGeometry>'
    const entries = parseSite(kml(mixed), 'kml')
    expect(entries).toHaveLength(2)
    expect(combinedSite(entries).shape).toBeTruthy()
  })
  it('reads a GeoJSON collection and drops altitude', () => {
    const json = JSON.stringify({ type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: null },
      { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: [[ring.map(p => [...p, 3])]] } },
    ] })
    expect(parseSite(json, 'geojson')[0].shape.geometry.coordinates).toEqual([ring])
  })
  it('keeps named GeoJSON parts and only unions parcels that meet along an edge', () => {
    const parts = (offset: number) => parseSite(JSON.stringify({ type: 'Feature', properties: { name: 'Offer' }, geometry: {
      type: 'MultiPolygon', coordinates: [0, offset].map(x => [[[140+x,35],[140.002+x,35],[140.002+x,35.002],[140+x,35.002],[140+x,35]]]),
    } }), 'geojson')
    expect(parts(.01).map(e => e.name)).toEqual(['Offer', 'Offer'])
    expect(combinedSite(parts(.01))).toMatchObject({ shape: null, reason: { en: 'Parcels do not share an edge or overlap.' } })
    expect(combinedSite(parts(.002)).shape?.geometry.type).toBe('Polygon')
  })
  it('opens a zipped doc.kml and rejects an empty archive', async () => {
    const zipped = (name: string) => new File([Uint8Array.from(zipSync({ [name]: strToU8(kml(polygon(false))) })).buffer], 'parcel.kmz')
    expect((await readSite(zipped('doc.kml')))[0].shape.geometry.coordinates).toEqual([ring])
    const multi = zipSync({ 'doc.kml': strToU8(kml(polygon(false))), 'plots/strip.kml': strToU8(kml(polygon(true))) })
    expect((await readSite(new File([Uint8Array.from(multi).buffer], 'offer.kmz'))).map(part => part.name)).toEqual(['doc.kml', 'plots/strip.kml'])
    await expect(readSite(zipped('other.txt'))).rejects.toThrow('archive')
  })
  it('explains wrong files and missing geometry in both languages', () => {
    for (const [value, ext] of [['hello', 'txt'], ['', 'kml'], ['<kml/>', 'kml'], ['{}', 'json']]) {
      expect(() => parseSite(value, ext)).toThrow()
      try { parseSite(value, ext) } catch (error) {
        expect(siteFileMessage(error).ja).toBeTruthy()
        expect(siteFileMessage(error).en).toBeTruthy()
      }
    }
  })
  it.each([ring.slice(0, -1), ring.map(([x, y]) => [x - 100, y]), ring.map(([x, y]) => [140 + (x - 140) * 100, y]), ring.map(([x, y]) => [140 + (x - 140) / 100, y])])('rejects invalid boundaries', (...points) => {
    expect(() => parseSite(JSON.stringify({ type: 'Polygon', coordinates: [points] }), 'json')).toThrow()
  })
  it('exports the parcel and candidate paths with XML-safe names', () => {
    const shape = parseSite(kml(polygon(false)), 'kml')[0].shape
    const site = { id: 'parcel', polygon: shape, name: text('A & B', 'A & B'), location: text('', '') }
    const output = exportKml(site, { candidates: [{ straight: ring, road: null, candidateName: 'A < B' }] } as Evaluation, 'en')
    const doc = new DOMParser().parseFromString(output, 'application/xml')
    expect(doc.getElementsByTagName('Placemark').length).toBe(2)
    expect(doc.getElementsByTagName('name')[1].textContent).toBe('A < B · Straight line')
    expect(parseSite(output, 'kml')[0].shape).toEqual(shape)
  })
})
