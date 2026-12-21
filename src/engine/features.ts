import { area, bbox, bboxPolygon, booleanPointInPolygon, buffer, difference, featureCollection, geojsonRbush, intersect, length, lineIntersect, lineSegment, lineString, midpoint, multiPolygon, point, polygon, polygonize, truncate, union } from '@turf/turf'
import type { Feature, LineString, MultiPolygon, Polygon, Position } from 'geojson'
import type { Assets, ExistingFeatures, PowerData, Text } from '../types'
import { text } from '../types'

export const CORRIDOR_WIDTHS: Record<string, number> = {
  motorway: 30, motorway_link: 20, trunk: 24, trunk_link: 16, primary: 20, secondary: 16,
  tertiary: 12, residential: 10, unclassified: 10, service: 6, track: 4, path: 3, footway: 3,
  cycleway: 3, railway: 12, waterway: 10,
}
export const FEATURE_LIMITATION = text(
  'OSMの網羅性は地域で異なります。道路幅はクラス別の設計仮定、建物高は表示仮定です。航空写真・現地・管理者で確認。道路で囲まれたブロックであり地籍・所有境界ではありません。',
  'OSM completeness varies. Corridor widths are class-based design assumptions; building heights are display assumptions. Check aerial imagery / on site / with administrators. Road-bounded blocks are not cadastral or ownership boundaries.',
)

function lineParts(asset: Assets['features'][number]): Feature<LineString>[] {
  const g = asset.geometry
  return g.type === 'LineString' ? [lineString(g.coordinates, asset.properties)]
    : g.type === 'MultiLineString' ? g.coordinates.map(coordinates => lineString(coordinates, asset.properties)) : []
}

function insideLength(line: Feature<LineString>, interior: ReturnType<typeof buffer>,
  cutsAt: (segment: Feature<LineString>) => Position[]): number {
  if (!interior || interior.type !== 'Feature') return 0
  let meters = 0
  for (let i = 1; i < line.geometry.coordinates.length; i++) {
    const a = line.geometry.coordinates[i - 1], b = line.geometry.coordinates[i]
    const segment = lineString([a, b])
    const cuts = [a, ...cutsAt(segment), b]
      .sort((p, q) => (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2 - ((q[0] - a[0]) ** 2 + (q[1] - a[1]) ** 2))
    for (let j = 1; j < cuts.length; j++) {
      if (booleanPointInPolygon(midpoint(cuts[j - 1], cuts[j]), interior, { ignoreBoundary: true }))
        meters += length(lineString([cuts[j - 1], cuts[j]]), { units: 'meters' })
    }
  }
  return meters
}

export function stableArea(input: Feature<Polygon | MultiPolygon> | null): Feature<Polygon | MultiPolygon> | null {
  if (!input) return null
  const parts = input.geometry.type === 'Polygon' ? [input.geometry.coordinates] : input.geometry.coordinates
  const valid: Position[][][] = []
  for (const rings of parts) {
    const cleaned = rings.map(ring => {
      const points = ring.map(p => p.map(n => Math.round(n * 1e8) / 1e8))
        .filter((p, i, all) => i === 0 || p.join(',') !== all[i - 1].join(','))
      if (points.length && points[0].join(',') !== points.at(-1)!.join(',')) points.push(points[0])
      return new Set(points.map(p => p.join(','))).size >= 3 && area(polygon([points])) > .1 ? points : null
    })
    if (cleaned[0]) valid.push(cleaned.filter((ring): ring is Position[] => ring !== null))
  }
  if (!valid.length) return null
  // Repair sub-centimetre clipping contacts before negative buffers; collapsed slivers otherwise invalidate the entire multi-polygon.
  const repaired = buffer(valid.length === 1 ? polygon(valid[0]) : multiPolygon(valid), 0, { units: 'meters', steps: 4 })
  return repaired ? truncate(repaired, { precision: 8, coordinates: 2 }) : null
}

type Shape = Feature<Polygon | MultiPolygon>
const brokenRing = (error: unknown) => error instanceof Error && error.message.startsWith('Unable to complete output ring')

export function subtractArea(site: Shape, blocked: Shape) {
  const shapes = featureCollection([site, blocked])
  const clip = (precision = 0): Shape | null => {
    try {
      return difference(precision ? truncate(shapes, { precision, coordinates: 2 }) : shapes)
    } catch (error) {
      if (precision === 5 || !brokenRing(error) && !(error instanceof RangeError)) throw error
      // Retry brittle ring joins at decimetre and, only if necessary, metre precision.
      return clip(precision ? 5 : 6)
    }
  }
  return clip()
}

export function mergeAreas(parts: Feature<Polygon | MultiPolygon>[]): Feature<Polygon | MultiPolygon> | null {
  if (parts.length < 2) return stableArea(parts[0] ?? null)
  try {
    return stableArea(union(truncate(featureCollection(parts), { precision: 8, coordinates: 2 })))
  } catch (error) {
    if (!brokenRing(error)) throw error
    // A zero-width buffer dissolves overlaps without the sweep-line join that fails on near-coincident survey edges.
    const dissolved = stableArea(multiPolygon(parts.flatMap(({ geometry }) => geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates)))
    if (!dissolved) throw error
    return dissolved
  }
}

export function siteClipper(site: Shape) {
  const cache = new Map<string, Shape | null>()
  const polygons = site.geometry.type === 'Polygon' ? [site.geometry.coordinates] : site.geometry.coordinates
  const complex = polygons.reduce((sum, rings) => sum + rings.reduce((n, ring) => n + ring.length, 0), 0) >= 300
  const edges = geojsonRbush<LineString>().load(lineSegment(site))
  return (feature: Shape): Shape | null => {
    const bounds = bbox(feature)
    const [w, s, e, n] = bounds
    // An envelope untouched by any outline edge is wholly inside or outside, including holes.
    if (!edges.collides(bounds)) return booleanPointInPolygon([w, s], site) ? feature : null
    const step = .002
    // Cache small windows of complex outlines so thousands of lots/buildings don't reclip the whole site.
    if (!complex || e - w >= step || n - s >= step)
      return intersect(featureCollection([site, feature]))
    const parts: Shape[] = []
    for (let x = Math.floor(w / step); x <= Math.floor(e / step); x++) {
      for (let y = Math.floor(s / step); y <= Math.floor(n / step); y++) {
        const key = `${x}/${y}`
        if (!cache.has(key)) cache.set(key, intersect(featureCollection([site, bboxPolygon([x * step, y * step, (x + 1) * step, (y + 1) * step])])))
        const window = cache.get(key)
        const part = window && intersect(featureCollection([window, feature]))
        if (part) parts.push(part)
      }
    }
    return parts.length > 1 ? union(featureCollection(parts)) : parts[0] ?? null
  }
}

export function checkExistingFeatures(site: Feature<Polygon>, power: PowerData, clip = (feature: Shape) => intersect(featureCollection([site, feature]))) {
  const result: ExistingFeatures & { footprints: Shape | null } = {
    state: power.state === 'unavailable' || power.featuresUnknown ? 'unknown' : 'known',
    crossings: [], buildings: { type: 'FeatureCollection', features: [] }, buildingAreaM2: 0, footprints: null,
    corridorAreaM2: 0, corridors: null, available: site, reason: power.featureReason,
  }
  if (result.state === 'unknown') return result
  const [w, s, e, n] = bbox(site)
  const corridors: Feature<Polygon | MultiPolygon>[] = []
  const interior = buffer(site, -.2, { units: 'meters', steps: 2 })
  const edges = geojsonRbush<LineString>().load(lineSegment(site))
  for (const asset of power.assets.features) {
    const b = bbox(asset)
    if (b[0] > e || b[2] < w || b[1] > n || b[3] < s) continue
    const p = asset.properties
    if (p.building && p.building !== 'no' && ['Polygon', 'MultiPolygon'].includes(asset.geometry.type)) {
      const overlap = clip(asset as Shape)
      if (overlap && area(overlap) > 1) {
        result.buildings.features.push({ ...overlap, properties: p, id: asset.id })
      }
    }
    const kind = p.highway ? 'road' : p.railway && !['abandoned', 'disused', 'proposed'].includes(String(p.railway)) ? 'railway' : p.waterway ? 'waterway' : null
    if (!kind) continue
    for (const line of lineParts(asset)) {
      const meters = insideLength(line, interior, segment =>
        edges.search(segment).features.flatMap(edge => lineIntersect(segment, edge).features.map(f => f.geometry.coordinates)))
      if (meters <= 1) continue
      const cls = String(p.highway ?? p.railway ?? p.waterway)
      const widthM = CORRIDOR_WIDTHS[cls] ?? CORRIDOR_WIDTHS[kind] ?? 8
      result.crossings.push({ id: String(asset.id ?? p.id ?? ''), kind, class: cls, lengthM: meters, widthM })
      const band = buffer(line, widthM / 2, { units: 'meters', steps: 4 })
      const overlap = band ? clip(band) : null
      if (overlap) corridors.push(overlap)
    }
  }
  result.corridors = mergeAreas(corridors)
  result.corridorAreaM2 = result.corridors ? area(result.corridors) : 0
  const buildings = result.buildings.features as Feature<Polygon | MultiPolygon>[]
  const footprints = result.footprints = mergeAreas(buildings)
  result.buildingAreaM2 = footprints ? area(footprints) : 0
  const blocked = result.corridors && footprints ? mergeAreas([result.corridors, footprints]) : result.corridors ?? footprints
  result.available = blocked ? stableArea(subtractArea(site, blocked)) : site
  return result
}

export type BlockResult = { polygon: Feature<Polygon> | null; reason?: Text }
export const BLOCK_LIMIT_HA = 30
// Walkways and yard tracks run inside a site rather than around it. In a factory or rail depot they add
// thousands of short segments, so the block check gave up as "too complex" (JR Hamamatsu works, 2026-12-21).
const INNER_HIGHWAYS = new Set(['footway', 'path', 'steps', 'cycleway', 'pedestrian', 'corridor', 'platform', 'bridleway', 'elevator', 'proposed', 'construction'])
const INNER_RAIL_SERVICES = new Set(['yard', 'siding', 'spur', 'crossover'])
export function pickBlock(location: Position, assets: Assets): BlockResult {
  // Node every intersection before polygonizing: bridges without a shared level do not bound ground blocks.
  const segments: Feature<LineString>[] = []
  for (const asset of assets.features) {
    const p = asset.properties
    if (!(p.highway || p.railway || p.waterway) || p.bridge === 'yes' || p.tunnel === 'yes' || Number(p.layer ?? 0) !== 0) continue
    if (INNER_HIGHWAYS.has(String(p.highway)) || (p.railway && INNER_RAIL_SERVICES.has(String(p.service)))) continue
    for (const line of lineParts(asset)) for (let i = 1; i < line.geometry.coordinates.length; i++) {
      const a = line.geometry.coordinates[i - 1], b = line.geometry.coordinates[i]
      if (a[0] !== b[0] || a[1] !== b[1]) segments.push(lineString([a, b]))
    }
  }
  const indexed = segments.map(line => ({ line, bounds: bbox(line) }))
  let tooComplex = false
  for (const radius of [.0015, .003, .006, .012]) {
    const nearby = indexed.filter(({ bounds: b }) =>
      b[0] < location[0] + radius && b[2] > location[0] - radius && b[1] < location[1] + radius && b[3] > location[1] - radius)
    if (nearby.length > 2500) { tooComplex = true; continue }
    const nodes = nearby.map(({ line }) => [...line.geometry.coordinates])
    for (let i = 0; i < nearby.length; i++) for (let j = i + 1; j < nearby.length; j++) {
      const a = nearby[i].bounds, b = nearby[j].bounds
      if (a[0] > b[2] || a[2] < b[0] || a[1] > b[3] || a[3] < b[1]) continue
      for (const crossing of lineIntersect(nearby[i].line, nearby[j].line).features) {
        nodes[i].push(crossing.geometry.coordinates); nodes[j].push(crossing.geometry.coordinates)
      }
    }
    const edges = new Map<string, Feature<LineString>>()
    nodes.forEach((cuts, i) => {
      const start = nearby[i].line.geometry.coordinates[0]
      cuts.sort((p, q) => (p[0] - start[0]) ** 2 + (p[1] - start[1]) ** 2 - ((q[0] - start[0]) ** 2 + (q[1] - start[1]) ** 2))
      const rounded = cuts.map(p => p.map(n => Math.round(n * 1e8) / 1e8))
      for (let j = 1; j < rounded.length; j++) {
        if (rounded[j].join(',') === rounded[j - 1].join(',')) continue
        const key = [rounded[j].join(','), rounded[j - 1].join(',')].sort().join('|')
        edges.set(key, lineString([rounded[j - 1], rounded[j]]))
      }
    })
    const found = polygonize(featureCollection([...edges.values()])).features
      .filter(f => booleanPointInPolygon(point(location), f))
      .sort((a, b) => area(a) - area(b))[0]
    if (!found) continue
    if (area(found) > BLOCK_LIMIT_HA * 10000) return { polygon: null, reason: text(`ブロックが上限${BLOCK_LIMIT_HA}haを超えます。敷地を描画してください。`, `Enclosing block exceeds the stated ${BLOCK_LIMIT_HA}ha limit. Draw the parcel instead.`) }
    return { polygon: polygon(found.geometry.coordinates) }
  }
  return { polygon: null, reason: tooComplex
    ? text('道路網が複雑で安全にブロックを提案できません。敷地を描画してください。', 'Network too complex to propose a block safely. Draw the parcel instead.')
    : text('周囲に閉じた道路・水路・鉄道ブロックが見つかりません。敷地を描画してください。', 'No enclosing road / waterway / railway block found. Draw the parcel instead.') }
}
