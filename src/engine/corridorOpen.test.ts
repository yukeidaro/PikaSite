import { area, bbox, bboxPolygon, feature, featureCollection, polygon, transformRotate, union } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import { pixelLocation, worldPixel } from '../data'
import { scanCorridor } from './corridor'
import { rectangle } from './geometry'
import { aerialSignal, fitsOpenWidth, openLandFor, screenOpen, type OpenPatch, type OpenSource } from './corridorOpen'

describe('open-land screening', () => {
  it('clips supplied open patches to the scan and refuses a narrow remnant even above 1,000 m²', async () => {
    const coverage = bboxPolygon([137.7, 34.7, 137.71, 34.71])
    const band = bboxPolygon([137.7, 34.7, 137.71, 34.705])
    const patch = (bounds: Parameters<typeof bboxPolygon>[0]): OpenPatch => {
      const { geometry } = bboxPolygon(bounds)
      return feature(geometry, { type: 'parking', grid: [1, 1, 1, ''], rail: null, patch: 3 })
    }
    const [x, y] = worldPixel([137.705, 34.7025], 16).map(value => Math.floor(value / 256))
    const narrow = patch([137.701, 34.701, 137.705, 34.7011])
    const nearEdge = patch([137.707, 34.704, 137.708, 34.707])
    const outside = bboxPolygon([137.707, 34.7051, 137.708, 34.706])
    const open = { coverage, features: [narrow, nearEdge], photos: {}, largeBuildingBuffers: [{ ...outside, bbox: bbox(outside) }] }
    const result = await scanCorridor(band, [{ shape: coverage, code: 9, planning: '22130' }],
      [{ x, y, outside: true, retrievedAt: '2026-01-01' }], null, null, [], null, 0, new AbortController().signal, [],
      open)
    expect(fitsOpenWidth(narrow)).toBe(false)
    expect(result.excludedPatches).toEqual({ narrow: [3] })
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({ zone: 9, source: 'zoning', openLand: { type: 'parking', attachedParking: false } })
    expect(openLandFor(nearEdge, nearEdge.properties, open, [137.7075, 34.705], bbox(nearEdge)).attachedParking).toBe(true)
    expect(result.candidates[0].polygon.geometry.coordinates[0].every(([, y]) => y <= 34.705)).toBe(true)
  })

  it('counts classified pixels only inside the clipped outline, distinguishing unknown from other', () => {
    const [x, y] = worldPixel([137.7, 34.7], 18).map(Math.floor)
    const rect = (a: number, b: number, north = -1, south = 43) => {
      const [w, n] = pixelLocation(x + a, y + north, 18)
      const [e, s] = pixelLocation(x + b, y + south, 18)
      return bboxPolygon([w, s, e, n])
    }
    const outer = rect(-1, 44, -2, 44)
    const interior = rect(22, 43)
    const outline = polygon([outer.geometry.coordinates[0], interior.geometry.coordinates[0]])
    const grid = btoa(String.fromCharCode(...Array.from({ length: 8 }, () => [4, 1, 4, 5, 2, 3, 6, 6]).flat()))
    expect(aerialSignal(outline, [x, y, 8, grid])).toMatchObject({
      samples: 32, coverage: 1, shares: { roofLike: .5, vegetation: .25, bareSoil: 0, asphalt: 0 }, suggestsStructures: true,
    })
    expect(aerialSignal(interior, [x, y, 8, grid])).toMatchObject({
      samples: 16, coverage: .5, shares: { roofLike: 0, vegetation: 0, bareSoil: .5, asphalt: .5 }, suggestsStructures: null,
    })
    const classes = btoa(String.fromCharCode(...Array.from({ length: 8 }, () => [2, 7, 7, 7, 3, 3, 8, 8]).flat()))
    expect(aerialSignal(outer, [x, y, 8, classes])).toMatchObject({
      shares: { bareSoil: .125, gravelLike: .375, vehicleLike: .25 }, suggestsBare: true, suggestsInUse: true,
    })
    const clutter = btoa(String.fromCharCode(...Array.from({ length: 8 }, () => [2, 23, 7, 23, 3, 3, 3, 3]).flat()))
    expect(aerialSignal(outer, [x, y, 8, clutter])).toMatchObject({
      shares: { bareSoil: .125, gravelLike: .375, vehicleLike: 0 }, suggestsStorage: true, suggestsInUse: false, suggestsBare: true,
    })
    expect(aerialSignal(rect(1, 13), [x, y, 8, clutter])).toMatchObject({ suggestsStorage: null })
  })
  describe('exclusions', () => {
    const center = [137.7, 34.7]
    const patch = rectangle(center, 90, 32)
    const source: OpenSource = { type: 'plain', grid: [1, 1, 1, ''], rail: null, patch: 0 }
    const unknown = aerialSignal(patch, source.grid)
    const bare = { ...unknown, suggestsBare: true, suggestsStructures: false, suggestsInUse: false }

    it('uses majority overlap of the clipped candidate for mapped grounds and readjustment', () => {
      const east = bboxPolygon([center[0], 34.69, 137.71, 34.71])
      const west = bboxPolygon([137.69, 34.69, center[0], 34.71])
      const mostlyEast = rectangle([137.7002, 34.7], 90, 32)
      const masks = { school: east, park: west, readjustment: east }
      expect(screenOpen(mostlyEast, area(mostlyEast), { ...source, masks }, bare))
        .toEqual({ reasons: ['school'], readjustment: true })
    })

    it('rejects skinny, elongated and near-river strips independently of orientation', () => {
      const skinny = transformRotate(rectangle(center, 110, 24), 42)
      const long = transformRotate(rectangle(center, 192, 30), 42)
      const reasonable = transformRotate(rectangle(center, 170, 30), 42)
      for (const piece of [skinny, long]) expect(screenOpen(piece, area(piece), source, bare).reasons).toEqual(['narrow'])
      const bulged = union(featureCollection([rectangle(center, 100, 23), rectangle(center, 30, 28)]))
      if (bulged?.geometry.type !== 'Polygon') throw new Error('Expected a single test shape')
      const strip = feature(bulged.geometry)
      expect(fitsOpenWidth(strip)).toBe(true)
      expect(screenOpen(strip, area(strip), source, bare).reasons).toEqual(['narrow'])
      expect(screenOpen(reasonable, area(reasonable), source, bare).reasons).toEqual([])
      expect(screenOpen(patch, area(patch), { ...source, masks: { riverStrip: patch } }, bare).reasons).toEqual(['riverStrip'])
      const broad = rectangle(center, 90, 41)
      expect(screenOpen(broad, area(broad), { ...source, masks: { riverStrip: broad } }, bare).reasons).toEqual([])
    })

    it('keeps mapped construction only with bare-ground evidence and no structure signal', () => {
      const work: OpenSource = { ...source, type: 'construction' }
      expect(screenOpen(patch, area(patch), work, unknown).reasons).toEqual(['constructionUnverified'])
      expect(screenOpen(patch, area(patch), work, bare).reasons).toEqual([])
      expect(screenOpen(patch, area(patch), work, { ...bare, suggestsStructures: true }).reasons).toEqual(['constructionStructure'])
      expect(screenOpen(patch, area(patch), { ...work, masks: { gsiStructure: patch } }, bare).reasons).toEqual(['constructionStructure'])
  })
  })
})
