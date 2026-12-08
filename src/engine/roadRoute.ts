import { distance, lineIntersect, lineString } from '@turf/turf'
import TinyQueue from 'tinyqueue'
import type { FeatureCollection, Position } from 'geojson'
import { text, type Assets, type Lang } from '../types'

export const straightLabel = text('下限（直線）', 'Lower bound (straight line)')
export const roadLabel = text('道路沿いの概算', 'Along-road estimate')
export const routeNote = text('経路は電力会社と協議。小規模は道路沿いの配電線増強が一般的。大規模は新設鉄塔を要し、海・河川の横断を避けます。特別高圧の地中化はまれです。鉄塔数は未算定（経路・電力会社の設計による）。', 'Agree the route with the utility. Small sites usually follow roads with reinforced distribution lines. Large sites need new towers and avoid sea and river crossings. Underground lines are rare at extra-high voltage. Number of towers: not estimated — depends on route and utility design.')
export const utilityNote = text('申込み時の電力会社の回答は最短の理想ルートです。実際のルートは途中の地権者との交渉で変わり、迂回することがあります。', 'At application, the utility gives an ideal shortest route. Talks with landowners may lead to a detour.')
export const roadMissing = text('道路沿いの経路は未算定', 'Along-road route not computed')
export const roadReasons = {
  noRoads: text('道路データなし', 'No mapped roads'),
  snap: text('端点から道路まで250 m超', 'An endpoint is over 250 m from a mapped road'),
  disconnected: text('道路がつながっていません', 'Mapped roads do not connect'),
}
const maxEndpointKm = 0.25

type Segment = { start: Position; end: Position; cuts: Position[] }
export type GridEstimate = {
  kind?: 'substation' | 'tap'
  label?: ReturnType<typeof text>
  reason?: keyof typeof roadReasons
  candidateId?: string
  voltage?: number | null
  candidateName?: string
  straight: Position[]
  km: number
  road: Position[] | null
  roadKm: number | null
  crossings: number | null
}

export function candidateLines(candidates: GridEstimate[], alongRoad: boolean): FeatureCollection {
  return { type: 'FeatureCollection', features: candidates.flatMap(route => {
    const coordinates = alongRoad ? route.road : route.straight
    return coordinates ? [{ type: 'Feature', properties: { kind: route.kind }, geometry: { type: 'LineString', coordinates } }] : []
  }) }
}

export function gridEstimate(start: Position, end: Position, assets: Assets): GridEstimate {
  const straight = [start, end]
  const segments: Segment[] = []
  const waterways: Position[][] = []
  for (const f of assets.features) {
    const parts = f.geometry.type === 'LineString' ? [f.geometry.coordinates] : f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : []
    for (const coords of parts) {
      if (f.properties.waterway) waterways.push(coords)
      if (!f.properties.highway || ['footway', 'path', 'steps', 'cycleway', 'construction', 'proposed'].includes(String(f.properties.highway))) continue
      for (let i = 1; i < coords.length; i++) {
        const previous = coords[i - 1], current = coords[i]
        if (previous[0] !== current[0] || previous[1] !== current[1]) {
          segments.push({ start: previous, end: current, cuts: [] })
        }
      }
    }
  }
  const result: GridEstimate = { straight, km: distance(start, end), road: null, roadKm: null, crossings: null, reason: segments.length ? 'snap' : 'noRoads' }
  // Local equirectangular projection for snapping. Reject access links longer than 250 m.
  function snap(p: Position) {
    const scale = Math.cos(p[1] * Math.PI / 180)
    let best = maxEndpointKm
    let found: { segment: Segment; point: Position } | undefined
    for (const segment of segments) {
      const { start: a, end: b } = segment
      const dx = (b[0] - a[0]) * scale, dy = b[1] - a[1]
      const along = ((p[0] - a[0]) * scale * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)
      const t = Math.max(0, Math.min(1, along))
      const projected = t === 0 ? a : t === 1 ? b : [a[0] + t * (b[0] - a[0]), a[1] + t * dy]
      const km = Math.hypot((projected[0] - p[0]) * scale, projected[1] - p[1]) * 111.2
      if (km <= best) {
        best = km
        found = { segment, point: projected }
      }
    }
    found?.segment.cuts.push(found.point)
    return found?.point
  }
  const first = snap(start), last = snap(end)
  if (!first || !last) return result
  const graph = new Map<string, { to: Position; km: number }[]>()
  const edge = (from: Position, to: Position, km: number) => {
    const key = from.join(',')
    if (!graph.has(key)) graph.set(key, [])
    graph.get(key)!.push({ to, km })
  }
  for (const segment of segments) {
    const cuts = segment.cuts.sort((a, b) => distance(a, segment.start) - distance(b, segment.start))
    const points = [segment.start, ...cuts, segment.end]
    for (let i = 1; i < points.length; i++) {
      const a = points[i - 1], b = points[i]
      const km = distance(a, b)
      if (km === 0) continue
      edge(a, b, km)
      edge(b, a, km)
    }
  }
  const queue = new TinyQueue([{ point: first, km: 0 }], (a, b) => a.km - b.km)
  const costs = new Map([[first.join(','), 0]])
  const previous = new Map<string, Position>()
  while (queue.length) {
    const node = queue.pop()!
    const key = node.point.join(',')
    if (node.km !== costs.get(key)) continue
    if (key === last.join(',')) {
      const path = [last]
      let parent = previous.get(key)
      while (parent) {
        path.push(parent)
        parent = previous.get(parent.join(','))
      }
      const road = [start, ...path.reverse(), end]
      const route = lineString(road)
      const crossings = new Set<string>()
      for (const water of waterways) {
        for (const p of lineIntersect(route, lineString(water)).features) crossings.add(p.geometry.coordinates.join(','))
      }
      return { ...result, road, reason: undefined, crossings: waterways.length ? crossings.size : null, roadKm: distance(start, first) + node.km + distance(last, end) }
    }
    for (const { to, km } of graph.get(key) ?? []) {
      const cost = node.km + km
      if (cost >= (costs.get(to.join(',')) ?? Infinity)) continue
      costs.set(to.join(','), cost)
      previous.set(to.join(','), node.point)
      queue.push({ point: to, km: cost })
    }
  }
  return { ...result, reason: 'disconnected' }
}
export function routeSummary(route: GridEstimate | undefined, lang: Lang) {
  if (!route) return text('不明・受電設備または系統候補が未確認。道路経路なし。', 'Unknown · receiving yard or grid candidate unavailable. No road path found.')[lang]
  const road = route.roadKm === null
    ? `${roadMissing[lang]} · ${roadReasons[route.reason ?? 'disconnected'][lang]}`
    : text(`道路沿い ${route.roadKm.toFixed(2)} km（概算）`, `Along roads ${route.roadKm.toFixed(2)} km (estimate)`)[lang]
  const parts = [`${text('直線', 'Straight line')[lang]} ${route.km.toFixed(2)} km`, road]
  if (route.crossings !== null) {
    parts.push(`${text('水路の横断', 'Mapped waterway crossings on route')[lang]} ${route.crossings}`)
  }
  return parts.join(' · ')
}
