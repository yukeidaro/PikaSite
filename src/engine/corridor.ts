import {
  area, bbox, bboxPolygon, buffer, difference, featureCollection, intersect, multiLineString, pointOnFeature,
  pointToLineDistance, pointToPolygonDistance, distance, polygon, union,
} from '@turf/turf'
import type { BBox, Feature, FeatureCollection, Geometry, LineString, MultiPolygon, Polygon, Position } from 'geojson'
import { SCREENING } from '../config'
import tileLayers from '../../shared/tile-layers.json'
import { decodeFlood } from './raster'
import { boundsOverlap as overlaps } from './lots'

export const CORRIDOR = { widthM: 200, minAreaM2: 1000, elevationM: 15, maxWidthM: 1000, maxDrawKm: 35 }
export type Shape = Feature<Polygon | MultiPolygon>
export type Rail = Feature<LineString, { id: number; line: 'shinkansen' | 'main' | 'chuo'; elevated: boolean }>
export type Rating = 'promising' | 'review' | 'unsuitable' | 'missing'
type Reason = 'flood' | 'elevated' | 'proximityUnknown' | 'eligible'
type FloodBand = { lower: number; upper: number }
export type Candidate = {
  id: number; polygon: Feature<Polygon>; areaM2: number; zone: number; planning: string
  flood: FloodBand | null; elevated: boolean | null; powerM: number | null; residentialM: number | null
  rating: 'promising' | 'review'; reason: Reason
}
export type Zone = { shape: Shape; code: number; planning: string }
export type FloodTile = { x: number; y: number; pixels?: Uint8ClampedArray; outside?: boolean; retrievedAt: string }
type Located = { shape: Feature<Geometry>; bounds: BBox }
type BandMask = { band: FloodBand; shape: Shape; bounds: BBox }
export const FLOOD_Z = tileLayers.hazards.flood.z
const tileSize = 256
const worldSize = tileSize * 2 ** FLOOD_Z
type PixelRun = { x: number; end: number; y: number; value: number }

export function corridorBuffer(lines: Feature<LineString>[], widthM: number) {
  if (!lines.length || !(widthM > 0)) throw new Error('Invalid corridor line or width')
  const shape = buffer(multiLineString(lines.map(line => line.geometry.coordinates)), widthM, { units: 'meters', steps: 6 })
  if (!shape) throw new Error('Corridor buffer is empty')
  return shape
}

export function zoningClass(code: number) {
  return code >= 8 && code <= 12 ? 'eligible' : (code >= 1 && code <= 7) || code === 13 ? 'residential' : 'unknown'
}

export function classifyCandidate(flood: FloodBand | null, elevated: boolean | null, powerM: number | null, residentialM: number | null): Pick<Candidate, 'rating' | 'reason'> {
  if (flood) return { rating: 'review', reason: 'flood' }
  if (elevated) return { rating: 'review', reason: 'elevated' }
  if (powerM === null || residentialM === null || elevated === null) return { rating: 'review', reason: 'proximityUnknown' }
  return { rating: 'promising', reason: 'eligible' }
}

export function minimumPieces(shape: Shape | null, minAreaM2: number) {
  if (!shape) return []
  const polygons = shape.geometry.type === 'Polygon' ? [shape.geometry.coordinates] : shape.geometry.coordinates
  return polygons.map(coordinates => {
    const piece = polygon(coordinates)
    return { polygon: piece, areaM2: area(piece) }
  }).filter(piece => piece.areaM2 >= minAreaM2)
}

const combine = (shapes: Shape[]) => shapes.length > 1 ? union(featureCollection(shapes)) : shapes[0] ?? null
const clip = (a: Shape, b: Shape) => intersect(featureCollection([a, b]))
const cut = (a: Shape, b: Shape[]) => b.length ? difference(featureCollection([a, ...b])) : a

export function corridorTileRange([w, s, e, n]: number[]) {
  const x = (lon: number) => Math.floor((lon + 180) / 360 * 2 ** FLOOD_Z)
  const y = (lat: number) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** FLOOD_Z)
  return [x(w), y(n), x(e), y(s)]
}

function pixelBox(left: number, top: number, right: number, bottom: number) {
  const lon = (x: number) => x / worldSize * 360 - 180
  const lat = (y: number) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y / worldSize))) * 180 / Math.PI
  return bboxPolygon([lon(left), lat(bottom), lon(right), lat(top)])
}

function tileMasks(tile: FloodTile, corridor: Shape) {
  const left = tile.x * tileSize, top = tile.y * tileSize
  const tileShape = pixelBox(left, top, left + tileSize, top + tileSize)
  const extent = clip(corridor, tileShape)
  if (!extent) return null
  if (tile.outside) return { known: extent, severe: null, bands: [] }
  const pixels = tile.pixels
  if (!pixels) return null

  // Merge equal horizontal runs vertically before clipping. Pixels are solid cells, not point samples.
  const colors = new Map<number, number>()
  const lookup = new Map<number, FloodBand>()
  const masks = new Map<number, Shape[]>()
  let active = new Map<number, PixelRun>()
  const flush = (run: PixelRun, bottom: number) => {
    const rect = pixelBox(left + run.x, top + run.y, left + run.end, top + bottom)
    const list = masks.get(run.value)
    if (list) list.push(rect)
    else masks.set(run.value, [rect])
  }
  const bin = (offset: number) => {
    if (pixels[offset + 3] === 0) return 0
    const rgb = pixels[offset] * 65536 + pixels[offset + 1] * 256 + pixels[offset + 2]
    const cached = colors.get(rgb)
    if (cached !== undefined) return cached
    const band = decodeFlood(pixels.subarray(offset, offset + 4))
    const value = !band ? -1 : band.lower >= SCREENING.severeDepthM ? -2 : band.upper ?? -1
    if (value > 0 && band?.upper != null) lookup.set(value, { lower: band.lower, upper: band.upper })
    colors.set(rgb, value)
    return value
  }
  for (let y = 0; y < tileSize; y++) {
    const next = new Map<number, PixelRun>()
    const offset = y * tileSize * 4
    for (let x = 0; x < tileSize;) {
      const value = bin(offset + x * 4)
      let end = x + 1
      while (end < tileSize && bin(offset + end * 4) === value) end++
      if (value !== 0) {
        const key = (x * (tileSize + 1) + end) * 100 + Math.round(value * 10)
        const previous = active.get(key)
        next.set(key, previous ?? { x, end, y, value })
        active.delete(key)
      }
      x = end
    }
    for (const run of active.values()) flush(run, y)
    active = next
  }
  for (const run of active.values()) flush(run, tileSize)
  const extentBounds = bbox(extent)
  const mask = (value: number) => combine(masks.get(value)?.filter(rect => overlaps(bbox(rect), extentBounds)) ?? [])
  const unknown = mask(-1), severe = mask(-2)
  const known = unknown ? cut(extent, [unknown]) : extent
  const bands: BandMask[] = []
  for (const [value, band] of lookup) {
    const shape = mask(value)
    if (shape) bands.push({ shape, band, bounds: bbox(shape) })
  }
  return { known, severe: severe && clip(extent, severe), bands }
}

function distanceFrom(p: Position, asset: Feature<Geometry>): number {
  const options = { units: 'meters' as const }
  const geometry = asset.geometry
  if (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon') return Math.max(0, pointToPolygonDistance(p, geometry, options))
  if (geometry.type === 'Point') return distance(p, geometry.coordinates, options)
  if (geometry.type === 'MultiPoint') return Math.min(...geometry.coordinates.map(q => distance(p, q, options)))
  if (geometry.type === 'LineString') return pointToLineDistance(p, geometry, options)
  if (geometry.type === 'MultiLineString') return Math.min(...geometry.coordinates.map(coordinates => pointToLineDistance(p, { type: 'LineString', coordinates }, options)))
  return Infinity
}

function nearest(p: Position, assets: Located[]) {
  let best = Infinity
  for (const { shape, bounds: [w, s, e, n] } of assets) {
    // Conservative lower bound for pruning within the regional extracts.
    if (Math.max(Math.max(w - p[0], p[0] - e, 0) * 85000, Math.max(s - p[1], p[1] - n, 0) * 110000) > best) continue
    best = Math.min(best, distanceFrom(p, shape))
  }
  return Number.isFinite(best) ? best : null
}

export type ScanResults = {
  corridor: Shape; missing: Shape | null; unsuitable: Shape | null; candidates: Candidate[]
  missingShare: number; floodDates: string[]
}

export async function scanCorridor(
  corridor: Shape, zones: Zone[], tiles: FloodTile[], elevated: Shape | null, railCoverage: BBox | null,
  substations: Feature<Geometry>[], powerCoverage: number[] | null, minAreaM2: number, signal: AbortSignal,
): Promise<ScanResults> {
  let lastYield = performance.now()
  const checkpoint = async () => {
    signal.throwIfAborted()
    if (performance.now() - lastYield < 12) return
    await new Promise(resolve => setTimeout(resolve, 0))
    signal.throwIfAborted()
    lastYield = performance.now()
  }
  const knownFlood: Shape[] = [], severe: Shape[] = [], bands: BandMask[] = []
  const dates = new Set<string>()
  for (const tile of tiles) {
    const masks = tileMasks(tile, corridor)
    if (masks?.known) { knownFlood.push(masks.known); dates.add(tile.retrievedAt) }
    if (masks?.severe) severe.push(masks.severe)
    if (masks) bands.push(...masks.bands)
    await checkpoint()
  }
  const flood = combine(knownFlood), severeMask = combine(severe)
  const combined = new Map<number, { shapes: Shape[]; planning: string }>()
  const knownZoning: Shape[] = [], residential: Located[] = []
  const floodBounds = flood && bbox(flood)
  for (const { shape, code, planning } of zones) {
    const kind = zoningClass(code)
    if (kind === 'unknown') continue
    const bounds = bbox(shape)
    if (kind === 'residential') residential.push({ shape, bounds })
    if (!flood || !floodBounds || !overlaps(floodBounds, bounds)) continue
    const part = clip(flood, shape)
    if (part) {
      knownZoning.push(part)
      const group = combined.get(code)
      if (group) group.shapes.push(part)
      else combined.set(code, { shapes: [part], planning })
    }
    await checkpoint()
  }
  const stations = substations.map(shape => ({ shape, bounds: bbox(shape) }))
  const excluded = [...[...combined].filter(([code]) => zoningClass(code) === 'residential').flatMap(([, group]) => group.shapes), ...(severeMask ? [severeMask] : [])]
  const candidates: Candidate[] = []
  for (const [zone, { shapes, planning }] of [...combined].sort(([a], [b]) => b - a)) {
    if (zoningClass(zone) !== 'eligible') continue
    const part = combine(shapes)
    if (!part) continue
    const safe = cut(part, excluded)
    if (safe) excluded.push(safe)
    for (const piece of minimumPieces(safe, minAreaM2)) {
      const bounds = bbox(piece.polygon)
      const p = pointOnFeature(piece.polygon).geometry.coordinates
      const hit = elevated && overlaps(bbox(elevated), bounds) && clip(elevated, piece.polygon)
      const elevatedTrack = hit ? true : railCoverage && bounds[0] >= railCoverage[0] && bounds[1] >= railCoverage[1]
        && bounds[2] <= railCoverage[2] && bounds[3] <= railCoverage[3] ? false : null
      const floodClass = bands.filter(({ bounds: bandBounds }) => overlaps(bounds, bandBounds))
        .sort((a, b) => b.band.upper - a.band.upper)
        .find(({ shape }) => clip(piece.polygon, shape))?.band ?? null
      const powerM = powerCoverage && overlaps(powerCoverage, [p[0], p[1], p[0], p[1]]) ? nearest(p, stations) : null
      const residentialM = nearest(p, residential)
      candidates.push({ ...piece, id: candidates.length + 1, zone, planning, flood: floodClass, elevated: elevatedTrack,
        powerM, residentialM, ...classifyCandidate(floodClass, elevatedTrack, powerM, residentialM) })
      await checkpoint()
    }
  }
  const known = combine(knownZoning)
  const missing = known ? cut(corridor, [known]) : corridor
  const unsuitable = known && cut(known, candidates.map(candidate => candidate.polygon))
  return { corridor, missing, unsuitable, candidates, missingShare: missing ? Math.min(1, area(missing) / area(corridor)) : 0, floodDates: [...dates].sort() }
}

export function scanMap(result: ScanResults): FeatureCollection<Polygon | MultiPolygon, { rating: Rating | 'corridor'; id?: number }> {
  return featureCollection<Polygon | MultiPolygon, { rating: Rating | 'corridor'; id?: number }>([
    { ...result.corridor, properties: { rating: 'corridor' } },
    ...(result.missing ? [{ ...result.missing, properties: { rating: 'missing' as const } }] : []),
    ...(result.unsuitable ? [{ ...result.unsuitable, properties: { rating: 'unsuitable' as const } }] : []),
    ...result.candidates.map(({ polygon, rating, id }) => ({ ...polygon, properties: { rating, id } })),
  ])
}
