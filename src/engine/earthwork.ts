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

/**
 * Direct construction cost unit prices (yen, before overheads and regional correction), checked against the originals on 2026-12-14:
 * - levelling 700–800 /m²: NTA 2026 宅地造成費 tables (Hokkaido/Osaka/Fukuoka – Tokyo/Chiba)
 * - earth 518–1,162 /m³: MLIT FY2026 standard unit prices (Tokyo, Apr 2025) excavation 260.77 + embankment 257.39,
 *   plus short haul ≤0.3 km 395.09 and loading 249.36 on the high side
 * - retaining wall 91,800 per m² of wall face: NTA 2026 土止費 (Tokyo/Chiba)
 * - sloped land, everything included, by mean slope over 3/5/10/15/20/25°: NTA 2026 (Tokyo/Chiba)
 * - output per crew: excavation 330–500 m³/day, embankment 350–540 m³/day (MLIT FY2026 daily standard output)
 */
const COST = { level: [700, 800], earth: [518, 1162], wall: 91800, slope: [[25, 76500], [20, 70200], [15, 63400], [10, 45600], [5, 29000], [3, 24300]] }

export type GradingCost = { lowYen: number; highYen: number; minDays: number; maxDays: number; wall: boolean; slope: boolean }

/**
 * Rough cost range for levelling the parcel as estimateEarthwork describes. The high side adds a retaining wall round the whole
 * boundary when the pad leaves a fill step over 1 m or a cut step over 2 m (where walls are generally required under the
 * fill-regulation order, art. 8), and never falls below the national sloped-land rate when the mean slope is over 3°.
 * Leaves out overheads, ground improvement, piles, hauling soil off site and regional correction.
 */
export function estimateGradingCost(e: Earthwork, areaM2: number, perimeterM: number, meanSlope: number | null): GradingCost {
  const step = Math.max(e.maxFillM > 1 ? e.maxFillM : 0, e.maxCutM > 2 ? e.maxCutM : 0)
  const band = COST.slope.find(([deg]) => (meanSlope ?? 0) > deg)
  const high = areaM2 * COST.level[1] + e.cutM3 * COST.earth[1] + perimeterM * step * COST.wall
  return {
    lowYen: areaM2 * COST.level[0] + e.cutM3 * COST.earth[0],
    highYen: Math.max(high, band ? band[1] * areaM2 : 0),
    minDays: Math.ceil(e.cutM3 / 500 + e.fillM3 / 540), maxDays: Math.ceil(e.cutM3 / 330 + e.fillM3 / 350),
    wall: step > 0, slope: !!band,
  }
}

/** Two significant figures in 万円 or 億円. */
export const roughYen = (v: number) => v >= 1e8 ? `${Number((v / 1e8).toPrecision(2))}億円` : `${Math.round(Number((v / 1e4).toPrecision(2))).toLocaleString('ja-JP')}万円`

export const gradingCostText = (c: GradingCost) => text(
  `造成費（直接工事費）約${roughYen(c.lowYen)}〜${roughYen(c.highYen)}、土工 約${c.minDays}〜${c.maxDays}日（1班）${c.wall ? '。上限は外周擁壁込み' : ''}${c.slope ? '。上限は国税庁の傾斜地単価以上' : ''}。諸経費・地盤改良・杭・残土処分は別。`,
  `Grading (direct works) about ¥${Number((c.lowYen / 1e6).toPrecision(2))}M–${Number((c.highYen / 1e6).toPrecision(2))}M, earthworks ${c.minDays}–${c.maxDays} days (one crew)${c.wall ? '; high end with boundary walls' : ''}${c.slope ? '; high end at least the national slope rate' : ''}. Excludes overheads, ground improvement, piles, soil disposal.`,
)
