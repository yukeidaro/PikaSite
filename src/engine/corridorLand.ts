import { area, bbox, booleanIntersects, difference, featureCollection, intersect, lineString } from '@turf/turf'
import type { Feature, Polygon } from 'geojson'
import { REGISTRY_SOURCE_PROPERTY, loadRegistryLots } from '../data'
import type { Assets } from '../types'
import { minimumPieces, type Shape } from './corridor'
import { PROPOSAL } from './corridorRank'
import { checkExistingFeatures, mergeAreas } from './features'
import { boundaryDistanceKm } from './frontage'
import { boundsOverlap } from './lots'

const intersectArea = (a: Shape, b: Shape) => intersect(featureCollection([a, b]))
const largest = (shape: Shape | null) => minimumPieces(shape, 0).reduce((max, piece) => Math.max(max, piece.areaM2), 0)

export function currentUseDetails(site: Feature<Polygon>, features: Assets['features'] | null) {
  const unknown = { currentUse: 'unknown' as const, buildingShare: null, buildingFreeM2: null, clearM2: null,
    parkingShare: null, roadTrackShare: null, mostlyTraffic: null }
  if (!features) return { land: unknown, existing: undefined }
  const total = area(site)
  const existing = checkExistingFeatures(site, { state: 'bundled', retrievedAt: '', assets: featureCollection(
    features.filter(f => f.properties.building || f.properties.highway || f.properties.railway),
  ) })
  const parking = mergeAreas(features.flatMap(f => {
    if (f.properties.amenity !== 'parking' || (f.geometry.type !== 'Polygon' && f.geometry.type !== 'MultiPolygon')) return []
    return intersectArea(site, { ...f, geometry: f.geometry }) ?? []
  }))
  const buildings = mergeAreas(existing.buildings.features.flatMap(f => f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon'
    ? [{ ...f, geometry: f.geometry }] : []))
  const buildingShare = Math.min(1, existing.buildingAreaM2 / total)
  const parkingShare = parking ? Math.min(1, area(parking) / total) : null
  const roadTrackShare = Math.min(1, existing.corridorAreaM2 / total)
  const mostlyTraffic = roadTrackShare >= .5
  const currentUse = buildingShare > 0 ? 'built' : parkingShare !== null && parkingShare >= PROPOSAL.parkingMajority && !mostlyTraffic ? 'open' : 'unknown'
  const mapped = buildingShare > 0 || parkingShare !== null
  const land = { currentUse, buildingShare: mapped ? buildingShare : null,
    buildingFreeM2: mapped ? largest(buildings ? difference(featureCollection([site, buildings])) : site) : null,
    clearM2: mapped ? largest(existing.available) : null,
    parkingShare, roadTrackShare: mostlyTraffic || existing.crossings.length ? roadTrackShare : null, mostlyTraffic: existing.crossings.length || mapped ? mostlyTraffic : null } as const
  return { land, existing }
}

export const currentUse = (...args: Parameters<typeof currentUseDetails>) => currentUseDetails(...args).land

export function roadAccess(site: Feature<Polygon>, features: Assets['features']) {
  const rings = site.geometry.coordinates.map(ring => lineString(ring))
  const [w, s, e, n] = bbox(site)
  let best: { distanceM: number; widthM: number | null; id: string | null } | null = null
  for (const feature of features) {
    const { geometry, properties: p, id } = feature
    if (!p.highway || !/^(trunk|primary|secondary|tertiary|unclassified|residential|living_street|service)$/.test(p.highway)
      || p.access === 'private' || p.access === 'no' || p.tunnel === 'yes' || p.bridge === 'yes' || Number(p.layer ?? 0) !== 0) continue
    const width = typeof p.width === 'string' && /^\d+(?:\.\d+)?(?:\s*m)?$/.test(p.width.trim()) ? parseFloat(p.width) : NaN
    const [x1, y1, x2, y2] = bbox(feature)
    if (best && (Math.max(Math.max(w - x2, x1 - e, 0) * 85000, Math.max(s - y2, y1 - n, 0) * 110000) > best.distanceM
      || best.distanceM === 0 && !(width > 0))) continue
    for (const line of geometry.type === 'LineString' ? [geometry.coordinates] : geometry.type === 'MultiLineString' ? geometry.coordinates : []) {
      const distanceM: number = best?.distanceM === 0
        ? rings.some(ring => booleanIntersects(ring, lineString(line))) ? 0 : Infinity
        : boundaryDistanceKm(rings, line) * 1000
      if (best && (distanceM > best.distanceM || distanceM === best.distanceM && (best.widthM !== null || !(width > 0)))) continue
      best = { distanceM, widthM: width > 0 ? width : null, id: typeof id === 'string' ? id : null }
      if (distanceM === 0 && best.widthM !== null) return best
    }
  }
  return best
}

type Lots = NonNullable<Awaited<ReturnType<typeof loadRegistryLots>>>
export function matchRegistry(site: Feature<Polygon>, lots: Lots | null) {
  const total = area(site)
  const bounds = bbox(site)
  const matches = new Map<string, { shapes: Shape[]; parts: Lots; source: string; date: string }>()
  for (const lot of lots ?? []) {
    if (!boundsOverlap(bounds, bbox(lot))) continue
    const overlap = intersectArea(site, lot)
    if (!overlap || area(overlap) <= 1) continue
    const p = lot.properties
    const id = [p.市区町村コード, p.大字コード, p.丁目コード, p.小字コード, p.予備コード, p.地番].map(value => value || '-').join('/')
    const entry = matches.get(id) ?? { shapes: [], parts: [], source: p[REGISTRY_SOURCE_PROPERTY] ?? '', date: p.取得日時 ?? '' }
    entry.shapes.push(overlap)
    entry.parts.push(lot)
    matches.set(id, entry)
  }
  const clipped = mergeAreas([...matches.values()].flatMap(value => value.shapes))
  const within = mergeAreas([...matches.values()].flatMap(({ parts, shapes }) => {
    const whole = parts.reduce((sum, part) => sum + area(part), 0)
    return shapes.reduce((sum, shape) => sum + area(shape), 0) >= whole * PROPOSAL.lotContainment ? parts : []
  }))
  const snap = within?.geometry.type === 'Polygon' && area(within) >= total * PROPOSAL.lotSnapShare
    ? { type: 'Feature' as const, geometry: within.geometry, properties: {} } : null
  const sources = new Map<string, string>()
  for (const { source, date } of matches.values()) {
    const url = source.split('|').at(-1)
    if (url) sources.set(url, date)
  }
  return { ids: [...matches.keys()].sort(), areaM2: clipped ? area(clipped) : null, snap, sources: [...sources] }
}
