import { area, bbox, booleanPointInPolygon, distance, featureCollection, intersect, union } from '@turf/turf'
import type { Feature, LineString, MultiPolygon, Polygon, Position } from 'geojson'
import { text } from '../types'

export type Lot = Feature<Polygon, { o: string; c: string; b: string }>
export type LotResult = { state: 'counted' | 'partial' | 'not-locatable' | 'no-data'; lots: number; coveredShare: number; names: string[] }
export const noLots: LotResult = { state: 'no-data', lots: 0, coveredShare: 0, names: [] }
export const lotSourceUrl = 'https://www.geospatial.jp/ckan/dataset/houmusyouchizu-2026-1-648'
export const lotCredit = text('出典：「登記所備付地図データ 印西市」（法務省）（2026-12-06に利用）を加工して作成', 'Adapted from the Ministry of Justice registry map for Inzai, used 2026-12-06.')
export const lotNote = text('筆数は交渉相手の数の目安です。同じ人が複数の筆を持つ場合や、1筆を複数人で共有する場合があります。所有者は登記で確認します（有料）。', 'Lot counts are a rough guide for talks. One person can hold several lots, and a lot can be shared. Check each lot in the paid registry.')
export function lotText(result = noLots, route = false) {
  if (result.state === 'counted') return text(`${result.lots}筆（登記所備付地図）`, `${result.lots} ${result.lots === 1 ? 'lot' : 'lots'} (registry map)`)
  if (result.state === 'partial') {
    const missing = Number(((1 - result.coveredShare) * 100).toFixed(1))
    const percent = missing === 100 ? '>99.9' : String(missing)
    return text(`${result.lots}筆以上 · ${route ? 'ルート' : '敷地'}の ${percent}% は位置を重ねられない図面`, `At least ${result.lots} ${result.lots === 1 ? 'lot' : 'lots'} · maps cannot be placed for ${percent}% of the ${route ? 'route' : 'site'}.`)
  }
  if (result.state === 'not-locatable') return text('数えられません · この場所の公図は位置を重ねられない図面（任意座標系）です。法務局で確認します。', 'Cannot count here. The registry maps use local coordinates and cannot be placed. Check with the Legal Affairs Bureau.')
  return text('不明', 'Unknown')
}

export const boundsOverlap = (a: number[], b: number[]) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3]

// Split a segment at every ring edge. Midpoints distinguish interior spans from
// tangencies and holes. Collinear edges contribute their endpoints as cuts.
function insideSpans(a: Position, b: Position, lot: Lot): [number, number][] {
  const dx = b[0] - a[0], dy = b[1] - a[1]
  const cuts = [0, 1]
  for (const ring of lot.geometry.coordinates) for (let i = 1; i < ring.length; i++) {
    const p = ring[i - 1], q = ring[i]
    const ex = q[0] - p[0], ey = q[1] - p[1], px = p[0] - a[0], py = p[1] - a[1]
    const cross = dx * ey - dy * ex
    if (cross !== 0) {
      const t = (px * ey - py * ex) / cross, u = (px * dy - py * dx) / cross
      if (t > 0 && t < 1 && u >= 0 && u <= 1) cuts.push(t)
    } else if (px * dy === py * dx) {
      for (const v of [p,q]) {
        const t = Math.abs(dx) > Math.abs(dy) ? (v[0] - a[0]) / dx : (v[1] - a[1]) / dy
        if (t > 0 && t < 1) cuts.push(t)
      }
    }
  }
  cuts.sort((x,y) => x-y)
  const spans: [number, number][] = []
  for (let i = 1; i < cuts.length; i++) {
    const low = cuts[i-1], high = cuts[i], mid = (low + high) / 2
    if (high > low && booleanPointInPolygon([a[0]+mid*dx, a[1]+mid*dy], lot, { ignoreBoundary: true })) spans.push([low, high])
  }
  return spans
}

export function countLots(shape: Feature<Polygon | LineString>, features: Lot[] | null, inzai: boolean | undefined): LotResult {
  if (!features || inzai === false) return noLots
  const bounds = bbox(shape)
  const nearby = features.filter(lot => boundsOverlap(bounds, lot.bbox ?? bbox(lot)))
  const hits = new Map<string, string>()
  function hit({properties: {o,c,b}}: Lot) { hits.set(JSON.stringify([o,c,b]), [o,b].filter(Boolean).join(' ')) }
  let total = 0, covered = 0
  if (shape.geometry.type === 'Polygon') {
    const pieces: Feature<Polygon | MultiPolygon>[] = []
    total = area(shape)
    for (const lot of nearby) {
      const piece = intersect(featureCollection([shape as Feature<Polygon>, lot]))
      if (piece && area(piece) > 0) { hit(lot); pieces.push(piece) }
    }
    const merged = pieces.length > 1 ? union(featureCollection(pieces)) : pieces[0]
    if (merged) covered = area(merged)
  } else {
    const points = shape.geometry.coordinates
    for (let i = 1; i < points.length; i++) {
      const a = points[i-1], b = points[i], km = distance(a,b)
      if (!km) continue
      total += km
      const segmentBounds = [Math.min(a[0],b[0]), Math.min(a[1],b[1]), Math.max(a[0],b[0]), Math.max(a[1],b[1])]
      const spans: [number, number][] = []
      for (const lot of nearby) {
        if (!boundsOverlap(segmentBounds, lot.bbox ?? bbox(lot))) continue
        const inside = insideSpans(a,b,lot)
        if (inside.length) { hit(lot); spans.push(...inside) }
      }
      let end = 0
      for (const [low, high] of spans.sort((x,y) => x[0]-y[0])) {
        covered += km * Math.max(0, high - Math.max(end,low))
        end = Math.max(end,high)
      }
    }
  }
  if (!total || (!covered && !inzai)) return noLots
  const coveredShare = Math.min(1, covered / total)
  return { state: coveredShare >= .95 ? 'counted' : coveredShare > 0 ? 'partial' : 'not-locatable', lots: hits.size, coveredShare, names: [...hits.values()].slice(0,5) }
}
