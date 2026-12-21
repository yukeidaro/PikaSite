import { booleanPointInPolygon } from '@turf/turf'
import type { Polygon, Position } from 'geojson'

// GSI's red land-fault symbols are anti-aliased against changing map backgrounds.
function redTrace(pixels: ArrayLike<number>, i: number) {
  const [r, g, b, a] = [pixels[i], pixels[i + 1], pixels[i + 2], pixels[i + 3]]
  return a >= 128 && r >= 140 && r - g >= 70 && r - b >= 65 && Math.abs(g - b) <= 35
}

function traceStroke(pixels: ArrayLike<number>, width: number, x: number, y: number) {
  if (!redTrace(pixels, (y * width + x) * 4)) return false
  // Isolated reddish pixels also occur on the printed basemap after raster compression.
  let neighbors = 0
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    if ((!dx && !dy) || x + dx < 0 || x + dx >= width) continue
    const i = ((y + dy) * width + x + dx) * 4
    if (i >= 0 && i < pixels.length && redTrace(pixels, i) && ++neighbors >= 2) return true
  }
  return false
}

function distanceSq(p: Position, a: Position, b: Position) {
  const x = b[0] - a[0], y = b[1] - a[1]
  const l = x * x + y * y
  const t = l ? Math.min(1, Math.max(0, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / l)) : 0
  return (p[0] - a[0] - t * x) ** 2 + (p[1] - a[1] - t * y) ** 2
}

export function faultTraceDistance(
  rgba: ArrayLike<number>, width: number, parcel: Polygon, locatePixel: (x: number, y: number) => Position,
  radiusM: number,
): number | undefined {
  const segments = parcel.coordinates.flatMap(ring => ring.slice(1).map((b, i) => [ring[i], b] as const))
  const corners = parcel.coordinates[0]
  const west = Math.min(...corners.map(p => p[0])) - radiusM, east = Math.max(...corners.map(p => p[0])) + radiusM
  const south = Math.min(...corners.map(p => p[1])) - radiusM, north = Math.max(...corners.map(p => p[1])) + radiusM
  let best = Infinity
  for (let i = 0; i < rgba.length; i += 4) {
    const x = i / 4 % width, y = Math.floor(i / 4 / width)
    if (!traceStroke(rgba, width, x, y)) continue
    const p = locatePixel(x + .5, y + .5)
    if (p[0] < west || p[0] > east || p[1] < south || p[1] > north) continue
    if (booleanPointInPolygon(p, parcel)) return 0
    for (const [a, b] of segments) best = Math.min(best, distanceSq(p, a, b))
  }
  return best <= radiusM ** 2 ? Math.sqrt(best) : undefined
}

export function faultEvidence(distanceM: number | undefined, fullyCovered: boolean) {
  return distanceM === 0 ? 'inside' : distanceM !== undefined ? 'nearby' : fullyCovered ? 'not-detected' : 'uncovered'
}
