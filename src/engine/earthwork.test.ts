import { describe, expect, it } from 'vitest'
import { estimateEarthwork, earthworkSummary, roughM3 } from './earthwork'
import type { TerrainStats } from '../types'

const terrain = (z: (number | null)[], slopeShares?: number[]): TerrainStats => ({
  points: z.map((elevation, i) => ({ x: i, y: 0, elevation, location: [140, 35] })),
  mean: null, relief: null, meanSlope: null, maxSlope: null, count: z.filter(v => v !== null).length, requested: z.length, urls: [], retrievedAt: '', slopeShares,
})

describe('estimateEarthwork', () => {
  it('levels the parcel at the mean height, with cut equal to fill', () => {
    // Four points on 4,000 m²: each stands for 1,000 m². Mean 12 m: cut 3+1 = 4 m × 1,000 m², fill 2+2.
    const e = estimateEarthwork(terrain([15, 13, 10, 10]), 4000)!
    expect(e.padM).toBe(12)
    expect(e.cutM3).toBe(4000)
    expect(e.fillM3).toBe(4000)
    expect(e.maxCutM).toBe(3)
    expect(e.maxFillM).toBe(2)
    expect(e.level).toBe('moderate')
  })

  it('grades the scale by the largest cut or fill height and by steep ground', () => {
    expect(estimateEarthwork(terrain([10, 10.5, 11, 10.5]), 1000)!.level).toBe('minor')
    expect(estimateEarthwork(terrain([0, 0, 0, 24]), 1000)!.level).toBe('large')
    expect(estimateEarthwork(terrain([10, 10.5, 11, 10.5], [.5, .3, .05, .1, .05]), 1000)!.level).toBe('large')
  })

  it('gives no estimate when fewer than half the points have an elevation', () => {
    expect(estimateEarthwork(terrain([10, null, null, null]), 1000)).toBeNull()
    expect(estimateEarthwork(terrain([]), 1000)).toBeNull()
  })

  it('rounds volumes to two figures so they do not look surveyed', () => {
    expect(roughM3(12345)).toBe('12,000')
    expect(roughM3(40)).toBe('100未満')
    expect(earthworkSummary(estimateEarthwork(terrain([15, 13, 10, 10]), 4000)!).ja).toBe('造成の規模：中（造成工事が要る）。敷地を平均の高さで平らにすると、切土・盛土 各約4,000 m³、最大で切土3.0 m・盛土2.0 m（標高データからの概算）。')
  })
})
