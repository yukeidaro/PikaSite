import { bbox, bboxClip, length, lineString } from '@turf/turf'
import type { BBox, Feature, FeatureCollection, LineString, Position } from 'geojson'
import { dataUrl, loadPlanning, pixelTile, readGzipJson, tileManifest, waitFor } from '../data'
import type { Assets } from '../types'
import { isRecord, validateGeoJSON } from '../validation'
import { regionalZoneCode, type PlanningFile } from './planningData'
import { CORRIDOR, corridorBuffer, corridorTileRange, FLOOD_Z, scanCorridor, type FloodTile, type PublicPlan, type Rail, type RailwayLand, type Zone } from './corridor'
import { boundsOverlap as overlaps } from './lots'
import { corridorCities, type CorridorCity, type ScanChoice } from './corridorOptions'
import { maskTypes, openTypes, type OpenPatch, type OpenScan, type OpenSource, type PhotoTile } from './corridorOpen'
import type { Municipality } from './corridorDisclosure'

type RailRegion = { id: CorridorCity; center: [number, number]; bbox: BBox; planning: string }
type RailIndex = { regions: RailRegion[]; source: string; retrievedAt: string; osmBase: string }

const json = async (file: string, optional = false): Promise<unknown> => {
  const response = await fetch(dataUrl(`corridor/${file}`), { signal: AbortSignal.timeout(20000) })
  if (optional && response.status === 404) return null
  if (!response.ok) throw new Error(`Corridor data HTTP ${response.status}: ${file}`)
  return file.endsWith('.gz') ? readGzipJson(response) : response.json()
}
let municipalities: Promise<Municipality[]> | undefined
export function loadCorridorMunicipalities() {
  return municipalities ??= json('municipalities.geojson.gz').then(value => {
    return validateGeoJSON(value, 'zoning').features.map(feature => {
      const { geometry, properties: { name } } = feature
      if (typeof name !== 'string' || !name || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) throw new Error('Invalid municipality boundary')
      return { shape: { ...feature, geometry, bbox: bbox(feature) }, name }
    })
  }).catch(error => { municipalities = undefined; throw error })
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
type CorridorPower = { assets: Assets; bbox: BBox; resource: string; retrievedAt: string; osmBase: string }
const powerFiles = new Map<CorridorCity, Promise<CorridorPower>>()
export function loadCorridorPower(city: CorridorCity) {
  if (!powerFiles.has(city)) powerFiles.set(city, json(`${city}-power.geojson.gz`).then(value => {
    if (!isRecord(value) || !Array.isArray(value.bbox) || value.bbox.length !== 4 || !value.bbox.every(Number.isFinite)
      || typeof value.resource !== 'string' || !value.resource.startsWith('https://download.geofabrik.de/')
      || typeof value.retrievedAt !== 'string' || typeof value.osmBase !== 'string') throw new Error('Invalid corridor power metadata')
    return { assets: validateGeoJSON(value, 'power'), bbox: value.bbox as BBox,
      resource: value.resource, retrievedAt: value.retrievedAt, osmBase: value.osmBase }
  }).catch(error => { powerFiles.delete(city); throw error }))
  return powerFiles.get(city)!
}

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
    if (!cells.has(file)) cells.set(file, json(file)
      .then(value => {
        const features = validateGeoJSON(value, 'power').features
        for (const feature of features) feature.bbox = bbox(feature)
        return features
      }).catch(error => { cells.delete(file); throw error }))
    return cells.get(file)!
  })), signal)
  return parts.flat().filter(f => overlaps(bounds, f.bbox!))
}

type OpenReference = { source: string; retrievedAt: string }
type ScreeningSource = 'osm' | 'schools' | 'planning' | 'water'
type OpenDataset = OpenScan & { buildings: OpenReference; osm: OpenReference; aerial: OpenReference; screening: Record<ScreeningSource, OpenReference> }
let openIndex: Promise<unknown> | undefined
const openSets = new Map<CorridorCity, Promise<OpenDataset>>()
const photoTile = (value: unknown): value is PhotoTile => isRecord(value)
  && typeof value.path === 'string' && /^(tiles|corridor\/open)\/seamlessphoto\/18\/\d+\/\d+\.jpg$/.test(value.path)
  && typeof value.url === 'string' && value.url.startsWith('https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/')
  && typeof value.retrievedAt === 'string'

function loadOpen(city: CorridorCity) {
  if (!openSets.has(city)) openSets.set(city, (async () => {
    const manifest = await (openIndex ??= json('open/index.json').catch(error => { openIndex = undefined; throw error }))
    if (!isRecord(manifest) || !isRecord(manifest.regions) || !isRecord(manifest.photo)) throw new Error('Invalid open-land index')
    const region = manifest.regions[city]
    if (!isRecord(region) || !isRecord(region.buildings) || !isRecord(region.osm) || region.file !== `${city}.geojson.gz`
      || !Array.isArray(region.buildings.tiles) || !Array.isArray(region.photoDates)) throw new Error(`Invalid open-land index: ${city}`)
    const reference = (source: unknown, dates: unknown[]): OpenReference => {
      if (typeof source !== 'string' || !source.startsWith('https://') || !dates.length
        || !dates.every((date): date is string => typeof date === 'string' && Number.isFinite(Date.parse(date)))) throw new Error('Invalid open-land provenance')
      return { source, retrievedAt: dates.reduce((latest, date) => date > latest ? date : latest) }
    }
    const value = await json(`open/${region.file}`)
    if (!isRecord(value) || !isRecord(value.coverage) || !isRecord(value.photos)) throw new Error('Invalid open-land coverage')
    const { features } = validateGeoJSON(value, 'zoning')
    const coverage = validateGeoJSON({ type: 'FeatureCollection', features: [
      { type: 'Feature', geometry: value.coverage, properties: {} },
    ] }, 'zoning').features[0]
    if (coverage.geometry.type !== 'Polygon' && coverage.geometry.type !== 'MultiPolygon') throw new Error('Invalid open-land coverage')
    const shapes = features.map((shape, patch): OpenPatch => {
      const { type, grid, rail } = shape.properties
      const known = openTypes.find(tag => tag === type)
      if (shape.geometry.type !== 'Polygon' || !known || !Array.isArray(grid) || grid.length !== 4
        || !grid.slice(0, 3).every(Number.isInteger) || grid[2] < 1 || typeof grid[3] !== 'string'
        || rail !== null && (!isRecord(rail) || typeof rail.id !== 'string'
          || typeof rail.railwayArea !== 'string' || typeof rail.operatorTagged !== 'boolean' || typeof rail.nameTagged !== 'boolean')) {
        throw new Error(`Invalid open-land feature: ${city}`)
      }
      return { ...shape, geometry: shape.geometry, properties: {
        type: known, grid: [grid[0], grid[1], grid[2], grid[3]], rail: rail as OpenSource['rail'], patch,
      } }
    })
    for (const mask of validateGeoJSON(value.screening, 'zoning').features) {
      const { geometry, properties: { patch, kind } } = mask
      const key = maskTypes.find(key => key === kind)
      const source = typeof patch === 'number' && shapes[patch]?.properties
      if (!key || !source || (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon')) throw new Error('Invalid corridor screening mask')
      const masks = source.masks ??= {}
      if (masks[key]) throw new Error('Duplicate corridor screening mask')
      masks[key] = { ...mask, geometry }
    }
    const photos = Object.fromEntries(Object.entries(value.photos).map(([key, tile]) => {
      if (!photoTile(tile)) throw new Error(`Invalid open-land thumbnail: ${city}/${key}`)
      return [key, tile] as const
    }))
    const located = (value: unknown) => validateGeoJSON(value, 'zoning').features.map(feature => {
      const { geometry } = feature
      if (geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') throw new Error('Invalid open-land context area')
      return { ...feature, geometry, bbox: bbox(feature) }
    })
    const sources = region.screening
    const screeningReference = (key: ScreeningSource) => {
      const row = isRecord(sources) ? sources[key] : null
      if (!isRecord(row)) throw new Error('Invalid corridor screening source')
      return reference(row.source, [row.retrievedAt])
    }
    return { features: shapes, photos, largeBuildingBuffers: located(value.largeBuildingBuffers), districts: located(value.readjustmentAreas),
      coverage: { ...coverage, geometry: coverage.geometry },
      buildings: reference(region.buildings.source, region.buildings.tiles.map(tile => isRecord(tile) ? tile.retrievedAt : null)),
      osm: reference(region.osm.source, [region.osm.retrievedAt]), aerial: reference(manifest.photo.source, region.photoDates),
      screening: { osm: screeningReference('osm'), schools: screeningReference('schools'), planning: screeningReference('planning'), water: screeningReference('water') } }
  })().catch(error => { openSets.delete(city); throw error }))
  return openSets.get(city)!
}

let planNotices: Promise<PublicPlan[]> | undefined
function publicPlans() {
  return planNotices ??= json('public-plans.geojson', true).then(value => {
    if (value === null) return []
    return validateGeoJSON(value, 'zoning').features.map(({ type, geometry, properties }): PublicPlan => {
      const { id, source, geometrySource, status, publishedOn, retrievedOn } = properties
      const validDate = (date: unknown): date is string => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date))
      if ((geometry.type !== 'Polygon' && geometry.type !== 'MultiPolygon') || typeof id !== 'string'
        || typeof source !== 'string' || !source.startsWith('https://')
        || typeof geometrySource !== 'string' || !geometrySource.startsWith('https://')
        || (status !== 'soundingResults' && status !== 'interimUseTender') || !validDate(publishedOn) || !validDate(retrievedOn))
        throw new Error('Invalid public plan notice')
      return { type, geometry, properties: { id, source, geometrySource, status, publishedOn, retrievedOn } }
    })
  }).catch(error => { planNotices = undefined; throw error })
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

export async function runCorridor(choice: ScanChoice, preview: RailPreview, widthM: number, minAreaM2: number, signal: AbortSignal, blocks = false) {
  const metadata = await waitFor(railIndex(), signal)
  const drawn = choice.track === 'draw' ? drawnLine(choice.points) : null
  const lines: Feature<LineString>[] = drawn ? [drawn] : preview.lines
  const corridor = corridorBuffer(lines, widthM)
  const bounds = bbox(corridor)
  const region = drawn ? metadata.regions.find(region => overlaps(region.bbox, bounds)) : preview.region
  const zones: Zone[] = [], tiles: FloodTile[] = []
  let badTiles = 0
  const [planning, power, nearby, current, open, plans] = region ? await waitFor(Promise.all([
    zoningCodes(region).then(codes => Promise.all(codes.map(async code => [code, await loadPlanning(code)] as const))),
    loadCorridorPower(region.id), loadTracks(region.id), loadCurrent(region.id),
    blocks ? null : loadOpen(region.id),
    publicPlans(),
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
    power?.assets.features.filter(f => f.properties.power === 'substation') ?? [], power?.bbox ?? null,
    minAreaM2, signal, railwayLand, blocks ? undefined : open ?? null, plans)
  const openSources = open ? { buildings: open.buildings, osm: open.osm, aerial: open.aerial, screening: open.screening } : null
  return { ...result, badTiles, railSource: metadata.source, railDate: metadata.retrievedAt, osmBase: metadata.osmBase,
    powerDate: power?.retrievedAt, powerResource: power?.resource, powerSnapshot: power?.osmBase, powerCity: region?.id,
    utilityArea: region ? 'chubu' as const : undefined, current, openSources, lines, bandTracks: nearby,
    planning: { type: 'FeatureCollection', features: zoningFeatures } satisfies PlanningFile }
}
export type CorridorResult = Awaited<ReturnType<typeof runCorridor>>

export function routeMap(lines: Feature<LineString>[], points: Position[]): FeatureCollection {
  const trace = points.length >= 2 ? [lineString(points)] : points.length === 1
    ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'Point' as const, coordinates: points[0] } }] : []
  return { type: 'FeatureCollection', features: [...lines, ...trace] }
}
