import { area, bboxPolygon, lineString, polygon } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import { scanCorridor, type Candidate, type RailwayLand } from './corridor'
import { currentUse, matchRegistry, roadAccess } from './corridorLand'
import { PROPOSAL, proposalRank, shortlistOrder, type RankEvidence } from './corridorRank'
import { corridorSupply, liquefactionHazard, rasterHazard } from './corridorProposal'
import { siteClipper, subtractArea } from './features'
import { summarizeRaster } from './raster'

const site = bboxPolygon([137.7, 34.7, 137.701, 34.701])
const candidate: Candidate = { id: 1, polygon: site, areaM2: 10000, zone: 10, planning: '22130', source: 'zoning',
  flood: null, floodKnown: 1, elevated: false, substation: null, residentialM: null, rating: 'review', reason: 'proximityUnknown' }
const absent: RankEvidence = { currentUse: 'unknown', mostlyTraffic: null, clearM2: null,
  hazards: Array(7).fill(null), voltageMatches: null, routeKm: null, homesM: null, roadM: null, roadWidthM: null,
  registryMatched: false, terrainKnown: false }

describe('railway proposal evidence', () => {
  it('keeps railway land in residential zoning without claiming flood knowledge', async () => {
    const rail: RailwayLand = { ...site, id: 'way/1', properties: { railwayArea: 'yard', operatorTagged: true, nameTagged: false } }
    const result = await scanCorridor(site, [{ shape: site, code: 5, planning: '22130' }], [], null, null, [], null, 1000,
      new AbortController().signal, [rail, { ...rail, id: 'way/2' }])
    expect(result.candidates).toHaveLength(1)
    expect(result.candidates[0]).toMatchObject({ source: 'railway', zone: 5, rating: 'review', flood: null, floodKnown: 0,
      railwayLand: { id: 'way/1', operatorTagged: true } })
    expect(result.floodMissingShare).toBe(1)
  })

  it('awards only substantiated points, and penalizes missing inputs and residential zoning separately', () => {
    const score = proposalRank(candidate, absent)
    expect(score.points).toMatchObject({ power: 0, hazards: 0, vacancy: 0, area: 0, homes: 0, road: 0 })
    const known = { ...absent, voltageMatches: true, routeKm: 3, hazards: Array(7).fill({ id: 'flood', known: 1, affected: 0, material: 0, severe: false }) }
    const land = proposalRank({ ...candidate, source: 'railway', zone: 5 }, known)
    expect(land.points).toMatchObject({ railway: PROPOSAL.weights.railway, power: PROPOSAL.weights.power, zoning: 0, hazards: PROPOSAL.weights.hazards })
    expect(land.constraints).toEqual(['residentialZoning'])
    expect(land.confidence).toBeGreaterThan(score.confidence)
    const lostRoute = proposalRank(candidate, { ...known, routeKm: null })
    expect(lostRoute.points.power).toBe(0)
    expect(lostRoute.confidence).toBeLessThan(land.confidence)
  })

  it.each(['flood', 'surge', 'tsunami'] as const)('constrains %s only for a meaningful share in a deep enough band', id => {
    const wet = (rgba: number[]) => ({ status: 'ok' as const, rgba: Uint8ClampedArray.from(rgba) })
    const depth = wet([255, 216, 192, 255])
    const shallow = wet([247, 245, 169, 255])
    const other = { status: 'outside' as const }
    const ranked = (samples: Parameters<typeof summarizeRaster>[0]) =>
      proposalRank(candidate, { ...absent, hazards: [rasterHazard(id, summarizeRaster(samples, true))] })
    const borderline = ranked([depth, ...Array(49).fill(other)])
    expect(borderline.constraints).toEqual([id])
    expect(borderline.points.hazards).toBeLessThan(ranked(Array(50).fill(other)).points.hazards)
    expect(ranked([depth, ...Array(50).fill(shallow)]).constraints).toEqual([])
    expect(ranked([{ status: 'error' }]).constraints).toEqual([])
  })

  it('uses the whole-site denominator for PL constraints and explains a severe flag with measured PL', () => {
    const grid = (start: number, end: number, pl: number) => ({ ...bboxPolygon([start, 34.7, end, 34.701]), properties: { pl } })
    const severe = liquefactionHazard(site, [grid(137.7, 137.7005, 20.72)])
    expect(severe).toMatchObject({ id: 'liquefaction', pl: 20.72, severe: true, value: { ja: 'PL 20.72' } })
    expect(severe.material).toBeCloseTo(.5)
    const moderate = liquefactionHazard(site, [grid(137.7, 137.701, 8.07)])
    expect(moderate.severe).toBe(false)
    expect(proposalRank(candidate, { ...absent, hazards: [moderate] }).constraints).toEqual(['liquefaction'])
    const sliver = liquefactionHazard(site, [grid(137.7, 137.70001, 30)])
    expect(sliver.severe).toBe(false)
    expect(proposalRank(candidate, { ...absent, hazards: [sliver] }).constraints).toEqual([])
    expect(liquefactionHazard(site, [])).toMatchObject({ value: null, material: null, severeFraction: null })
  })

  it('preserves the scan asset and distance instead of swapping to a voltage match', () => {
    const station = { id: 'way/1', name: null, voltageTag: '66000', voltages: [66000], coordinates: [137.7, 34.7], km: 2.178 }
    expect(corridorSupply(station, [6600])).toMatchObject({ id: 'way/1', registeredName: null, km: station.km, voltage: 66000, outsideGuide: true })
    expect(corridorSupply(null, [6600])).toBeNull()
  })

  it('never infers vacant land from unmapped buildings and splits clear land across a footprint', () => {
    expect(currentUse(site, [])).toMatchObject({ currentUse: 'unknown', buildingShare: null, clearM2: null })
    const parking = { ...site, properties: { amenity: 'parking' } }
    expect(currentUse(site, [parking])).toMatchObject({ currentUse: 'parking', parkingShare: 1 })
    const footprint = { ...bboxPolygon([137.7004, 34.6999, 137.7006, 34.7011]), properties: { building: 'yes' } }
    const land = currentUse(site, [parking, footprint])
    expect(land.currentUse).toBe('built')
    expect(land.buildingShare).toBeCloseTo(.2, 2)
    expect(land.buildingFreeM2! / candidate.areaM2).toBeLessThan(.5)
  })

  it('only snaps connected, essentially contained lots with enough coverage', () => {
    const lot = { ...site, properties: { 市区町村コード: '22138', 地番: '1', 出典: 'Registry|https://example.invalid/lot' } }
    expect(matchRegistry(site, [lot]).snap?.geometry).toBeDefined()
    expect(matchRegistry(site, [lot], false)).toMatchObject({ ids: ['22138/-/-/-/-/1'], snap: null })
    const larger = { ...lot, geometry: bboxPolygon([137.699, 34.699, 137.702, 34.702]).geometry }
    const partial = matchRegistry(site, [larger])
    expect(partial.ids).toEqual(['22138/-/-/-/-/1'])
    expect(partial.areaM2).toBeGreaterThan(1000)
    expect(partial.snap).toBeNull()
  })

  it('ranks bare land, grass and farmland ahead of parking regardless of size, and demotes attached and in-use lots', () => {
    const open = (type: NonNullable<Candidate['openLand']>['type'], areaM2: number, attachedParking = false, inUse = false,
      storage = false, freightYard = false): Candidate => ({
      ...candidate, areaM2, openLand: { type, patch: 0, freightYard, attachedParking, thumbnail: null,
        aerial: { samples: 50, coverage: 1, shares: { vegetation: .2, bareSoil: .2, asphalt: .1, roofLike: .1, gravelLike: .3, vehicleLike: 0, clutter: storage ? .2 : 0 },
          sampleTile: null, suggestsStructures: false, suggestsInUse: inUse, suggestsBare: true, suggestsStorage: storage } },
    })
    const brownfield = open('brownfield', 1_000)
    const parking = open('parking', 8_000)
    const attached = open('parking', 20_000, true)
    const grass = open('grass', 2_000)
    const farmland = open('farmland', 10_000)
    const inUse = open('plain', 15_000, false, true)
    const bare = open('plain', 7_000)
    const works = open('construction', 7_000)
    const yard = open('plain', 12_000, false, false, true)
    const freight = { ...open('plain', 20_000, false, false, false, true), source: 'railway' as const }
    const ranked = [attached, parking, grass, freight, farmland, inUse, bare, brownfield, works, yard].sort(shortlistOrder)
    expect(ranked).toEqual([bare, brownfield, grass, farmland, works, parking, inUse, attached, yard, freight])
    expect(proposalRank(parking, absent).points.area).toBeGreaterThan(proposalRank(open('parking', 21_000), absent).points.area)
    expect(proposalRank(parking, absent).points).toMatchObject({ photo: 0, vacancy: 0 })
    expect(proposalRank(yard, absent).points).toMatchObject({ photo: 0, vacancy: 0 })
    expect(proposalRank(bare, absent).points.photo).toBeGreaterThan(0)
    expect(proposalRank(inUse, absent).constraints).toEqual([])
  })

  it('preserves split lot areas across cached clipping windows and excludes holes', () => {
    const bottom = Array.from({ length: 301 }, (_, i) => [137.698 + i * .00002, 34.698])
    const hole = bboxPolygon([137.69985, 34.69985, 137.70015, 34.70015])
    const cut = polygon([[...bottom, [137.704, 34.704], [137.698, 34.704], bottom[0]], hole.geometry.coordinates[0]])
    const lot = { ...bboxPolygon([137.6997, 34.6997, 137.7003, 34.7003]), properties: { 地番: '1' } }
    expect(matchRegistry(cut, [lot]).areaM2).toBeCloseTo(area(lot) - area(hole), 3)
  })

  it('distinguishes footprints wholly inside a parcel from footprints in a hole or outside', () => {
    const hole = bboxPolygon([137.7004, 34.7004, 137.7006, 34.7006])
    const clip = siteClipper(polygon([...site.geometry.coordinates, hole.geometry.coordinates[0]]))
    const footprint = bboxPolygon([137.7001, 34.7001, 137.7002, 34.7002])
    expect(clip(footprint)).toEqual(footprint)
    expect(clip(bboxPolygon([137.70045, 34.70045, 137.70055, 34.70055]))).toBeNull()
    expect(clip(bboxPolygon([137.7011, 34.7011, 137.7012, 34.7012]))).toBeNull()
  })

  it('subtracts obstructions with near-coincident edges without losing the available area', () => {
    const shell = polygon([[[136.88148, 35.16691], [136.88224, 35.16689],
      [136.88129226, 35.16740178263158], [136.88148, 35.16691]]])
    const blocked = polygon([[[136.88148, 35.16691], [136.88179226, 35.16690178],
      [136.88179226, 35.16690179], [136.88184556, 35.16690038], [136.88191165, 35.16689864],
      [136.882, 35.16689632], [136.88165061, 35.16721227], [136.88167359, 35.16699198],
      [136.88148, 35.16691]]])
    const available = subtractArea(shell, blocked)
    expect(available && area(available) / area(shell)).toBeCloseTo(.69, 2)
  })

  it('distinguishes mapped proximity, tagged width and actual road access', () => {
    const segment = [[137.7, 34.69995], [137.701, 34.69995]]
    const privateRoad = lineString(segment, { highway: 'service', access: 'private', width: '5' })
    expect(roadAccess(site, [privateRoad])).toBeNull()
    const publicRoad = lineString(segment, { highway: 'unclassified', width: '4.5 m' })
    expect(roadAccess(site, [publicRoad])).toMatchObject({ widthM: 4.5 })
    expect(roadAccess(site, [lineString(segment, { highway: 'unclassified', width: '4–6' })])?.widthM).toBeNull()
  })
})
