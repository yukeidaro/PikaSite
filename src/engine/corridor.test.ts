import { describe, expect, it } from 'vitest'
import { area, bboxPolygon, booleanPointInPolygon, destination, lineString, multiPolygon, point } from '@turf/turf'
import { classifyCandidate, corridorBuffer, minimumPieces, scanCorridor, zoningClass, type Candidate, type PublicPlan } from './corridor'
import { clusterOpenLand } from './corridorClusters'
import { rectangle } from './geometry'

describe('rail corridor geometry', () => {
  it('buffers the line on both sides by the selected width', () => {
    const origin = [137.73, 34.70]
    const line = lineString([destination(origin, 1, 270).geometry.coordinates, destination(origin, 1, 90).geometry.coordinates])
    const shape = corridorBuffer([line], 200)
    for (const bearing of [0, 180]) {
      expect(booleanPointInPolygon(destination(origin, .19, bearing), shape)).toBe(true)
      expect(booleanPointInPolygon(destination(origin, .21, bearing), shape)).toBe(false)
    }
  })

  it('applies the minimum to each connected polygon, preserving holes', () => {
    const large = bboxPolygon([137.7, 34.7, 137.701, 34.701])
    const hole = bboxPolygon([137.7002, 34.7002, 137.7009, 34.7009])
    const small = bboxPolygon([137.702, 34.7, 137.7022, 34.7002])
    const shape = multiPolygon([[...large.geometry.coordinates, ...hole.geometry.coordinates], small.geometry.coordinates])
    const [piece] = minimumPieces(shape, 1000)
    expect(minimumPieces(shape, 1000)).toHaveLength(1)
    expect(piece.areaM2).toBeCloseTo(area(large) - area(hole))
    expect(minimumPieces(shape, piece.areaM2)).toHaveLength(1)
    expect(minimumPieces(shape, piece.areaM2 + 1)).toHaveLength(0)
  })
})

describe('rail corridor evidence', () => {
  const x = 57841, y = 26024
  const lon = (column: number) => (x + column / 256) / 65536 * 360 - 180
  const lat = (row: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + row / 256) / 65536))) * 180 / Math.PI
  const stripe = (left: number, right: number) => bboxPolygon([lon(left), lat(248), lon(right), lat(8)])
  const corridor = stripe(4, 252)
  const coverage: [number, number, number, number] = [lon(0), lat(256), lon(256), lat(0)]
  const zones = [{ shape: stripe(4, 190), code: 10, planning: '22130' }, { shape: stripe(190, 210), code: 13, planning: '22130' }]

  it('excludes all residential zoning and reserves promising for checked screening inputs', () => {
    for (const code of [1, 2, 3, 4, 5, 6, 7, 13]) expect(zoningClass(code)).toBe('residential')
    for (const code of [8, 9, 10, 11, 12]) expect(zoningClass(code)).toBe('eligible')
    expect(zoningClass(0)).toBe('unknown')
    expect(classifyCandidate(null, false, 10, 0)).toEqual({ rating: 'promising', reason: 'eligible' })
    expect(classifyCandidate(null, true, 10, 0).reason).toBe('elevated')
    expect(classifyCandidate(null, false, null, 0).reason).toBe('proximityUnknown')
    expect(classifyCandidate({ lower: .5, upper: 3 }, false, 10, 0).reason).toBe('flood')
  })

  it('cuts severe pixels, handles shallow and unknown colors, and does not fill zoning gaps', async () => {
    const pixels = new Uint8ClampedArray(256 * 256 * 4)
    for (let row = 0; row < 256; row++) for (const [left, right, rgb] of [
      [80, 100, [255, 183, 183, 255]], [130, 150, [1, 2, 3, 255]], [175, 180, [255, 216, 192, 255]],
    ] as const) for (let col = left; col < right; col++) pixels.set(rgb, (row * 256 + col) * 4)
    const closest = point([lon(24), lat(50)], { name: 'Test substation' }, { id: 'node/1' })
    const farther = point([lon(253), lat(50)], { voltage: '6600' }, { id: 'node/2' })
    const result = await scanCorridor(corridor, zones, [{ x, y, pixels, retrievedAt: '2026-01-01' }], stripe(8, 12),
      coverage, [closest, farther], coverage, 1000, new AbortController().signal)
    expect(result.candidates).toHaveLength(3)
    expect(result.candidates.some(candidate => candidate.elevated && candidate.reason === 'elevated')).toBe(true)
    expect(result.candidates.some(candidate => candidate.flood?.upper === 3 && candidate.reason === 'flood')).toBe(true)
    expect(result.candidates.every(candidate => candidate.substation !== null && candidate.residentialM !== null)).toBe(true)
    expect(result.candidates.find(candidate => candidate.elevated)?.substation).toMatchObject({ id: 'node/1', name: 'Test substation', voltageTag: null })
    const at = (column: number) => [lon(column), lat(128)]
    for (const column of [90, 200]) expect(booleanPointInPolygon(at(column), result.unsuitable!)).toBe(true)
    for (const column of [140, 230]) expect(booleanPointInPolygon(at(column), result.missing!)).toBe(true)
    for (const column of [90, 140, 200, 230]) expect(result.candidates.some(candidate => booleanPointInPolygon(at(column), candidate.polygon))).toBe(false)
  })

  it('distinguishes unbundled flood coverage from an official 404', async () => {
    const signal = new AbortController().signal
    const missing = await scanCorridor(corridor, zones, [], null, coverage, [], null, 1000, signal)
    expect(missing.candidates).toEqual([])
    expect(missing.missingShare).toBe(1)
    const outside = await scanCorridor(corridor, zones, [{ x, y, outside: true, retrievedAt: '2026-01-01' }], null, coverage, [], null, 1000, signal)
    expect(outside.candidates).toHaveLength(1)
    expect(outside.candidates[0]).toMatchObject({ flood: null, substation: null, rating: 'review' })
    expect(outside.missingShare).toBeLessThan(1)
  })

  it('reports closer traction separately and leaves grid proximity unknown if only traction is mapped', async () => {
    const utility = point([lon(250), lat(130)], { substationKind: 'grid' }, { id: 'way/1' })
    const traction = point([lon(96), lat(128)], { substationKind: 'traction', voltage: '6600' }, { id: 'way/2' })
    const industrial = point([lon(96), lat(128)], { substationKind: 'other', voltage: '6600' }, { id: 'way/3' })
    const scan = (assets: typeof utility[]) => scanCorridor(corridor, zones, [{ x, y, outside: true, retrievedAt: '2026-01-01' }],
      null, coverage, assets, coverage, 1000, new AbortController().signal)
    const [withGrid] = (await scan([utility, traction, industrial])).candidates
    expect(withGrid.substation?.id).toBe('way/1')
    expect(withGrid.traction?.id).toBe('way/2')
    expect(withGrid.traction!.km).toBeLessThan(withGrid.substation!.km)
    const [withoutGrid] = (await scan([traction, industrial])).candidates
    expect(withoutGrid).toMatchObject({ substation: null, traction: { id: 'way/2' }, reason: 'proximityUnknown' })
  })

  it('flags positive area of a published plan, not a shared edge', async () => {
    const properties = { id: 'test', status: 'soundingResults', source: 'https://example.invalid/notice',
      geometrySource: 'https://example.invalid/outline', publishedOn: '2026-01-01', retrievedOn: '2026-01-02' } as const
    const plans: PublicPlan[] = [{ ...stripe(10, 15), properties }, { ...stripe(190, 210), properties: { ...properties, id: 'edge' } }]
    const result = await scanCorridor(corridor, zones, [{ x, y, outside: true, retrievedAt: '2026-01-01' }],
      null, coverage, [], null, 1000, new AbortController().signal, [], undefined, plans)
    expect(result.candidates[0].publicPlans?.map(plan => plan.id)).toEqual(['test'])
  })

  it('groups nearby lot edges transitively only within their own district without merging parcels', () => {
    const origin = [137.73, 34.70]
    const lot = (id: number, offsetM: number, district?: number): Candidate => {
      const polygon = rectangle(destination(origin, offsetM / 1000, 90).geometry.coordinates, 60, 50)
      return { id, polygon, areaM2: area(polygon), district, zone: null, planning: null, source: 'zoning', flood: null,
        floodKnown: 1, elevated: null, substation: null, residentialM: null, rating: 'review', reason: 'proximityUnknown' }
    }
    const lots = [lot(1, 0, 1), lot(2, 205, 1), lot(3, 410, 1), lot(4, 620.5, 1), lot(5, 60, 2), lot(6, 50)]
    expect([...clusterOpenLand(lots)]).toEqual([[1, 1], [2, 1], [3, 1]])
  })

  it('cuts severe flood on both sides of a flood tile boundary', async () => {
    const extent = stripe(4, 508)
    const pixels = new Uint8ClampedArray(256 * 256 * 4)
    for (let row = 0; row < 256; row++) for (let col = 80; col < 100; col++)
      pixels.set([255, 183, 183, 255], (row * 256 + col) * 4)
    const result = await scanCorridor(extent, [{ shape: extent, code: 10, planning: '22130' }],
      [x, x + 1].map(x => ({ x, y, pixels, retrievedAt: '2026-01-01' })), null, null, [], null, 1000, new AbortController().signal)
    expect(result.candidates).toHaveLength(3)
    for (const col of [90, 346]) expect(booleanPointInPolygon([lon(col), lat(128)], result.unsuitable!)).toBe(true)
    expect(result.floodMissingShare).toBeLessThan(1e-8)
  })
})
