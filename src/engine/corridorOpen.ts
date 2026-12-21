import { area, booleanIntersects, booleanPointInPolygon, buffer, featureCollection, intersect } from '@turf/turf'
import type { BBox, Feature, Polygon, Position } from 'geojson'
import { pixelLocation, worldPixel } from '../data'
import type { Candidate, Shape } from './corridor'
import { boundsOverlap } from './lots'

export const openTypes = ['parking', 'brownfield', 'greenfield', 'construction', 'grass', 'farmland', 'plain'] as const
type OpenType = typeof openTypes[number]
export type PhotoTile = { path: string; url: string; retrievedAt: string }
type Grid = [x: number, y: number, columns: number, classes: string]
export const maskTypes = ['school', 'likelySchool', 'park', 'woodland', 'worship', 'river', 'riverStrip', 'waterfront', 'port',
  'construction', 'workStructure', 'gsiStructure', 'readjustment'] as const
type Mask = typeof maskTypes[number]
export type Exclusion = Exclude<Mask, 'construction' | 'workStructure' | 'gsiStructure' | 'readjustment'>
  | 'constructionStructure' | 'constructionUnverified' | 'roofLike' | 'narrow'
export type OpenSource = { type: OpenType; grid: Grid; rail: Candidate['railwayLand'] | null; patch: number; masks?: Partial<Record<Mask, Shape>> }
export type OpenPatch = Feature<Polygon, OpenSource>
export type OpenScan = { coverage: Shape; features: OpenPatch[]; photos: Record<string, PhotoTile>; largeBuildingBuffers?: (Shape & { bbox: BBox })[] }
export type OpenLand = { type: OpenType; aerial: ReturnType<typeof aerialSignal>; attachedParking: boolean | null; thumbnail: PhotoTile | null }
export const PHOTO_Z = 18, PHOTO_STEP = 6
const tileKey = (x: number, y: number) => `${Math.floor(x / 256)}/${Math.floor(y / 256)}`

export function aerialSignal(outline: Feature<Polygon>, [x, y, columns, encoded]: Grid) {
  const pixels = atob(encoded), counts = Array<number>(9).fill(0)
  let sampleTile: string | null = null
  for (let i = 0; i < pixels.length; i++) {
    const value = pixels.charCodeAt(i)
    if (value >= counts.length) throw new Error('Invalid aerial pixel class')
    const px = x + i % columns * PHOTO_STEP + .5, py = y + Math.floor(i / columns) * PHOTO_STEP + .5
    if (value && booleanPointInPolygon(pixelLocation(px, py, PHOTO_Z), outline, { ignoreBoundary: true })) {
      counts[value]++
      if (value !== 6) sampleTile ??= tileKey(px, py)
    }
  }
  const [, green, soil, asphalt, roof, other, unavailable, gravel, vehicles] = counts
  const samples = green + soil + asphalt + roof + other + gravel + vehicles
  const coverage = samples + unavailable ? samples / (samples + unavailable) : null
  const shares = samples ? { vegetation: green / samples, bareSoil: soil / samples, asphalt: (asphalt + vehicles) / samples,
    roofLike: roof / samples, gravelLike: gravel / samples, vehicleLike: vehicles / samples } : null
  const reliable = samples >= 24 && (coverage ?? 0) >= .8 && shares
  return { samples, coverage, shares, sampleTile, suggestsStructures: reliable ? reliable.roofLike >= .28 : null,
    suggestsInUse: reliable ? reliable.asphalt >= .35 && reliable.vehicleLike >= .16 && vehicles >= 5 : null,
    suggestsBare: reliable ? reliable.bareSoil + reliable.gravelLike >= .5 : null }
}

export function openLandFor(piece: Feature<Polygon>, source: OpenSource, { photos, largeBuildingBuffers }: OpenScan, reference: Position, bounds: BBox): OpenLand {
  const aerial = aerialSignal(piece, source.grid)
  const thumbnail = photos[tileKey(...worldPixel(reference, PHOTO_Z))] ?? (aerial.sampleTile ? photos[aerial.sampleTile] : null) ?? null
  const attachedParking = source.type === 'parking' || aerial.suggestsInUse
    ? largeBuildingBuffers?.some(building => boundsOverlap(bounds, building.bbox) && booleanIntersects(piece, building)) ?? null : null
  return { type: source.type, attachedParking, thumbnail, aerial }
}

export function fitsOpenWidth(piece: Feature<Polygon>, width = 25) {
  const core = buffer(piece, -(width / 2 - .001), { units: 'meters', steps: 8 })
  return !!core && area(core) > 0
}

function fitsOpenShape(piece: Feature<Polygon>, m2: number) {
  if (!fitsOpenWidth(piece)) return false
  const ring = piece.geometry.coordinates[0]
  const [lon, lat] = ring[0]
  const scale = Math.cos(lat * Math.PI / 180)
  const vertices = ring.slice(0, -1).map(([x, y]) => [(x - lon) * scale, y - lat])
    .sort(([x, y], [a, b]) => x - a || y - b)
  // The minimum-area rectangle lies along a convex hull edge; measure it in local metric axes.
  const half = (vertices: Position[]) => {
    const hull: Position[] = []
    for (const p of vertices) {
      while (hull.length >= 2) {
        const [a, b] = hull.slice(-2)
        if ((b[0] - a[0]) * (p[1] - a[1]) > (b[1] - a[1]) * (p[0] - a[0])) break
        hull.pop()
      }
      hull.push(p)
    }
    return hull.slice(0, -1)
  }
  const points = [...half(vertices), ...half(vertices.reverse())]
  let smallest = Infinity, fits = false
  for (const [i, [x, y]] of points.entries()) {
    const [nx, ny] = points[(i + 1) % points.length]
    const dx = nx - x, dy = ny - y
    let left = Infinity, right = -Infinity, bottom = Infinity, top = -Infinity
    for (const [x, y] of points) {
      const u = x * dx + y * dy, v = y * dx - x * dy
      left = Math.min(left, u); right = Math.max(right, u)
      bottom = Math.min(bottom, v); top = Math.max(top, v)
    }
    const w = right - left, h = top - bottom
    const edge = Math.hypot(dx, dy), size = w * h / (edge * edge)
    if (size < smallest) {
      smallest = size
      const length = Math.max(w, h)
      fits = length <= 6 * Math.min(w, h) && m2 >= 25 * (length / edge * 111195)
    }
  }
  return fits
}

export function screenOpen(piece: Feature<Polygon>, m2: number, source: OpenSource, aerial: OpenLand['aerial']) {
  const reasons: Exclusion[] = []
  const share = (key: Mask) => {
    const mask = source.masks?.[key]
    const overlap = mask && intersect(featureCollection([piece, mask]))
    return overlap ? area(overlap) / m2 : 0
  }
  for (const key of ['school', 'likelySchool', 'park', 'woodland', 'worship', 'river', 'waterfront', 'port'] as const)
    if (share(key) >= .5) reasons.push(key)
  if (share('riverStrip') >= .5 && !fitsOpenWidth(piece, 40)) reasons.push('riverStrip')
  if (!fitsOpenShape(piece, m2)) reasons.push('narrow')
  const construction = source.type === 'construction' || share('construction') >= .5
  if (share('workStructure') >= .2 || construction && (share('gsiStructure') >= .2 || aerial.suggestsStructures))
    reasons.push('constructionStructure')
  else if (construction && (aerial.suggestsBare !== true || aerial.suggestsInUse)) reasons.push('constructionUnverified')
  else if (aerial.suggestsStructures) reasons.push('roofLike')
  return { reasons, readjustment: share('readjustment') >= .5 }
}
