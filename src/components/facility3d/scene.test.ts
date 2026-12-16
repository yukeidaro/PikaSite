import { describe, expect, it } from 'vitest'
import { DEFAULTS } from '../../config'
import { rectangle } from '../../engine/geometry'
import type { Evaluation, Site } from '../../types'
import { extent, footprint, frameFor, pickable, tilesFor, toLocal, toLonLat, unitNames, unitsFor } from './scene'

const site = { id: 't', polygon: rectangle([141.3, 43.2], 400, 300) } as unknown as Site
const frame = frameFor(site)

describe('close-up 3D scene geometry', () => {
  it('puts the parcel centre at the origin and converts metres both ways', () => {
    for (const v of toLocal(frame, [141.3, 43.2])) expect(Math.abs(v)).toBeLessThan(1e-6)
    const [lon, lat] = toLonLat(frame, 120, -80)
    const [x, z] = toLocal(frame, [lon, lat])
    expect(x).toBeCloseTo(120, 6)
    expect(z).toBeCloseTo(-80, 6)
    // North is -z, as three.js looks down -z by default.
    expect(toLocal(frame, [141.3, 43.201])[1]).toBeLessThan(0)
  })

  it('measures a footprint in metres with its turn', () => {
    const f = footprint(rectangle([141.3005, 43.2], 30, 12).geometry.coordinates[0], frame)
    expect(f.width).toBeCloseTo(30, 1)
    expect(f.length).toBeCloseTo(12, 1)
    expect(f.angle).toBeCloseTo(0, 3)
    expect(f.x).toBeCloseTo(0.0005 * 111320 * Math.cos(43.2 * Math.PI / 180), 0)
  })

  it('turns each layout piece and plant unit into a model to draw, sized from the layout', () => {
    const a = { ...DEFAULTS, facilityType: 'campus' as const }
    const result = { fit: { itMw: 1, features: { type: 'FeatureCollection', features: [
      { ...rectangle([141.3, 43.2], 60, 30), properties: { role: 'hall', id: 'hall-0', discipline: 'building', height: 14, color: '#abc', itKw: 5000 } },
      { ...rectangle([141.301, 43.2], 24, 18), properties: { role: 'cooling', id: 'cooling-1', discipline: 'cooling', height: 5, color: '#def' } },
      { ...rectangle([141.3, 43.2008], 120, 8), properties: { role: 'road', id: 'road-2', discipline: 'civil', height: 0, color: '#555' } },
    ] } } } as unknown as Evaluation
    const units = unitsFor(result, a, frame)
    const hall = units.find(u => u.id === 'hall-0')!
    expect(hall.kind).toBe('hall')
    expect(Math.max(hall.width, hall.length)).toBeCloseTo(60, 0)
    expect(hall.height).toBeGreaterThan(0)
    expect(units.some(u => u.kind === 'chiller' && u.parent === 'cooling-1')).toBe(true)
    expect(units.find(u => u.id === 'road-2')?.kind).toBe('road')
    expect(units.filter(pickable).every(u => u.kind !== 'road' && u.kind !== 'pad')).toBe(true)
    const names = unitNames(units.filter(pickable), 'ja')
    expect(names.get('hall-0')).toBe('データホール')
    const box = extent(units.filter(pickable))
    expect(box.size).toBeGreaterThan(55)
    expect(box.size).toBeLessThan(200)
  })

  it('covers a box with aerial photo tiles at the zoom asked', () => {
    const t = tilesFor(141.29, 43.19, 141.31, 43.21, 16)
    expect(t.x1).toBeGreaterThanOrEqual(t.x0)
    expect(t.y1).toBeGreaterThanOrEqual(t.y0)
    expect(t.west).toBeLessThanOrEqual(141.29)
    expect(t.east).toBeGreaterThanOrEqual(141.31)
    expect(t.north).toBeGreaterThanOrEqual(43.21)
    expect(t.south).toBeLessThanOrEqual(43.19)
  })
})
