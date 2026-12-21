import { area, bbox, booleanIntersects, buffer, centroid, difference, featureCollection, polygon, union } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon, Position } from 'geojson'
import { pixelLocation, worldPixel } from '../data'
import { activeFaultLayer } from '../officialLayers'
import { faultEvidence, faultTraceDistance } from './faultRaster'
import { localProjection } from './geometry'

const zoom = activeFaultLayer.maxzoom
// At z2 this tile contains Japan. afm_spec is the official sheet index, not fault vectors.
const sheetsUrl = 'https://cyberjapandata.gsi.go.jp/xyz/afm_spec/2/3/1.geojson'
let sheetCache: Feature<Polygon | MultiPolygon>[] | undefined
export type FaultCheck = { state: ReturnType<typeof faultEvidence> | 'failed'; retrievedAt?: string; distanceM?: number }

async function fetchSheets(signal: AbortSignal) {
  if (sheetCache) return sheetCache
  const response = await fetch(sheetsUrl, { signal })
  if (!response.ok) throw new Error(`GSI fault sheet index: HTTP ${response.status}`)
  const data = await response.json()
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features) || !data.features.length) throw new Error('Invalid GSI fault sheet index')
  const sheets: Feature<Polygon | MultiPolygon>[] = data.features
  // Two official sheet rings omit the redundant closing vertex.
  const close = (rings: Position[][]) => rings.map(ring => {
    const [a] = ring, b = ring.at(-1)
    if (!a || !b || ring.length < 3) throw new Error('Invalid GSI fault sheet ring')
    return a[0] === b[0] && a[1] === b[1] ? ring : [...ring, a]
  })
  return sheetCache = sheets.map(({ geometry }) => {
    if (geometry.type === 'Polygon') return polygon(close(geometry.coordinates))
    if (geometry.type === 'MultiPolygon') return {
      type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: geometry.coordinates.map(close) },
    }
    throw new Error('Invalid GSI fault sheet geometry')
  })
}

export async function checkActiveFaults(site: Feature<Polygon>, radiusKm: number, cancel: AbortSignal): Promise<FaultCheck> {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(12000)])
  try {
    const search = radiusKm ? buffer(site, radiusKm, { units: 'kilometers', steps: 24 }) : site
    if (!search) return { state: 'failed' }
    const [west, south, east, north] = bbox(search)
    const sheets = (await fetchSheets(signal)).filter(f => booleanIntersects(search, f))
    if (!sheets.length) return { state: 'uncovered', retrievedAt: new Date().toISOString() }
    const footprint = sheets.length === 1 ? sheets[0] : union(featureCollection(sheets))
    if (!footprint) return { state: 'failed' }
    const missingArea = difference(featureCollection([search, footprint]))
    const fullyCovered = !missingArea || area(missingArea) < .01
    const [x0, y0] = worldPixel([west, north], zoom).map(p => Math.floor(p / 256))
    const [x1, y1] = worldPixel([east, south], zoom).map(p => Math.floor(p / 256))
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 144) return { state: 'failed' }
    const tiles: [number, number][] = []
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) {
      const [w, n] = pixelLocation(x * 256, y * 256, zoom)
      const [e, s] = pixelLocation((x + 1) * 256, (y + 1) * 256, zoom)
      const tile = polygon([[[w, n], [e, n], [e, s], [w, s], [w, n]]])
      if (booleanIntersects(search, tile) && booleanIntersects(footprint, tile)) tiles.push([x, y])
    }
    const { toXY } = localProjection(centroid(site).geometry.coordinates)
    const local: Polygon = { type: 'Polygon', coordinates: site.geometry.coordinates.map(ring => ring.map(toXY)) }
    let best = Infinity, missing = !tiles.length, failed = false
    for (let i = 0; i < tiles.length && !signal.aborted; i += 8) {
      await Promise.all(tiles.slice(i, i + 8).map(async ([x, y]) => {
        try {
          const url = activeFaultLayer.url.replace('{z}', String(zoom)).replace('{x}', String(x)).replace('{y}', String(y))
          const response = await fetch(url, { signal })
          if (response.status === 404) { missing = true; return }
          if (!response.ok) throw new Error(`GSI fault tile: HTTP ${response.status}`)
          const bitmap = await createImageBitmap(await response.blob())
          const canvas = new OffscreenCanvas(256, 256)
          const context = canvas.getContext('2d')
          if (!context || bitmap.width !== 256 || bitmap.height !== 256) { bitmap.close(); throw new Error('Invalid GSI fault tile') }
          context.drawImage(bitmap, 0, 0)
          bitmap.close()
          const distance = faultTraceDistance(context.getImageData(0, 0, 256, 256).data, 256, local,
            (px, py) => toXY(pixelLocation(x * 256 + px, y * 256 + py, zoom)), radiusKm * 1000)
          if (distance !== undefined) best = Math.min(best, distance)
        } catch { failed = true }
      }))
      if (best === 0) break
    }
    const distanceM = Number.isFinite(best) ? best : undefined
    const state = faultEvidence(distanceM, fullyCovered && !missing && !failed && !signal.aborted)
    return { state: state === 'uncovered' && (failed || signal.aborted) ? 'failed' : state, distanceM, retrievedAt: new Date().toISOString() }
  } catch {
    return { state: 'failed' }
  }
}
