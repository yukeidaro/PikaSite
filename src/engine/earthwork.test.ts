import { describe, expect, it } from 'vitest'
import { estimateEarthwork, estimateGradingCost, earthworkSummary, gradingCostText, roughM3, roughYen } from './earthwork'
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

describe('estimateGradingCost', () => {
  const e = estimateEarthwork(terrain([15, 13, 10, 10]), 4000)! // 4,000 m³ each, max cut 3 m, max fill 2 m

  it('adds levelling and earthworks, and a boundary wall on the high side when the steps need walls', () => {
    const c = estimateGradingCost(e, 4000, 260, 2)
    expect(c.lowYen).toBe(4000 * 700 + 4000 * 518)
    expect(c.highYen).toBe(4000 * 800 + 4000 * 1162 + 260 * 3 * 91800)
    expect(c.wall).toBe(true)
    expect([c.minDays, c.maxDays]).toEqual([16, 24])
  })

  it('adds no wall for small steps and uses the national sloped-land rate as a floor for the high end on slopes', () => {
    const flat = estimateEarthwork(terrain([10, 10.5, 11, 10.5]), 4000)!
    expect(estimateGradingCost(flat, 4000, 260, 1).wall).toBe(false)
    const sloped = estimateGradingCost(flat, 4000, 260, 12)
    expect(sloped.highYen).toBe(45600 * 4000)
    expect(sloped.slope).toBe(true)
  })

  it('writes the range in 万円 / 億円 with two figures', () => {
    expect(roughYen(23_456_789)).toBe('2,300万円')
    expect(roughYen(123_456_789)).toBe('1.2億円')
    expect(gradingCostText(estimateGradingCost(e, 4000, 260, 2)).ja).toBe('造成費（直接工事費）約490万円〜7,900万円、土工 約16〜24日（1班）。上限は外周擁壁込み。諸経費・地盤改良・杭・残土処分は別。')
  })
})
