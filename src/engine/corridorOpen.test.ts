import { bbox, bboxPolygon, feature, polygon } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import { pixelLocation, worldPixel } from '../data'
import { scanCorridor } from './corridor'
import { aerialSignal, fitsOpenWidth, openLandFor, type OpenPatch } from './corridorOpen'

describe('open-land screening', () => {
  it('clips supplied open patches to the scan and refuses a narrow remnant even above 1,000 m²', async () => {
    const coverage = bboxPolygon([137.7, 34.7, 137.71, 34.71])
    const band = bboxPolygon([137.7, 34.7, 137.71, 34.705])
    const patch = (bounds: Parameters<typeof bboxPolygon>[0]): OpenPatch => {
      const { geometry } = bboxPolygon(bounds)
      return feature(geometry, { type: 'parking', grid: [1, 1, 1, ''], rail: null })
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
  })
})
