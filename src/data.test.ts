import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { DOMParser } from '@xmldom/xmldom'
import type { FeatureCollection } from 'geojson'
import { PNG } from 'pngjs'
import { gzipSync } from 'node:zlib'
import { validateGeoJSON } from './validation'

const index = (tiles: Record<string, [number, string, string | null]> = {}) => new Response(JSON.stringify({ tiles, retrievedAt: '2026-12-04', catalog: '' }))
const record = (status = 200): [number, string, null] => [status, '2026-12-04', null]

it('retains OSM XML and JSON conversion with the patched XML parser', () => {
  const convert: (input: unknown) => FeatureCollection = createRequire(import.meta.url)('osmtogeojson')
  const xml = new DOMParser().parseFromString('<osm version="0.6"><node id="1" lat="35.8" lon="140.1"><tag k="power" v="substation"/><tag k="voltage" v="66000"/></node></osm>', 'text/xml')
  const json = { version: .6, elements: [{ type: 'node', id: 1, lat: 35.8, lon: 140.1, tags: { power: 'substation', voltage: '66000' } }] }
  for (const input of [xml, json]) {
    const result = convert(input)
    expect(result.features).toHaveLength(1)
    expect(result.features[0].geometry).toEqual({ type: 'Point', coordinates: [140.1, 35.8] })
    expect(result.features[0].properties).toMatchObject({ power: 'substation', voltage: '66000' })
  }
})

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.resetModules() })
// The live Overpass client retries with real-world backoff (seconds); the module instance the next test imports runs it in milliseconds.
beforeEach(async () => { Object.assign((await import('./overpass')).overpassTiming, { timeoutMs: 300, staggerMs: 20, backoffMs: [5, 5] }) })
describe('geocoder runtime boundaries', () => {
  const address = { geometry: { coordinates: [140.12, 35.8] }, properties: { title: 'Valid locality fixture', addressCode: '12231' } }
  it.each([
    {}, [null], [{ ...address, properties: { title: {}, addressCode: '12231' } }],
    [{ ...address, properties: { title: ' ', addressCode: '12231' } }],
    [{ ...address, properties: { title: 'Valid', addressCode: 12231 } }],
    ...[[140, 100], [181, 35], [140, 86], [140], [140, 35, 10], ['140', 35]].map(coordinates => [{ ...address, geometry: { coordinates } }]),
  ])('rejects malformed successful search payload %j before returning display or navigation data', async value => {
    const { searchAddress } = await import('./data')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(value)))))
    await expect(searchAddress('test', new AbortController().signal)).rejects.toThrow('Invalid GSI address-search')
  })
  it.each([{}, { results: {} }, { results: { lv01Nm: 12, muniCd: '12231' } }, { results: { lv01Nm: ' ', muniCd: '12231' } }, { results: { lv01Nm: 'Test', muniCd: 12231 } }, { results: { lv01Nm: 'Test', muniCd: 'bad' } }, { results: { lv01Nm: 'Test', muniCd: '00000' } }, { results: { lv01Nm: 'Test', muniCd: '99999' } }])('rejects malformed successful reverse payload %j without verifying locality', async value => {
    const { reverseAddress } = await import('./data')
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(value)))))
    await expect(reverseAddress([140, 35], new AbortController().signal)).rejects.toThrow('Invalid GSI reverse')
  })
  it('retains valid / empty search responses and a valid municipality lookup', async () => {
    const { searchAddress, reverseAddress } = await import('./data')
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify([address]))).mockResolvedValueOnce(new Response('[]')).mockResolvedValueOnce(new Response(JSON.stringify({ results: { lv01Nm: ' Test locality ', muniCd: '12231' } }))))
    expect(await searchAddress('test', new AbortController().signal)).toEqual([address])
    expect(await searchAddress('none', new AbortController().signal)).toEqual([])
    expect(await reverseAddress([140, 35], new AbortController().signal)).toMatchObject({code:'12231', address:'千葉県印西市Test locality'})
  })
  it('publishes the official ward code before a slow municipality-name lookup', async () => {
    const { reverseAddress } = await import('./data')
    const signal = new AbortController().signal
    const onLocality = vi.fn()
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ results: { lv01Nm: '南伊場町', muniCd: '22138' } })))
      .mockImplementationOnce(() => {
        expect(onLocality).toHaveBeenCalledWith(expect.objectContaining({ code: '22138' }))
        return Promise.resolve(new Response(JSON.stringify([{ ...address, properties: { title: '静岡県浜松市中央区南伊場町', addressCode: '22138' } }])))
      }))
    await expect(reverseAddress([137.712906, 34.698795], signal, onLocality)).resolves.toMatchObject({
      code: '22138', municipality: { ja: '静岡県浜松市中央区' },
    })
  })
})

it('decodes the official geocoded Hamamatsu pixel as a class below 3 m', async () => {
  const { worldPixel } = await import('./data')
  const { decodeFlood, summarizeRaster } = await import('./engine/raster')
  const [x, y] = worldPixel([137.712906, 34.698795], 16).map(Math.floor)
  const { width, data } = PNG.sync.read(readFileSync(new URL('../public/data/tiles/flood/16/57837/26025.png', import.meta.url)))
  expect([x >> 8, y >> 8]).toEqual([57837, 26025])
  const offset = ((y % 256) * width + x % 256) * 4
  const rgba = data.subarray(offset, offset + 4)
  expect([...rgba]).toEqual([255, 216, 192, 255])
  expect(decodeFlood(rgba)).toEqual({ lower: .5, upper: 3 })
  expect(summarizeRaster([{ status: 'ok', rgba }], true).severe).toBe(0)
})
it('keeps acquired hazard URLs consistent with the shared runtime layer metadata', async () => {
  const { HAZARD_KEYS, TILE_LAYERS } = await import('./data')
  const manifest = JSON.parse(readFileSync(new URL('../public/data/tile-manifest.json', import.meta.url), 'utf8'))
  for (const key of HAZARD_KEYS) {
    const records = Object.entries(manifest.tiles).filter(([id]) => id.startsWith(`${key}/`))
    expect(records.length).toBeGreaterThan(0)
    const [id, record] = records[0] as [string, { url: string }]
    expect(record.url).toBe(`${TILE_LAYERS[key].base}/${TILE_LAYERS[key].id}/${id.split('/').slice(1).join('/')}.${TILE_LAYERS[key].extension}`)
  }
})
describe('shared transport with independent consumers', () => {
  it('shares manifest failures with capped backoff and permits explicit outage recovery', async () => {
    vi.useFakeTimers()
    const { fetchDisplayTile, retryTileManifest } = await import('./data')
    const fetch = vi.fn().mockRejectedValue(new Error('Index unavailable'))
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    const failed = await Promise.all(Array.from({ length: 40 }, () => fetchDisplayTile('flood', 16, 1, 2, signal)))
    expect(failed.every(value => value.record.status === 0)).toBe(true)
    expect(fetch).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    await Promise.all(Array.from({ length: 40 }, () => fetchDisplayTile('flood', 16, 1, 2, signal)))
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockResolvedValueOnce(index({ 'flood/16/1/2': record() })).mockResolvedValue(new Response(new Uint8Array([1])))
    retryTileManifest()
    expect((await fetchDisplayTile('flood', 16, 1, 2, signal)).buffer).toBeDefined()
  })
  it('requests no high-zoom background tiles offline, even after using the live map', async () => {
    const { fetchDisplayTile, setExternalServices } = await import('./data')
    const fetch = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1]))))
    vi.stubGlobal('fetch', fetch)
    const signal = new AbortController().signal
    expect((await fetchDisplayTile('pale', 18, 1, 2, signal)).buffer).toBeDefined()
    setExternalServices(false)
    expect(await fetchDisplayTile('pale', 18, 1, 2, signal)).toMatchObject({ record: { status: -2 } })
    expect(await fetchDisplayTile('std', 6, 1, 2, signal)).toMatchObject({ record: { status: -2 } })
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it.each([['pale', 'png'], ['std', 'png'], ['seamlessphoto', 'jpg']] as const)('streams the %s basemap without looking up a bundled tile', async (layer, ext) => {
    const { fetchDisplayTile } = await import('./data')
    const fetch = vi.fn(() => Promise.resolve(new Response(new Uint8Array([1, 2, 3]))))
    vi.stubGlobal('fetch', fetch)
    expect((await fetchDisplayTile(layer, 14, 2, 4, new AbortController().signal)).buffer?.byteLength).toBe(3)
    expect(fetch).toHaveBeenCalledExactlyOnceWith(`https://cyberjapandata.gsi.go.jp/xyz/${layer}/14/2/4.${ext}`, expect.anything())
  })
  it('uses the live light basemap when GSI has no aerial tile', async () => {
    const { fetchDisplayTile, aerialFallbackTiles } = await import('./data')
    const fetch = vi.fn((url: string) => Promise.resolve(url.endsWith('.jpg') ? new Response(null, { status: 404 }) : new Response(new Uint8Array([1, 2, 3]))))
    vi.stubGlobal('fetch', fetch)
    const result = await fetchDisplayTile('seamlessphoto', 16, 1, 2, new AbortController().signal)
    expect(aerialFallbackTiles.has('16/1/2')).toBe(true)
    expect(result.buffer?.byteLength).toBe(3)
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(['https://cyberjapandata.gsi.go.jp/xyz/seamlessphoto/16/1/2.jpg', 'https://cyberjapandata.gsi.go.jp/xyz/pale/16/1/2.png'])
  })
  it('loads bundled manifests, power geometry and tile bytes under the Pages sub-path', async () => {
    vi.stubEnv('BASE_URL', '/sitecheck/')
    const { fetchDisplayTile, loadPower, setExternalServices } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    setExternalServices(false)
    const fetch = vi.fn((url: string) => Promise.resolve(
      url.endsWith('tile-index.json') ? index({ 'pale/7/1/2': record() })
        : url.endsWith('.png') ? new Response(new Uint8Array([1, 2, 3]))
          : new Response(JSON.stringify(url.includes('power-manifest') ? { regions: [{ id: 'test', bbox: [139, 34, 141, 36], file: 'primary.geojson' }] } : { type: 'FeatureCollection', features: [] })),
    ))
    vi.stubGlobal('fetch', fetch)
    expect((await loadPower(rectangle([140, 35], 200, 200))).state).toBe('bundled')
    expect((await fetchDisplayTile('pale', 7, 1, 2, new AbortController().signal)).buffer?.byteLength).toBe(3)
    expect(fetch.mock.calls.map(([url]) => url)).toContain('/sitecheck/data/primary.geojson')
    expect(fetch.mock.calls.every(([url]) => url.startsWith('/sitecheck/data/'))).toBe(true)
  })

  it('reads identical JSON from raw gzip bytes and a response already decoded by the host', async () => {
    const { readGzipJson } = await import('./data')
    const json = JSON.stringify({ type: 'FeatureCollection', features: [] })
    expect(await readGzipJson(new Response(new Uint8Array(gzipSync(json))))).toEqual(await readGzipJson(new Response(json)))
  })
  it('retains primary power and DC evidence when one optional road shard fails', async () => {
    const { loadPower } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    const primary = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { power: 'substation', voltage: '154000' }, geometry: { type: 'Point', coordinates: [140, 35] } }, { type: 'Feature', properties: { telecom: 'data_center' }, geometry: { type: 'Point', coordinates: [140, 35] } }] }
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('road-bad') ? new Response(null, { status: 503 }) : new Response(JSON.stringify(
      url.includes('manifest') ? { regions: [{ id: 'test', bbox: [139, 34, 141, 36], file: 'primary.geojson', roadFiles: [{ file: 'road-bad.geojson', bbox: [139, 34, 141, 36] }, { file: 'road-good.geojson', bbox: [139, 34, 141, 36] }] }] }
        : url.includes('primary') ? primary : { type: 'FeatureCollection', features: [] },
    )))))
    const power = await loadPower(rectangle([140, 35], 200, 200))
    expect(power.state).toBe('bundled')
    expect(power.assets.features).toHaveLength(2)
    expect(power.roadsUnknown).toBe(true)
    expect(power.roadReason?.en).toContain('power data retained')
  })
  it.each(['power', 'regulation', 'roads'])('publishes partial evidence within budget and merges late %s without cancellation', async delayed => {
    vi.useFakeTimers()
    const { collectEvidence } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    let finish!: (value: Response) => void
    const empty = { type: 'FeatureCollection', features: [] }
    vi.stubGlobal('fetch', vi.fn((url: string) => {
      if (url === (delayed === 'power' ? '/data/primary.geojson' : delayed === 'roads' ? '/data/roads.geojson' : '/data/zoning.geojson')) return new Promise<Response>(resolve => { finish = resolve })
      const value = url.includes('power-manifest') ? { regions: [{ id: 'test', bbox: [139, 34, 141, 36], file: 'primary.geojson', ...(delayed === 'roads' ? { roadFiles: [{ file: 'roads.geojson', bbox: [139, 34, 141, 36] }] } : {}) }] }
        : url.includes('tile-index') ? { tiles: {} } : url.includes('zoning-manifest') ? { vintage: '2019', retrievedAt: '2026-12-04', source: 'Test fixture' } : empty
      return Promise.resolve(new Response(JSON.stringify(value)))
    }))
    const late = vi.fn()
    const request = collectEvidence(rectangle([140, 35], 200, 200), vi.fn(), new AbortController().signal, false, late)
    await vi.advanceTimersByTimeAsync(7500)
    const partial = await request
    expect(partial.pending).toEqual([delayed])
    if (delayed === 'power') expect(partial.power.retrievedAt).toBe('')
    if (delayed === 'regulation') expect(partial.zoning.retrievedAt).toBe('')
    if (delayed === 'roads') expect(partial.power).toMatchObject({ state: 'bundled', roadsPending: true })
    expect(late).not.toHaveBeenCalled()
    finish(new Response(JSON.stringify(empty)))
    await vi.advanceTimersByTimeAsync(0)
    expect(late).toHaveBeenCalledTimes(1)
    expect(late.mock.calls[0][0].pending).toEqual([])
    expect(partial.pending).toEqual([delayed])
  })
  it('does not abort the shared flood tile when its first consumer cancels', async () => {
    const { fetchTile } = await import('./data')
    let finish!: (response: Response) => void
    const fetch = vi.fn((url: string) => url.includes('tile-index')
      ? Promise.resolve(index({ 'flood/16/1/2': record() }))
      : new Promise<Response>(resolve => { finish = resolve }))
    vi.stubGlobal('fetch', fetch)
    const first = new AbortController()
    const a = fetchTile('flood', 16, 1, 2, first.signal)
    const b = fetchTile('flood', 16, 1, 2, new AbortController().signal)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    first.abort()
    expect((await a).record.status).toBe(-1)
    finish(new Response(new Uint8Array([1, 2, 3])))
    expect((await b).buffer?.byteLength).toBe(3)
    expect((await fetchTile('flood', 16, 1, 2)).record.status).toBe(200)
    expect(fetch).toHaveBeenCalledTimes(2)
  })
  it('honors an already-pending request consumer deadline without discarding the transport', async () => {
    const { fetchTile } = await import('./data')
    let finish!: (response: Response) => void
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('tile-index')
      ? Promise.resolve(index({ 'flood/16/3/4': record() }))
      : new Promise<Response>(resolve => { finish = resolve })))
    const first = fetchTile('flood', 16, 3, 4)
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'))
    const deadline = new AbortController()
    const next = fetchTile('flood', 16, 3, 4, deadline.signal)
    deadline.abort(new Error('deadline'))
    expect((await next).record.status).toBe(-1)
    finish(new Response(new Uint8Array([1])))
    expect((await first).record.status).toBe(200)
  })
  it('does not query public providers for an unbundled tile or region when external services are disabled', async () => {
    const { fetchTile, loadPower, setExternalServices } = await import('./data')
    setExternalServices(false)
    const fetch = vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(url.includes('power-manifest') ? { regions: [] } : { tiles: {} }))))
    vi.stubGlobal('fetch', fetch)
    expect((await fetchTile('flood', 16, 5, 6)).record.status).toBe(-2)
    const { rectangle } = await import('./engine/geometry')
    const power = await loadPower(rectangle([138, 34], 200, 200))
    expect(power.reason?.en).toContain('Layout capacity is provisional')
    expect(fetch.mock.calls.every(([url]) => url.startsWith('/data/'))).toBe(true)
  })
  it('fetches unbundled official tiles only after opt-in and retains a live 404 as outside evidence', async () => {
    const { fetchTile, setExternalServices } = await import('./data')
    setExternalServices(true)
    const fetch = vi.fn((url: string) => Promise.resolve(url.startsWith('/data/')
      ? new Response(JSON.stringify({ tiles: {} }))
      : new Response(null, { status: 404 })))
    vi.stubGlobal('fetch', fetch)
    expect((await fetchTile('flood', 16, 5, 6)).record.status).toBe(404)
    expect(fetch).toHaveBeenLastCalledWith('https://disaportaldata.gsi.go.jp/raster/01_flood_l2_shinsuishin_data/16/5/6.png', expect.anything())
  })
  it('automatically retrieves live power, all road classes and buildings outside bundles, retrying the alternate endpoint', async () => {
    const { loadPower, setExternalServices } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    setExternalServices(true)
    const fetch = vi.fn((url: string) => Promise.resolve(url.startsWith('/data/') ? new Response(JSON.stringify({ regions: [] }))
      : url.includes('overpass-api.de') ? new Response(null, { status: 503 })
      : new Response(JSON.stringify({ elements: [
        { type: 'node', id: 1, lon: 140.88, lat: 38.35, tags: { power: 'substation', voltage: '66000' } },
        { type: 'way', id: 2, tags: { highway: 'residential' }, geometry: [{ lon: 140.879, lat: 38.35 }, { lon: 140.881, lat: 38.35 }] },
        { type: 'way', id: 3, tags: { building: 'yes' }, geometry: [{ lon: 140.879, lat: 38.35 }, { lon: 140.881, lat: 38.35 }, { lon: 140.881, lat: 38.351 }, { lon: 140.879, lat: 38.35 }] },
        { type: 'way', id: 4, tags: { landuse: 'orchard' }, geometry: [{ lon: 140.879, lat: 38.35 }, { lon: 140.881, lat: 38.35 }, { lon: 140.881, lat: 38.351 }, { lon: 140.879, lat: 38.35 }] },
      ] }))))
    vi.stubGlobal('fetch', fetch)
    const power = await loadPower(rectangle([140.88, 38.35], 200, 200))
    expect(power.state).toBe('live')
    expect(power.assets.features[3].geometry.type).toBe('Polygon')
    const { evaluate } = await import('./engine/evaluate')
    const { DEFAULTS } = await import('./config')
    const { summarizeRaster, summarizeTerrain } = await import('./engine/raster')
    const { HAZARD_KEYS } = await import('./data')
    const hazards = Object.fromEntries(HAZARD_KEYS.map(key => [key, summarizeRaster([])])) as import('./types').Evidence['hazards']
    const result = evaluate(rectangle([140.88, 38.35], 200, 200), DEFAULTS, { power, hazards,
      terrain: summarizeTerrain([], 10), sampledAt: '2026-12-04',
      zoning: { source: '', vintage: '', retrievedAt: '', features: { type: 'FeatureCollection', features: [] } },
    })
    expect(result.farmland?.state).toBe('detected')
    expect(result.farmland?.areaM2).toBeGreaterThan(0)
    expect(power.assets.features).toHaveLength(4)
    expect(power.assets.features[2].geometry.type).toBe('Polygon')
    expect(fetch.mock.calls.filter(([url]) => url.startsWith('https:'))).toHaveLength(2)
    expect(decodeURIComponent(fetch.mock.calls.at(-1)![0])).toContain('way["highway"]')
  })
  it('reports live power / feature failure honestly and permits a subsequent retry', async () => {
    const { loadPower, setExternalServices } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    setExternalServices(true)
    let available = false
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.startsWith('/data/') ? new Response(JSON.stringify({ regions: [] }))
      : available ? new Response(JSON.stringify({ elements: [] })) : new Response(null, { status: 504 }))))
    const parcel = rectangle([132.6, 34.4], 200, 200)
    const failed = await loadPower(parcel)
    expect(failed).toMatchObject({ state: 'unavailable', featuresUnknown: true, roadsUnknown: true })
    expect(failed.reason?.en).toContain('Could not retrieve power data')
    available = true
    expect((await loadPower(parcel)).state).toBe('live')
  })
  it('reports a provider HTTP-200 HTML server error as unavailable, never a JSON syntax success or empty OSM', async () => {
    const { loadPower, setExternalServices } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    setExternalServices(true)
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.startsWith('/data/')
      ? new Response(JSON.stringify({ regions: [] }))
      : new Response('<html>Overpass database socket unavailable</html>', { headers: { 'Content-Type': 'text/html' } }))))
    const failed = await loadPower(rectangle([132.6, 34.4], 200, 200))
    expect(failed.state).toBe('unavailable')
    expect(failed.retrievedAt).toBe('')
    expect(failed.featuresUnknown).toBe(true)
    expect(failed.failure).toContain('non-JSON error response')
    expect(failed.reason?.en).not.toContain('Unexpected token')
  })
  it('does not mistake a missing bundled file for an official outside-area response', async () => {
    const { fetchTile } = await import('./data')
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(url.includes('tile-index')
      ? index({ 'flood/16/5/6': record() })
      : new Response(null, { status: 404 }))))
    const result = await fetchTile('flood', 16, 5, 6)
    expect(result.record.status).toBe(0)
    expect(result.record.error).toContain('HTTP 404')
  })
  it.each(['NetworkError', 'TimeoutError'])('keeps %s distinct from official outside-area evidence', async name => {
    const { fetchTile, setExternalServices } = await import('./data')
    setExternalServices(true)
    vi.stubGlobal('fetch', vi.fn((url: string) => url.includes('tile-index')
      ? Promise.resolve(new Response(JSON.stringify({ tiles: {} })))
      : Promise.reject(new DOMException('Request failed', name))))
    expect((await fetchTile('flood', 16, 5, 6)).record.status).toBe(0)
  })
  it('does not request unindexed hazard display tiles, but retains them as unknown rather than official outside evidence', async () => {
    const { fetchTile } = await import('./data')
    const fetch = vi.fn(() => Promise.resolve(index({ 'flood/16/1/2': record(404) })))
    vi.stubGlobal('fetch', fetch)
    expect((await fetchTile('flood', 16, 1, 2, undefined, true)).record.status).toBe(404)
    expect((await fetchTile('flood', 16, 3, 4, undefined, true)).record.status).toBe(-3)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
  it('retries both transport and decode after a corrupt successful tile in the same session', async () => {
    const { pixelTile } = await import('./data')
    const fetch = vi.fn((url: string) => Promise.resolve(url.includes('tile-index') ? index({ 'flood/16/1/2': record() }) : new Response(new Uint8Array([1]))))
    vi.stubGlobal('fetch', fetch)
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValueOnce(new Error('Corrupt image')).mockResolvedValue({ close() {} }))
    vi.stubGlobal('OffscreenCanvas', class {
      getContext() { return { drawImage() {}, getImageData() { return { data: new Uint8ClampedArray(256 * 256 * 4) } } } }
    })
    const first = await pixelTile('flood', 16, 1, 2, new AbortController().signal)
    expect(first.record.error).toContain('Corrupt image')
    const next = await pixelTile('flood', 16, 1, 2, new AbortController().signal)
    expect(next.pixels).toBeDefined()
    expect(fetch).toHaveBeenCalledTimes(3)
  })
  it.each([
    { type: 'FeatureCollection', features: [null] },
    { type: 'FeatureCollection', features: [{ type: 'Feature', properties: null, geometry: { type: 'Point', coordinates: [140, 35] } }] },
    { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [NaN, 35] } }] },
    { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { voltage: [] }, geometry: { type: 'Point', coordinates: [140, 35] } }] },
  ])('rejects malformed GeoJSON at its runtime boundary', value => {
    expect(() => validateGeoJSON(value, 'power')).toThrow('Invalid power')
  })
  it('surfaces malformed successful bundled data and allows a later valid load to recover', async () => {
    const { loadPower } = await import('./data')
    const { rectangle } = await import('./engine/geometry')
    let broken = true
    vi.stubGlobal('fetch', vi.fn((url: string) => Promise.resolve(new Response(JSON.stringify(url.includes('manifest')
      ? { regions: [{ id: 'test', bbox: [139, 34, 141, 36], file: 'test.geojson', retrievedAt: '2026-12-04' }] }
      : { type: 'FeatureCollection', features: broken ? [null] : [] })))))
    const first = await loadPower(rectangle([140, 35], 200, 200))
    expect(first.state).toBe('unavailable')
    expect(first.failure).toContain('Invalid power')
    broken = false
    expect((await loadPower(rectangle([140, 35], 200, 200))).state).toBe('bundled')
  })
})

describe('registry lot cells', () => {
  it('loads only intersecting geometry bounds and shares a cell between requests', async () => {
    const { loadLotCells, dataUrl } = await import('./data')
    const fetch = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ cells: [
      { file: 'lots/edge.geojson', bbox: [140.13,35.79,140.16,35.81] },
      { file: 'lots/other.geojson', bbox: [140.23,35.79,140.26,35.81] },
    ] }))).mockResolvedValueOnce(new Response(JSON.stringify({ type: 'FeatureCollection', features: [] })))
    vi.stubGlobal('fetch', fetch)
    expect(await loadLotCells([135,35,135.01,35.01])).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    const bounds = [140.15,35.80,140.151,35.801]
    await Promise.all([loadLotCells(bounds), loadLotCells(bounds)])
    expect(fetch.mock.calls.map(call => call[0])).toEqual([dataUrl('lots/manifest.json'), dataUrl('lots/edge.geojson')])
  })
})

it('uses a matching GSI address-search record to expand a reverse locality', async () => {
  const {reverseAddress} = await import('./data')
  const searchResult = {geometry:{coordinates:[140,35]},properties:{addressCode:'13101',title:'東京都千代田区丸の内'}}
  vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({results:{lv01Nm:'丸の内',muniCd:'13101'}})))
    .mockResolvedValueOnce(new Response(JSON.stringify([searchResult]))))
  await expect(reverseAddress([140,35], new AbortController().signal)).resolves.toMatchObject({code:'13101', address:'東京都千代田区丸の内',municipality:{ja:'東京都千代田区'}})
})

it('resolves a reverse code through the GSI table when locality search has no matching address', async () => {
  const {reverseAddress} = await import('./data')
  vi.stubGlobal('fetch',vi.fn()
    .mockResolvedValueOnce(new Response(JSON.stringify({results:{lv01Nm:'丸の内',muniCd:'13101'}})))
    .mockResolvedValueOnce(new Response('[]'))
    .mockResolvedValueOnce(new Response('GSI.MUNI_ARRAY["13101"] = \'13,東京都,13101,千代田区\';')))
  await expect(reverseAddress([140,35],new AbortController().signal)).resolves.toMatchObject({
    code:'13101',address:'東京都千代田区丸の内',municipality:{ja:'東京都千代田区'},
  })
})

it('loads fill coverage by prefecture and retries a failed file', async()=>{
  const {loadFill,fillPrefecture} = await import('./data')
  expect(fillPrefecture(undefined,'北海道札幌市中央区')).toBe('01')
  expect(fillPrefecture(undefined,'住所未確認')).toBeUndefined()
  const file = JSON.parse(readFileSync('public/data/fill/01.json','utf8'))
  const fetcher = vi.fn()
    .mockResolvedValueOnce(new Response(readFileSync('public/data/fill/index.json','utf8')))
    .mockResolvedValueOnce(new Response(null,{status:503}))
    .mockResolvedValueOnce(new Response(JSON.stringify(file)))
  vi.stubGlobal('fetch',fetcher)
  expect(await loadFill('02')).toBeNull()
  expect(await loadFill('01','01999')).toBeNull()
  expect(fetcher).toHaveBeenCalledTimes(1)
  await expect(loadFill('01','01101')).rejects.toThrow()
  const data = await loadFill('01','01101')
  expect(data?.features.length).toBe(file.features.length)
  expect(await loadFill('01')).toBe(data)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

it('retries A55 retrieval and shares the municipality file across callers',async()=>{
  const {loadPlanning}=await import('./data')
  const fetcher=vi.fn()
    .mockResolvedValueOnce(new Response(readFileSync('public/data/planning/index.json','utf8')))
    .mockResolvedValueOnce(new Response(null,{status:503}))
    .mockResolvedValueOnce(new Response(readFileSync('public/data/planning/12231.json','utf8')))
  vi.stubGlobal('fetch',fetcher)
  expect(await loadPlanning('00000')).toBeNull()
  await expect(loadPlanning('12231')).rejects.toThrow()
  const [a,b]=await Promise.all([loadPlanning('12231'),loadPlanning('12231')])
  expect(a?.file.features.length).toBeGreaterThan(0)
  expect(a?.file).toBe(b?.file)
  expect(fetcher).toHaveBeenCalledTimes(3)
})

describe('planning file for a designated-city ward', () => {
  const known = ['01100', '13101', '14100', '14130', '22100', '22130', '22203', '23100', '27100', '27140']
  it('reads the city file for a ward code, and leaves other codes alone', async () => {
    const { planningCode } = await import('./data')
    expect(planningCode('22138', known)).toBe('22130') // 浜松市中央区
    expect(planningCode('22102', known)).toBe('22100') // 静岡市駿河区
    expect(planningCode('23116', known)).toBe('23100') // 名古屋市天白区
    expect(planningCode('14118', known)).toBe('14100') // 横浜市都筑区
    expect(planningCode('14133', known)).toBe('14130') // 川崎市中原区
    expect(planningCode('27128', known)).toBe('27100') // 大阪市中央区
    expect(planningCode('27141', known)).toBe('27140') // 堺市堺区
    expect(planningCode('01110', known)).toBe('01100') // 札幌市清田区
    expect(planningCode('13101', known)).toBe('13101') // 千代田区 has its own file
    expect(planningCode('22203', known)).toBe('22203')
    expect(planningCode('22219', known)).toBe('22219') // a city with no file stays missing
  })
})
