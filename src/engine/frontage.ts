import { bbox, booleanIntersects, lineString, pointToLineDistance } from '@turf/turf'
import type { Feature, Geometry, LineString, Position } from 'geojson'
import { text, type Site } from '../types'

const widths = [
  text('3m未満', 'Under 3 m'), text('3m-5.5m', '3–5.5 m'), text('5.5m-13m', '5.5–13 m'),
  text('13m-19.5m', '13–19.5 m'), text('19.5m以上', '19.5 m or more'),
]
// Some producers spell both bounds out in the label.
const writtenWidths = ['3m未満', '3m以上5.5m未満', '5.5m以上13m未満', '13m以上19.5m未満', '19.5m以上']
const categories = [text('国道','National road'), text('都道府県道','Prefectural road'), text('市区町村道','Municipal road'), text('市区町村道等','Municipal or similar road')]

export function boundaryDistanceKm(rings: Feature<LineString>[], coords: Position[]) {
  const line = lineString(coords)
  let nearest = Infinity
  for (const ring of rings) {
    if (booleanIntersects(line, ring)) return 0
    for (const point of ring.geometry.coordinates) nearest = Math.min(nearest, pointToLineDistance(point, line))
    for (const point of coords) nearest = Math.min(nearest, pointToLineDistance(point, ring))
  }
  return nearest
}

// Numeric class codes are not verified offline. Accept self-describing attributes only.
export function nearestFrontage(site: Site, features: Feature<Geometry>[]) {
  const rings = site.polygon.geometry.coordinates.map(coords => lineString(coords))
  const [west, south, east, north] = bbox(site.polygon)
  let best: { metres: number; width?: typeof widths[number]; category?: typeof categories[number] } | undefined
  for (const f of features) {
    const g = f.geometry
    if (g.type !== 'LineString' && g.type !== 'MultiLineString') continue
    const [w,s,e,n] = bbox(f)
    if (e < west - .003 || w > east + .003 || n < south - .003 || s > north + .003) continue
    for (const coords of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
      const metres = boundaryDistanceKm(rings, coords) * 1000
      if (metres > 200 || (best && metres >= best.metres)) continue
      const width = String(f.properties?.rnkWidth ?? '').normalize('NFKC').replace(/\s+/g,'').replace(/[〜~～–]/g,'-')
      best = { metres, width: widths.find((v, i) => v.ja === width || writtenWidths[i] === width), category: categories.find(v => v.ja === f.properties?.rdCtg) }
    }
  }
  return best
}
export type Frontage = (NonNullable<ReturnType<typeof nearestFrontage>> & {retrievedAt?: string}) | null | undefined
