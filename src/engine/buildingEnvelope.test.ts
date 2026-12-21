import { area, featureCollection } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import type { Polygon } from 'geojson'
import type { Evaluation, LayoutProperties, TestFit } from '../types'
import { buildingEnvelope } from './buildingEnvelope'
import { intersectZoning } from './evaluate'
import { rectangle } from './geometry'
import { DEFAULTS } from '../config'
import { createTestFit } from './layout'

const center = [135, 35]
const parcel = rectangle(center, 280, 220)
const module = { ...rectangle(center, 40, 30), properties: { id: 'h', role: 'hall', height: 7, discipline: 'building', color: '#000' } satisfies LayoutProperties }
const admin = { ...rectangle(center, 15, 20), properties: { ...module.properties, id: 'a', role: 'admin' as const } }
const fit: TestFit = { ...createTestFit(parcel, DEFAULTS), features: featureCollection<Polygon, LayoutProperties>([module, admin]), floorAreaM2: 2400, rackPotentialMw: 4, itMw: 2 }

describe('building envelope', () => {
  it('uses mapped ratios, includes the admin floor and uses building IT rather than plant output', () => {
    const result = buildingEnvelope({ areaM2: 10000, envelopeLimits: { coverage: 60, far: 200 }, fit }, DEFAULTS)
    expect(result).toMatchObject({ maxFootprintM2: 6000, maxFloorAreaM2: 20000, floors: 2, buildingItMw: 4 })
    expect(result.floorAreaM2).toBeCloseTo(2400 + area(admin), 4)
  })

  it('keeps coverage and FAR independent and uses one floor for modules', () => {
    const result = buildingEnvelope({ areaM2: 10000, envelopeLimits: { far: 150 }, fit }, { facilityType: 'container', floors: 4 })
    expect(result).toMatchObject({ maxFloorAreaM2: 15000, floors: 1 })
    expect(result.maxFootprintM2).toBeUndefined()
    const empty: TestFit = { ...fit, features: featureCollection<Polygon, LayoutProperties>([]) }
    expect(buildingEnvelope({ areaM2: 10000, fit: empty }, DEFAULTS)).toMatchObject({
      maxFootprintM2: undefined, maxFloorAreaM2: undefined, floors: undefined, floorAreaM2: undefined, buildingItMw: undefined,
    })
  })

  it('weights fully mapped zones and withholds a parcel-wide ratio across gaps or conflicting overlays', () => {
    const [sw, se, ne, nw] = parcel.geometry.coordinates[0]
    const x = center[0], south = [x, sw[1]], north = [x, ne[1]]
    const left = { ...parcel, geometry: { ...parcel.geometry, coordinates: [[sw, south, north, nw, sw]] }, properties: { A29_004: 10, A29_006: 60, A29_007: 200 } }
    const right = { ...parcel, geometry: { ...parcel.geometry, coordinates: [[south, se, ne, north, south]] }, properties: { A29_004: 10, A29_006: 80, A29_007: 300 } }
    const calc = (...zones: typeof left[]): NonNullable<Evaluation['envelopeLimits']> => intersectZoning(parcel, {
      features: featureCollection(zones), retrievedAt: '', vintage: '', source: '',
    }).envelopeLimits
    expect(calc(left, left, right).coverage).toBeCloseTo(70, 5)
    expect(calc(left, right).far).toBeCloseTo(250, 5)
    expect(calc(left).coverage).toBeUndefined()
    expect(calc(left, right, { ...parcel, properties: left.properties }).coverage).toBeUndefined()
    expect(calc({ ...parcel, properties: { ...left.properties, A29_007: 0 } })).toEqual({ coverage: 60, far: undefined })
  })
})
