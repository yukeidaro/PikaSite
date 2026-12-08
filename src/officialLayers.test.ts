import { expect, it } from 'vitest'
import { officialLayers, overlayGroups } from './officialLayers'

it('has unique layer IDs, HTTPS tile and legend URLs, and valid integer zoom ranges', () => {
  expect(new Set(officialLayers.map(layer => layer.id)).size).toBe(officialLayers.length)
  for (const layer of officialLayers) {
    expect(new URL(layer.url).protocol).toBe('https:')
    expect(layer.url).toContain('/{z}/{x}/{y}.png')
    expect(new URL(overlayGroups[layer.group].legend).protocol).toBe('https:')
    expect(Number.isInteger(layer.minzoom) && Number.isInteger(layer.maxzoom)).toBe(true)
    expect(layer.minzoom).toBeGreaterThanOrEqual(0)
    expect(layer.maxzoom).toBeGreaterThan(layer.minzoom)
    expect(layer.maxzoom).toBeLessThanOrEqual(22)
  }
})
