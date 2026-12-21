import {
  area, bbox, bboxPolygon, buffer, difference, featureCollection, intersect, multiLineString, pointOnFeature,
  pointToLineDistance, pointToPolygonDistance, distance, polygon, union, lineString, nearestPointOnLine, booleanPointInPolygon,
} from '@turf/turf'
import type { BBox, Feature, FeatureCollection, Geometry, LineString, MultiPolygon, Polygon, Position } from 'geojson'
import { SCREENING } from '../config'
import type { Assets } from '../types'
import tileLayers from '../../shared/tile-layers.json'
import { decodeFlood } from './raster'
import { boundsOverlap as overlaps } from './lots'
import { districtFor, openLandFor, screenOpen, type Exclusion, type OpenLand, type OpenScan, type OpenSource } from './corridorOpen'
import { parseVoltages } from './powerLabels'

export const CORRIDOR = { widthM: 200, minAreaM2: 1000, elevationM: 15, maxWidthM: 1000, maxDrawKm: 35 }
export type Shape = Feature<Polygon | MultiPolygon>
export type Rail = Feature<LineString, { id: number; line: 'shinkansen' | 'main' | 'chuo'; elevated: boolean }>
export type Rating = 'promising' | 'review' | 'unsuitable' | 'missing'
type Reason = 'flood' | 'elevated' | 'proximityUnknown' | 'eligible' | 'residentialZoning'
type FloodBand = { lower: number; upper: number | null }
export type RailwayLand = Shape & { properties: { railwayArea: string; operatorTagged: boolean; nameTagged: boolean }; id: string }
export type PlanNotice = { id: string; status: 'soundingResults' | 'interimUseTender'; publishedOn: string; retrievedOn: string; source: string; geometrySource: string }
export type PublicPlan = Shape & { properties: PlanNotice }
export type Substation = { id: string; name: string | null; voltageTag: string | null; voltages: number[]; coordinates: Position; km: number }
export type Candidate = {
  id: number; polygon: Feature<Polygon>; areaM2: number; zone: number | null; planning: string | null
  source: 'zoning' | 'railway'; railwayLand?: { id: string } & RailwayLand['properties']
  openLand?: OpenLand
  readjustment?: true
  district?: number
  publicPlans?: PlanNotice[]
  flood: FloodBand | null; floodKnown: number; elevated: boolean | null; substation: Substation | null; traction?: Substation | null; residentialM: number | null
  rating: 'promising' | 'review'; reason: Reason
}
export type Zone = { shape: Shape; code: number; planning: string }
export type FloodTile = { x: number; y: number; pixels?: Uint8ClampedArray; outside?: boolean; retrievedAt: string }
type Located<T extends Feature<Geometry> = Feature<Geometry>> = { shape: T; bounds: BBox }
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

export function classifyCandidate(flood: FloodBand | null, elevated: boolean | null, powerKm: number | null, residentialM: number | null): Pick<Candidate, 'rating' | 'reason'> {
  if (flood) return { rating: 'review', reason: 'flood' }
  if (elevated) return { rating: 'review', reason: 'elevated' }
  if (powerKm === null || residentialM === null || elevated === null) return { rating: 'review', reason: 'proximityUnknown' }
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
  const depthKeys = new Map<string, number>()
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
    let value = -1
    if (band) {
      const key = `${band.lower}/${band.upper}`
      const known = depthKeys.get(key)
      value = known ?? depthKeys.size + 1
      if (known === undefined) { depthKeys.set(key, value); lookup.set(value, band) }
    }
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
        const key = (x * (tileSize + 1) + end) * 32 + value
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
  const unknown = mask(-1)
  const known = unknown ? cut(extent, [unknown]) : extent
  const bands: BandMask[] = []
  for (const [value, band] of lookup) {
    const shape = mask(value)
    if (shape) bands.push({ shape, band, bounds: bbox(shape) })
  }
  const severe = combine(bands.filter(({ band }) => band.lower >= SCREENING.severeDepthM).flatMap(({ shape }) => clip(extent, shape) ?? []))
  return { known, severe, bands }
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

function nearest<T extends Feature<Geometry>>(p: Position, assets: Located<T>[]) {
  let best = Infinity, asset: Located<T> | undefined
  for (const entry of assets) {
    const { shape, bounds: [w, s, e, n] } = entry
    // Conservative lower bound for pruning within the regional extracts.
    if (Math.max(Math.max(w - p[0], p[0] - e, 0) * 85000, Math.max(s - p[1], p[1] - n, 0) * 110000) > best) continue
    const metres = distanceFrom(p, shape)
    if (metres < best) { best = metres; asset = entry }
  }
  return asset ? { shape: asset.shape, metres: best } : null
}

function substationAt(p: Position, feature: Assets['features'][number]): Substation {
  const { id, geometry, properties } = feature
  const polygons = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.type === 'MultiPolygon' ? geometry.coordinates : []
  const lines = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : polygons.flat()
  const points = geometry.type === 'Point' ? [geometry.coordinates] : geometry.type === 'MultiPoint' ? geometry.coordinates
    : polygons.some(rings => booleanPointInPolygon(p, polygon(rings))) ? [p]
      : lines.map(line => nearestPointOnLine(lineString(line), p).geometry.coordinates)
  const best = points.reduce<{ km: number; coordinates: Position } | null>((best, coordinates) => {
    const km = distance(p, coordinates)
    return !best || km < best.km ? { km, coordinates } : best
  }, null)
  if (!best) throw new Error('Invalid substation geometry')
  return { ...best, id: String(id ?? properties.id), name: properties.name?.trim() || null,
    voltageTag: properties.voltage == null ? null : String(properties.voltage), voltages: parseVoltages(properties.voltage) }
}

export type ScanResults = {
  corridor: Shape; missing: Shape | null; unsuitable: Shape | null; candidates: Candidate[]
  missingShare: number; floodMissingShare: number; floodDates: string[]; openMissingShare: number | null
  excludedPatches: Partial<Record<Exclusion, number[]>>
}

export async function scanCorridor(
  corridor: Shape, zones: Zone[], tiles: FloodTile[], elevated: Shape | null, railCoverage: BBox | null,
  substations: Assets['features'], powerCoverage: number[] | null, minAreaM2: number, signal: AbortSignal, railwayLand: RailwayLand[] = [],
  open?: OpenScan | null, plans: PublicPlan[] = [],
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
  const flood = combine(knownFlood)
  const combined = new Map<string, { zone: number; shapes: Shape[]; planning: string }>()
  const knownZoning: Shape[] = [], residential: Located[] = []
  const locatedZones: (Zone & { bounds: BBox })[] = []
  const floodBounds = flood && bbox(flood)
  for (const { shape, code, planning } of zones) {
    const kind = zoningClass(code)
    if (kind === 'unknown') continue
    const bounds = bbox(shape)
    locatedZones.push({ shape, code, planning, bounds })
    if (kind === 'residential') residential.push({ shape, bounds })
    if (!flood || !floodBounds || !overlaps(floodBounds, bounds)) continue
    const part = clip(flood, shape)
    if (part) {
      knownZoning.push(part)
      const key = `${planning}/${code}`
      const group = combined.get(key)
      if (group) group.shapes.push(part)
      else combined.set(key, { zone: code, shapes: [part], planning })
    }
    await checkpoint()
  }
  const stations = substations.filter(shape => typeof (shape.id ?? shape.properties.id) === 'string').map(shape => ({ shape, bounds: bbox(shape) }))
  const grid = stations.filter(({ shape }) => !['traction', 'other'].includes(String(shape.properties.substationKind)))
  const traction = stations.filter(({ shape }) => shape.properties.substationKind === 'traction')
  const publicPlans = plans.map(shape => ({ shape, bounds: bbox(shape) }))
  const excluded = [...severe, ...[...combined.values()].filter(({ zone }) => zoningClass(zone) === 'residential')
    .flatMap(group => group.shapes)].map(shape => ({ shape, bounds: bbox(shape) }))
  const candidates: Candidate[] = []
  const rejected = new Map<Exclusion, Set<number>>()
  const bandOrder = bands.sort((a, b) => b.band.lower - a.band.lower)
  const elevatedBounds = elevated && bbox(elevated)
  const patches = open?.features.map(shape => ({ shape, bounds: bbox(shape) })) ?? []
  if (open !== undefined) minAreaM2 = Math.max(minAreaM2, CORRIDOR.minAreaM2)
  function add(piece: ReturnType<typeof minimumPieces>[number], zone: number | null, planning: string | null, rail?: Candidate['railwayLand'], source?: OpenSource) {
    const bounds = bbox(piece.polygon)
    const p = pointOnFeature(piece.polygon).geometry.coordinates
    const openLand = source && open ? openLandFor(piece.polygon, source, open, p, bounds) : undefined
    const screening = source && openLand ? screenOpen(piece.polygon, piece.areaM2, source, openLand.aerial) : undefined
    if (source && screening?.reasons.length) {
      for (const reason of screening.reasons) {
        const patches = rejected.get(reason) ?? new Set<number>()
        patches.add(source.patch)
        rejected.set(reason, patches)
      }
      return false
    }
    const hit = elevated && elevatedBounds && overlaps(elevatedBounds, bounds) && clip(elevated, piece.polygon)
    const elevatedTrack = hit ? true : railCoverage && bounds[0] >= railCoverage[0] && bounds[1] >= railCoverage[1]
      && bounds[2] <= railCoverage[2] && bounds[3] <= railCoverage[3] ? false : null
    const floodClass = bandOrder.find(({ bounds: bandBounds, shape, band }) => (rail || band.lower < SCREENING.severeDepthM)
      && overlaps(bounds, bandBounds) && clip(piece.polygon, shape))?.band ?? null
    const covered = rail && flood && clip(flood, piece.polygon)
    const floodKnown = rail ? covered ? Math.min(1, area(covered) / piece.areaM2) : 0 : 1
    const powerKnown = powerCoverage && overlaps(powerCoverage, [p[0], p[1], p[0], p[1]])
    const closest = (assets: typeof stations) => {
      const match = powerKnown && nearest(p, assets)
      return match ? substationAt(p, match.shape) : null
    }
    const substation = closest(grid)
    const district = screening?.readjustment && open?.districts ? districtFor(piece.polygon, piece.areaM2, bounds, open.districts) : undefined
    const residentialM = nearest(p, residential)?.metres ?? null
    const affectedPlans = publicPlans.filter(plan => overlaps(bounds, plan.bounds) && area(clip(piece.polygon, plan.shape) ?? featureCollection([])) > 1)
    const rating = classifyCandidate(floodClass, elevatedTrack, substation?.km ?? null, residentialM)
    candidates.push({ ...piece, id: candidates.length + 1, zone, planning, source: rail ? 'railway' : 'zoning',
      ...(rail && { railwayLand: rail }), ...(openLand && { openLand }), ...(screening?.readjustment && { readjustment: true as const }),
      ...(district !== undefined && { district }),
      ...(affectedPlans.length && { publicPlans: affectedPlans.map(plan => plan.shape.properties) }),
      flood: floodClass, floodKnown, elevated: elevatedTrack,
      substation, traction: closest(traction), residentialM, ...(zone !== null && zoningClass(zone) === 'residential'
        ? { rating: 'review', reason: 'residentialZoning' } as const : zone === null || floodKnown < .98 && !floodClass
          ? { rating: 'review', reason: 'proximityUnknown' } as const : rating) })
    return true
  }
  for (const { zone, shapes, planning } of [...combined.values()].sort((a, b) => b.zone - a.zone)) {
    if (zoningClass(zone) !== 'eligible') continue
    const part = combine(shapes)
    if (!part) continue
    const bounds = bbox(part)
    const safe = cut(part, excluded.filter(other => overlaps(bounds, other.bounds)).map(other => other.shape))
    if (safe) excluded.push({ shape: safe, bounds })
    for (const part of open === undefined ? [{ shape: safe, source: undefined }] : safe
      ? patches.filter(p => !p.shape.properties.rail && overlaps(bounds, p.bounds)).map(p => ({ shape: clip(safe, p.shape), source: p.shape.properties })) : []) {
      for (const piece of minimumPieces(part.shape, minAreaM2)) {
        add(piece, zone, planning, undefined, part.source)
        await checkpoint()
      }
    }
  }
  const known = combine(knownZoning)
  const missing = known ? cut(corridor, [known]) : corridor
  const unsuitable = known && (open === undefined
    ? cut(known, candidates.map(candidate => candidate.polygon))
    : combine(severe))
  const railBounds = bbox(corridor)
  const railSources = open === undefined ? railwayLand.map(shape => ({ shape, bounds: bbox(shape), rail: { id: shape.id, ...shape.properties }, source: undefined }))
    : patches.flatMap(({ shape, bounds }) => shape.properties.rail ? [{ shape, bounds, rail: shape.properties.rail, source: shape.properties }] : [])
  const railPieces = railSources.filter(({ bounds }) => overlaps(railBounds, bounds)).flatMap(({ shape, rail, source }) =>
    minimumPieces(clip(corridor, shape), minAreaM2).map(piece => ({ piece, rail, source }))).sort((a, b) => b.piece.areaM2 - a.piece.areaM2)
  const added: { shape: Shape; bounds: BBox }[] = []
  for (const { piece, rail, source } of railPieces) {
    const bounds = bbox(piece.polygon)
    if (added.some(other => overlaps(bounds, other.bounds)
      && area(clip(piece.polygon, other.shape) ?? featureCollection([])) >= .95 * piece.areaM2)) continue
    let best: Zone | undefined
    let bestArea = 1
    for (const zone of locatedZones) {
      if (!overlaps(bounds, zone.bounds)) continue
      const overlap = clip(piece.polygon, zone.shape)
      const m2 = overlap ? area(overlap) : 0
      if (m2 > bestArea) { best = zone; bestArea = m2 }
    }
    if (add(piece, best?.code ?? null, best?.planning ?? null, rail, source)) added.push({ shape: piece.polygon, bounds })
    await checkpoint()
  }
  const total = area(corridor)
  const openCoverage = open && clip(corridor, open.coverage)
  return { corridor, missing, unsuitable, candidates, missingShare: missing ? Math.min(1, area(missing) / total) : 0,
    excludedPatches: Object.fromEntries([...rejected].map(([key, ids]) => [key, [...ids].sort((a, b) => a - b)])),
    floodMissingShare: flood ? Math.max(0, 1 - area(flood) / total) : 1, floodDates: [...dates].sort(),
    openMissingShare: open === undefined ? null : openCoverage ? Math.max(0, 1 - area(openCoverage) / total) : 1 }
}

export function scanMap(result: ScanResults): FeatureCollection<Polygon | MultiPolygon, { rating: Rating | 'corridor'; id?: number }> {
  return featureCollection<Polygon | MultiPolygon, { rating: Rating | 'corridor'; id?: number }>([
    { ...result.corridor, properties: { rating: 'corridor' } },
    ...(result.missing ? [{ ...result.missing, properties: { rating: 'missing' as const } }] : []),
    ...(result.unsuitable ? [{ ...result.unsuitable, properties: { rating: 'unsuitable' as const } }] : []),
    ...result.candidates.map(({ polygon, rating, id }) => ({ ...polygon, properties: { rating, id } })),
  ])
}
