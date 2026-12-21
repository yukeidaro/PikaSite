import { bbox, bboxClip, length, lineString } from '@turf/turf'
import type { BBox, Feature, FeatureCollection, LineString, Position } from 'geojson'
import { bundledSubstations, dataUrl, loadPlanning, pixelTile, tileManifest, waitFor } from '../data'
import type { Assets } from '../types'
import { isRecord, validateGeoJSON } from '../validation'
import { regionalZoneCode, type PlanningFile } from './planningData'
import { CORRIDOR, corridorBuffer, corridorTileRange, FLOOD_Z, scanCorridor, type FloodTile, type Rail, type RailwayLand, type Zone } from './corridor'
import { boundsOverlap as overlaps } from './lots'
import { corridorCities, type CorridorCity, type ScanChoice } from './corridorOptions'

type RailRegion = { id: CorridorCity; center: [number, number]; bbox: BBox; planning: string }
type RailIndex = { regions: RailRegion[]; source: string; retrievedAt: string; osmBase: string }

const json = async (file: string, optional = false): Promise<unknown> => {
  const response = await fetch(dataUrl(`corridor/${file}`), { signal: AbortSignal.timeout(20000) })
  if (optional && response.status === 404) return null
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
const tracks = new Map<CorridorCity, Promise<Rail[]>>()
type Current = { assets: Assets; source: string; retrievedAt: string; osmBase: string; files: { file: string; bbox: BBox }[] }
const currentFiles = new Map<CorridorCity, Promise<Current | null>>()
async function loadCurrent(city: CorridorCity) {
  if (!currentFiles.has(city)) currentFiles.set(city, json(`${city}-current.json`, true).then(async value => {
    if (value === null) return null
    if (!isRecord(value) || typeof value.source !== 'string' || typeof value.retrievedAt !== 'string' || typeof value.osmBase !== 'string'
      || value.bandM !== 1000 || !Array.isArray(value.files)) throw new Error('Invalid current-use metadata')
    const files = value.files.map(entry => {
      if (!isRecord(entry) || typeof entry.file !== 'string' || !new RegExp(`^${city}/\\d+-\\d+\\.json\\.gz$`).test(entry.file)
        || !Array.isArray(entry.bbox) || entry.bbox.length !== 4 || !entry.bbox.every(Number.isFinite)) throw new Error('Invalid current-use file')
      return { file: entry.file, bbox: entry.bbox as BBox }
    })
    const assets = validateGeoJSON(value, 'power')
    const railway = await json(`${city}-railway.geojson`, true)
    if (isRecord(railway) && Array.isArray(railway.snapshots)) {
      const fromOverpass = validateGeoJSON(railway, 'power')
      const byId = new Map(assets.features.map(feature => [feature.id, feature]))
      for (const feature of fromOverpass.features) byId.set(feature.id, feature)
      assets.features = [...byId.values()]
    }
    return { assets, source: value.source, retrievedAt: value.retrievedAt, osmBase: value.osmBase, files }
  }).catch(error => { currentFiles.delete(city); throw error }))
  return currentFiles.get(city)!
}

const cells = new Map<string, Promise<Assets['features']>>()
export async function currentUseAssets(current: Current | null | undefined, bounds: number[], signal: AbortSignal) {
  if (!current) return null
  const files = current.files.filter(file => overlaps(bounds, file.bbox))
  const parts = await waitFor(Promise.all(files.map(({ file }) => {
    if (!cells.has(file)) cells.set(file, fetch(dataUrl(`corridor/${file}`), { signal: AbortSignal.timeout(25000) })
      .then(async response => {
        if (!response.ok || !response.body) throw new Error(`OSM cell HTTP ${response.status}`)
        // Some static hosts serve .gz with Content-Encoding, which the browser decodes before we read it.
        const bytes = new Uint8Array(await response.arrayBuffer())
        const value: unknown = bytes[0] === 0x1f && bytes[1] === 0x8b
          ? await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
          : JSON.parse(new TextDecoder().decode(bytes))
        const features = validateGeoJSON(value, 'power').features
        for (const feature of features) feature.bbox = bbox(feature)
        return features
      }).catch(error => { cells.delete(file); throw error }))
    return cells.get(file)!
  })), signal)
  return parts.flat().filter(f => overlaps(bounds, f.bbox!))
}

const liquids = new Map<CorridorCity, Promise<{ features: Assets['features']; source: string; retrievedAt: string } | null>>()
export function liquefactionData(city: CorridorCity) {
  if (!liquids.has(city)) liquids.set(city, json(`${city}-liquefaction.json`, true).then(value => {
    if (value === null) return null
    if (!isRecord(value) || typeof value.source !== 'string' || typeof value.retrievedAt !== 'string') throw new Error('Invalid liquefaction metadata')
    const { features } = validateGeoJSON(value, 'power')
    for (const feature of features) feature.bbox = bbox(feature)
    return { features, source: value.source, retrievedAt: value.retrievedAt }
  }).catch(error => { liquids.delete(city); throw error }))
  return liquids.get(city)!
}

let zoningFiles: Promise<Record<string, unknown>> | undefined
async function zoningCodes(region: RailRegion) {
  const index = await (zoningFiles ??= json('zoning.json').then(value => {
    if (!isRecord(value) || !isRecord(value.regions)) throw new Error('Invalid corridor zoning index')
    return value.regions
  }).catch(error => { zoningFiles = undefined; throw error }))
  const codes = index[region.id]
  if (!Array.isArray(codes) || !codes.every((code): code is string => typeof code === 'string' && /^\d{5}$/.test(code))) throw new Error('Invalid corridor zoning codes')
  return codes
}

function loadTracks(city: CorridorCity) {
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
  const [planning, power, nearby, current] = region ? await waitFor(Promise.all([
    zoningCodes(region).then(codes => Promise.all(codes.map(async code => [code, await loadPlanning(code)] as const))),
    bundledSubstations(region.id), loadTracks(region.id), loadCurrent(region.id),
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
  const zoningFeatures: PlanningFile['features'] = []
  for (const [planningCode, file] of planning ?? []) for (const shape of file?.file.features ?? []) {
    if (!overlaps(bbox(shape), [bounds[0] - .014, bounds[1] - .01, bounds[2] + .014, bounds[3] + .01])) continue
    zoningFeatures.push(shape)
    const code = shape.properties.t === 'youto' ? regionalZoneCode(shape.properties.YoutoCode) : undefined
    if (code !== undefined) zones.push({ shape, code, planning: planningCode })
  }
  const railwayLand: RailwayLand[] = []
  for (const { geometry, properties, id } of current?.assets.features ?? []) {
    const { railwayArea, operatorTagged, nameTagged } = properties
    if (typeof railwayArea === 'string' && typeof id === 'string' && (geometry.type === 'Polygon' || geometry.type === 'MultiPolygon'))
      railwayLand.push({ type: 'Feature', geometry, properties: { railwayArea, operatorTagged: operatorTagged === true, nameTagged: nameTagged === true }, id })
  }
  const boundsNear = [bounds[0] - .001, bounds[1] - .001, bounds[2] + .001, bounds[3] + .001]
  const raised = nearby?.filter(rail => rail.properties.elevated && overlaps(bbox(rail), boundsNear)) ?? []
  const elevated = raised.length ? corridorBuffer(raised, CORRIDOR.elevationM) : null
  const result = await scanCorridor(corridor, zones, tiles, elevated, drawn ? null : region?.bbox ?? null,
    power?.substations ?? [], power?.region.bbox ?? null, minAreaM2, signal, railwayLand)
  return { ...result, badTiles, railSource: metadata.source, railDate: metadata.retrievedAt, osmBase: metadata.osmBase,
    powerDate: power?.region.retrievedAt, current, lines, bandTracks: nearby, planning: { type: 'FeatureCollection', features: zoningFeatures } satisfies PlanningFile }
}
export type CorridorResult = Awaited<ReturnType<typeof runCorridor>>

export function routeMap(lines: Feature<LineString>[], points: Position[]): FeatureCollection {
  const trace = points.length >= 2 ? [lineString(points)] : points.length === 1
    ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: points[0] } }] : []
  return { type: 'FeatureCollection', features: [...lines, ...trace] }
}
