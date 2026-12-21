import { bbox, bboxClip, length, lineString } from '@turf/turf'
import type { BBox, Feature, FeatureCollection, LineString, Position } from 'geojson'
import { bundledSubstations, dataUrl, loadPlanning, pixelTile, tileManifest, waitFor } from '../data'
import { isRecord, validateGeoJSON } from '../validation'
import { regionalZoneCode } from './planningData'
import { CORRIDOR, corridorBuffer, corridorTileRange, FLOOD_Z, scanCorridor, type FloodTile, type Rail, type Zone } from './corridor'
import { boundsOverlap as overlaps } from './lots'

export const corridorCities = ['hamamatsu', 'shizuoka', 'nagoya'] as const
type City = typeof corridorCities[number]
type RailRegion = { id: City; center: [number, number]; bbox: BBox; planning: string }
type RailIndex = { regions: RailRegion[]; source: string; retrievedAt: string; osmBase: string }
export type TrackChoice = Rail['properties']['line'] | 'draw'
export type ScanChoice = { city: City; track: TrackChoice; regional: boolean; points: Position[] }
export const blankChoice: ScanChoice = { city: 'hamamatsu', track: 'shinkansen', regional: false, points: [] }
export const railOptions = (city: City): TrackChoice[] => city === 'nagoya' ? ['shinkansen', 'main', 'chuo', 'draw'] : ['shinkansen', 'main', 'draw']

const json = async (file: string): Promise<unknown> => {
  const response = await fetch(dataUrl(`corridor/${file}`), { signal: AbortSignal.timeout(10000) })
  if (!response.ok) throw new Error(`Corridor data HTTP ${response.status}: ${file}`)
  return response.json()
}
const validRegion = (value: unknown): value is RailRegion => isRecord(value)
  && corridorCities.some(id => id === value.id) && typeof value.planning === 'string' && /^\d{5}$/.test(value.planning)
  && Array.isArray(value.center) && value.center.length === 2 && value.center.every(Number.isFinite)
  && Array.isArray(value.bbox) && value.bbox.length === 4 && value.bbox.every(Number.isFinite)
let index: Promise<RailIndex> | undefined
function railIndex() {
  return index ??= json('index.json').then(value => {
    if (!isRecord(value)) throw new Error('Invalid railway index')
    const { regions, source, retrievedAt, osmBase } = value
    if (!Array.isArray(regions) || !regions.every(validRegion) || !corridorCities.every(id => regions.some(region => region.id === id))
      || typeof source !== 'string' || typeof retrievedAt !== 'string' || typeof osmBase !== 'string') throw new Error('Invalid railway index')
    return { regions, source, retrievedAt, osmBase }
  }).catch(error => { index = undefined; throw error })
}
const tracks = new Map<City, Promise<Rail[]>>()
function loadTracks(city: City) {
  let request = tracks.get(city)
  if (!request) {
    request = json(`${city}.geojson`).then(value => {
      const data = validateGeoJSON(value, 'power')
      return data.features.map(({ geometry, properties }): Rail => {
        const { id, line, elevated } = properties
        if (geometry.type !== 'LineString' || typeof id !== 'number' || (line !== 'main' && line !== 'shinkansen' && line !== 'chuo') || typeof elevated !== 'boolean') throw new Error('Invalid railway geometry')
        return { type: 'Feature', geometry, properties: { id, line, elevated } }
      })
    }).catch(error => { tracks.delete(city); throw error })
    tracks.set(city, request)
  }
  return request
}

export async function railPreview(choice: ScanChoice) {
  const metadata = await railIndex()
  const region = metadata.regions.find(region => region.id === choice.city)!
  if (choice.track === 'draw') return { region, lines: [] }
  const [lon, lat] = region.center
  const stationBox: BBox = [lon - .012, lat - .009, lon + .012, lat + .009]
  const rails = (await loadTracks(region.id)).filter(rail => rail.properties.line === choice.track)
  const lines = choice.regional ? rails : rails.flatMap(rail => {
    if (!overlaps(bbox(rail), stationBox)) return []
    const { geometry } = bboxClip(rail, stationBox)
    const pieces = geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : []
    return pieces.filter(points => points.length >= 2).map(points => lineString(points, rail.properties))
      .filter(line => length(line) > 0)
  })
  if (!lines.length) throw new Error('No railway geometry in the selected stretch')
  return { region, lines }
}
export type RailPreview = Awaited<ReturnType<typeof railPreview>>

export function drawnLine(points: Position[]) {
  if (points.length < 2) return null
  const line = lineString(points)
  const km = length(line)
  return km > 0 && km <= CORRIDOR.maxDrawKm ? line : null
}

export async function runCorridor(choice: ScanChoice, preview: RailPreview, widthM: number, minAreaM2: number, signal: AbortSignal) {
  const metadata = await waitFor(railIndex(), signal)
  const drawn = choice.track === 'draw' ? drawnLine(choice.points) : null
  const lines: Feature<LineString>[] = drawn ? [drawn] : preview.lines
  const corridor = corridorBuffer(lines, widthM)
  const bounds = bbox(corridor)
  const region = drawn ? metadata.regions.find(region => overlaps(region.bbox, bounds)) : preview.region
  const zones: Zone[] = [], tiles: FloodTile[] = []
  let badTiles = 0
  const [planning, power, nearby] = region ? await waitFor(Promise.all([
    loadPlanning(region.planning), bundledSubstations(region.id), drawn ? loadTracks(region.id) : Promise.resolve(preview.lines),
    tileManifest().then(async manifest => {
      const [left, top, right, bottom] = corridorTileRange(bounds)
      const queue: { x: number; y: number }[] = []
      for (let y = top; y <= bottom; y++) for (let x = left; x <= right; x++) {
        const record = manifest.tiles[`flood/${FLOOD_Z}/${x}/${y}`]
        if (record?.status === 404 || record?.path) queue.push({ x, y })
      }
      await Promise.all(Array.from({ length: Math.min(queue.length, 12) }, async () => {
        for (let item; (item = queue.pop());) {
          signal.throwIfAborted()
          const { record, pixels } = await pixelTile('flood', FLOOD_Z, item.x, item.y, signal)
          if (pixels || record.status === 404) tiles.push({ ...item, pixels, outside: record.status === 404, retrievedAt: record.retrievedAt })
          else badTiles++
        }
      }))
      tiles.sort((a, b) => a.x - b.x || a.y - b.y)
    }),
  ]), signal) : []
  for (const shape of planning?.file.features ?? []) {
    const code = shape.properties.t === 'youto' ? regionalZoneCode(shape.properties.YoutoCode) : undefined
    if (code !== undefined && region) zones.push({ shape, code, planning: region.planning })
  }
  const boundsNear = [bounds[0] - .001, bounds[1] - .001, bounds[2] + .001, bounds[3] + .001]
  const raised = nearby?.filter(rail => rail.properties.elevated && overlaps(bbox(rail), boundsNear)) ?? []
  const elevated = raised.length ? corridorBuffer(raised, CORRIDOR.elevationM) : null
  const result = await scanCorridor(corridor, zones, tiles, elevated, drawn ? null : region?.bbox ?? null, power?.substations ?? [], power?.region.bbox ?? null, minAreaM2, signal)
  return { ...result, badTiles, railSource: metadata.source, railDate: metadata.retrievedAt, osmBase: metadata.osmBase, powerDate: power?.region.retrievedAt }
}
export type CorridorResult = Awaited<ReturnType<typeof runCorridor>>

export function routeMap(lines: Feature<LineString>[], points: Position[]): FeatureCollection {
  const trace = points.length >= 2 ? [lineString(points)] : points.length === 1
    ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: points[0] } }] : []
  return { type: 'FeatureCollection', features: [...lines, ...trace] }
}
