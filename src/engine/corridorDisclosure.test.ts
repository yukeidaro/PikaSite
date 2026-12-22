import { bboxPolygon, featureCollection, point } from '@turf/turf'
import { expect, it } from 'vitest'
import type { Candidate } from './corridor'
import { candidateMunicipality, coarseMarker, disclosedIds, onlyDisclosed, previewMap, summarizeCorridor } from './corridorDisclosure'

const candidate = (id: number, areaM2: number, zone: number | null, lon = 137.7): Candidate => ({
  id, areaM2, zone, polygon: bboxPolygon([lon, 34.7, lon + .001, 34.701]), planning: null,
  source: 'zoning', flood: null, floodKnown: 1, elevated: false, substation: null, residentialM: null,
  rating: 'review', reason: 'proximityUnknown',
})
const rows = [candidate(1, 1000, 8), candidate(2, 2000, 8), candidate(3, 10000, null), candidate(4, 20000, 12)]
const ranked = [{ candidate: rows[0], rank: 1 }, { candidate: rows[2], rank: 2 }]
const clusters = new Map([[1, 1], [2, 1]])

it('keeps only allowed ranks and all their cluster siblings, including unranked lots', () => {
  const ids = disclosedIds(ranked, clusters, 1)
  expect([...ids]).toEqual([1, 2])
  expect(onlyDisclosed(rows, ids).map(row => row.id)).toEqual([1, 2])
  expect(onlyDisclosed(rows, disclosedIds(ranked, clusters, 0))).toEqual([])
  expect(onlyDisclosed(rows)).toBe(rows)
})

it('groups nearby locked lots into markers with no polygons, candidate IDs or exact point', () => {
  const center = coarseMarker([137.7, 34.7])
  expect(center).not.toEqual([137.7, 34.7])
  expect(coarseMarker(center)).toEqual(center)
  expect(coarseMarker([137.701, 34.701])).toEqual(center)
  expect(coarseMarker([137.72, 34.7])).not.toEqual(center)
  const mapped = previewMap(featureCollection([]), [rows[0], rows[1]])
  expect(mapped.features).toEqual([point(center, { rating: 'locked' })])
})

it('finds a municipality by polygon containment and leaves gaps unconfirmed', () => {
  const area = { shape: bboxPolygon([137.69, 34.69, 137.71, 34.71]), name: 'Sample municipality' }
  expect(candidateMunicipality(rows[0], [area])).toBe(area.name)
  expect(candidateMunicipality(candidate(5, 1000, null, 138), [area])).toBeUndefined()
})

it('summarizes all lots and excluded-patch counts without returning patch IDs', () => {
  const result = { candidates: rows, excludedPatches: { school: [100, 105] } }
  expect(summarizeCorridor(result, clusters, true)).toEqual({
    candidate_count: 4, total_area_m2: 33000, cluster_count: 1, cluster_area_m2: 3000,
    zoning_counts: { 8: 2, 12: 1, unknown: 1 }, size_band_counts: { under2000: 1, from2000: 1, from10000: 1, from20000: 1 },
    exclusion_counts: { school: 2 },
  })
  expect(summarizeCorridor(result, clusters, false).exclusion_counts).toBeNull()
})
