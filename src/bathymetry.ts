import type { Feature, Polygon, Position } from 'geojson'
import { bbox, booleanPointInPolygon, point } from '@turf/turf'
import { bundledDataUrl, externalServicesEnabled } from './data'

/** AWS Terrain Tiles (Terrarium). z10 is the finest zoom that still carries bathymetry around Japan. */
export const BATHY_ZOOM = 10
export const BATHY_SOURCE = 'AWS Terrain Tiles (Terrarium) · ETOPO1 / GEBCO-class bathymetry'
export const BATHY_CATALOG = 'https://registry.opendata.aws/terrain-tiles/'
const LIVE = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium'
/** Nominal resolution of the underlying global bathymetry near Japan (about 1 arc-minute). */
export const BATHY_SOURCE_RES_M = 1800

type Manifest = { retrievedAt: string; tiles: Record<string, { status: number; retrievedAt: string; path?: string }> }
let manifest: Promise<Manifest | null> | undefined
const tiles = new Map<string, Promise<Float32Array | null>>()

function loadManifest() {
  return manifest ??= fetch(bundledDataUrl('bathy-manifest.json')).then(r => r.ok ? r.json() as Promise<Manifest> : null).catch(() => null)
}

async function tile(x: number, y: number): Promise<Float32Array | null> {
  const key = `${BATHY_ZOOM}/${x}/${y}`
  let request = tiles.get(key)
  if (!request) {
    request = (async () => {
      const m = await loadManifest()
      const bundled = m?.tiles[key]?.path
      if (!bundled && !externalServicesEnabled()) return null
      try {
        const response = await fetch(bundled ? bundledDataUrl(bundled) : `${LIVE}/${key}.png`, { signal: AbortSignal.timeout(8000) })
        if (!response.ok) return null
        const bitmap = await createImageBitmap(await response.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
        const canvas = new OffscreenCanvas(256, 256)
        const context = canvas.getContext('2d', { willReadFrequently: true })
        if (!context) return null
        context.drawImage(bitmap, 0, 0)
        bitmap.close()
        const data = context.getImageData(0, 0, 256, 256).data
        const out = new Float32Array(256 * 256)
        for (let i = 0; i < out.length; i++) out[i] = data[i * 4] * 256 + data[i * 4 + 1] + data[i * 4 + 2] / 256 - 32768
        return out
      } catch { return null }
    })()
    tiles.set(key, request)
    request.then(value => { if (!value) tiles.delete(key) })
  }
  return request
}

const world = ([lon, lat]: Position) => {
  const size = 256 * 2 ** BATHY_ZOOM
  return [(lon + 180) / 360 * size, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * size]
}

/** Elevation in metres (negative = below sea level), bilinear between z10 pixels; null if unavailable. */
export async function elevationSampler(positions: Position[]) {
  const pixels = positions.map(world)
  const keys = new Set(pixels.flatMap(([px, py]) => [0, 1].flatMap(dx => [0, 1].map(dy => `${Math.floor((px + dx - .5) / 256)}/${Math.floor((py + dy - .5) / 256)}`))))
  const loaded = new Map<string, Float32Array | null>()
  await Promise.all([...keys].map(async key => { const [x, y] = key.split('/').map(Number); loaded.set(key, await tile(x, y)) }))
  const at = (gx: number, gy: number) => {
    const data = loaded.get(`${Math.floor(gx / 256)}/${Math.floor(gy / 256)}`)
    return data ? data[(gy % 256) * 256 + (gx % 256)] : null
  }
  return pixels.map(([px, py]) => {
    const x = px - .5, y = py - .5, x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0
    const v = [at(x0, y0), at(x0 + 1, y0), at(x0, y0 + 1), at(x0 + 1, y0 + 1)]
    if (v.some(value => value === null)) return null
    const [a, b, c, d] = v as number[]
    return a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy
  })
}

export type BathyGrid = { n: number; west: number; south: number; east: number; north: number; cellM: number; elevation: (number | null)[]; retrievedAt: string }

/** Square grid of `n`×`n` samples, `sizeKm` wide, centred on `center` (row 0 = north). */
export async function bathyGrid(center: Position, sizeKm: number, n: number): Promise<BathyGrid> {
  const dLat = sizeKm / 2 / 110.574, dLon = sizeKm / 2 / (111.32 * Math.cos(center[1] * Math.PI / 180))
  const [west, east, south, north] = [center[0] - dLon, center[0] + dLon, center[1] - dLat, center[1] + dLat]
  const positions: Position[] = []
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) positions.push([west + (east - west) * c / (n - 1), north - (north - south) * r / (n - 1)])
  const m = await loadManifest()
  const elevation = await elevationSampler(positions)
  return { n, west, south, east, north, cellM: sizeKm * 1000 / (n - 1), elevation,
    retrievedAt: elevation.some(value => value !== null) ? m?.retrievedAt ?? new Date().toISOString() : '' }
}

export type BathyStats = {
  state: 'ok' | 'partial' | 'unknown'
  samples: number; sea: number; meanDepth: number | null; minDepth: number | null; maxDepth: number | null
  meanSlope: number | null; maxSlope: number | null; retrievedAt: string
}

/** Depth and slope inside a polygon, from a ~150 m sample spacing over the z10 bathymetry. */
export async function bathyStats(site: Feature<Polygon>): Promise<BathyStats> {
  const [w, s, e, n] = bbox(site)
  const lat = (s + n) / 2
  const step = 150, kx = 111320 * Math.cos(lat * Math.PI / 180), ky = 110574
  const cols = Math.max(3, Math.ceil((e - w) * kx / step) + 1), rows = Math.max(3, Math.ceil((n - s) * ky / step) + 1)
  // Pad by one sample on each side so the slope at the edge uses real neighbours.
  const positions: Position[] = []
  for (let r = -1; r <= rows; r++) for (let c = -1; c <= cols; c++) positions.push([w + (e - w) * c / (cols - 1), n - (n - s) * r / (rows - 1)])
  const values = await elevationSampler(positions)
  const m = await loadManifest()
  const width = cols + 2
  const get = (r: number, c: number) => values[(r + 1) * width + (c + 1)]
  const dx = (e - w) * kx / (cols - 1), dy = (n - s) * ky / (rows - 1)
  const depths: number[] = [], slopes: number[] = []
  let samples = 0
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    const p = positions[(r + 1) * width + (c + 1)]
    if (!booleanPointInPolygon(point(p), site)) continue
    samples++
    const v = get(r, c)
    if (v === null || v >= 0) continue
    depths.push(-v)
    const [l, rr, u, d] = [get(r, c - 1), get(r, c + 1), get(r - 1, c), get(r + 1, c)]
    if ([l, rr, u, d].every(value => value !== null)) {
      const gx = ((rr as number) - (l as number)) / (2 * dx), gy = ((d as number) - (u as number)) / (2 * dy)
      slopes.push(Math.atan(Math.hypot(gx, gy)) * 180 / Math.PI)
    }
  }
  const mean = (a: number[]) => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null
  return {
    state: !samples || !depths.length ? 'unknown' : depths.length < samples ? 'partial' : 'ok',
    samples, sea: depths.length, meanDepth: mean(depths), minDepth: depths.length ? Math.min(...depths) : null, maxDepth: depths.length ? Math.max(...depths) : null,
    meanSlope: mean(slopes), maxSlope: slopes.length ? Math.max(...slopes) : null, retrievedAt: depths.length ? m?.retrievedAt ?? new Date().toISOString() : '',
  }
}

/** Gauge pressure of seawater (ρ = 1025 kg/m³, g = 9.80665 m/s²) in MPa, and absolute pressure in atmospheres. */
export const seawaterPressure = (depthM: number) => ({ mpa: 1025 * 9.80665 * depthM / 1e6, atm: 1 + 1025 * 9.80665 * depthM / 101325 })
