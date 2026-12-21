import { briefCallouts, facts } from '../components/siteBrief'
import { evaluateSite } from './project'
import { checklist } from './checklist'
import { gridEstimate, routeSummary } from './roadRoute'
import { describe, expect, it } from 'vitest'
import { area, booleanIntersects, booleanWithin, buffer, featureCollection, intersect, lineString, point, polygon, transformRotate } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'
import { DEFAULTS, PRIORITIES, scoringWeights, SCREENING, WEIGHTS } from '../config'
import type { Assets, Evidence, PixelSample, RasterStats, UtilityArea } from '../types'
import { capCategoryScore, evaluate, HAZARD_CAVEAT, intersectZoning, nearestAsset, parseVoltage, parseVoltages, reportMetrics } from './evaluate'
import { consultationDraft } from './draft'
import { coordinates, jstDate, planSummary } from '../format'
import { localProjection, polygonFromVertices, rectangle } from './geometry'
import { createTestFit, equipmentEnvelopes, indicativeVoltage, receivingVoltages } from './layout'
import { decodeDem, decodeFlood, slopeBin, FLOOD_LEGEND, summarizeRaster, summarizeTerrain } from './raster'

const site = rectangle([140.138, 35.801], 280, 220)
const raster = (rgba: number[], count = 10) => summarizeRaster(Array.from({ length: count }, () => ({ status: 'ok', rgba })), true)
const outside = (): RasterStats => summarizeRaster([{ status: 'outside' }])
function evidence(): Evidence {
  return {
    power: {
      state: 'bundled', retrievedAt: '2026-12-04',
      region: { id: 'test', bbox: [139.8, 35.4, 140.5, 36.2], file: '', retrievedAt: '2026-12-04', osmBase: '', counts: {}, endpoint: '' },
      assets: { type: 'FeatureCollection', features: [
        point([140.14, 35.80], { power: 'substation', voltage: '66000;154000', id: 'node/1', name: 'Test fixture' }),
        { type: 'Feature', properties: { power: 'line', voltage: '154000', id: 'way/2' }, geometry: { type: 'LineString', coordinates: [[140.14, 35.79], [140.14, 35.82]] } },
      ] },
    },
    hazards: { flood: raster([0, 0, 0, 0]), surge: outside(), tsunami: outside(), debris: outside(), steep: outside(), landslip: outside() },
    terrain: { mean: 20, relief: 1, meanSlope: 1, maxSlope: 2, count: 100, requested: 100, urls: [], retrievedAt: '2026-12-04' },
    zoning: { features: { type: 'FeatureCollection', features: [] }, source: 'Test fixture', vintage: '2019', retrievedAt: '2026-12-04' },
    sampledAt: '2026-12-04T17:00:00Z',
  }
}

describe('published raster decoding', () => {
  it('uses every official flood color and never invents a midpoint or open-ended upper bound', () => {
    expect(decodeFlood([248, 225, 166, 255])).toEqual({ lower: .5, upper: 1 })
    expect(decodeFlood([255, 255, 179, 255])).toEqual({ lower: 0, upper: .3 })
    for (const bin of FLOOD_LEGEND) expect(decodeFlood([...bin.rgb, 255])).toEqual({ lower: bin.lower, upper: bin.upper })
    expect(decodeFlood([255, 0, 0, 255])).toBeNull()
    expect(decodeFlood([0, 0, 0, 0])).toEqual({ lower: 0, upper: 0 })
    const stats = raster([220, 122, 220, 255])
    expect(stats.meanLower).toBe(20)
    expect(stats.meanUpper).toBeNull()
  })
  it('distinguishes official 404 coverage, network failure, transparent pixels and unrecognized colors', () => {
    expect(outside()).toMatchObject({ state: 'outside', known: 1, outside: 1, classified: 0, unknown: 0 })
    expect(summarizeRaster([{ status: 'error' }], true).state).toBe('error')
    expect(raster([0, 0, 0, 0])).toMatchObject({ state: 'outside', known: 10, outside: 10, classified: 0, unknown: 0, affected: 0 })
    const stats = raster([123, 123, 123, 255])
    expect(stats.known).toBe(0)
    expect(stats.unclassified).toBe(10)
    expect(stats.unknown).toBe(10)
    expect(stats.maxLower).toBeNull()
  })
  it('uses all interior pixels as the denominator, retaining unknown portions', () => {
    const pixels: PixelSample[] = [{ status: 'ok', rgba: [255, 183, 183, 255] }, { status: 'outside' }, { status: 'ok', rgba: [0, 0, 0, 0] }, { status: 'error' }]
    const stats = summarizeRaster(pixels, true)
    expect(stats.state).toBe('partial')
    expect(stats).toMatchObject({ known: 3, classified: 1, outside: 2, unknown: 1 })
    expect(stats.severe / stats.total).toBe(.25)
    expect(stats.meanLower).toBe(1)
    expect(stats.meanUpper).toBeCloseTo(5 / 3)
    expect(summarizeRaster(pixels.slice(0, 3), true).state).toBe('ok')
  })
  it('decodes signed DEM heights, zero elevation and the official no-data sentinel', () => {
    expect(decodeDem([0, 4, 210, 255])).toBe(12.34)
    expect(decodeDem([255, 255, 156, 255])).toBe(-1)
    expect(decodeDem([0, 0, 0, 255])).toBe(0)
    expect(decodeDem([128, 0, 0, 255])).toBeNull()
    expect(decodeDem([0, 0, 0, 0])).toBeNull()
  })
  it('derives slope from both finite-difference axes and preserves missing neighbor uncertainty', () => {
    const terrain = summarizeTerrain([{ x: 0, y: 0, elevation: 0 }, { x: 1, y: 0, elevation: 10 }, { x: 0, y: 1, elevation: 10 }, { x: 1, y: 1, elevation: null }], 10)
    expect(terrain.maxSlope).toBeCloseTo(Math.atan(Math.sqrt(2)) * 180 / Math.PI)
    expect(terrain.relief).toBe(10)
    expect(summarizeTerrain([{ x: 0, y: 0, elevation: null }], 10).mean).toBeNull()
  })
})

describe('evidence-led evaluation', () => {
  it('weights 5.47% mapped zoning with 94.53% neutral unknown evidence, not 10/10', () => {
    const data = evidence()
    const zone = rectangle([140.138, 35.801], 280 * .0547, 220)
    zone.properties = { A29_004: 10, A29_006: 60, A29_007: 200 }
    data.zoning.features.features = [zone]
    const result = evaluate(site, DEFAULTS, data)
    const regulation = result.categories.find(c => c.id === 'regulation')!
    expect(regulation.score).toBe(5.3)
    expect(regulation.verdict).toBe('unknown')
    for (const metric of regulation.metrics.filter(m => m.scored !== false)) {
      expect(metric.verdict).toBe('unknown')
      expect(metric.confidence).toBe('unknown')
      expect(metric.knownFraction).toBeCloseTo(.0547, 3)
    }
    expect(regulation.metrics[0].value.en).toContain('No public data for 94.5% of the site')
    expect(result.evidenceWarnings.some(w => w.code === 'zoning-unknown')).toBe(true)
  })
  it('ignores boundary contacts and never rejects minor residential overlap on mostly unknown land', () => {
    const data = evidence()
    const [sw, se, ne] = site.geometry.coordinates[0]
    const adjacent = polygon([[[se[0], sw[1]], [se[0] + .001, sw[1]], [se[0] + .001, ne[1]], [se[0], ne[1]], [se[0], sw[1]]]], { A29_004: 1, A29_006: 10, A29_007: 20 })
    const corner = polygon([[[ne[0], ne[1]], [ne[0] + .001, ne[1]], [ne[0] + .001, ne[1] + .001], [ne[0], ne[1] + .001], [ne[0], ne[1]]]], adjacent.properties)
    for (const zone of [adjacent, corner]) {
      data.zoning.features.features = [zone]
      const overlap = intersectZoning(site, data.zoning)
      expect(overlap.matches).toHaveLength(0)
      expect(overlap.coverage).toBeUndefined()
      expect(evaluate(site, DEFAULTS, data).knockouts.some(w => w.code === 'residential')).toBe(false)
    }
    for (const fraction of [.001, .01, .019, .025, .0848]) {
      const zone = rectangle([140.138, 35.801], 280 * fraction, 220)
      zone.properties = { A29_004: 1 }
      data.zoning.features.features = [zone]
      const result = evaluate(site, DEFAULTS, data)
      expect(result.knockouts.some(w => w.code === 'residential')).toBe(false)
      expect(result.verdict).toBe('caution')
      expect(result.categories.flatMap(c => c.metrics).find(m => m.id === 'zoning')?.verdict).toBe('caution')
      expect(result.evidenceWarnings.find(w => w.code === 'residential')?.en).toContain('confirm majority-zone rule with the municipality')
    }
  })
  it.each([
    [.025, 1, false], [.09, 1, false], [.5, 1, false], [.51, 1, true],
    [.6, .79, false], [.41, .8, true], [.4, .8, false],
  ])('rejects only residential majority %s with sufficient known coverage %s', (residential, known, rejected) => {
    const [sw, se, ne] = site.geometry.coordinates[0]
    const stripe = (left: number, right: number, code: number) => polygon([[[
      sw[0] + (se[0] - sw[0]) * left, sw[1],
    ], [sw[0] + (se[0] - sw[0]) * right, sw[1]], [sw[0] + (se[0] - sw[0]) * right, ne[1]],
    [sw[0] + (se[0] - sw[0]) * left, ne[1]], [sw[0] + (se[0] - sw[0]) * left, sw[1]]]], { A29_004: code })
    const data = evidence()
    data.zoning.features.features = [stripe(0, residential, 1), stripe(residential, known, 10)]
    const result = evaluate(site, DEFAULTS, data)
    expect(result.knockouts.some(w => w.code === 'residential')).toBe(rejected)
    expect(result.categories.flatMap(c => c.metrics).find(m => m.id === 'zoning')?.verdict).toBe(rejected ? 'fail' : 'caution')
  })
  it.each([undefined, null, '', 'bad', 0, 14, 999, 1.5, [], true])('keeps unsupported zoning category %j unknown even with valid-looking design limits', code => {
    const data = evidence()
    const zone = structuredClone(site)
    zone.properties = { A29_004: code, A29_006: 60, A29_007: 200 }
    data.zoning.features.features = [zone]
    const overlap = intersectZoning(site, data.zoning)
    expect(overlap.knownFraction).toBe(0)
    expect(overlap.coverage).toBeUndefined()
    const regulation = evaluate(site, DEFAULTS, data).categories.find(c => c.id === 'regulation')!
    expect(regulation).toMatchObject({ score: 5, verdict: 'unknown' })
  })
  it('keeps malformed coverage / FAR unknown without losing recognized zoning classification', () => {
    const data = evidence()
    const zone = structuredClone(site)
    zone.properties = { A29_004: '10', A29_006: '60%', A29_007: [] }
    data.zoning.features.features = [zone]
    expect(intersectZoning(site, data.zoning)).toMatchObject({ knownFraction: 1, limitsFraction: 0, coverage: undefined, far: undefined })
    expect(evaluate(site, DEFAULTS, data).categories.find(c => c.id === 'regulation')?.score).toBe(7.5)
  })
  it.each(['surge', 'tsunami'] as const)('gates material %s overlap and rejects a majority at ≥3m independently of the score', key => {
    const data = evidence()
    const zone = structuredClone(site)
    zone.properties = { A29_004: 10, A29_006: 60, A29_007: 200 }
    data.zoning.features.features = [zone]
    data.power.assets.features.push(point([140.14, 35.8], { telecom: 'data_center' }), point([140.138, 35.801], { highway: 'primary' }))
    data.hazards[key] = raster([255, 216, 192, 255])
    const shallow = evaluate(site, DEFAULTS, data)
    expect(shallow.score).toBeGreaterThanOrEqual(70)
    expect(shallow.verdict).toBe('caution')
    expect(shallow.evidenceWarnings.some(w => w.code === key)).toBe(true)
    data.hazards[key] = raster([255, 183, 183, 255])
    const severe = evaluate(site, DEFAULTS, data)
    expect(severe.verdict).toBe('fail')
    expect(severe.knockouts.some(w => w.code === key)).toBe(true)
    data.hazards[key] = summarizeRaster([{ status: 'ok', rgba: [255, 183, 183, 255] }, { status: 'outside' }], true)
    expect(evaluate(site, DEFAULTS, data).knockouts.some(w => w.code === key)).toBe(false)
    data.hazards[key] = raster([123, 123, 123, 255])
    expect(evaluate(site, DEFAULTS, data).verdict).not.toBe('pass')
    expect(evaluate(site, DEFAULTS, data).categories.find(c => c.id === 'hazards')?.metrics.find(m => m.id === key)?.verdict).toBe('unknown')
  })
  it('carries severe-terrain platform caveats without fabricating a topographic design', () => {
    const data = evidence()
    data.terrain.maxSlope = 17.3
    data.terrain.relief = 20
    const fit = evaluate(site, DEFAULTS, data).fit
    expect(fit.platformWarning?.en).toContain('plan-area only')
    expect(fit.requiredAreaM2).toBeGreaterThan(0)
  })
  it('uses utility-area metadata independently of demo-region identity', () => {
    const data = evidence()
    data.power.region!.utilityArea = 'kansai'
    data.power.assets.features = [point([140.14, 35.8], { power: 'substation', voltage: '77000;154000' })]
    const first = evaluate(site, { ...DEFAULTS, rackKw: 3 }, data).nearestSupply?.voltage
    data.power.region!.id = 'new-region-in-same-utility-area'
    expect(evaluate(site, { ...DEFAULTS, rackKw: 3 }, data).nearestSupply?.voltage).toBe(first)
    expect(first).toBe(77000)
  })
  it('retains all buses and adding a transmission bus never removes a receiving candidate', () => {
    expect(parseVoltages('275000;154000;77 kV;bad;154000')).toEqual([77000, 154000, 275000])
    for (const [region, tags, expected] of [['osaka', '275000;154000;77000', 77000], ['inzai', '275000;66000', 66000]] as const) {
      const data = evidence()
      data.power.region!.id = region
      data.power.region!.utilityArea = region === 'osaka' ? 'kansai' : 'kanto'
      data.power.assets.features = [point([140.14, 35.8], { power: 'substation', voltage: tags, id: 'node/multibus' })]
      const a = { ...DEFAULTS, rackKw: 3 }
      const result = evaluate(site, a, data)
      expect(result.fit.supplyKw).toBeGreaterThan(10000)
      expect(result.nearestSupply?.voltage).toBe(expected)
      expect(result.nearestSupply?.maxVoltage).toBe(275000)
      expect(result.nearestSupply?.voltages).toContain(expected)
      expect(result.fit.voltage).toBe(`${expected / 1000} kV`)
    }
  })
  it.each([['ishikari', '275000;187000;66000', 187000], ['osaka', '275000;154000;77000', 154000], ['kitakyushu', '220000;110000;66000', 110000]])('uses the %s nominal bus consistently in its draft', (region, voltage, expected) => {
    const data = evidence()
    data.power.region!.id = region
    data.power.region!.utilityArea = ({ ishikari: 'hokkaido', osaka: 'kansai', kitakyushu: 'kyushu' } as Record<string, UtilityArea>)[region]
    data.power.assets.features = [point([140.14, 35.8], { power: 'substation', voltage, name: 'Regional bus fixture' })]
    const parcel = rectangle([140.138, 35.801], 600, 500)
    const result = evaluate(parcel, DEFAULTS, data)
    expect(result.fit.supplyKw).toBeGreaterThan(50000)
    expect(result.nearestSupply?.voltage).toBe(expected)
    const draft = consultationDraft({ id: 'regional', name: { ja: '試験', en: 'Test' }, location: { ja: '', en: '' }, polygon: parcel }, result, { ...DEFAULTS, targetMw: result.fit.itMw }, 'en', null, false)
    expect(draft).toContain(`Requested voltage: ${expected / 1000} kV`)
    expect(draft).toContain(`Regional bus fixture (${expected / 1000} kV`)
  })
  it('does not worsen a decision when compatible zoning becomes known; counts union coverage without double-counting', () => {
    const data = evidence()
    data.power.assets.features.push(point([140.4, 35.8], { telecom: 'data_center' }), point([140.138, 35.801], { highway: 'primary' }))
    const before = evaluate(site, DEFAULTS, data)
    const zone = structuredClone(site)
    zone.properties = { A29_004: 10, A29_006: 60, A29_007: 200 }
    data.zoning.features.features = [zone, structuredClone(zone)]
    const after = evaluate(site, DEFAULTS, data)
    expect(before.verdict).toBe('pass')
    expect(after.verdict).toBe('pass')
    expect(after.score).toBeGreaterThanOrEqual(before.score)
    expect(intersectZoning(site, data.zoning).knownFraction).toBeCloseTo(1)
    const small = rectangle([140.138, 35.801], 28, 22)
    small.properties = zone.properties
    data.zoning.features.features = [small, structuredClone(small)]
    const fraction = intersectZoning(site, data.zoning).knownFraction
    expect(fraction).toBeCloseTo(.01, 3)
    const partial = evaluate(site, DEFAULTS, data)
    const metric = partial.categories.flatMap(c => c.metrics).find(m => m.id === 'zoning')!
    expect(metric.value.en).toContain('No public data for 99% of the site')
    expect(metric.partial).toBe(true)
    expect(partial.completeness).toBeLessThan(after.completeness)
  })
  it('flags measured low ground and keeps missing ocean sources undated', () => {
    const data = evidence()
    data.terrain = { ...data.terrain, requested: 1, count: 1, points: [{ x: 0, y: 0, elevation: 0.5, location: [140.138,35.801] }] }
    const oldParcel = { id: 'parcel-test', ocean: true, name: { ja: '', en: '' }, location: { ja: '', en: '' }, polygon: site }
    const land = evaluateSite(oldParcel, DEFAULTS, data)
    expect(land.ocean).toBeUndefined()
    expect(land.evidenceWarnings.find(w => w.code === 'low-land')?.ja).toBe('標高データなし/低地 — 現況確認')
    const ocean = evaluateSite({ ...oldParcel, id: 'hibikinada-offshore' }, DEFAULTS, data)
    expect(ocean.ocean).toBeDefined()
    const metrics = ocean.categories.flatMap(c => c.metrics)
    expect(metrics.find(m => m.id === 'seabed')?.retrievedAt).toBe('')
    expect(metrics.find(m => m.id === 'depth')?.retrievedAt).toBe('')
    expect(metrics.find(m => m.id === 'sea')?.retrievedAt).toBe(data.terrain.retrievedAt)
  })
  it('keeps DEM transport failure and official no-data unknown while computing a flagged flat-site fit', () => {
    for (const noData of [100, 0]) {
      const data = evidence()
      data.terrain = { ...data.terrain, mean: null, maxSlope: null, meanSlope: null, count: 0, requested: 100, noData }
      const result = evaluate(site, DEFAULTS, data)
      expect(result.verdict).toBe('caution')
      expect(result.fit.itMw).toBeGreaterThan(0)
      expect(result.fit.features.features.length).toBeGreaterThan(0)
      expect(result.knockouts).toHaveLength(0)
      expect(result.evidenceWarnings.find(w => w.code === 'land-unverified')?.en).toContain(noData ? 'Official DEM no-data' : 'DEM request failed')
      expect(result.ocean).toBeUndefined()
      expect(result.evidenceWarnings.some(w => w.code === 'low-land')).toBe(true)
      expect(result.fit.platformWarning?.en).toContain('Flat, serviced')
    }
  })
  it('does not give existing-cluster credit to explicit construction or future-opening data centers', () => {
    const data = evidence()
    data.power.assets.features.push(point([140.138, 35.801], { building: 'data_center', construction: 'yes', name: 'Construction fixture' }))
    data.power.assets.features.push(point([140.138, 35.801], { telecom: 'data_center', start_date: '2030', name: 'Future fixture' }))
    expect(evaluate(site, DEFAULTS, data).nearestDc).toBeNull()
    data.power.assets.features.push(point([140.14, 35.802], { telecom: 'data_center', name: 'Mapped fixture' }))
    expect(evaluate(site, DEFAULTS, data).nearestDc?.name).toBe('Mapped fixture')
  })
  it('bounds printable expansion plans while leaving labeled coordinate order consistent', () => {
    const value = 'Phase 1: 10MW.\nPhase 2: subject to utility confirmation. '.repeat(30)
    const summary = planSummary(value)
    expect(summary.shortened).toBe(true)
    expect(summary.summary.length).toBeLessThanOrEqual(121)
    expect(value.length).toBeGreaterThan(1000)
    expect(coordinates([140.1, 35.8], 'en')).toBe('Latitude 35.800000, longitude 140.100000')
    expect(planSummary('Initial 10 MW')).toEqual({ summary: 'Initial 10 MW', shortened: false })
  })
  it('changes the actual verdict and blocker for an inundated site, not just its score', () => {
    const base = evidence()
    const upland = evaluate(site, DEFAULTS, base)
    base.hazards.flood = raster([255, 183, 183, 255])
    const river = evaluate(site, DEFAULTS, base)
    expect(upland.verdict).not.toBe('fail')
    expect(river.verdict).toBe('fail')
    expect(river.knockouts.some(reason => reason.en.includes('half'))).toBe(true)
    expect(river.score).toBeLessThan(upland.score)
    expect(river.hazardCompleteness).toBe(100)
    expect(river.evidenceWarnings.some(w => w.en.includes('Insufficient hazard evidence'))).toBe(false)
  })
  it('caps hazards monotonically as flood evidence worsens, even when every other hazard passes', () => {
    const data = evidence()
    let previous = 100
    for (const [rgba, expectedScore, verdict] of [
      [[0, 0, 0, 0], 25, 'pass'],
      [[255, 216, 192, 255], 23.3, 'caution'],
      [[255, 183, 183, 255], 5, 'fail'],
      [[220, 122, 220, 255], 5, 'fail'],
    ] as const) {
      data.hazards.flood = raster([...rgba])
      const result = evaluate(site, DEFAULTS, data)
      const hazards = result.categories.find(category => category.id === 'hazards')!
      expect(hazards.metrics.find(metric => metric.id === 'flood')?.verdict).toBe(verdict)
      expect(hazards.metrics.filter(metric => metric.id !== 'flood').every(metric => metric.verdict === 'pass')).toBe(true)
      expect(hazards.score).toBe(expectedScore)
      expect(result.score).toBeLessThanOrEqual(previous)
      previous = result.score
    }
    data.hazards.flood = summarizeRaster([
      ...Array.from({ length: 3 }, () => ({ status: 'ok' as const, rgba: [255, 183, 183, 255] })),
      { status: 'error' }, { status: 'error' },
    ], true)
    const partial = evaluate(site, DEFAULTS, data)
    expect(partial.categories.find(category => category.id === 'hazards')?.score).toBe(5)
    expect(partial.knockouts.some(reason => reason.code === 'flood')).toBe(true)
  })
  it.each(['hazards', 'power', 'site'] as const)('never averages away a decisive failed %s metric or increases a score below its cap', id => {
    const category = evaluate(site, DEFAULTS, evidence()).categories.find(category => category.id === id)!
    const metrics = category.metrics.map(metric => ({ ...metric, verdict: 'pass' as const, decisive: true }))
    let previous = category.weight
    for (const [verdict, fraction] of [['pass', 1], ['caution', 1], ['unknown', 1], ['fail', .2]] as const) {
      const changed = metrics.map((metric, index) => index ? metric : { ...metric, verdict })
      const score = capCategoryScore(id, category.weight, changed)
      expect(score).toBeCloseTo(category.weight * fraction)
      expect(score).toBeLessThanOrEqual(previous)
      expect(capCategoryScore(id, 0, changed)).toBe(0)
      previous = score
    }
    expect(capCategoryScore(id, category.weight, metrics.map(metric => ({ ...metric, verdict: 'fail', decisive: false })))).toBe(category.weight)
  })
  it('retains other voltage classes as caveated candidates without claiming grid capacity', () => {
    const data = evidence()
    data.power.assets.features = [point([140.138, 35.801], { power: 'substation', voltage: '275000' })]
    const result = evaluate(site, DEFAULTS, data)
    const power = result.categories.find(category => category.id === 'power')!
    expect(result.nearestSupply).toMatchObject({ voltage: 275000, outsideGuide: true })
    expect(result.nearestLine).toBeNull()
    expect(power.metrics.find(metric => metric.id === 'route')?.verdict).toBe('caution')
    expect(power.metrics.find(metric => metric.id === 'route')?.detail.en).toContain('outside the indicative')
    expect(result.knockouts).toHaveLength(0)
    expect(result.evidenceWarnings.some(w => w.code === 'grid-unconfirmed')).toBe(false)
    data.power.state = 'unavailable'
    data.power.assets.features = []
    const unknown = evaluate(site, DEFAULTS, data).categories.find(category => category.id === 'power')!
    expect(unknown.score).toBe(17.5)
    expect(unknown.metrics.every(metric => metric.verdict === 'unknown')).toBe(true)
  })
  it('requires strictly more than half the site for the flood knockout', () => {
    const base = evidence()
    base.hazards.flood = summarizeRaster([{ status: 'ok', rgba: [255, 183, 183, 255] }, { status: 'outside' }], true)
    expect(evaluate(site, DEFAULTS, base).knockouts).toHaveLength(0)
  })
  it('never promotes unknown grid capacity, zoning or fiber to measured values', () => {
    const result = evaluate(site, DEFAULTS, evidence())
    const metrics = result.categories.flatMap(c => c.metrics)
    for (const id of ['gridCapacity', 'zoning', 'fiber']) {
      const metric = metrics.find(m => m.id === id)!
      expect(metric.verdict).toBe('unknown')
      expect(metric.confidence).toBe('unknown')
      expect(metric.detail.en.length).toBeGreaterThan(20)
    }
    expect(result.completeness).toBeLessThan(100)
    expect(Object.values(WEIGHTS).reduce((a, b) => a + b)).toBe(100)
    expect(metrics.find(m => m.id === 'lots')?.sourceUrl).toBe('')
    expect(metrics.every(m => (m.id === 'lots' || m.sourceUrl) && m.formula.en && m.formula.ja && m.detail.en && m.detail.ja)).toBe(true)
  })
  it('selects by actual voltage and computes distance to the nearest point of a line', () => {
    expect(parseVoltage('66000;154000')).toBe(154000)
    expect(parseVoltage('66 kV')).toBe(66000)
    expect(parseVoltage('66')).toBeNull()
    expect(parseVoltage('unknown')).toBeNull()
    const nearLine = nearestAsset(point([140, 35]), [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[139.9, 35], [140.1, 35]] } }])
    expect(nearLine!.km).toBeLessThan(.01)
  })
  it('rejects too-small parcels, residential zoning and distant mapped HV infrastructure', () => {
    const base = evidence()
    expect(evaluate(rectangle([140.138, 35.801], 30, 30), DEFAULTS, base).verdict).toBe('fail')
    const residential = structuredClone(site)
    residential.properties = { A29_004: 1, A29_006: 40, A29_007: 80 }
    base.zoning.features.features = [residential]
    expect(evaluate(site, DEFAULTS, base).knockouts.some(r => r.en.includes('residential'))).toBe(true)
    base.zoning.features.features = []
    base.power.assets.features = [point([140.4, 35.8], { power: 'substation', voltage: '154000' })]
    const distant = evaluate(site, DEFAULTS, base)
    expect(distant.knockouts).toHaveLength(0)
    expect(distant.verdict).not.toBe('pass')
    expect(distant.evidenceWarnings.some(r => r.en.includes('utility confirmation'))).toBe(true)
    base.power.state = 'unavailable'
    base.power.assets.features = []
    expect(evaluate(site, DEFAULTS, base).knockouts).toHaveLength(0)
  })
  it('never promotes a no-interior or service-unplaceable parcel regardless of its screening score', () => {
    // 36 × 150 m (0.54 ha): a 16 m strip inside the 10 m setback, too narrow for a hall, its road and N+1 yards.
    for (const parcel of [rectangle([140.138, 35.801], 15, 400), rectangle([140.138, 35.801], 36, 150)]) {
      const result = evaluate(parcel, DEFAULTS, evidence())
      expect(result.fit.itMw).toBe(0)
      expect(result.verdict).toBe('caution')
      expect(result.knockouts).toHaveLength(0)
      expect(result.evidenceWarnings.some(r => r.code === 'no-fit')).toBe(true)
      expect(result.fit.features.features).toHaveLength(0)
    }
  })
  it('keeps verdict severity monotonic when terrain worsens', () => {
    const data = evidence()
    for (const key of Object.keys(data.hazards) as (keyof Evidence['hazards'])[]) data.hazards[key] = raster([0, 0, 0, 0])
    data.power.assets.features.push(
      point([140.4, 35.8], { telecom: 'data_center' }),
      point([140.138, 35.801], { highway: 'primary' }),
    )
    const order = { pass: 0, unknown: 1, caution: 1, fail: 2 }
    const verdicts: string[] = []
    let previous = 0, score = 100
    for (const slope of [2, 6, 16, 40]) {
      data.terrain.maxSlope = slope
      const result = evaluate(site, DEFAULTS, data)
      expect(order[result.verdict]).toBeGreaterThanOrEqual(previous)
      expect(result.score).toBeLessThanOrEqual(score)
      verdicts.push(result.verdict)
      previous = order[result.verdict]; score = result.score
    }
    expect(verdicts).toEqual(['pass', 'caution', 'caution', 'caution'])
  })
  it('counts official outside-area evidence as an estimated pass, permitting a promising upland verdict', () => {
    const data = evidence()
    for (const key of Object.keys(data.hazards) as (keyof Evidence['hazards'])[]) data.hazards[key] = outside()
    const result = evaluate(site, DEFAULTS, data)
    expect(result.verdict).toBe('pass')
    expect(result.hazardCompleteness).toBe(100)
    expect(result.evidenceWarnings.filter(w => w.category === 'hazards')).toHaveLength(0)
    for (const metric of result.categories.find(c => c.id === 'hazards')!.metrics) {
      expect(metric.verdict).toBe('pass')
      expect(metric.confidence).toBe('estimated')
      expect(metric.partial).toBe(false)
      expect(metric.value.en).toContain('Outside published assumed area')
      expect(metric.detail).toEqual(expect.objectContaining({ en: expect.stringContaining(HAZARD_CAVEAT.en), ja: expect.stringContaining(HAZARD_CAVEAT.ja) }))
    }
  })
  it('gates an unqualified positive verdict on genuinely missing critical hazard evidence', () => {
    const data = evidence()
    for (const key of Object.keys(data.hazards) as (keyof Evidence['hazards'])[]) data.hazards[key] = summarizeRaster([{ status: 'error' }])
    const result = evaluate(site, DEFAULTS, data)
    expect(result.verdict).not.toBe('pass')
    expect(result.hazardCompleteness).toBe(0)
    expect(result.evidenceWarnings.some(w => w.en.includes('Insufficient hazard evidence'))).toBe(true)
    const floodOnly = evidence()
    floodOnly.hazards.flood = summarizeRaster([{ status: 'error' }], true)
    const unassessed = evaluate(site, DEFAULTS, floodOnly)
    expect(unassessed.hazardCompleteness).toBe(83)
    expect(unassessed.verdict).not.toBe('pass')
    expect(unassessed.evidenceWarnings.some(w => w.en.includes('Insufficient hazard evidence'))).toBe(true)
    floodOnly.hazards.flood = summarizeRaster([{ status: 'outside' }, { status: 'error' }, { status: 'error' }], true)
    const mostlyUnknownFlood = evaluate(site, DEFAULTS, floodOnly)
    expect(mostlyUnknownFlood.verdict).not.toBe('pass')
    expect(mostlyUnknownFlood.evidenceWarnings.some(w => w.en.includes('Insufficient hazard evidence'))).toBe(true)
  })
  it('keeps all line voltages as review candidates and recognizes 22kV as statutory special HV', () => {
    const data = evidence()
    data.power.assets.features = [point([140.138, 35.801], { power: 'line', voltage: '6600' })]
    const lowVoltage = evaluate(site, DEFAULTS, data)
    expect(lowVoltage.categories[0].metrics.find(m => m.id === 'line')!.verdict).toBe('caution')
    expect(lowVoltage.nearestLine).toMatchObject({ voltage: 6600, outsideGuide: true })
    data.power.assets.features = [point([140.138, 35.801], { power: 'line', voltage: '22000' })]
    const special = evaluate(site, DEFAULTS, data)
    expect(special.categories[0].metrics.find(m => m.id === 'specialHv')!.verdict).toBe('pass')
    expect(special.nearestLine).toMatchObject({ voltage: 22000, outsideGuide: true })
    expect(special.nearestSupply).toBeNull()
    expect(special.categories[0].metrics.find(m => m.id === 'route')!.verdict).toBe('unknown')
    expect(special.knockouts).toHaveLength(0)
  })
  it('retains a nearby 66kV station and line above the 50MW advisory receiving boundary', () => {
    const data = evidence()
    data.power.assets.features = [
      point([140.139, 35.801], { power: 'substation', voltage: '66000', name: 'Alternative fixture' }),
      point([140.139, 35.801], { power: 'line', voltage: '66000' }),
    ]
    const result = evaluate(site, DEFAULTS, data)
    expect(result.fit.supplyKw).toBeGreaterThan(50000)
    expect(result.fit.voltage).toBe('154 kV')
    expect(result.nearestSupply).toMatchObject({ voltage: 66000, outsideGuide: true })
    expect(result.nearestLine).toMatchObject({ voltage: 66000, outsideGuide: true })
    expect(result.evidenceWarnings.some(w => w.code === 'grid-unconfirmed')).toBe(false)
    const draft = consultationDraft({ id: 'test', name: { ja: '試験', en: 'Test' }, location: { ja: '', en: '' }, polygon: site }, result, DEFAULTS, 'en', null, false)
    expect(draft).toContain('Alternative fixture (66 kV')
    expect(draft).toContain('outside the indicative demand-voltage guide, not excluded')
  })
  it.each(['ja', 'en'] as const)('omits the internal verdict and blockers from the copied %s draft', lang => {
    const data = evidence()
    data.hazards.flood = raster([255, 183, 183, 255])
    const result = evaluate(site, DEFAULTS, data)
    const draft = consultationDraft({ id: 'test', name: { ja: '試験', en: 'Test' }, location: { ja: '', en: '' }, polygon: site }, result, DEFAULTS, lang, null, false)
    expect(draft).not.toContain(lang === 'en' ? 'NOT SENT' : '下書き・未送信')
    expect(draft).toContain(Math.round(result.areaM2).toLocaleString('en-US') + ' m²')
    expect(draft).not.toContain(lang === 'en' ? 'Screening verdict: Challenging' : '一次評価：難しい')
    expect(draft).not.toContain(result.knockouts[0][lang])
    expect(draft).toContain(lang === 'en' ? 'Requested receiving demand' : '希望受電電力')
    expect(draft).toContain(lang === 'en' ? 'Cooling redundancy / unit-out' : '冷却の予備容量')
  })
  it('labels partially classified hazard summaries as subset ranges and overlap lower bounds', () => {
    const data = evidence()
    data.hazards.flood = summarizeRaster([{ status: 'ok', rgba: [255, 183, 183, 255] }, { status: 'error' }], true)
    data.hazards.debris = summarizeRaster([{ status: 'ok', rgba: [0, 0, 0, 0] }, { status: 'error' }])
    const metrics = evaluate(site, DEFAULTS, data).categories.flatMap(c => c.metrics)
    expect(metrics.find(m => m.id === 'flood')!.value.en).toContain('evidence 50.0%')
    expect(metrics.find(m => m.id === 'flood')!.value.en).toContain('≥50%')
    expect(metrics.find(m => m.id === 'debris')!.value.en).toContain('Outside published assumed area (obtained portion)')
    expect(metrics.find(m => m.id === 'debris')!.verdict).toBe('unknown')
    expect(metrics.find(m => m.id === 'flood')!.detail.en).toContain('We checked 50% of the site.')
    expect(metrics.find(m => m.id === 'flood')!.formula.en).toContain('1 unknown')
  })
  it('does not penalize the compass orientation of a rectangular site', () => {
    const metric = (parcel: Feature<Polygon>) => evaluate(parcel, DEFAULTS, evidence()).categories.flatMap(c => c.metrics).find(m => m.id === 'shape')!
    expect(metric(site).verdict).toBe(metric(transformRotate(site, 45)).verdict)
    expect(parseFloat(metric(site).value.en)).toBeCloseTo(parseFloat(metric(transformRotate(site, 45)).value.en), 0)
  })
  it('keeps terrain, all landslide results, partial evidence and appended adverse criteria in reports', () => {
    const data = evidence()
    data.terrain.maxSlope = 20
    const result = evaluate(site, DEFAULTS, data)
    const extra = { ...result.categories[0].metrics[0], id: 'future-constraint', verdict: 'caution' as const }
    result.categories[0].metrics.push(extra)
    const selected = result.categories.flatMap(reportMetrics)
    for (const id of ['terrain', 'debris', 'steep', 'landslip', 'future-constraint']) expect(selected.some(m => m.id === id)).toBe(true)
    expect(selected.find(m => m.id === 'terrain')!.verdict).toBe('fail')
  })
  it('uses JST dates and asks for indicative supply when demand is undecided', () => {
    expect(jstDate('2026-12-04T17:00:00Z')).toBe('2026-12-05')
    const parcel = rectangle([140.138, 35.801], 15, 400)
    const result = evaluate(parcel, DEFAULTS, evidence())
    const draft = consultationDraft({ id: 'test', name: { ja: '試験', en: 'Test' }, location: { ja: '', en: '' }, polygon: parcel }, result, { ...DEFAULTS, targetMw: result.fit.itMw }, 'en', null, false)
    expect(draft).toContain('What capacity could you supply, and when?')
    expect(draft).not.toContain('Requested receiving demand')
  })
  it.each([.02, .3, .49, .5])('gates material flood overlap %s below the strict majority knockout', fraction => {
    const data = evidence()
    data.hazards.flood = summarizeRaster(Array.from({ length: 100 }, (_, i) => i < fraction * 100
      ? { status: 'ok' as const, rgba: [255, 145, 145, 255] }
      : { status: 'outside' as const }), true)
    const result = evaluate(site, DEFAULTS, data)
    expect(result.knockouts).toHaveLength(0)
    expect(result.verdict).toBe('caution')
    expect(result.evidenceWarnings.some(w => w.code === 'flood')).toBe(true)
  })
  it.each(['flood', 'surge', 'tsunami', 'debris'] as const)('retains partial %s completeness and gates missing material evidence independently', key => {
    const data = evidence()
    const complete = evaluate(site, DEFAULTS, data)
    for (const wet of [0, 1]) {
      data.hazards[key] = summarizeRaster(Array.from({ length: 100 }, (_, i) => i < 49
        ? { status: 'error' as const }
        : i < 49 + wet ? { status: 'ok' as const, rgba: [255, 216, 192, 255] } : { status: 'outside' as const }), true)
      const partial = evaluate(site, DEFAULTS, data)
      const metric = partial.categories.flatMap(c => c.metrics).find(m => m.id === key)!
      expect(metric.knownFraction).toBe(.51)
      expect(partial.completeness).toBeLessThan(complete.completeness)
      expect(partial.verdict).toBe('caution')
      expect(partial.evidenceWarnings.some(w => w.code === 'hazards-insufficient')).toBe(true)
    }
    data.hazards[key] = summarizeRaster(Array.from({ length: 100 }, (_, i) => ({ status: i < 2 ? 'error' : 'outside' })), true)
    expect(evaluate(site, DEFAULTS, data).verdict).not.toBe('pass')
    data.hazards[key] = summarizeRaster(Array.from({ length: 100 }, (_, i) => ({ status: i < 1 ? 'error' : 'outside' })), true)
    expect(evaluate(site, DEFAULTS, data).evidenceWarnings.some(w => w.code === 'hazards-insufficient')).toBe(false)
  })
  it('scores all 35 geographic power points independently of permanently unknown capacity and timing', () => {
    const data = evidence()
    const scores: number[] = []
    for (const lon of [140.139, 140.23]) {
      data.power.assets.features = [
        point([lon, 35.801], { power: 'substation', voltage: '66000;154000' }),
        point([lon, 35.801], { power: 'line', voltage: '154000' }),
      ]
      const category = evaluate(site, DEFAULTS, data).categories.find(c => c.id === 'power')!
      scores.push(category.score)
      expect(category.metrics.find(m => m.id === 'gridCapacity')).toMatchObject({ verdict: 'unknown', confidence: 'unknown', scored: false })
    }
    expect(scores[0]).toBe(35)
    expect(scores[0] - scores[1]).toBeGreaterThan(5)
  })
  it('reduces terrain points and gates grading based on relief independently of slope', () => {
    const data = evidence()
    data.terrain.meanSlope = 5; data.terrain.maxSlope = 5
    const scores: number[] = []
    for (const relief of [1, 6, 20]) {
      data.terrain.relief = relief
      const result = evaluate(site, DEFAULTS, data)
      scores.push(result.categories.find(c => c.id === 'site')!.score)
      if (relief > SCREENING.terrainCautionReliefM) {
        expect(result.verdict).toBe('caution')
        expect(result.evidenceWarnings.some(w => w.code === 'grading-unverified')).toBe(true)
        expect(result.fit.platformWarning?.en).toContain('plan-area only')
      }
    }
    expect(scores[0]).toBeGreaterThan(scores[1])
    expect(scores[1]).toBeGreaterThan(scores[2])
  })
})

describe('contained, disjoint test-fit', () => {
  it('retains viable hall envelopes and fixed cores at AI density instead of shrinking micro-towers', () => {
    for (const rackKw of [1, 10, 30, 60]) {
      const a = { ...DEFAULTS, floors: 6, rackKw }
      const fit = createTestFit(site, a)
      const halls = fit.features.features.filter(f => f.properties.role === 'hall')
      expect(halls.length).toBeGreaterThan(0)
      expect(halls.every(hall => area(hall) >= SCREENING.hallMinFootprintM2)).toBe(true)
      const net = fit.floorAreaM2 - halls.length * a.floors * SCREENING.hallCoreM2PerFloor
      expect(fit.rackPotentialMw).toBeCloseTo(net * a.whiteSpace / 100 / a.rackAreaM2 * rackKw / 1000, 3)
      expect(fit.itMw).toBeLessThanOrEqual(fit.rackPotentialMw)
    }
    expect(createTestFit(site, { ...DEFAULTS, rackKw: 1 }).itMw).toBeLessThan(createTestFit(site, DEFAULTS).itMw)
  })
  it('allocates whole N+1 units to each separate yard, using fixed-area envelopes', () => {
    const a = { ...DEFAULTS, floors: 6, rackKw: 60, generatorAreaM2: 390 }
    const fit = createTestFit(site, a)
    const yards = fit.features.features.filter(f => f.properties.role === 'generator')
    expect(yards).toHaveLength(2)
    expect(fit.generators).toBeLessThanOrEqual(12)
    expect(fit.itMw).toBeLessThanOrEqual(33 / 1.3)
    expect(yards.reduce((sum, yard) => sum + (yard.properties.units ?? 0), 0)).toBe(fit.generators)
    for (const yard of yards) {
      expect(yard.properties.units).toBeLessThanOrEqual(Math.floor(area(yard) / a.generatorAreaM2))
      const envelopes = equipmentEnvelopes(yard, a.generatorAreaM2).slice(0, yard.properties.units)
      for (const envelope of envelopes) {
        expect(area(envelope)).toBeCloseTo(a.generatorAreaM2, 1)
        expect(booleanWithin(envelope, yard)).toBe(true)
      }
    }
    expect(createTestFit(fit.requiredParcel!, a).targetFits).toBe(true)
    expect(receivingVoltages(60000, 'hokkaido')).toEqual([187000])
    expect(receivingVoltages(30000, 'chubu')).toEqual([77000])
  })
  const checkRoadAccess = (fit: ReturnType<typeof createTestFit>) => {
    if (fit.itMw <= 0) return
    const roads = fit.features.features.filter(f => f.properties.role === 'road')
    expect(roads.length).toBeGreaterThan(0)
    const joined = new Set([0])
    for (let i = 0; i < roads.length; i++) roads.forEach((road, index) => {
      if (roads.some((other, j) => joined.has(j) && booleanIntersects(buffer(other, .01, { units: 'meters' })!, road))) joined.add(index)
    })
    expect(joined.size).toBe(roads.length)
    for (const module of fit.features.features.filter(f => f.properties.role !== 'road')) {
      expect(roads.some(road => booleanIntersects(module, buffer(road, .01, { units: 'meters' })!))).toBe(true)
    }
  }
  const checkGeometry = (parcel: Feature<Polygon>) => {
    const fit = createTestFit(parcel, DEFAULTS)
    const inner = buffer(parcel, -DEFAULTS.setbackM, { units: 'meters', steps: 4 })!
    for (const feature of fit.features.features) expect(booleanWithin(feature, feature.properties.id === 'provisional-access' ? parcel : inner)).toBe(true)
    for (let i = 0; i < fit.features.features.length; i++) for (let j = i + 1; j < fit.features.features.length; j++) {
      const overlap = intersect(featureCollection([fit.features.features[i], fit.features.features[j]]))
      expect(overlap ? area(overlap) : 0).toBeLessThan(.02)
    }
    expect(fit.footprintM2).toBeLessThanOrEqual(area(parcel) * DEFAULTS.coverage / 100 + 1)
    checkRoadAccess(fit)
    return fit
  }
  it('contains buildings and internal roads within setback, provisional access within the parcel', () => {
    const fit = checkGeometry(transformRotate(site, 32))
    expect(fit.features.features.filter(f => f.properties.role === 'hall').length).toBeGreaterThan(0)
    expect(new Set(fit.features.features.map(f => f.properties.role)).size).toBe(8)
    const [lon, lat] = [140.138, 35.801]
    checkGeometry(polygon([[[lon, lat], [lon + .004, lat], [lon + .004, lat + .001], [lon + .002, lat + .001], [lon + .002, lat + .003], [lon, lat + .003], [lon, lat]]]))
  })
  it('connects the rectangular concept road spine without claiming verified public-road access', () => {
    const fit = createTestFit(site, DEFAULTS)
    const roads = fit.features.features.filter(f => f.properties.role === 'road')
    const connected = new Set([0])
    for (let i = 0; i < roads.length; i++) roads.forEach((road, index) => {
      if (roads.some((other, j) => connected.has(j) && booleanIntersects(road, other))) connected.add(index)
    })
    expect(connected.size).toBe(roads.length)
    const spur = roads.find(f => f.properties.id === 'provisional-access')
    expect(spur).toBeDefined()
    expect(spur?.geometry.coordinates[0].some(p => site.geometry.coordinates[0].some(q => Math.abs(p[0] - q[0]) < 1e-9 || Math.abs(p[1] - q[1]) < 1e-9))).toBe(true)
    expect(fit.accessWarning?.en).toContain('Turning / loading area is NOT allocated')
    const road = evaluate(site, DEFAULTS, evidence()).categories.flatMap(c => c.metrics).find(m => m.id === 'road')!
    expect(road.detail.en).toContain('Frontage, entrance, turning and fire access remain unverified')
  })
  it('drops modules without road service on a U-shaped parcel instead of claiming a roadless campus', () => {
    const projection = localProjection([140.133, 35.811])
    const parcel = polygon([[[0, 0], [400, 0], [400, 400], [280, 400], [280, 100], [120, 100], [120, 400], [0, 400], [0, 0]].map(p => projection.toLonLat(p))])
    const fit = checkGeometry(parcel)
    if (fit.itMw <= 0) {
      expect(fit.features.features).toHaveLength(0)
      expect(evaluate(parcel, DEFAULTS, evidence()).knockouts.some(k => k.code === 'no-fit')).toBe(false)
    }
  })
  it('tries a compact unequal five-module layout for a small parcel and never leaks FAR-rejected geometry', () => {
    const parcel = rectangle([140.133, 35.811], 73, 73)
    const compact = createTestFit(parcel, { ...DEFAULTS, transformerMva: 5, targetMw: 1 })
    expect(compact.itMw).toBeGreaterThanOrEqual(1)
    expect(compact.features.features.filter(f => f.properties.role === 'hall')).toHaveLength(1)
    expect(compact.features.features.every(feature => booleanWithin(feature, feature.properties.id === 'provisional-access' ? parcel : buffer(parcel, -DEFAULTS.setbackM, { units: 'meters', steps: 4 })!))).toBe(true)
    checkRoadAccess(compact)
    // FAR 60 % now leaves room for a shrunken six-storey hall: its floors must stay inside the budget.
    const parcelFar = rectangle([140.133, 35.811], 180, 140)
    const limited = createTestFit(parcelFar, { ...DEFAULTS, floors: 6 }, 60, 60)
    const floors = limited.features.features.reduce((sum, f) => sum + area(f) * (f.properties.role === 'hall' ? 6 : f.properties.role === 'admin' ? 1 : 0), 0)
    expect(floors).toBeLessThanOrEqual(area(parcelFar) * .6 + .5)
    // A 5 % FAR cannot hold even one minimum six-storey hall, so nothing is drawn.
    const rejected = createTestFit(parcelFar, { ...DEFAULTS, floors: 6 }, 60, 5)
    expect(rejected.itMw).toBe(0)
    expect(rejected.features.features).toHaveLength(0)
    expect(rejected.reason?.en).toContain('concept-search limit')
  })
  it('recalculates MW, extrusion height, target area and N+1 equipment from edited assumptions', () => {
    const original = createTestFit(site, DEFAULTS)
    const doubled = createTestFit(site, { ...DEFAULTS, floors: 4, rackKw: 30, substationHeightM: 8 })
    expect(doubled.itMw).toBeGreaterThanOrEqual(original.itMw)
    expect(doubled.itMw).toBeLessThan(original.itMw * 6)
    expect(doubled.features.features.find(f => f.properties.role === 'hall')!.properties.height).toBe(28)
    expect(doubled.features.features.find(f => f.properties.role === 'substation')!.properties.height).toBe(8)
    expect(original.transformers).toBe(Math.ceil(original.mva / DEFAULTS.transformerMva) + 1)
    expect(original.generators).toBe(Math.ceil(original.itMw * DEFAULTS.pue / DEFAULTS.generatorMw) + 1)
    expect(original.voltage).toBe(indicativeVoltage(original.supplyKw))
  })
  it('applies official coverage and FAR conservatively and reports a real no-fit state', () => {
    const fit = createTestFit(site, DEFAULTS, 40, 30)
    expect(fit.footprintM2).toBeLessThanOrEqual(area(site) * .4 + 1)
    expect(fit.floorAreaM2).toBeLessThanOrEqual(area(site) * .3)
    const tiny = createTestFit(rectangle([140, 35], 12, 12), DEFAULTS)
    expect(tiny.itMw).toBe(0)
    expect(tiny.reason?.en).toBeTruthy()
    expect(tiny.transformers).toBe(0)
  })
  it('caps rack-floor potential by N+1 generator, transformer, switchgear and cooling area', () => {
    for (const rackKw of [10, 30, 60, 100]) {
      const a = { ...DEFAULTS, rackKw, floors: 6 }
      const fit = createTestFit(site, a)
      const yard = (role: string) => fit.features.features.filter(f => f.properties.role === role).reduce((sum, f) => sum + area(f), 0)
      expect(fit.generators * a.generatorAreaM2).toBeLessThanOrEqual(yard('generator') + .01)
      expect(fit.transformers * a.transformerAreaM2 + fit.supplyKw / 1000 * a.switchgearM2PerMw).toBeLessThanOrEqual(yard('substation') + .01)
      expect(fit.supplyKw / 1000 * a.coolingM2PerMw).toBeLessThanOrEqual(yard('cooling') + .01)
      expect(fit.itMw).toBeLessThanOrEqual(fit.rackPotentialMw)
    }
  })
  it('derives FAR, floor area and capacity from the buildings actually drawn', () => {
    const a = { ...DEFAULTS, floors: 6, rackKw: 60 }
    const fit = createTestFit(site, a, 60, 30)
    checkRoadAccess(fit)
    const hallFloors = fit.features.features.filter(f => f.properties.role === 'hall').reduce((sum, f) => sum + area(f) * f.properties.height / a.floorHeightM, 0)
    const adminFloors = fit.features.features.filter(f => f.properties.role === 'admin').reduce((sum, f) => sum + area(f), 0)
    expect(hallFloors + adminFloors).toBeLessThanOrEqual(area(site) * .3 + .01)
    expect(hallFloors).toBeCloseTo(fit.floorAreaM2, 1)
    const cores = fit.features.features.filter(f => f.properties.role === 'hall').length * a.floors * SCREENING.hallCoreM2PerFloor
    expect((hallFloors - cores) * a.whiteSpace / 100 / a.rackAreaM2 * a.rackKw / 1000).toBeCloseTo(fit.rackPotentialMw, 4)
    expect(fit.itMw).toBeCloseTo(Math.min(fit.rackPotentialMw, fit.equipmentLimitMw), 4)
  })
  it('returns a required-area parcel that passes its own forward fit, including the minimum area', () => {
    for (const targetMw of [1, 30, 100]) {
      const a = { ...DEFAULTS, targetMw }
      const fit = createTestFit(site, a, 60, 80)
      expect(fit.requiredParcel).not.toBeNull()
      expect(fit.requiredAreaM2).toBeGreaterThanOrEqual(a.minAreaHa * 10000)
      expect(area(fit.requiredParcel!)).toBeCloseTo(fit.requiredAreaM2!, 4)
      expect(createTestFit(fit.requiredParcel!, a, 60, 80).targetFits).toBe(true)
    }
  })
  it('selects receiving voltage from peak demand including PUE at Japanese contract-demand boundaries', () => {
    expect(indicativeVoltage(1999)).toBe('6.6 kV')
    expect(indicativeVoltage(2000)).toBe('22 / 33 kV')
    expect(indicativeVoltage(9999)).toBe('22 / 33 kV')
    expect(indicativeVoltage(10000)).toBe('66 / 77 kV')
    expect(indicativeVoltage(50000)).toBe('154 kV')
    const fit = createTestFit(site, { ...DEFAULTS, pue: 2 })
    expect(fit.voltage).toBe(indicativeVoltage(fit.itMw * 2 * 1000))
  })
  it('rejects self-intersecting or degenerate drawn boundaries', () => {
    expect(polygonFromVertices([[0, 0], [1, 1], [1, 0], [0, 1]])).toBeNull()
    expect(polygonFromVertices([[140, 35], [140.001, 35]])).toBeNull()
    expect(polygonFromVertices(site.geometry.coordinates[0].slice(0, -1))).not.toBeNull()
  })
})

describe('practitioner screening', () => {
  it('keeps an empty live OSM lookup open for a site visit', () => {
    const data = evidence()
    data.power = { ...data.power, state: 'live', assets: { type: 'FeatureCollection', features: [] } }
    const result = evaluate(site, DEFAULTS, data)
    expect(checklist(result, data, DEFAULTS, 'en').find(row => row.label.startsWith('Mapped roads'))).toMatchObject({ mark: 'noneFound' })
    expect(result.categories.flatMap(c => c.metrics).find(m => m.id === 'existingFeatures')).toMatchObject({ verdict: 'unknown' })
  })
  it('produces eleven checklist decisions, retaining partial and missing evidence', () => {
    const data = evidence()
    data.hazards.flood = summarizeRaster([{ status: 'ok', rgba: [255,183,183,255] }, { status: 'error' }], true)
    data.hazards.steep = summarizeRaster([{ status: 'error' }])
    const result = evaluate(site, DEFAULTS, data)
    const rows = checklist(result, data, DEFAULTS, 'en')
    expect(rows).toHaveLength(11)
    expect(rows.find(row => row.label.startsWith('Flood'))).toMatchObject({ mark: 'yes' })
    expect(rows.find(row => row.label.startsWith('Landslide'))).toMatchObject({ mark: 'unknown' })
    expect(rows.find(row => row.label === 'Storm surge')).toMatchObject({ mark: 'no', remarks: '' })
    expect(rows.find(row => row.label === 'Lots and landowners')).toMatchObject({ mark: 'unknown' })
    expect(rows.every(row => Boolean(row.remarks) === (row.mark !== 'no'))).toBe(true)
    data.hazards.flood = raster([248, 225, 166, 255])
    expect(checklist(result, data, DEFAULTS, 'ja')[0].mark).toBe('no')
    data.hazards.flood = summarizeRaster([{status:'outside'},{status:'error'}], true)
    expect(checklist(result, data, DEFAULTS, 'ja')[0].mark).toBe('unknown')
  })

  it('projects the yard onto a line segment and prefers a mapped high voltage', () => {
    const data = evidence()
    const unknown = lineString([[140.138,35.78],[140.138,35.83]], {power:'line'})
    data.power.assets.features.push(unknown)
    const result = evaluate(site, DEFAULTS, data)
    const tap = result.candidates!.find(r => r.kind === 'tap')!
    expect(tap.straight[1][0]).toBeCloseTo(140.14, 5)
    expect(tap.straight[1][1]).toBeCloseTo(tap.straight[0][1], 4)
    expect(tap.roadKm).toBeNull()
    expect(tap.crossings).toBeNull()
    expect(tap.reason).toBe('noRoads')
    expect(routeSummary(tap,'en')).toContain('Along-road route not computed')
    data.power.assets.features[1].properties.voltage = '22000'
    const fallback = evaluate(site, DEFAULTS, data).candidates!.find(r => r.kind === 'tap')!
    expect(fallback.label?.en).toContain('voltage unknown')
    expect(fallback.straight[1][0]).toBeCloseTo(140.138, 5)
  })

  it('scores the shorter road route and keeps the old distance rule without roads', () => {
    const data = evidence()
    data.power.featuresUnknown = true // Hold the receiving yard fixed while changing road evidence.
    const before = evaluate(site, DEFAULTS, data)
    const routeMetric = (r: typeof before) => r.categories[0].metrics.find(m => m.id === 'route')!
    expect(routeMetric(before).verdict).toBe('pass')
    const [station, tap] = before.candidates!
    const [yard, end] = station.straight
    const bend = [yard[0] - .06, yard[1] + .03]
    const road = (coords: number[][]) => lineString(coords, {highway:'residential'})
    const runtimeRoads = featureCollection([road([yard,bend,end]), road([bend,tap.straight[1]])])
    const after = evaluate(site, DEFAULTS, data, undefined, runtimeRoads)
    const shortest = Math.min(...after.candidates!.map(r => r.roadKm!))
    expect(shortest).toBeGreaterThan(5)
    expect(after.gridEstimate?.roadKm).toBe(shortest)
    expect(routeMetric(after).verdict).toBe('caution')
    expect(after.categories[0].score).toBeLessThan(before.categories[0].score)
  })

  it('bins sampled plane slopes at the display edges', () => {
    const dz = 10 * Math.tan(12 * Math.PI / 180)
    const plane = [0,1,2].flatMap(x => [0,1,2].map(y => ({ x,y,elevation: x * dz })))
    const stats = summarizeTerrain(plane,10)
    expect(stats.meanSlope).toBeCloseTo(12, 6)
    expect(slopeBin(stats.maxSlope!)).toBe(2)
    expect([0,3,8,15,30,89].map(slopeBin)).toEqual([0,1,2,3,4,4])
  })

  it('follows the shortest connected road segments and counts distinct crossing locations', () => {
    const road = (points: number[][]) => lineString(points, { highway: 'residential' })
    const start = [140,35], junction = [140,35.01], end = [140.01,35.01]
    const river = lineString([[140.004,35],[140.004,35.02]], { waterway: 'river' })
    const roads: Assets = { type: 'FeatureCollection', features: [
      road([start, junction]), road([junction, end]), road([junction, [140.005, 35.03], end]), river, river,
    ] }
    const route = gridEstimate(start,end,roads)
    expect(route.road).toContainEqual(junction)
    expect(route.road).not.toContainEqual([140.005,35.03])
    expect(route.roadKm).toBeGreaterThan(route.km)
    expect(route.crossings).toBe(1)
    // The river meets the chord only. The road passes north of its tip.
    const shortRiver = lineString([[140.004,35],[140.004,35.006]], { waterway: 'river' })
    expect(gridEstimate(start, end, { type: 'FeatureCollection', features: [road([start,junction,end]), shortRiver] }).crossings).toBe(0)
    expect(gridEstimate(start,end,featureCollection([road([start,junction]),road([end,[140.02,35.02]])])).road).toBeNull()
    const mid = gridEstimate([140,35.002], [140,35.008],featureCollection([road([start,junction])]))
    expect(mid.roadKm).toBeCloseTo(mid.km, 5)
    expect(mid.crossings).toBeNull()
  })

  it('keeps weights at 100 and physical knockouts unchanged across scoring presets', () => {
    const data = evidence()
    data.hazards.flood = raster([255, 183, 183, 255])
    const baseline = evaluate(site, DEFAULTS, data)
    const scores = new Set<number>()
    for (const priority of Object.keys(PRIORITIES) as (keyof typeof PRIORITIES)[]) {
      const weights = scoringWeights(priority)
      expect(Object.values(weights).reduce((sum,n) => sum+n,0)).toBe(100)
      const result = evaluate(site,{ ...DEFAULTS, scoringPriority: priority }, data)
      expect(result.categories.map(c => c.weight)).toEqual(result.categories.map(c => weights[c.id]))
      expect(result.knockouts).toEqual(baseline.knockouts)
      scores.add(result.score)
    }
    expect(scores.size).toBeGreaterThan(1)
  })
})

it('uses the parcel boundary distance for the headline and the substation route', () => {
  const result = evaluate(site, DEFAULTS, evidence())
  const route = result.candidates?.find(r => r.kind === 'substation')
  expect(route?.candidateId).toBe(result.nearest66?.id)
  expect(route?.km).toBe(result.nearest66?.km)
  expect(result.nearestSupply?.km).toBe(route?.km)
  expect(route?.km).toBeLessThan(nearestAsset(point([140.138,35.801]),evidence().power.assets.features.slice(0,1))!.km)
})

it.each([[1,'第１種低層住居専用地域',true],[13,'工業専用地域',false]] as const)('uses the nationwide zoning classification %i only when regional zoning is unavailable',async(code,name,knockout)=>{
  const {planningData,planningSource}=await import('./planningData')
  const data=evidence()
  data.planning=planningData(site,{type:'FeatureCollection',features:[{...site,properties:{t:'youto',YoutoName:name,YoutoCode:code}}]})
  const result=evaluate(site,DEFAULTS,data)
  expect(result.knockouts.some(w=>w.code==='residential')).toBe(knockout)
  expect(result.categories.flatMap(c=>c.metrics).find(m=>m.id==='zoning')?.sourceUrl).toBe(planningSource)
  data.zoning.features.features.push({...site,properties:{A29_004:12}})
  expect(evaluate(site,DEFAULTS,data).knockouts.some(w=>w.code==='residential')).toBe(false)
})

describe('site brief', () => {
  it('uses mapped facts and prioritizes station and flood on small screens', () => {
    const data = evidence()
    data.hazards.flood = raster([248,225,166,255])
    const result = evaluate(site,DEFAULTS,data)
    result.zoningNames = {ja:'工業地域',en:'Industrial'}
    const labels = briefCallouts(result,'ja',data.hazards.flood)
    expect(labels.map(v=>v.section)).toEqual(['power','hazards','power','regulation','fit'])
    expect(briefCallouts(result,'ja',data.hazards.flood,true)).toEqual(labels.slice(0,2))
    const tiles = facts(result,'ja')
    expect(tiles.map(f=>f.value)).toEqual([result.nearestSupply!.km.toFixed(2)+' km',result.categories.find(c=>c.id==='hazards')!.metrics[0].label.ja,'工業地域',(result.areaM2/10000).toFixed(2)+' ha'])
  })
  it('omits unknown assets and zones and distinguishes missing from clear hazard evidence', () => {
    const data = evidence()
    data.power.assets.features=[]
    const result=evaluate(site,DEFAULTS,data)
    expect(briefCallouts(result,'ja',data.hazards.flood).map(v=>v.section)).toEqual(['fit'])
    expect(facts(result,'ja').map(f=>f.value).slice(0,3)).toEqual(['不明','該当なし','不明'])
    expect(facts({...result, planning:{state:'loading'}},'ja')[2]).toMatchObject({value:'取得中…',note:'都市計画区域を確認中',status:'pending'})
    expect(facts(null,'ja')[1].value).toBe('不明')
  })
})

it('reports only observed inundation legend bands for affected pixels',()=>{
  const data=evidence()
  data.hazards.flood=summarizeRaster([{status:'outside'},{status:'error'},{status:'ok',rgba:[255,255,179,255]},{status:'ok',rgba:[255,183,183,255]}],true)
  const flood=evaluate(site,DEFAULTS,data).categories.flatMap(c=>c.metrics).find(m=>m.id==='flood')!
  expect(flood.surveyValue?.ja).toContain('0.0 m以上 0.3 m未満 / 3.0 m以上 5.0 m未満')
  expect(flood.surveyValue?.ja).not.toContain('平均')
  expect(flood.surveyValue?.en).toContain('The remainder is unverified.')
})

it('summarizes overlapping depth legends and small landslide shares consistently',()=>{
  const data=evidence()
  const mapped={...data.hazards.flood,total:2500,known:2500,affected:2355,classified:2355,
    depthBands:[{lower:.5,upper:3},{lower:0,upper:.5},{lower:0,upper:.3},{lower:0,upper:.3}]}
  for (const id of ['flood','surge','tsunami'] as const) data.hazards[id]=mapped
  for (const id of ['debris','steep','landslip'] as const) data.hazards[id]={...mapped,affected:1,classified:1}
  const metrics=evaluate(site,DEFAULTS,data).categories.flatMap(c=>c.metrics)
  for (const id of ['flood','surge','tsunami','debris','steep','landslip']) {
    expect(metrics.find(m=>m.id===id)?.surveyValue?.ja).toBe(
      (['flood','surge','tsunami'].includes(id)?'最大 3.0 m未満 · 想定区域が敷地の約94%':'想定区域が敷地の1%未満')+'（敷地全体で判定）')
  }
})

it('shows the same zoning shares in the report metric and the survey sheet when both A29 and the 2024 planning data cover the site',async()=>{
  // Live 2026-12-12: 茨木市彩都 showed 準工業 10.2% in the report but 準工業 7% in the survey sheet.
  const {planningData}=await import('./planningData')
  const {deliverableRows}=await import('./deliverable')
  const [sw, se, ne] = site.geometry.coordinates[0]
  const stripe = (left: number, right: number) => polygon([[[sw[0] + (se[0] - sw[0]) * left, sw[1]], [sw[0] + (se[0] - sw[0]) * right, sw[1]], [sw[0] + (se[0] - sw[0]) * right, ne[1]], [sw[0] + (se[0] - sw[0]) * left, ne[1]], [sw[0] + (se[0] - sw[0]) * left, sw[1]]]])
  const data = evidence()
  data.zoning.features.features = [{...stripe(0,.102),properties:{A29_004:10,A29_006:60,A29_007:200}},{...stripe(.102,1),properties:{A29_004:6,A29_006:60,A29_007:200}}]
  data.planning = planningData(site,{type:'FeatureCollection',features:[
    {...stripe(0,.07),properties:{t:'youto',YoutoName:'準工業地域',YoutoCode:10,BCR:'60',FAR:'200'}},
    {...stripe(.07,1),properties:{t:'youto',YoutoName:'第２種住居地域',YoutoCode:6,BCR:'60',FAR:'200'}},
  ]})
  const result = evaluate(site, DEFAULTS, data)
  const zoning = result.categories.flatMap(c => c.metrics).find(m => m.id === 'zoning')!
  for (const lang of ['ja','en'] as const) {
    const row = deliverableRows({id:'parcel-x',name:{ja:'',en:''},location:{ja:'',en:''},polygon:site},result,{},{},lang)[0]
    expect(row.value).toContain(zoning.value[lang])
    const shown = (value:string) => value.match(/\d+(\.\d+)?%/g)
    expect(shown(row.value)).toEqual(shown(zoning.value[lang]))
  }
  expect(zoning.value.ja).toContain('10.2%')
  expect(deliverableRows({id:'parcel-x',name:{ja:'',en:''},location:{ja:'',en:''},polygon:site},result,{},{},'ja')[0].value).not.toMatch(/\b7%/)
})

it('labels an unnamed OSM substation in words instead of its raw id',async()=>{
  // Live 2026-12-12 (港区芝公園四丁目): the map showed "way/157104397" for a substation without a name tag.
  const {deliverableRows}=await import('./deliverable')
  const data = evidence()
  data.power.assets.features = [
    { type: 'Feature', properties: { power: 'substation', voltage: '66000', id: 'way/157104397' }, geometry: { type: 'Polygon', coordinates: [[[140.1395,35.8005],[140.1398,35.8005],[140.1398,35.8008],[140.1395,35.8008],[140.1395,35.8005]]] } },
    { type: 'Feature', properties: { power: 'line', voltage: '154000', id: 'way/2' }, geometry: { type: 'LineString', coordinates: [[140.14, 35.79], [140.14, 35.82]] } },
  ]
  const result = evaluate(site, DEFAULTS, data)
  expect(result.nearestSupply?.id).toBe('way/157104397')
  const shown = [
    ...briefCallouts(result,'ja').map(c => c.label),
    ...(result.candidates ?? []).map(c => c.label?.ja ?? ''),
    ...result.categories.flatMap(c => c.metrics).map(m => m.value.ja + m.detail.ja),
    consultationDraft({id:'parcel-x',name:{ja:'',en:''},location:{ja:'',en:''},polygon:site}, result, DEFAULTS, 'ja', null, false),
    ...deliverableRows({id:'parcel-x',name:{ja:'',en:''},location:{ja:'',en:''},polygon:site},result,{},{},'ja').map(r => r.value),
  ].join('\n')
  expect(shown).not.toContain('way/157104397')
  expect(briefCallouts(result,'ja').map(c => c.label).join()).toContain('名称不明の変電所')
  expect((result.candidates ?? []).find(c => c.kind === 'substation')?.label?.en).toBe('Unnamed substation')
})
