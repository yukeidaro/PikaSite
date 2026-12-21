import { polygon } from '@turf/turf'
import { describe, expect, it } from 'vitest'
import { faultEvidence, faultTraceDistance } from './faultRaster'

const parcel = polygon([[[10, 10], [50, 10], [50, 50], [10, 50], [10, 10]],
  [[20, 20], [40, 20], [40, 40], [20, 40], [20, 20]]]).geometry
const red = [205, 72, 66, 255]
const width = 8
const stroke = (x: number, y: number): [number, number, number[]][] => [
  [x, y - 1, red], [x, y, red], [x, y + 1, red],
]
function scan(pixels: [number, number, number[]][], radius: number) {
  const raster = new Uint8ClampedArray(width * width * 4)
  for (const [x, y, rgba] of pixels) raster.set(rgba, (x + y * width) * 4)
  return faultTraceDistance(raster, width, parcel, (x, y) => [x * 10, y * 10], radius)
}

describe('active fault raster screening', () => {
  it('finds an on-parcel red symbol and measures nearby pixels from the boundary, not the centroid', () => {
    expect(scan(stroke(1, 2), 0)).toBe(0)
    expect(scan(stroke(5, 2), 5)).toBe(5)
    expect(scan(stroke(5, 2), 4.9)).toBeUndefined()
  })
  it('treats a hole as outside and does not interpret background or transparent red as fault symbols', () => {
    expect(scan([[2, 2, red], [2, 3, red], [3, 3, red]], 5)).toBe(5)
    expect(scan([[1, 1, [212, 180, 161, 255]], [1, 2, [205, 72, 66, 0]], [2, 1, red]], 100)).toBeUndefined()
  })
  it('can report a positive despite gaps, but requires full coverage for a negative raster result', () => {
    expect(faultEvidence(scan(stroke(1, 2), 5), false)).toBe('inside')
    expect(faultEvidence(scan(stroke(5, 2), 5), false)).toBe('nearby')
    expect(faultEvidence(scan([], 5), false)).toBe('uncovered')
    expect(faultEvidence(scan([], 5), true)).toBe('not-detected')
  })
})
