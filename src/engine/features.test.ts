import { describe, expect, it } from 'vitest'
import { area, booleanWithin, centroid, distance, featureCollection, lineString, polygon } from '@turf/turf'
import type { Geometry, LineString } from 'geojson'
import { DEFAULTS } from '../config'
import type { Assets, PowerData } from '../types'
import { text } from '../types'
import { rectangle } from './geometry'
import { checkExistingFeatures, pickBlock } from './features'
import { createTestFit, editLayout, validateLayout } from './layout'

const site = rectangle([140.12, 35.8], 600, 400)
const road = lineString([[140.11, 35.8], [140.13, 35.8]], { highway: 'residential', id: 'road-test' })
const data = (assets: Assets): PowerData => ({ state: 'bundled', assets, retrievedAt: '2026-12-04' })
describe('real existing-feature constraints', () => {
  it('subtracts a crossing corridor and splits the parcel into separate buildable components', () => {
    const checked = checkExistingFeatures(site, data(featureCollection([road])))
    expect(checked.crossings[0].lengthM).toBeCloseTo(600, -1)
    expect(checked.corridorAreaM2).toBeGreaterThan(5800)
    expect(checked.corridorAreaM2).toBeLessThan(6200)
    expect(checked.available?.geometry.type).toBe('MultiPolygon')
    expect(Math.abs(area(checked.available!) - area(site) + checked.corridorAreaM2)).toBeLessThan(3)
    const fit = createTestFit(site, DEFAULTS, undefined, undefined, { available: checked.available })
    expect(fit.itMw).toBeGreaterThan(0)
    expect(fit.itMw).toBeLessThan(createTestFit(site, DEFAULTS).itMw)
    expect(fit.features.features.every(f => booleanWithin(f, checked.available!))).toBe(true)
  })
  it('unions duplicate corridor footprints and clips buildings to the parcel', () => {
    const building = { ...rectangle([140.12, 35.799], 50, 40), properties: { building: 'yes' } }
    const checked = checkExistingFeatures(site, data(featureCollection<Geometry, Assets['features'][number]['properties']>([road, { ...road, properties: { highway: 'residential', id: 'duplicate' } }, building])))
    const single = checkExistingFeatures(site, data(featureCollection([road])))
    expect(checked.corridorAreaM2).toBeCloseTo(single.corridorAreaM2, 0)
    expect(checked.buildings.features).toHaveLength(1)
    expect(checked.buildingAreaM2).toBeCloseTo(area(building), 0)
    expect(Math.abs(area(checked.available!) - area(site) + checked.corridorAreaM2 + checked.buildingAreaM2)).toBeLessThan(3)
  })
  it('keeps unavailable features unknown rather than reporting no roads or buildings', () => {
    const reason = text('現況不明', 'Unknown existing features')
    const checked = checkExistingFeatures(site, { ...data(featureCollection([])), state: 'unavailable', featureReason: reason })
    expect(checked.state).toBe('unknown')
    expect(checked.reason).toEqual(reason)
  })
  it('finds an actual enclosing network face and rejects open or over-large networks', () => {
    const block = rectangle([140.12, 35.8], 200, 150)
    const boundary = lineString(block.geometry.coordinates[0], { highway: 'residential' })
    const picked = pickBlock([140.12, 35.8], featureCollection([boundary]))
    expect(picked.polygon).not.toBeNull()
    expect(area(picked.polygon!)).toBeCloseTo(area(block), 0)
    expect(pickBlock([140.12, 35.8], featureCollection([road])).reason?.en).toContain('No enclosing')
    const large = rectangle([140.12, 35.8], 700, 600)
    expect(pickBlock([140.12, 35.8], featureCollection([lineString(large.geometry.coordinates[0], { highway: 'residential' })])).reason?.en).toContain('30ha')
  })
  it('ignores walkways and yard tracks inside a site, so a busy factory or depot still gives its block', () => {
    const block = rectangle([140.12, 35.8], 200, 150)
    const boundary = lineString(block.geometry.coordinates[0], { highway: 'tertiary' })
    // 3,000 short footway and siding pieces inside the block used to trip the complexity limit.
    const inner = Array.from({ length: 3000 }, (_, i) => {
      const x = 140.1195 + (i % 50) * .00002, y = 35.7995 + Math.floor(i / 50) * .000016
      return lineString([[x, y], [x + .00001, y + .00001]], (i % 2 ? { highway: 'footway' } : { railway: 'rail', service: 'siding' }) as Record<string, string>)
    })
    const picked = pickBlock([140.12, 35.8], featureCollection<LineString, Record<string, string>>([boundary, ...inner]))
    expect(picked.polygon).not.toBeNull()
    expect(area(picked.polygon!)).toBeCloseTo(area(block), 0)
  })
})
describe('pure irregular layout editing', () => {
  it('packs a concave parcel without placing modules in its missing corner or setback', () => {
    const p = site.geometry.coordinates[0]
    const x = centroid(site).geometry.coordinates[0], y = centroid(site).geometry.coordinates[1]
    const concave = polygon([[p[0], p[1], [p[1][0], y], [x, y], [x, p[2][1]], p[3], p[0]]])
    const fit = createTestFit(concave, DEFAULTS)
    expect(fit.itMw).toBeGreaterThan(0)
    expect(validateLayout(concave, DEFAULTS, fit.features)).toBeUndefined()
    expect(fit.features.features.every(f => booleanWithin(f, concave))).toBe(true)
  })
  it('rejects an out-of-parcel move and overlap without mutating the generated layout', () => {
    const fit = createTestFit(site, DEFAULTS)
    const halls = fit.features.features.filter(f => f.properties.role === 'hall')
    const before = structuredClone(fit.features)
    expect(editLayout(site, DEFAULTS, fit, { type: 'move', id: halls[0].properties.id, to: [140.2, 35.8] }).reason?.en).toContain('Outside')
    expect(editLayout(site, DEFAULTS, fit, { type: 'move', id: halls[0].properties.id, to: centroid(halls[1]).geometry.coordinates }).reason?.en).toContain('overlap')
    expect(fit.features).toEqual(before)
  })
  it('swaps modules, recalculates a removed hall with the same capacity formulas and marks edits', () => {
    const assumptions = { ...DEFAULTS, rackKw: 1 }
    const fit = createTestFit(site, assumptions)
    const halls = fit.features.features.filter(f => f.properties.role === 'hall')
    const swapped = editLayout(site, assumptions, fit, { type: 'swap', first: halls[0].properties.id, second: halls[1].properties.id })
    const swappedFirst = swapped.features!.features.find(f => f.properties.id === halls[0].properties.id)!
    expect(centroid(swappedFirst).geometry.coordinates[0]).toBeCloseTo(centroid(halls[1]).geometry.coordinates[0], 8)
    expect(area(swappedFirst)).toBeCloseTo(area(halls[0]), 2)
    const removed = editLayout(site, assumptions, fit, { type: 'remove', id: halls[0].properties.id })
    const edited = createTestFit(site, assumptions, undefined, undefined, {}, { option: 'A', rotation: 0, edited: true, features: removed.features })
    expect(edited.edited).toBe(true)
    expect(edited.itMw).toBeLessThan(fit.itMw)
    expect(edited.mva).toBeCloseTo(edited.itMw * assumptions.pue / assumptions.powerFactor)
    expect(edited.floorAreaM2).toBeLessThan(fit.floorAreaM2)
    expect(edited.shapeEfficiency).toBeLessThan(fit.shapeEfficiency!)
    const invalid = createTestFit(site, { ...assumptions, setbackM: 200 }, undefined, undefined, {}, { option: 'A', rotation: 0, edited: true, features: removed.features })
    expect(invalid.features.features).toHaveLength(0)
    expect(invalid.reason?.en).toContain('Edited layout not applied')
  })
  it('preserves unequal footprints when swapping rather than resizing equipment to its destination', () => {
    const fit = createTestFit(site, DEFAULTS)
    const hall = fit.features.features.find(f => f.properties.role === 'hall')!
    const admin = fit.features.features.find(f => f.properties.role === 'admin')!
    const original = structuredClone(fit.features)
    expect(area(hall)).toBeGreaterThan(area(admin))
    const swap = editLayout(site, DEFAULTS, fit, { type: 'swap', first: hall.properties.id, second: admin.properties.id })
    expect(swap.reason).toBeUndefined()
    expect(area(swap.features!.features.find(f => f.properties.id === hall.properties.id)!) / area(hall)).toBeCloseTo(1, 4)
    expect(area(swap.features!.features.find(f => f.properties.id === admin.properties.id)!) / area(admin)).toBeCloseTo(1, 4)
    expect(fit.features).toEqual(original)
  })
  it('snaps a real move to the 5m campus grid while retaining connected road access and module footprint', () => {
    const fit = createTestFit(site, DEFAULTS)
    const hall = fit.features.features.find(f => f.properties.role === 'hall')!
    const center = centroid(hall).geometry.coordinates
    const [p, , , q] = hall.geometry.coordinates[0]
    const factor = -4.8 / distance(p, q, { units: 'meters' })
    const moved = editLayout(site, DEFAULTS, fit, { type: 'move', id: hall.properties.id,
      to: [center[0] + (q[0] - p[0]) * factor, center[1] + (q[1] - p[1]) * factor], snapToGrid: true })
    expect(moved.reason).toBeUndefined()
    expect(validateLayout(site, DEFAULTS, moved.features!)).toBeUndefined()
    const after = moved.features!.features.find(f => f.properties.id === hall.properties.id)!
    expect(distance(center, centroid(after), { units: 'meters' })).toBeCloseTo(5, 1)
    expect(area(after)).toBeCloseTo(area(hall), 1)
    expect(fit.features.features.find(f => f.properties.id === hall.properties.id)).toEqual(hall)
  })
})
