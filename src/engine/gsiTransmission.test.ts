import { afterEach, expect, it, vi } from 'vitest'
import Pbf from 'pbf'
import { rectangle } from './geometry'
import { nearestGsiLine, fetchFrontage } from './gsiTransmission'

// A synthetic z14 tile with one horizontal line from the centre to its eastern edge.
function lineTile(code: number, name = 'structurel') {
  const buffer = new Pbf()
  buffer.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2)
    layer.writeStringField(1, name)
    layer.writeStringField(3, 'ftCode')
    layer.writeMessage(4, (_, value) => value.writeVarintField(4, code), null)
    layer.writeMessage(2, (_, feature) => {
      feature.writePackedVarint(2, [0, 0])
      feature.writeVarintField(3, 2)
      feature.writePackedVarint(4, [9, 4096, 4096, 10, 4096, 0])
    }, null)
  }, null)
  return Uint8Array.from(buffer.finish())
}

const x = 14500, y = 6400, scale = 2 ** 14
const center = [(x + 0.5) / scale * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + 0.5) / scale))) * 180 / Math.PI]
const site = rectangle(center, 100, 100)
const template = '/tiles/{z}/{x}/{y}.pbf'
afterEach(() => vi.unstubAllGlobals())

it('decodes ftCode 8202 and measures from the boundary, even when the line crosses it', async () => {
  const tile = lineTile(8202)
  vi.stubGlobal('fetch', vi.fn((url: string) => new Response(url === `/tiles/14/${x}/${y}.pbf` ? tile : null, { status: url === `/tiles/14/${x}/${y}.pbf` ? 200 : 404 })))
  expect(await nearestGsiLine(site, template, new AbortController().signal)).toBe(0)
  const west = rectangle([center[0] - .01, center[1]], 100, 100)
  const distance = await nearestGsiLine(west, template, new AbortController().signal)
  expect(distance).toBeGreaterThan(.7)
  expect(distance).toBeLessThan(1)
})
it('distinguishes successfully decoded tiles without a line from missing coverage', async () => {
  const otherStructure = lineTile(1)
  vi.stubGlobal('fetch', vi.fn(() => new Response(otherStructure)))
  expect(await nearestGsiLine(site, template, new AbortController().signal)).toBeNull()
  vi.stubGlobal('fetch', vi.fn(() => new Response(null, {status:404})))
  await expect(nearestGsiLine(site, template, new AbortController().signal)).rejects.toThrow('No GSI tiles')
})

it('fetches frontage at parcel coordinates and retries after a tile failure', async () => {
  const parcel = {id:'test',name:{ja:'',en:''},location:{ja:'',en:''},polygon:site}
  const signal = new AbortController().signal
  vi.stubGlobal('fetch',vi.fn(()=>new Response(null,{status:503})))
  await expect(fetchFrontage(parcel,template,signal)).rejects.toThrow()
  vi.stubGlobal('fetch',vi.fn(()=>new Response(lineTile(1,'road'))))
  expect(await fetchFrontage(parcel,template,signal)).toMatchObject({metres:0})
  vi.stubGlobal('fetch',vi.fn(()=>new Response(lineTile(1))))
  expect(await fetchFrontage(parcel,template,signal)).toBeNull()
})
