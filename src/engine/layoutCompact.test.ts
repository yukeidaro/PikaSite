import { describe, expect, it } from 'vitest'
import { area, centroid, difference, distance, featureCollection, polygon, transformRotate, union } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'
import { DEFAULTS } from '../config'
import { createTestFit } from './layout'
import { rectangle, scaleParcel } from './geometry'

// 徳島県板野郡板野町大寺字郡頭 84-1, 84-2, 85-1, 85-2 merged (registry map 2026, MOJ, via AIGID; about 0.26 ha).
const gunto = polygon([[[134.4617768,34.1387025],[134.4618041,34.1385701],[134.4618297,34.1385718],[134.4619271,34.1385901],[134.462088,34.1386199],[134.4621214,34.1386261],[134.4623311,34.1386645],[134.4623081,34.1387521],[134.4623892,34.1387653],[134.4625668,34.1387942],[134.4625762,34.1389674],[134.46257,34.1389671],[134.4624204,34.1389566],[134.4624216,34.1390907],[134.4623928,34.1390844],[134.4623592,34.1390772],[134.4621116,34.1390518],[134.4621101,34.1389877],[134.462109,34.1389277],[134.4619771,34.1389266],[134.4618615,34.1389269],[134.461796,34.1389267],[134.4617911,34.1388223],[134.4617868,34.1387565],[134.4617768,34.1387025]]])
const enlarged = (ha: number) => scaleParcel(gunto, Math.sqrt(ha * 1e4 / area(gunto)))
const lat0 = 34.145, lon0 = 134.46, kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110574
const shape = (points: number[][]) => transformRotate(polygon([[...points, points[0]].map(([x, y]) => [lon0 + x / kx, lat0 + y / ky])]), 17)
const scaled = (points: number[][], ha: number) => { const f = Math.sqrt(ha * 1e4 / area(shape(points))); return shape(points.map(([x, y]) => [x * f, y * f])) }
const fit = (site: Feature<Polygon>, option: 'A' | 'B', extra = {}) => createTestFit(site, { ...DEFAULTS, ...extra }, 60, 200, {}, { option } as never)
const roles = (f: ReturnType<typeof fit>) => new Set(f.features.features.map(feature => feature.properties.role))

describe('concept layout on small and irregular parcels', () => {
  it.each(['A', 'B'] as const)('lays out the 郡頭 lots enlarged to 1.07 ha (option %s)', option => {
    const result = fit(enlarged(1.07), option)
    expect(result.itMw).toBeGreaterThan(1)
    for (const role of ['hall', 'substation', 'generator', 'cooling', 'admin', 'road']) expect(roles(result)).toContain(role)
  })
  it('gives option B a layout wherever option A has one on a 0.47 ha rectangle', () => {
    const site = scaled([[0, 0], [2, 0], [2, 1], [0, 1]], .47)
    const [a, b] = [fit(site, 'A'), fit(site, 'B')]
    expect(a.itMw).toBeGreaterThan(0)
    expect(b.itMw).toBeGreaterThan(0)
    expect(b.features.features.length).toBeGreaterThan(0)
  })
  it('lays out an L-shaped 1.07 ha parcel and one with houses and a lane left out', () => {
    expect(fit(scaled([[0, 0], [2, 0], [2, 1], [1, 1], [1, 2], [0, 2]], 1.07), 'A').itMw).toBeGreaterThan(1)
    const site = shape([[0, 0], [120, 0], [120, 89], [0, 89]])
    const rect = (w: number, h: number, x: number, y: number) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]])
    const available = difference(featureCollection([site, union(featureCollection([rect(14, 12, 30, 40), rect(10, 10, 80, 15), rect(120, 5, 0, 60)]))!]))!
    expect(createTestFit(site, DEFAULTS, 60, 200, { available }, { option: 'A' } as never).itMw).toBeGreaterThan(0)
  })
  it('turns the one-hall plant of option C so that its receiving yard is on the grid side', () => {
    const center = [140.1366, 35.8108], site = rectangle(center, 200, 177)
    let changed = 0
    for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const gridSide = [center[0] + dx * .01, center[1] + dy * .01]
      const [a, c] = (['A', 'C'] as const).map(option => createTestFit(site, DEFAULTS, 60, 200, { gridSide }, { option } as never))
      const toGrid = (f: typeof a) => distance(centroid(f.features.features.find(x => x.properties.role === 'substation')!), gridSide) * 1000
      expect(a.features.features.filter(f => f.properties.role === 'hall')).toHaveLength(1)
      expect(c.itMw).toBeCloseTo(a.itMw, 1)
      expect(toGrid(c)).toBeLessThanOrEqual(toGrid(a) + .1)
      expect(toGrid(c)).toBeLessThan(distance(center, gridSide) * 1000)
      if (toGrid(c) < toGrid(a) - 1) changed++
    }
    expect(changed).toBeGreaterThanOrEqual(2)
  })
  it('stays within the statutory floor area and gives no layout when that is too small for one hall', () => {
    const site = rectangle([140.1366, 35.8108], 158, 158)
    for (const far of [20, 60, 200]) {
      const result = createTestFit(site, { ...DEFAULTS, floors: 6 }, 60, far)
      const sum = (role: string) => result.features.features.filter(f => f.properties.role === role).reduce((total, f) => total + area(f), 0)
      expect(result.itMw).toBeGreaterThan(0)
      expect(sum('hall') * 6 + sum('admin')).toBeLessThanOrEqual(area(site) * far / 100)
    }
    expect(createTestFit(site, { ...DEFAULTS, floors: 6 }, 60, 8).features.features).toHaveLength(0)
  })
  // Took more than 45 s when every pair of containers was intersected, which froze the page.
  it('sizes the parcel for a 100 MW container target without freezing', () => {
    const result = createTestFit(rectangle([141.2947, 43.1949], 291, 372), { ...DEFAULTS, facilityType: 'container', targetMw: 100 }, 60, 200)
    expect(result.itMw).toBeGreaterThan(10)
    expect(result.requiredAreaM2).toBeGreaterThan(area(rectangle([141.2947, 43.1949], 291, 372)))
  }, 15_000)
  it('explains an empty layout with the buildable area and a smaller setback that would work', () => {
    const lots = fit(gunto, 'A')
    expect(lots.features.features).toHaveLength(0)
    expect(lots.reason?.ja).toMatch(/セットバック10 m後の配置可能域は約6\d\d m²/)
    const half = fit(enlarged(.47), 'A')
    expect(half.features.features).toHaveLength(0)
    expect(half.reason?.ja).toContain('セットバックを3 mにすると概念配置が出ます')
    expect(fit(enlarged(.47), 'A', { setbackM: 3 }).itMw).toBeGreaterThan(0)
  })
})
