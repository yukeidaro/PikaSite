import { area, booleanIntersects, booleanPointInPolygon, buffer } from '@turf/turf'
import type { BBox, Feature, Polygon, Position } from 'geojson'
import { pixelLocation, worldPixel } from '../data'
import type { Candidate, Shape } from './corridor'
import { boundsOverlap } from './lots'

export const openTypes = ['parking', 'brownfield', 'greenfield', 'construction', 'grass', 'farmland', 'plain'] as const
type OpenType = typeof openTypes[number]
export type PhotoTile = { path: string; url: string; retrievedAt: string }
type Grid = [x: number, y: number, columns: number, classes: string]
export type OpenSource = { type: OpenType; grid: Grid; rail: Candidate['railwayLand'] | null }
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

export function fitsOpenWidth(piece: Feature<Polygon>) {
  const core = buffer(piece, -10, { units: 'meters', steps: 6 })
  return !!core && area(core) > 0
}
