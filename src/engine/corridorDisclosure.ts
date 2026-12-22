import { booleanPointInPolygon, featureCollection, point, pointOnFeature } from '@turf/turf'
import type { FeatureCollection, Position } from 'geojson'
import { pixelLocation, worldPixel } from '../data'
import type { Lang } from '../types'
import type { Candidate, ScanResults } from './corridor'
import type { TranslateCorridor } from './corridorCopy'
import { zoneNames } from './planningData'

export function disclosedIds(ranked: { candidate: Pick<Candidate, 'id'>; rank: number }[], clusters: ReadonlyMap<number, number>, topN: number) {
  const ids = new Set(ranked.filter(row => row.rank <= topN).map(row => row.candidate.id))
  const groups = new Set([...ids].map(id => clusters.get(id)).filter(id => id !== undefined))
  for (const [id, group] of clusters) if (groups.has(group)) ids.add(id)
  return ids
}

export const onlyDisclosed = <T extends { id: number }>(rows: T[], ids?: ReadonlySet<number>) =>
  ids ? rows.filter(row => ids.has(row.id)) : rows

// A z15 tile is about 1 km across at the latitude of the supported corridors.
export function coarseMarker(position: Position) {
  const zoom = 15
  const [x, y] = worldPixel(position, zoom)
  return pixelLocation((Math.floor(x / 256) + .5) * 256, (Math.floor(y / 256) + .5) * 256, zoom)
}

export function previewMap(base: FeatureCollection, locked: Candidate[]): FeatureCollection {
  const markers = new Map<string, Position>()
  for (const candidate of locked) {
    const location = coarseMarker(pointOnFeature(candidate.polygon).geometry.coordinates)
    markers.set(location.join(','), location)
  }
  return featureCollection([...base.features, ...[...markers.values()].map(location => point(location, { rating: 'locked' }))])
}

export type Municipality = { name: string; shape: Parameters<typeof booleanPointInPolygon>[1] }
export function candidateMunicipality(candidate: Candidate, areas: Municipality[]) {
  const position = pointOnFeature(candidate.polygon)
  return areas.find(({ shape }) => booleanPointInPolygon(position, shape))?.name
}

const sizeBands = ['under2000', 'from2000', 'from10000', 'from20000'] as const
export const sizeBand = (area: number) => sizeBands[area < 2000 ? 0 : area < 10000 ? 1 : area < 20000 ? 2 : 3]

export function summarizeCorridor(result: Pick<ScanResults, 'candidates' | 'excludedPatches'>, clusters: ReadonlyMap<number, number>, exclusionsKnown: boolean) {
  const zoning: Record<string, number> = {}, sizes = { under2000: 0, from2000: 0, from10000: 0, from20000: 0 }
  let total = 0, clustered = 0
  for (const candidate of result.candidates) {
    const zone = candidate.zone ?? 'unknown'
    total += candidate.areaM2
    zoning[zone] = (zoning[zone] ?? 0) + 1
    sizes[sizeBand(candidate.areaM2)]++
    if (clusters.has(candidate.id)) clustered += candidate.areaM2
  }
  return { candidate_count: result.candidates.length, total_area_m2: total, zoning_counts: zoning, size_band_counts: sizes,
    cluster_count: new Set(clusters.values()).size, cluster_area_m2: clustered,
    exclusion_counts: exclusionsKnown ? Object.fromEntries(Object.entries(result.excludedPatches).map(([reason, ids]) => [reason, ids.length])) : null }
}
export type CorridorSummary = ReturnType<typeof summarizeCorridor>

export function summaryRows(summary: CorridorSummary, lang: Lang, t: (key: Parameters<TranslateCorridor>[0]) => string) {
  const format = new Intl.NumberFormat(lang, { maximumFractionDigits: 0 })
  const pairs = (entries: [string, number][]) => entries.map(([label, count]) => `${label}: ${format.format(count)}`).join(' / ')
  return [
    [t('count'), format.format(summary.candidate_count)],
    [t('totalArea'), `${format.format(summary.total_area_m2)} m²`],
    [t('zoning'), pairs(Object.entries(summary.zoning_counts).map(([code, n]) => [zoneNames[Number(code)]?.[lang] ?? t('unknown'), n])) || '—'],
    [t('sizeBand'), pairs(sizeBands.map(key => [t(key), summary.size_band_counts[key]]))],
    [t('exclusions'), summary.exclusion_counts === null ? t('unknown')
      : pairs(Object.entries(summary.exclusion_counts).map(([key, n]) => [t(key as keyof ScanResults['excludedPatches']), n])) || format.format(0)],
    [t('openCluster'), `${format.format(summary.cluster_count)} · ${format.format(summary.cluster_area_m2)} m²`],
  ]
}
