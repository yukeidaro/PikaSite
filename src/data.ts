import { addressRegion, withRegion } from './engine/addressLots'
import { boundsOverlap, type Lot } from './engine/lots'
import { bbox as publicLotBounds } from '../public/data/lots/manifest.json'
import type { LineLayerSpecification } from 'maplibre-gl'
import { bbox, booleanPointInPolygon, centroid, polygon } from '@turf/turf'
import type { Feature, FeatureCollection, Polygon, Position } from 'geojson'
import sampleData from '../public/data/samples.json'
import tileLayers from '../shared/tile-layers.json'
import type { Assets, Evidence, HazardKey, PixelSample, PowerData, RasterStats, Region, Sample, TerrainPoint, TileManifest, TileRecord, ZoningData } from './types'
import { text } from './types'
import { fetchOverpass, overpassKey, powerQuery, surroundingsQuery, type OverpassElement } from './overpass'
import { jstDate } from './format'
import { localProjection } from './engine/geometry'
import { decodeDem, summarizeRaster, summarizeTerrain } from './engine/raster'
import { validateAddresses, validateGeoJSON, validateReverseAddress } from './validation'
import { SCREENING } from './config'

export const SAMPLES: Sample[] = sampleData
export const REGIONS = [
  { id: 'ishikari', center: [141.3, 43.194], name: text('石狩 / 北海道', 'Ishikari / Hokkaido'), shortName: text('石狩', 'Ishikari') },
  { id: 'inzai', center: [140.133, 35.811], name: text('印西・白井・利根', 'Inzai–Shiroi–Tone'), shortName: text('印西', 'Inzai') },
  { id: 'tama', center: [139.421, 35.617], name: text('多摩・相模原', 'Tama–Sagamihara'), shortName: text('多摩', 'Tama') },
  { id: 'osaka', center: [135.55, 34.854], name: text('茨木・京阪奈 / 大阪', 'Osaka Ibaraki–Keihanna'), shortName: text('大阪', 'Osaka') },
  { id: 'kitakyushu', center: [130.785, 33.945], name: text('北九州 / 響灘', 'Kitakyushu / Hibikinada'), shortName: text('北九州', 'Kitakyushu') },
]
export const samplePolygon = (sample: Sample): Feature<Polygon> => {
  if (!sample.coordinates) throw new Error(`Missing illustrative boundary: ${sample.id}`)
  return polygon(sample.rings ?? [sample.coordinates])
}
export const GSI_POWER_SOURCE = {
  type: 'vector' as const,
  tiles: ['https://cyberjapandata.gsi.go.jp/xyz/experimental_bvmap/{z}/{x}/{y}.pbf'],
  minzoom: 14, maxzoom: 16,
}
export const GSI_POWER_LAYER: LineLayerSpecification = {
  id: 'gsiLines', type: 'line', source: 'gsiLines', 'source-layer': 'structurel', minzoom: 14,
  filter: ['==', ['get', 'ftCode'], 8202],
  layout: { visibility: 'none' },
  paint: { 'line-color': '#d81b60', 'line-width': 2.5 },
}
export const TILE_LAYERS = { ...tileLayers.basemaps, ...tileLayers.hazards, ...tileLayers.terrain }
export type TileLayer = keyof typeof TILE_LAYERS
export const BASEMAP_MAX_ZOOM = { pale: 18, std: 18, seamlessphoto: 18 } as const
export const HAZARD_KEYS = Object.keys(tileLayers.hazards) as HazardKey[]
export const DISPLAY_LAYERS = [...Object.keys(tileLayers.basemaps), ...HAZARD_KEYS] as Exclude<TileLayer, 'dem'>[]
export const dataUrl = (path: string) => `${import.meta.env.BASE_URL}data/${path}`

export async function readGzipJson(response: Response) {
  const bytes = new Uint8Array(await response.arrayBuffer())
  // A host that supplied Content-Encoding may have already decoded the file.
  return bytes[0] === 0x1f && bytes[1] === 0x8b
    ? new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).json()
    : JSON.parse(new TextDecoder().decode(bytes))
}

async function json<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(url.startsWith(dataUrl('')) ? 20000 : 6000)]) })
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`)
  return url.endsWith('.gz') ? readGzipJson(response) : response.json() as Promise<T>
}

let manifestPromise: Promise<TileManifest> | undefined
let manifestFailures = 0
let manifestRetryAt = 0
export function retryTileManifest() {
  if (manifestFailures) { manifestPromise = undefined; manifestRetryAt = 0 }
}
export function tileManifest() {
  if (manifestFailures && Date.now() >= manifestRetryAt) { manifestPromise = undefined; manifestRetryAt = Infinity }
  return manifestPromise ??= json<{ retrievedAt: string; catalog: string; tiles: Record<string, [number, string, string | null]> }>(dataUrl('tile-index.json'))
    .then(index => ({
      ...index,
      tiles: Object.fromEntries(Object.entries(index.tiles).map(([key, [status, retrievedAt, error]]) => {
        const [layer, z, x, y] = key.split('/')
        return [key, { status, retrievedAt, url: tileUrl(layer as TileLayer, Number(z), Number(x), Number(y)),
          ...(status === 200 ? { path: `tiles/${key}.${TILE_LAYERS[layer as TileLayer].extension}` } : {}), ...(error ? { error } : {}) }]
      })),
    })).then(manifest => {
      manifestFailures = 0; manifestRetryAt = 0
      return manifest
    }).catch(error => {
      manifestRetryAt = Date.now() + Math.min(30000, 1000 * 2 ** Math.min(manifestFailures++, 5))
      throw error
    })
}
const tileBuffers = new Map<string, Promise<{ record: TileRecord; buffer?: ArrayBuffer }>>()
let externalServices = true
export function setExternalServices(enabled: boolean) { externalServices = enabled }
export const externalServicesEnabled = () => externalServices

export function waitFor<T>(request: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason)
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    request.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

function tileUrl(layer: TileLayer, z: number, x: number, y: number) {
  const config = TILE_LAYERS[layer]
  return `${config.base}/${config.id}/${z}/${x}/${y}.${config.extension}`
}

export async function fetchTile(layer: TileLayer, z: number, x: number, y: number, signal?: AbortSignal, displayOnly = false) {
  const key = `${layer}/${z}/${x}/${y}`
  const url = tileUrl(layer, z, x, y)
  const basemap = Object.hasOwn(BASEMAP_MAX_ZOOM, layer)
  const live = basemap && externalServices
  if (basemap && !live && (layer !== 'pale' || z > tileLayers.offlinePaleMaxZoom)) {
    return { record: { url, status: -2, retrievedAt: '', error: 'External services disabled; no bundled tile.' } }
  }
  if (displayOnly && HAZARD_KEYS.includes(layer as HazardKey)) {
    try {
      const manifest = await tileManifest()
      // Only verified display tiles are requested. Unindexed areas are not evidence of safety.
      if (!manifest.tiles[key]) return { record: { url, status: -3, retrievedAt: '', error: 'Outside verified overlay coverage; evaluate the parcel to query evidence.' } }
    } catch (error) {
      return { record: { url, status: 0, retrievedAt: '', error: String(error) } }
    }
  }
  const cacheKey = live ? url : key
  let request = tileBuffers.get(cacheKey)
  if (!request) {
    const transportSignal = AbortSignal.timeout(6000)
    request = (async () => {
    try {
      const bundled = live ? undefined : (await waitFor(tileManifest(), transportSignal)).tiles[key]
      if (bundled?.status === 404) return { record: bundled }
      if (!bundled?.path && !externalServices) return { record: { url, status: -2, retrievedAt: '', error: 'External services disabled; no bundled tile.' } }
      const response = await fetch(bundled?.path ? dataUrl(bundled.path) : url, { signal: transportSignal })
      const record = bundled ?? { url, status: response.status, retrievedAt: new Date().toISOString() }
      if (response.status === 404 && !bundled?.path) return { record: { ...record, status: 404 } }
      if (!response.ok) throw new Error(`HTTP ${response.status}: ${url}`)
      return { record: { ...record, status: 200 }, buffer: await response.arrayBuffer() }
    } catch (error) {
      return { record: { url, status: 0, retrievedAt: '', error: error instanceof Error ? error.message : String(error) } }
    }
    })()
    tileBuffers.set(cacheKey, request)
    request.then(value => { if (!value.buffer && value.record.status !== 404) tileBuffers.delete(cacheKey) })
  }
  try { return await (signal ? waitFor(request, signal) : request) }
  catch (error) { return { record: { url, status: -1, retrievedAt: '', error: error instanceof Error ? error.message : String(error) } } }
}

type DecodedTile = { record: TileRecord; pixels?: Uint8ClampedArray }
export const unavailableHazardTiles = new Set<string>()
export const aerialFallbackTiles = new Set<string>()
export async function fetchDisplayTile(layer: TileLayer, z: number, x: number, y: number, signal: AbortSignal) {
  const primary = await fetchTile(layer, z, x, y, signal, true)
  if (!signal.aborted && HAZARD_KEYS.includes(layer as HazardKey)) {
    const key = `${layer}/${z}/${x}/${y}`
    if (primary.buffer || primary.record.status === 404) unavailableHazardTiles.delete(key)
    else unavailableHazardTiles.add(key)
  }
  if (layer !== 'seamlessphoto' || signal.aborted) return primary
  const key = `${z}/${x}/${y}`
  if (primary.buffer) { aerialFallbackTiles.delete(key); return primary }
  const fallback = await fetchTile('pale', z, x, y, signal, true)
  if (!signal.aborted) {
    if (fallback.buffer) aerialFallbackTiles.add(key)
    else aerialFallbackTiles.delete(key)
  }
  return fallback
}
const decoded = new Map<string, Promise<DecodedTile>>()
export async function pixelTile(layer: TileLayer, z: number, x: number, y: number, signal: AbortSignal): Promise<DecodedTile> {
  const key = `${layer}/${z}/${x}/${y}`
  let request = decoded.get(key)
  if (!request) {
    request = (async () => {
      const { record, buffer } = await fetchTile(layer, z, x, y)
      if (!buffer) return { record }
      try {
        const bitmap = await createImageBitmap(new Blob([buffer]), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
        const canvas = new OffscreenCanvas(256, 256)
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) throw new Error('Canvas 2D context unavailable')
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        return { record, pixels: context.getImageData(0, 0, 256, 256).data }
      } catch (error) {
        decoded.delete(key)
        tileBuffers.delete(key)
        return { record: { ...record, status: 0, retrievedAt: '', error: error instanceof Error ? error.message : String(error) } }
      }
    })()
    decoded.set(key, request)
    request.then(value => { if (!value.pixels && value.record.status !== 404) decoded.delete(key) })
  }
  try { return await waitFor(request, signal) }
  catch { return { record: { url: tileUrl(layer, z, x, y), status: -1, retrievedAt: '', error: 'Consumer deadline or cancellation' } } }
}

export function worldPixel(position: Position, z: number): [number, number] {
  const [lon, lat] = position
  const size = 256 * 2 ** z
  return [(lon + 180) / 360 * size, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * size]
}
export function pixelLocation(x: number, y: number, z: number): Position {
  const size = 256 * 2 ** z
  return [x / size * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * y / size))) * 180 / Math.PI]
}

function rasterCells(site: Feature<Polygon>, z: number) {
  const [w, s, e, n] = bbox(site)
  const [minX, minY] = worldPixel([w, n], z).map(Math.floor)
  const [maxX, maxY] = worldPixel([e, s], z).map(Math.floor)
  const tileCount = (Math.floor(maxX / 256) - Math.floor(minX / 256) + 1) * (Math.floor(maxY / 256) - Math.floor(minY / 256) + 1)
  if (tileCount > 24) return []
  const step = Math.max(1, Math.ceil(Math.sqrt((maxX - minX + 1) * (maxY - minY + 1) / 60000)))
  const cells: { x: number; y: number; key: string; offset: number }[] = []
  for (let y = minY; y <= maxY; y += step) for (let x = minX; x <= maxX; x += step) {
    if (booleanPointInPolygon(pixelLocation(x + .5, y + .5, z), site)) {
      cells.push({ x: Math.floor(x / 256), y: Math.floor(y / 256), key: `${Math.floor(x / 256)}/${Math.floor(y / 256)}`, offset: ((y % 256) * 256 + x % 256) * 4 })
    }
  }
  return cells
}

async function sampleHazard(layer: HazardKey, cells: ReturnType<typeof rasterCells>, signal: AbortSignal): Promise<RasterStats> {
  const tiles = new Map<string, DecodedTile>()
  const unique = [...new Map(cells.map(cell => [cell.key, cell])).values()]
  await Promise.all(unique.map(async cell => { tiles.set(cell.key, await pixelTile(layer, tileLayers.hazards[layer].z, cell.x, cell.y, signal)) }))
  const pixels: PixelSample[] = cells.map(cell => {
    const tile = tiles.get(cell.key)
    return tile?.pixels ? { status: 'ok', rgba: tile.pixels.subarray(cell.offset, cell.offset + 4) } : { status: tile?.record.status === 404 ? 'outside' : 'error' }
  })
  const stats = summarizeRaster(pixels, ['flood', 'surge', 'tsunami'].includes(layer))
  return {
    ...stats, urls: [...tiles.values()].map(tile => tile.record.url),
    retrievedAt: [...tiles.values()].filter(tile => tile.pixels || tile.record.status === 404).map(tile => tile.record.retrievedAt).sort()[0] ?? '',
    reason: cells.length === 0 ? text('敷地が広すぎるか画素より小さいため未評価（上限24タイル）。', 'Site exceeds the 24-tile sampling limit or is smaller than a pixel.') : undefined,
  }
}

async function sampleTerrain(site: Feature<Polygon>, signal: AbortSignal) {
  const origin = centroid(site).geometry.coordinates
  const projection = localProjection(origin)
  const [w, s, e, n] = bbox(site)
  const [xmin, ymin] = projection.toXY([w, s])
  const [xmax, ymax] = projection.toXY([e, n])
  const spacing = Math.max((xmax - xmin) / 10, (ymax - ymin) / 10, 5)
  const points: (TerrainPoint & { location: Position })[] = []
  for (let y = 0; y <= 10; y++) for (let x = 0; x <= 10; x++) {
    const location = projection.toLonLat([xmin + x * spacing, ymin + y * spacing])
    if (booleanPointInPolygon(location, site)) points.push({ x, y, elevation: null, location })
  }
  const records = new Map<string, TileRecord>()
  let noData = 0
  await Promise.all(points.map(async p => {
    const [wx, wy] = worldPixel(p.location, tileLayers.terrain.dem.z)
    const tile = await pixelTile('dem', tileLayers.terrain.dem.z, Math.floor(wx / 256), Math.floor(wy / 256), signal)
    if (tile.pixels) records.set(tile.record.url, tile.record)
    const offset = (Math.floor(wy % 256) * 256 + Math.floor(wx % 256)) * 4
    p.elevation = tile.pixels ? decodeDem(tile.pixels.subarray(offset, offset + 4)) : null
    if (tile.pixels && p.elevation === null) noData++
  }))
  return { ...summarizeTerrain(points, spacing), points, noData, urls: [...records.keys()], retrievedAt: [...records.values()].map(r => r.retrievedAt).sort()[0] ?? '' }
}

export function mergeAssets(collections: Assets[]): Assets {
  const byId = new Map(collections.flatMap(collection => collection.features)
    .map(feature => [feature.id ?? feature.properties.id ?? feature, feature]))
  return { type: 'FeatureCollection', features: [...byId.values()] }
}

const powerCache = new Map<string, Promise<Assets>>()
let regionsPromise: Promise<{ regions: Region[] }> | undefined
export function bundledPowerRegions() {
  return regionsPromise ??= json<{ regions: Region[] }>(dataUrl('power-manifest.json')).catch(error => { regionsPromise = undefined; throw error })
}
export function bundledPowerAssets(file: string) {
  let request = powerCache.get(file)
  if (!request) {
    request = json<unknown>(dataUrl(file)).then(value => validateGeoJSON(value, 'power')).catch(error => { powerCache.delete(file); throw error })
    powerCache.set(file, request)
  }
  return request
}
export async function bundledSubstations(id: string) {
  const region = (await bundledPowerRegions()).regions.find(region => region.id === id)
  if (!region) throw new Error(`Missing bundled power region: ${id}`)
  const { features } = await bundledPowerAssets(region.file)
  return { region, substations: features.filter(asset => asset.properties.power === 'substation') }
}
export async function loadPower(site: Feature<Polygon>, signal?: AbortSignal, allowLive = externalServices, onPrimary?: (value: PowerData) => void, runtimeOnly = false, surroundingsOnly = false): Promise<PowerData> {
  const [lon, lat] = centroid(site).geometry.coordinates
  let bundledRegion: Region | undefined
  try {
    const request = bundledPowerRegions()
    const manifest = await (signal ? waitFor(request, signal) : request)
    const region = runtimeOnly ? undefined : manifest.regions.find(r => lon >= r.bbox[0] && lat >= r.bbox[1] && lon <= r.bbox[2] && lat <= r.bbox[3])
    bundledRegion = region
    if (region) {
      const request = bundledPowerAssets(region.file)
      const roadFiles = region.roadFiles?.filter(({ bbox: [w, s, e, n] }) =>
        lon + .05 / Math.cos(lat * Math.PI / 180) >= w && lon - .05 / Math.cos(lat * Math.PI / 180) <= e && lat + .05 >= s && lat - .05 <= n) ?? []
      const roads = roadFiles.map(({ file }) => bundledPowerAssets(file))
      const settledRoads = Promise.allSettled(roads)
      const siteBounds = bbox(site)
      const featureFiles = region.featureFiles?.filter(({ bbox: [w, s, e, n] }) => siteBounds[0] >= w && siteBounds[1] >= s && siteBounds[2] <= e && siteBounds[3] <= n) ?? []
      const localFeatures = Promise.allSettled(featureFiles.map(({ file }) => bundledPowerAssets(file)))
      const primary = await (signal ? waitFor(request, signal) : request)
      if (roads.length || featureFiles.length) onPrimary?.({ assets: primary, region, state: 'bundled', retrievedAt: region.retrievedAt, roadsUnknown: true, roadsPending: true, featuresUnknown: true, roadReason: text('道路・現況データ取得待ち（電力・既存DCデータは保持）。到着後に自動更新します。', 'Road / existing feature data pending (power / existing DC retained). Updates automatically on arrival.') })
      const roadResults = await (signal ? waitFor(settledRoads, signal) : settledRoads)
      const featureResults = await (signal ? waitFor(localFeatures, signal) : localFeatures)
      const collections = [primary, ...[...roadResults, ...featureResults].flatMap(result => result.status === 'fulfilled' ? [result.value] : [])]
      const failures = roadResults.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : [])
      const featureFailures = featureResults.flatMap(result => result.status === 'rejected' ? [String(result.reason)] : [])
      const assets = mergeAssets(collections)
      const bundled: PowerData = { assets, region, state: 'bundled', retrievedAt: region.retrievedAt,
        roadsUnknown: failures.length > 0,
        featuresUnknown: featureFiles.length === 0 || featureFailures.length > 0,
        featureReason: featureFiles.length === 0
          ? text('現況の詳細OSMは同梱範囲外。航空写真・現地で確認。', 'Detailed existing-feature OSM outside bundled surroundings; check aerial imagery / on site.')
          : featureFailures.length ? text(`現況データを取得できません。再評価で再試行：${featureFailures.join('; ')}`, `Existing-feature data unavailable. Evaluate again to retry: ${featureFailures.join('; ')}`) : undefined,
        ...(failures.length ? { roadReason: text(`道路データの一部を取得できません（電力データは保持）。道路距離は不明。再評価して再試行：${failures.join('; ')}`, `Some road shards failed (power data retained). Road distance unknown; evaluate again to retry: ${failures.join('; ')}`) } : {}),
      }
      if ((!featureFiles.length || !assets.features.some(f => f.properties.highway) || failures.length) && allowLive && externalServices) {
        onPrimary?.({ ...bundled, roadsPending: true, featuresUnknown: true })
        const live = await loadPower(site, signal, true, undefined, true, true)
        if (live.state !== 'live') return { ...bundled, featureReason: live.reason }
        // Keep the wider bundled road network when the local query supplies extra roads.
        return { ...live, region, assets: mergeAssets([bundled.assets, live.assets]) }
      }
      return bundled
    }
    if (!allowLive || !externalServices) return {
      assets: { type: 'FeatureCollection', features: [] }, state: 'unavailable', retrievedAt: '',
      featuresUnknown: true, roadsUnknown: true,
      reason: text('この地域の電力・道路・建物データは未収録です。配置は仮の試算です。', 'Power, roads and buildings are not bundled here. Layout capacity is provisional.'),
    }
    const response = await fetchOverpass((surroundingsOnly ? surroundingsQuery : powerQuery)(lon, lat), overpassKey(lon, lat), { signal, siteCache: dataUrl('overpass/') })
    const features: Assets['features'] = response.elements.flatMap((element: OverpassElement) => {
      const properties = { ...element.tags, id: `${element.type}/${element.id}` }
      if (element.type === 'node' && element.lon !== undefined && element.lat !== undefined) return [{ type: 'Feature', properties, geometry: { type: 'Point', coordinates: [element.lon, element.lat] } }] as Assets['features']
      if (element.geometry && element.geometry.length >= 2) {
        const coordinates = element.geometry.map(p => [p.lon, p.lat])
        const closed = coordinates.length >= 4 && coordinates[0][0] === coordinates.at(-1)![0] && coordinates[0][1] === coordinates.at(-1)![1]
        return [{ type: 'Feature', properties, geometry: closed && (element.tags?.power === 'substation' || element.tags?.building || ['farmland', 'farm', 'orchard'].includes(element.tags?.landuse ?? '')) ? { type: 'Polygon', coordinates: [coordinates] } : { type: 'LineString', coordinates } }] as Assets['features']
      }
      return []
    })
    const copy = response.from === 'network' ? text('', '') : text(`（${response.from === 'stale-cache' ? '公開サーバーに接続できないため、以前に取得した' : ''}${jstDate(response.retrievedAt, 'ja')}取得の保存データ）`, ` (${response.from === 'stale-cache' ? 'public servers unreachable; earlier ' : ''}copy retrieved ${jstDate(response.retrievedAt)})`)
    return { assets: validateGeoJSON({ type: 'FeatureCollection', features }, 'power'), state: 'live', retrievedAt: response.retrievedAt, reason: surroundingsOnly ? text('電力は収録済みOSM、現況（約1.5km）は実行時OSM。ノード・ウェイのみ、網羅性未保証。' + copy.ja, 'Power from bundled OSM; existing features (~1.5km) from live OSM. Nodes/ways only; completeness not guaranteed.' + copy.en) : text('実行時OSM（電力は約15km、現況は約1.5km）。ノード・ウェイのみ、網羅性未保証。' + copy.ja, 'Live OSM (~15km power / ~1.5km existing features). Nodes/ways only; completeness not guaranteed.' + copy.en) }
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error)
    return {
      assets: { type: 'FeatureCollection', features: [] }, state: 'unavailable', retrievedAt: '', featuresUnknown: true, roadsUnknown: true,
      failure,
      reason: bundledRegion ? text('収録した電力データを読み込めませんでした。', 'Could not load bundled power data.')
        : text('電力設備のデータを取得できませんでした。再試行してください。', 'Could not retrieve power data. Please retry.'),
    }
  }
}

let zoningPromise: Promise<ZoningData> | undefined
export async function loadZoning(): Promise<ZoningData> {
  return zoningPromise ??= Promise.all([
    json<unknown>(dataUrl('zoning.geojson')).then(value => validateGeoJSON(value, 'zoning')),
    json<{ retrievedAt: string; vintage: string; source: string }>(dataUrl('zoning-manifest.json')),
  ]).then(([features, metadata]) => ({ features, ...metadata })).catch(error => {
    zoningPromise = undefined
    return { features: { type: 'FeatureCollection', features: [] }, retrievedAt: '', vintage: 'unknown', source: 'MLIT A29', reason: text(`用途地域データ取得失敗：${error.message}`, `Zoning data request failed: ${error.message}`) }
  })
}

async function evaluatedPower(site: Feature<Polygon>, signal: AbortSignal, allowLive: boolean, onPrimary: (power: PowerData) => void) {
  const power = await loadPower(site, signal, allowLive, onPrimary)
  const hasLineOrTower = power.assets.features.some(f => ['tower', 'line', 'minor_line'].includes(String(f.properties.power)))
  if (!allowLive || !externalServices || signal.aborted || hasLineOrTower) return power
  const controller = new AbortController()
  try {
    const { nearestGsiLine } = await import('./engine/gsiTransmission')
    const tileSignal = AbortSignal.any([signal, controller.signal, AbortSignal.timeout(8000)])
    const gsiLineKm = await nearestGsiLine(site, GSI_POWER_SOURCE.tiles[0], tileSignal)
    return { ...power, gsiLineKm, gsiRetrievedAt:new Date().toISOString() }
  } catch {
    return { ...power, gsiFailed: true }
  } finally {
    controller.abort()
  }
}

export async function collectEvidence(site: Feature<Polygon>, onProgress: (stage: string) => void, signal: AbortSignal, allowLive = externalServices, onLate?: (evidence: Evidence) => void, waitForAll = false): Promise<Evidence> {
  const grids = new Map([...new Set(HAZARD_KEYS.map(key => tileLayers.hazards[key].z))].map(z => [z, rasterCells(site, z)]))
  const cells = Object.fromEntries(HAZARD_KEYS.map(key => [key, grids.get(tileLayers.hazards[key].z)!])) as Record<HazardKey, ReturnType<typeof rasterCells>>
  const rasterSignal = AbortSignal.any([signal, AbortSignal.timeout(6500)])
  const now = new Date().toISOString()
  let current: Evidence = {
    power: { assets: { type: 'FeatureCollection', features: [] }, state: 'unavailable', retrievedAt: '', reason: text('電力データ取得待ち。未取得は不明です。', 'Power data pending; missing evidence is unknown.') },
    hazards: Object.fromEntries(HAZARD_KEYS.map(key => [key, summarizeRaster([])])) as Evidence['hazards'],
    terrain: summarizeTerrain([], 10),
    zoning: { features: { type: 'FeatureCollection', features: [] }, retrievedAt: '', vintage: 'unknown', source: 'MLIT A29', reason: text('用途地域取得待ち。', 'Zoning data pending.') },
    sampledAt: now, pending: ['power', 'hazards', 'site', 'regulation'],
  }
  let published = false
  const merge = (stage: string, patch: Partial<Evidence>) => {
    if (signal.aborted) return
    const pending = current.pending?.filter(key => key !== stage && !(stage === 'power' && key === 'roads')) ?? []
    if (patch.power?.roadsPending) pending.push('roads')
    current = { ...current, ...patch, sampledAt: new Date().toISOString(), pending }
    onProgress(stage)
    if (published) onLate?.(current)
  }
  const done = Promise.all([
    evaluatedPower(site, signal, allowLive, power => merge('power', { power })).then(power => merge('power', { power })),
    Promise.all(HAZARD_KEYS.map(async key => [key, await sampleHazard(key, cells[key], rasterSignal)] as const)).then(entries => merge('hazards', { hazards: Object.fromEntries(entries) as Evidence['hazards'] })),
    sampleTerrain(site, rasterSignal).then(terrain => merge('site', { terrain })),
    waitFor(loadZoning(), signal).then(zoning => merge('regulation', { zoning })),
  ])
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await waitFor(waitForAll ? done : Promise.race([done, new Promise<void>(resolve => { timer = setTimeout(resolve, SCREENING.evaluationBudgetMs) })]), signal)
    published = true
    return current
  } finally { clearTimeout(timer) }
}

export async function searchAddress(query: string, signal: AbortSignal) {
  return validateAddresses(await json<unknown>(`https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(query)}`, signal))
}

// Read GSI's published code table as text. Never execute its JavaScript.
const municipalityTableUrl = 'https://raw.githubusercontent.com/gsi-cyberjapan/gsimaps/gh-pages/js/muni.js'
let municipalityTable: Promise<Map<string,string>> | undefined
async function municipalityPrefix(code: string, signal: AbortSignal) {
  municipalityTable ??= fetch(municipalityTableUrl, {signal:AbortSignal.timeout(5000),credentials:'omit'})
    .then(async response => {
      if (!response.ok) throw Error('Municipality table unavailable')
      const entries = new Map<string,string>()
      for (const match of (await response.text()).matchAll(/GSI\.MUNI_ARRAY\["(\d+)"\]\s*=\s*'\d+,([^,]+),(\d+),([^']+)'/g)) {
        if (match[1] === match[3]) entries.set(match[1].padStart(5,'0'), match[2]+match[4].replace(/\s/g,''))
      }
      if (!entries.size) throw Error('Empty municipality table')
      return entries
    }).catch(error => { municipalityTable = undefined; throw error })
  return (await waitFor(municipalityTable, signal)).get(code)
}

export async function reverseAddress(position: Position, signal: AbortSignal, onLocality?: (value: ReturnType<typeof validateReverseAddress>) => void) {
  const result = validateReverseAddress(await json<unknown>(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${position[1]}&lon=${position[0]}`, signal))
  if (result.municipality) return result
  onLocality?.(result)
  // The reverse service gives a locality and code. Only accept a matching address-search record.
  try {
    const matches = await searchAddress(result.address, signal)
    const title = matches.find(({properties}) => properties.addressCode === result.code && properties.title.endsWith(result.address))?.properties.title
    const prefix = title?.slice(0, -result.address.length)
    if (title && prefix && /[都道府県].+[市区町村]$/.test(prefix)) {
      return { ...result, address: title, municipality: text(prefix, prefix) }
    }
  } catch { /* The original reverse locality is still valid. */ }
  if (!signal.aborted) {
    try {
      const prefix = await municipalityPrefix(result.code,signal)
      if (prefix) return {...result, address:withRegion(result.address,addressRegion(prefix)), municipality:text(prefix,prefix)}
    } catch { /* Keep the reported code for a later lookup. */ }
  }
  return result
}

export const bundledDataUrl = dataUrl

/** Registry parcels bundled for lot-number search (scripts/moj/registry.py), in the shape of the registry tiles. */
export const REGISTRY_SOURCE_PROPERTY = '出典'
type RegistryManifest = { cells: { file: string; code: string; bbox: number[] }[]; municipalities: Record<string, { name: string; year: string; url: string; source: string; retrievedAt?: string; centers?:Record<string,Position> }> }
type RegistryCell = { code: string; city: string; lots: [string, string, string, string, string, string, string, string, Position[][], string?][] }
type BundledLot = Feature<Polygon, Record<string, string>>
let registryManifest: Promise<RegistryManifest> | undefined
const registryCells = new Map<string, Promise<BundledLot[]>>()
function registryIndex() {
  return registryManifest ??= json<RegistryManifest>(dataUrl('registry/manifest.json')).catch(error => { registryManifest = undefined; throw error })
}
// These coordinates seed a registry search only. Never use them as a parcel boundary.
export async function registryCenter(address:string,signal:AbortSignal) {
  const input=address.normalize('NFKC').replace(/\s/g,'')
  const region=addressRegion(input)
  if (!region) return
  const {municipalities}=await waitFor(registryIndex(),signal)
  // Registry centers spell 丁目 with digits (彩都あさぎ7丁目); people also type 七丁目.
  const digits:Record<string,number>={〇:0,一:1,二:2,三:3,四:4,五:5,六:6,七:7,八:8,九:9}
  const locality=input.slice(region.prefix.length).replace(/^大字/,'')
    .replace(/([〇一二三四五六七八九十]+)(?=丁目)/g,(_,k:string)=>{const [tens,ones]=k.split('十');return String(k.includes('十')?(tens?digits[tens]:1)*10+(ones?digits[ones]:0):Number([...k].map(c=>digits[c]).join('')))})
  for (const [municipalityCode,city] of Object.entries(municipalities)) {
    if (prefectureNames[Number(municipalityCode.slice(0,2))-1]!==region.prefecture) continue
    if (region.prefix!==region.prefecture+city.name) continue
    const center=city.centers?.[locality]
    if (Array.isArray(center) && center.length===2 && center.every(Number.isFinite)) return {municipalityCode,center}
  }
}
export async function loadRegistryLots(bounds: number[], signal?: AbortSignal): Promise<BundledLot[] | null> {
  const { cells, municipalities } = await (signal ? waitFor(registryIndex(), signal) : registryIndex())
  const selected = cells.filter(cell => boundsOverlap(bounds, cell.bbox))
  if (!selected.length) return null
  const parts = await Promise.all(selected.map(({ file, code }) => {
    let request = registryCells.get(file)
    if (!request) {
      const source = municipalities[code]
      request = json<RegistryCell>(dataUrl(file)).then(cell => cell.lots.map(([oazaCode, oaza, chomeCode, azaCode, aza, spare, lot, accuracy, rings, chome = '']) => ({
        type: 'Feature' as const, geometry: { type: 'Polygon' as const, coordinates: rings },
        properties: {
          市区町村コード: cell.code, 市区町村名: cell.city, 大字コード: oazaCode, 大字名: oaza, 丁目コード: chomeCode, 丁目名: chome,
          小字コード: azaCode, 小字名: aza, 予備コード: spare, 地番: lot, 精度区分: accuracy,
          [REGISTRY_SOURCE_PROPERTY]: source ? `${source.source}|${source.url}` : '',
          取得日時: source?.retrievedAt ?? '',
        },
      }))).catch(error => { registryCells.delete(file); throw error })
      registryCells.set(file, request)
    }
    return signal ? waitFor(request, signal) : request
  }))
  return parts.flat()
}

type LotManifest = { cells: { file: string; bbox: number[] }[] }
let lotManifest: Promise<LotManifest> | undefined
const lotCells = new Map<string, Promise<Lot[]>>()

export async function loadLotCells(bounds: number[], knownInzai = false): Promise<Lot[] | null> {
  // Only known Inzai sites need the manifest outside the public sheets' extent.
  if (!knownInzai && !boundsOverlap(bounds, publicLotBounds)) return null
  lotManifest ??= json<LotManifest>(dataUrl('lots/manifest.json')).catch(error => { lotManifest = undefined; throw error })
  const { cells } = await lotManifest
  const selected = cells.filter(cell => boundsOverlap(bounds, cell.bbox))
  const parts = await Promise.all(selected.map(({ file }) => {
    let request = lotCells.get(file)
    if (!request) {
      request = json<FeatureCollection<Polygon, Lot['properties']>>(dataUrl(file)).then(data =>
        data.features.map(lot => ({ ...lot, bbox: bbox(lot) }))
      ).catch(error => { lotCells.delete(file); throw error })
      lotCells.set(file, request)
    }
    return request
  }))
  return parts.flat()
}

export const prefectureNames = '北海道 青森県 岩手県 宮城県 秋田県 山形県 福島県 茨城県 栃木県 群馬県 埼玉県 千葉県 東京都 神奈川県 新潟県 富山県 石川県 福井県 山梨県 長野県 岐阜県 静岡県 愛知県 三重県 滋賀県 京都府 大阪府 兵庫県 奈良県 和歌山県 鳥取県 島根県 岡山県 広島県 山口県 徳島県 香川県 愛媛県 高知県 福岡県 佐賀県 長崎県 熊本県 大分県 宮崎県 鹿児島県 沖縄県'.split(' ')
export function fillPrefecture(code:string|undefined,address:string) {
  if (code && /^(0[1-9]|[1-3]\d|4[0-7])\d{3}$/.test(code)) return code.slice(0,2)
  const index = prefectureNames.findIndex(name=>address.trim().startsWith(name))
  return index<0 ? undefined : String(index+1).padStart(2,'0')
}
type FillData = import('./engine/fillRegulation').FillData
type FillIndex = {prefectures:Record<string,{municipalities:string[]}>}
let fillIndex:Promise<FillIndex>|undefined
const fillFiles = new Map<string,Promise<FillData & {retrievedAt:string}>>()
export async function loadFill(pp:string,code?:string) {
  fillIndex ??= json<FillIndex>(dataUrl('fill/index.json')).catch(error=>{fillIndex=undefined;throw error})
  const entry = (await fillIndex).prefectures[pp]
  if (!entry || code && !entry.municipalities.includes(code)) return null
  let file = fillFiles.get(pp)
  if (!file) {
    file = json<FillData>(dataUrl('fill/'+pp+'.json')).then(data=>{
      if (data.type !== 'FeatureCollection' || !data.features.length) throw Error('Invalid fill data')
      for (const feature of data.features) {
        if (!['Polygon','MultiPolygon'].includes(feature.geometry.type) || !['1','2','9'].includes(feature.properties.k)) throw Error('Invalid fill zone')
        feature.bbox = bbox(feature)
      }
      return {...data,retrievedAt:new Date().toISOString()}
    }).catch(error=>{fillFiles.delete(pp);throw error})
    fillFiles.set(pp,file)
  }
  return file
}

type PlanningFile=import('./engine/planningData').PlanningFile
type PlanningIndex={municipalities:Record<string,PlanningFile['features'][number]['properties']['t'][]>}
let planningIndex:Promise<PlanningIndex>|undefined
const planningFiles=new Map<string,Promise<{file:PlanningFile;retrievedAt:string}>>()
/**
 * The planning file a municipality code reads. A55 is published per designated city (浜松市 22130), while the GSI
 * reverse geocoder gives the ward (浜松市中央区 22138), so every ward of 名古屋・静岡・浜松・大阪… read as "unknown".
 * Ward codes end in 101–199 and sit just after their city's code in the same prefecture.
 */
export function planningCode(code:string,known:string[]) {
  if (known.includes(code)) return code
  const n=Number(code), ward=n%1000
  if (!/^\d{5}$/.test(code) || ward<101 || ward>199) return code
  const city=known.map(Number).filter(k=>Math.floor(k/1000)===Math.floor(n/1000) && k%10===0 && k<=n && n-k<30).sort((a,b)=>b-a)[0]
  return city===undefined ? code : String(city).padStart(5,'0')
}
export async function loadPlanning(code:string) {
  planningIndex ??= json<PlanningIndex>(dataUrl('planning/index.json')).then(index=>{
    if (!index.municipalities || !Object.keys(index.municipalities).length) throw Error('Invalid planning index')
    return index
  }).catch(error=>{planningIndex=undefined;throw error})
  const index=await planningIndex
  code=planningCode(code,Object.keys(index.municipalities))
  const available=index.municipalities[code]
  if (!available) return null
  let file=planningFiles.get(code)
  if (!file) {
    file=json<PlanningFile>(dataUrl(`planning/${code}.json${import.meta.env.PROD ? '.gz' : ''}`)).then(data=>{
      if (data.type!=='FeatureCollection' || !data.features.length) throw Error('Invalid planning data')
      const observed=new Set<string>()
      for (const f of data.features) {
        if (!available.includes(f.properties.t) || !['Polygon','MultiPolygon'].includes(f.geometry.type)) throw Error('Invalid planning layer')
        observed.add(f.properties.t)
        f.bbox=bbox(f)
      }
      if (!available.every(layer=>observed.has(layer))) throw Error('Incomplete planning file')
      return {file:data,retrievedAt:new Date().toISOString()}
    }).catch(error=>{planningFiles.delete(code);throw error})
    planningFiles.set(code,file)
  }
  return {...await file,available}
}

type LandFile=import('./engine/landUseData').LandFile
type LandIndex={prefectures:Record<string,LandFile['features'][number]['properties']['l'][]>}
let landIndex:Promise<LandIndex>|undefined
const landFiles=new Map<string,Promise<LandFile & {retrievedAt:string}>>()
export async function loadLandUse(code:string) {
  landIndex ??= json<LandIndex>(dataUrl('landuse/index.json')).then(index=>{
    if (!index.prefectures || Object.keys(index.prefectures).length !== 46 || '33' in index.prefectures) throw Error('Invalid land use index')
    return index
  }).catch(error=>{landIndex=undefined;throw error})
  const available=(await landIndex).prefectures[code]
  if (code === '33') return null
  if (!available) throw Error('Missing prefecture in land use index')
  let file=landFiles.get(code)
  if (!file) {
    file=json<LandFile>(dataUrl('landuse/'+code+'.json')).then(data=>{
      if (data.type!=='FeatureCollection' || !data.features.length) throw Error('Invalid land use data')
      const observed=new Set<number>()
      for (const f of data.features) {
        if (!available.includes(f.properties.l) || !['Polygon','MultiPolygon'].includes(f.geometry.type)) throw Error('Invalid land use layer')
        observed.add(f.properties.l)
        f.bbox=bbox(f)
      }
      if (!available.every(layer=>observed.has(layer))) throw Error('Incomplete land use file')
      return {...data,retrievedAt:new Date().toISOString()}
    }).catch(error=>{landFiles.delete(code);throw error})
    landFiles.set(code,file)
  }
  return file
}
