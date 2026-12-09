import { area, buffer, featureCollection, polygon, union } from '@turf/turf'
import type { Feature, MultiPolygon, Polygon } from 'geojson'
import { lotKey, type RegistryLot } from './lotSearch'

export type LotGroup = { lots: RegistryLot[]; shape: Feature<Polygon>; areaM2: number }
export type JoinedLots = { shape: Feature<Polygon>; gapMetres: number; lotAreaM2: number; areaM2: number; extraM2: number }
export type LotLayout =
  | { kind: 'single'; shape: Feature<Polygon>; areaM2: number }
  | { kind: 'separate'; groups: LotGroup[]; joined: JoinedLots | null }

// Largest gap (road, ditch, narrow strip) that may be bridged to treat separated lots as one site.
export const MAX_GAP_METRES = 30
const STEPS = [1, 2, 4, 8, 12, 16, 20, 25, MAX_GAP_METRES]

const merge = (features: Feature<Polygon | MultiPolygon>[]) =>
  features.length === 1 ? features[0] : union(featureCollection(features))

// Lots that share an edge become one polygon. Lots that only meet at a corner,
// or sit apart, stay separate groups so the evaluated area never silently grows.
export function layoutLots(lots: RegistryLot[]): LotLayout {
  const merged = merge(lots)
  if (!merged) throw new Error('No lots')
  if (merged.geometry.type === 'Polygon') {
    const shape = polygon(merged.geometry.coordinates)
    return { kind: 'single', shape, areaM2: area(shape) }
  }
  const groups: LotGroup[] = merged.geometry.coordinates.map(rings => {
    const shape = polygon(rings)
    const members = lots.filter(lot => area(shape) > 0 && overlaps(shape, lot))
    return { lots: members, shape, areaM2: area(shape) }
  }).sort((a, b) => b.areaM2 - a.areaM2)
  return { kind: 'separate', groups, joined: joinLots(lots, merged as Feature<MultiPolygon>) }
}

function overlaps(shape: Feature<Polygon>, lot: RegistryLot) {
  const both = union(featureCollection<Polygon | MultiPolygon>([shape, lot]))
  // The lot belongs to this group when adding it does not enlarge the group.
  return !!both && Math.abs(area(both) - area(shape)) < Math.max(1, area(lot) * 0.01)
}

// Morphological closing: grow by g, merge, shrink by g, then add the original lots back
// so their mapped edges are kept. The smallest g that yields one polygon is used.
function joinLots(lots: RegistryLot[], merged: Feature<MultiPolygon>): JoinedLots | null {
  const lotAreaM2 = area(merged)
  for (const g of STEPS) {
    const grown = buffer(merged, g, { units: 'meters', steps: 8 })
    if (!grown) continue
    const shrunk = buffer(grown, -g, { units: 'meters', steps: 8 })
    if (!shrunk) continue
    const closed = union(featureCollection<Polygon | MultiPolygon>([shrunk, ...lots]))
    if (closed?.geometry.type !== 'Polygon') continue
    const shape = polygon(closed.geometry.coordinates)
    const areaM2 = area(shape)
    return { shape, gapMetres: g * 2, lotAreaM2, areaM2, extraM2: Math.max(0, areaM2 - lotAreaM2) }
  }
  return null
}

export const groupKeys = (group: LotGroup) => group.lots.map(lot => lotKey(lot.properties))
