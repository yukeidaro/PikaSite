import { SCREENING } from '../config'
import { text, type TerrainStats } from '../types'

export type EarthworkLevel = 'minor' | 'moderate' | 'large'
export type Earthwork = { level: EarthworkLevel; padM: number; cutM3: number; fillM3: number; maxCutM: number; maxFillM: number; steepShare: number; points: number }

/**
 * Rough grading scale: the whole parcel levelled to one flat pad at the height where cut and fill balance (the mean).
 * Each valid DEM point stands for an equal share of the parcel area. A screening estimate, not a survey or a grading design.
 * Null when fewer than half the points have an elevation.
 */
export function estimateEarthwork(terrain: TerrainStats, areaM2: number): Earthwork | null {
  const z = (terrain.points ?? []).flatMap(p => p.elevation === null ? [] : [p.elevation])
  if (z.length < 3 || z.length < terrain.requested / 2 || !(areaM2 > 0)) return null
  const padM = z.reduce((sum, v) => sum + v, 0) / z.length
  const cell = areaM2 / z.length
  const cutM3 = z.reduce((sum, v) => sum + Math.max(v - padM, 0), 0) * cell
  const maxCutM = Math.max(...z) - padM, maxFillM = padM - Math.min(...z)
  // Share of slope cells at or above the fail slope (bins from slopeEdges: 15–30° and ≥30°).
  const steepShare = (terrain.slopeShares?.[3] ?? 0) + (terrain.slopeShares?.[4] ?? 0)
  const height = Math.max(maxCutM, maxFillM)
  const level: EarthworkLevel = height > SCREENING.earthworkLargeM || steepShare >= SCREENING.earthworkSteepShare ? 'large' : height > SCREENING.earthworkMinorM ? 'moderate' : 'minor'
  return { level, padM, cutM3, fillM3: cutM3, maxCutM, maxFillM, steepShare, points: z.length }
}

export const earthworkLevelText = {
  minor: text('軽微（普通の基礎で済む見込み）', 'Minor (ordinary foundations likely)'),
  moderate: text('中（造成工事が要る）', 'Moderate (grading works needed)'),
  large: text('大規模造成の可能性', 'Possibly large-scale grading'),
}

/** Two significant figures, so the figure does not look more precise than the 10 m grid behind it. */
export const roughM3 = (v: number) => v < 100 ? '100未満' : Math.round(Number(v.toPrecision(2))).toLocaleString('ja-JP')

export const earthworkSummary = (e: Earthwork) => text(
  `造成の規模：${earthworkLevelText[e.level].ja}。敷地を平均の高さで平らにすると、切土・盛土 各約${roughM3(e.cutM3)} m³、最大で切土${e.maxCutM.toFixed(1)} m・盛土${e.maxFillM.toFixed(1)} m（標高データからの概算）。`,
  `Grading scale: ${earthworkLevelText[e.level].en}. Levelling the parcel at its mean height means about ${roughM3(e.cutM3).replace('100未満', '<100')} m³ each of cut and fill, up to ${e.maxCutM.toFixed(1)} m cut and ${e.maxFillM.toFixed(1)} m fill (estimate from elevation data).`,
)
