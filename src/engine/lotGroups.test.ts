import { describe, expect, it } from 'vitest'
import { area, polygon } from '@turf/turf'
import { layoutLots } from './lotGroups'
import type { RegistryLot } from './lotSearch'

// Fictional lots in 架空町 near 35°N 140°E. 1e-4° of longitude is about 9.1 m here, latitude about 11.1 m.
const lot = (number: string, x0: number, y0: number, w = 4e-4, h = 4e-4): RegistryLot => ({
  ...polygon([[[140 + x0, 35 + y0], [140 + x0 + w, 35 + y0], [140 + x0 + w, 35 + y0 + h], [140 + x0, 35 + y0 + h], [140 + x0, 35 + y0]]]),
  properties: { 市区町村コード: '99999', 大字コード: '001', 大字名: '架空', 地番: number },
})

describe('layoutLots', () => {
  it('keeps lots that share an edge as one polygon', () => {
    const r = layoutLots([lot('412-3', 0, 0), lot('412-4', 4e-4, 0)])
    expect(r.kind).toBe('single')
  })

  it('splits lots across a narrow road into groups and offers a joined outline', () => {
    const a = lot('412-3', 0, 0), b = lot('413-1', 4.6e-4, 0) // about 5.5 m apart
    const r = layoutLots([a, b])
    expect(r.kind).toBe('separate')
    if (r.kind !== 'separate') return
    expect(r.groups).toHaveLength(2)
    expect(r.groups.flatMap(g => g.lots.map(l => l.properties.地番)).sort()).toEqual(['412-3', '413-1'])
    expect(r.joined).not.toBeNull()
    const lotArea = area(a) + area(b)
    expect(r.joined!.lotAreaM2).toBeCloseTo(lotArea, -1)
    // The strip between them is about 5.5 m × 44 m ≈ 240 m²; the joined outline adds about that, not more.
    expect(r.joined!.extraM2).toBeGreaterThan(150)
    expect(r.joined!.extraM2).toBeLessThan(400)
    expect(r.joined!.gapMetres).toBeLessThanOrEqual(16)
  })

  it('does not join lots that are far apart', () => {
    const r = layoutLots([lot('412-3', 0, 0), lot('500', 0.01, 0)]) // about 900 m apart
    expect(r.kind).toBe('separate')
    if (r.kind !== 'separate') return
    expect(r.joined).toBeNull()
    expect(r.groups.map(g => g.lots.length)).toEqual([1, 1])
  })

  it('groups touching lots together even when another group is apart', () => {
    const r = layoutLots([lot('1', 0, 0), lot('2', 4e-4, 0), lot('3', 0.005, 0)])
    expect(r.kind).toBe('separate')
    if (r.kind !== 'separate') return
    expect(r.groups[0].lots.map(l => l.properties.地番).sort()).toEqual(['1', '2'])
    expect(r.groups[1].lots.map(l => l.properties.地番)).toEqual(['3'])
  })
})
