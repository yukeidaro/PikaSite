import { distance } from '@turf/turf'
import type { Position } from 'geojson'
import { pixelTile, TILE_LAYERS, worldPixel } from '../data'
import { decodeDem, slopeBin, slopeColors, slopeDegrees } from './raster'

const z = TILE_LAYERS.dem.z
const colors = slopeColors.map(hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)))
const elevation = (data: Uint8ClampedArray, x: number, y: number) => {
  const i = 4 * (256 * y + x)
  return decodeDem(data.subarray(i, i + 4))
}

export async function elevationAt(position: Position, signal: AbortSignal) {
  const [x, y] = worldPixel(position, z).map(Math.floor)
  const tile = await pixelTile('dem', z, Math.floor(x / 256), Math.floor(y / 256), signal)
  return tile.pixels ? elevation(tile.pixels, x % 256, y % 256) : null
}

export async function slopeTile(x: number, y: number, signal: AbortSignal) {
  const { pixels } = await pixelTile('dem', z, x, y, signal)
  if (!pixels) return null
  const canvas = new OffscreenCanvas(256, 256)
  const context = canvas.getContext('2d')
  if (!context) return null
  const image = context.createImageData(256, 256)
  let valid = false
  for (let row = 0; row < 256; row++) {
    const mercatorY = Math.PI * (1 - 2 * (y + (row + .5) / 256) / 2 ** z)
    const spacing = 2 * Math.PI * 6378137 / (256 * 2 ** z * Math.cosh(mercatorY))
    for (let col = 0; col < 256; col++) {
      const h = elevation(pixels, col, row)
      // One-sided differences at the tile edges stay within the measured tile.
      const hx = elevation(pixels, col === 255 ? col - 1 : col + 1, row)
      const hy = elevation(pixels, col, row === 255 ? row - 1 : row + 1)
      if (h === null || hx === null || hy === null) continue
      const color = colors[slopeBin(slopeDegrees((hx - h) / spacing, (hy - h) / spacing))]
      const i = (row * 256 + col) * 4
      image.data.set(color, i)
      image.data[i + 3] = 255
      valid = true
    }
  }
  if (!valid) return null
  context.putImageData(image, 0, 0)
  return (await canvas.convertToBlob()).arrayBuffer()
}

export type Profile = { spacing: number; heights: number[]; gain: number; loss: number; gradient: number }
export async function sampleProfile(road: Position[], signal: AbortSignal): Promise<Profile | null> {
  const lengths = road.slice(1).map((p, i) => distance(road[i], p) * 1000)
  const length = lengths.reduce((sum, n) => sum + n, 0)
  if (!length) return null
  const intervals = Math.min(512, Math.max(1, Math.ceil(length / 25)))
  const spacing = length / intervals
  let segment = 0, from = 0
  const samples: Promise<number | null>[] = []
  for (let i = 0; i <= intervals; i++) {
    const at = Math.min(length, i * spacing)
    while (segment < lengths.length - 1 && (from + lengths[segment] < at || !lengths[segment])) {
      from += lengths[segment]
      segment++
    }
    const t = lengths[segment] ? Math.min(1, (at - from) / lengths[segment]) : 1
    const location = road[segment].map((v, axis) => v + t * (road[segment + 1][axis] - v))
    samples.push(elevationAt(location, signal))
  }
  const heights = await Promise.all(samples)
  if (!heights.every((n): n is number => n !== null)) return null
  let gain = 0, loss = 0, gradient = 0
  for (let i = 1; i < heights.length; i++) {
    const delta = heights[i] - heights[i - 1]
    gain += Math.max(0, delta)
    loss += Math.max(0, -delta)
    gradient = Math.max(gradient, slopeDegrees(delta / spacing, 0))
  }
  return { heights, gain, loss, gradient, spacing }
}
