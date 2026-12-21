import type { PixelSample, RasterStats, TerrainPoint, TerrainStats } from '../types'
import { SCREENING } from '../config'

export const FLOOD_LEGEND = [
  { rgb: [255, 255, 179], lower: 0, upper: .3 },
  { rgb: [247, 245, 169], lower: 0, upper: .5 },
  { rgb: [248, 225, 166], lower: .5, upper: 1 },
  { rgb: [255, 216, 192], lower: .5, upper: 3 },
  { rgb: [255, 183, 183], lower: 3, upper: 5 },
  { rgb: [255, 145, 145], lower: 5, upper: 10 },
  { rgb: [242, 133, 201], lower: 10, upper: 20 },
  { rgb: [220, 122, 220], lower: 20, upper: null },
]

export function decodeFlood(rgba: ArrayLike<number>): { lower: number; upper: number | null } | null {
  if (rgba[3] === 0) return { lower: 0, upper: 0 }
  const match = FLOOD_LEGEND.find(bin => bin.rgb.every((value, index) => value === rgba[index]))
  return match ? { lower: match.lower, upper: match.upper } : null
}

export function decodeDem(rgba: ArrayLike<number>): number | null {
  if (rgba.length < 4 || rgba[3] === 0) return null
  const value = rgba[0] * 65536 + rgba[1] * 256 + rgba[2]
  return value === 8388608 ? null : (value < 8388608 ? value : value - 16777216) * .01
}

export function summarizeRaster(samples: PixelSample[], flood = false): RasterStats {
  let classified = 0, outside = 0, affected = 0, severe = 0, unclassified = 0, materialDepthSamples = 0
  let lowerSum = 0, upperSum = 0, maxLower = 0, maxUpper: number | null = 0
  const bands = new Set<number | null>()
  let openEnded = false
  for (const sample of samples) {
    if (sample.status === 'outside' || (sample.status === 'ok' && sample.rgba?.[3] === 0)) {
      outside++
      continue
    }
    if (sample.status !== 'ok' || !sample.rgba) continue
    const rgba = sample.rgba
    if (flood) {
      const bin = decodeFlood(rgba)
      if (!bin) { unclassified++; continue }
      classified++
      affected++
      if (bin.lower >= SCREENING.materialInundationDepthM) materialDepthSamples++
      if (bin.lower >= SCREENING.severeDepthM) severe++
      bands.add(bin.upper)
      lowerSum += bin.lower
      maxLower = Math.max(maxLower, bin.lower)
      if (bin.upper === null) { openEnded = true; maxUpper = null }
      else { upperSum += bin.upper; if (maxUpper !== null) maxUpper = Math.max(maxUpper, bin.upper) }
    } else {
      classified++
      affected++
    }
  }
  const known = classified + outside
  const unknown = samples.length - known
  return {
    state: outside === samples.length && outside > 0 ? 'outside' : known === samples.length && known > 0 ? 'ok' : known > 0 ? 'partial' : 'error',
    total: samples.length, known, classified, outside, unknown, affected, severe, unclassified,
    ...(flood ? { depthBands: FLOOD_LEGEND.filter(({upper})=>bands.has(upper)).map(({lower,upper})=>({lower,upper})), materialDepthSamples } : {}),
    maxLower: known && flood ? maxLower : null, maxUpper: known && flood ? maxUpper : null,
    meanLower: known && flood ? lowerSum / known : null, meanUpper: known && flood && !openEnded ? upperSum / known : null,
    urls: [], retrievedAt: '',
  }
}

export function summarizeTerrain(points: TerrainPoint[], spacing: number): TerrainStats {
  const valid = points.filter((p): p is TerrainPoint & { elevation: number } => p.elevation !== null)
  const slopes: number[] = []
  const indexed = new Map(points.map(p => [`${p.x},${p.y}`, p]))
  for (const p of valid) {
    const east = indexed.get(`${p.x + 1},${p.y}`)
    const north = indexed.get(`${p.x},${p.y + 1}`)
    if (east?.elevation != null && north?.elevation != null) {
      const dx = (east.elevation - p.elevation) / spacing
      const dy = (north.elevation - p.elevation) / spacing
      slopes.push(slopeDegrees(dx, dy))
    }
  }
  return {
    slopeShares: slopes.length ? slopeColors.map((_, i) => slopes.filter(slope => slopeBin(slope) === i).length / slopes.length) : undefined,
    mean: valid.length ? valid.reduce((sum, p) => sum + p.elevation, 0) / valid.length : null,
    relief: valid.length ? Math.max(...valid.map(p => p.elevation)) - Math.min(...valid.map(p => p.elevation)) : null,
    meanSlope: slopes.length ? slopes.reduce((sum, slope) => sum + slope, 0) / slopes.length : null,
    maxSlope: slopes.length ? Math.max(...slopes) : null,
    count: valid.length, requested: points.length, urls: [], retrievedAt: '',
  }
}

export const slopeColors = ['#eff3ff', '#bdd7e7', '#6baed6', '#3182bd', '#08519c']
export const slopeEdges = [3, 8, 15, 30]
export function slopeBin(degrees: number) {
  const index = slopeEdges.findIndex(edge => degrees < edge)
  return index < 0 ? slopeEdges.length : index
}
export function slopeDegrees(dx: number, dy: number) {
  return Math.atan(Math.hypot(dx, dy)) * 180 / Math.PI
}
