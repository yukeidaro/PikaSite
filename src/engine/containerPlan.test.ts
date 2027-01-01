import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../config'
import { CONTAINER_PRESETS, HEAVY_MODULE_T, containerPlan, heavyNote } from './containerPlan'

const container = (patch: Partial<typeof DEFAULTS.modules[number]> = {}, rent?: number) => {
  const a = structuredClone(DEFAULTS)
  a.facilityType = 'container'
  a.moduleId = 'generic-40'
  a.pue = 1.3
  a.modules = a.modules.map(m => m.id === 'generic-40' ? { ...m, ...CONTAINER_PRESETS['40ft'], itKw: 250, ...patch } : m)
  a.rentYenPerKwMonth = rent
  return a
}

describe('container plan', () => {
  it('adds up IT load, receiving power with PUE and the yearly revenue from the rent', () => {
    const plan = containerPlan(container({ weightT: 32 }, 20000), { moduleCount: 8 })
    expect(plan.count).toBe(8)
    expect(plan.itKw).toBe(2000)
    expect(plan.receivingKw).toBeCloseTo(2600)
    expect(plan.totalWeightT).toBe(256)
    expect(plan.heavy).toBe(true)
    expect(plan.bearingTPerM2).toBeCloseTo(32 / (12.19 * 2.44))
    expect(plan.revenueYenYear).toBe(2000 * 20000 * 12)
    expect(heavyNote(plan, 'ja')).toContain('基礎が大掛かり')
  })

  it('leaves the foundation flag and revenue out until weight and rent are entered', () => {
    const plan = containerPlan(container(), { moduleCount: 2 })
    expect(plan.heavy).toBeUndefined()
    expect(plan.revenueYenYear).toBeUndefined()
    expect(heavyNote(plan, 'ja')).toBe('重量を入れると基礎の目安が出ます。')
    expect(containerPlan(container({ weightT: HEAVY_MODULE_T - 1 }), { moduleCount: 2 }).heavy).toBe(false)
  })
})
