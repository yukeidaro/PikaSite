import { bbox, booleanIntersects, buffer } from '@turf/turf'
import type { Candidate, Shape } from './corridor'
import { boundsOverlap } from './lots'

export const CLUSTER_GAP_M = 150

export function clusterOpenLand(candidates: Candidate[]) {
  const clusters = new Map<number, number>()
  const districts = new Map<number, Candidate[]>()
  for (const candidate of candidates) {
    const land = candidate.openLand
    if (candidate.district === undefined || land?.freightYard || land?.aerial.suggestsStorage || land?.aerial.suggestsInUse || land?.type === 'parking') continue
    const district = districts.get(candidate.district) ?? []
    district.push(candidate)
    districts.set(candidate.district, district)
  }
  for (const district of districts.values()) {
    if (district.length < 2) continue
    const parts = district.map(({ id, polygon }) => ({ id, polygon, bounds: bbox(polygon), reach: undefined as Shape | undefined }))
    const parent = parts.map((_, i) => i)
    const root = (i: number): number => parent[i] === i ? i : (parent[i] = root(parent[i]))
    for (const [i, a] of parts.entries()) {
      const [w, s, e, n] = a.bounds
      for (let j = i + 1; j < parts.length; j++) {
        const b = parts[j]
        if (root(i) === root(j) || !boundsOverlap([w - .0018, s - .0014, e + .0018, n + .0014], b.bounds)) continue
        a.reach ??= buffer(a.polygon, CLUSTER_GAP_M, { units: 'meters', steps: 24 })
        if (a.reach && booleanIntersects(a.reach, b.polygon)) parent[root(j)] = root(i)
      }
    }
    const members = new Map<number, number[]>()
    for (const [i, { id }] of parts.entries()) {
      const key = root(i), group = members.get(key) ?? []
      group.push(id)
      members.set(key, group)
    }
    for (const group of members.values()) {
      if (group.length < 2) continue
      const id = Math.min(...group)
      group.forEach(member => clusters.set(member, id))
    }
  }
  return clusters
}
